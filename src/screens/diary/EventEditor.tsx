import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { navigate, setLeaveBlocker } from '../../app/router'
import { richTextToHtml } from '../../lib/richText'
import { htmlToText } from '../../lib/sanitize'
import { repo, type AppSettings } from '../../app/store'
import { todayAtSite } from '../../domain/dates'
import { findConsumable, parseNonNegative, resolveUses, rowProblems, type ConsumableRow } from '../../domain/consumables'
import { usageInAccountingUnit } from '../../domain/stock'
import { deductStock } from '../../plan/stockActions'
import { workMaterialPlan, ownWorkRate, workRateAreas } from '../../domain/workMaterials'
import { suggestStorage } from '../../domain/placeSuggestion'
import type { Consumable, ConsumableUse, DiaryEvent, DocInput, EventType, PlanWork, WateringZone } from '../../domain/types'
import { attachPlanWork, markDone, setSeason } from '../../plan/actions'
import { planAlreadyHas, planInputFromEvent } from '../../plan/fromEvent'
import { addAttachment, addPhoto, isImageFile } from '../../files/files'
import { moonPhase } from '../../domain/moon'
import { NoteField } from '../../ui/NoteField'
import { PhotoViewer } from '../../ui/PhotoViewer'
import { WeatherBadge } from '../../ui/WeatherBadge'
import { errorText } from '../../lib/format'
import { ConflictError } from '../../storage/repository'
import { db } from '../../storage/db'
import { AttachmentRow } from '../../ui/AttachmentRow'
import { Screen } from '../../ui/Screen'
import { ActionButton } from '../../ui/Section'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { UsageDialog } from '../../ui/UsageDialog'
import { FormatToolbar } from '../../ui/FormatToolbar'
import { LeaveDirtyDialog } from '../../ui/LeaveDirtyDialog'
import { EVENT_TYPES, WEATHER_CONDITIONS, weatherText } from '../../domain/labels'
import { processWeatherQueue, queueWeather } from '../../weather/service'
import { needsWeather, snapshotKindLabel } from '../../weather/snapshot'
import { makeParts, type PartDraft } from '../../import/parts'
import { splitSentences } from '../../import/split'
import { SplitEditor } from '../../ui/SplitEditor'
import { PlaceHint } from '../../ui/PlaceHint'
import { SuggestInput } from '../../ui/SuggestInput'
import { PhotoThumb } from './EventCard'
import { createSplitEvents, splitEvent } from './splitEvent'

interface Draft {
  type: EventType
  date: string
  time: string
  objectIds: string[]
  plantGroupIds: string[]
  workKind: string
  comment: string
  photoIds: string[]
  attachmentIds: string[]
  temperature: string
  moisture: string
  moistureScale: string
  fileNotes: Record<string, string>
  consumables: ConsumableRow[]
}

function toDraft(
  event: DiaryEvent | undefined,
  type: EventType,
  consumables: Consumable[],
  plan?: PlanWork,
  zone?: WateringZone,
  incoming?: { photoIds?: string[]; comment?: string; date?: string },
  /** Объекты и группы плана — чтобы расход материала работы считался по её площадям. */
  planAreas?: { groups: { id: string; name: string; areaM2?: number }[]; objects: { id: string; name: string; areaM2?: number; type?: string }[] },
): Draft {
  const now = todayAtSite()
  // Выполнение плановой работы: запись заполняется по работе, дату и подробности пользователь подтверждает.
  const fromPlan = !event && plan
  const fromWater = !event && zone
  const workGroups = planAreas?.groups.filter((group) => plan?.plantGroupIds.includes(group.id)) ?? []
  const workObjects = planAreas?.objects.filter((object) => plan?.objectIds.includes(object.id)) ?? []
  const rated = workRateAreas(
    { plantGroupIds: workGroups.map((group) => group.id), objectIds: workObjects.map((object) => object.id) },
    workGroups,
    workObjects,
  )
  // Расход материала на 1 раз: свой расход работы, иначе расчёт по норме и площади. Количество можно поправить.
  const planRows: ConsumableRow[] = fromPlan
    ? (plan.consumableIds ?? []).flatMap((id) => {
        const consumable = consumables.find((item) => item.id === id)
        if (!consumable) return []
        const own = ownWorkRate(plan, consumable, rated.areas)
        const planNeed = workMaterialPlan(consumable, 1, rated.areas, rated.areaKind, rated.linked, plan.workKind ?? '', own ? String(own.quantity) : '', own?.unit ?? '', plan.objectIds)
        const quantity = own?.quantity ?? planNeed.perUse
        if (quantity === undefined) return []
        return [{ name: consumable.name, quantity: quantity.toLocaleString('ru-RU', { maximumFractionDigits: 3, useGrouping: false }), unit: own?.unit ?? planNeed.measureUnit ?? consumable.unit }]
      })
    : []
  return {
    type: event?.type ?? (fromPlan || fromWater ? 'work' : type),
    date: event?.date ?? incoming?.date ?? now.date,
    time: event?.time ?? (fromWater ? (zone.timeFrom ?? '') : type === 'measurement' ? now.time : ''),
    objectIds: event?.objectIds ?? (fromWater ? zone.objectIds : fromPlan ? plan.objectIds : []),
    plantGroupIds: event?.plantGroupIds ?? (fromWater ? zone.plantGroupIds : fromPlan ? plan.plantGroupIds : []),
    workKind: event?.workKind ?? (fromWater ? 'Полив' : fromPlan ? (plan.workKind ?? '') : ''),
    comment: event?.comment ?? (fromWater ? `Полив: ${zone.name}` : fromPlan ? plan.title : (incoming?.comment ?? '')),
    photoIds: event?.photoIds ?? incoming?.photoIds ?? [],
    attachmentIds: event?.attachmentIds ?? [],
    temperature: event?.measurement?.temperature?.value.toString() ?? '',
    moisture: event?.measurement?.moisture?.value.toString() ?? '',
    moistureScale: event?.measurement?.moisture?.scale ?? '',
    fileNotes: event?.fileNotes ?? {},
    consumables:
      event?.consumables?.map((use) => {
        const consumable = consumables.find((item) => item.id === use.consumableId)
        return { name: consumable?.name ?? 'Удалённый материал', quantity: use.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 3, useGrouping: false }), unit: consumable?.unit ?? '' }
      }) ?? planRows,
  }
}

