import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect } from 'react'
import { getSetting } from '../app/store'
import { todayAtSite } from '../domain/dates'
import { db } from '../storage/db'
import { fetchDailyMinimums, type Forecast } from '../weather/openMeteo'
import { useForecast } from '../weather/service'
import { frostStats, frostYears, type FrostYear } from './frost'
import { ensureFrostObservations } from './frostEvents'
import type { WorkContext } from './status'

const FORECAST_KEY = 'weatherForecast'

/** Многолетние даты заморозков по архиву для координат участка; хранятся на устройстве, обновляются раз в год. */
interface StoredClimate {
  latitude: number
  longitude: number
  fromYear: number
  toYear: number
  years: FrostYear[]
  computedAt: string
}

const CLIMATE_KEY = 'frostClimate'
export const CLIMATE_YEARS = 10

let loading: Promise<StoredClimate | null> | null = null

export function refreshClimate(): Promise<StoredClimate | null> {
  loading ??= (async () => {
    const location = await getSetting('plotLocation')
    if (!location) return null
    const toYear = Number(todayAtSite().date.slice(0, 4)) - 1
    const cached = (await db.settings.get(CLIMATE_KEY))?.value as StoredClimate | undefined
    if (cached && cached.latitude === location.latitude && cached.longitude === location.longitude && cached.toYear === toYear) return cached
    const fromYear = toYear - CLIMATE_YEARS + 1
    const daily = await fetchDailyMinimums(location, `${fromYear}-01-01`, `${toYear}-12-31`)
    const climate: StoredClimate = { ...location, fromYear, toYear, years: frostYears(daily), computedAt: new Date().toISOString() }
    await db.settings.put({ key: CLIMATE_KEY, value: climate })
    return climate
  })().finally(() => {
    loading = null
  })
  return loading
}

/** Контекст статусов без React: для расчёта покупок и других разовых действий. */
export async function readWorkContext(): Promise<WorkContext> {
  const today = todayAtSite().date
  const location = await getSetting('plotLocation')
  const forecast = (await db.settings.get(FORECAST_KEY))?.value as Forecast | undefined
  const climate = (await db.settings.get(CLIMATE_KEY))?.value as StoredClimate | undefined
  const observations = await db.events.filter((event) => !event.deletedAt && event.type === 'observation').toArray()
  const sameForecast = forecast && location && forecast.latitude === location.latitude && forecast.longitude === location.longitude
  const matches = climate && location && climate.latitude === location.latitude && climate.longitude === location.longitude
  return {
    today,
    forecast: sameForecast && forecast.daily ? { time: forecast.daily.time, temperature_2m_min: forecast.daily.temperature_2m_min } : undefined,
    climate: matches ? frostStats(climate.years) : undefined,
    observations,
  }
}

/** Всё, что нужно для статусов работ: сегодня, прогноз минимумов (неделя назад и вперёд), многолетние заморозки. */
export function useWorkContext(): WorkContext & { climateYears?: FrostYear[]; climateRange?: string } {
  const { forecast, location } = useForecast()
  const climate = useLiveQuery(async () => (await db.settings.get(CLIMATE_KEY))?.value as StoredClimate | undefined, [])
  const observations = useLiveQuery(() => db.events.filter((event) => !event.deletedAt && event.type === 'observation').toArray(), [])
  const hasLocation = !!location
  const today = todayAtSite().date
  const daily = forecast?.daily ? { time: forecast.daily.time, temperature_2m_min: forecast.daily.temperature_2m_min } : undefined
  const matches = climate && location && climate.latitude === location.latitude && climate.longitude === location.longitude
  const climateStamp = matches ? `${climate.latitude}:${climate.longitude}:${climate.toYear}:${climate.years.length}` : ''
  const forecastStamp = forecast?.fetchedAt ?? ''
  useEffect(() => {
    if (hasLocation) void refreshClimate().catch(() => undefined)
  }, [hasLocation])
  useEffect(() => {
    if (!matches || !climate) return
    void ensureFrostObservations(db, climate.years, daily, today).catch(() => undefined)
  }, [matches, climateStamp, forecastStamp, today])
  return {
    today,
    forecast: daily,
    climate: matches ? frostStats(climate.years) : undefined,
    climateYears: matches ? climate.years : undefined,
    climateRange: matches ? `${climate.fromYear}–${climate.toYear}` : undefined,
    observations: observations ?? [],
  }
}
