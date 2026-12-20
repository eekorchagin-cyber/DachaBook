import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { localPath, navigate, useRoute } from '../app/router'
import { repo, useSettings } from '../app/store'
import { workTimes } from '../domain/applications'
import { findConsumable, normalizeUrl, parseQuantity, quantityText, UNITS, urlHost, usageByConsumable } from '../domain/consumables'
import { groupByPlace, suggestStorage } from '../domain/placeSuggestion'
import { todayAtSite } from '../domain/dates'
import { convertQuantity, purchasePlan, substanceUnit, suggestedRateUnit } from '../domain/purchases'
import { materialSeasonNeed } from '../domain/workMaterials'
import type { CareObject, Consumable, DocInput, PlanPeriod, PlantGroup, SeasonSchedule } from '../domain/types'
import { db } from '../storage/db'
import { EmptyState, Screen } from '../ui/Screen'
import { SearchButton, SearchQuery } from '../ui/SearchDialog'
import { PlaceHint } from '../ui/PlaceHint'
import { PhotoFields } from '../ui/PhotoFields'
import { SuggestInput } from '../ui/SuggestInput'
import { ActionButton } from '../ui/Section'
import { defaultSchedule, PeriodsEditor, scheduleProblem, SeasonEditor } from '../ui/ScheduleEditors'
import { includesAllWords } from '../domain/diaryFilter'
import { CareLinks } from './CareLinks'
import { GrowingTextarea } from '../ui/GrowingTextarea'

const PACK_CONTENT_UNITS = ['мл', 'л', 'г', 'кг']

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, 'ru')

const num = (value: number | undefined) => (value === undefined ? '' : value.toLocaleString('ru-RU', { maximumFractionDigits: 3 }))

