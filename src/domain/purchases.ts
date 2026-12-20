import { quantityText } from './consumables'
import type { DiaryEvent } from './types'

const MASS: Record<string, number> = { г: 1, кг: 1000 }
const VOLUME: Record<string, number> = { мл: 1, л: 1000 }

export type PurchaseSource = 'rate' | 'season' | 'history' | 'none'

export interface PurchaseArea {
  name: string
  areaM2?: number
}

export type AreaKind = 'objects' | 'groups'

/** Если у работы выбраны группы, норма считается по их площади. Иначе — по площади объектов. */
export function rateAreas(groups: PurchaseArea[], objects: PurchaseArea[]): { areas: PurchaseArea[]; areaKind: AreaKind } {
  return groups.length > 0 ? { areas: groups, areaKind: 'groups' } : { areas: objects, areaKind: 'objects' }
}

export interface PurchasePlan {
  source: PurchaseSource
  /** В чём посчитаны perUse и need: килограммы, литры или сама единица учёта. */
  measureUnit: string
  /** Сколько нужно на сезон, в measureUnit. */
  need?: number
  /** Сколько уходит за одно внесение, в measureUnit. */
  perUse?: number
  formula?: string
  used: number
  /** Запас в единице учёта. Нет числа — запас не задан. */
  stock?: number
  /** Та же потребность в единицах учёта, если они не совпадают с measureUnit, либо число упаковок. */
  unitsNeed?: number
  toBuy?: number
  /** Целые упаковки, когда учёт ведётся в кг или л, а пачка задана отдельно. */
  packs?: number
  warnings: string[]
}

