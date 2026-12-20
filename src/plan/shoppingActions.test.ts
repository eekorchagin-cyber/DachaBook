import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { repo } from '../app/store'
import { todayAtSite } from '../domain/dates'
import { db } from '../storage/db'
import { addDays } from './frost'
import { draftsFromPlan } from './shoppingActions'

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()))
})

describe('расчёт списка покупок', () => {
  it('не добавляет материал работы, до которой больше двух недель', async () => {
    const today = todayAtSite().date
    const far = addDays(today, 20)
    const material = await repo.create('consumables', {
      name: 'Известь',
      unit: 'кг',
      packQuantity: 10,
      stockQuantity: 0,
      objectIds: [],
      active: true,
      perUseQuantity: 10,
      perUseUnit: 'кг',
    })
    await repo.create('planWorks', {
      title: 'Побелка',
      objectIds: [],
      plantGroupIds: [],
      recurrence: 'yearly',
      periods: [{ month: Number(far.slice(5, 7)) }],
      seasons: { [today.slice(0, 4)]: { status: 'postponed', date: far } },
      consumableIds: [material.id],
      active: true,
    })
    expect(await draftsFromPlan()).toEqual([])
  })

  it('добавляет материал работы ближайших двух недель', async () => {
    const today = todayAtSite().date
    const soon = addDays(today, 7)
    const material = await repo.create('consumables', {
      name: 'Известь',
      unit: 'кг',
      packQuantity: 10,
      stockQuantity: 0,
      objectIds: [],
      active: true,
      perUseQuantity: 10,
      perUseUnit: 'кг',
    })
    await repo.create('planWorks', {
      title: 'Побелка',
      objectIds: [],
      plantGroupIds: [],
      recurrence: 'yearly',
      periods: [{ month: Number(soon.slice(5, 7)) }],
      seasons: { [today.slice(0, 4)]: { status: 'postponed', date: soon } },
      consumableIds: [material.id],
      active: true,
    })
    expect(await draftsFromPlan()).toMatchObject([{ consumableId: material.id, quantity: 1, unit: 'уп.' }])
  })
})
