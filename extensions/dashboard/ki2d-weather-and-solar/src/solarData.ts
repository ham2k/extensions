// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// The solar side's feeds, as ki2d-solar-panel fetches and reads them: hamqsl's indices and band
// conditions, NOAA's flux, Kp and solar wind series, and KC2G's ionosondes.
import type { FetchOptions, FetchResponse, JSONValue } from '@ham2k/extension-sdk'
import { distanceOnEarth } from '@ham2k/lib-geo-tools'

export type Fetch = (url: string, options?: FetchOptions) => Promise<FetchResponse>
export type Log = (message: string) => void
export type Point = { time: number; value: number }
export type Rating = 'good' | 'fair' | 'poor' | 'unknown'
export type Conditions = { flux: number; spots: number | null; a: number | null; k: number | null; wind: number | null; bands: { name: string; day: Rating; night: Rating }[] }
export type Feed = { points: Point[]; fetched?: number; failed: boolean }
export type Feeds = Record<'flux' | 'kp' | 'wind', Feed>
export type Ionosonde = { code: string; name: string; lat: number; lon: number; time: number; muf: number | null; fof2: number | null }
export type Clock = { nowMillis: number; realNowMillis: number }
export const HOUR = 3600000, BUCKET = 3 * HOUR
export const urls = {
  conditions: 'https://www.hamqsl.com/solarxml.php',
  flux: 'https://services.swpc.noaa.gov/json/f107_cm_flux.json',
  kp: 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json',
  wind: 'https://services.swpc.noaa.gov/products/geospace/propagated-solar-wind-1-hour.json',
  history: 'https://services.swpc.noaa.gov/products/geospace/propagated-solar-wind.json',
  stations: 'https://prop.kc2g.com/api/stations.json',
}
// Readings older than this, or that the autoscaler barely trusted, describe a different ionosphere.
const STATION_MAX_AGE = 2 * HOUR, STATION_MIN_CONFIDENCE = 25

