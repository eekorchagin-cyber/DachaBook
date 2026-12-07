import type { PlanWork } from './types'

export const PLANT_CARE_LABEL = 'Уход за растениями'
export const HOUSE_CARE_LABEL = 'Дом, техника, хозяйство'

/** Вид работы по справочнику: уход за растениями, пока его не отметили как «Дом, техника, хозяйство». */
export function isPlantCareKind(kind: string | undefined, nonPlantWorkKinds: readonly string[]): boolean {
  return !nonPlantWorkKinds.includes(kind ?? '')
}

/** Работа — уход за растениями. Отметка в работе важнее вида; без неё работа следует виду из справочника. */
export function isPlantCareWork(work: Pick<PlanWork, 'workKind' | 'plantCare'>, nonPlantWorkKinds: readonly string[]): boolean {
  return work.plantCare ?? isPlantCareKind(work.workKind, nonPlantWorkKinds)
}

/** Что записать в работу: отметка нужна, только когда она отличается от вида работы, — иначе работа следует справочнику. */
export function plantCareOverride(choice: boolean | undefined, kind: string | undefined, nonPlantWorkKinds: readonly string[]): boolean | undefined {
  if (choice === undefined || choice === isPlantCareKind(kind, nonPlantWorkKinds)) return undefined
  return choice
}

export const plantCareLabel = (plantCare: boolean): string => (plantCare ? PLANT_CARE_LABEL : HOUSE_CARE_LABEL)
