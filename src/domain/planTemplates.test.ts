import { describe, expect, it } from 'vitest'
import { itemsFromPlanWorks, planWorksFromTemplate } from './planTemplates'
import type { Consumable, PlanWork } from './types'

const meta = {
  id: 'w1',
  schemaVersion: 1 as const,
  revision: 'r1',
  baseRevision: undefined,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  createdBy: 'Егор',
  updatedBy: 'Егор',
  checksum: 'x',
}

describe('шаблоны плана', () => {
  it('снимает работы без сезонных отметок и хранит нормы по названию', () => {
    const lime = {
      ...meta,
      id: 'c1',
      name: 'Известь',
      unit: 'кг',
      active: true,
    } as Consumable
    const work = {
      ...meta,
      title: 'Подкормка томатов',
      workKind: 'Подкормка',
      plantCare: false,
      objectIds: ['o1'],
      plantGroupIds: ['g1'],
      recurrence: 'yearly',
      periods: [{ month: 5 }],
      consumableIds: ['c1'],
      consumableRates: { c1: { quantity: 50, unit: 'г' } },
      seasons: { '2026': { status: 'done', date: '2026-05-10' } },
      doneDates: ['2026-05-10'],
      active: true,
    } as PlanWork

    const items = itemsFromPlanWorks([work], [lime])
    expect(items).toEqual([
      expect.objectContaining({
        title: 'Подкормка томатов',
        workKind: 'Подкормка',
        plantCare: false,
        recurrence: 'yearly',
        consumableRatesByName: { Известь: { quantity: 50, unit: 'г' } },
      }),
    ])
    expect(items[0]).not.toHaveProperty('seasons')
    expect(items[0]).not.toHaveProperty('doneDates')
  })

  it('в шаблон переносится только свой расход, а не расчёт по площади прежней группы', () => {
    const fertilizer = { ...meta, id: 'f1', name: 'Азофоска', unit: 'кг', ratePerM2: 50, rateUnit: 'г', active: true } as Consumable
    const work = {
      ...meta,
      title: 'Подкормка газона',
      objectIds: [],
      plantGroupIds: ['g1'],
      recurrence: 'yearly',
      periods: [{ month: 5 }],
      consumableIds: ['f1'],
      consumableRates: { f1: { quantity: 5, unit: 'кг' } },
      seasons: {},
      active: true,
    } as PlanWork
    const areasOf = () => [{ name: 'Газон', areaM2: 100 }]
    expect(itemsFromPlanWorks([work], [fertilizer], areasOf)[0]).not.toHaveProperty('consumableRatesByName')
    expect(itemsFromPlanWorks([{ ...work, consumableRates: { f1: { quantity: 7, unit: 'кг' } } }], [fertilizer], areasOf)[0]).toMatchObject({
      consumableRatesByName: { Азофоска: { quantity: 7, unit: 'кг' } },
    })

    const template = { items: [{ title: 'Подкормка', recurrence: 'yearly' as const, periods: [{ month: 5 }], consumableRatesByName: { Азофоска: { quantity: 5, unit: 'кг' } } }] }
    const inputs = planWorksFromTemplate(template, { plantGroupIds: ['g2'], consumables: [fertilizer], areas: [{ name: 'Новый газон', areaM2: 100 }] })
    expect(inputs[0]).toMatchObject({ consumableIds: ['f1'] })
    expect((inputs[0] as PlanWork).consumableRates).toEqual({})
  })

  it('применяет шаблон к группе и подставляет материалы по названию', () => {
    const lime = {
      ...meta,
      id: 'c-new',
      name: 'Известь',
      unit: 'кг',
      active: true,
    } as Consumable
    const inputs = planWorksFromTemplate(
      {
        items: [
          {
            title: 'Подкормка томатов',
            workKind: 'Прочее',
            plantCare: true,
            recurrence: 'yearly',
            periods: [{ month: 5 }],
            consumableRatesByName: { известь: { quantity: 50, unit: 'г' } },
          },
        ],
      },
      { plantGroupIds: ['g2'], objectIds: ['o2'], consumables: [lime] },
    )
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toMatchObject({
      title: 'Подкормка томатов',
      workKind: 'Прочее',
      plantCare: true,
      plantGroupIds: ['g2'],
      objectIds: ['o2'],
      consumableIds: ['c-new'],
      consumableRates: { 'c-new': { quantity: 50, unit: 'г' } },
      seasons: {},
      active: true,
    })
  })
})
