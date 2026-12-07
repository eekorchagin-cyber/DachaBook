import { workTimes } from './applications'
import { periodText, scheduleShortText } from './labels'
import type { Consumable, PlanPeriod, PlanWork, SeasonSchedule, WorkCondition } from './types'

/** Сроки работы в карточке плана: повтор, сроки по календарю, окно сезона и условие. */
export interface WorkTiming {
  recurrence: PlanWork['recurrence']
  periods: PlanPeriod[]
  schedule?: SeasonSchedule
  rhythm: 'weeks' | 'days'
  conditionType: '' | WorkCondition['type']
  conditionLabel: string
}

/** Инструкция материала: кратность числом или графиком — те же поля, что в связках с группами. */
export type Instruction = Pick<Consumable, 'applications' | 'instructionRecurrence' | 'instructionPeriods' | 'instructionSchedule'>

export function plural(count: number, one: string, few: string, many: string): string {
  const ten = count % 10
  const hundred = count % 100
  if (ten === 1 && hundred !== 11) return one
  if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)) return few
  return many
}

export const timesWord = (count: number): string => plural(count, 'раз', 'раза', 'раз')

/** «срок» с правильным окончанием: 2 срока, 5 сроков. */
export const termsWord = (count: number): string => plural(count, 'срок', 'срока', 'сроков')

/** Откуда взято число внесений для одной группы растений или объекта. */
export interface CountSource {
  name?: string
  times: number
  /** Число взято из связки материала с группой, а не из сроков работы. */
  byLink: boolean
}

/** «3 раза по срокам работы», «по связке с группой — 3 раза», а если числа разные — по каждой группе. */
export function timesSourceText(sources: CountSource[]): string {
  if (sources.length === 0) return ''
  const times = sources[0].times
  if (sources.every((source) => source.times === times)) {
    const count = `${times} ${timesWord(times)}`
    return sources.some((source) => source.byLink) ? `по связке с группой — ${count}` : `${count} по срокам работы`
  }
  return sources.map((source) => `${source.name} — ${source.times} ${timesWord(source.times)} ${source.byLink ? 'по связке' : 'по срокам работы'}`).join('; ')
}

/** У работы нет ни сроков, ни условия: такая работа стоит в блоке «Нужно уточнить». */
export function emptyTiming(timing: Pick<WorkTiming, 'recurrence' | 'periods' | 'conditionType'>): boolean {
  return timing.recurrence === 'yearly' && timing.periods.length === 0 && !timing.conditionType
}

/** В инструкции есть даты — их можно взять в работу целиком, а не только число внесений. */
export function hasInstructionDates(item: Instruction): boolean {
  if (item.instructionRecurrence === 'yearly') return (item.instructionPeriods?.length ?? 0) > 0
  return item.instructionRecurrence === 'season' && !!item.instructionSchedule
}

/** Сроки по порядку с текущего месяца; после декабря — с января. Неделя не задаётся. */
export function spreadMonths(count: number, today: string): PlanPeriod[] {
  const start = Number(today.slice(5, 7))
  return Array.from({ length: count }, (_, index) => ({ month: ((start - 1 + index) % 12) + 1 }))
}

/** Сроки работы по инструкции материала; undefined — предложить нечего. */
export function instructionTiming(item: Instruction, today: string): WorkTiming | undefined {
  const periods = item.instructionPeriods ?? []
  if (item.instructionRecurrence === 'yearly' && periods.length > 0) {
    return { recurrence: 'yearly', periods: periods.map((period) => ({ ...period })), rhythm: 'weeks', conditionType: '', conditionLabel: '' }
  }
  const source = item.instructionSchedule
  if (item.instructionRecurrence === 'season' && source) {
    const schedule: SeasonSchedule = { ...source, ...(source.weekdays ? { weekdays: [...source.weekdays] } : {}) }
    return { recurrence: 'season', periods: [], schedule, rhythm: schedule.weekdays?.length ? 'days' : 'weeks', conditionType: '', conditionLabel: '' }
  }
  const count = item.applications ?? 0
  if (!Number.isInteger(count) || count < 2) return undefined
  return { recurrence: 'yearly', periods: spreadMonths(count, today), rhythm: 'weeks', conditionType: '', conditionLabel: '' }
}

