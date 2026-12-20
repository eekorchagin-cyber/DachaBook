import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { repo } from '../app/store'
import { db } from '../storage/db'
import { confirmPurchasePlaced, deductStock } from './stockActions'

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()))
})

describe('запас после покупки и работы', () => {
  it('после подтверждения кладёт купленное в запас', async () => {
    const material = await repo.create('consumables', {
      name: 'Известь',
      unit: 'кг',
      packQuantity: 10,
      stockQuantity: 5,
      place: 'Сарай',
      objectIds: [],
      active: true,
    })
    const item = await repo.create('shoppingItems', {
      consumableId: material.id,
      name: 'Известь',
      quantity: 2,
      unit: 'уп.',
      status: 'toBuy',
      workIds: [],
    })
    await confirmPurchasePlaced(item)
    expect((await db.consumables.get(material.id))?.stockQuantity).toBe(25)
    expect((await db.shoppingItems.get(item.id))?.status).toBe('bought')
  })

  it('списывает подтверждённый расход', async () => {
    const material = await repo.create('consumables', {
      name: 'Известь',
      unit: 'кг',
      stockQuantity: 8,
      objectIds: [],
      active: true,
    })
    await deductStock([{ consumableId: material.id, quantity: 3 }])
    expect((await db.consumables.get(material.id))?.stockQuantity).toBe(5)
  })
})
