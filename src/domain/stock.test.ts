import { describe, expect, it } from 'vitest'
import { dueForShopping, plannedWorkUses, stockAfterPurchase, stockAfterUse, usageInAccountingUnit } from './stock'
import type { Consumable, PlanWork } from './types'

const lime = {
  id: 'lime',
  name: 'Известь',
  unit: 'кг',
  packQuantity: 10,
  stockQuantity: 5,
  objectIds: [],
  active: true,
} as unknown as Consumable

describe('запас и окно покупок', () => {
  it('пускает в список работу не раньше чем за две недели и уже готовую', () => {
    expect(dueForShopping({ state: 'planned', date: '2026-06-20' }, '2026-06-01')).toBe(false)
    expect(dueForShopping({ state: 'soon', date: '2026-06-15' }, '2026-06-01')).toBe(true)
    expect(dueForShopping({ state: 'soon', date: '2026-06-15' }, '2026-05-31')).toBe(false)
    expect(dueForShopping({ state: 'ready', date: '2026-06-30' }, '2026-06-10')).toBe(true)
    expect(dueForShopping({ state: 'overdue', date: '2026-05-20' }, '2026-06-01')).toBe(true)
    expect(dueForShopping({ state: 'done', date: '2026-06-01' }, '2026-06-01')).toBe(false)
    expect(dueForShopping({ state: 'check' }, '2026-06-01')).toBe(false)
  })

  it('кладёт купленные упаковки в запас в единице учёта', () => {
    expect(stockAfterPurchase(5, 2, lime)).toBe(25)
    expect(stockAfterPurchase(undefined, 1, { packQuantity: 0.25, packUnit: 'кг' })).toBe(1)
    expect(stockAfterPurchase(0, 3, {})).toBe(3)
  })

  it('списывает расход и не уводит запас ниже нуля', () => {
    expect(stockAfterUse(5, 2)).toBe(3)
    expect(stockAfterUse(1, 4)).toBe(0)
    expect(stockAfterUse(undefined, 2)).toBe(0)
  })

  it('переводит расход в единицу учёта', () => {
    expect(usageInAccountingUnit(500, 'г', lime)).toBe(0.5)
    expect(usageInAccountingUnit(250, 'мл', { unit: 'бут.', packQuantity: 250, packUnit: 'мл' })).toBe(1)
  })

  it('берёт плановый расход работы на один раз', () => {
    const work = {
      consumableIds: ['lime'],
      plantGroupIds: [],
      objectIds: ['boiler'],
      workKind: 'Обслуживание',
      consumableRates: { lime: { quantity: 0.25, unit: 'кг' } },
    } as unknown as PlanWork
    expect(plannedWorkUses(work, [lime], [], [{ id: 'boiler', name: 'Бойлер', type: 'equipment' }])).toEqual([
      { consumableId: 'lime', name: 'Известь', quantity: 0.25, unit: 'кг' },
    ])
  })
})
