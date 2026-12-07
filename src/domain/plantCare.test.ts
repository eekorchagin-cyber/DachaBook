import { describe, expect, it } from 'vitest'
import { HOUSE_CARE_LABEL, isPlantCareKind, isPlantCareWork, PLANT_CARE_LABEL, plantCareLabel, plantCareOverride } from './plantCare'

const KINDS = ['Прочее', 'Хозяйственные работы']

describe('связь работы с уходом за растениями', () => {
  it('вид без отметки — уход за растениями, отмеченный — дом, техника, хозяйство', () => {
    expect(isPlantCareKind('Подкормка', KINDS)).toBe(true)
    expect(isPlantCareKind('Прочее', KINDS)).toBe(false)
    expect(isPlantCareKind('', KINDS)).toBe(true)
    expect(isPlantCareKind(undefined, KINDS)).toBe(true)
    expect(plantCareLabel(true)).toBe(PLANT_CARE_LABEL)
    expect(plantCareLabel(false)).toBe(HOUSE_CARE_LABEL)
  })

  it('отметка в работе важнее вида, а без неё работа следует виду', () => {
    expect(isPlantCareWork({ workKind: 'Прочее' }, KINDS)).toBe(false)
    expect(isPlantCareWork({ workKind: 'Прочее', plantCare: true }, KINDS)).toBe(true)
    expect(isPlantCareWork({ workKind: 'Подкормка', plantCare: false }, KINDS)).toBe(false)
  })

  it('в работу записывается только отличие от вида работы', () => {
    expect(plantCareOverride(undefined, 'Подкормка', KINDS)).toBeUndefined()
    expect(plantCareOverride(true, 'Подкормка', KINDS)).toBeUndefined()
    expect(plantCareOverride(false, 'Подкормка', KINDS)).toBe(false)
    expect(plantCareOverride(true, 'Прочее', KINDS)).toBe(true)
    expect(plantCareOverride(false, 'Прочее', KINDS)).toBeUndefined()
  })
})