function unitKey(unit: string): string {
  return unit.toLowerCase().replace(/ё/g, 'е').replace(/\.$/, '').trim()
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * Перевод для фасовки: г ↔ кг, мл ↔ л и между массой и объёмом как 1 мл = 1 г.
 * Уксус: 250 мл и 0,25 кг — одна и та же бутылка.
 */
export function convertPackQuantity(quantity: number, from: string, to: string): number | null {
  const direct = convertQuantity(quantity, from, to)
  if (direct !== null) return direct
  const sourceKey = unitKey(from)
  const targetKey = unitKey(to)
  const grams = MASS[sourceKey] ? quantity * MASS[sourceKey] : VOLUME[sourceKey] ? quantity * VOLUME[sourceKey] : undefined
  if (grams === undefined) return null
  if (MASS[targetKey]) return grams / MASS[targetKey]
  if (VOLUME[targetKey]) return grams / VOLUME[targetKey]
  return null
}

/**
 * Сколько упаковок в указанном количестве.
 * Учёт в кг или л — деление на фасовку. Учёт в бутылках — потребность в миллилитрах делится на ёмкость бутылки
 * (250 мл, 0,25 л или 0,25 кг). Количество, уже заданное в бутылках, на ёмкость не делят.
 */
export function quantityInPacks(quantity: number, unit: string, item: { unit: string; packQuantity?: number; packUnit?: string }): number | undefined {
  if (!item.packQuantity || !(item.packQuantity > 0)) return undefined
  const inAccounting = convertQuantity(quantity, unit, item.unit)
  if (inAccounting !== null) return item.packUnit ? round3(inAccounting) : round3(inAccounting / item.packQuantity)
  const packUnit = item.packUnit?.trim()
  if (!packUnit) return undefined
  const inPack = convertPackQuantity(quantity, unit, packUnit)
  return inPack === null ? undefined : round3(inPack / item.packQuantity)
}

/** Перевод массы (г ↔ кг) и объёма (мл ↔ л). Несовместимые единицы — null. */
export function convertQuantity(quantity: number, from: string, to: string): number | null {
  const source = unitKey(from)
  const target = unitKey(to)
  if (source === target) return quantity
  if (MASS[source] && MASS[target]) return (quantity * MASS[source]) / MASS[target]
  if (VOLUME[source] && VOLUME[target]) return (quantity * VOLUME[source]) / VOLUME[target]
  return null
}

/** Удобная единица нормы: масса — граммы на м², жидкость — миллилитры. Упаковку тоже считают граммами. */
export function suggestedRateUnit(unit: string): string {
  const key = unitKey(unit)
  if (key === 'л' || key === 'мл') return 'мл'
  if (key === 'шт' || key === 'шт.') return unit
  return 'г'
}

/** В чём получается расход по норме: граммы на м² сходятся в килограммы, миллилитры — в литры. */
export function substanceUnit(rateUnit: string | undefined, unit: string): string {
  const rate = unitKey(rateUnit ?? '')
  if (MASS[rate]) return 'кг'
  if (VOLUME[rate]) return 'л'
  const base = unitKey(unit)
  if (MASS[base]) return 'кг'
  if (VOLUME[base]) return 'л'
  return unit.trim() || 'кг'
}

/** Расход материала по прошлым годам: каждый год — отдельное число. Текущий год не входит. */
export function pastYearUsage(events: Pick<DiaryEvent, 'date' | 'deletedAt' | 'consumables'>[], consumableId: string, year: number): number[] {
  const totals = new Map<number, number>()
  for (const event of events) {
    if (event.deletedAt) continue
    const eventYear = Number(event.date.slice(0, 4))
    if (!eventYear || eventYear >= year) continue
    for (const use of event.consumables ?? []) {
      if (use.consumableId !== consumableId) continue
      totals.set(eventYear, (totals.get(eventYear) ?? 0) + use.quantity)
    }
  }
  return [...totals.values()]
}

/** «3» → 3. Пустое, дробное и меньше 1 — не число раз. */
export function parseApplications(value: string): number | undefined {
  if (!/^\d+$/.test(value.trim())) return undefined
  const parsed = Number(value.trim())
  return parsed >= 1 ? parsed : undefined
}

/**
 * Сколько купить.
 * Норма одного внесения × площадь × сколько раз за сезон. Иначе число «на сезон», иначе максимум расхода прошлых лет.
 * Если единица учёта — упаковка, расход по норме считается в кг или л, а запас и покупка — в упаковках.
 * Ноль внесений (в плане нет таких работ) не подменяется одним разом.
 */
export function purchasePlan(input: {
  unit: string
  seasonQuantity?: number
  ratePerM2?: number
  rateUnit?: string
  applications?: number
  stockQuantity?: number
  packQuantity?: number
  /** В чём содержимое одной единицы учёта, если unit сам не кг и не л. */
  packUnit?: string
  areas: PurchaseArea[]
  /** Чьи имена в areas: от этого зависит текст, если площади нет. */
  areaKind?: AreaKind
  usedThisYear: number
  pastUsage: number[]
}): PurchasePlan {
  const warnings: string[] = []
  const used = round3(input.usedThisYear)
  const substance = input.packUnit?.trim() || substanceUnit(input.rateUnit, input.unit)
  const same = convertQuantity(1, input.unit, substance) !== null
  let measureUnit = input.unit
  let need: number | undefined
  let perUse: number | undefined
  let source: PurchaseSource = 'none'
  let formula: string | undefined

  if (input.ratePerM2) {
    const rated = input.areas.filter((area) => (area.areaM2 ?? 0) > 0)
    const missing = input.areas.filter((area) => !((area.areaM2 ?? 0) > 0))
    if (rated.length === 0) {
      const groups = input.areaKind === 'groups'
      warnings.push(
        input.areas.length
          ? `У выбранных ${groups ? 'групп' : 'объектов'} не указана площадь — норма на м² не считается.`
          : groups
            ? 'Выберите группы с площадью — иначе норма на м² не считается.'
            : 'Выберите объекты с площадью — иначе норма на м² не считается.',
      )
    } else if (!same && !input.packQuantity) {
      warnings.push(`Укажите, сколько ${substance} в одной ${input.unit}.`)
    } else {
      const rateUnit = input.rateUnit?.trim() || input.unit
      const target = same ? input.unit : substance
      const perM2 = convertQuantity(input.ratePerM2, rateUnit, target)
      if (perM2 === null) warnings.push(`Единицу «${rateUnit}» нельзя перевести в «${target}».`)
      else {
        const area = rated.reduce((sum, item) => sum + (item.areaM2 ?? 0), 0)
        measureUnit = target
        perUse = round3(area * perM2)
        if (input.applications === 0) {
          warnings.push(
            input.areaKind === 'groups'
              ? 'В плане нет работы этого вида с выбранной группой растений — на сезон не умножается. Если работа привязана только к объекту участка, добавьте в неё группу растений (норму считают по площади группы, а не объекта).'
              : 'В плане работ нет внесений по выбранным объектам — на сезон не умножается.',
          )
        } else {
          const times = Math.max(1, Math.round(input.applications ?? 1))
          need = round3(perUse * times)
          source = 'rate'
          formula = `${round3(area).toLocaleString('ru-RU')} м² × ${quantityText(input.ratePerM2, rateUnit)}/м² × ${times} = ${quantityText(need, target)}`
        }
        if (missing.length) warnings.push(`Без площади, в расчёт не вошли: ${missing.map((item) => item.name).join(', ')}.`)
      }
    }
  }

  if (need === undefined && perUse === undefined && input.seasonQuantity) {
    need = input.seasonQuantity
    source = 'season'
    formula = `на сезон задано ${quantityText(input.seasonQuantity, input.unit)}`
  }

  if (need === undefined && perUse === undefined && input.pastUsage.length > 0) {
    need = round3(Math.max(...input.pastUsage))
    source = 'history'
    formula = `по максимальному расходу прошлых лет: ${quantityText(need, input.unit)}`
  }

  const stock = input.stockQuantity
  let unitsNeed: number | undefined
  let toBuy: number | undefined
  let packs: number | undefined
  const inPacks = !same && source === 'rate' && !!input.packQuantity && need !== undefined
  if (inPacks && need !== undefined && input.packQuantity) {
    unitsNeed = round3(need / input.packQuantity)
    if (stock !== undefined) toBuy = round3(Math.max(0, unitsNeed - used - stock))
  } else if (need !== undefined) {
    if (same && input.packQuantity) unitsNeed = round3(need / input.packQuantity)
    if (stock !== undefined) {
      toBuy = round3(Math.max(0, need - used - stock))
      if (input.packQuantity) packs = toBuy === 0 ? 0 : Math.ceil(toBuy / input.packQuantity - 1e-9)
    }
  }

  return { source, measureUnit, need, perUse, formula, used, stock, unitsNeed, toBuy, packs, warnings }
}

/**
 * Запас в упаковках.
 * Если единица учёта уже упаковка (задан packUnit) — число хранится как есть.
 * Если единица — кг или л, а в упаковке задано количество, запас в хранилище делится на это количество.
 */
export function packagesFromStore(stored: number | undefined, item: { packQuantity?: number; packUnit?: string }): number | undefined {
  if (stored === undefined) return undefined
  if (item.packUnit || !item.packQuantity) return stored
  return round3(stored / item.packQuantity)
}

/** Обратный перевод: введённые упаковки → число в единице учёта для хранения. */
export function packagesToStore(packs: number | undefined, item: { packQuantity?: number; packUnit?: string }): number | undefined {
  if (packs === undefined) return undefined
  if (item.packUnit || !item.packQuantity) return packs
  return round3(packs * item.packQuantity)
}

/** Сколько упаковок купить: потребность в упаковках минус запас в упаковках. */
export function buyPackages(needPacks: number | undefined, stockPacks: number | undefined): number | undefined {
  if (needPacks === undefined || stockPacks === undefined) return undefined
  return round3(Math.max(0, needPacks - stockPacks))
}

/** Строка для списка материалов. */
export function purchaseLine(plan: PurchasePlan, unit: string): string | undefined {
  if (!plan.formula) return undefined
  const measure = plan.measureUnit || unit
  const parts = [plan.perUse !== undefined ? `на один раз ${quantityText(plan.perUse, measure)}` : '', plan.formula, `израсходовано ${quantityText(plan.used, unit)}`].filter(Boolean)
  if (plan.stock !== undefined) parts.push(`запас ${quantityText(plan.stock, unit)}`)
  if (plan.toBuy === undefined) parts.push('укажите запас, чтобы посчитать закупку')
  else if (plan.toBuy === 0) parts.push('покупать не нужно')
  else parts.push(plan.packs ? `купить ${quantityText(plan.toBuy, unit)} (${plan.packs} уп.)` : `купить ${quantityText(plan.toBuy, unit)}`)
  return parts.join(' · ')
}
