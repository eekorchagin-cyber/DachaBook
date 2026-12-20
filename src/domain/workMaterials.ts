import { quantityText } from './consumables'
import { workTimes } from './applications'
import { fertilizerLines, plantUseRate } from './careLinks'
import { parseNonNegative, parseQuantity } from './consumables'
import { buyPackages, convertQuantity, purchasePlan, quantityInPacks, rateAreas, substanceUnit, type AreaKind } from './purchases'
import type { Consumable, PlanWork } from './types'
import type { CountSource } from './workTiming'

const round3 = (value: number) => Math.round(value * 1000) / 1000

export interface RatedArea {
  name: string
  areaM2?: number
}

/** Группа растений, выбранная в работе: по её площади и связке считается расход. */
export interface LinkedGroup {
  id: string
  name: string
  areaM2?: number
}

export interface WorkRate {
  quantity: number
  unit?: string
}

export interface WorkMaterialPlan {
  source: 'rate' | 'season' | 'history' | 'none'
  measureUnit: string
  need?: number
  perUse?: number
  formula?: string
  used: number
  stock?: number
  unitsNeed?: number
  toBuy?: number
  packs?: number
  warnings: string[]
  /** Откуда взято число внесений — по каждой группе или одно на работу. */
  sources: CountSource[]
}

/**
 * Расход материала в работе плана.
 * Свой расход («на 1 раз для этой работы») важнее всего. Иначе для групп растений каждая считается по своей связке
 * (норма и кратность) с запасом из карточки материала; без групп — расход по объектам работы из карточки материала,
 * затем запасной «на 1 раз для оборудования», затем площадь объектов и общая норма материала.
 */
