// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
import type { FormDefinition, JSONValue, SettingsField } from '@ham2k/extension-sdk'
import { panelTheme, themeField, type PanelTheme } from '@ham2k/lib-panel-themes'
import type { Ionosonde } from './solarData.ts'

/** What can sit below the top row, in the order a new placement shows them. */
export const SECTIONS = ['muf', 'details', 'forecast', 'bands', 'sfi', 'kp', 'wind'] as const
export type Section = typeof SECTIONS[number]
export type Options = { sections: Section[]; days: 1 | 3 | 7; theme: PanelTheme }

const en = {
  title: 'KI2D’s Weather & Solar', description: 'Solar and local weather reports in one panel, with forecast, propagation and history',
  location: 'Location', locationHelp: 'Grid square or latitude,longitude. Blank follows the operation.',
  sectionsLabel: 'Sections', sectionLabel: 'Section',
  sections: { muf: 'MUF and foF2', details: 'Weather details', forecast: 'Local weather hourly forecast', bands: 'Band conditions', sfi: 'SFI history', kp: 'Kp history', wind: 'Solar wind history' } as Record<Section, string>,
  range: 'History range', ranges: { 7: '7 days', 3: '3 days', 1: '1 day' },
  update: 'This panel needs the panel environment API.',
  solarUnavailable: 'Solar weather unavailable. Retrying shortly.', weatherUnavailable: 'Weather unavailable. Retrying shortly.',
  noLocation: 'Set a location in this panel’s settings or in the operation.',
  badLocation: 'Invalid location. Use a grid square or latitude,longitude.',
  stale: 'Refresh failed', staleShort: (minutes: number) => `Failed · ${minutes}m`, age: 'min ago', day: 'Day', night: 'Night', band: 'Band',
  good: 'Good', fair: 'Fair', poor: 'Poor', unknown: '—', solarWind: 'Wind',
  inspect: 'Solar history', history: 'NOAA history unavailable', mean: (span: string) => `${span} mean`,
  mufNoLocation: 'MUF: set a location for the panel or the operation', mufNoStation: 'MUF: no recent ionosonde readings', mufUnavailable: 'MUF: ionosonde readings unavailable',
  forecastHour: 'Forecast hour', humidity: 'Humidity', rain: 'Rain', wind: 'Wind', gusts: 'gusts', sunrise: 'Sunrise', sunset: 'Sunset',
  sky: ['Clear', 'Partly cloudy', 'Cloudy', 'Fog', 'Drizzle', 'Rain', 'Snow', 'Thunderstorms', 'Unknown'],
  sources: 'Data sources', sourcesLink: 'Sources', lastFailed: 'Last refresh failed.', openMeteo: 'Current weather and the hourly forecast', hamqsl: 'Solar indices and band conditions, by N0NBH',
  noaa: 'NOAA Space Weather Prediction Center: solar flux, Kp and solar wind history',
  kc2g: 'MUF and foF2 from the nearest ionosonde, gathered by KC2G', kc2gFrom: (station: string) => `MUF and foF2 from ${station}, gathered by KC2G`,
}
const es: typeof en = {
  title: 'Tiempo y sol de KI2D', description: 'Informes solares y del tiempo local en un solo panel, con pronóstico, propagación e historial',
  location: 'Ubicación', locationHelp: 'Cuadrícula o latitud,longitud. Vacío usa la ubicación de la operación.',
  sectionsLabel: 'Secciones', sectionLabel: 'Sección',
  sections: { muf: 'MUF y foF2', details: 'Detalles del tiempo', forecast: 'Pronóstico local del tiempo por hora', bands: 'Propagación por banda', sfi: 'Historial de SFI', kp: 'Historial de Kp', wind: 'Historial del viento solar' },
  range: 'Período del historial', ranges: { 7: '7 días', 3: '3 días', 1: '1 día' },
  update: 'Este panel necesita la API de contexto visual.',
  solarUnavailable: 'Tiempo solar no disponible. Se reintentará pronto.', weatherUnavailable: 'Tiempo no disponible. Se reintentará pronto.',
  noLocation: 'Define la ubicación del panel o de la operación.',
  badLocation: 'Ubicación inválida. Usa una cuadrícula o latitud,longitud.',
  stale: 'Actualización fallida', staleShort: (minutes: number) => `Falló · ${minutes} min`, age: 'min atrás', day: 'Día', night: 'Noche', band: 'Banda',
  good: 'Buena', fair: 'Regular', poor: 'Mala', unknown: '—', solarWind: 'Viento',
  inspect: 'Historial solar', history: 'Historial NOAA no disponible', mean: (span: string) => `media ${span}`,
  mufNoLocation: 'MUF: define la ubicación del panel o de la operación', mufNoStation: 'MUF: sin lecturas recientes de ionosondas', mufUnavailable: 'MUF: lecturas de ionosondas no disponibles',
  forecastHour: 'Hora del pronóstico', humidity: 'Humedad', rain: 'Lluvia', wind: 'Viento', gusts: 'ráfagas', sunrise: 'Amanecer', sunset: 'Atardecer',
  sky: ['Despejado', 'Parcialmente nublado', 'Nublado', 'Niebla', 'Llovizna', 'Lluvia', 'Nieve', 'Tormentas', 'Desconocido'],
  sources: 'Fuentes de datos', sourcesLink: 'Fuentes', lastFailed: 'La última actualización falló.', openMeteo: 'Tiempo actual y pronóstico por hora', hamqsl: 'Índices solares y propagación por banda, de N0NBH',
  noaa: 'Centro de Predicción del Clima Espacial de NOAA: flujo solar, Kp e historial del viento solar',
  kc2g: 'MUF y foF2 de la ionosonda más cercana, recopilados por KC2G', kc2gFrom: (station: string) => `MUF y foF2 de ${station}, recopilados por KC2G`,
}
export type Words = typeof en
export const words = (locale?: string): Words => locale?.startsWith('es') ? es : en

