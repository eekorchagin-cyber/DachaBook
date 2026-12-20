import { describe, expect, it } from 'vitest'
import { addRename, applyRenames, byAlphabet, itemProblem, mergeDictionaries, mergeItems, moveItem, resolveRename, sameDictionaries, sortAlphabet, type DictionarySnapshot } from './dictionaries'

describe('справочники', () => {
  it('не допускает пустых и повторяющихся пунктов, в том числе с другим регистром и «ё»', () => {
    const items = ['Полив', 'Уборка листвы и мусора']
    expect(itemProblem(items, '  ')).toBe('Введите название')
    expect(itemProblem(items, ' полив ')).toBe('Такой пункт уже есть')
    expect(itemProblem(items, 'Полив', 'Полив')).toBeNull()
    expect(itemProblem(items, 'Мульчирование')).toBeNull()
  })

  it('меняет порядок, не выходя за края', () => {
    expect(moveItem(['а', 'б', 'в'], 2, -1)).toEqual(['а', 'в', 'б'])
    expect(moveItem(['а', 'б'], 0, -1)).toEqual(['а', 'б'])
  })

  it('помнит цепочку переименований и обратное переименование', () => {
    let renames = addRename({}, 'Подкормка', 'Удобрение')
    renames = addRename(renames, 'Удобрение', 'Внесение удобрений')
    expect(resolveRename(renames, 'Подкормка')).toBe('Внесение удобрений')
    expect(resolveRename(renames, 'Полив')).toBe('Полив')
    renames = addRename(renames, 'Внесение удобрений', 'Подкормка')
    expect(resolveRename(renames, 'Подкормка')).toBe('Подкормка')
    expect(resolveRename(renames, 'Удобрение')).toBe('Подкормка')
  })

  it('сортирует справочник по алфавиту без учёта регистра', () => {
    expect(sortAlphabet(['Полив', 'обрезка', 'Ёлка', 'ель'])).toEqual(['Ёлка', 'ель', 'обрезка', 'Полив'])
    expect(byAlphabet('кг', 'л')).toBeLessThan(0)
  })

  it('при объединении сохраняет свой порядок и добавляет новые пункты', () => {
    expect(mergeItems(['кг', 'л'], ['Л', 'шт.', 'кг', 'мешок'])).toEqual(['кг', 'л', 'шт.', 'мешок'])
  })

  it('переименование вида работ с телефона заменяет старое имя на планшете и не теряет свой пункт', () => {
    const phone: DictionarySnapshot = {
      updatedAt: '2026-11-02T01:00:00.000Z',
      workKinds: ['Внесение удобрений', 'Полив'],
      nonPlantWorkKinds: ['Прочее'],
      workKindRenames: { Подкормка: 'Внесение удобрений' },
      consumableUnits: ['кг'],
      consumableKinds: ['Удобрение'],
      workConditions: ['Как только просохнет почва после таяния снега'],
    }
    const ipad: DictionarySnapshot = {
      updatedAt: '',
      workKinds: ['Подкормка', 'Полив', 'Мульчирование'],
      nonPlantWorkKinds: [],
      workKindRenames: {},
      consumableUnits: ['кг', 'л'],
      consumableKinds: [],
      workConditions: [],
    }
    const merged = mergeDictionaries(ipad, phone)
    expect(merged.workKinds).toEqual(['Внесение удобрений', 'Мульчирование', 'Полив'])
    expect(merged.consumableUnits).toEqual(['кг', 'л'])
    expect(merged.consumableKinds).toEqual(['Удобрение'])
    expect(merged.workConditions).toEqual(['Как только просохнет почва после таяния снега'])
  })

  it('пустой справочник другого устройства не стирает свой список', () => {
    const local: DictionarySnapshot = {
      updatedAt: '2026-01-01T00:00:00.000Z',
      workKinds: ['Полив'],
      nonPlantWorkKinds: ['Прочее'],
      workKindRenames: {},
      consumableUnits: ['кг'],
      consumableKinds: ['Удобрение'],
      workConditions: ['Как только просохнет почва после таяния снега'],
    }
    const empty: DictionarySnapshot = { updatedAt: '2026-11-02T00:00:00.000Z', workKinds: [], nonPlantWorkKinds: [], workKindRenames: {}, consumableUnits: [], consumableKinds: [], workConditions: [] }
    expect(mergeDictionaries(local, empty).workKinds).toEqual(['Полив'])
    expect(mergeDictionaries(local, empty).workConditions).toEqual(local.workConditions)
  })

  it('отметка «дом, техника, хозяйство» приходит с того устройства, где справочники менялись позже', () => {
    const tablet: DictionarySnapshot = { updatedAt: '2026-11-01T00:00:00.000Z', workKinds: ['Полив', 'Прочее'], nonPlantWorkKinds: ['Прочее'], workKindRenames: {}, consumableUnits: [], consumableKinds: [], workConditions: [] }
    const phone: DictionarySnapshot = { ...tablet, updatedAt: '2026-11-02T00:00:00.000Z', nonPlantWorkKinds: [] }
    expect(mergeDictionaries(tablet, phone).nonPlantWorkKinds).toEqual([])
    expect(mergeDictionaries(phone, tablet).nonPlantWorkKinds).toEqual([])
    expect(mergeDictionaries({ ...tablet, updatedAt: '2026-11-03T00:00:00.000Z' }, phone).nonPlantWorkKinds).toEqual(['Прочее'])
  })

  it('файл справочников старой версии программы без отметок оставляет свои отметки', () => {
    const local: DictionarySnapshot = { updatedAt: '', workKinds: ['Полив', 'Прочее'], nonPlantWorkKinds: ['Прочее'], workKindRenames: {}, consumableUnits: [], consumableKinds: [], workConditions: [] }
    const old = Object.assign({}, local, { updatedAt: '2026-11-05T00:00:00.000Z' }) as Partial<DictionarySnapshot>
    delete old.nonPlantWorkKinds
    expect(mergeDictionaries(local, old as DictionarySnapshot).nonPlantWorkKinds).toEqual(['Прочее'])
    expect(sameDictionaries(local, old as DictionarySnapshot)).toBe(false)
  })

  it('убранный вид работ не возвращается со старого списка другого устройства', () => {
    const phone: DictionarySnapshot = {
      updatedAt: '2026-11-02T00:00:00.000Z',
      workKinds: ['Прочее'],
      nonPlantWorkKinds: ['Прочее'],
      workKindRenames: {},
      removedWorkKinds: { Полив: '2026-11-02T00:00:00.000Z' },
      consumableUnits: [],
      consumableKinds: [],
      workConditions: [],
    }
    const tablet: DictionarySnapshot = { ...phone, updatedAt: '2026-11-01T00:00:00.000Z', workKinds: ['Полив', 'Прочее'], removedWorkKinds: {} }
    expect(mergeDictionaries(phone, tablet).workKinds).toEqual(['Прочее'])
    expect(mergeDictionaries(tablet, phone).workKinds).toEqual(['Прочее'])
    const returned: DictionarySnapshot = { ...tablet, updatedAt: '2026-11-03T00:00:00.000Z', workKinds: ['Полив', 'Прочее'] }
    expect(mergeDictionaries(returned, phone).workKinds).toEqual(['Полив', 'Прочее'])
  })

  it('переименование вида относится и к его отметке', () => {
    const local: DictionarySnapshot = { updatedAt: '2026-11-05T00:00:00.000Z', workKinds: ['Полив', 'Разное'], nonPlantWorkKinds: ['Прочее'], workKindRenames: { Прочее: 'Разное' }, consumableUnits: [], consumableKinds: [], workConditions: [] }
    const remote: DictionarySnapshot = { ...local, updatedAt: '', workKinds: ['Полив', 'Прочее'], nonPlantWorkKinds: ['Прочее'], workKindRenames: {} }
    expect(mergeDictionaries(local, remote).nonPlantWorkKinds).toEqual(['Разное'])
    expect(applyRenames(['Прочее', 'Разное', 'Полив'], local.workKindRenames)).toEqual(['Разное', 'Полив'])
  })
})