export function workMaterialPlan(
  item: Consumable,
  times: number,
  areas: RatedArea[],
  areaKind: AreaKind,
  groups: LinkedGroup[],
  workKind: string,
  rate: string,
  rateUnit = '',
  objectIds: string[] = [],
): WorkMaterialPlan {
  const manualQty = parseQuantity(rate)
  if (manualQty !== undefined) {
    // Свой расход задан в своей единице (250 мл при учёте в литрах): сезон считается в ней, упаковки — переводом в единицу учёта.
    const perTimes = Math.max(1, times || 1)
    const spendUnit = rateUnit.trim() || item.unit
    const need = round3(manualQty * perTimes)
    const substance = substanceUnit(spendUnit, item.unit)
    const inSubstance = convertQuantity(need, spendUnit, substance)
    const measureUnit = inSubstance !== null ? substance : spendUnit
    const shown = inSubstance !== null ? round3(inSubstance) : need
    const unitsNeed = quantityInPacks(shown, measureUnit, item)
    return {
      source: 'season',
      measureUnit,
      need: shown,
      perUse: manualQty,
      formula: `${quantityText(manualQty, spendUnit)} × ${perTimes} = ${quantityText(shown, measureUnit)}`,
      used: 0,
      stock: undefined,
      unitsNeed,
      toBuy: undefined,
      packs: undefined,
      warnings: [],
      sources: [{ times: perTimes, byLink: false }],
    }
  }
  if (areaKind === 'groups' && groups.length > 0) {
    let perUse = 0
    let need = 0
    let measureUnit = item.unit
    const formulas: string[] = []
    const warnings: string[] = []
    const sources: CountSource[] = []
    let any = false
    for (const group of groups) {
      const use =
        item.plantUses?.find((entry) => entry.plantGroupId === group.id && entry.workKind === workKind) ??
        item.plantUses?.find((entry) => entry.plantGroupId === group.id)
      const { ratePerM2, rateUnit: useUnit } = plantUseRate(use ?? { plantGroupId: group.id, workKind }, item)
      const linked = use?.applications && use.applications > 0 ? use.applications : undefined
      const apps = linked ?? times
      if (!ratePerM2) {
        warnings.push(`Для группы «${group.name}» нет нормы на 1 м².`)
        continue
      }
      const plan = purchasePlan({
        unit: item.unit,
        ratePerM2,
        rateUnit: useUnit,
        applications: apps,
        packQuantity: item.packQuantity,
        packUnit: item.packUnit,
        areas: [{ name: group.name, areaM2: group.areaM2 }],
        areaKind: 'groups',
        usedThisYear: 0,
        pastUsage: [],
      })
      if (plan.perUse !== undefined) {
        any = true
        sources.push({ name: group.name, times: apps, byLink: linked !== undefined })
        perUse += plan.perUse
        measureUnit = plan.measureUnit || measureUnit
      }
      if (plan.need !== undefined) need += plan.need
      if (plan.formula) formulas.push(plan.formula)
      warnings.push(...plan.warnings)
    }
    if (any) {
      const rounded = (value: number) => Math.round(value * 1000) / 1000
      return {
        source: 'rate',
        measureUnit,
        perUse: rounded(perUse),
        need: need > 0 ? rounded(need) : undefined,
        formula: formulas.join('; ') || undefined,
        used: 0,
        stock: undefined,
        unitsNeed: need > 0 ? quantityInPacks(need, measureUnit, item) : undefined,
        toBuy: undefined,
        packs: undefined,
        warnings,
        sources,
      }
    }
  }
  // Расход «на 1 раз» по конкретным объектам работы (масло для косилки, уксус для бойлера): важнее запасного и нормы на площадь.
  const byObject = objectPerUseRate(item, objectIds)
  if (byObject) {
    return {
      ...purchasePlan({
        unit: item.unit,
        seasonQuantity: byObject.quantity * Math.max(1, times || 1),
        packQuantity: item.packQuantity,
        packUnit: item.packUnit,
        areas,
        areaKind,
        usedThisYear: 0,
        pastUsage: [],
      }),
      perUse: byObject.quantity,
      measureUnit: byObject.unit || item.unit,
      formula: `${quantityText(byObject.quantity, byObject.unit || item.unit)} × ${Math.max(1, times || 1)} = ${quantityText(byObject.quantity * Math.max(1, times || 1), byObject.unit || item.unit)}`,
      unitsNeed: quantityInPacks(byObject.quantity * Math.max(1, times || 1), byObject.unit || item.unit, item),
      sources: [{ times, byLink: false }],
    }
  }
  // Без групп и нормы по площади: расход «на 1 раз для оборудования» из карточки материала (масло, уксус).
  if (item.perUseQuantity && (areaKind !== 'groups' || groups.length === 0) && !areas.some((area) => (area.areaM2 ?? 0) > 0)) {
    return {
      ...purchasePlan({
        unit: item.unit,
        seasonQuantity: item.perUseQuantity * Math.max(1, times || 1),
        packQuantity: item.packQuantity,
        packUnit: item.packUnit,
        areas,
        areaKind,
        usedThisYear: 0,
        pastUsage: [],
      }),
      perUse: item.perUseQuantity,
      measureUnit: item.perUseUnit || item.unit,
      formula: `${quantityText(item.perUseQuantity, item.perUseUnit || item.unit)} × ${Math.max(1, times || 1)} = ${quantityText(item.perUseQuantity * Math.max(1, times || 1), item.perUseUnit || item.unit)}`,
      unitsNeed: quantityInPacks(item.perUseQuantity * Math.max(1, times || 1), item.perUseUnit || item.unit, item),
      sources: [{ times, byLink: false }],
    }
  }
  return {
    ...purchasePlan({
      unit: item.unit,
      ratePerM2: item.ratePerM2,
      rateUnit: item.rateUnit,
      applications: times,
      packQuantity: item.packQuantity,
      packUnit: item.packUnit,
      areas,
      areaKind,
      usedThisYear: 0,
      pastUsage: [],
    }),
    sources: [{ times, byLink: false }],
  }
}

/** Покупка материала для одной работы: в упаковках, за вычетом запаса. */
export function materialBuy(
  item: Consumable,
  stock: string,
  times: number,
  areas: RatedArea[],
  areaKind: AreaKind,
  groups: LinkedGroup[],
  workKind: string,
  rate: string,
  rateUnit = '',
  objectIds: string[] = [],
): { packs?: number; buy?: number; planNeed?: number; measureUnit: string } {
  const plan = workMaterialPlan(item, times, areas, areaKind, groups, workKind, rate, rateUnit, objectIds)
  const packs = item.packQuantity ? plan.unitsNeed : undefined
  return { packs, buy: buyPackages(packs, parseNonNegative(stock)), planNeed: plan.need, measureUnit: plan.measureUnit || item.unit }
}