/** Сколько раз за сезон приходятся такие сроки. */
export function timingTimes(timing: WorkTiming, today: string): number {
  return workTimes(
    { recurrence: timing.recurrence, periods: timing.recurrence === 'season' ? [] : timing.periods, seasonSchedule: timing.recurrence === 'season' ? timing.schedule : undefined },
    today,
  )
}

/** Сроки работы совпадают с предложенными: тот же повтор, те же месяцы и недели или то же окно и шаг. Условие сроков означает «не совпадает». */
export function sameTiming(timing: WorkTiming, other: WorkTiming): boolean {
  if (timing.recurrence !== other.recurrence || timing.conditionType) return false
  if (other.recurrence === 'season') {
    const first = timing.schedule
    const second = other.schedule
    if (!first || !second) return false
    if (first.fromMonth !== second.fromMonth || first.fromDay !== second.fromDay || first.toMonth !== second.toMonth || first.toDay !== second.toDay) return false
    const days = (schedule: SeasonSchedule) => [...(schedule.weekdays ?? [])].sort((a, b) => a - b).join(',')
    return days(first) === days(second) && (!!first.weekdays?.length || (first.everyWeeks ?? 2) === (second.everyWeeks ?? 2))
  }
  const key = (periods: PlanPeriod[]) => periods.map((period) => `${period.month}:${period.week ?? ''}`).sort().join(',')
  return key(timing.periods) === key(other.periods)
}

/** «3 раза за сезон: май; июнь; июль» — для предложения под материалом и пометки о сроке. */
export function timingText(timing: WorkTiming, today: string): string {
  const times = timingTimes(timing, today)
  const dates = timing.recurrence === 'season' && timing.schedule ? scheduleShortText(timing.schedule) : periodText(timing.periods)
  return `${times} ${timesWord(times)} за сезон${dates ? `: ${dates}` : ''}`
}

/** Кнопка под материалом: взять график инструкции вместо сроков работы или добавить недостающие сроки. */
export type InstructionAction = { kind: 'take' } | { kind: 'add'; terms: number }

/** Что сказать о инструкции материала под ним в карточке работы. */
export interface InstructionHint {
  /** «3 раза за сезон: май; июнь»; если в инструкции только число — «3 раза за сезон». */
  text: string
  dated: boolean
  count: number
  /** Сроки или число внесений работы уже такие, как в инструкции. */
  matches: boolean
  /** undefined — предложить нечего. */
  action?: InstructionAction
}

export function instructionHint(item: Instruction, timing: WorkTiming, today: string): InstructionHint | undefined {
  const suggested = instructionTiming(item, today)
  if (!suggested) return undefined
  const count = timingTimes(suggested, today)
  if (hasInstructionDates(item)) {
    const matches = sameTiming(timing, suggested)
    return { text: timingText(suggested, today), dated: true, count, matches, action: matches ? undefined : { kind: 'take' } }
  }
  // Число без дат не задаёт месяцы: работа следует инструкции, когда сроков в ней столько же.
  const text = `${count} ${timesWord(count)} за сезон`
  if (emptyTiming(timing)) return { text, dated: false, count, matches: false, action: { kind: 'add', terms: count } }
  if (timingTimes(timing, today) === count) return { text, dated: false, count, matches: true }
  const short = timing.recurrence === 'yearly' && timing.periods.length > 0 && timing.periods.length < count
  return { text, dated: false, count, matches: false, action: short ? { kind: 'add', terms: count - timing.periods.length } : undefined }
}

/** Сроки после «Добавить N сроков»: месяцы идут подряд за последним сроком работы, у работы без сроков — с текущего месяца. */
export function timingWithAddedTerms(timing: WorkTiming, terms: number, today: string): WorkTiming {
  const last = timing.periods.reduce((latest, period) => Math.max(latest, period.month), 0)
  const months = last ? Array.from({ length: terms }, (_, index) => ({ month: ((last + index) % 12) + 1 })) : spreadMonths(terms, today)
  return { ...timing, recurrence: 'yearly', periods: [...timing.periods, ...months] }
}
