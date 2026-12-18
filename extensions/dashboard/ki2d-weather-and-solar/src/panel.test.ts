// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FormDefinition, HookContext, PanelEnvironment, PanelRenderArgs, SvgScene } from '@ham2k/extension-sdk'
import { panelOptions, sectionFor, settingsForm, sourcesForm, SECTIONS } from './options.ts'
import { createConditionsPanel } from './panel.ts'
import { conditionsDocument, textWidth } from './scene.ts'
import { urls } from './solarData.ts'
import { panelLocation, parseWeather, stampOf } from './weatherData.ts'

const style = { fontFamily: 'Roboto', fontFamilyFallback: ['NotoColorEmoji'], fontSize: 14, scaledFontSize: 14, fontWeight: 400, lineHeight: 1.2, letterSpacing: 0 }
const environment: PanelEnvironment = {
  version: 1, width: 440, height: 900, safeInsets: { left: 0, top: 0, right: 0, bottom: 0 },
  brightness: 'dark', colors: {
    surface: '#101010', surfaceContainer: '#202020', onSurface: '#eeeeee', onSurfaceVariant: '#bbbbbb',
    accent: '#00ffff', primary: '#00cccc', onPrimary: '#000000', secondary: '#ff00ff',
    outline: '#aaaaaa', outlineVariant: '#555555', error: '#ff0000', onError: '#ffffff',
  },
  typography: { body: style, label: style, title: { ...style, fontSize: 16, scaledFontSize: 16 }, display: { ...style, fontSize: 36, scaledFontSize: 36 }, mono: { ...style, fontFamily: 'RobotoMono' } },
  locale: 'en', textDirection: 'ltr', devicePixelRatio: 2, reducedMotion: false, highContrast: false,
}
const now = Date.UTC(2026, 8, 17, 12)
const args: PanelRenderArgs = { panelKey: 'conditions', operation: { grid: 'FN42' }, qso: { freq: 14074 }, qsoCount: 0, config: {}, reason: 'initial', environment, clock: { nowMillis: now, realNowMillis: now } }
const ctx: HookContext = { online: true, locale: 'en', distanceUnits: 'kilometers' }

const xml = '<solar><solarflux>132</solarflux><sunspots>83</sunspots><aindex>6</aindex><kindex>2</kindex><band time="day" name="80m-40m">Fair</band><band name="80m-40m" time="night">Good</band></solar>'
const stamps = Array.from({ length: 12 }, (_, i) => now - (11 - i) * 3 * 3600000)
const utc = (time: number) => new Date(time).toISOString().replace('Z', '')
const weather = {
  utc_offset_seconds: -14400, timezone_abbreviation: 'EDT',
  current: { temperature_2m: 24, weather_code: 2, relative_humidity_2m: 60, wind_speed_10m: 12, wind_gusts_10m: 20, wind_direction_10m: 315 }, current_units: { temperature_2m: '°C' },
  hourly: { time: Array.from({ length: 8 }, (_, i) => now / 1000 + i * 3600), temperature_2m: [24, 25, 26, 25, 23, 22, 21, 20], precipitation_probability: [0, 20, 40, 80, 50, 20, 10, 0] },
  daily: { sunrise: [now / 1000 - 6 * 3600], sunset: [now / 1000 + 7 * 3600] },
}
const bodies: Record<string, string> = {
  [urls.conditions]: xml,
  [urls.flux]: JSON.stringify(stamps.map((time, i) => ({ time_tag: utc(time), flux: 130 + i }))),
  [urls.kp]: JSON.stringify([['time_tag', 'Kp'], ...stamps.map((time, i) => [utc(time), String(i % 5)])]),
  [urls.wind]: JSON.stringify([['time_tag', 'speed'], ...stamps.map((time, i) => [utc(time), 400 + i * 20])]),
  [urls.history]: JSON.stringify([['time_tag', 'speed'], ...stamps.map((time, i) => [utc(time), 390 + i * 20])]),
  [urls.stations]: JSON.stringify([{ time: utc(now - 600000), mufd: 28.4, fof2: 8.6, cs: 70, station: { name: 'Millstone Hill, MA, USA', code: 'MHJ45', latitude: '42.6', longitude: '288.5' } }]),
}
type Answer = { status: number; body: string }
function server(override: (url: string) => Answer | undefined = () => undefined) {
  const calls: string[] = []
  const fetch = async (url: string) => {
    calls.push(url)
    return override(url) ?? (url.startsWith('https://api.open-meteo.com/') ? { status: 200, body: JSON.stringify(weather) } : { status: 200, body: bodies[url] ?? '' })
  }
  return { calls, fetch }
}
async function scene(panel = createConditionsPanel(server().fetch), extra: Partial<PanelRenderArgs> = {}): Promise<SvgScene> {
  const result = await panel.render({ ...args, ...extra }, ctx)
  assert.equal(result.kind, 'svgScene')
  return (result as { scene: SvgScene }).scene
}
const layer = (s: SvgScene, id: string) => s.layers.find(l => l.id === id)
const top = (s: SvgScene, id: string) => layer(s, id)?.y ?? NaN