/** Площади, по которым работа считает расход: группы растений, а если их нет — объекты. Оборудование не участвует: у него нет площади. */
export function workRateAreas(
  work: Pick<PlanWork, 'plantGroupIds' | 'objectIds'>,
  groups: { id: string; name: string; areaM2?: number }[],
  objects: { id: string; name: string; areaM2?: number; type?: string }[],
): { areas: RatedArea[]; areaKind: AreaKind; linked: LinkedGroup[] } {
  const linked = groups.filter((group) => work.plantGroupIds.includes(group.id))
  const rated = rateAreas(
    linked.map((group) => ({ name: group.name, areaM2: group.areaM2 })),
    objects.filter((object) => work.objectIds.includes(object.id) && object.type !== 'equipment').map((object) => ({ name: object.name, areaM2: object.areaM2 })),
  )
  return { ...rated, linked: linked.map((group) => ({ id: group.id, name: group.name, areaM2: group.areaM2 })) }
}

/** Сумма площадей равна числу? Работа могла быть сохранена, когда были выбраны не все группы, — поэтому проверяются суммы по частям списка. */
function areaSumMatches(values: number[], target: number): boolean {
  let sums = new Set<number>()
  for (const value of values) {
    const next = new Set(sums)
    next.add(value)
    for (const sum of sums) next.add(sum + value)
    sums = next
    if (sums.size > 20000) break
  }
  const rounded = (value: number) => Math.round(value * 1000) / 1000
  return [...sums].some((sum) => Math.abs(rounded(sum) - target) < 1e-9)
}

/**
 * Свой расход работы — только число, введённое вручную.
 * Раньше при сохранении в работу записывался и расчёт «площадь × норма материала»: он не считается своим,
 * иначе новая группа со своей нормой никогда не попадает в расход работы.
 */
export function isOwnRate(rate: WorkRate | undefined, item: Pick<Consumable, 'unit' | 'ratePerM2' | 'rateUnit'>, areas: RatedArea[]): boolean {
  if (!rate) return false
  if (!item.ratePerM2) return true
  const perM2 = convertQuantity(item.ratePerM2, item.rateUnit?.trim() || item.unit, rate.unit?.trim() || item.unit)
  if (perM2 === null || !(perM2 > 0)) return true
  const values = areas.map((area) => ((area.areaM2 ?? 0) > 0 ? (area.areaM2 ?? 0) * perM2 : 0)).filter((value) => value > 0)
  if (values.length === 0) return true
  return !areaSumMatches(values, rate.quantity)
}

/** Свой расход материала в работе; расчёт, который программа записала сама, возвращается как отсутствие своего расхода. */
export function ownWorkRate(
  work: Pick<PlanWork, 'consumableRates'>,
  item: Pick<Consumable, 'id' | 'unit' | 'ratePerM2' | 'rateUnit'>,
  areas: RatedArea[],
): WorkRate | undefined {
  const rate = work.consumableRates?.[item.id]
  return rate && isOwnRate(rate, item, areas) ? rate : undefined
}

/**
 * Расход «на 1 раз» по объектам работы из карточки материала (масло для косилки, уксус для бойлера).
 * Суммируется по объектам, у которых он задан; единицы приводятся к единице первого найденного.
 * Непереводимая единица — расход не подставляется вовсе.
 */
export function objectPerUseRate(item: Pick<Consumable, 'perUseByObject' | 'unit'>, objectIds: string[]): WorkRate | undefined {
  const rates = objectIds.flatMap((id) => {
    const rate = item.perUseByObject?.[id]
    return rate && rate.quantity > 0 ? [rate] : []
  })
  if (rates.length === 0) return undefined
  const unit = rates[0].unit?.trim() || item.unit
  let sum = 0
  for (const rate of rates) {
    const converted = convertQuantity(rate.quantity, rate.unit?.trim() || item.unit, unit)
    if (converted === null) return undefined
    sum += converted
  }
  return { quantity: round3(sum), unit }
}