function ConsumableForm({
  consumable,
  consumables,
  objects,
  onClose,
}: {
  consumable?: Consumable
  consumables: Consumable[]
  objects: CareObject[]
  onClose: () => void
}) {
  const [name, setName] = useState(consumable?.name ?? '')
  const [kind, setKind] = useState(consumable?.kind ?? '')
  const [place, setPlace] = useState(consumable?.place ?? '')
  const [unit, setUnit] = useState(consumable?.unit ?? 'кг')
  const [rate, setRate] = useState(consumable?.ratePerM2?.toString() ?? '')
  const [rateUnit, setRateUnit] = useState(consumable?.rateUnit ?? suggestedRateUnit(consumable?.unit ?? 'кг'))
  /** Расход на 1 раз для оборудования без площади: уксус для бойлера, масло для косилки. */
  const [perUse, setPerUse] = useState(consumable?.perUseQuantity?.toString() ?? '')
  const [perUseUnit, setPerUseUnit] = useState(consumable?.perUseUnit ?? suggestedRateUnit(consumable?.unit ?? 'кг'))
  /** Расходы на 1 раз по объектам и оборудованию: ключ — id объекта, вводится в его строке. */
  const [objectRates, setObjectRates] = useState<Record<string, { text: string; unit: string }>>(() =>
    Object.fromEntries(
      Object.entries(consumable?.perUseByObject ?? {}).map(([id, rate]) => [id, { text: String(rate.quantity), unit: rate.unit ?? suggestedRateUnit(consumable?.unit ?? 'кг') }]),
    ),
  )
  const [pack, setPack] = useState(consumable?.packQuantity?.toString() ?? '')
  /** В чём записана ёмкость одной бутылки или упаковки: 250 мл, 0,25 л или 0,25 кг. */
  const [packContentUnit, setPackContentUnit] = useState(consumable?.packUnit ?? '')
  const [applications, setApplications] = useState(consumable?.applications?.toString() ?? '')
  const [instrKind, setInstrKind] = useState<'none' | 'yearly' | 'season'>(consumable?.instructionRecurrence ?? 'none')
  const [periods, setPeriods] = useState<PlanPeriod[]>(consumable?.instructionPeriods ?? [])
  const [schedule, setSchedule] = useState<SeasonSchedule>(consumable?.instructionSchedule ?? defaultSchedule())
  const [rhythm, setRhythm] = useState<'weeks' | 'days'>(consumable?.instructionSchedule?.weekdays?.length ? 'days' : 'weeks')
  const [objectIds, setObjectIds] = useState<string[]>(consumable?.objectIds ?? [])
  const [note, setNote] = useState(consumable?.note ?? '')
  const [description, setDescription] = useState(consumable?.description ?? '')
  const [url, setUrl] = useState(consumable?.url ?? '')
  const [photoIds, setPhotoIds] = useState(consumable?.photoIds ?? [])
  const [fileNotes, setFileNotes] = useState(consumable?.fileNotes ?? {})
  const settings = useSettings()
  const units = settings?.consumableUnits ?? UNITS
  const kinds = settings?.consumableKinds ?? []
  const link = normalizeUrl(url)
  const duplicate = findConsumable(consumables, name)
  const nameTaken = !!duplicate && duplicate.id !== consumable?.id
  const rateInvalid = !!rate.trim() && parseQuantity(rate) === undefined
  const perUseInvalid = !!perUse.trim() && parseQuantity(perUse) === undefined
  const packInvalid = !!pack.trim() && parseQuantity(pack) === undefined
  const today = todayAtSite().date
  const scheduleApps =
    instrKind === 'season'
      ? workTimes({ recurrence: 'season', periods: [], seasonSchedule: schedule }, today)
      : instrKind === 'yearly' && periods.length > 0
        ? workTimes({ recurrence: 'yearly', periods, seasonSchedule: undefined }, today)
        : undefined
  const appsParsed = applications.trim() ? Number(applications.trim()) : undefined
  const appsInvalid =
    instrKind === 'none' && !!applications.trim() && (!Number.isFinite(appsParsed) || (appsParsed ?? 0) < 1 || !Number.isInteger(appsParsed))
  const seasonProblem = instrKind === 'season' ? scheduleProblem(schedule, rhythm) : ''
  const effectiveApps = scheduleApps && scheduleApps > 0 ? scheduleApps : appsParsed && appsParsed > 0 ? appsParsed : undefined
  const materialUnit = unit.trim() || 'шт.'
  const substance = substanceUnit(rateUnit, materialUnit)
  const separate = convertQuantity(1, materialUnit, substance) === null
  const packUnit = packContentUnit.trim() || substance
  const packUnits = [...new Set([...PACK_CONTENT_UNITS, packUnit])]
  const plantGroups = useLiveQuery(() => db.plantGroups.filter((group) => !group.deletedAt).toArray(), []) ?? []
  const allWorks = useLiveQuery(() => db.planWorks.toArray(), []) ?? []
  const allObjects = useLiveQuery(() => db.objects.toArray(), []) ?? []
  const linkedGroupAreas = (consumable?.plantUses ?? [])
    .map((use) => plantGroups.find((group) => group.id === use.plantGroupId))
    .filter((group): group is PlantGroup => !!group)
    .map((group) => ({ name: group.name, areaM2: group.areaM2 }))
  const uniqueGroupAreas = [...new Map(linkedGroupAreas.map((area) => [area.name, area])).values()]
  const plan = purchasePlan({
    unit: materialUnit,
    ratePerM2: parseQuantity(rate),
    rateUnit,
    applications: effectiveApps ?? 1,
    packQuantity: parseQuantity(pack),
    packUnit: separate ? packUnit : undefined,
    areas: uniqueGroupAreas,
    areaKind: 'groups',
    usedThisYear: 0,
    pastUsage: [],
  })
  const toggle = (id: string) => setObjectIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]))
  const changeUnit = (next: string) => {
    setRateUnit((current) => (current === suggestedRateUnit(unit) ? suggestedRateUnit(next) : current))
    setUnit(next)
  }
  const equipment = objects.filter((object) => object.type === 'equipment' && (object.active || objectIds.includes(object.id) || !!(objectRates[object.id]?.text.trim())))
  const placeObjects = objects.filter((object) => object.type !== 'equipment' && (object.active || objectIds.includes(object.id) || !!(objectRates[object.id]?.text.trim())))
  const rateOf = (id: string) => objectRates[id] ?? { text: '', unit: suggestedRateUnit(materialUnit) }
  const setObjectRate = (id: string, patch: Partial<{ text: string; unit: string }>) =>
    setObjectRates((current) => ({ ...current, [id]: { ...(current[id] ?? { text: '', unit: suggestedRateUnit(materialUnit) }), ...patch } }))
  const invalidRateIds = new Set(Object.entries(objectRates).filter(([, value]) => !!value.text.trim() && parseQuantity(value.text) === undefined).map(([id]) => id))
  const ratesInvalidIn = (list: CareObject[]) => list.some((object) => invalidRateIds.has(object.id))
  const objectRateInvalid = invalidRateIds.size > 0
  /** Расходы по объектам с распарсенными числами; пустые строки отбрасываются. */
  const builtObjectRates = (): Consumable['perUseByObject'] => {
    const rates: NonNullable<Consumable['perUseByObject']> = {}
    for (const [id, value] of Object.entries(objectRates)) {
      const quantity = parseQuantity(value.text)
      if (quantity !== undefined) rates[id] = { quantity, unit: value.unit.trim() || 'мл' }
    }
    return Object.keys(rates).length > 0 ? rates : undefined
  }
  /** Итог сезона считается по черновику: правки разделов сразу видны. */
  const seasonNeed = consumable
    ? materialSeasonNeed(
        {
          ...consumable,
          perUseQuantity: parseQuantity(perUse),
          perUseUnit: parseQuantity(perUse) ? perUseUnit.trim() || 'мл' : undefined,
          perUseByObject: builtObjectRates(),
          packQuantity: parseQuantity(pack),
          packUnit: separate && parseQuantity(pack) ? packUnit : undefined,
        },
        { groups: plantGroups, works: allWorks, objects: allObjects, today },
      )
    : undefined
  /** Строка объекта или оборудования: отметка «используется» и расход на 1 раз рядом. */
  const objectRateRow = (object: CareObject) => (
    <div className="field span" key={object.id}>
      <span className="field-label">
        <label className="object-rate-mark">
          <input type="checkbox" checked={objectIds.includes(object.id)} onChange={() => toggle(object.id)} />
          {object.name}
          {object.areaM2 ? ` · ${object.areaM2} м²` : ''}
        </label>
      </span>
      <span className="measure-line">
        <input
          aria-label={`Расход на 1 раз ${object.name}`}
          inputMode="decimal"
          placeholder="на 1 раз"
          value={rateOf(object.id).text}
          onChange={(event) => setObjectRate(object.id, { text: event.target.value })}
        />
        <select aria-label={`Единица расхода ${object.name}`} value={rateOf(object.id).unit} onChange={(event) => setObjectRate(object.id, { unit: event.target.value })}>
          {units.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </span>
    </div>
  )

  useEffect(() => {
    if (scheduleApps && scheduleApps > 0) setApplications(String(scheduleApps))
  }, [scheduleApps])

  const save = async (active = consumable?.active ?? true) => {
    if (seasonProblem) throw new Error(seasonProblem)
    const previewSchedule: SeasonSchedule | undefined =
      instrKind === 'season'
        ? {
            fromMonth: schedule.fromMonth,
            fromDay: schedule.fromDay,
            toMonth: schedule.toMonth,
            toDay: schedule.toDay,
            ...(rhythm === 'days' ? { weekdays: [...(schedule.weekdays ?? [])].sort((a, b) => a - b) } : { everyWeeks: schedule.everyWeeks ?? 2 }),
            timeFrom: schedule.timeFrom || undefined,
            timeTo: schedule.timeTo || undefined,
          }
        : undefined
    const input: DocInput<Consumable> = {
      name: name.trim().replace(/\s+/g, ' '),
      unit: materialUnit,
      ratePerM2: parseQuantity(rate),
      rateUnit: parseQuantity(rate) ? rateUnit.trim() || 'г' : undefined,
      perUseQuantity: parseQuantity(perUse),
      perUseUnit: parseQuantity(perUse) ? perUseUnit.trim() || 'мл' : undefined,
      perUseByObject: builtObjectRates(),
      applications: effectiveApps,
      instructionRecurrence: instrKind === 'none' ? undefined : instrKind,
      instructionPeriods: instrKind === 'yearly' ? periods : undefined,
      instructionSchedule: previewSchedule,
      packQuantity: parseQuantity(pack),
      packUnit: separate && parseQuantity(pack) ? packUnit : undefined,
      objectIds,
      kind: kind || undefined,
      place: place.trim() || undefined,
      description: description.trim() || undefined,
      url: link ?? undefined,
      note: note.trim() || undefined,
      photoIds,
      fileNotes,
      active,
    }
    if (consumable) {
      const fresh = await db.consumables.get(consumable.id)
      if (!fresh) return
      await repo.update('consumables', consumable.id, input, fresh.revision)
    }
    else await repo.create('consumables', input)
    onClose()
  }

  const suggestion = nameTaken ? undefined : suggestStorage(name, consumables, { kind, kinds, exceptId: consumable?.id })
  const offer = suggestion && !place.trim() && (suggestion.place || (!kind && suggestion.kind)) ? suggestion : undefined
  const knownPlaces = [...new Set(consumables.flatMap((item) => (item.place?.trim() && item.id !== consumable?.id ? [item.place.trim()] : [])))].sort((a, b) => a.localeCompare(b, 'ru'))

  return (
    <section className="card">
      <h2 className="block-title">{consumable ? 'Изменить материал' : 'Новый расходный материал'}</h2>
      <label className="field">
        Название
        <input placeholder="Например, «Азофоска» или «Мульча из коры»" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {nameTaken && <p className="error">Материал с таким названием уже есть.</p>}
      {offer && (
        <PlaceHint
          suggestion={offer}
          applyKind={!kind}
          onAccept={() => {
            if (offer.place) setPlace(offer.place)
            if (!kind && offer.kind) setKind(offer.kind)
          }}
        />
      )}
      {kinds.length > 0 && (
        <label className="field">
          Вид материала
          <select aria-label="Вид материала" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Не указан</option>
            {kinds.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        Где лежит
        <input
          aria-label="Где лежит"
          placeholder="Например, «Сарай, полка с удобрениями»"
          value={place}
          list="storage-places"
          onChange={(event) => setPlace(event.target.value)}
        />
        <datalist id="storage-places">
          {knownPlaces.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      </label>
      <label className="field">
        Описание
        <GrowingTextarea
          aria-label="Описание"
          rows={3}
          placeholder="Что это и для чего: состав, действие, когда применять. Нормы для разных культур можно уточнить в связках ниже."
          value={description}
          onChange={setDescription}
        />
      </label>
      <label className="field">
        Ссылка на источник в интернете
        <input type="url" inputMode="url" placeholder="https://…" value={url} onChange={(event) => setUrl(event.target.value)} />
      </label>
      {link === null && <p className="error">Это не похоже на ссылку. Пример: https://fertika.ru/…</p>}
      {link && (
        <p className="small">
          <a className="source-link" href={link} target="_blank" rel="noopener noreferrer">
            Открыть ссылку
          </a>
        </p>
      )}
      <div className="calc-grid">
        <label className="field">
          Единица учёта
          <SuggestInput value={unit} options={units} onChange={changeUnit} ariaLabel="Единица учёта" />
        </label>
        <div className="field">
          <span className="field-label">{separate ? `В одной ${materialUnit}` : `В одной упаковке, ${materialUnit}`}</span>
          {separate ? (
            <span className="measure-line">
              <input aria-label="В одной единице учёта" inputMode="decimal" placeholder="250" value={pack} onChange={(event) => setPack(event.target.value)} />
              <select aria-label="Единица содержимого" value={packUnit} onChange={(event) => setPackContentUnit(event.target.value)}>
                {packUnits.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </span>
          ) : (
            <input aria-label="В одной единице учёта" inputMode="decimal" placeholder="необязательно" value={pack} onChange={(event) => setPack(event.target.value)} />
          )}
        </div>
        {packInvalid && <p className="error span">Содержимое одной единицы — положительное число.</p>}
        {separate && (
          <p className="hint span">Потребность делится на ёмкость одной единицы. Для бутылки уксуса: 250 мл или 0,25 кг. В упаковке из одной бутылки получится число бутылок.</p>
        )}
      </div>
      <h3 className="block-title">Фотографии</h3>
      <PhotoFields ids={photoIds} notes={fileNotes} onChange={(ids, notes) => { setPhotoIds(ids); setFileNotes(notes) }} />
      <h3 className="block-title">Группы растений</h3>
      <p className="hint">Норма на м² и кратность — для растений: подставляются в связки с группами, для каждой культуры их можно изменить.</p>
      <div className="calc-grid">
        <div className="field span">
          <span className="field-label">Норма внесения на 1 м² (по умолчанию)</span>
          <span className="measure-line">
            <input aria-label="Число нормы на 1 м²" inputMode="decimal" placeholder="50" value={rate} onChange={(event) => setRate(event.target.value)} />
            <select aria-label="Единица нормы" value={rateUnit} onChange={(event) => setRateUnit(event.target.value)}>
              {units.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <span className="suffix">/ м²</span>
          </span>
        </div>
        <label className="field span">
          Как задать кратность по инструкции
          <select
            aria-label="Как задать кратность"
            value={instrKind}
            onChange={(event) => setInstrKind(event.target.value as 'none' | 'yearly' | 'season')}
          >
            <option value="none">Числом «раз за сезон»</option>
            <option value="yearly">Сроками в году (как в плане работ)</option>
            <option value="season">Расписанием в сезоне (как в плане работ)</option>
          </select>
        </label>
        {instrKind === 'none' ? (
          <label className="field">
            Раз за сезон (по умолчанию)
            <input aria-label="Раз за сезон" inputMode="numeric" placeholder="например: 3" value={applications} onChange={(event) => setApplications(event.target.value)} />
          </label>
        ) : (
          <label className="field">
            Раз за сезон (из графика)
            <span className="result-line">
              <input aria-label="Раз за сезон из графика" readOnly value={effectiveApps ? String(effectiveApps) : ''} placeholder="—" />
              <span className="suffix">подставляется в связки</span>
            </span>
          </label>
        )}
        <label className="field">
          На 1 раз (по связанным группам)
          <span className="result-line">
            <input aria-label="На 1 раз" readOnly value={num(plan.perUse)} placeholder="—" />
            <span className="suffix">{plan.perUse === undefined ? '' : plan.measureUnit}</span>
          </span>
        </label>
        {rateInvalid && <p className="error span">Норма — положительное число, обычно в граммах.</p>}
        {appsInvalid && <p className="error span">Кратность — целое число раз за сезон, не меньше 1.</p>}
        {seasonProblem && <p className="error span">{seasonProblem}</p>}
        {plan.warnings.map((warning) => (
          <p key={warning} className="hint span">
            {warning}
          </p>
        ))}
      </div>
      {instrKind === 'yearly' && (
        <PeriodsEditor periods={periods} onChange={setPeriods} legend="График по инструкции: сроки в году" />
      )}
      {instrKind === 'season' && (
        <SeasonEditor
          schedule={schedule}
          rhythm={rhythm}
          onSchedule={setSchedule}
          onRhythm={setRhythm}
          legend="График по инструкции: повтор в сезоне"
        />
      )}
      {consumable ? (
        <CareLinks
          showHeading={false}
          consumableId={consumable.id}
          returnPath={`/consumables?id=${consumable.id}`}
          draftConsumable={{
            unit: materialUnit,
            ratePerM2: parseQuantity(rate),
            rateUnit: parseQuantity(rate) ? rateUnit.trim() || 'г' : undefined,
            applications: effectiveApps,
            instructionRecurrence: instrKind === 'none' ? undefined : instrKind,
            instructionPeriods: instrKind === 'yearly' ? periods : undefined,
            instructionSchedule: instrKind === 'season' ? schedule : undefined,
            packQuantity: parseQuantity(pack),
            packUnit: separate && parseQuantity(pack) ? packUnit : undefined,
          }}
        />
      ) : (
        <p className="hint">Сохраните материал, затем свяжите его с группой растений и видом работ — так посчитается количество удобрения.</p>
      )}
      <h3 className="block-title">Оборудование</h3>
      <p className="hint">
        Расход на 1 раз — для работ по оборудованию без площади (уксус для бойлера, масло для косилки): подставляется в работу при добавлении материала, там его можно
        поправить. «Любое оборудование» — запасной расход, когда у конкретного он не задан.
      </p>
      <div className="calc-grid">
        <div className="field span">
          <span className="field-label">Любое оборудование (запасной)</span>
          <span className="measure-line">
            <input
              aria-label="Расход на 1 раз для оборудования"
              inputMode="decimal"
              placeholder="Например: 250 (уксус для бойлера)"
              value={perUse}
              onChange={(event) => setPerUse(event.target.value)}
            />
            <select aria-label="Единица расхода на 1 раз" value={perUseUnit} onChange={(event) => setPerUseUnit(event.target.value)}>
              {units.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </span>
        </div>
        {equipment.map(objectRateRow)}
        {(perUseInvalid || ratesInvalidIn(equipment)) && <p className="error span">Расход на 1 раз — положительное число.</p>}
      </div>
      {placeObjects.length > 0 && (
        <>
          <h3 className="block-title">Объекты</h3>
          <p className="hint">
            Отметка — справочная: где материал применяется. «Расход на 1 раз» — для работы по этому объекту без групп растений (например, побелка известью), он важнее
            нормы на площадь.
          </p>
          <div className="calc-grid">
            {placeObjects.map(objectRateRow)}
            {ratesInvalidIn(placeObjects) && <p className="error span">Расход на 1 раз — положительное число.</p>}
          </div>
        </>
      )}
      <h3 className="block-title">Итого на весь сезон для всех нужд</h3>
      {seasonNeed ? (
        <>
          {seasonNeed.lines.map((line, index) => (
            <p key={index} className="small">
              {line.label}: {line.text}
            </p>
          ))}
          <p>
            <strong>Итого: {seasonNeed.total}</strong>
          </p>
          <p className="hint">
            Связки групп растений и работы плана с этим материалом. Расход «на 1 раз» — из строк по оборудованию и объектам выше, у групп — норма на м² по площади.
          </p>
        </>
      ) : (
        <p className="hint">Сохраните материал — итог посчитается по связкам групп и работам плана.</p>
      )}
      <label className="field">
        Примечание
        <GrowingTextarea aria-label="Примечание" rows={2} value={note} onChange={setNote} />
      </label>
      <div className="actions">
        <ActionButton disabled={!name.trim() || nameTaken || rateInvalid || perUseInvalid || objectRateInvalid || packInvalid || appsInvalid || !!seasonProblem || link === null} onRun={() => save()}>
          Сохранить
        </ActionButton>
        {consumable && (
          <ActionButton secondary onRun={() => save(!consumable.active)}>
            {consumable.active ? 'В архив' : 'Вернуть из архива'}
          </ActionButton>
        )}
        {consumable && (
          <ActionButton
            secondary
            onRun={async () => {
              if (!confirm(`Удалить «${consumable.name}»? Материал попадёт в «Ещё → Корзина»: оттуда его можно вернуть или убрать навсегда. Из плана работ он скроется. Расход в уже записанных днях дневника останется.`)) return
              await repo.remove('consumables', consumable.id, consumable.revision)
              onClose()
            }}
          >
            Удалить
          </ActionButton>
        )}
        <button type="button" className="button secondary" onClick={onClose}>
          Отмена
        </button>
      </div>
    </section>
  )
}

export function ConsumablesScreen() {
  const loaded = useLiveQuery(() => db.consumables.filter((item) => !item.deletedAt).toArray(), [])
  const consumables = loaded ?? []
  const objects = useLiveQuery(() => db.objects.filter((item) => !item.deletedAt).toArray(), []) ?? []
  const year = Number(todayAtSite().date.slice(0, 4))
  const loadedEvents = useLiveQuery(() => db.events.toArray(), [])
  const usage = useMemo(() => usageByConsumable(loadedEvents ?? [], year), [loadedEvents, year])
  const route = useRoute()
  const requested = route.query.get('id')
  const fromWork = route.query.get('work')
  const returnTo = localPath(route.query.get('back'))
  const [editing, setEditing] = useState<{ id?: string } | null>(requested ? { id: requested } : null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [editing])

  const close = () => {
    setEditing(null)
    if (fromWork) navigate(`/works?work=${fromWork}`)
    else if (returnTo) navigate(returnTo)
    else if (requested) navigate('/consumables')
  }

  if (editing) {
    if (editing.id && !loaded) {
      return (
        <Screen title="Расходные материалы" help="consumables" onBack={close} tab="/more">
          <p className="hint">Загрузка…</p>
        </Screen>
      )
    }
    const consumable = consumables.find((item) => item.id === editing.id)
    if (editing.id && !consumable) {
      return (
        <Screen title="Расходные материалы" help="consumables" onBack={close} tab="/more">
          <p className="hint">Такого материала нет.</p>
        </Screen>
      )
    }
    return (
      <Screen title="Расходные материалы" help="consumables" onBack={close} tab="/more">
        <ConsumableForm key={editing.id ?? 'new'} consumable={consumable} consumables={consumables} objects={[...objects].sort(byName)} onClose={close} />
      </Screen>
    )
  }

  const objectNames = (ids: string[]) => ids.map((id) => objects.find((object) => object.id === id)?.name).filter(Boolean).join(', ')
  const active = consumables.filter((item) => item.active && includesAllWords(query, `${item.name} ${item.kind ?? ''} ${item.place ?? ''} ${item.description ?? ''}`)).sort(byName)
  const archived = consumables.filter((item) => !item.active).sort(byName)
  const placeGroups = groupByPlace(active)
  const showPlaces = placeGroups.some((group) => group.place)

  return (
    <Screen
      title="Расходные материалы"
      help="consumables"
      back="/more"
      tab="/more"
      add={{ label: 'Добавить материал', onClick: () => setEditing({}) }}
      actions={<SearchButton query={query} label="Поиск по материалам" placeholder="Например: уксус" onFind={setQuery} />}
    >
      <SearchQuery query={query} onClear={() => setQuery('')} />
      <p className="hint">
        Удобрения, средства защиты, семена, мульча. Здесь — само вещество: единица, фасовка и норма на м². Сколько внести за сезон считается в работе плана, где материал выбран.
        Для нового материала программа предложит полку, где уже лежат похожие.
      </p>
      {active.length === 0 && <EmptyState>Материалов пока нет. Добавьте их здесь или прямо в записи работы в дневнике.</EmptyState>}
      {placeGroups.map((group) => (
        <section key={group.place || 'none'}>
          {showPlaces && <h2 className="section-title">{group.place || 'Место не указано'}</h2>}
          <ul className="list">
            {group.items.map((item) => {
              const used = usage.get(item.id) ?? 0
              const rateLabel = item.ratePerM2
                ? `норма ${quantityText(item.ratePerM2, item.rateUnit || 'г')}/м²`
                : `единица: ${item.unit}`
              return (
                <li key={item.id}>
                  <button type="button" className="list-item" onClick={() => setEditing({ id: item.id })}>
                    <strong>{item.name}</strong>
                    <span className="muted">
                      {rateLabel}
                      {` · израсходовано в ${year}: ${quantityText(used, item.unit)}`}
                    </span>
                    {item.objectIds.length > 0 && <span className="small">Отмечен для: {objectNames(item.objectIds)}</span>}
                    {item.description && <span className="small">{item.description}</span>}
                    {item.note && <span className="small">{item.note}</span>}
                    {item.url && <span className="small muted">Источник: {urlHost(item.url)}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {archived.length > 0 && (
        <>
          <h2 className="section-title">Архив</h2>
          <ul className="list">
            {archived.map((item) => (
              <li key={item.id}>
                <button type="button" className="list-item" onClick={() => setEditing({ id: item.id })}>
                  <strong>{item.name}</strong>
                  <span className="muted">в архиве, расход в дневнике сохранён{item.place ? ` · ${item.place}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  )
}
