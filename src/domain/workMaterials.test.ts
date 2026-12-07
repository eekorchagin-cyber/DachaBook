import { describe, expect, it } from 'vitest'
import type { Consumable } from './types'
import { isOwnRate, materialBuy, ownWorkRate, workMaterialPlan, workRateAreas, type LinkedGroup, type RatedArea } from './workMaterials'

const lawn = { id: 'lawn', name: 'Трава газонная', areaM2: 100 }
const test = { id: 'test', name: 'Тест трава', areaM2: 20 }
const areas = [lawn, test]

const fertilizer = {
  id: 'm1',
  name: 'Удобрение',
  unit: 'кг',
  ratePerM2: 50,
  rateUnit: 'г',
  applications: 3,
  packQuantity: 10,
  objectIds: [],
  plantUses: [
    { plantGroupId: 'lawn', workKind: 'Подкормка' },
    { plantGroupId: 'test', workKind: 'Подкормка', ratePerM2: 70, rateUnit: 'г', applications: 2 },
  ],
  active: true,
} as unknown as Consumable

const plan = (item: Consumable, places: RatedArea[] = areas, rate = '', kind: 'objects' | 'groups' = 'groups', times = 3) =>
  workMaterialPlan(item, times, places, kind, kind === 'groups' ? (places as LinkedGroup[]) : [], 'Подкормка', rate)

describe('расход материала в работе плана', () => {
  it('каждая группа считается по своей норме и кратности', () => {
    const result = plan(fertilizer)
    expect(result.perUse).toBe(6.4)
    expect(result.need).toBe(17.8)
    expect(result.measureUnit).toBe('кг')
    expect(result.formula).toBe('100 м² × 50 г/м² × 3 = 15 кг; 20 м² × 70 г/м² × 2 = 2,8 кг')
    expect(result.sources).toEqual([
      { name: 'Трава газонная', times: 3, byLink: false },
      { name: 'Тест трава', times: 2, byLink: true },
    ])
  })

  it('у работы с одной группой — только её расход', () => {
    const result = plan(fertilizer, [lawn])
    expect(result.perUse).toBe(5)
    expect(result.need).toBe(15)
    expect(result.sources).toEqual([{ name: 'Трава газонная', times: 3, byLink: false }])
  })

  it('свой расход работы важнее норм групп', () => {
    const result = plan(fertilizer, areas, '8')
    expect(result.perUse).toBeUndefined()
    expect(result.need).toBe(24)
    expect(result.source).toBe('season')
  })

  it('без групп норма считается по площади объектов', () => {
    const result = plan(fertilizer, [{ name: 'Газон', areaM2: 210 }], '', 'objects')
    expect(result.perUse).toBe(10.5)
    expect(result.need).toBe(31.5)
  })

  it('без площади расход не считается', () => {
    const result = plan(fertilizer, [{ name: 'Грядки' }])
    expect(result.need).toBeUndefined()
    expect(result.warnings[0]).toContain('не указана площадь')
  })

  it('покупка — в упаковках и за вычетом запаса; без запаса не считается', () => {
    expect(materialBuy(fertilizer, '', 3, areas, 'groups', areas, 'Подкормка', '')).toMatchObject({ packs: 1.78, buy: undefined, planNeed: 17.8 })
    expect(materialBuy(fertilizer, '1', 3, areas, 'groups', areas, 'Подкормка', '')).toMatchObject({ buy: 0.78 })
  })

  it('площади берутся у групп работы, а без них — у объектов', () => {
    expect(workRateAreas({ plantGroupIds: ['lawn'], objectIds: ['o1'] }, [lawn], [{ id: 'o1', name: 'Газон', areaM2: 210 }])).toEqual({
      areas: [{ name: 'Трава газонная', areaM2: 100 }],
      areaKind: 'groups',
      linked: [lawn],
    })
    expect(workRateAreas({ plantGroupIds: [], objectIds: ['o1'] }, [lawn], [{ id: 'o1', name: 'Газон', areaM2: 210 }])).toEqual({
      areas: [{ name: 'Газон', areaM2: 210 }],
      areaKind: 'objects',
      linked: [],
    })
  })
})

describe('свой расход работы', () => {
  it('число, введённое вручную, — своё', () => {
    expect(isOwnRate({ quantity: 7, unit: 'кг' }, fertilizer, [lawn])).toBe(true)
    expect(isOwnRate({ quantity: 5, unit: 'кг' }, fertilizer, [{ name: 'Грядки' }])).toBe(true)
    expect(isOwnRate({ quantity: 5, unit: 'л' }, fertilizer, [lawn])).toBe(true)
  })

  it('расчёт «площадь × норма материала», который программа записала сама, — не свой', () => {
    expect(isOwnRate({ quantity: 5, unit: 'кг' }, fertilizer, [lawn])).toBe(false)
    expect(isOwnRate({ quantity: 6, unit: 'кг' }, fertilizer, [lawn, test])).toBe(false)
    // Работа была сохранена, когда были выбраны только старые группы, а у новой ещё не было своей нормы.
    expect(isOwnRate({ quantity: 5, unit: 'кг' }, fertilizer, [lawn, test])).toBe(false)
    // Расход по норме самой группы программа никогда не записывала — такое число введено вручную.
    expect(isOwnRate({ quantity: 1.4, unit: 'кг' }, fertilizer, [lawn, test])).toBe(true)
    expect(isOwnRate({ quantity: 5000, unit: 'г' }, fertilizer, [lawn])).toBe(false)
  })

  it('у материала без общей нормы любое число — своё', () => {
    expect(isOwnRate({ quantity: 0.5, unit: 'л' }, { unit: 'л' }, [lawn])).toBe(true)
  })

  it('своя норма группы в расходе работы не делает его своим', () => {
    expect(isOwnRate({ quantity: 6.4, unit: 'кг' }, fertilizer, areas)).toBe(true)
  })

  it('без своего расхода работа считает по группам', () => {
    const work = { consumableRates: { m1: { quantity: 5, unit: 'кг' } } }
    expect(ownWorkRate(work, fertilizer, areas)).toBeUndefined()
    expect(ownWorkRate({ consumableRates: { m1: { quantity: 7, unit: 'кг' } } }, fertilizer, areas)).toEqual({ quantity: 7, unit: 'кг' })
    expect(ownWorkRate({ consumableRates: {} }, fertilizer, areas)).toBeUndefined()
  })
})
