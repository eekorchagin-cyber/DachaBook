import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { localPath, navigate, useRoute } from '../app/router'
import { repo, type AppSettings } from '../app/store'
import { workTimes } from '../domain/applications'
import { parseNonNegative, parseQuantity, quantityText } from '../domain/consumables'
import { todayAtSite } from '../domain/dates'
import { isObservationHint, OBSERVATION_HINTS } from '../domain/observations'
import { HOUSE_CARE_LABEL, isPlantCareKind, isPlantCareWork, plantCareLabel, plantCareOverride, PLANT_CARE_LABEL } from '../domain/plantCare'
import { buyPackages, packagesFromStore, packagesToStore, rateAreas } from '../domain/purchases'
import { isOwnRate, materialBuy, objectPerUseRate, packsPlusText, workMaterialPlan, workRateAreas, type LinkedGroup, type RatedArea, type WorkRate } from '../domain/workMaterials'
import { GrowingTextarea } from '../ui/GrowingTextarea'
import type { ShoppingDraft } from '../domain/shopping'
import { addToShoppingList } from '../plan/shoppingActions'
import { deductStock } from '../plan/stockActions'
import { dueForShopping, plannedWorkUses } from '../domain/stock'
import { excerptAround, includesAllWords, normalizeText } from '../domain/diaryFilter'
import { periodText, scheduleText } from '../domain/labels'
import { errorText } from '../lib/format'
import type { Consumable, DiaryEvent, DocInput, PlanPeriod, PlanWork, PlantGroup, SeasonSchedule, WorkCondition } from '../domain/types'
import { attachPlanWork, dismissPlanSuggestions, linkedPlanEvents, markDone, removeArchivedWork, setSeason, skipOccurrence, undoMark } from '../plan/actions'
import { useWorkContext } from '../plan/context'
import { useWorkStatuses } from '../plan/useWorkStatuses'
import { dateText } from '../plan/frost'
import { isUpcoming, seasonStartYear, seasonWindow, workHistory, workStatus, WORK_STATES, type WorkStatus } from '../plan/status'
import { db } from '../storage/db'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { UsageDialog } from '../ui/UsageDialog'
import { EmptyState, Screen } from '../ui/Screen'
import { PhotoFields } from '../ui/PhotoFields'
import { defaultSchedule, PeriodsEditor, scheduleProblem, SeasonEditor } from '../ui/ScheduleEditors'
import { SearchButton, SearchQuery } from '../ui/SearchDialog'
import { ActionButton } from '../ui/Section'
import {
  emptyTiming,
  hasInstructionDates,
  instructionHint,
  instructionTiming,
  sameTiming,
  termsWord,
  timesSourceText,
  timesWord,
  timingTimes,
  timingWithAddedTerms,
  type InstructionAction,
  type WorkTiming,
} from '../domain/workTiming'

/** Окно сезона в том виде, в каком оно сохраняется: шаг или дни недели по выбранному режиму. */
function seasonScheduleOf(value: SeasonSchedule, mode: 'weeks' | 'days'): SeasonSchedule {
  return {
    fromMonth: value.fromMonth,
    fromDay: value.fromDay,
    toMonth: value.toMonth,
    toDay: value.toDay,
    ...(mode === 'days' ? { weekdays: [...(value.weekdays ?? [])].sort((a, b) => a - b) } : { everyWeeks: value.everyWeeks ?? 2 }),
    timeFrom: value.timeFrom || undefined,
    timeTo: value.timeTo || undefined,
  }
}

const GROUPS: { title: string; states: WorkStatus['state'][] }[] = [
  { title: 'Нужно уточнить', states: ['check'] },
  { title: 'Сейчас', states: ['overdue', 'ready'] },
  { title: 'Ждёт условий', states: ['waiting'] },
  { title: 'Скоро и позже', states: ['soon', 'postponed', 'planned'] },
  { title: 'Выполнено в этом году', states: ['done'] },
  { title: 'Пропущено в этом году', states: ['skipped'] },
]

const conditionText = (condition?: WorkCondition) =>
  !condition
    ? ''
    : condition.type === 'label' || condition.type === 'observation'
      ? condition.text
      : condition.type === 'beforeAutumnFrost'
        ? `за ${condition.leadDays} дн. до первых осенних заморозков`
        : `после весенних заморозков${condition.weekday === 6 ? ', в субботу' : ''}`

interface PlanSuggestion {
  key: string
  title: string
  count: number
  lastDate: string
  eventIds: string[]
  workKind?: string
  objectIds: string[]
}

/** Работы дневника этого года, которых ещё нет в плане. Одинаковый текст собирается в одно предложение. */
function planSuggestions(events: DiaryEvent[], year: string): PlanSuggestion[] {
  const groups = new Map<string, PlanSuggestion>()
  for (const event of events) {
    if (event.deletedAt || event.type !== 'work' || event.planWorkId || event.planSuggestionDismissed || !event.date.startsWith(year)) continue
    const sentence = event.comment.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/)[0] ?? ''
    const title = sentence.length <= 100 ? sentence : `${sentence.slice(0, 97)}…`
    if (!title) continue
    const key = normalizeText(title)
    const current = groups.get(key)
    if (!current) {
      groups.set(key, { key, title, count: 1, lastDate: event.date, eventIds: [event.id], workKind: event.workKind, objectIds: event.objectIds })
      continue
    }
    current.count += 1
    current.eventIds.push(event.id)
    if (event.date >= current.lastDate) {
      current.lastDate = event.date
      current.title = title
      current.workKind = event.workKind ?? current.workKind
      current.objectIds = event.objectIds.length ? event.objectIds : current.objectIds
    }
  }
  return [...groups.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate) || a.title.localeCompare(b.title, 'ru')).slice(0, 20)
}

function whenText(work: PlanWork): string {
  if (work.recurrence === 'season' && work.seasonSchedule) return scheduleText(work.seasonSchedule)
  if (work.recurrence === 'once') return ['один раз', periodText(work.periods)].filter(Boolean).join(', ')
  return periodText(work.periods)
}

/** Прошлые годы по дневнику: самая поздняя запись каждого года. */
function historyText(dates: string[], year: string): string {
  const byYear = new Map<string, string>()
  for (const date of dates) if (date.slice(0, 4) < year && !byYear.has(date.slice(0, 4))) byYear.set(date.slice(0, 4), date)
  return [...byYear.entries()]
    .slice(0, 6)
    .map(([y, date]) => `${y} — ${dateText(date)}`)
    .join('; ')
}

