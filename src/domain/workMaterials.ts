import { quantityText } from './consumables'
import { workTimes } from './applications'
import { fertilizerLines, plantUseRate } from './careLinks'
import { parseNonNegative, parseQuantity } from './consumables'
import { buyPackages, convertQuantity, purchasePlan, rateAreas, substanceUnit, type AreaKind } from './purchases'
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
 * (норма и кратность) с запасом из карточки материала; без групп — по площади объектов и общей норме материала.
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
    const inAccounting = convertQuantity(shown, measureUnit, item.unit)
    const unitsNeed = inAccounting !== null && item.packQuantity ? round3(inAccounting / item.packQuantity) : undefined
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
        unitsNeed: item.packQuantity && need > 0 ? rounded(need / item.packQuantity) : undefined,
        toBuy: undefined,
        packs: undefined,
        warnings,
        sources,
      }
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
): { packs?: number; buy?: number; planNeed?: number; measureUnit: string } {
  const plan = workMaterialPlan(item, times, areas, areaKind, groups, workKind, rate, rateUnit)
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

/** «5 уп. + 2,5 кг»: целые упаковки по фасовке и остаток. Упаковки не считаются без фасовки или когда единицы не переводятся. */
export function packsPlusText(totalInUnit: number, unit: string, item: Pick<Consumable, 'unit' | 'packQuantity' | 'packUnit'>): string | undefined {
  if (!item.packQuantity || !(totalInUnit > 0)) return undefined
  const inAccounting = convertQuantity(totalInUnit, unit, item.unit)
  const inPacks = inAccounting !== null ? inAccounting / item.packQuantity : convertQuantity(1, unit, item.packUnit ?? '') === null ? undefined : totalInUnit / item.packQuantity
  if (inPacks === undefined || !(inPacks > 0)) return undefined
  const whole = Math.floor(inPacks + 1e-9)
  const rest = round3((inAccounting !== null ? inAccounting : totalInUnit) - whole * item.packQuantity)
  if (whole === 0) return `${round3(inPacks).toLocaleString('ru-RU', { maximumFractionDigits: 3 })} уп.`
  return rest > 0 ? `${whole} уп. + ${quantityText(rest, inAccounting !== null ? item.unit : item.packUnit ?? unit)}` : `${whole} уп.`
}

/** Работа, по которой считается сезонная потребность материала. */
export type SeasonWork = Pick<
  PlanWork,
  'id' | 'active' | 'deletedAt' | 'workKind' | 'plantGroupIds' | 'objectIds' | 'consumableIds' | 'consumableRates' | 'recurrence' | 'periods' | 'seasonSchedule'
>

/**
 * Сколько материала нужно на сезон по всем применениям: связки групп растений (площадь × норма × кратность)
 * плюс работы без групп — оборудование и объекты (свой расход на 1 раз × срок работы).
 * Работы с группами представлены через связки своих групп, чтобы не считать дважды.
 */
export function materialSeasonNeed(
  item: Consumable,
  input: { groups: { id: string; name: string; areaM2?: number; objectIds?: string[]; deletedAt?: string }[]; works: SeasonWork[]; objects: { id: string; name: string; areaM2?: number; type?: string }[]; today: string },
): string {
  const lines = fertilizerLines({ consumables: [item], groups: input.groups, works: input.works, today: input.today })
  const perUnit = new Map<string, number>()
  for (const line of lines) {
    if (line.need === undefined) continue
    perUnit.set(line.measureUnit, (perUnit.get(line.measureUnit) ?? 0) + line.need)
  }
  const withoutGroups = input.works.filter(
    (work) => !work.deletedAt && work.active && work.plantGroupIds.length === 0 && (work.consumableIds ?? []).includes(item.id),
  )
  for (const work of withoutGroups) {
    const rated = workRateAreas(work, input.groups, input.objects)
    const own = ownWorkRate(work, item, rated.areas)
    const plan = workMaterialPlan(item, workTimes(work, input.today), rated.areas, rated.areaKind, rated.linked, work.workKind ?? '', own ? String(own.quantity) : '', own?.unit ?? '')
    if (plan.need !== undefined) perUnit.set(plan.measureUnit, (perUnit.get(plan.measureUnit) ?? 0) + plan.need)
  }
  const parts = [...perUnit.entries()].map(([unit, total]) => {
    const rounded = round3(total)
    const packs = packsPlusText(rounded, unit, item)
    return `${quantityText(rounded, unit)}${packs ? ` — ${packs}` : ''}`
  })
  return parts.length > 0 ? parts.join(' + ') : '—'
}
