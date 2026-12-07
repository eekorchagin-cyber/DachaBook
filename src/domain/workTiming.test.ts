import { describe, expect, it } from 'vitest'
import { scheduleShortText } from './labels'
import {
  emptyTiming,
  hasInstructionDates,
  instructionHint,
  instructionTiming,
  sameTiming,
  spreadMonths,
  termsWord,
  timingText,
  timingTimes,
  timingWithAddedTerms,
  timesSourceText,
  type WorkTiming,
} from './workTiming'

const TODAY = '2026-12-06'
const byDates = { applications: 3, instructionRecurrence: 'yearly' as const, instructionPeriods: [{ month: 5 }, { month: 6, week: 2 }, { month: 7 }] }
const bySchedule = { applications: 7, instructionRecurrence: 'season' as const, instructionSchedule: { fromMonth: 6, fromDay: 1, toMonth: 8, toDay: 31, everyWeeks: 2 } }
const byCount = { applications: 3 }

describe('сроки работы по инструкции материала', () => {
  it('инструкция со сроками в году даёт ежегодную работу с теми же сроками', () => {
    const timing = instructionTiming(byDates, TODAY)
    expect(timing).toEqual({ recurrence: 'yearly', periods: [{ month: 5 }, { month: 6, week: 2 }, { month: 7 }], rhythm: 'weeks', conditionType: '', conditionLabel: '' })
    expect(timing?.periods).not.toBe(byDates.instructionPeriods)
  })

  it('инструкция с расписанием в сезоне даёт работу в сезоне с тем же окном и шагом', () => {
    const timing = instructionTiming(bySchedule, TODAY)
    expect(timing?.recurrence).toBe('season')
    expect(timing?.schedule).toEqual(bySchedule.instructionSchedule)
    expect(timing?.rhythm).toBe('weeks')
    expect(timing?.periods).toEqual([])
  })

  it('дни недели в инструкции включают режим «по дням недели»', () => {
    const timing = instructionTiming({ ...bySchedule, instructionSchedule: { ...bySchedule.instructionSchedule, everyWeeks: undefined, weekdays: [4, 1] } }, TODAY)
    expect(timing?.rhythm).toBe('days')
    expect(timing?.schedule?.weekdays).toEqual([4, 1])
  })

  it('инструкция только с числом даёт ежегодную работу с таким числом сроков', () => {
    const timing = instructionTiming(byCount, TODAY)
    expect(timing).toEqual({ recurrence: 'yearly', periods: [{ month: 12 }, { month: 1 }, { month: 2 }], rhythm: 'weeks', conditionType: '', conditionLabel: '' })
    expect(hasInstructionDates(byCount)).toBe(false)
    expect(hasInstructionDates(byDates)).toBe(true)
    expect(hasInstructionDates(bySchedule)).toBe(true)
  })

  it('месяцы для сроков идут по порядку и после декабря начинаются с января', () => {
    expect(spreadMonths(4, '2026-11-15')).toEqual([{ month: 11 }, { month: 12 }, { month: 1 }, { month: 2 }])
    expect(spreadMonths(2, '2026-05-01')).toEqual([{ month: 5 }, { month: 6 }])
  })

  it('без инструкции или с одним внесением предлагать нечего', () => {
    expect(instructionTiming({}, TODAY)).toBeUndefined()
    expect(instructionTiming({ applications: 1 }, TODAY)).toBeUndefined()
    expect(instructionTiming({ applications: 0, instructionRecurrence: 'yearly', instructionPeriods: [] }, TODAY)).toBeUndefined()
  })

  it('пустые сроки — это ежегодная работа без сроков и условия', () => {
    expect(emptyTiming({ recurrence: 'yearly', periods: [], conditionType: '' })).toBe(true)
    expect(emptyTiming({ recurrence: 'yearly', periods: [{ month: 5 }], conditionType: '' })).toBe(false)
    expect(emptyTiming({ recurrence: 'yearly', periods: [], conditionType: 'label' })).toBe(false)
    expect(emptyTiming({ recurrence: 'once', periods: [], conditionType: '' })).toBe(false)
  })
})

describe('сравнение сроков работы с инструкцией', () => {
  const dated = instructionTiming(byDates, TODAY)!

  it('сроки по календарю совпадают в любом порядке', () => {
    expect(sameTiming({ ...dated, periods: [{ month: 7 }, { month: 5 }, { month: 6, week: 2 }] }, dated)).toBe(true)
    expect(sameTiming({ ...dated, periods: [{ month: 5 }, { month: 6 }, { month: 7 }] }, dated)).toBe(false)
    expect(sameTiming({ ...dated, periods: [{ month: 5 }] }, dated)).toBe(false)
  })

  it('другой повтор или условие сроков — не совпадает', () => {
    expect(sameTiming({ ...dated, recurrence: 'season' }, dated)).toBe(false)
    expect(sameTiming({ ...dated, conditionType: 'label', conditionLabel: 'Снег сошёл' }, dated)).toBe(false)
  })

  it('расписание в сезоне сравнивается по окну и шагу', () => {
    const season = instructionTiming(bySchedule, TODAY)!
    expect(sameTiming(season, season)).toBe(true)
    expect(sameTiming({ ...season, schedule: { ...bySchedule.instructionSchedule, toDay: 15 } }, season)).toBe(false)
    expect(sameTiming({ ...season, schedule: { ...bySchedule.instructionSchedule, everyWeeks: 1 } }, season)).toBe(false)
    expect(sameTiming({ ...season, schedule: bySchedule.instructionSchedule }, season)).toBe(true)
  })
})