test('a new placement shows every section; a saved list shows its own, in its order, switched-off rows hidden', () => {
  assert.deepEqual(panelOptions({}).sections, [...SECTIONS])
  assert.deepEqual(panelOptions({ sections: [] }).sections, [])
  const saved = panelOptions({ sections: [
    { section: 'Kp history' }, { section: 'Pronóstico local del tiempo por hora' }, { section: 'muf', on: false },
    { section: 'kp' }, { section: 'nonsense' }, {}, 'stray', { section: 'SFI HISTORY', on: true },
  ] })
  assert.deepEqual(saved.sections, ['kp', 'forecast', 'sfi'], 'labels in either language and keys name a section; repeats and strays are skipped')
  assert.equal(sectionFor('Detalles del tiempo'), 'details')
  assert.equal(panelOptions({ days: '3' }).days, 3)
  assert.equal(panelOptions({ days: 'x' }).days, 7)
})

test('the Sections list is orderable, switched per row, and lists every section by its label', () => {
  for (const locale of ['en', 'es']) {
    const list = settingsForm(locale).find(field => field.key === 'sections') as Record<string, any>
    assert.equal(list.fieldType, 'list'); assert.equal(list.orderable, true); assert.equal(list.itemSwitch, 'on'); assert.equal(list.inline, true)
    assert.deepEqual(panelOptions({ sections: list.value }).sections, [...SECTIONS], `${locale} defaults read back as every section`)
    const options = list.itemFields[0].options as { value: string; label: string }[]
    assert.deepEqual(options.map(o => o.value), [...SECTIONS], `${locale} picker keeps each section's key, whatever the language`)
    assert.deepEqual(options.map(o => sectionFor(o.label)), [...SECTIONS], `${locale} picker names each section once`)
    assert.ok(list.value.every((row: { section: string }) => SECTIONS.includes(row.section as never)), 'new placements save keys')
  }
})

test('the location typed in settings wins over the operation, and a bad one is told apart from none', () => {
  assert.deepEqual(panelLocation({ location: '40.5, -74' }, { grid: 'FN42' }), { place: [40.5, -74], typed: true })
  assert.deepEqual(panelLocation({ location: 'nowhere' }, { grid: 'FN42' }), { place: null, typed: true })
  assert.deepEqual(panelLocation({}, { lat: 10, lon: 20, grid: 'FN42' }), { place: [10, 20], typed: false })
  assert.equal(panelLocation({}, { grid: 'FN42' }).place?.length, 2)
  assert.deepEqual(panelLocation({}, {}), { place: null, typed: false })
  assert.equal(panelLocation({}, { lat: 95, lon: 10, grid: 'FN42' }).place?.length, 2, 'coordinates out of range fall back to the grid')
})

test('the top row keeps the indices left and the weather right, a widest index apart', async () => {
  const s = await scene()
  const metrics = ['sfi', 'sn', 'a', 'kp'].map(id => layer(s, id)!)
  const temperature = layer(s, 'temperature')!, icon = layer(s, 'condition-icon')!
  assert.equal(temperature.text!.literal, '24°C')
  assert.equal(temperature.y, metrics[0].y, 'one row')
  assert.ok(temperature.x + temperature.width <= s.width - 8 + .01, 'the weather sits against the right edge')
  const lastMetric = metrics[3], widest = Math.max(...metrics.map(m => m.width))
  assert.ok(icon.x - (lastMetric.x + lastMetric.width) >= widest - .01, 'the gap is at least the widest index')
  // Too narrow for both at a readable size: the weather takes a row of its own.
  const narrow = await scene(undefined, { environment: { ...environment, width: 200, height: 400 } })
  assert.ok(top(narrow, 'temperature') > top(narrow, 'sfi'))
})

