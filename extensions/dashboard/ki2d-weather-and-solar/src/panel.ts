// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
import type { FormDefinition, PanelHook } from '@ham2k/extension-sdk'
import { panelOptions, settingsForm, sourcesForm, words } from './options.ts'
import { conditionsDocument, type Layout } from './scene.ts'
import { createSolarSource, nearestStation, operatingMHz, type Fetch, type Log } from './solarData.ts'
import { createWeatherSource, panelLocation, type Entry } from './weatherData.ts'

type ShowForm = (form: FormDefinition) => Promise<unknown>

export function createConditionsPanel(fetch: Fetch, showForm?: ShowForm, log?: Log): PanelHook {
  // Both sources are shared by every placement: the solar feeds by all of them, the weather by panes
  // looking at the same place in the same units. A change of theme, size or sections, or a slide
  // across a chart, never fetches again.
  const solar = createSolarSource(fetch, log), weather = createWeatherSource(fetch, log)
  return {
    async getPanels(_args, ctx) {
      const t = words(ctx.locale)
      return [{ key: 'conditions', title: t.title, description: t.description, icon: 'weather-partly-cloudy', multiple: true, on: ['operation', 'qso', 'tick:60'], form: settingsForm(ctx.locale) }]
    },
    async render(args, ctx) {
      const t = words(args.environment?.locale ?? ctx.locale)
      if (!args.environment || !args.clock) return { kind: 'markdown', content: t.update }
      const clock = args.clock, now = clock.nowMillis
      const { place, typed } = panelLocation(args.config, args.operation)
      // The two rounds run side by side, each inside the render's budget on its own.
      const [, entry] = await Promise.all([
        solar.refresh(clock),
        place ? weather.refresh(place, ctx.distanceUnits === 'miles', clock) : Promise.resolve(undefined as Entry | undefined),
      ])
      const state = solar.state, options = panelOptions(args.config)
      const weatherNote = !place ? (typed ? t.badLocation : t.noLocation) : entry?.reading ? undefined : t.weatherUnavailable
      if (!state.conditions && !entry?.reading) return { kind: 'markdown', content: `${t.solarUnavailable}\n\n${weatherNote}` }
      const layout: Layout = { windRoom: false }
      const scene = conditionsDocument(args.environment, {
        solar: state.conditions, solarFetched: state.fetched, solarFailed: state.failed, feeds: state.feeds,
        station: nearestStation(state.stations, place, now), stationsFailed: state.stationsFailed, historyFailed: state.historyFailed, located: place !== null, badLocation: typed && !place, mhz: operatingMHz(args.qso),
        weather: entry?.reading, weatherFetched: entry?.fetchedAt, weatherFailed: !!entry?.failed, weatherNote,
      }, now, options, layout)
      // Only for a placement with room to draw it, so one that hides the wind, or is too short for it,
      // never pulls the megabyte; the cache is shared, so the first that has room fetches it for all.
      if (layout.windRoom) solar.wantHistory(clock)
      // Panes that look somewhere else than the operation say where in their title.
      const location = typeof args.config.location === 'string' ? args.config.location.trim() : ''
      return { kind: 'svgScene', scene, ...(location ? { title: `${t.title} · ${location}` } : {}) }
    },
    // Scenes cannot open a URL themselves; the host's sheet does, from its link elements.
    async onEvent(args, ctx) {
      if (args.event.action === 'sources' && showForm) {
        const state = solar.state, place = panelLocation(args.config, args.operation).place
        const station = nearestStation(state.stations, place, args.clock?.nowMillis ?? Date.now())
        const failed = {
          'open-meteo': !!(place && weather.peek(place, ctx.distanceUnits === 'miles')?.failed), hamqsl: state.failed,
          noaa: state.historyFailed || Object.values(state.feeds).some(feed => feed.failed), kc2g: state.stationsFailed,
        }
        showForm(sourcesForm(args.environment?.locale ?? ctx.locale, station, failed)).catch(error => log?.(`Sources sheet failed: ${(error as Error)?.message ?? error}`))
      }
      return { values: {} }
    },
  }
}