/**
 * A row of the Sections list keeps its section's key, which no change of language or wording
 * moves; the app titles the row with the label of the option the key matches (extension API 35;
 * an older app shows the key). A label, in either language, is read too.
 */
export function sectionFor(value: unknown): Section | null {
  if (typeof value !== 'string') return null
  const name = value.trim().toLowerCase()
  return SECTIONS.find(key => key === name || en.sections[key].toLowerCase() === name || es.sections[key].toLowerCase() === name) ?? null
}

/**
 * The sections a placement shows, in its order. Unset, as in a new placement, shows all of them
 * over a week. A section left out of a saved list stays hidden, as it would be had its row been
 * switched off; a row naming no section, or one already named above it, is skipped.
 */
export function panelOptions(config: Record<string, JSONValue> | undefined): Options {
  const saved = config?.sections
  const rows: unknown[] = Array.isArray(saved) ? saved : SECTIONS.map(section => ({ section }))
  const seen = new Set<Section>(), sections: Section[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const section = sectionFor((row as Record<string, unknown>).section)
    if (!section || seen.has(section)) continue
    seen.add(section)
    if ((row as Record<string, unknown>).on !== false) sections.push(section)
  }
  const days = Number(config?.days)
  return { sections, days: days === 1 || days === 3 ? days : 7, theme: panelTheme(config) }
}

export function settingsForm(locale?: string): SettingsField[] {
  const t = words(locale)
  return [
    { type: 'field', fieldType: 'text', key: 'location', label: t.location, description: t.locationHelp },
    {
      type: 'field', fieldType: 'list', key: 'sections', label: t.sectionsLabel, itemLabel: t.sectionLabel,
      itemTitle: '${section}', orderable: true, itemSwitch: 'on', inline: true,
      value: SECTIONS.map(section => ({ section, on: true })),
      itemFields: [{ type: 'field', fieldType: 'select', key: 'section', label: t.sectionLabel, value: SECTIONS[0], options: SECTIONS.map(key => ({ value: key, label: t.sections[key] })) }],
    },
    { type: 'field', fieldType: 'select', key: 'days', label: t.range, value: '7', options: ([7, 3, 1] as const).map(days => ({ value: String(days), label: t.ranges[days] })) },
    themeField(locale),
  ]
}

export type SourceKey = 'open-meteo' | 'hamqsl' | 'noaa' | 'kc2g'

/** The sheet crediting each source, saying of those whose last refresh failed that it did. */
export function sourcesForm(locale: string | undefined, station: Ionosonde | null, failed: Partial<Record<SourceKey, boolean>> = {}): FormDefinition {
  const t = words(locale)
  const link = (key: SourceKey, label: string, url: string, description: string) =>
    ({ type: 'link' as const, key, label, url, description: failed[key] ? `${description}. ${t.lastFailed}` : description })
  return { title: t.sources, elements: [
    link('open-meteo', 'Open-Meteo', 'https://open-meteo.com/', t.openMeteo),
    link('hamqsl', 'hamqsl.com', 'https://www.hamqsl.com/solar.html', t.hamqsl),
    link('noaa', 'NOAA SWPC', 'https://www.swpc.noaa.gov/', t.noaa),
    link('kc2g', 'KC2G', 'https://prop.kc2g.com/stations/', station ? t.kc2gFrom(station.name) : t.kc2g),
  ] }
}