test('sections follow the placement order and the ones that do not fit are left out', async () => {
  const panel = createConditionsPanel(server().fetch)
  const ordered = await scene(panel, { config: { sections: [{ section: 'kp' }, { section: 'details' }, { section: 'muf' }, { section: 'forecast' }] } })
  assert.ok(top(ordered, 'kp-caption') < top(ordered, 'sky'))
  assert.ok(top(ordered, 'sky') < top(ordered, 'muf-0'))
  assert.ok(top(ordered, 'muf-0') < top(ordered, 'forecast-caption'))
  assert.equal(layer(ordered, 'flux-chart'), undefined, 'SFI history is not in the list')
  assert.equal(layer(ordered, 'band-0'), undefined)
  assert.deepEqual(ordered.controls!.map(c => c.id), ['kp-history', 'hour', 'sources'])
  // A short pane keeps the first sections, then whatever smaller ones still fit.
  const short = await scene(panel, { environment: { ...environment, height: 220 }, config: { sections: [{ section: 'muf' }, { section: 'forecast' }, { section: 'sfi' }, { section: 'details' }] } })
  assert.ok(layer(short, 'muf-0') && layer(short, 'forecast-chart'))
  assert.equal(layer(short, 'flux-chart'), undefined)
  for (const l of short.layers) assert.ok(l.y + l.height <= short.height + .01 || l.id === 'surface', `${l.id} stays inside the pane`)
})

test('every history shares the one moment, each chart with its own slider', async () => {
  const s = await scene(undefined, { config: { sections: [{ section: 'sfi' }, { section: 'forecast' }, { section: 'kp' }] } })
  const sliders = s.controls!.filter(c => c.kind === 'slider')
  assert.deepEqual(sliders.map(c => c.value), ['time', 'hour', 'time'])
  assert.equal(sliders[0].valueLabels!.length, 57)
  assert.match(String(layer(s, 'forecast-caption')!.text!.samples![3]), /^11:00 · 25°C · Rain 80%$/)
})

test('both feeds are fetched once for every placement, and resizing or reordering fetches nothing', async () => {
  const { calls, fetch } = server()
  const panel = createConditionsPanel(fetch)
  await Promise.all([scene(panel), scene(panel, { instanceId: 'two' })])
  const first = calls.length
  assert.equal(calls.filter(url => url.startsWith('https://api.open-meteo.com/')).length, 1)
  assert.equal(calls.filter(url => url === urls.conditions).length, 1)
  await scene(panel, { environment: { ...environment, width: 700 }, config: { sections: [{ section: 'bands' }] } })
  assert.equal(calls.length, first)
})

test('without a location the solar side still draws and says what the weather needs', async () => {
  const s = await scene(undefined, { operation: {} })
  assert.equal(layer(s, 'temperature'), undefined)
  assert.equal(layer(s, 'weather-note')!.text!.literal, 'Set a location in this panel’s settings or in the operation.')
  assert.equal(layer(s, 'muf-hint')!.text!.literal, 'MUF: set a location for the panel or the operation')
  assert.equal(layer(s, 'credits')!.text!.literal, 'Sources')
  const bad = await scene(undefined, { config: { location: 'nowhere' } })
  assert.match(layer(bad, 'weather-note')!.text!.literal!, /^Invalid location/)
})

test('with hamqsl down the weather still draws, and with both down the panel says so', async () => {
  const solarDown = await scene(createConditionsPanel(server(url => url === urls.conditions ? { status: 503, body: '' } : undefined).fetch))
  assert.equal(layer(solarDown, 'sfi')!.text!.literal, 'SFI —')
  assert.equal(layer(solarDown, 'temperature')!.text!.literal, '24°C')
  assert.match(layer(solarDown, 'solar-note')!.text!.literal!, /^Solar weather unavailable/)
  const panel = createConditionsPanel(server(() => ({ status: 503, body: '' })).fetch)
  const result = await panel.render(args, ctx)
  assert.equal(result.kind, 'markdown')
})

test('the Sources link opens a sheet crediting all four sources', async () => {
  const forms: FormDefinition[] = []
  const panel = createConditionsPanel(server().fetch, async form => { forms.push(form) })
  const s = await scene(panel)
  assert.equal(layer(s, 'credits')!.text!.literal, 'Sources')
  await panel.onEvent!({ ...args, event: { action: 'sources' } } as any, ctx)
  assert.deepEqual(forms[0].elements.map(e => (e as { key?: string }).key), ['open-meteo', 'hamqsl', 'noaa', 'kc2g'])
  assert.match(String((forms[0].elements[3] as { description?: string }).description), /Millstone Hill/)
  assert.match(String((sourcesForm('en', null).elements[3] as { description?: string }).description), /^MUF and foF2 from the nearest ionosonde/)
})