describe('текст предложения', () => {
  it('называет число внесений и сроки по календарю', () => {
    const timing = instructionTiming(byDates, TODAY)!
    expect(timingTimes(timing, TODAY)).toBe(3)
    expect(timingText(timing, TODAY)).toBe('3 раза за сезон: май; июн, нед. 2; июл')
  })

  it('называет число внесений и окно с шагом', () => {
    const timing = instructionTiming(bySchedule, TODAY)!
    expect(timingTimes(timing, TODAY)).toBe(7)
    expect(scheduleShortText(bySchedule.instructionSchedule)).toBe('каждые 2 нед., с 1 июн по 31 авг')
    expect(timingText(timing, TODAY)).toBe('7 раз за сезон: каждые 2 нед., с 1 июн по 31 авг')
  })

  it('для расписания по дням недели считает эти дни', () => {
    const timing = instructionTiming({ ...bySchedule, instructionSchedule: { fromMonth: 6, fromDay: 1, toMonth: 6, toDay: 30, weekdays: [1, 4] } }, TODAY)!
    expect(timingText(timing, TODAY)).toBe('9 раз за сезон: по пн, чт, с 1 июн по 30 июн')
  })

  it('окно через Новый год помечает конец следующим годом', () => {
    expect(scheduleShortText({ fromMonth: 11, fromDay: 15, toMonth: 3, toDay: 20, everyWeeks: 1 })).toBe('каждую неделю, с 15 ноя по 20 мар следующего года')
  })

  it('для числа без дат показывает расставленные месяцы', () => {
    const timing = instructionTiming(byCount, TODAY)!
    expect(timingText(timing, TODAY)).toBe('3 раза за сезон: дек; янв; фев')
  })

  it('подсказка знает, взяты ли сроки в работу', () => {
    const dated = instructionTiming(byDates, TODAY)!
    expect(instructionHint(byDates, dated, TODAY)).toEqual({ text: '3 раза за сезон: май; июн, нед. 2; июл', dated: true, count: 3, matches: true })
    expect(instructionHint(byDates, { ...dated, periods: [{ month: 5 }] }, TODAY)).toMatchObject({ matches: false, action: { kind: 'take' } })
    expect(instructionHint({ applications: 1 }, dated, TODAY)).toBeUndefined()
  })

  it('инструкция с числом без дат считается взятой, когда сроков в работе столько же', () => {
    const own = { recurrence: 'yearly', periods: [{ month: 5 }, { month: 6 }, { month: 7 }], rhythm: 'weeks', conditionType: '', conditionLabel: '' } as WorkTiming
    expect(instructionHint(byCount, own, TODAY)).toEqual({ text: '3 раза за сезон', dated: false, count: 3, matches: true })
  })

  it('инструкция с числом предлагает только недостающие сроки', () => {
    const one = { recurrence: 'yearly', periods: [{ month: 5 }], rhythm: 'weeks', conditionType: '', conditionLabel: '' } as WorkTiming
    expect(instructionHint(byCount, one, TODAY)).toMatchObject({ matches: false, action: { kind: 'add', terms: 2 } })
    const empty = { ...one, periods: [] } as WorkTiming
    expect(instructionHint(byCount, empty, TODAY)).toMatchObject({ action: { kind: 'add', terms: 3 } })
    const many = { ...one, periods: [{ month: 1 }, { month: 2 }, { month: 3 }, { month: 4 }] } as WorkTiming
    expect(instructionHint(byCount, many, TODAY)).toMatchObject({ matches: false, action: undefined })
    const season = { ...one, recurrence: 'season', periods: [], schedule: bySchedule.instructionSchedule } as WorkTiming
    expect(instructionHint(byCount, season, TODAY)).toMatchObject({ matches: false, action: undefined })
  })

  it('«Добавить N сроков» дополняет работу, а не заменяет её сроки', () => {
    const november = { recurrence: 'yearly', periods: [{ month: 11 }], rhythm: 'weeks', conditionType: '', conditionLabel: '' } as WorkTiming
    expect(timingWithAddedTerms(november, 2, TODAY).periods).toEqual([{ month: 11 }, { month: 12 }, { month: 1 }])
    expect(timingWithAddedTerms({ ...november, periods: [] }, 3, TODAY).periods).toEqual([{ month: 12 }, { month: 1 }, { month: 2 }])
  })
})

describe('откуда взято число внесений', () => {
  it('сроки работы дают одно число', () => {
    expect(timesSourceText([{ times: 3, byLink: false }])).toBe('3 раза по срокам работы')
    expect(timesSourceText([{ times: 1, byLink: false }])).toBe('1 раз по срокам работы')
  })

  it('связка с группой называется источником', () => {
    expect(timesSourceText([{ name: 'Яблони', times: 4, byLink: true }])).toBe('по связке с группой — 4 раза')
    expect(timesSourceText([{ name: 'Яблони', times: 4, byLink: true }, { name: 'Груша', times: 4, byLink: false }])).toBe('по связке с группой — 4 раза')
  })

  it('если числа разные, показывается каждая группа', () => {
    expect(timesSourceText([{ name: 'Яблони', times: 4, byLink: true }, { name: 'Груша', times: 2, byLink: false }])).toBe('Яблони — 4 раза по связке; Груша — 2 раза по срокам работы')
  })

  it('без источников текста нет', () => {
    expect(timesSourceText([])).toBe('')
  })

  it('кнопка предлагает 2 срока, 3 срока и 5 сроков', () => {
    expect(termsWord(2)).toBe('срока')
    expect(termsWord(3)).toBe('срока')
    expect(termsWord(5)).toBe('сроков')
    expect(termsWord(11)).toBe('сроков')
    expect(termsWord(21)).toBe('срок')
  })
})
