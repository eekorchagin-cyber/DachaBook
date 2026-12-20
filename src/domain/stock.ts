import { convertQuantity, quantityInPacks } from './purchases'
import type { Consumable, ConsumableUse, PlanWork } from './types'
import { ownWorkRate, workMaterialPlan, workRateAreas } from './workMaterials'
import type { WorkStatus } from '../plan/status'
import { addDays } from '../plan/frost'

const round3 = (value: number) => Math.round(value * 1000) / 1000

/** За сколько дней до ожидаемого применения материал можно ставить в список покупок. */
export const SHOP_AHEAD_DAYS = 14

/**
 * Работа уже в окне закупки: просрочена, готова сейчас или ожидается не позже чем через две недели.
 * Без даты применения и работы дальше этого срока в список не попадают.
 */
export function dueForShopping(status: Pick<WorkStatus, 'state' | 'date'>, today: string): boolean {
  if (status.state === 'done' || status.state === 'skipped') return false
  if (status.state === 'ready' || status.state === 'overdue') return true
  if (!status.date) return false
  return status.date <= addDays(today, SHOP_AHEAD_DAYS)
}

/** Купленные упаковки → число в единице хранения запаса. */
export function stockAfterPurchase(
  stock: number | undefined,
  packs: number,
  item: { packQuantity?: number; packUnit?: string },
): number {
  const added = item.packUnit || !item.packQuantity ? packs : round3(packs * item.packQuantity)
  return round3((stock ?? 0) + added)
}

/** Списать расход. Запас не уходит ниже нуля; если запаса не было, после списания он 0. */
export function stockAfterUse(stock: number | undefined, used: number): number {
  return round3(Math.max(0, (stock ?? 0) - used))
}

/** Количество из записи или плана → единица учёта материала, в которой хранится запас. */
export function usageInAccountingUnit(
  quantity: number,
  unit: string,
  item: Pick<Consumable, 'unit' | 'packQuantity' | 'packUnit'>,
): number | undefined {
  const direct = convertQuantity(quantity, unit, item.unit)
  if (direct !== null) return round3(direct)
  const packs = quantityInPacks(quantity, unit, item)
  if (packs === undefined) return undefined
  if (item.packUnit || !item.packQuantity) return packs
  return round3(packs * item.packQuantity)
}

export interface PlannedUse {
  consumableId: string
  name: string
  quantity: number
  unit: string
}

/** Плановый расход на один раз этой работы, в единице учёта материала. */
export function plannedWorkUses(
  work: Pick<PlanWork, 'consumableIds' | 'consumableRates' | 'plantGroupIds' | 'objectIds' | 'workKind'>,
  consumables: Consumable[],
  groups: { id: string; name: string; areaM2?: number }[],
  objects: { id: string; name: string; areaM2?: number; type?: string }[],
): PlannedUse[] {
  const rated = workRateAreas(work, groups, objects)
  return (work.consumableIds ?? []).flatMap((id) => {
    const item = consumables.find((entry) => entry.id === id && !entry.deletedAt)
    if (!item) return []
    const own = ownWorkRate(work, item, rated.areas)
    const plan = workMaterialPlan(item, 1, rated.areas, rated.areaKind, rated.linked, work.workKind ?? '', own ? String(own.quantity) : '', own?.unit ?? '', work.objectIds)
    const raw = own?.quantity ?? plan.perUse
    if (raw === undefined) return []
    const fromUnit = own?.unit ?? plan.measureUnit ?? item.unit
    const quantity = usageInAccountingUnit(raw, fromUnit, item)
    if (quantity === undefined) return []
    return [{ consumableId: item.id, name: item.name, quantity, unit: item.unit }]
  })
}

/** Сложить одинаковые материалы перед списанием. */
export function mergeUses(uses: ConsumableUse[]): ConsumableUse[] {
  const merged = new Map<string, number>()
  for (const use of uses) {
    if (!(use.quantity > 0)) continue
    merged.set(use.consumableId, round3((merged.get(use.consumableId) ?? 0) + use.quantity))
  }
  return [...merged.entries()].map(([consumableId, quantity]) => ({ consumableId, quantity }))
}