test('a pane too small to draw in gets an empty scene rather than an error', () => {
  const s = conditionsDocument({ ...environment, width: 30, height: 20 }, { solarFetched: now, solarFailed: false, feeds: { flux: { points: [], failed: false }, kp: { points: [], failed: false }, wind: { points: [], failed: false } }, station: null, weatherFailed: false, located: false, mhz: null }, now)
  assert.deepEqual(s.layers, [])
  assert.ok(textWidth('SFI 132', 36) > textWidth('A 6', 36))
})

test('with only the top row, the bottom line holds a short MUF on the left and the next sunrise or sunset on the right', async () => {
  const short = { ...environment, width: 520, height: 72 }
  const s = await scene(undefined, { environment: short })
  assert.equal(layer(s, 'credits'), undefined)
  assert.equal(layer(s, 'source'), undefined)
  const sources = s.controls?.find(c => c.id === 'sources')
  assert.equal(sources?.width, s.width, 'the whole line opens the sources sheet')
  const pieces = s.layers.filter(l => l.id.startsWith('footer-muf-'))
  assert.deepEqual(pieces.map(l => l.text!.literal), ['MUF', '28', '·', 'foF2', '9'])
  assert.equal(pieces[0].x, 10)
  const sun = layer(s, 'footer-sun')!
  assert.equal(sun.text!.literal, 'Sunset 15:00')
  assert.ok(Math.abs(sun.x + sun.width - (s.width - 10)) < .01, 'against the right margin')
  assert.ok(sun.x - (layer(s, 'footer-sun-icon')!.x + 16) <= 6, 'beside its icon')
  assert.equal(sun.y, pieces[0].y)
  // A placement that hides the MUF gets the age there instead.
  const hidden = await scene(undefined, { environment: short, config: { sections: [{ section: 'muf', on: false }] } })
  assert.equal(hidden.layers.filter(l => l.id.startsWith('footer-muf-')).length, 0)
  assert.equal(layer(hidden, 'source')!.text!.literal, '0 min ago')
})

test('the week of wind is fetched only for a placement with room to draw it', async () => {
  const history = (calls: string[]) => calls.filter(url => url === urls.history).length
  const short = server()
  const cramped = await scene(createConditionsPanel(short.fetch), { environment: { ...environment, height: 400 } })
  assert.equal(layer(cramped, 'wind-chart'), undefined)
  assert.equal(history(short.calls), 0, 'the wind chart, last in the list, does not fit')
  const hidden = server()
  await scene(createConditionsPanel(hidden.fetch), { config: { sections: [{ section: 'sfi' }] } })
  assert.equal(history(hidden.calls), 0)
  const tall = server()
  await scene(createConditionsPanel(tall.fetch), { environment: { ...environment, height: 1400 } })
  assert.equal(history(tall.calls), 1)
  // Still loading, the one-hour feed alone fills no three-hour mean, and yet it has room.
  const loading = server(url => url === urls.wind ? { status: 200, body: JSON.stringify([['time_tag', 'speed'], [utc(now), 400]]) } : undefined)
  const s = await scene(createConditionsPanel(loading.fetch), { config: { sections: [{ section: 'wind' }] } })
  assert.equal(history(loading.calls), 1)
  assert.equal(layer(s, 'history-unavailable'), undefined, 'a history on its way is not reported gone')
  const failed = await scene(createConditionsPanel(server(url => url === urls.wind || url === urls.history ? { status: 503, body: '' } : undefined).fetch), { config: { sections: [{ section: 'wind' }] } })
  assert.equal(layer(failed, 'history-unavailable')!.text!.literal, 'NOAA history unavailable')
})

test('a pane shorter than the top row and the bottom line together keeps the top row', async () => {
  for (const [width, height] of [[200, 62], [720, 48]]) {
    const s = await scene(undefined, { environment: { ...environment, width, height } })
    const ids = s.layers.map(l => l.id)
    assert.ok(!ids.some(id => id === 'source' || id === 'credits' || id.startsWith('footer-')), `${width}x${height}: no bottom line`)
    assert.ok(ids.includes('sfi'))
    if (!ids.includes('temperature')) assert.ok(!ids.includes('condition-icon'), 'no weather icon without its temperature')
    for (const l of s.layers) assert.ok(l.y + l.height <= height + .01, `${l.id} inside the pane`)
  }
})