function WorkItem({
  work,
  history,
  status,
  objectNames,
  groupNames,
  plantCare,
  noteSnippet,
  today,
  onEdit,
}: {
  work: PlanWork
  history: string[]
  status: WorkStatus
  objectNames: string
  groupNames?: string
  /** Метка на карточке: уход за растениями или дом, техника, хозяйство. */
  plantCare: boolean
  noteSnippet?: string
  today: string
  onEdit: () => void
}) {
  const currentYear = work.recurrence === 'season' && work.seasonSchedule ? String(seasonStartYear(work.seasonSchedule, today)) : today.slice(0, 4)
  const [postpone, setPostpone] = useState<string | null>(null)
  const [usageAsk, setUsageAsk] = useState<{ date: string; rows: { id: string; name: string; quantity: string; unit: string }[] } | null>(null)
  const past = historyText(history, currentYear)
  const repeating = work.recurrence === 'season'
  const window = work.seasonSchedule ? seasonWindow(work.seasonSchedule, Number(currentYear)) : null
  const inSeason = (date: string) => (window ? date >= window.start && date <= window.end : date.startsWith(currentYear))
  const latestSkip = (work.skippedDates ?? []).filter(inSeason).sort().at(-1)
  const latestDone = (work.doneDates ?? []).filter(inSeason).sort().at(-1)
  const canUndo = !!work.seasons[currentYear] || !!latestSkip || !!latestDone
  const open = status.state !== 'done' && status.state !== 'skipped' && !(work.condition && status.state === 'planned')
  const diaryHref = `/diary/new?plan=${work.id}${status.date && status.date > today ? `&date=${status.date}` : ''}${status.date ? `&due=${status.date}` : ''}`
  const undoLabel =
    status.state === 'skipped'
      ? 'Вернуть в этот год'
      : latestSkip && (!latestDone || latestSkip >= latestDone)
        ? 'Отменить пропуск'
        : repeating
          ? 'Отменить последнее «сделано»'
          : 'Снова показать как несделанную'
  const line = [whenText(work), conditionText(work.condition), objectNames, groupNames ? `растения: ${groupNames}` : '', work.workKind].filter(Boolean).join(' · ')
  return (
    <li className={`work-item work-${status.state}${status.urgent ? ' urgent' : ''}`}>
      <button type="button" className="work-title" onClick={onEdit}>
        <strong>{work.title}</strong>
      </button>
      <p className="small">
        <span className={`work-state state-${status.state}`}>{WORK_STATES[status.state]}</span>
        {status.message && ` — ${status.message}`}
      </p>
      <p className="small muted">
        {line}
        <span className="tag care-mark">{plantCareLabel(plantCare)}</span>
      </p>
      {noteSnippet && <p className="small muted">В примечании: {noteSnippet}</p>}
      {past && <p className="small muted">По дневнику в прошлые годы: {past}</p>}
      {postpone !== null ? (
        <div className="actions">
          <input type="date" value={postpone} onChange={(event) => setPostpone(event.target.value)} aria-label="Новая дата" />
          <ActionButton
            disabled={!postpone}
            onRun={async () => {
              await setSeason(work.id, work.seasonSchedule ? String(seasonStartYear(work.seasonSchedule, postpone!)) : postpone!.slice(0, 4), { status: 'postponed', date: postpone! })
              setPostpone(null)
            }}
          >
            Перенести
          </ActionButton>
          <button type="button" className="button secondary" onClick={() => setPostpone(null)}>
            Отмена
          </button>
        </div>
      ) : (
        <div className="actions">
          {open &&
            (repeating ? (
              <>
                <button type="button" className="button small" onClick={() => navigate(diaryHref)}>
                  Сделано
                </button>
                {(status.state === 'ready' || status.state === 'overdue') && (
                  <ActionButton
                    secondary
                    onRun={async () => {
                      const date = status.date ?? today
                      const [consumables, groups, objects] = await Promise.all([
                        db.consumables.filter((item) => !item.deletedAt).toArray(),
                        db.plantGroups.toArray(),
                        db.objects.toArray(),
                      ])
                      const uses = plannedWorkUses(work, consumables, groups, objects)
                      if (uses.length === 0) {
                        await markDone(work.id, date)
                        return
                      }
                      setUsageAsk({
                        date,
                        rows: uses.map((use) => ({
                          id: use.consumableId,
                          name: use.name,
                          quantity: use.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 3, useGrouping: false }),
                          unit: use.unit,
                        })),
                      })
                    }}
                  >
                    Без записи в дневник
                  </ActionButton>
                )}
                <ActionButton secondary onRun={() => skipOccurrence(work.id, status.date ?? today)}>
                  Пропустить в этот раз
                </ActionButton>
              </>
            ) : (
              <>
                <button type="button" className="button small" onClick={() => navigate(diaryHref)}>
                  Выполнено
                </button>
                <button type="button" className="button secondary small" onClick={() => setPostpone(status.date && status.date > today ? status.date : '')}>
                  Перенести
                </button>
                <ActionButton
                  secondary
                  onRun={async () => {
                    if (
                      !confirm(
                        'Пропустить до следующего года? Работа останется в плане, в списке дел её не будет. Если нажали по ошибке — откройте блок «Пропущено в этом году» и нажмите «Вернуть в этот год».',
                      )
                    )
                      return
                    await setSeason(work.id, currentYear, { status: 'skipped' })
                  }}
                >
                  Пропустить в этом году
                </ActionButton>
              </>
            ))}
          {canUndo && (
            <ActionButton secondary onRun={() => undoMark(work.id, currentYear)}>
              {undoLabel}
            </ActionButton>
          )}
          <button type="button" className="button secondary small" onClick={onEdit}>
            Изменить
          </button>
          <ActionButton
            secondary
            onRun={async () => {
              if (!confirm('Убрать работу из плана? Она останется в архиве вместе с историей, её можно вернуть.')) return
              const fresh = await db.planWorks.get(work.id)
              if (!fresh) return
              await repo.update('planWorks', fresh.id, { active: false }, fresh.revision)
            }}
          >
            Убрать из плана
          </ActionButton>
        </div>
      )}
      {usageAsk &&
        createPortal(
          <UsageDialog
            title="Сколько материала ушло?"
            message={`Работа «${work.title}» будет отмечена сделанной. Укажите фактический расход — его спишем из запаса.`}
            rows={usageAsk.rows}
            onQuantity={(id, quantity) =>
              setUsageAsk((current) =>
                current ? { ...current, rows: current.rows.map((row) => (row.id === id ? { ...row, quantity } : row)) } : current,
              )
            }
            onCancel={() => setUsageAsk(null)}
            onConfirm={() => {
              const ask = usageAsk
              const uses = ask.rows.flatMap((row) => {
                const quantity = parseNonNegative(row.quantity)
                return quantity === undefined ? [] : [{ consumableId: row.id, quantity }]
              })
              if (uses.length !== ask.rows.length) return
              setUsageAsk(null)
              void (async () => {
                await deductStock(uses)
                await markDone(work.id, ask.date)
              })()
            }}
          />,
          document.body,
        )}
    </li>
  )
}

const num = (value: number | undefined) => (value === undefined ? '' : value.toLocaleString('ru-RU', { maximumFractionDigits: 3 }))

/** Число в поле запаса: без разделителя тысяч, чтобы его можно было прочитать обратно. */
const stockText = (value: number | undefined) =>
  value === undefined ? '' : value.toLocaleString('ru-RU', { maximumFractionDigits: 3, useGrouping: false })

