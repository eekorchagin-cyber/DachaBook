import { repo } from '../app/store'
import { mergeUses, stockAfterPurchase, stockAfterUse } from '../domain/stock'
import type { ConsumableUse, ShoppingItem } from '../domain/types'
import { db } from '../storage/db'

/** После подтверждения укладки: купленное количество добавляется к запасу, позиция становится «куплено». */
export async function confirmPurchasePlaced(item: ShoppingItem): Promise<void> {
  const material = await db.consumables.get(item.consumableId)
  if (material && !material.deletedAt) {
    const stockQuantity = stockAfterPurchase(material.stockQuantity, item.quantity, material)
    if (stockQuantity !== material.stockQuantity) {
      await repo.update('consumables', material.id, { stockQuantity }, material.revision)
    }
  }
  const fresh = await db.shoppingItems.get(item.id)
  if (!fresh || fresh.deletedAt || fresh.status === 'bought') return
  await repo.update('shoppingItems', fresh.id, { status: 'bought' }, fresh.revision)
}

/** Списывает подтверждённый расход из запаса материалов. */
export async function deductStock(uses: ConsumableUse[]): Promise<void> {
  for (const use of mergeUses(uses)) {
    const material = await db.consumables.get(use.consumableId)
    if (!material || material.deletedAt) continue
    const stockQuantity = stockAfterUse(material.stockQuantity, use.quantity)
    if (stockQuantity === material.stockQuantity) continue
    await repo.update('consumables', material.id, { stockQuantity }, material.revision)
  }
}