test('in the bottom line, the MUF never runs into the sunrise or sunset', async () => {
  const wide = server(url => url === urls.stations ? { status: 200, body: JSON.stringify([{ time: utc(now - 600000), mufd: 28.4, fof2: 19, cs: 70, station: { name: 'Millstone Hill, MA, USA', code: 'MHJ45', latitude: '42.6', longitude: '288.5' } }]) } : undefined)
  for (const width of [200, 220, 240, 360]) {
    const s = await scene(createConditionsPanel(wide.fetch), { environment: { ...environment, width, height: 96, typography: { ...environment.typography, label: { ...style, scaledFontSize: 15.4 } } } })
    const muf = s.layers.filter(l => l.id.startsWith('footer-muf-')), icon = layer(s, 'footer-sun-icon')
    if (!muf.length || !icon) continue
    const last = muf[muf.length - 1]
    assert.ok(last.x + last.width <= icon.x + .01, `${width}: MUF ends before the sun`)
  }
})

test('in the bottom line, a failed refresh shows in place of the MUF', async () => {
  let down = false
  const panel = createConditionsPanel(server(url => down && url === urls.conditions ? { status: 503, body: '' } : undefined).fetch)
  const short = { environment: { ...environment, width: 520, height: 72 } }
  await scene(panel, short)
  down = true
  const later = await scene(panel, { ...short, clock: { nowMillis: now + 900000, realNowMillis: now + 900000 } })
  assert.equal(later.layers.filter(l => l.id.startsWith('footer-muf-')).length, 0)
  assert.match(layer(later, 'source')!.text!.literal!, /^Refresh failed · 15 min ago/)
  assert.equal(layer(later, 'source')!.text!.color, environment.colors.error)
})

test('on a narrow pane a failed refresh keeps its room ahead of the credits and the sunset, and is logged once', async () => {
  let down = false
  const logged: string[] = []
  const panel = createConditionsPanel(server(url => down && url === urls.conditions ? { status: 503, body: '' } : undefined).fetch, undefined, message => logged.push(message))
  await scene(panel)
  down = true
  for (const [width, height, minutes] of [[160, 130, 15], [200, 130, 16], [250, 300, 17], [300, 120, 18]]) {
    const at = now + minutes * 60000
    const s = await scene(panel, { environment: { ...environment, width, height }, clock: { nowMillis: at, realNowMillis: at } })
    const source = layer(s, 'source')
    assert.ok(source, `${width}×${height}: the failed refresh shows`)
    const said = source.text!.literal!
    assert.match(said, width < 200 ? /^Failed · \d+m$/ : /^Refresh failed · \d+ min ago/)
    assert.ok(source.width >= textWidth(said, 14, 400), `${width}×${height}: "${said}" has its room`)
    assert.ok(s.controls?.some(c => c.id === 'sources'), `${width}×${height}: the sources stay a tap away`)
  }
  assert.deepEqual(logged.filter(m => m.startsWith('hamqsl')), ['hamqsl failed: Solar HTTP 503'])
})

test('a pane with no room for the bottom line dims the readings a failed refresh left, and its top row opens the sources', async () => {
  let down = false
  const panel = createConditionsPanel(server(url => down && url === urls.conditions ? { status: 503, body: '' } : undefined).fetch)
  const strip = { environment: { ...environment, width: 440, height: 50 } }
  const fresh = await scene(panel, strip)
  assert.equal(layer(fresh, 'source'), undefined)
  assert.equal(layer(fresh, 'sfi')!.text!.color, environment.colors.onSurface)
  down = true
  const later = await scene(panel, { ...strip, clock: { nowMillis: now + 900000, realNowMillis: now + 900000 } })
  for (const id of ['sfi', 'sn', 'a', 'kp']) assert.equal(layer(later, id)!.text!.color, environment.colors.outline, id)
  assert.ok(layer(later, 'sun')!.svg!.includes(environment.colors.outline), 'the sun dims with the indices')
  assert.equal(layer(later, 'temperature')!.text!.color, environment.colors.onSurface, 'the weather still refreshed')
  assert.ok(later.controls?.some(c => c.id === 'sources' && c.y === 0))
})