function parseNumber(value: string): number | undefined {
  const parsed = Number(value.replace(',', '.'))
  return value.trim() && Number.isFinite(parsed) ? parsed : undefined
}

function toInput(draft: Draft, event?: DiaryEvent, uses?: ConsumableUse[], planWorkId?: string): DocInput<DiaryEvent> {
  const temperature = parseNumber(draft.temperature)
  const moisture = parseNumber(draft.moisture)
  return {
    type: draft.type,
    date: draft.date,
    time: draft.time || undefined,
    objectIds: draft.objectIds,
    plantGroupIds: draft.plantGroupIds,
    workKind: draft.type === 'work' && draft.workKind ? draft.workKind : undefined,
    comment: draft.comment.trim(),
    photoIds: draft.photoIds,
    attachmentIds: draft.attachmentIds,
    measurement:
      draft.type === 'measurement'
        ? {
            temperature: temperature !== undefined ? { value: temperature, unit: '°C' } : undefined,
            moisture: moisture !== undefined ? { value: moisture, scale: draft.moistureScale.trim() || 'не указана' } : undefined,
          }
        : undefined,
    fileNotes: cleanNotes(draft),
    weather: event?.weather,
    consumables: draft.type === 'work' && uses && uses.length > 0 ? uses : undefined,
    planWorkId: event?.planWorkId ?? planWorkId,
    source: event?.source,
  }
}

/** Пояснения только к файлам, которые остались в записи, и без пустых. */
function cleanNotes(draft: Draft): Record<string, string> | undefined {
  const notes = Object.fromEntries(
    Object.entries(draft.fileNotes)
      .map(([id, text]) => [id, text.trim()] as const)
      .filter(([id, text]) => text && (draft.photoIds.includes(id) || draft.attachmentIds.includes(id))),
  )
  return Object.keys(notes).length > 0 ? notes : undefined
}

function problems(draft: Draft): string[] {
  const list: string[] = []
  if (!draft.date) list.push('укажите дату')
  if (draft.objectIds.length === 0) list.push('выберите объект или место')
  if (draft.type === 'measurement' && parseNumber(draft.temperature) === undefined && parseNumber(draft.moisture) === undefined) {
    list.push('введите температуру или влажность')
  }
  if (draft.type === 'work') list.push(...rowProblems(draft.consumables))
  return list
}