function WorkMaterials({
  workId,
  consumableIds,
  stocks,
  times,
  areas,
  areaKind,
  groups,
  workKind,
  plantCare,
  timing,
  today,
  objectIds,
  objects,
  onAdd,
  onStock,
  onSave,
  onRemove,
  onEdit,
  onTakeInstruction,
  rates,
  rateUnits,
  units,
  onRate,
  onRateUnit,
  shopReady,
}: {
  workId?: string
  consumableIds: string[]
  stocks: Record<string, string>
  times: number
  /** Работа уже в окне двух недель до применения — иначе покупку в список не ставим. */
  shopReady: boolean
  areas: { name: string; areaM2?: number }[]
  areaKind: 'objects' | 'groups'
  groups: { id: string; name: string; areaM2?: number }[]
  workKind: string
  /** Уход за растениями: от отметки зависят подсказки у материалов. */
  plantCare: boolean
  /** Сроки работы в форме: с ними сравнивается инструкция материала. */
  timing: WorkTiming
  today: string
  /** Объекты и оборудование работы: по ним из карточки материала берётся расход на 1 раз. */
  objectIds: string[]
  /** Нужны для подсказки: по какому объекту взят расход из карточки материала. */
  objects: { id: string; name: string }[]
  onAdd: (id: string) => Promise<void>
  onStock: (id: string, value: string) => void
  onSave: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  onEdit: (id: string) => Promise<void>
  /** Перенести в работу график из инструкции материала. */
  onTakeInstruction: (item: Consumable, action: InstructionAction) => Promise<void>
  rates: Record<string, string>
  rateUnits: Record<string, string>
  units: string[]
  onRate: (id: string, value: string) => void
  onRateUnit: (id: string, value: string) => void
}) {
  const consumables = useLiveQuery(() => db.consumables.filter((item) => !item.deletedAt).toArray(), []) ?? []
  const selected = consumableIds
    .map((id) => consumables.find((item) => item.id === id))
    .filter((item): item is Consumable => !!item)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  const available = consumables.filter((item) => item.active && !consumableIds.includes(item.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  const drafts: ShoppingDraft[] = selected.flatMap((item) => {
    const { buy } = materialBuy(item, stocks[item.id] ?? '', times, areas, areaKind, groups, workKind, rates[item.id] ?? '', rateUnits[item.id] || item.unit, objectIds)
    if (!(buy && buy > 0)) return []
    return [{ consumableId: item.id, name: item.name, quantity: buy, unit: 'уп.', workId }]
  })
  return (
    <fieldset className="periods">
      <legend className="block-title">Материалы</legend>
      <p className="hint">
        {plantCare
          ? 'Для групп растений количество считается по площади каждой группы и норме её связки, а без связки — по общей норме материала. Число в поле «На 1 раз» — свой расход сразу для всей работы.'
          : 'Для дома, техники и хозяйства обычно указывают расход на 1 раз по инструкции на объекте. Пустое поле — по норме материала и площади объектов, если они заданы.'}
      </p>
      {selected.length === 0 && consumables.length > 0 && <p className="hint">К этой работе материалы не выбраны.</p>}
      {selected.map((item) => (
        <MaterialNeed
          key={item.id}
          item={item}
          stock={stocks[item.id] ?? ''}
          times={times}
          areas={areas}
          areaKind={areaKind}
          groups={groups}
          workKind={workKind}
          plantCare={plantCare}
          timing={timing}
          today={today}
          objectIds={objectIds}
          objects={objects}
          onStock={(value) => onStock(item.id, value)}
          onSave={() => onSave(item.id)}
          onRemove={() => onRemove(item.id)}
          onEdit={() => onEdit(item.id)}
          onTakeInstruction={(action) => onTakeInstruction(item, action)}
          rate={rates[item.id] ?? ''}
          rateUnit={rateUnits[item.id] || item.unit}
          units={units}
          onRate={(value) => onRate(item.id, value)}
          onRateUnit={(value) => onRateUnit(item.id, value)}
        />
      ))}
      {drafts.length > 0 && !shopReady && (
        <p className="hint">В список покупок материалы этой работы попадут не раньше чем за две недели до ожидаемого применения.</p>
      )}
      {drafts.length > 0 && shopReady && (
        <div className="actions">
          <ActionButton
            onRun={async () => {
              const result = await addToShoppingList(drafts)
              alert(
                result.added + result.updated > 0
                  ? `В «Купить»: ${[result.added ? `добавлено ${result.added}` : '', result.updated ? `обновлено ${result.updated}` : ''].filter(Boolean).join(', ')}.`
                  : 'Эти покупки уже есть в «Купить».',
              )
            }}
          >
            В «Купить»
          </ActionButton>
          <a className="button secondary" href="#/shopping">
            Открыть список
          </a>
        </div>
      )}
      {available.length > 0 && (
        <label className="field">
          Добавить материал
          <select
            aria-label="Добавить материал"
            value=""
            onChange={(event) => {
              const id = event.target.value
              if (id) void onAdd(id)
            }}
          >
            <option value="">Выберите из справочника</option>
            {available.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {consumables.length === 0 && <p className="hint">В справочнике пока нет материалов.</p>}
    </fieldset>
  )
}

function MaterialNeed({
  item,
  stock,
  times,
  areas,
  areaKind,
  groups,
  workKind,
  plantCare,
  timing,
  today,
  objectIds,
  objects,
  onStock,
  onSave,
  onRemove,
  onEdit,
  onTakeInstruction,
  rate,
  rateUnit,
  units,
  onRate,
  onRateUnit,
}: {
  item: Consumable
  stock: string
  times: number
  areas: RatedArea[]
  areaKind: 'objects' | 'groups'
  groups: LinkedGroup[]
  workKind: string
  plantCare: boolean
  timing: WorkTiming
  today: string
  /** Объекты и оборудование работы: по ним из карточки материала берётся расход на 1 раз. */
  objectIds: string[]
  /** Нужны для подсказки: по какому объекту взят расход из карточки материала. */
  objects: { id: string; name: string }[]
  onStock: (value: string) => void
  onSave: () => Promise<void>
  onRemove: () => Promise<void>
  onEdit: () => Promise<void>
  onTakeInstruction: (action: InstructionAction) => Promise<void>
  rate: string
  rateUnit: string
  units: string[]
  onRate: (value: string) => void
  onRateUnit: (value: string) => void
}) {
  const stockInvalid = !!stock.trim() && parseNonNegative(stock) === undefined
  const plan = workMaterialPlan(item, times, areas, areaKind, groups, workKind, rate, rateUnit, objectIds)
  const sources = plan.sources
  const instruction = instructionHint(item, timing, today)
  // Одно число внесений на весь расчёт; разное по группам — undefined.
  const sameTimes = sources.length > 0 && sources.every((source) => source.times === sources[0].times) ? sources[0].times : undefined
  const packs = item.packQuantity ? plan.unitsNeed : undefined
  const buy = buyPackages(packs, parseNonNegative(stock))
  const suggested = plan.perUse !== undefined && !rate.trim() ? num(plan.perUse) : rate
  const displayUnit = rate.trim() ? rateUnit : plan.measureUnit || rateUnit
  const perUseLabel = suggested.trim() ? `${suggested} ${displayUnit}` : ''
  // Расход «на 1 раз» из карточки материала: по объектам работы, иначе запасной «для оборудования».
  const byObject = objectPerUseRate(item, objectIds)
  const cardRate = byObject ?? (item.perUseQuantity !== undefined ? { quantity: item.perUseQuantity, unit: item.perUseUnit } : undefined)
  const perUseShown = parseQuantity(rate) ?? plan.perUse ?? cardRate?.quantity
  const perUsePacks = perUseShown === undefined ? undefined : packsPlusText(perUseShown, rate.trim() ? rateUnit : plan.measureUnit || cardRate?.unit || item.unit, item)
  // Подсказка о расходе из карточки материала — для работ без групп.
  const rateSources = objectIds.flatMap((id) => (item.perUseByObject?.[id] ? [id] : []))
  const fromMaterial =
    !rate.trim() && groups.length === 0 && cardRate
      ? ` Из карточки материала${rateSources.length === 1 ? ` (для ${objects.find((entry) => entry.id === rateSources[0])?.name ?? 'объекта'})` : ''}: ${quantityText(cardRate.quantity, cardRate.unit || item.unit)}.`
      : ''
  // Инструкцию с датами работа берёт целиком; число без дат — только дополняет недостающими сроками.
  const currentTimes = timingTimes(timing, today)
  const instructionNote = !instruction
    ? ''
    : instruction.dated
      ? `${instruction.matches ? 'Сроки как в инструкции' : emptyTiming(timing) ? 'Сроки работы не заданы. По инструкции' : 'По инструкции'} — ${instruction.text}`
      : instruction.matches
        ? ''
        : `По инструкции — ${instruction.text}${emptyTiming(timing) ? '. Сроки работы не заданы' : `, в работе ${currentTimes} ${timesWord(currentTimes)}`}`
  return (
    <div className="material-block">
      <div className="calc-grid">
        <p className="span">
          <button type="button" className="source-link button-link" onClick={() => void onEdit()}>
            {item.name}
          </button>
          {perUseLabel ? `, ${perUseLabel} на 1 раз` : ''}
        </p>
        {instructionNote && <p className="hint span">{instructionNote}</p>}
        {instruction?.action && (
          <p className="actions span">
            <ActionButton
              secondary
              onRun={() => {
                const action = instruction.action
                return action ? onTakeInstruction(action) : Promise.resolve()
              }}
            >
              {instruction.action.kind === 'take' ? 'Взять из инструкции' : `Добавить ${instruction.action.terms} ${termsWord(instruction.action.terms)}`}
            </ActionButton>
          </p>
        )}
        <label className="field span">
          На 1 раз для этой работы
          <span className="measure-line">
            <input
              aria-label={`На 1 раз ${item.name}`}
              inputMode="decimal"
              placeholder={plan.perUse !== undefined ? num(plan.perUse) : cardRate ? num(cardRate.quantity) : 'Например: 400'}
              value={rate}
              onChange={(event) => onRate(event.target.value)}
            />
            <select aria-label={`Единица на 1 раз ${item.name}`} value={rateUnit} onChange={(event) => onRateUnit(event.target.value)}>
              {units.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </span>
        </label>
        <p className="hint span">
          {rate.trim()
            ? `Свой расход этой работы — сразу на все её применения${perUsePacks ? ` (${perUsePacks})` : ''}. ${groups.length > 0 ? 'Очистите поле, чтобы снова считать по группам.' : 'Его можно поправить в этом поле.'}`
            : plan.perUse !== undefined
              ? `Подсказка из нормы×площадь: ${num(plan.perUse)} ${plan.measureUnit}${perUsePacks ? ` (${perUsePacks})` : ''}. ${groups.length > 0 ? 'Норму для группы меняют в карточке материала, ' : ''}своё число — в поле.`
              : plantCare
                ? `Группы растений не выбраны или без площади: выберите группу с площадью либо укажите расход на 1 раз вручную. Пустое поле — без расчёта.${fromMaterial}`
                : `Укажите расход на 1 раз по инструкции на объекте (масло, средство для техники). Пустое поле — без расчёта.${fromMaterial}`}
        </p>
        <label className="field span">
          Требуется на сезон
          <span className="result-line">
            <input aria-label={`Требуется на сезон ${item.name}`} readOnly value={num(plan.need)} placeholder="—" />
            <span className="suffix">{plan.need === undefined ? '' : plan.measureUnit}</span>
            {packs !== undefined && (
              <>
                <input aria-label={`Требуется упаковок ${item.name}`} readOnly value={num(packs)} />
                <span className="suffix">уп.</span>
              </>
            )}
          </span>
        </label>
        {plan.need !== undefined && sources.some((source) => source.times > 0) && (
          <p className="hint span">
            Учёт кратности: {timesSourceText(sources)}
            {instruction && instruction.count !== sameTimes ? ` · по инструкции материала — ${instruction.count}` : ''}
            {plan.formula ? ` · ${plan.formula}` : ''}
          </p>
        )}
        <label className="field">
          Запас сейчас
          <span className="result-line">
            <input aria-label={`Запас ${item.name}`} inputMode="decimal" placeholder="—" value={stock} onChange={(event) => onStock(event.target.value)} />
            <span className="suffix">уп.</span>
          </span>
        </label>
        <label className="field">
          Купить
          <span className="result-line">
            <input aria-label={`Купить ${item.name}`} readOnly value={num(buy)} placeholder="—" />
            <span className="suffix">уп.</span>
          </span>
        </label>
        {!item.packQuantity && <p className="hint span">Укажите в карточке материала, сколько в одной упаковке, — иначе запас и покупка в упаковках не считаются.</p>}
        {plan.warnings.map((warning) => (
          <p key={warning} className="hint span">
            {warning}
          </p>
        ))}
        {stockInvalid && <p className="error span">Запас — ноль или положительное число упаковок.</p>}
      </div>
      <div className="actions">
        <ActionButton disabled={stockInvalid} onRun={onSave}>
          Сохранить
        </ActionButton>
        <button type="button" className="button secondary" onClick={() => void onEdit()}>
          Изменить
        </button>
        <ActionButton secondary onRun={onRemove}>
          Удалить
        </ActionButton>
      </div>
    </div>
  )
}

function WorkForm({
  work,
  suggestion,
  settings,
  objects,
  equipment,
  plantGroups,
  presetGroupId,
  presetObjectId,
  onClose,
  onRemoveArchived,
}: {
  work?: PlanWork
  suggestion?: PlanSuggestion
  settings: AppSettings
  objects: { id: string; name: string; areaM2?: number }[]
  /** Оборудование участка: выбирается отдельным блоком, хранится в тех же объектах работы. */
  equipment: { id: string; name: string }[]
  plantGroups: PlantGroup[]
  presetGroupId?: string
  presetObjectId?: string
  onClose: () => void
  onRemoveArchived?: () => void
}) {
  const [title, setTitle] = useState(work?.title ?? suggestion?.title ?? '')
  const [workKind, setWorkKind] = useState(work?.workKind ?? suggestion?.workKind ?? '')
  /** Уход за растениями; undefined — как у вида работы в справочнике. */
  const [plantCare, setPlantCare] = useState<boolean | undefined>(work?.plantCare)
  const [showPlantGroups, setShowPlantGroups] = useState(false)
  const [objectIds, setObjectIds] = useState(work?.objectIds ?? suggestion?.objectIds ?? (presetObjectId ? [presetObjectId] : []))
  const [plantGroupIds, setPlantGroupIds] = useState<string[]>(work?.plantGroupIds ?? (presetGroupId ? [presetGroupId] : []))
  const [recurrence, setRecurrence] = useState<PlanWork['recurrence']>(work?.recurrence ?? 'yearly')
  const [periods, setPeriods] = useState<PlanPeriod[]>(work?.periods ?? (suggestion ? [{ month: Number(suggestion.lastDate.slice(5, 7)) }] : []))
  const [schedule, setSchedule] = useState<SeasonSchedule>(work?.seasonSchedule ?? defaultSchedule(suggestion?.lastDate))
  const [rhythm, setRhythm] = useState<'weeks' | 'days'>(work?.seasonSchedule?.weekdays?.length ? 'days' : 'weeks')
  const [conditionType, setConditionType] = useState<'' | WorkCondition['type']>(work?.condition?.type ?? '')
  const [conditionLabel, setConditionLabel] = useState(
    work?.condition?.type === 'label' || work?.condition?.type === 'observation' ? work.condition.text : '',
  )
  const [leadDays, setLeadDays] = useState(String(work?.condition?.type === 'beforeAutumnFrost' ? work.condition.leadDays : 7))
  const [note, setNote] = useState(work?.note ?? '')
  const [consumableIds, setConsumableIds] = useState<string[]>(work?.consumableIds ?? [])
  /** Только то, что пользователь ввёл в поле «На 1 раз» при открытом редакторе; остальное берётся из работы. */
  const [rateText, setRateText] = useState<Record<string, string>>({})
  const [rateUnits, setRateUnits] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(work?.consumableRates ?? {}).map(([id, rate]) => [id, rate.unit ?? ''])),
  )
  const [photoIds, setPhotoIds] = useState(work?.photoIds ?? [])
  const [fileNotes, setFileNotes] = useState(work?.fileNotes ?? {})
  const [workId, setWorkId] = useState(work?.id)
  const [revision, setRevision] = useState(work?.revision)
  const [stocks, setStocks] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [suggestionLinked, setSuggestionLinked] = useState(!suggestion || !!work)
  const consumables = useLiveQuery(() => db.consumables.filter((item) => !item.deletedAt).toArray(), []) ?? []
  const events = useLiveQuery(() => db.events.toArray(), []) ?? []
  const workContext = useWorkContext()
  const toggle = (id: string) => setObjectIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]))
  const toggleGroup = (id: string) => setPlantGroupIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]))
  const today = todayAtSite().date
  const previewSchedule = recurrence === 'season' ? seasonScheduleOf(schedule, rhythm) : undefined
  const timing: WorkTiming = { recurrence, periods, schedule: previewSchedule, rhythm, conditionType, conditionLabel }
  const times = workTimes({ recurrence, periods: recurrence === 'season' ? [] : periods, seasonSchedule: previewSchedule }, today)
  const shownPlantCare = plantCare ?? isPlantCareKind(workKind, settings.nonPlantWorkKinds)
  const plantCareHint = !workKind
    ? plantCare === undefined
      ? 'Вид работы не указан — по умолчанию это уход за растениями.'
      : 'Вид работы не указан.'
    : plantCare === undefined
      ? `Как у вида работы «${workKind}» в справочнике.`
      : `Только для этой работы: у вида работы «${workKind}» в справочнике — ${plantCareLabel(isPlantCareKind(workKind, settings.nonPlantWorkKinds)).toLowerCase()}.`
  /** Блок групп растений скрыт у работ дома и хозяйства, пока группы не выбраны и его не попросили показать. */
  const showPlantBlock = shownPlantCare || plantGroupIds.length > 0 || showPlantGroups
  const chosenMaterials = consumables.filter((item) => consumableIds.includes(item.id))
  /** Материал, чьи сроки по инструкции совпадают со сроками работы. */
  const timingSource = chosenMaterials.find((item) => hasInstructionDates(item) && instructionHint(item, timing, today)?.matches)
  /** Материал, чьё число внесений взято в работу с месяцами по порядку от текущего. */
  const spreadSource = chosenMaterials.find((item) => {
    if (hasInstructionDates(item)) return false
    const suggested = instructionTiming(item, today)
    return !!suggested && sameTiming(timing, suggested)
  })
  const rated = rateAreas(
    plantGroups.filter((group) => plantGroupIds.includes(group.id)).map((group) => ({ name: group.name, areaM2: group.areaM2 })),
    objects.filter((object) => objectIds.includes(object.id)).map((object) => ({ name: object.name, areaM2: object.areaM2 })),
  )
  const stockOf = (id: string) => {
    const typed = stocks[id]
    if (typed !== undefined) return typed
    const item = consumables.find((entry) => entry.id === id)
    return item ? stockText(packagesFromStore(item.stockQuantity, item)) : ''
  }

  /**
   * Число в поле «На 1 раз»: введённое вручную или записанное в работе как своё.
   * Раньше при сохранении работа запоминала и расчёт «площадь × норма материала» — он не считается своим, расход считается по группам заново.
   */
  const storedAreas = workRateAreas(work ?? { plantGroupIds: [], objectIds: [] }, plantGroups, objects).areas
  const rateTextOf = (id: string): string => {
    if (id in rateText) return rateText[id]
    const stored = work?.consumableRates?.[id]
    const item = consumables.find((entry) => entry.id === id)
    return stored && (!item || isOwnRate(stored, item, storedAreas)) ? String(stored.quantity) : ''
  }
  const shownRates = Object.fromEntries(consumableIds.map((id) => [id, rateTextOf(id)]))

  /** next — сроки, которые нужно записать, если они отличаются от полей формы: например, только что взятые из инструкции. */
  const buildInput = (ids: string[], active: boolean, next: WorkTiming = timing, extraRates?: Record<string, WorkRate>): DocInput<PlanWork> | undefined => {
    const problem = next.recurrence === 'season' ? scheduleProblem(next.schedule ?? schedule, next.rhythm) : ''
    if (problem) {
      setError(problem)
      return undefined
    }
    if (!title.trim()) {
      setError('Сначала укажите, что сделать.')
      return undefined
    }
    setError('')
    // Своим расходом считается только число, введённое вручную: расчёт по группам работа делает заново при каждом открытии.
    // extraRates — подставленная норма для оборудования из карточки материала, пока поле не заполнено руками.
    const consumableRates = Object.fromEntries(
      ids.flatMap((id) => {
        const manual = parseQuantity(rateTextOf(id))
        if (manual) return [[id, { quantity: manual, unit: rateUnits[id] || undefined }]]
        const suggested = extraRates?.[id]
        return suggested ? [[id, { quantity: suggested.quantity, unit: suggested.unit || undefined }]] : []
      }),
    )
    const { recurrence: repeats, conditionType: conditionKind, conditionLabel: text } = next
    const condition: WorkCondition | undefined =
      repeats === 'yearly' && conditionKind === 'beforeAutumnFrost'
        ? { type: 'beforeAutumnFrost', leadDays: Math.max(1, Number(leadDays) || 7) }
        : repeats === 'yearly' && conditionKind === 'afterSpringFrost'
          ? { type: 'afterSpringFrost', weekday: 6, calmDays: 3 }
          : repeats === 'yearly' && conditionKind === 'observation' && text
            ? { type: 'observation', text }
            : repeats === 'yearly' && conditionKind === 'label' && text
              ? { type: 'label', text }
              : undefined
    const seasonSchedule: SeasonSchedule | undefined = repeats === 'season' ? seasonScheduleOf(next.schedule ?? schedule, next.rhythm) : work?.seasonSchedule
    return {
      title: title.trim(),
      workKind: workKind || undefined,
      plantCare: plantCareOverride(plantCare, workKind, settings.nonPlantWorkKinds),
      objectIds,
      plantGroupIds,
      note: note.trim() || undefined,
      recurrence: repeats,
      periods: repeats === 'season' ? [] : next.periods,
      condition,
      seasonSchedule,
      doneDates: work?.doneDates,
      skippedDates: work?.skippedDates,
      historyWords: work?.historyWords,
      sourceDraftId: work?.sourceDraftId,
      consumableIds: ids,
      consumableRates,
      photoIds,
      fileNotes,
      seasons: work?.seasons ?? {},
      active,
    }
  }

  /** Записывает работу и список её материалов. Запас материалов не трогает. */
  const writeWork = async (ids: string[], active = work?.active ?? true, next?: WorkTiming, extraRates?: Record<string, WorkRate>): Promise<PlanWork | undefined> => {
    const input = buildInput(ids, active, next, extraRates)
    if (!input) return undefined
    const creating = !workId || !revision
    const saved = creating ? await repo.create('planWorks', input) : await repo.update('planWorks', workId, input, revision)
    setWorkId(saved.id)
    setRevision(saved.revision)
    setConsumableIds(ids)
    if (suggestion && !suggestionLinked) {
      await attachPlanWork(suggestion.eventIds, saved.id)
      setSuggestionLinked(true)
    }
    return saved
  }

  const applyTiming = (next: WorkTiming) => {
    setRecurrence(next.recurrence)
    setPeriods(next.periods)
    if (next.schedule) setSchedule(next.schedule)
    setRhythm(next.rhythm)
    setConditionType(next.conditionType)
    setConditionLabel(next.conditionLabel)
  }

  const addMaterial = async (id: string) => {
    if (consumableIds.includes(id)) return
    try {
      const item = consumables.find((entry) => entry.id === id)
      // У работы без сроков график берётся из инструкции материала и сохраняется вместе с ним.
      const next = item && emptyTiming(timing) ? instructionTiming(item, today) : undefined
      // В работу без групп растений расход на 1 раз берётся из карточки материала — по объектам работы, иначе запасной «для оборудования»; его можно поправить.
      const suggested = item
        ? objectPerUseRate(item, objectIds) ?? (item.perUseQuantity !== undefined ? { quantity: item.perUseQuantity, unit: item.perUseUnit } : undefined)
        : undefined
      const technical = suggested && plantGroupIds.length === 0 && !rateTextOf(id).trim() ? { [id]: suggested } : undefined
      const saved = await writeWork([...consumableIds, id], undefined, next, technical)
      if (next && saved) applyTiming(next)
      if (technical && saved && item && suggested) {
        setRateText((current) => ({ ...current, [id]: String(suggested.quantity) }))
        const unit = suggested.unit
        if (unit) setRateUnits((current) => ({ ...current, [id]: unit }))
      }
    } catch (caught) {
      setError(errorText(caught))
    }
  }

  /** График из инструкции материала — в работу. Записанная работа сохраняется сразу, новая — вместе с остальным. */
  const takeInstruction = async (item: Consumable, action: InstructionAction) => {
    const next = action.kind === 'add' ? timingWithAddedTerms(timing, action.terms, today) : instructionTiming(item, today)
    if (!next) return
    if (workId && revision && !(await writeWork(consumableIds, undefined, next))) return
    applyTiming(next)
  }

  const removeMaterial = async (id: string) => {
    if (!confirm('Убрать материал из этой работы? В справочнике он останется.')) return
    const saved = await writeWork(consumableIds.filter((item) => item !== id))
    if (!saved) return
    setStocks((current) => {
      if (current[id] === undefined) return current
      const next = { ...current }
      delete next[id]
      return next
    })
  }

  const saveStock = async (id: string) => {
    const current = await db.consumables.get(id)
    if (!current || current.deletedAt) return
    const shown = stockOf(id)
    const packs = parseNonNegative(shown)
    if (shown.trim() && packs === undefined) return
    const stockQuantity = packagesToStore(packs, current)
    if (stockQuantity !== current.stockQuantity && !(stockQuantity === undefined && current.stockQuantity === undefined)) {
      await repo.update('consumables', id, { stockQuantity }, current.revision)
    }
    setStocks((draft) => ({ ...draft, [id]: stockText(packagesFromStore(stockQuantity, current)) }))
  }

  const openMaterial = async (id: string) => {
    const saved = await writeWork(consumableIds)
    if (!saved) return
    navigate(`/consumables?id=${id}&work=${saved.id}`)
  }

  const save = async (active = work?.active ?? true) => {
    const saved = await writeWork(consumableIds, active)
    if (saved) onClose()
  }

  const byCalendar = recurrence === 'yearly' && !conditionType
  const showCalendarPeriods = recurrence === 'once' || byCalendar
  const showSeasonWindow = recurrence === 'season'

  return (
    <section className="card work-form">
      <h2 className="block-title">{work ? 'Изменить работу' : 'Новая работа'}</h2>

      <h3 className="block-title">Описание работы</h3>
      <label className="field">
        Что сделать
        <input value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="field">
        Вид работы
        <select value={workKind} onChange={(event) => setWorkKind(event.target.value)}>
          <option value="">Не указан</option>
          {settings.workKinds.map((kind) => (
            <option key={kind}>{kind}</option>
          ))}
        </select>
      </label>
      <div className="field care-choice">
        <span>К чему относится</span>
        <div className="segmented" role="group" aria-label="К чему относится работа">
          <button type="button" className={shownPlantCare ? 'active' : ''} onClick={() => setPlantCare(plantCareOverride(true, workKind, settings.nonPlantWorkKinds))}>
            {PLANT_CARE_LABEL}
          </button>
          <button type="button" className={!shownPlantCare ? 'active' : ''} onClick={() => setPlantCare(plantCareOverride(false, workKind, settings.nonPlantWorkKinds))}>
            {HOUSE_CARE_LABEL}
          </button>
        </div>
        <p className="hint">{plantCareHint}</p>
      </div>

      <h3 className="block-title">Сроки проведения</h3>
      <div className="timing-block">
        {timingSource && <p className="hint">Сроки совпадают с инструкцией «{timingSource.name}».</p>}
        {spreadSource && (
          <p className="hint">
            Число внесений как в инструкции «{spreadSource.name}»; месяцы расставлены по порядку с текущего — поправьте их под свою инструкцию.
          </p>
        )}
        {recurrence === 'yearly' && (
          <label className="field">
            Условие по срокам
            <select
              value={conditionType === 'observation' || conditionType === 'label' ? `${conditionType}:${conditionLabel}` : conditionType}
              onChange={(event) => {
                const value = event.target.value
                if (value.startsWith('observation:')) {
                  setConditionType('observation')
                  setConditionLabel(value.slice('observation:'.length))
                  return
                }
                if (value.startsWith('label:')) {
                  setConditionType('label')
                  setConditionLabel(value.slice('label:'.length))
                  return
                }
                setConditionType(value as typeof conditionType)
                setConditionLabel('')
              }}
            >
              <option value="">Нет — задать месяц и неделю ниже</option>
              <option value="beforeAutumnFrost">До первых осенних заморозков</option>
              <option value="afterSpringFrost">После весенних заморозков, в ближайшую субботу</option>
              {[...new Set([...OBSERVATION_HINTS, ...(conditionType === 'observation' && conditionLabel ? [conditionLabel] : [])])].map((text) => (
                <option key={`observation:${text}`} value={`observation:${text}`}>
                  {text}
                </option>
              ))}
              {[...new Set([...(conditionType === 'label' && conditionLabel ? [conditionLabel] : []), ...settings.workConditions.filter((text) => !isObservationHint(text))])].map((text) => (
                <option key={`label:${text}`} value={`label:${text}`}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        )}
        {recurrence === 'yearly' && conditionType === 'afterSpringFrost' && (
          <p className="hint">Срок берётся из условия: после весенних заморозков, в ближайшую субботу. Календарные месяцы не нужны.</p>
        )}
        {recurrence === 'yearly' && conditionType === 'observation' && conditionLabel && (
          <p className="hint">Срок берётся из условия: работа станет готовой, когда в дневнике этого года появится наблюдение «{conditionLabel}».</p>
        )}
        {recurrence === 'yearly' && conditionType === 'label' && conditionLabel && (
          <p className="hint">
            «{conditionLabel}» — подпись из справочника. День работы она не назначает: отметьте выполнение, когда на участке так и произошло. Календарные месяцы не нужны.
          </p>
        )}
        {recurrence === 'yearly' && conditionType === 'beforeAutumnFrost' && (
          <label className="field">
            За сколько дней до заморозков напоминать
            <input inputMode="numeric" value={leadDays} onChange={(event) => setLeadDays(event.target.value)} />
          </label>
        )}
        <label className="field">
          Когда повторять
          <select
            value={recurrence}
            onChange={(event) => {
              const next = event.target.value as PlanWork['recurrence']
              setRecurrence(next)
              if (next !== 'yearly') {
                setConditionType('')
                setConditionLabel('')
              }
            }}
          >
            <option value="yearly">Каждый год</option>
            <option value="season">В сезоне</option>
            <option value="once">Один раз</option>
          </select>
        </label>
        {showSeasonWindow && (
          <SeasonEditor schedule={schedule} rhythm={rhythm} onSchedule={setSchedule} onRhythm={setRhythm} legend="Когда в году" />
        )}
        {showCalendarPeriods && <PeriodsEditor periods={periods} onChange={setPeriods} />}
        {recurrence === 'yearly' && byCalendar && periods.length === 0 && (
          <p className="hint">Без месяца или условия работа попадёт в план в блок «Нужно уточнить» — задайте срок, чтобы она появилась среди дел на дату.</p>
        )}
        {recurrence === 'once' && periods.length === 0 && (
          <p className="hint">Укажите месяц (и при желании неделю), когда сделать эту работу.</p>
        )}
      </div>

      {equipment.length > 0 && (
        <>
          <h3 className="block-title">Оборудование</h3>
          <fieldset className="chips">
            <legend className="visually-hidden">Оборудование</legend>
            {equipment.map((item) => (
              <label key={item.id} className={objectIds.includes(item.id) ? 'chip active' : 'chip'}>
                <input type="checkbox" checked={objectIds.includes(item.id)} onChange={() => toggle(item.id)} />
                {item.name}
              </label>
            ))}
          </fieldset>
          <p className="hint">Работа по оборудованию (косилка, бойлер) не связана с растениями: расход материала на 1 раз подставляется из его карточки или задаётся вручную.</p>
        </>
      )}

      {objects.length > 0 && (
        <>
          <h3 className="block-title">Объекты</h3>
          <fieldset className="chips">
            <legend className="visually-hidden">Объекты</legend>
            {objects.map((object) => (
              <label key={object.id} className={objectIds.includes(object.id) ? 'chip active' : 'chip'}>
                <input type="checkbox" checked={objectIds.includes(object.id)} onChange={() => toggle(object.id)} />
                {object.name}
              </label>
            ))}
          </fieldset>
        </>
      )}

      {plantGroups.length > 0 && !showPlantBlock && (
        <p className="hint">
          Для дома, техники и хозяйства группы растений не нужны.{' '}
          <button type="button" className="source-link button-link" onClick={() => setShowPlantGroups(true)}>
            Выбрать группы растений
          </button>
        </p>
      )}
      {plantGroups.length > 0 && showPlantBlock && (
        <>
          <h3 className="block-title">Группы растений</h3>
          <fieldset className="chips">
            <legend className="visually-hidden">Группы растений</legend>
            {plantGroups.map((group) => (
              <label key={group.id} className={plantGroupIds.includes(group.id) ? 'chip active' : 'chip'}>
                <input type="checkbox" checked={plantGroupIds.includes(group.id)} onChange={() => toggleGroup(group.id)} />
                {group.name}
                {group.areaM2 !== undefined ? ` · ${group.areaM2} м²` : ''}
              </label>
            ))}
          </fieldset>
          <p className="hint">
            Норму удобрений считают по площади группы растений (трава газонная), а не по объекту участка (газон): на объекте могут быть и другие культуры. Если группы выбраны, площадь объектов в расчёт не входит — двойного учёта нет. Сколько нужно группе, видно в её карточке и в связке материала с видом работ.
          </p>
        </>
      )}

      <WorkMaterials
        workId={workId}
        consumableIds={consumableIds}
        stocks={Object.fromEntries(consumableIds.map((id) => [id, stockOf(id)]))}
        times={times}
        areas={rated.areas}
        areaKind={rated.areaKind}
        groups={plantGroups.filter((group) => plantGroupIds.includes(group.id)).map((group) => ({ id: group.id, name: group.name, areaM2: group.areaM2 }))}
        workKind={workKind}
        plantCare={shownPlantCare}
        timing={timing}
        today={today}
        objectIds={objectIds}
        objects={objects}
        onAdd={addMaterial}
        onTakeInstruction={takeInstruction}
        onStock={(id, value) => setStocks((current) => ({ ...current, [id]: value }))}
        onSave={saveStock}
        onRemove={removeMaterial}
        onEdit={openMaterial}
        rates={shownRates}
        rateUnits={rateUnits}
        units={settings.consumableUnits}
        onRate={(id, value) => setRateText((current) => ({ ...current, [id]: value }))}
        onRateUnit={(id, value) => setRateUnits((current) => ({ ...current, [id]: value }))}
        shopReady={(() => {
          const shopWork = work ?? {
            id: '',
            title,
            objectIds,
            plantGroupIds,
            recurrence,
            periods: recurrence === 'season' ? [] : periods,
            seasonSchedule: previewSchedule,
            seasons: {},
            active: true,
          }
          const status = workStatus(shopWork as PlanWork, work ? workHistory(work, events) : [], workContext)
          return dueForShopping(status, today)
        })()}
      />

      <h3 className="block-title">Фотографии</h3>
      <PhotoFields ids={photoIds} notes={fileNotes} onChange={(ids, notes) => { setPhotoIds(ids); setFileNotes(notes) }} />

      <h3 className="block-title">Примечания</h3>
      <label className="field">
        <span className="visually-hidden">Примечания</span>
        <GrowingTextarea aria-label="Примечания" rows={3} value={note} onChange={setNote} />
      </label>

      {error && <p className="error">{error}</p>}
      <div className="actions">
        <ActionButton disabled={!title.trim()} onRun={() => save()}>
          Сохранить
        </ActionButton>
        {work && (
          <ActionButton secondary onRun={() => save(!work.active)}>
            {work.active ? 'Убрать из плана' : 'Вернуть в план'}
          </ActionButton>
        )}
        {work && !work.active && onRemoveArchived && (
          <button type="button" className="button secondary" onClick={onRemoveArchived}>
            Удалить
          </button>
        )}
        <button type="button" className="button secondary" onClick={onClose}>
          Отмена
        </button>
      </div>
    </section>
  )
}

function ClimateNote() {
  const { climate, climateRange, climateYears, today } = useWorkContext()
  if (!climate || !climateRange) return null
  const year = today.slice(0, 4)
  const range = (summary?: { median: string; earliest: string; latest: string }) =>
    summary ? `обычно около ${dateText(`${year}-${summary.median}`)} (с ${dateText(`${year}-${summary.earliest}`)} по ${dateText(`${year}-${summary.latest}`)})` : 'нет данных'
  return (
    <details className="card climate">
      <summary>
        <strong>Заморозки на участке за {climateRange}</strong>
      </summary>
      <p className="small">Последние весенние — {range(climate.spring)}.</p>
      <p className="small">Первые осенние — {range(climate.autumn)}.</p>
      <ul className="small muted">
        {(climateYears ?? []).map((item) => (
          <li key={item.year}>
            {item.year}: весной до {item.lastSpring ? dateText(item.lastSpring) : '—'}, осенью с {item.firstAutumn ? dateText(item.firstAutumn) : '—'}
          </li>
        ))}
      </ul>
      <p className="small muted">По архиву Open-Meteo для координат участка: заморозок — сутки, когда воздух на высоте 2 м остывал ниже 0 °C. Это модельная оценка, а не измерение на участке. Такие дни сами появляются в дневнике как наблюдения.</p>
    </details>
  )
}

export function WorksScreen({ settings }: { settings: AppSettings }) {
  const { list, works, context } = useWorkStatuses()
  const objects = useLiveQuery(() => db.objects.toArray(), []) ?? []
  const plantGroups = useLiveQuery(() => db.plantGroups.toArray(), []) ?? []
  const events = useLiveQuery(() => db.events.toArray(), []) ?? []
  const route = useRoute()
  const requested = route.query.get('work')
  const back = localPath(route.query.get('back'))
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id?: string; suggestion?: PlanSuggestion; groupId?: string; objectId?: string } | null>(
    requested === 'new'
      ? { groupId: route.query.get('group') ?? undefined, objectId: route.query.get('object') ?? undefined }
      : requested
        ? { id: requested }
        : null,
  )
  const [removing, setRemoving] = useState<PlanWork | null>(null)
  const [diaryAsk, setDiaryAsk] = useState<{ title: string; eventIds: string[] } | null>(null)
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [editing])

  const close = () => {
    setEditing(null)
    if (back) navigate(back)
    else if (requested) navigate('/works')
  }

  if (editing) {
    if (editing.id && works === undefined) {
      return (
        <Screen title="План работ" help="works" onBack={close} tab="/more">
          <p className="hint">Загрузка…</p>
        </Screen>
      )
    }
    const work = works?.find((item) => item.id === editing.id)
    if (editing.id && works && !work) {
      return (
        <Screen title="План работ" help="works" onBack={close} tab="/more">
          <p className="hint">Такой работы нет.</p>
        </Screen>
      )
    }
    const formEquipment = objects.filter((object) => !object.deletedAt && object.type === 'equipment' && (object.active || work?.objectIds.includes(object.id)))
    const formObjects = objects.filter((object) => !object.deletedAt && object.type !== 'equipment' && (object.active || work?.objectIds.includes(object.id)))
    return (
      <Screen title="План работ" help="works" onBack={close} tab="/more">
        <WorkForm
          key={editing.id ?? editing.suggestion?.key ?? 'new'}
          work={work}
          suggestion={editing.suggestion}
          settings={settings}
          objects={formObjects}
          equipment={formEquipment}
          plantGroups={plantGroups.filter((group) => !group.deletedAt && (group.active || work?.plantGroupIds.includes(group.id))).sort((a, b) => a.name.localeCompare(b.name, 'ru'))}
          presetGroupId={editing.groupId}
          presetObjectId={editing.objectId}
          onClose={close}
          onRemoveArchived={work && !work.active ? () => setRemoving(work) : undefined}
        />
        <ArchiveDeleteDialogs
          work={removing}
          diaryAsk={diaryAsk}
          onCancel={() => setRemoving(null)}
          onRemoved={async (linked) => {
            setRemoving(null)
            close()
            if (linked.length) setDiaryAsk({ title: work?.title ?? removing?.title ?? 'работа', eventIds: linked })
          }}
          onDiaryCancel={() => setDiaryAsk(null)}
          onDiaryConfirm={async () => {
            if (!diaryAsk) return
            await removeArchivedWorkDiary(diaryAsk.eventIds)
            setDiaryAsk(null)
          }}
        />
      </Screen>
    )
  }

  const names = (ids: string[], source: { id: string; name: string }[]) => ids.map((id) => source.find((item) => item.id === id)?.name).filter(Boolean).join(', ')
  const objectNames = (ids: string[]) => names(ids, objects)
  const groupLabel = (ids: string[]) => {
    const label = names(ids, plantGroups)
    return label ? `растения: ${label}` : ''
  }
  /** Текст, который и так виден на карточке. Примечание сюда не входит: его показываем отдельно, только если слово нашлось там. */
  const visibleText = (work: PlanWork, extra = '') =>
    [
      work.title,
      work.workKind,
      objectNames(work.objectIds),
      groupLabel(work.plantGroupIds),
      plantCareLabel(isPlantCareWork(work, settings.nonPlantWorkKinds)),
      whenText(work),
      conditionText(work.condition),
      extra,
    ]
      .filter(Boolean)
      .join(' ')
  const noteOnly = (work: PlanWork, visible: string) => {
    if (!work.note || includesAllWords(query, visible) || !includesAllWords(query, `${visible} ${work.note}`)) return undefined
    return excerptAround(query, work.note)
  }
  const matchesWork = (work: PlanWork, extra = '') => includesAllWords(query, `${visibleText(work, extra)} ${work.note ?? ''}`)
  const archived = (works ?? []).filter((work) => !work.active && matchesWork(work))
  const closed = list.filter((item) => item.status.closed && matchesWork(item.work, `${WORK_STATES[item.status.state]} ${item.status.message ?? ''}`))
  const allSuggestions = planSuggestions(events, context.today.slice(0, 4))
  const suggestions = allSuggestions.filter((item) => includesAllWords(query, [item.title, item.workKind].filter(Boolean).join(' ')))
  const groups = GROUPS.map((group) => ({
    ...group,
    items: list.filter((item) => !item.status.closed && group.states.includes(item.status.state) && matchesWork(item.work, `${WORK_STATES[item.status.state]} ${item.status.message ?? ''}`)),
  })).filter((group) => group.items.length > 0)
  const hasWorks = (works?.length ?? 0) > 0 || allSuggestions.length > 0
  const visible = groups.length + suggestions.length + closed.length + archived.length

  return (
    <Screen
      title="План работ"
      help="works"
      back="/more/works"
      tab="/more"
      add={{ label: 'Новая работа', onClick: () => setEditing({}) }}
      actions={<SearchButton query={query} label="Поиск по плану работ" placeholder="Например: гортензии" onFind={setQuery} />}
    >
      <div className="actions plan-actions">
        <a className="button secondary" href="#/plan">
          Из черновика Evernote
        </a>
      </div>
      <SearchQuery query={query} onClear={() => setQuery('')} />
      {!settings.plotLocation && (
        <p className="hint">
          Для работ, зависящих от заморозков, нужны координаты участка: <a href="#/settings?part=plot-location">«Ещё → Участок → Координаты для погоды»</a>.
        </p>
      )}
      <ClimateNote />
      {works && !hasWorks && <EmptyState>Работ пока нет. Добавьте свою или перенесите из черновика Evernote.</EmptyState>}
      {works && hasWorks && visible === 0 && <EmptyState>Ничего не найдено. Измените запрос или сбросьте поиск.</EmptyState>}
      {groups.map((group) => (
        <section key={group.title}>
          <h2 className="section-title">{group.title}</h2>
          {group.title === 'Нужно уточнить' && (
            <p className="hint">Нет месяца, условия или расписания — откройте работу и задайте срок. Пока срока нет, она не попадает в «Сейчас», хотя уже есть в общем плане (в том числе если добавили из карточки объекта).</p>
          )}
          {group.title === 'Пропущено в этом году' && (
            <p className="hint">Если пропустили по ошибке — «Вернуть в этот год». Сама работа из плана не удаляется.</p>
          )}
          <ul className="list">
            {group.items.map((item) => (
              <WorkItem
                key={item.work.id}
                {...item}
                today={context.today}
                objectNames={objectNames(item.work.objectIds)}
                groupNames={names(item.work.plantGroupIds, plantGroups)}
                plantCare={isPlantCareWork(item.work, settings.nonPlantWorkKinds)}
                noteSnippet={noteOnly(item.work, visibleText(item.work, `${WORK_STATES[item.status.state]} ${item.status.message ?? ''}`))}
                onEdit={() => setEditing({ id: item.work.id })}
              />
            ))}
          </ul>
        </section>
      ))}
      {suggestions.length > 0 && (
        <section>
          <h2 className="section-title">Предложения из дневника этого года</h2>
          <p className="hint">Это ещё не план. «В план» добавляет работу, «Удалить из предложений» только скрывает её здесь. Записи дневника остаются.</p>
          <ul className="list">
            {suggestions.map((item) => (
              <li key={item.key} className="work-item">
                <strong>{item.title}</strong>
                <p className="small muted">
                  {item.count > 1 ? `${item.count} раз в дневнике, последний ${dateText(item.lastDate)}` : dateText(item.lastDate)}
                  {item.workKind ? ` · ${item.workKind}` : ''}
                </p>
                <div className="actions">
                  <button type="button" className="button small" onClick={() => setEditing({ suggestion: item })}>
                    В план
                  </button>
                  <ActionButton
                    secondary
                    onRun={async () => {
                      if (!confirm('Удалить из предложений? Записи дневника останутся.')) return
                      await dismissPlanSuggestions(item.eventIds)
                    }}
                  >
                    Удалить из предложений
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {closed.length > 0 && (
        <section>
          <h2 className="section-title">Больше не повторяются</h2>
          <ul className="list">
            {closed.map((item) => {
              const snippet = noteOnly(item.work, visibleText(item.work, `${WORK_STATES[item.status.state]} ${item.status.message ?? ''}`))
              return (
                <li key={item.work.id}>
                  <button type="button" className="list-item" onClick={() => setEditing({ id: item.work.id })}>
                    <strong>{item.work.title}</strong>
                    <span className="muted">сделано и не повторяется</span>
                    {snippet && <span className="small">В примечании: {snippet}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {archived.length > 0 && (
        <section>
          <h2 className="section-title">Архив</h2>
          <ul className="list">
            {archived.map((work) => {
              const snippet = noteOnly(work, visibleText(work))
              return (
                <li key={work.id} className="list-row">
                  <button type="button" className="list-item" onClick={() => setEditing({ id: work.id })}>
                    <strong>{work.title}</strong>
                    <span className="muted">в архиве, история сохранена</span>
                    {snippet && <span className="small">В примечании: {snippet}</span>}
                  </button>
                  <button type="button" className="button secondary small" onClick={() => setRemoving(work)}>
                    Удалить
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <ArchiveDeleteDialogs
        work={removing}
        diaryAsk={diaryAsk}
        onCancel={() => setRemoving(null)}
        onRemoved={async (linked) => {
          const title = removing?.title ?? 'работа'
          setRemoving(null)
          if (linked.length) setDiaryAsk({ title, eventIds: linked })
        }}
        onDiaryCancel={() => setDiaryAsk(null)}
        onDiaryConfirm={async () => {
          if (!diaryAsk) return
          await removeArchivedWorkDiary(diaryAsk.eventIds)
          setDiaryAsk(null)
        }}
      />
    </Screen>
  )
}

async function removeArchivedWorkDiary(eventIds: string[]): Promise<void> {
  for (const id of eventIds) {
    const event = await db.events.get(id)
    if (!event || event.deletedAt) continue
    await repo.remove('events', event.id, event.revision)
  }
}

function ArchiveDeleteDialogs({
  work,
  diaryAsk,
  onCancel,
  onRemoved,
  onDiaryCancel,
  onDiaryConfirm,
}: {
  work: PlanWork | null
  diaryAsk: { title: string; eventIds: string[] } | null
  onCancel: () => void
  onRemoved: (linkedIds: string[]) => Promise<void>
  onDiaryCancel: () => void
  onDiaryConfirm: () => Promise<void>
}) {
  return (
    <>
      {work &&
        createPortal(
          <ConfirmDialog
            title="Удалить из архива?"
            message={`Удалить работу «${work.title}» из архива плана? Её можно будет вернуть из корзины. Записи в дневнике останутся, пока вы отдельно не подтвердите их удаление.`}
            confirmLabel="Удалить"
            onCancel={onCancel}
            onConfirm={() => {
              void (async () => {
                const linked = (await linkedPlanEvents(work.id)).map((event) => event.id)
                await removeArchivedWork(work.id)
                await onRemoved(linked)
              })()
            }}
          />,
          document.body,
        )}
      {diaryAsk &&
        createPortal(
          <ConfirmDialog
            title="Удалить записи из дневника?"
            message={`Работа «${diaryAsk.title}» убрана из архива. Удалить также ${diaryAsk.eventIds.length} ${diaryAsk.eventIds.length === 1 ? 'запись' : 'записей'} из дневника об этой работе? Если не подтвердить, записи останутся.`}
            confirmLabel="Удалить записи"
            cancelLabel="Оставить в дневнике"
            onCancel={onDiaryCancel}
            onConfirm={() => void onDiaryConfirm()}
          />,
          document.body,
        )}
    </>
  )
}

/** Карточка на главном экране: что делать сейчас и в ближайшие две недели, предупреждения о заморозках. */
export function UpcomingWorksCard() {
  const { list } = useWorkStatuses()
  const upcoming = list.filter((item) => !item.status.closed && isUpcoming(item.status)).slice(0, 5)
  return (
    <section className="card">
      <div className="card-header">
        <h2>Ближайшие работы</h2>
        <a className="small source-link" href="#/works">
          Весь план
        </a>
      </div>
      {upcoming.length === 0 ? (
        <p className="hint">На ближайшие две недели работ нет. План — в «Ещё → План работ».</p>
      ) : (
        <ul className="upcoming">
          {upcoming.map(({ work, status }) => (
            <li key={work.id} className={status.urgent ? 'urgent' : ''}>
              <a href="#/works">
                <strong>{work.title}</strong>
              </a>
              <span className="small">
                <span className={`work-state state-${status.state}`}>{WORK_STATES[status.state]}</span>
                {status.message && ` — ${status.message}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