test('ionosonde readings that fail to arrive say so in the MUF section', async () => {
  const s = await scene(createConditionsPanel(server(url => url === urls.stations ? { status: 503, body: '' } : undefined).fetch))
  assert.equal(layer(s, 'muf-hint')!.text!.literal, 'MUF: ionosonde readings unavailable')
  // With a MUF still on show from the last readings, the bottom line says the refresh failed.
  let down = false
  const panel = createConditionsPanel(server(url => down && url === urls.stations ? { status: 503, body: '' } : undefined).fetch)
  await scene(panel)
  down = true
  const later = await scene(panel, { clock: { nowMillis: now + 900000, realNowMillis: now + 900000 } })
  assert.ok(later.layers.some(l => l.id.startsWith('muf-')), 'the last MUF still shows')
  assert.match(layer(later, 'source')!.text!.literal!, /^Refresh failed/)
})

test('a NOAA history drawn on the pane counts toward a failed refresh and the age', async () => {
  let down = false
  const panel = createConditionsPanel(server(url => down && url === urls.flux ? { status: 503, body: '' } : undefined).fetch)
  await scene(panel)
  down = true
  const later = await scene(panel, { clock: { nowMillis: now + 900000, realNowMillis: now + 900000 } })
  assert.ok(layer(later, 'flux-caption'), 'the SFI history is drawn')
  assert.match(layer(later, 'source')!.text!.literal!, /^Refresh failed · 15 min ago/)
})

test('the sources sheet says which source last failed', async () => {
  const forms: FormDefinition[] = []
  const panel = createConditionsPanel(server(url => url === urls.conditions || url === urls.stations ? { status: 503, body: '' } : undefined).fetch, async form => { forms.push(form) })
  await scene(panel)
  await panel.onEvent!({ ...args, event: { action: 'sources' } } as any, ctx)
  const said = Object.fromEntries(forms[0].elements.map(e => [(e as { key: string }).key, String((e as { description?: string }).description)]))
  assert.match(said.hamqsl, /\. Last refresh failed\.$/)
  assert.match(said.kc2g, /\. Last refresh failed\.$/)
  assert.doesNotMatch(said['open-meteo'], /failed/)
  assert.doesNotMatch(said.noaa, /failed/)

  const weekDown: FormDefinition[] = []
  const slow = createConditionsPanel(server(url => url === urls.history ? { status: 503, body: '' } : undefined).fetch, async form => { weekDown.push(form) })
  await scene(slow)
  await new Promise(resolve => setTimeout(resolve, 0))
  await slow.onEvent!({ ...args, event: { action: 'sources' } } as any, ctx)
  assert.match(String((weekDown[0].elements[2] as { description?: string }).description), /Last refresh failed\.$/, 'a failed week of wind marks NOAA')
})

test('an invalid typed location gets one note, and a pane looking elsewhere says where in its title', async () => {
  const bad = await scene(undefined, { config: { location: 'nowhere' } })
  assert.equal(layer(bad, 'muf-hint'), undefined)
  const panel = createConditionsPanel(server().fetch)
  const typed = await panel.render({ ...args, config: { location: 'IO91' } }, ctx)
  assert.equal((typed as { title?: string }).title, 'KI2D’s Weather & Solar · IO91')
  assert.equal((await panel.render(args, ctx) as { title?: string }).title, undefined)
})

test('local times come from the place, across a change of daylight time', () => {
  // New York on the night clocks go forward: 01:00 EST, then 03:00 EDT; the response's offset is EST.
  const reading = parseWeather({
    utc_offset_seconds: -18000, current: { temperature_2m: 2 },
    hourly: { time: ['2026-03-08T01:00', '2026-03-08T03:00', '2026-03-08T04:00'], temperature_2m: [1, 2, 3] },
    daily: { sunrise: ['2026-03-08T07:28'], sunset: ['2026-03-08T19:05'] },
  }, false)
  assert.deepEqual(reading.hours.map(h => h.label), ['01:00', '03:00', '04:00'])
  assert.equal(reading.sunset[0].label, '19:05')
  assert.ok(reading.hours[0].time < reading.hours[1].time)
  assert.deepEqual(stampOf(Date.UTC(2026, 0, 1, 12) / 1000, -18000), { time: Date.UTC(2026, 0, 1, 12) / 1000, label: '07:00' })
  assert.equal(stampOf('garbage', 0), null)
})