export function EventEditor({
  id,
  initialType,
  settings,
  planId,
  planDue,
  initialPhotoIds,
  initialComment,
  initialDate,
  waterId,
}: {
  id?: string
  initialType: EventType
  settings: AppSettings
  planId?: string
  /** Срок по расписанию, который закрывает эта запись: просроченную субботу можно сохранить в воскресенье. */
  planDue?: string
  initialPhotoIds?: string[]
  initialComment?: string
  initialDate?: string
  waterId?: string
}) {
  const event = useLiveQuery(async () => (id ? ((await db.events.get(id)) ?? null) : null), [id])
  const consumables = useLiveQuery(() => db.consumables.filter((item) => !item.deletedAt).toArray(), [])
  const plan = useLiveQuery(async () => (planId ? ((await db.planWorks.get(planId)) ?? null) : null), [planId])
  const zone = useLiveQuery(async () => (waterId ? ((await db.wateringZones.get(waterId)) ?? null) : null), [waterId])
  if (event === undefined || consumables === undefined || plan === undefined || zone === undefined) return null
  if (id && !event) {
    return (
      <Screen title="Запись дневника" tab="/diary" back="/diary">
        <p className="empty">Запись не найдена.</p>
      </Screen>
    )
  }
  return (
    <EventForm
      key={event?.id ?? 'new'}
      event={event ?? undefined}
      initialType={initialType}
      settings={settings}
      consumables={consumables}
      plan={plan ?? undefined}
      planDue={planDue}
      zone={zone ?? undefined}
      incoming={{ photoIds: initialPhotoIds, comment: initialComment, date: initialDate }}
    />
  )
}