/** «5 уп. + 2,5 кг»: целые упаковки по фасовке и остаток. Упаковки не считаются без фасовки или когда единицы не переводятся. */
export function packsPlusText(totalInUnit: number, unit: string, item: Pick<Consumable, 'unit' | 'packQuantity' | 'packUnit'>): string | undefined {
  if (!item.packQuantity || !(totalInUnit > 0)) return undefined
  const inPacks = quantityInPacks(totalInUnit, unit, item)
  if (inPacks === undefined || !(inPacks > 0)) return undefined
  const whole = Math.floor(inPacks + 1e-9)
  if (whole === 0) return `${round3(inPacks).toLocaleString('ru-RU', { maximumFractionDigits: 3 })} уп.`
  const rest = round3((inPacks - whole) * item.packQuantity)
  const restUnit = item.packUnit?.trim() || item.unit
  return rest > 0 ? `${whole} уп. + ${quantityText(rest, restUnit)}` : `${whole} уп.`
}

/** Работа, по которой считается сезонная потребность материала. */
export type SeasonWork = Pick<
  PlanWork,
  'id' | 'title' | 'active' | 'deletedAt' | 'workKind' | 'plantGroupIds' | 'objectIds' | 'consumableIds' | 'consumableRates' | 'recurrence' | 'periods' | 'seasonSchedule'
>

/** Строка расчёта сезонной потребности: применение и сколько на него уходит. */
export interface SeasonNeedLine {
  label: string
  text: string
}

export interface SeasonNeed {
  lines: SeasonNeedLine[]
  /** Итог по единицам измерения: «52,5 кг — 5 уп. + 2,5 кг», «—», если применений нет. */
  total: string
}

/**
 * Сколько материала нужно на сезон по всем применениям: связки групп растений (площадь × норма × кратность)
 * плюс работы без групп — оборудование и объекты (свой расход на 1 раз, расход по объектам или норма по площади × срок работы).
 * Работы с группами представлены через связки своих групп, чтобы не считать дважды.
 */
export function materialSeasonNeed(
  item: Consumable,
  input: { groups: { id: string; name: string; areaM2?: number; objectIds?: string[]; deletedAt?: string }[]; works: SeasonWork[]; objects: { id: string; name: string; areaM2?: number; type?: string }[]; today: string },
): SeasonNeed {
  const lines: SeasonNeedLine[] = []
  const perUnit = new Map<string, number>()
  const addNeed = (label: string, need: number | undefined, measureUnit: string) => {
    if (need === undefined) return
    const rounded = round3(need)
    perUnit.set(measureUnit, (perUnit.get(measureUnit) ?? 0) + rounded)
    const packs = packsPlusText(rounded, measureUnit, item)
    lines.push({ label, text: `${quantityText(rounded, measureUnit)}${packs ? ` — ${packs}` : ''}` })
  }
  for (const line of fertilizerLines({ consumables: [item], groups: input.groups, works: input.works, today: input.today })) {
    addNeed(`${line.groupName} (${line.workKind})`, line.need, line.measureUnit)
  }
  const withoutGroups = input.works.filter(
    (work) => !work.deletedAt && work.active && work.plantGroupIds.length === 0 && (work.consumableIds ?? []).includes(item.id),
  )
  for (const work of withoutGroups) {
    const rated = workRateAreas(work, input.groups, input.objects)
    const own = ownWorkRate(work, item, rated.areas)
    const plan = workMaterialPlan(item, workTimes(work, input.today), rated.areas, rated.areaKind, rated.linked, work.workKind ?? '', own ? String(own.quantity) : '', own?.unit ?? '', work.objectIds)
    if (work.title?.trim()) addNeed(work.title, plan.need, plan.measureUnit)
  }
  const parts = [...perUnit.entries()].map(([unit, total]) => {
    const rounded = round3(total)
    const packs = packsPlusText(rounded, unit, item)
    return `${quantityText(rounded, unit)}${packs ? ` — ${packs}` : ''}`
  })
  return { lines, total: parts.length > 0 ? parts.join(' + ') : '—' }
}