export const numeric = (value: unknown): number | null => {
  if (typeof value !== 'number' && typeof value !== 'string' || String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
const rating = (s: string): Rating => ['good', 'fair', 'poor'].includes(s.trim().toLowerCase()) ? s.trim().toLowerCase() as Rating : 'unknown'

/** Every flat `<tag>text</tag>` pair of hamqsl's XML; the per-band entries are read on their own. */
function parseSolarXml(body: string): Record<string, string> {
  const data: Record<string, string> = {}
  for (const match of body.matchAll(/<(\w+)>([^<>]*)<\/\1>/g)) data[match[1]] = match[2].trim()
  return data
}

export function parseConditions(body: string): Conditions {
  const raw = parseSolarXml(body), flux = numeric(raw.solarflux)
  if (flux === null) throw new Error('Missing solar flux')
  const bands = new Map<string, { name: string; day: Rating; night: Rating }>()
  for (const match of body.matchAll(/<band\b([^>]*)>([^<]*)<\/band>/g)) {
    const attrs = Object.fromEntries([...match[1].matchAll(/(\w+)\s*=\s*["']([^"']*)["']/g)].map(m => [m[1], m[2].trim()]))
    if (!attrs.name || attrs.name.length > 40 || !['day', 'night'].includes(attrs.time)) continue
    const row = bands.get(attrs.name) ?? { name: attrs.name, day: 'unknown', night: 'unknown' }
    row[attrs.time as 'day' | 'night'] = rating(match[2]); bands.set(attrs.name, row)
    if (bands.size >= 12) break
  }
  return { flux, spots: numeric(raw.sunspots), a: numeric(raw.aindex), k: numeric(raw.kindex), wind: numeric(raw.solarwind), bands: [...bands.values()] }
}

/** NOAA timestamps without an offset are UTC, regardless of device timezone. */
export function parseSeries(body: string, field: 'flux' | 'Kp' | 'speed'): Point[] {
  const data: unknown = JSON.parse(body)
  if (!Array.isArray(data)) throw new Error('Invalid NOAA series')
  const header = Array.isArray(data[0]) ? data[0] : null
  const timeIndex = header?.indexOf('time_tag') ?? -1, valueIndex = header?.indexOf(field) ?? -1
  const points = new Map<number, number>()
  for (const row of data.slice(header ? 1 : 0, 15000)) {
    if (!row || typeof row !== 'object') continue
    const stamp = header ? row[timeIndex] : row.time_tag
    const value = numeric(header ? row[valueIndex] : row[field])
    if (typeof stamp !== 'string' || value === null || value < 0 || (field === 'Kp' && value > 9)) continue
    const time = Date.parse(/[zZ]$|[+-]\d\d:\d\d$/.test(stamp) ? stamp : `${stamp}Z`)
    if (Number.isFinite(time)) points.set(time, value)
  }
  if (!points.size) throw new Error('No valid NOAA readings')
  return [...points].map(([time, value]) => ({ time, value })).sort((a, b) => a.time - b.time)
}

/** KC2G's latest reading per ionosonde; longitudes come as 0–360 east. */
export function parseStations(body: string): Ionosonde[] {
  const data: unknown = JSON.parse(body)
  if (!Array.isArray(data)) throw new Error('Invalid ionosonde list')
  const stations: Ionosonde[] = []
  for (const row of data.slice(0, 1000)) {
    const station = row?.station, lat = numeric(station?.latitude), lon = numeric(station?.longitude), confidence = numeric(row?.cs)
    const stamp = row?.time, muf = numeric(row?.mufd), fof2 = numeric(row?.fof2)
    if (lat === null || lon === null || Math.abs(lat) > 90 || lon < -180 || lon > 360 || typeof stamp !== 'string' || (muf === null && fof2 === null)) continue
    if (confidence !== null && confidence >= 0 && confidence < STATION_MIN_CONFIDENCE) continue
    const time = Date.parse(/[zZ]$|[+-]\d\d:\d\d$/.test(stamp) ? stamp : `${stamp}Z`)
    if (!Number.isFinite(time)) continue
    stations.push({ code: String(station.code ?? ''), name: String(station.name ?? station.code ?? '').slice(0, 60), lat, lon: ((lon + 540) % 360) - 180, time, muf, fof2 })
  }
  // Every row unusable means the format changed, not that the stations went quiet.
  if (data.length && !stations.length) throw new Error('No usable ionosonde readings')
  return stations
}

export function nearestStation(stations: Ionosonde[], place: [number, number] | null, now: number): Ionosonde | null {
  if (!place) return null
  let best: Ionosonde | null = null, bestDistance = Infinity
  for (const s of stations) {
    if (now - s.time > STATION_MAX_AGE || s.time - now > HOUR) continue
    const distance = distanceOnEarth({ lat: place[0], lon: place[1] }, { lat: s.lat, lon: s.lon }) ?? Infinity
    if (distance < bestDistance) { best = s; bestDistance = distance }
  }
  return best
}

const BAND_MHZ: Record<string, number> = { '160m': 1.8, '80m': 3.5, '60m': 5.3, '40m': 7, '30m': 10.1, '20m': 14, '17m': 18.068, '15m': 21, '12m': 24.89, '10m': 28, '6m': 50 }
/** The current QSO's frequency in MHz (Ham2K keeps kHz), else the bottom of its band. */
export function operatingMHz(qso: Record<string, JSONValue> | undefined): number | null {
  const khz = numeric(qso?.freq)
  if (khz !== null && khz > 0) return khz / 1000
  return typeof qso?.band === 'string' ? BAND_MHZ[qso.band.toLowerCase()] ?? null : null
}

export function mergePoints(base: Point[], recent: Point[]): Point[] {
  return [...new Map([...base, ...recent].map(p => [p.time, p.value]))].map(([time, value]) => ({ time, value })).sort((a, b) => a.time - b.time)
}
export function windBuckets(points: Point[], bucket = BUCKET): Point[] {
  const bins = new Map<number, { sum: number; count: number }>()
  for (const p of points) {
    const time = Math.floor(p.time / bucket) * bucket, b = bins.get(time) ?? { sum: 0, count: 0 }
    b.sum += p.value; b.count++; bins.set(time, b)
  }
  return [...bins].map(([time, b]) => ({ time, value: b.sum / b.count })).sort((a, b) => a.time - b.time)
}

export type SolarState = { conditions?: Conditions; fetched: number; failed: boolean; feeds: Feeds; stations: Ionosonde[]; stationsFailed: boolean
  /** The last request for the week of wind failed; the 1-hour series has its own flag on its feed. */
  historyFailed: boolean }
export type SolarSource = {
  state: SolarState
  /** Starts a round when one is due and resolves once the round in flight, if any, is done. */
  refresh(clock: Clock): Promise<void>
  /** The week of wind, for a placement that draws it; never awaited. */
  wantHistory(clock: Clock): void
}

/** One source for every placement: the feeds are the same wherever the panel is. */
export function createSolarSource(fetch: Fetch, log?: Log): SolarSource {
  const state: SolarState = { fetched: 0, failed: false, stations: [], stationsFailed: false, historyFailed: false, feeds: { flux: { points: [], failed: false }, kp: { points: [], failed: false }, wind: { points: [], failed: false } } }
  let attempted: number | undefined, successful: number | undefined, pending: Promise<void> | undefined
  let historyAttempt: number | undefined, historySuccess: number | undefined, windRaw: Point[] = []
  // 3.8s keeps a round inside the host's five-second render budget, since the render waits for it.
  async function body(url: string, options: FetchOptions = { timeout: 3800 }) {
    const response = await fetch(url, options)
    if (response.status !== 200) throw new Error(`Solar HTTP ${response.status}`)
    return response.body
  }
  return {
    state,
    refresh({ nowMillis: now, realNowMillis: real }) {
      const due = successful === undefined || real - successful >= 15 * 60000
      if (due && (attempted === undefined || real - attempted >= 60000) && !pending) {
        attempted = real
        pending = (async () => {
          await Promise.all([
            (async () => {
              try { state.conditions = parseConditions(await body(urls.conditions)); state.fetched = now; state.failed = false }
              catch (error) { if (!state.failed) log?.(`hamqsl failed: ${(error as Error)?.message ?? error}`); state.failed = true }
            })(),
            (async () => {
              try { state.stations = parseStations(await body(urls.stations)); state.stationsFailed = false }
              catch (error) { if (!state.stationsFailed) log?.(`KC2G stations failed: ${(error as Error)?.message ?? error}`); state.stationsFailed = true }
            })(),
            ...(['flux', 'kp'] as const).map(async key => {
              try { state.feeds[key] = { points: parseSeries(await body(urls[key]), key === 'flux' ? 'flux' : 'Kp'), fetched: now, failed: false } }
              catch (error) { if (!state.feeds[key].failed) log?.(`NOAA ${key} failed: ${(error as Error)?.message ?? error}`); state.feeds[key].failed = true }
            }),
            (async () => {
              const recent = await body(urls.wind).then(b => parseSeries(b, 'speed')).catch(error => {
                if (!state.feeds.wind.failed) log?.(`NOAA wind failed: ${(error as Error)?.message ?? error}`)
                return null
              })
              windRaw = mergePoints(windRaw, recent ?? []).slice(-11000)
              state.feeds.wind.points = windRaw
              state.feeds.wind.failed = recent === null
              if (recent) state.feeds.wind.fetched = now
            })(),
          ])
          if (!state.failed) successful = real
        })().finally(() => { pending = undefined })
      }
      return pending ?? Promise.resolve()
    },
    // The week of wind is 1.13MB: too big for a round's 3.8s on a slow link, and sharing the link with
    // the round can push hamqsl past its timeout. So it starts only once hamqsl has answered, no render
    // waits for it, it runs under the host's own longer timeout, and the next tick draws it. Not behind
    // a failed hamqsl, even with older indices on screen: that failure is the sign of a slow link, and
    // the megabyte is the most expensive thing the panel could put on it next.
    wantHistory({ realNowMillis: real }) {
      if (!state.conditions || state.failed) return
      const due = (historySuccess === undefined || real - historySuccess >= 6 * HOUR) && (historyAttempt === undefined || real - historyAttempt >= 15 * 60000)
      if (!due) return
      historyAttempt = real
      body(urls.history, {}).then(b => parseSeries(b, 'speed')).then(history => {
        historySuccess = real
        state.historyFailed = false
        windRaw = mergePoints(history, windRaw).slice(-11000)
        state.feeds.wind.points = windRaw
      }).catch(error => {
        if (!state.historyFailed) log?.(`NOAA wind history failed: ${(error as Error)?.message ?? error}`)
        state.historyFailed = true
      })
    },
  }
}
