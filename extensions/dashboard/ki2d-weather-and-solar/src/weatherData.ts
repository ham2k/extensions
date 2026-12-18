// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// The weather side's feed, as ki2d-weather-panel fetches and reads it: Open-Meteo's current
// conditions, the next hours and the day's sunrise and sunset, for one place.
import type { JSONValue } from '@ham2k/extension-sdk'
import { gridToLocation } from '@ham2k/lib-geo-tools'
import { numeric, type Clock, type Fetch, type Log } from './solarData.ts'

/** A moment at the place: `time` in Unix seconds, `label` its local HH:MM. */
export type Stamp = { time: number; label: string }
export type Hour = Stamp & { temperature: number | null; rain: number | null; code: number | null; isDay: boolean }
export type Reading = {
  temperature: number; code: number | null; isDay: boolean; wind: number | null; gusts: number | null
  humidity: number | null; direction: number | null; offset: number; zone: string
  unit: string; windUnit: string; hours: Hour[]; sunrise: Stamp[]; sunset: Stamp[]
}
export type Entry = { reading?: Reading; fetchedAt?: number; attemptedAt?: number; failed?: boolean; pending?: Promise<void> }
const finite = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const short = (v: unknown, fallback: string) => typeof v === 'string' && v.length <= 32 ? v : fallback
const GRID = /^[A-R]{2}[0-9]{2}(?:[A-X]{2}(?:[0-9]{2})?)?$/i

/** HH:MM at a fixed offset from UTC. */
export const clock = (seconds: number, offset: number) => {
  const date = new Date((seconds + offset) * 1000)
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
}

/**
 * Open-Meteo's local ISO times (`2026-03-08T03:00`) are labelled as they come, which keeps them
 * right across a change to or from daylight time: the response's one offset is the current one,
 * and the host has no time zone database to find the others. The moment itself is reckoned with
 * that current offset, so an hour past a change sits an hour off in time, though never in its
 * label; it only decides which hours are still ahead. Unix seconds, as a test may send them, are
 * labelled with the current offset.
 */
export function stampOf(value: unknown, offset: number): Stamp | null {
  if (typeof value === 'number') return Number.isFinite(value) ? { time: value, label: clock(value, offset) } : null
  const match = typeof value === 'string' ? /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)/.exec(value) : null
  if (!match) return null
  const local = Date.parse(`${match[1]}T${match[2]}:${match[3]}:00Z`)
  return Number.isFinite(local) ? { time: local / 1000 - offset, label: `${match[2]}:${match[3]}` } : null
}

/** A grid square or `latitude,longitude`, as typed in the panel's settings. */
export function parseLocation(input: string): [number, number] | null {
  if (GRID.test(input)) return gridToLocation(input)
  const parts = input.split(',').map(s => s.trim())
  if (parts.length !== 2 || parts.some(s => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))) return null
  const lat = Number(parts[0]), lon = Number(parts[1])
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null
}

/**
 * Where the panel looks: the location typed in its settings, else the operation's coordinates, else
 * its grid square. `typed` says a location was typed, so a bad one is told apart from none at all.
 */