function EventForm({
  event,
  initialType,
  settings,
  consumables,
  plan,
  planDue,
  zone,
  incoming,
}: {
  event?: DiaryEvent
  initialType: EventType
  settings: AppSettings
  consumables: Consumable[]
  plan?: PlanWork
  planDue?: string
  zone?: WateringZone
  incoming?: { photoIds?: string[]; comment?: string; date?: string }
}) {
  const objects = useLiveQuery(() => db.objects.filter((item) => !item.deletedAt).toArray(), []) ?? []
  const groups = useLiveQuery(() => db.plantGroups.filter((item) => !item.deletedAt).toArray(), []) ?? []
  const [draft, setDraft] = useState<Draft>(() => toDraft(event, initialType, consumables, plan, zone, incoming, { groups, objects }))
  // Запись по плановой работе уже заполнена — её можно сохранить сразу, без правок.
  const [initial, setInitial] = useState(() => ((plan || zone) && !event ? '' : JSON.stringify(toDraft(event, initialType, consumables, undefined, undefined, incoming))))
  const [error, setError] = useState<string | null>(null)
  const [splitParts, setSplitParts] = useState<PartDraft[] | null>(null)
  const [viewer, setViewer] = useState<number | null>(null)
  const [processing, setProcessing] = useState(0)
  const [planOffer, setPlanOffer] = useState<{ event: DiaryEvent; input: DocInput<PlanWork> } | null>(null)
  const [planBusy, setPlanBusy] = useState(false)
  const [leavePath, setLeavePath] = useState<string | null>(null)
  const [trashAsk, setTrashAsk] = useState(false)
  const [trashBusy, setTrashBusy] = useState(false)
  const [usageAsk, setUsageAsk] = useState<{
    afterPath?: string
    rows: { id: string; name: string; quantity: string; unit: string; sourceIndex: number }[]
  } | null>(null)
  const commentRef = useRef<HTMLTextAreaElement>(null)

  const moveToTrash = async () => {
    if (!event || trashBusy) return
    setTrashBusy(true)
    setError(null)
    try {
      const fresh = await db.events.get(event.id)
      if (!fresh || fresh.deletedAt) {
        releaseLeave()
        setInitial(JSON.stringify(draft))
        navigate('/diary')
        return
      }
      await repo.remove('events', fresh.id, fresh.revision)
      releaseLeave()
      setInitial(JSON.stringify(draft))
      navigate('/diary')
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setTrashBusy(false)
      setTrashAsk(false)
    }
  }

  const dirty = useMemo(() => JSON.stringify(draft) !== initial, [draft, initial])
  const defaultBack = plan && !event ? '/works' : zone && !event ? '/watering' : '/diary'
  const commentPlain = useMemo(() => htmlToText(richTextToHtml(draft.comment)), [draft.comment])

  const allowLeaveRef = useRef(false)

  useEffect(() => {
    if (!dirty) return
    const warn = (beforeUnload: BeforeUnloadEvent) => beforeUnload.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  useEffect(() => {
    if (!dirty) {
      setLeaveBlocker(null)
      return
    }
    setLeaveBlocker((next) => {
      if (allowLeaveRef.current) {
        allowLeaveRef.current = false
        return false
      }
      setLeavePath(next)
      return true
    })
    return () => setLeaveBlocker(null)
  }, [dirty])

  const update = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  const toggle = (key: 'objectIds' | 'plantGroupIds', value: string) =>
    update({ [key]: draft[key].includes(value) ? draft[key].filter((item) => item !== value) : [...draft[key], value] })
  const releaseLeave = () => {
    allowLeaveRef.current = true
    setLeaveBlocker(null)
  }
  const go = (path: string) => {
    releaseLeave()
    setInitial(JSON.stringify(draft))
    setLeavePath(null)
    navigate(path)
  }
  const requestLeave = (path: string) => {
    if (!dirty) go(path)
    else setLeavePath(path)
  }
  const missing = problems(draft)

  const persist = async (afterPath: string | undefined, rows: ConsumableRow[], deduct: boolean) => {
    const uses =
      draft.type === 'work'
        ? await resolveUses(
            rows.filter((row) => {
              const quantity = parseNonNegative(row.quantity)
              return !row.name.trim() || (quantity !== undefined && quantity > 0)
            }),
            consumables,
            (name, unit, extra) =>
              repo.create('consumables', { name, unit, objectIds: draft.objectIds, place: extra?.place, kind: extra?.kind, active: true }),
          )
        : undefined
    const saved = event ? await repo.update('events', event.id, toInput(draft, event, uses), event.revision) : await repo.create('events', toInput(draft, undefined, uses, plan?.id))
    if (deduct && uses?.length) await deductStock(uses)
    if (plan && !event && plan.recurrence === 'season') await markDone(plan.id, planDue || saved.date)
    if (plan && !event && plan.recurrence !== 'season') await setSeason(plan.id, saved.date.slice(0, 4), { status: 'done', date: saved.date, eventId: saved.id })
    if (needsWeather(saved)) {
      await queueWeather(saved.id)
      void processWeatherQueue()
    }
    if (!event && saved.type === 'work' && !plan && !afterPath) {
      const input = planInputFromEvent(saved)
      const already = input ? planAlreadyHas(await db.planWorks.toArray(), input.title) : true
      if (input && !already) {
        setInitial(JSON.stringify(draft))
        setLeavePath(null)
        setPlanOffer({ event: saved, input })
        return
      }
    }
    releaseLeave()
    setInitial(JSON.stringify(draft))
    setLeavePath(null)
    navigate(afterPath ?? (plan && !event ? '/works' : zone && !event ? '/watering' : '/diary'))
  }

  const save = async (afterPath?: string) => {
    setError(null)
    try {
      if (!event && draft.type === 'work') {
        const rows = draft.consumables.flatMap((row, sourceIndex) => {
          if (!row.name.trim()) return []
          const known = findConsumable(consumables, row.name)
          const parsed = parseNonNegative(row.quantity)
          const fromUnit = row.unit.trim() || known?.unit || ''
          const converted = known && parsed !== undefined ? usageInAccountingUnit(parsed, fromUnit, known) : parsed
          return [
            {
              id: String(sourceIndex),
              name: row.name.trim(),
              quantity:
                converted !== undefined
                  ? converted.toLocaleString('ru-RU', { maximumFractionDigits: 3, useGrouping: false })
                  : row.quantity,
              unit: known?.unit || row.unit,
              sourceIndex,
            },
          ]
        })
        if (rows.length > 0) {
          setUsageAsk({ afterPath, rows })
          return
        }
      }
      await persist(afterPath, draft.consumables, false)
    } catch (caught) {
      setError(caught instanceof ConflictError ? 'Запись изменили в другом месте. Откройте её заново, чтобы не потерять чужую правку.' : errorText(caught))
    }
  }

  const confirmUsage = async () => {
    if (!usageAsk) return
    const invalid = usageAsk.rows.some((row) => parseNonNegative(row.quantity) === undefined)
    if (invalid) {
      setError('Укажите фактический расход по каждому материалу.')
      return
    }
    const rows = draft.consumables.map((row, index) => {
      const asked = usageAsk.rows.find((item) => item.sourceIndex === index)
      return asked ? { ...row, quantity: asked.quantity, unit: asked.unit } : row
    })
    const afterPath = usageAsk.afterPath
    setUsageAsk(null)
    setError(null)
    try {
      await persist(afterPath, rows, true)
    } catch (caught) {
      setError(caught instanceof ConflictError ? 'Запись изменили в другом месте. Откройте её заново, чтобы не потерять чужую правку.' : errorText(caught))
    }
  }

  const acceptPlanOffer = async () => {
    if (!planOffer || planBusy) return
    setPlanBusy(true)
    setError(null)
    try {
      const created = await repo.create('planWorks', planOffer.input)
      await attachPlanWork([planOffer.event.id], created.id)
      setPlanOffer(null)
      releaseLeave()
      navigate(`/works?work=${created.id}`)
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setPlanBusy(false)
    }
  }

  /** Не вносить в план: запись уже сохранена, уходим в дневник. */
  const declinePlanOffer = () => {
    if (planBusy) return
    setPlanOffer(null)
    releaseLeave()
    navigate('/diary')
  }

  /** Отменить сохранение: запись убирается, форма остаётся для правок. */
  const cancelPlanOffer = async () => {
    if (!planOffer || planBusy) return
    setPlanBusy(true)
    setError(null)
    try {
      const current = (await db.events.get(planOffer.event.id)) ?? planOffer.event
      await repo.remove('events', current.id, current.revision)
      setPlanOffer(null)
      setInitial('')
    } catch (caught) {
      setError(errorText(caught))
    } finally {
      setPlanBusy(false)
    }
  }

  // Каждый файл добавляется в запись сразу после обработки; пока идёт обработка, сохранять нельзя.
  const addFilesTo = async (files: FileList | File[] | null, key: 'photoIds' | 'attachmentIds') => {
    const list = Array.from(files ?? [])
    setProcessing((count) => count + list.length)
    for (const file of list) {
      try {
        const stored = key === 'photoIds' ? await addPhoto(file, file.name || 'photo.jpg') : await addAttachment(file, file.name)
        setDraft((current) => (current[key].includes(stored.id) ? current : { ...current, [key]: [...current[key], stored.id] }))
      } catch (caught) {
        setError(`Не удалось добавить «${file.name}»: ${errorText(caught)}`)
      } finally {
        setProcessing((count) => count - 1)
      }
    }
  }
  const addPhotos = (files: FileList | null) => addFilesTo(files, 'photoIds')
  const addFiles = (files: FileList | null) => addFilesTo(files, 'attachmentIds')
  const [dragging, setDragging] = useState(false)
  const addDropped = useEffectEvent((files: File[]) => {
    void addFilesTo(files.filter(isImageFile), 'photoIds')
    void addFilesTo(files.filter((file) => !isImageFile(file)), 'attachmentIds')
  })

  // Перетаскивание из «Фото» и Finder в любое место записи и вставка скопированного фото (⌘V).
  useEffect(() => {
    const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files')
    let depth = 0
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth++
      setDragging(true)
    }
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setDragging(false)
      addDropped(Array.from(event.dataTransfer?.files ?? []))
    }
    const paste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? [])
      if (files.length === 0) return
      event.preventDefault()
      addDropped(files)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
    }
  }, [])

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'ru')
  const canSplitEvent = splitSentences(commentPlain).length > 1 && (!event || !dirty)
  if (splitParts) {
    const mediaCount = (event?.photoIds.length ?? draft.photoIds.length) + (event?.attachmentIds.length ?? draft.attachmentIds.length)
    return (
      <Screen title="Разделить запись" help="event" tab="/diary" back="/diary" onBack={() => setSplitParts(null)}>
        <section className="card">
          <p className="import-text">{commentPlain}</p>
          <SplitEditor
            parts={splitParts}
            onChange={setSplitParts}
            onCancel={() => setSplitParts(null)}
            objects={objects.filter((item) => item.active).sort(byName)}
            groups={groups.filter((item) => item.active).sort(byName)}
            workKinds={settings.workKinds}
            hasMedia={mediaCount > 0}
          />
        </section>
        <div className="actions">
          <ActionButton
            disabled={splitParts.length < 2 || splitParts.some((part) => !part.text.trim())}
            onRun={async () => {
              if (event) await splitEvent(event, splitParts)
              else {
                await createSplitEvents(
                  { date: draft.date, time: draft.time || undefined, photoIds: draft.photoIds, attachmentIds: draft.attachmentIds, fileNotes: draft.fileNotes },
                  splitParts,
                )
                setInitial(JSON.stringify(draft))
              }
              navigate('/diary')
            }}
          >
            Разделить на {splitParts.length} записи
          </ActionButton>
        </div>
      </Screen>
    )
  }
  // Оборудование не выбирается в записи вручную: оно приходит с плановой работой или отмечается в её разделе.
  const activeObjects = objects
    .filter((item) => (item.active || draft.objectIds.includes(item.id)) && (item.type !== 'equipment' || draft.objectIds.includes(item.id)))
    .sort(byName)
  const activeGroups = groups.filter((item) => item.active || draft.plantGroupIds.includes(item.id)).sort(byName)
  const equipment = objects.filter((item) => item.type === 'equipment' && (item.active || draft.objectIds.includes(item.id))).sort(byName)
  const chosenEquipment = draft.objectIds.filter((id) => equipment.some((item) => item.id === id))

  return (
    <Screen
      title={event ? 'Запись дневника' : plan ? 'Выполнение работы' : zone ? 'Полив' : 'Новая запись'}
      help="event"
      tab="/diary"
      back={defaultBack}
      onBack={() => requestLeave(defaultBack)}
      leaveGuard={(path) => requestLeave(path)}
    >
      {zone && !event && (
        <p className="notice">
          Полив зоны «{zone.name}»{zone.durationMin ? `, около ${zone.durationMin} мин` : ''}. После сохранения этот день считается политым.
        </p>
      )}
      {plan && !event && (
        <p className="notice">
          {plan.recurrence === 'season'
            ? `Запись о работе «${plan.title}». После сохранения этот день считается сделанным, следующие разы по расписанию остаются.`
            : `Отмечаете выполнение работы «${plan.title}». Проверьте дату, добавьте подробности, фото и расход материалов — после сохранения работа будет отмечена выполненной в этом сезоне.`}
        </p>
      )}
      <section className="card">
        <div className="segmented" role="radiogroup" aria-label="Тип записи">
          {(Object.keys(EVENT_TYPES) as EventType[]).map((type) => (
            <button key={type} type="button" role="radio" aria-checked={draft.type === type} className={draft.type === type ? 'active' : ''} onClick={() => update({ type })}>
              {EVENT_TYPES[type].icon} {EVENT_TYPES[type].label}
            </button>
          ))}
        </div>
        <div className="row">
          <label className="field">
            Дата события
            <input type="date" value={draft.date} onChange={(change) => update({ date: change.target.value })} />
          </label>
          <label className="field">
            Время (необязательно)
            <input type="time" value={draft.time} onChange={(change) => update({ time: change.target.value })} />
          </label>
        </div>
        <fieldset className="chips">
          <legend>Объект или место</legend>
          {activeObjects.map((item) => (
            <label key={item.id} className={draft.objectIds.includes(item.id) ? 'chip active' : 'chip'}>
              <input type="checkbox" checked={draft.objectIds.includes(item.id)} onChange={() => toggle('objectIds', item.id)} />
              {item.name}
            </label>
          ))}
        </fieldset>
        {equipment.length > 0 && (
          <fieldset className="chips">
            <legend>Оборудование</legend>
            {equipment.map((item) => (
              <label key={item.id} className={draft.objectIds.includes(item.id) ? 'chip active' : 'chip'}>
                <input type="checkbox" checked={draft.objectIds.includes(item.id)} onChange={() => toggle('objectIds', item.id)} />
                {item.name}
              </label>
            ))}
            <p className="hint equipment-hint">
              {chosenEquipment.length > 0
                ? 'Расход материалов считается для оборудования целиком — по «на 1 раз» из карточки материала или работы.'
                : 'Газонокосилка, бойлер, насос — работы по оборудованию привязываются здесь.'}
            </p>
          </fieldset>
        )}
        {activeGroups.length > 0 && (
          <fieldset className="chips">
            <legend>Группы растений</legend>
            {activeGroups.map((item) => (
              <label key={item.id} className={draft.plantGroupIds.includes(item.id) ? 'chip active' : 'chip'}>
                <input type="checkbox" checked={draft.plantGroupIds.includes(item.id)} onChange={() => toggle('plantGroupIds', item.id)} />
                {item.name}
              </label>
            ))}
          </fieldset>
        )}
        {draft.type === 'work' && (
          <label className="field">
            Вид работы
            <select value={draft.workKind} onChange={(change) => update({ workKind: change.target.value })}>
              <option value="">Не указан</option>
              {settings.workKinds.map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
          </label>
        )}
        {draft.type === 'work' && (
          <ConsumableRows
            rows={draft.consumables}
            consumables={consumables}
            units={settings.consumableUnits}
            kinds={settings.consumableKinds}
            onChange={(rows) => update({ consumables: rows })}
          />
        )}
        {draft.type === 'measurement' && (
          <div className="row">
            <label className="field">
              Температура почвы, °C
              <input inputMode="decimal" value={draft.temperature} onChange={(change) => update({ temperature: change.target.value })} />
            </label>
            <label className="field">
              Влажность поверхности
              <input inputMode="decimal" value={draft.moisture} onChange={(change) => update({ moisture: change.target.value })} />
            </label>
            <label className="field">
              Шкала прибора
              <input placeholder="%, баллы 1–10…" value={draft.moistureScale} onChange={(change) => update({ moistureScale: change.target.value })} />
            </label>
          </div>
        )}
        <div className="field">
          <span className="field-label">Комментарий</span>
          <FormatToolbar value={draft.comment} onChange={(value) => update({ comment: value })} textareaRef={commentRef} />
          <textarea
            ref={commentRef}
            rows={4}
            value={draft.comment}
            onChange={(change) => update({ comment: change.target.value })}
          />
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2>Погода на участке</h2>
          <WeatherBadge event={{ date: draft.date || todayAtSite().date, weather: event?.weather }} />
        </div>
        {event?.weather && !needsWeather({ date: draft.date, time: draft.time || undefined, weather: event.weather }) ? (
          <>
            <p>
              {event.weather.condition && `${WEATHER_CONDITIONS[event.weather.condition].icon} ${WEATHER_CONDITIONS[event.weather.condition].label}, `}
              {weatherText(event)}
            </p>
            <p className="small muted">{snapshotKindLabel(event.weather)}</p>
          </>
        ) : (
          <p className="hint">
            {settings.plotLocation
              ? 'Погода на дату и время записи подставится сама после сохранения, без интернета — когда появится связь. Для записи задним числом — из архива погоды, на даты дальше недели вперёд — когда дата приблизится.'
              : 'Чтобы погода подставлялась сама, укажите координаты участка: «Ещё → Участок → Координаты для погоды».'}
          </p>
        )}
        <dl className="facts">
          <dt>Луна</dt>
          <dd>{draft.date ? moonPhase(draft.date).name : '—'}</dd>
        </dl>
      </section>

      {dragging && <div className="drop-overlay">Отпустите, чтобы добавить фото и файлы в запись</div>}
      <section className="card">
        <h2>Фотографии и файлы</h2>
        <p className="hint desktop-only">На компьютере фото можно перетащить сюда из «Фото» или Finder, а скопированное — вставить сочетанием ⌘V (Ctrl+V).</p>
        {draft.photoIds.length > 0 && (
          <div className="photo-grid">
            {draft.photoIds.map((photoId, index) => (
              <div key={photoId} className="photo-cell">
                <span className="thumb-wrap">
                  <PhotoThumb id={photoId} onClick={() => setViewer(index)} />
                  <button type="button" className="thumb-remove" aria-label="Убрать фото" onClick={() => update({ photoIds: draft.photoIds.filter((item) => item !== photoId) })}>
                    ×
                  </button>
                </span>
                <NoteField
                  placeholder="Пояснение"
                  value={draft.fileNotes[photoId] ?? ''}
                  onChange={(value) => update({ fileNotes: { ...draft.fileNotes, [photoId]: value } })}
                />
              </div>
            ))}
          </div>
        )}
        {viewer !== null && draft.photoIds.length > 0 && (
          <PhotoViewer ids={draft.photoIds} index={Math.min(viewer, draft.photoIds.length - 1)} notes={draft.fileNotes} onIndex={setViewer} onClose={() => setViewer(null)} />
        )}
        {draft.attachmentIds.length > 0 && (
          <ul className="list">
            {draft.attachmentIds.map((fileId) => (
              <AttachmentRow
                key={fileId}
                id={fileId}
                note={draft.fileNotes[fileId]}
                onNote={(value) => update({ fileNotes: { ...draft.fileNotes, [fileId]: value } })}
                onRemove={() => update({ attachmentIds: draft.attachmentIds.filter((item) => item !== fileId) })}
              />
            ))}
          </ul>
        )}
        <div className="actions">
          <label className="button secondary">
            Фото из галереи
            <input type="file" accept="image/*" multiple hidden onChange={(change) => void addPhotos(change.target.files)} />
          </label>
          <label className="button secondary">
            Камера
            <input type="file" accept="image/*" capture="environment" hidden onChange={(change) => void addPhotos(change.target.files)} />
          </label>
          <label className="button secondary">
            Файл
            <input type="file" multiple hidden onChange={(change) => void addFiles(change.target.files)} />
          </label>
        </div>
      </section>

      {event && (
        <p className="muted small">
          Создал(а): {event.createdBy}, {new Date(event.createdAt).toLocaleString('ru-RU')}. Изменил(а): {event.updatedBy}, {new Date(event.updatedAt).toLocaleString('ru-RU')}.
          {event.source && ' Импортировано из Evernote.'}
        </p>
      )}
      {missing.length > 0 && <p className="hint">Чтобы сохранить: {missing.join(', ')}.</p>}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <ActionButton disabled={missing.length > 0 || !dirty || processing > 0 || !!planOffer} onRun={() => save()}>
          Сохранить
        </ActionButton>
        {processing > 0 && <span className="hint">Обрабатываются файлы ({processing})…</span>}
        <button type="button" className="button secondary" onClick={() => requestLeave(defaultBack)}>
          {dirty ? 'Отмена' : 'Закрыть'}
        </button>
        {canSplitEvent && (
          <button
            type="button"
            className="button secondary"
            onClick={() => setSplitParts(makeParts(commentPlain, objects.filter((item) => item.active), groups.filter((item) => item.active), draft.type === 'work'))}
          >
            Разделить запись
          </button>
        )}
        {event && (
          <button type="button" className="button secondary" disabled={trashBusy || !!planOffer} onClick={() => setTrashAsk(true)}>
            {trashBusy ? 'Выполняется…' : 'В корзину'}
          </button>
        )}
      </div>
      {usageAsk &&
        createPortal(
          <UsageDialog
            title="Сколько материала ушло?"
            message="Укажите фактический расход. После сохранения его спишем из запаса."
            rows={usageAsk.rows}
            onQuantity={(id, quantity) =>
              setUsageAsk((current) =>
                current ? { ...current, rows: current.rows.map((row) => (row.id === id ? { ...row, quantity } : row)) } : current,
              )
            }
            onCancel={() => setUsageAsk(null)}
            onConfirm={() => void confirmUsage()}
          />,
          document.body,
        )}
      {trashAsk &&
        createPortal(
          <ConfirmDialog
            title="В корзину?"
            message="Переместить запись в корзину? Её можно будет восстановить."
            confirmLabel="В корзину"
            onCancel={() => {
              if (!trashBusy) setTrashAsk(false)
            }}
            onConfirm={() => void moveToTrash()}
          />,
          document.body,
        )}
      {leavePath &&
        createPortal(
          <LeaveDirtyDialog
            onChoice={(choice) => {
              if (choice === 'stay') setLeavePath(null)
              else if (choice === 'discard') go(leavePath)
              else void save(leavePath)
            }}
          />,
          document.body,
        )}
      {planOffer &&
        createPortal(
          <div className="dialog-backdrop" role="presentation">
            <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="plan-offer-title">
              <h2 id="plan-offer-title">Добавить в план работ?</h2>
              <p>
                Этой работы нет в плане. Создать повторяющуюся «{planOffer.input.title}» и открыть её карточку? Срок возьмётся из даты записи, условие можно задать в
                карточке.
              </p>
              <div className="actions dialog-actions">
                <button type="button" className="button" disabled={planBusy} onClick={() => void acceptPlanOffer()}>
                  {planBusy ? 'Выполняется…' : 'Создать'}
                </button>
                <button type="button" className="button secondary" disabled={planBusy} onClick={declinePlanOffer}>
                  Нет
                </button>
                <button type="button" className="button secondary" disabled={planBusy} onClick={() => void cancelPlanOffer()}>
                  Отменить
                </button>
              </div>
              <p className="hint">«Нет» — запись останется в дневнике без плана. «Отменить» — отменит сохранение, можно править дальше.</p>
            </div>
          </div>,
          document.body,
        )}
    </Screen>
  )
}

