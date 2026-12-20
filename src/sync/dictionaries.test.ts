import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../app/store'
import { DiaryDatabase } from '../storage/db'
import { DICTIONARIES_PATH, syncDictionaries } from './dictionaries'
import { MemoryCloud } from './memoryCloud'

const device = () => new DiaryDatabase(`dictionaries-${crypto.randomUUID()}`)
const at = (date: string) => new Date(date)
const marks = async (database: DiaryDatabase) => (await database.settings.get('nonPlantWorkKinds'))?.value

describe('обмен справочниками между устройствами', () => {
  it('отметка «дом, техника, хозяйство» уходит с телефона на планшет и обратно', async () => {
    const cloud = new MemoryCloud()
    const phone = device()
    const tablet = device()
    await phone.settings.put({ key: 'nonPlantWorkKinds', value: ['Прочее'] })
    await phone.settings.put({ key: 'dictionariesUpdatedAt', value: '2026-11-02T10:00:00.000Z' })
    await syncDictionaries(phone, cloud, at('2026-11-02T12:00:00.000Z'))
    await syncDictionaries(tablet, cloud, at('2026-11-02T18:00:00.000Z'))
    expect(await marks(tablet)).toEqual(['Прочее'])

    // На планшете «Прочее» снова стало уходом за растениями.
    await tablet.settings.put({ key: 'nonPlantWorkKinds', value: [] })
    await tablet.settings.put({ key: 'dictionariesUpdatedAt', value: '2026-11-03T10:00:00.000Z' })
    await syncDictionaries(tablet, cloud, at('2026-11-03T12:00:00.000Z'))
    await syncDictionaries(phone, cloud, at('2026-11-03T18:00:00.000Z'))
    expect(await marks(phone)).toEqual([])
  })

  it('убранный вид работ не возвращается после синхронизации со вторым устройством', async () => {
    const cloud = new MemoryCloud()
    const phone = device()
    const tablet = device()
    for (const database of [phone, tablet]) {
      await database.settings.put({ key: 'workKinds', value: ['Полив', 'Прочее'] })
      await database.settings.put({ key: 'dictionariesUpdatedAt', value: '2026-11-02T10:00:00.000Z' })
    }
    await syncDictionaries(phone, cloud, at('2026-11-02T12:00:00.000Z'))
    await syncDictionaries(tablet, cloud, at('2026-11-02T18:00:00.000Z'))

    await phone.settings.put({ key: 'workKinds', value: ['Прочее'] })
    await phone.settings.put({ key: 'removedWorkKinds', value: { Полив: '2026-11-03T10:00:00.000Z' } })
    await phone.settings.put({ key: 'dictionariesUpdatedAt', value: '2026-11-03T10:00:00.000Z' })
    await syncDictionaries(phone, cloud, at('2026-11-03T12:00:00.000Z'))
    await syncDictionaries(tablet, cloud, at('2026-11-03T18:00:00.000Z'))
    expect((await tablet.settings.get('workKinds'))?.value).toEqual(['Прочее'])
    await syncDictionaries(phone, cloud, at('2026-11-03T20:00:00.000Z'))
    expect((await phone.settings.get('workKinds'))?.value).toEqual(['Прочее'])
  })

  it('файл старой версии программы без отметок оставляет стандартные виды без растений', async () => {
    const cloud = new MemoryCloud()
    await cloud.write(
      DICTIONARIES_PATH,
      new Blob([JSON.stringify({ updatedAt: '2026-11-02T10:00:00.000Z', workKinds: [], workKindRenames: {}, consumableUnits: [], consumableKinds: [], workConditions: [] })]),
    )
    const tablet = device()
    await syncDictionaries(tablet, cloud)
    expect(await marks(tablet)).toEqual(DEFAULT_SETTINGS.nonPlantWorkKinds)
  })
})
