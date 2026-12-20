import { describe, expect, it } from 'vitest'
import type { Consumable } from './types'
import { isOwnRate, materialBuy, materialSeasonNeed, objectPerUseRate, ownWorkRate, packsPlusText, workMaterialPlan, workRateAreas, type LinkedGroup, type RatedArea, type SeasonWork } from './workMaterials'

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

const plan = (item: Consumable, places: RatedArea[] = areas, rate = '', kind: 'objects' | 'groups' = 'groups', times = 3, objectIds: string[] = []) =>
  workMaterialPlan(item, times, places, kind, kind === 'groups' ? (places as LinkedGroup[]) : [], 'Подкормка', rate, '', objectIds)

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

  it('без групп и площади — расход на 1 раз для оборудования из карточки материала', () => {
    const oil = { id: 'oil', name: 'Масло', unit: 'л', perUseQuantity: 400, perUseUnit: 'мл', packQuantity: 1, objectIds: [], active: true } as unknown as Consumable
    const result = plan(oil, [], '', 'objects', 1)
    expect(result.perUse).toBe(400)
    expect(result.measureUnit).toBe('мл')
    expect(result.need).toBe(400)
    // Норма на площадь важнее, когда есть и она, и площадь.
    const withArea = plan(oil, [{ name: 'Бойлер', areaM2: 2 }], '', 'objects', 1)
    expect(withArea.perUse).toBeUndefined()
  })

  it('расход по объекту работы важнее запасного «любого оборудования» и нормы на площадь', () => {
    const oil = { id: 'oil', name: 'Масло', unit: 'л', perUseQuantity: 250, perUseUnit: 'мл', perUseByObject: { mower: { quantity: 400, unit: 'мл' } }, objectIds: [], active: true } as unknown as Consumable
    const byMower = plan(oil, [], '', 'objects', 1, ['mower'])
    expect(byMower.perUse).toBe(400)
    expect(byMower.measureUnit).toBe('мл')
    expect(byMower.need).toBe(400)
    // У оборудования без своего расхода и без объектов — запасной «любое оборудование».
    expect(plan(oil, [], '', 'objects', 1, ['boiler']).perUse).toBe(250)
    expect(plan(oil, [], '', 'objects', 1).perUse).toBe(250)
    // Свой расход объекта важнее нормы на площадь.
    const beds = { ...fertilizer, perUseByObject: { beds: { quantity: 300, unit: 'г' } } } as unknown as Consumable
    const onBeds = plan(beds, [{ name: 'Грядки', areaM2: 210 }], '', 'objects', 3, ['beds'])
    expect(onBeds.perUse).toBe(300)
    expect(onBeds.need).toBe(900)
  })

  it('расходы нескольких объектов складываются, единицы переводятся', () => {
    const vinegar = { id: 'v1', name: 'Уксус', unit: 'л', perUseByObject: { boiler: { quantity: 250, unit: 'мл' }, mower: { quantity: 0.25, unit: 'л' } }, objectIds: [], active: true } as unknown as Consumable
    const both = plan(vinegar, [], '', 'objects', 1, ['boiler', 'mower'])
    expect(both.perUse).toBe(500)
    expect(both.measureUnit).toBe('мл')
    // Непереводимая единица — расход по объектам не подставляется, работает запасной.
    const odd = { id: 'o1', name: 'Известь', unit: 'кг', perUseQuantity: 1, perUseUnit: 'кг', perUseByObject: { cellar: { quantity: 300, unit: 'г' }, fence: { quantity: 2, unit: 'шт.' } }, objectIds: [], active: true } as unknown as Consumable
    expect(objectPerUseRate(odd, ['cellar', 'fence'])).toBeUndefined()
    expect(plan(odd, [], '', 'objects', 1, ['cellar', 'fence']).perUse).toBe(1)
  })

  it('свой расход работы важнее норм групп и считается в своей единице', () => {
    const result = plan(fertilizer, areas, '8')
    expect(result.perUse).toBe(8)
    expect(result.need).toBe(24)
    expect(result.source).toBe('season')
    expect(result.measureUnit).toBe('кг')
    // Свой расход в миллилитрах при учёте в литрах: сезон — в литрах, упаковки — переводом.
    const vinegar = { ...fertilizer, unit: 'л', packQuantity: 1 } as unknown as Consumable
    const technical = workMaterialPlan(vinegar, 1, [], 'objects', [], 'Хозяйственные работы', '250', 'мл')
    expect(technical.need).toBe(0.25)
    expect(technical.measureUnit).toBe('л')
    expect(technical.unitsNeed).toBe(0.25)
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

describe('упаковки по фасовке', () => {
  it('целые упаковки и остаток: 52,5 кг при 10 кг в упаковке — 5 уп. + 2,5 кг', () => {
    expect(packsPlusText(52.5, 'кг', { unit: 'кг', packQuantity: 10 })).toBe('5 уп. + 2,5 кг')
    expect(packsPlusText(10.5, 'кг', { unit: 'кг', packQuantity: 10 })).toBe('1 уп. + 0,5 кг')
    expect(packsPlusText(10, 'кг', { unit: 'кг', packQuantity: 10 })).toBe('1 уп.')
    expect(packsPlusText(0.5, 'л', { unit: 'л', packQuantity: 1 })).toBe('0,5 уп.')
    // Литровая бутылка: 250 мл — четверть бутылки, а не 250 бутылок.
    expect(packsPlusText(250, 'мл', { unit: 'уп.', packQuantity: 1, packUnit: 'л' })).toBe('0,25 уп.')
    expect(packsPlusText(250, 'мл', { unit: 'бут.', packQuantity: 1, packUnit: 'л' })).toBe('0,25 уп.')
    // Бутылка уксуса 250 мл или 0,25 кг, в упаковке одна бутылка: 250 мл — это 1 бутылка.
    expect(packsPlusText(250, 'мл', { unit: 'бут.', packQuantity: 250, packUnit: 'мл' })).toBe('1 уп.')
    expect(packsPlusText(250, 'мл', { unit: 'бут.', packQuantity: 0.25, packUnit: 'кг' })).toBe('1 уп.')
    expect(packsPlusText(500, 'мл', { unit: 'уп.', packQuantity: 250, packUnit: 'мл' })).toBe('2 уп.')
  })

  it('без фасовки и без перевода единиц упаковки не считаются', () => {
    expect(packsPlusText(52.5, 'кг', { unit: 'кг' })).toBeUndefined()
    expect(packsPlusText(500, 'г', { unit: 'л', packQuantity: 1 })).toBeUndefined()
    expect(packsPlusText(250, 'мл', { unit: 'бут.', packQuantity: 1 })).toBeUndefined()
  })
})

describe('потребность на сезон по всем применениям', () => {
  const lawn = { id: 'lawn', name: 'Трава газонная', areaM2: 210 }
  const vinegar = {
    id: 'v1',
    name: 'Уксус',
    unit: 'л',
    ratePerM2: 10,
    rateUnit: 'мл',
    packQuantity: 1,
    objectIds: [],
    perUseQuantity: 250,
    perUseUnit: 'мл',
    active: true,
  } as unknown as Consumable
  const work = (over: Partial<SeasonWork>): SeasonWork => ({
    id: 'w',
    title: 'Работа',
    active: true,
    workKind: 'Подкормка',
    plantGroupIds: [],
    objectIds: [],
    consumableIds: ['v1'],
    consumableRates: {},
    recurrence: 'yearly',
    periods: [{ month: 5 }],
    ...over,
  })

  it('связки групп и работы без групп складываются: удобрение 210 м² × 50 г × 5 = 52,5 кг — 5 уп. + 2,5 кг', () => {
    const grass = { ...fertilizer, plantUses: [{ plantGroupId: 'lawn', workKind: 'Подкормка', applications: 5 }] } as unknown as Consumable
    const need = materialSeasonNeed(grass, { groups: [lawn], works: [], objects: [], today: '2026-05-01' })
    expect(need.lines).toEqual([{ label: 'Трава газонная (Подкормка)', text: '52,5 кг — 5 уп. + 2,5 кг' }])
    expect(need.total).toBe('52,5 кг — 5 уп. + 2,5 кг')
  })

  it('две технические работы с уксусом дают строки и 0,5 л — 0,5 уп.', () => {
    const boiler = { id: 'boiler', name: 'Бойлер', type: 'equipment' }
    const mower = { id: 'mower', name: 'Газонокосилка', type: 'equipment' }
    const works = [
      work({ id: 'w1', title: 'Обработка бойлера', workKind: 'Хозяйственные работы', objectIds: ['boiler'], consumableRates: { v1: { quantity: 250, unit: 'мл' } } }),
      work({ id: 'w2', title: 'Чистка косилки', workKind: 'Хозяйственные работы', objectIds: ['mower'], consumableRates: { v1: { quantity: 250, unit: 'мл' } } }),
    ]
    const need = materialSeasonNeed(vinegar, { groups: [], works, objects: [boiler, mower], today: '2026-05-01' })
    expect(need.lines.map((line) => line.label)).toEqual(['Обработка бойлера', 'Чистка косилки'])
    expect(need.lines.every((line) => line.text === '0,25 л — 0,25 уп.')).toBe(true)
    expect(need.total).toBe('0,5 л — 0,5 уп.')
  })

  it('работа с расходом по объекту попадает в итог', () => {
    const boiler = { id: 'boiler', name: 'Бойлер', type: 'equipment' }
    const withObjectRate = { ...vinegar, perUseByObject: { boiler: { quantity: 250, unit: 'мл' } } } as unknown as Consumable
    const need = materialSeasonNeed(withObjectRate, { groups: [], works: [work({ title: 'Обработка бойлера', workKind: 'Хозяйственные работы', objectIds: ['boiler'] })], objects: [boiler], today: '2026-05-01' })
    expect(need.lines).toEqual([{ label: 'Обработка бойлера', text: '250 мл — 0,25 уп.' }])
    expect(need.total).toBe('250 мл — 0,25 уп.')
    const bottled = { ...withObjectRate, unit: 'бут.', packQuantity: 250, packUnit: 'мл' } as unknown as Consumable
    const bottles = materialSeasonNeed(bottled, { groups: [], works: [work({ title: 'Обработка бойлера', workKind: 'Хозяйственные работы', objectIds: ['boiler'] })], objects: [boiler], today: '2026-05-01' })
    expect(bottles.lines).toEqual([{ label: 'Обработка бойлера', text: '250 мл — 1 уп.' }])
    expect(bottles.total).toBe('250 мл — 1 уп.')
    expect(workMaterialPlan(bottled, 1, [], 'objects', [], 'Хозяйственные работы', '', '', ['boiler']).unitsNeed).toBe(1)
    const byMass = { ...bottled, packQuantity: 0.25, packUnit: 'кг' } as unknown as Consumable
    expect(workMaterialPlan(byMass, 1, [], 'objects', [], 'Хозяйственные работы', '', '', ['boiler']).unitsNeed).toBe(1)
    expect(workMaterialPlan(byMass, 1, [], 'objects', [], 'Хозяйственные работы', '250', 'мл', ['boiler']).unitsNeed).toBe(1)
  })

  it('работы с группами не считаются отдельно — их доля уже в связках', () => {
    const grass = { ...fertilizer, plantUses: [{ plantGroupId: 'lawn', workKind: 'Подкормка', applications: 3 }] } as unknown as Consumable
    const withGroup = work({ title: 'Подкормка газона', plantGroupIds: ['lawn'] })
    const once = materialSeasonNeed(grass, { groups: [lawn], works: [withGroup], objects: [], today: '2026-05-01' })
    const twice = materialSeasonNeed(grass, { groups: [lawn], works: [withGroup, withGroup], objects: [], today: '2026-05-01' })
    expect(once.lines).toEqual([{ label: 'Трава газонная (Подкормка)', text: '31,5 кг — 3 уп. + 1,5 кг' }])
    expect(once.total).toBe('31,5 кг — 3 уп. + 1,5 кг')
    expect(once.total).toBe(twice.total)
    expect(once.lines.length).toBe(twice.lines.length)
  })

  it('без применений — прочерк', () => {
    const need = materialSeasonNeed(vinegar, { groups: [], works: [], objects: [], today: '2026-05-01' })
    expect(need.lines).toEqual([])
    expect(need.total).toBe('—')
  })
})