export function panelLocation(config: Record<string, JSONValue> | undefined, operation: Record<string, JSONValue> | undefined): { place: [number, number] | null; typed: boolean } {
  const typed = typeof config?.location === 'string' ? config.location.trim() : ''
  if (typed) return { place: parseLocation(typed), typed: true }
  // Coordinates out of range are no coordinates: the grid square, if any, still says where.
  const op = operation ?? {}, lat = numeric(op.lat), lon = numeric(op.lon)
  if (lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { place: [lat, lon], typed: false }
  const grid = typeof op.grid === 'string' ? op.grid.trim() : ''
  return { place: GRID.test(grid) ? gridToLocation(grid) : null, typed: false }
}

export function parseWeather(raw: unknown, imperial: boolean): Reading {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid weather response')
  const data = raw as Record<string, any>
  const current = data.current ?? {}, hourly = data.hourly ?? {}, daily = data.daily ?? {}
  const temperature = finite(current.temperature_2m)
  if (temperature === null) throw new Error('Missing current temperature')
  const temps = array(hourly.temperature_2m), rains = array(hourly.precipitation_probability)
  const codes = array(hourly.weather_code), daylight = array(hourly.is_day)
  const offset = finite(data.utc_offset_seconds) ?? 0
  const hours: Hour[] = []
  for (const [i, time] of array(hourly.time).slice(0, 168).entries()) {
    const stamp = stampOf(time, offset)
    if (stamp) hours.push({ ...stamp, temperature: finite(temps[i]), rain: finite(rains[i]), code: finite(codes[i]), isDay: daylight[i] !== 0 })
  }
  hours.sort((a, b) => a.time - b.time)
  const stamps = (v: unknown) => array(v).map(time => stampOf(time, offset)).filter((s): s is Stamp => s !== null)
  return {
    temperature, code: finite(current.weather_code), isDay: current.is_day !== 0, wind: finite(current.wind_speed_10m),
    gusts: finite(current.wind_gusts_10m), humidity: finite(current.relative_humidity_2m), direction: finite(current.wind_direction_10m),
    offset, zone: short(data.timezone_abbreviation, ''),
    unit: short(data.current_units?.temperature_2m, imperial ? '°F' : '°C'),
    windUnit: short(data.current_units?.wind_speed_10m, imperial ? 'mph' : 'km/h'), hours,
    sunrise: stamps(daily.sunrise), sunset: stamps(daily.sunset),
  }
}

export const forecastUrl = (place: [number, number], imperial: boolean) => 'https://api.open-meteo.com/v1/forecast?' + [
  `latitude=${place[0]}`, `longitude=${place[1]}`, 'timezone=auto', 'timeformat=iso8601', 'forecast_days=3',
  'current=temperature_2m,weather_code,is_day,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,wind_direction_10m',
  'hourly=temperature_2m,precipitation_probability,weather_code,is_day', 'daily=sunrise,sunset',
  `temperature_unit=${imperial ? 'fahrenheit' : 'celsius'}`, `wind_speed_unit=${imperial ? 'mph' : 'kmh'}`,
].join('&')

export type WeatherSource = {
  /** The entry for a place, refreshed when due; resolves once its request in flight, if any, is done. */
  refresh(place: [number, number], imperial: boolean, clock: Clock): Promise<Entry | undefined>
  /** The entry for a place as it stands, without asking for anything. */
  peek(place: [number, number], imperial: boolean): Entry | undefined
}

/** Shared requests for identical places and units, bounded however many placements there are. */
export function createWeatherSource(fetch: Fetch, log?: Log): WeatherSource {
  const cache = new Map<string, Entry>()
  const keyOf = (place: [number, number], imperial: boolean) => `${place[0]},${place[1]}:${imperial}`
  return {
    peek: (place, imperial) => cache.get(keyOf(place, imperial)),
    async refresh(place, imperial, clock) {
      const key = keyOf(place, imperial)
      let entry = cache.get(key)
      if (!entry) {
        if (cache.size >= 64) {
          const victim = [...cache].find(([, value]) => !value.pending)
          if (!victim) return undefined
          cache.delete(victim[0])
        }
        entry = {}; cache.set(key, entry)
      }
      const real = clock.realNowMillis
      const age = entry.attemptedAt === undefined ? Infinity : real - entry.attemptedAt
      if (!entry.pending && age >= (entry.failed ? 60_000 : 900_000)) {
        entry.attemptedAt = real
        const target = entry
        target.pending = (async () => {
          try {
            // As the solar round's, 3.8s keeps the request inside the render's five seconds.
            const response = await fetch(forecastUrl(place, imperial), { timeout: 3800 })
            if (response.status !== 200) throw new Error(`Weather HTTP ${response.status}`)
            target.reading = parseWeather(JSON.parse(response.body), imperial)
            target.fetchedAt = clock.nowMillis
            target.failed = false
          } catch (error) {
            // Said once as the place starts failing, not at each minute's retry.
            if (!target.failed) log?.(`Open-Meteo failed for ${key}: ${(error as Error)?.message ?? error}`)
            target.failed = true
          } finally {
            target.pending = undefined
          }
        })()
      }
      if (entry.pending) await entry.pending
      return entry
    },
  }
}
