import { mergeShoppingDraft, type ShoppingDraft } from '../domain/shopping'
import { buyPackages, packagesFromStore } from '../domain/purchases'
import { dueForShopping } from '../domain/stock'
import { workTimes } from '../domain/applications'
import { ownWorkRate, workMaterialPlan, workRateAreas } from '../domain/workMaterials'
import type { ShoppingItem } from '../domain/types'
import { repo } from '../app/store'
import { db } from '../storage/db'
import { readWorkContext } from './context'
import { workHistory, workStatus } from './status'

/** Находит действующую строку «Купить» по материалу. */
export async function shoppingByConsumable(consumableId: string): Promise<ShoppingItem | undefined> {
  return (await db.shoppingItems.toArray()).find((item) => !item.deletedAt && item.consumableId === consumableId)
}

/**
 * Рассчитанные покупки по работам, до применения которых не больше двух недель.
 * Более ранние работы в список не входят. Один материал — максимум среди работ этого окна.
 */
export async function draftsFromPlan(): Promise<ShoppingDraft[]> {
  const [works, consumables, objects, groups, events, context] = await Promise.all([
    db.planWorks.filter((work) => !work.deletedAt && work.active).toArray(),
    db.consumables.filter((item) => !item.deletedAt).toArray(),
    db.objects.toArray(),
    db.plantGroups.toArray(),
    db.events.toArray(),
    readWorkContext(),
  ])
  const byId = new Map(consumables.map((item) => [item.id, item]))
  const drafts = new Map<string, ShoppingDraft>()
  for (const work of works) {
    const status = workStatus(work, workHistory(work, events), context)
    if (!dueForShopping(status, context.today)) continue
    const times = workTimes(work, context.today)
    const rated = workRateAreas(work, groups, objects)
    for (const id of work.consumableIds ?? []) {
      const item = byId.get(id)
      if (!item) continue
      const own = ownWorkRate(work, item, rated.areas)
      const plan = workMaterialPlan(item, times, rated.areas, rated.areaKind, rated.linked, work.workKind ?? '', own ? String(own.quantity) : '', own?.unit ?? '', work.objectIds)
      const packs = item.packQuantity ? plan.unitsNeed : undefined
      const buy = buyPackages(packs, packagesFromStore(item.stockQuantity, item))
      if (!(buy && buy > 0)) continue
      const previous = drafts.get(id)
      drafts.set(id, {
        consumableId: id,
        name: item.name,
        quantity: previous ? Math.max(previous.quantity, buy) : buy,
        unit: 'уп.',
        workId: work.id,
      })
    }
  }
  return [...drafts.values()]
}

/** Переносит рассчитанные покупки в «Купить» без дублей материала. */
export async function addToShoppingList(drafts: ShoppingDraft[]): Promise<{ added: number; updated: number; skipped: number }> {
  let added = 0
  let updated = 0
  let skipped = 0
  for (const draft of drafts) {
    const existing = await shoppingByConsumable(draft.consumableId)
    const next = mergeShoppingDraft(existing, draft)
    if (next.action === 'skip') {
      skipped++
      continue
    }
    if (next.action === 'create') {
      await repo.create('shoppingItems', next.input)
      added++
      continue
    }
    await repo.update('shoppingItems', next.id, next.input, next.revision)
    updated++
  }
  return { added, updated, skipped }
}