function ConsumableRows({
  rows,
  consumables,
  units,
  kinds,
  onChange,
}: {
  rows: ConsumableRow[]
  consumables: Consumable[]
  units: string[]
  kinds: string[]
  onChange: (rows: ConsumableRow[]) => void
}) {
  const set = (index: number, patch: Partial<ConsumableRow>) => onChange(rows.map((row, current) => (current === index ? { ...row, ...patch } : row)))
  const names = consumables.filter((item) => item.active).map((item) => item.name).sort((a, b) => a.localeCompare(b, 'ru'))
  return (
    <fieldset className="consumables">
      <legend>Расходные материалы</legend>
      {rows.map((row, index) => {
        const known = findConsumable(consumables, row.name)
        const suggestion = !known && !row.place?.trim() && !row.kind?.trim() ? suggestStorage(row.name, consumables, { kinds }) : undefined
        return (
          <div key={index}>
            <div className="consumable-row">
              <SuggestInput
                ariaLabel="Материал"
                placeholder="Материал"
                value={row.name}
                options={names}
                onChange={(name) => set(index, { name, place: undefined, kind: undefined })}
              />
              <input aria-label="Количество" inputMode="decimal" placeholder="Кол-во" value={row.quantity} onChange={(change) => set(index, { quantity: change.target.value })} />
              {known ? (
                <span className="consumable-unit">{known.unit}</span>
              ) : (
                <SuggestInput ariaLabel="Единица" placeholder="ед." value={row.unit} options={units} onChange={(unit) => set(index, { unit })} alignEnd />
              )}
              <button type="button" className="icon-button" aria-label="Убрать материал" onClick={() => onChange(rows.filter((_, current) => current !== index))}>
                ×
              </button>
            </div>
            {suggestion && <PlaceHint suggestion={suggestion} applyKind onAccept={() => set(index, { place: suggestion.place, kind: suggestion.kind })} />}
          </div>
        )
      })}
      <button type="button" className="button secondary" onClick={() => onChange([...rows, { name: '', quantity: '', unit: '' }])}>
        + Материал
      </button>
      {rows.some((row) => row.name.trim() && !findConsumable(consumables, row.name)) && (
        <p className="hint">Новые материалы добавятся в «Ещё → Справочники → Расходные материалы» при сохранении записи.</p>
      )}
    </fieldset>
  )
}
