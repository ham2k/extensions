// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// The panel's scene: a top row with the four solar indices on the left and the weather now on the
// right, the sections the placement shows below it, in its order and as far as they fit, and the
// sources along the bottom.
import type { PanelEnvironment, SceneBinding, SvgScene, SvgSceneLayer } from '@ham2k/extension-sdk'
import { themeColors, themeSurface } from '@ham2k/lib-panel-themes'
import { icons, weatherIcon } from './icons.ts'
import { panelOptions, words, type Options, type Section } from './options.ts'
import { solarPalette, tealPalette, solarFluxColor, solarAColor, solarKColor } from './palette.ts'
import { BUCKET, HOUR, windBuckets, type Conditions, type Feeds, type Ionosonde } from './solarData.ts'
import type { Reading, Stamp } from './weatherData.ts'

export type SceneData = {
  solar?: Conditions; solarFetched: number; solarFailed: boolean; feeds: Feeds; station: Ionosonde | null
  /** The last request for ionosonde readings failed, so a missing station says so rather than none near. */
  stationsFailed?: boolean
  /** The last request for the week of wind failed. */
  historyFailed?: boolean
  weather?: Reading; weatherFetched?: number; weatherFailed: boolean
  /** Why there is no weather to show: no location, a bad one, or no answer. */
  weatherNote?: string
  /** A place is known, so a missing MUF means no ionosonde rather than no location. */
  located: boolean
  /** The location typed in settings is not one; the weather note says so, and the MUF keeps quiet. */
  badLocation?: boolean
  /** The operating frequency, for the MUF and foF2 warnings. */
  mhz: number | null
}

// Roboto advance widths in ems, close enough to lay a run of differently weighted words end to end.
const EM: Record<string, number> = { ' ': .248, '.': .263, ',': .196, '·': .263, '-': .276, '—': .79, '°': .37, '%': .73, ':': .242, M: .874, W: .874, I: .272, f: .347, i: .243, j: .239, l: .243, t: .327, r: .338, m: .876, w: .755 }
export const textWidth = (s: string, size: number, weight = 400) =>
  [...s].reduce((sum, ch) => sum + (EM[ch] ?? (/\d/.test(ch) ? .562 : /[A-Z]/.test(ch) ? .64 : /[a-z]/.test(ch) ? .53 : .6)), 0) * size * (weight >= 600 ? 1.04 : 1)

// Bright, but dark enough to read on each surface: about 4:1 on light, 3.5:1 on teal, 5:1 on dark.
const WARNING = { light: '#f80000', teal: '#c00000', dark: '#ff2d2d' }
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
const skyIndex = (code: number | null) => code === null ? 8 : code === 0 ? 0 : code <= 2 ? 1 : code === 3 ? 2 : code <= 48 ? 3 : code <= 57 ? 4 : code <= 67 || code === 80 || code === 81 || code === 82 ? 5 : code < 95 ? 6 : 7
const HISTORY: Section[] = ['sfi', 'kp', 'wind']
const FEED = { sfi: 'flux', kp: 'kp', wind: 'wind' } as const

/** Clamped Catmull–Rom: control points cannot overshoot a segment's readings. */
export function curvePath(points: { x: number; y: number }[], width: number): string {
  if (!points.length) return ''
  let path = `M0 ${points[0].y} L${points[0].x} ${points[0].y}`
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[Math.max(0, i - 1)], b = points[i], c = points[i + 1], d = points[Math.min(points.length - 1, i + 2)]
    const clamp = (v: number) => Math.max(Math.min(b.y, c.y), Math.min(Math.max(b.y, c.y), v))
    path += ` C${b.x + (c.x - a.x) / 6} ${clamp(b.y + (c.y - a.y) / 6)} ${c.x - (d.x - b.x) / 6} ${clamp(c.y - (d.y - b.y) / 6)} ${c.x} ${c.y}`
  }
  return `${path} L${width} ${points[points.length - 1].y}`
}

/** A section that fits: its height can grow from `min` to `max`, and `draw` lays it out at `y`. */
type Block = { min: number; max: number; draw: (y: number, height: number) => void }
/** What the render learns from the layout: whether the solar wind chart has room to be drawn. */
export type Layout = { windRoom: boolean }

export function conditionsDocument(e: PanelEnvironment, d: SceneData, now: number, options: Options = panelOptions({}), layout?: Layout): SvgScene {
  const t = words(e.locale), c = themeColors(options.theme, e.colors), status = options.theme === 'teal' ? tealPalette : solarPalette
  const width = Math.max(1, Math.min(8192, e.width)), height = Math.max(1, Math.min(8192, e.height))
  const left = e.safeInsets.left, top = e.safeInsets.top, w = width - left - e.safeInsets.right, h = height - top - e.safeInsets.bottom
  const layers: SvgSceneLayer[] = []
  const scene: SvgScene = { version: 1, width, height, values: { time: 56, hour: 0 }, layers, controls: [] }
  if (w < 40 || h < 30) return scene
  const style = e.typography.label, line = style.scaledFontSize * style.lineHeight + 4, end = top + h - line - 6
  type Role = 'label' | 'title' | 'display'
  function text(id: string, value: string | string[], x: number, y: number, tw: number, role: Role = 'label', color = c.onSurface, scale = 1, binding = 'time'): SvgSceneLayer | undefined {
    const s = e.typography[role], th = s.scaledFontSize * scale * s.lineHeight + 4
    if (tw < 1 || y + th > top + h) return undefined
    const layer: SvgSceneLayer = { id, x, y, width: tw, height: th, text: { ...(typeof value === 'string' ? { literal: value } : { value: binding, samples: value }), size: s.fontSize * scale, fontFamily: s.fontFamily ?? undefined, fontWeight: s.fontWeight, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, color } }
    layers.push(layer)
    return layer
  }
  function svg(id: string, x: number, y: number, sw: number, sh: number, body: string): SvgSceneLayer {
    return { id, x, y, width: Math.max(1, sw), height: Math.max(1, sh), svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.max(1, sw)} ${Math.max(1, sh)}">${body}</svg>` }
  }
  function icon(id: string, name: keyof typeof icons, x: number, y: number, size: number, color = c.onSurfaceVariant) {
    if (size < 1 || y + size > top + h) return
    layers.push({ id, x, y, width: size, height: size, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${color}" d="${icons[name]}"/></svg>` })
  }
  const fmt = (v: number | null | undefined) => v === null || v === undefined ? '—' : String(Math.round(v * 10) / 10)
  const n = (v: number | null) => v === null ? '—' : String(Math.round(v))
  layers.push(svg('surface', 0, 0, width, height, `<rect width="${width}" height="${height}" fill="${c.surface}"/>`))

  // The top row: the four indices from the left, the weather now from the right, and between them
  // a gap at least as wide as the widest index. Everything scales together to keep that, from the
  // display size down to the title size; narrower still, the weather goes to a row of its own.
  const r = d.solar, now_ = d.weather
  const metrics = [
    { id: 'sfi', label: `SFI ${fmt(r?.flux)}`, color: c.onSurface },
    { id: 'sn', label: `SN ${fmt(r?.spots)}`, color: c.onSurfaceVariant },
    { id: 'a', label: `A ${fmt(r?.a)}`, color: r?.a === null || r?.a === undefined ? c.onSurfaceVariant : solarAColor(r.a, status) },
    { id: 'kp', label: `Kp ${fmt(r?.k)}`, color: r?.k === null || r?.k === undefined ? c.onSurfaceVariant : solarKColor(r.k, status) },
  ]
  const temperature = now_ ? `${Math.round(now_.temperature)}${now_.unit}` : null
  function rowFor(role: Role) {
    const s = e.typography[role], size = s.scaledFontSize, weight = s.fontWeight
    const widths = metrics.map(m => textWidth(m.label, size, weight) + 4), icon = Math.min(32, size), gap = 8
    const indices = icon + gap + widths.reduce((a, b) => a + b, 0) + gap * 3
    const current = temperature ? icon + 6 + textWidth(temperature, size, weight) + 4 : 0
    const between = Math.max(...widths)
    return { role, s, widths, icon, gap, indices, current, between, scale: Math.min(1, (w - 16) / (indices + (current ? between + current : 0))) }
  }
  const display = rowFor('display'), title = rowFor('title')
  // Display size where it fits at no less than .6, title size at no less than .75, else stacked.
  const single = h >= 160 && display.scale >= .6 ? display : title.scale >= .75 ? title : null
  const row = single ?? title, stacked = !single && !!temperature
  const scale = stacked ? Math.min(1, (w - 16) / row.indices) : row.scale
  const rowHeight = row.s.scaledFontSize * scale * row.s.lineHeight + 4
  let y = top + 6
  const iconSize = row.icon * scale, sunColor = r ? solarFluxColor(r.flux, status) : c.outline
  layers.push({ id: 'sun', x: left + 8, y: y + (rowHeight - iconSize) / 2, width: iconSize, height: iconSize, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" fill="${sunColor}"/><path d="M12 1V5 M12 19V23 M1 12H5 M19 12H23 M4 4L7 7 M17 17L20 20 M4 20L7 17 M17 7L20 4" stroke="${sunColor}" stroke-width="2"/></svg>` })
  let x = left + 8 + iconSize + row.gap * scale
  for (const [i, metric] of metrics.entries()) {
    text(metric.id, metric.label, x, y, row.widths[i] * scale, row.role, metric.color, scale)
    x += (row.widths[i] + row.gap) * scale
  }
  if (now_ && temperature) {
    // Stacked, the weather keeps the size the indices would have had beside it, on its own line.
    const weatherScale = stacked ? Math.min(1, (w - 16) / row.current) : scale
    if (stacked) y += rowHeight
    const size = row.icon * weatherScale, tw = (row.current - row.icon - 6) * weatherScale
    const tx = left + w - 8 - tw
    const height_ = row.s.scaledFontSize * weatherScale * row.s.lineHeight + 4
    // Its icon only beside a temperature that fitted, so a short pane never shows one alone.
    const layer = text('temperature', temperature, tx, y, tw, row.role, c.onSurface, weatherScale)
    if (layer?.text) layer.text.align = 'end'
    if (layer) icon('condition-icon', weatherIcon(now_.code, now_.isDay), tx - 6 * weatherScale - size, y + (height_ - size) / 2, size, c.accent)
    if (stacked) y += height_ - rowHeight
  }
  // The bottom line only below the top row: in a pane shorter than both, the top row wins.
  const footer = y + rowHeight <= end, rowBottom = y + rowHeight
  y += rowHeight + 6

  // What is missing, said once under the top row rather than in each section it empties.
  for (const [id, note] of [['solar-note', r ? null : t.solarUnavailable], ['weather-note', now_ ? null : d.weatherNote]] as const) {
    if (!note || y + line >= end) continue
    const layer = text(id, note, left + 10, y, w - 20, 'label', c.outline)
    if (layer?.text) layer.text.align = 'center'
    y += line
  }

  // The sections, in the placement's order, as many as fit at their smallest; the charts among them
  // then share what room is left, each up to its largest.
  const shownHistory = options.sections.filter(s => HISTORY.includes(s))
  const historyBlocks = new Map(shownHistory.map(s => [s, historyBlock(s)]))
  // Said only once a feed has failed: a history still on its way, as the week of wind is for a
  // while after the panel starts, leaves its place empty rather than reporting it gone.
  const noHistory = shownHistory.length > 0 && [...historyBlocks.values()].every(b => !b) && shownHistory.some(s => d.feeds[FEED[s as keyof typeof FEED]].failed || (s === 'wind' && d.historyFailed))
  const candidates = options.sections.map(section => ({ section, block: section === 'muf' ? mufBlock() : section === 'details' ? detailsBlock() : section === 'forecast' ? forecastBlock() : section === 'bands' ? bandsBlock()
    : noHistory ? (section === shownHistory[0] ? noteBlock('history-unavailable', t.history) : null) : historyBlocks.get(section) ?? null }))
  // A gap between each section and the next, so they read apart; it counts toward the fit.
  const room = end - 4 - y, gap = Math.round(line * .6)
  function fit<T extends { block: Block | null }>(list: T[]): (T & { block: Block })[] {
    let used = 0
    return list.filter((c): c is T & { block: Block } => {
      if (!c.block) return false
      const cost = c.block.min + (used > 0 ? gap : 0)
      if (used + cost > room) return false
      used += cost
      return true
    })
  }
  const chosen = fit(candidates), fitted = chosen.map(c => ({ ...c.block, section: c.section }))
  // Whether the wind chart, were its week of readings here, would take a place: what decides if
  // that megabyte is worth fetching for this placement.
  if (layout) {
    const pending: Block = { min: line + 34, max: line + 34, draw: () => {} }
    layout.windRoom = fit(candidates.map(c => c.section === 'wind' && !c.block ? { ...c, block: pending } : c)).some(c => c.section === 'wind')
  }
  let used = fitted.reduce((sum, b, i) => sum + b.min + (i ? gap : 0), 0)
  const heights = fitted.map(b => b.min)
  let spare = room - used
  for (let open = fitted.filter(b => b.max > b.min).length; spare > 1 && open > 0;) {
    const share = spare / open
    open = 0
    for (const [i, block] of fitted.entries()) {
      const grow = Math.min(share, block.max - heights[i])
      if (grow <= 0) continue
      heights[i] += grow; spare -= grow
      if (heights[i] < block.max) open++
    }
  }
  for (const [i, block] of fitted.entries()) {
    block.draw(y, heights[i])
    y += heights[i] + gap
  }

  function noteBlock(id: string, note: string): Block {
    return { min: line, max: line, draw: y => {
      const layer = text(id, note, left + 10, y, w - 20, 'label', c.outline)
      if (layer?.text) layer.text.align = 'center'
    } }
  }

  // Bold numbers beside regular units need a layer per weight. A MUF under the operating frequency
  // shows in red. A foF2 over it shows in green: the band reflects straight up, with no skip zone.
  type Piece = { text: string; weight: number; color: string }
  // Declarations, not constants: the sections above draw before this point is reached.
  function runWidth(pieces: Piece[]) { return pieces.reduce((sum, p) => sum + textWidth(p.text, style.scaledFontSize, p.weight), 0) }
  /** The MUF line from longest to shortest: the station named, then its state and country, then without units, then alone. */
  function mufRuns(station: Ionosonde): Piece[][] {
    const red = WARNING[themeSurface(options.theme, e.brightness)]
    const base = style.fontWeight, mhz = (v: number | null) => v === null ? '—' : v.toFixed(0)
    // Above 6 m the F2 layer is never the path, so a low MUF there says nothing worth a warning.
    const warnMuf = d.mhz !== null && d.mhz <= 54 && station.muf !== null && station.muf < d.mhz
    const nvis = d.mhz !== null && station.fof2 !== null && station.fof2 > d.mhz
    const plain = (text: string): Piece => ({ text, weight: base, color: c.onSurfaceVariant })
    const reading = (label: string, v: number | null, mark: string | null, units: boolean): Piece[] => [
      { ...plain(`${label} `), ...(mark ? { color: mark, weight: 700 } : {}) },
      { text: mhz(v), weight: 700, color: mark ?? c.onSurface },
      ...(units ? [{ text: ' MHz', weight: 400, color: mark ?? c.onSurfaceVariant }] : []),
    ]
    const comma = station.name.indexOf(','), region = comma < 0 ? station.name : station.name.slice(comma + 1).trim()
    const run = (units: boolean, place: string | null): Piece[] => [...reading('MUF', station.muf, warnMuf ? red : null, units), plain(' · '), ...reading('foF2', station.fof2, nvis ? status.good : null, units), ...(place ? [plain(` · ${place}`)] : [])]
    return [run(true, station.name), run(true, region), run(false, region), run(false, null)]
  }
  /** Lays a run out from `x`, clipping its last piece at `limit`, the pane's right margin unless given. */
  function drawRun(id: string, pieces: Piece[], x: number, y: number, limit = left + w - 10) {
    const size = style.scaledFontSize
    for (const [i, piece] of pieces.entries()) {
      // Spaces at a layer's edges are not reliably drawn, so they become offsets instead.
      const body = piece.text.trim(), lead = piece.text.length - piece.text.trimStart().length
      x += textWidth(' '.repeat(lead), size, piece.weight)
      const pw = textWidth(body, size, piece.weight), room = limit - x
      if (room < 4) break
      const layer = text(`${id}-${i}`, body, x, y, i === pieces.length - 1 ? room : Math.min(room, pw + 6), 'label', piece.color)
      if (layer?.text) layer.text.fontWeight = piece.weight
      x += textWidth(piece.text.trimStart(), size, piece.weight)
    }
  }

  function mufBlock(): Block | null {
    const station = d.station
    if (!station) return d.badLocation ? null : noteBlock('muf-hint', !d.located ? t.mufNoLocation : d.stationsFailed ? t.mufUnavailable : t.mufNoStation)
    return { min: line, max: line, draw: y => {
      // Shorten the station, then drop the units and the station, before letting the line clip.
      const choices = mufRuns(station)
      const pieces = choices.find(p => runWidth(p) <= w - 20) ?? choices[choices.length - 1]
      drawRun('muf', pieces, left + Math.max(10, (w - runWidth(pieces)) / 2), y)
    } }
  }

  /** The next sunrise or sunset at the place, whichever comes first. */
  function nextSunOf(reading: Reading): (Stamp & { rise: boolean }) | undefined {
    return [...reading.sunrise.map(s => ({ ...s, rise: true })), ...reading.sunset.map(s => ({ ...s, rise: false }))].filter(s => s.time > now / 1000).sort((a, b) => a.time - b.time)[0]
  }

  function detailsBlock(): Block | null {
    const reading = now_
    if (!reading || w < 200) return null
    return { min: line * 2 + 4, max: line * 2 + 4, draw: y => {
      // Two lines of two: the sky and the humidity, then the wind and the next sunrise or sunset.
      const size = style.scaledFontSize, weight = style.fontWeight, iconSize = 16, pad = (line - iconSize) / 2
      const compass = reading.direction === null ? '' : ` ${COMPASS[Math.round(((reading.direction % 360 + 360) % 360) / 22.5) % 16]}`
      const nextSun = nextSunOf(reading)
      const humidity = `${t.humidity} ${n(reading.humidity)}%`
      const sun = nextSun ? `${nextSun.rise ? t.sunrise : t.sunset} ${nextSun.label}` : ''
      const rightWidth = Math.max(textWidth(humidity, size, weight), textWidth(sun, size, weight)) + 6
      const rightX = left + w - 10 - rightWidth, leftWidth = rightX - iconSize - 8 - (left + 34)
      const wind = [`${t.wind} ${n(reading.wind)} ${reading.windUnit}${compass} · ${t.gusts} ${n(reading.gusts)}`, `${t.wind} ${n(reading.wind)} ${reading.windUnit}${compass}`]
        .find(s => textWidth(s, size, weight) <= leftWidth) ?? `${t.wind} ${n(reading.wind)}`
      icon('sky-icon', weatherIcon(reading.code, reading.isDay), left + 12, y + pad, iconSize)
      text('sky', t.sky[skyIndex(reading.code)], left + 34, y, leftWidth, 'label', c.onSurfaceVariant)
      icon('humidity-icon', 'water-percent', rightX - iconSize - 6, y + pad, iconSize)
      text('humidity', humidity, rightX, y, rightWidth, 'label', c.onSurfaceVariant)
      icon('wind-icon', 'weather-windy', left + 12, y + line + pad, iconSize)
      text('wind', wind, left + 34, y + line, leftWidth, 'label', c.onSurfaceVariant)
      if (nextSun) {
        icon('sun-time-icon', nextSun.rise ? 'weather-sunset-up' : 'weather-sunset-down', rightX - iconSize - 6, y + line + pad, iconSize)
        text('sun-time', sun, rightX, y + line, rightWidth, 'label', c.onSurfaceVariant)
      }
    } }
  }

  function bandsBlock(): Block | null {
    if (!r?.bands.length || w < 200) return null
    const bands = r.bands
    return { min: (bands.length + 1) * line + 6, max: (bands.length + 1) * line + 6, draw: y => {
      const col = (w - 20) / 3
      for (const [i, label] of [t.band, t.day, t.night].entries()) {
        const heading = text(`band-heading-${i}`, label, left + 10 + i * col, y, col, 'label', c.outline)
        if (i > 0 && heading?.text) heading.text.align = 'center'
      }
      y += line
      for (const [i, band] of bands.entries()) {
        text(`band-${i}`, band.name, left + 10, y, col, 'label', c.onSurfaceVariant)
        for (const [j, rating] of [band.day, band.night].entries()) {
          const color = rating === 'unknown' ? c.outline : status[rating]
          const x = left + 10 + (j + 1) * col
          layers.push(svg(`band-background-${i}-${j}`, x + 2, y + 1, col - 4, line - 2, `<rect width="${col - 4}" height="${line - 2}" rx="3" fill="${color}" fill-opacity=".16"/>`))
          const cell = text(`band-${i}-${j}`, t[rating], x + 8, y, col - 16, 'label', color)
          if (cell?.text) { cell.text.fontWeight = 600; cell.text.align = 'center' }
        }
        y += line
      }
    } }
  }

  function forecastBlock(): Block | null {
    const reading = now_
    const hours = reading?.hours.filter(hour => hour.time + 3600 > now / 1000).slice(0, 8) ?? []
    if (!reading || hours.length < 2 || !hours.some(hour => hour.temperature !== null)) return null
    // A caption reading out the hour under the cursor, as the histories have, the chart, and the
    // hours along the bottom.
    return { min: line * 2 + 34, max: 170, draw: (y0, height) => {
      const stackedIcons = height - line * 2 - 24 >= 52, iconBand = stackedIcons ? 20 : 0
      const chartTop = y0 + line + 4, chartHeight = height - line - 4 - iconBand - line - 4
      const x = (i: number) => (i + .5) * w / hours.length
      const known = hours.map(v => v.temperature).filter((v): v is number => v !== null)
      let lo = Math.min(...known), hi = Math.max(...known)
      if (hi - lo < 4) { const mid = (lo + hi) / 2; lo = mid - 2; hi = mid + 2 }
      const pointY = hours.map(hour => hour.temperature === null ? chartHeight / 2 : chartHeight - 6 - (hour.temperature - lo) / (hi - lo) * (chartHeight - 12))
      const path = curvePath(hours.flatMap((hour, i) => hour.temperature === null ? [] : [{ x: x(i), y: pointY[i] }]), w)
      let art = `<defs><linearGradient id="forecast-fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${c.accent}" stop-opacity=".22"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></linearGradient></defs>`
      for (const [i, hour] of hours.entries()) {
        const rain = Math.max(0, Math.min(100, hour.rain ?? 0)), rh = rain / 100 * chartHeight * .5, bw = Math.min(14, w / hours.length * .44)
        if (rh) art += `<rect x="${x(i) - bw / 2}" y="${chartHeight - rh}" width="${bw}" height="${rh}" rx="2" fill="${c.secondary}" fill-opacity=".3"/>`
        const hourColor = i === 0 ? c.accent : c.onSurfaceVariant
        const iconSize = Math.min(16, w / hours.length * .32), columnLeft = left + w * i / hours.length
        icon(`hour-icon-${i}`, weatherIcon(hour.code, hour.isDay), stackedIcons ? left + x(i) - iconSize / 2 : columnLeft + 2, chartTop + chartHeight + (stackedIcons ? 2 : (line - iconSize) / 2), iconSize, hourColor)
        const hourX = stackedIcons ? left + x(i) - style.scaledFontSize * .6 : columnLeft + iconSize + 4
        text(`hour-${i}`, hour.label.slice(0, 2), hourX, chartTop + chartHeight + iconBand, columnLeft + w / hours.length - hourX, 'label', hourColor)
      }
      if (path) art += `<path d="${path} L${w} ${chartHeight} L0 ${chartHeight} Z" fill="url(#forecast-fill)"/><path d="${path}" fill="none" stroke="${c.accent}" stroke-width="2" stroke-linecap="round"/>`
      art += `<path d="M0 ${chartHeight - .5} H${w}" stroke="${c.outlineVariant}"/>`
      layers.push(svg('forecast-chart', left, chartTop, w, chartHeight, art))
      layers.push({ ...svg('forecast-cursor', left, chartTop, 1, chartHeight, `<path d="M.5 0 V${chartHeight}" stroke="${c.onSurface}" stroke-dasharray="3 3"/>`), translateX: { value: 'hour', input: [0, hours.length - 1], output: [x(0), x(hours.length - 1)] } })
      // Sampled transforms keep the point on the curve without extension calls on hover.
      const sample = (samples: number[]): SceneBinding => ({ value: 'hour', input: [0, hours.length - 1], output: [samples[0], samples[samples.length - 1]], samples })
      layers.push({ ...svg('forecast-point', left - 5, chartTop - 5, 10, 10, `<circle cx="5" cy="5" r="3.5" fill="${c.surface}" stroke="${c.accent}" stroke-width="2"/>`),
        translateX: sample(hours.map((_, i) => x(i))), translateY: sample(pointY), opacity: sample(hours.map(hour => hour.temperature === null ? 0 : 1)) })
      const captions = hours.map(hour => `${hour.label} · ${n(hour.temperature)}${reading.unit} · ${t.rain} ${n(hour.rain)}%`)
      text('forecast-caption', captions, left + 8, y0, w - 16, 'label', c.onSurface, 1, 'hour')
      const descriptions = hours.map(hour => `${hour.label} ${reading.zone} · ${n(hour.temperature)}${reading.unit} · ${t.rain} ${n(hour.rain)}%`)
      scene.controls!.push({ id: 'hour', label: t.forecastHour, kind: 'slider', x: left, y: y0, width: w, height, value: 'hour', min: 0, max: hours.length - 1, step: 1, discrete: true, hover: true, valueLabels: descriptions })
    } }
  }

  function historyBlock(section: Section): Block | null {
    const key = FEED[section as keyof typeof FEED], feed = d.feeds[key]
    const span = options.days * 24 * HOUR, start = now - span
    // About 56 wind means across any range, the Kp bars' own count over a week.
    const windBucket = options.days === 7 ? BUCKET : options.days === 3 ? HOUR : HOUR / 2, windSpan = options.days === 7 ? '3h' : options.days === 3 ? '1h' : '30 min'
    const inRange = feed.points.filter(p => p.time >= start - (key === 'wind' ? windBucket : 0) && p.time <= now)
    const points = key === 'wind' ? windBuckets(inRange, windBucket).filter(p => p.time >= start) : inRange
    if (points.length < 2) return null
    return { min: line + 34, max: 150, draw: (y0, chartHeight) => {
      const label = key === 'flux' ? 'SFI' : key === 'kp' ? 'Kp' : `${t.solarWind} (${t.mean(windSpan)})`, suffix = key === 'wind' ? ' km/s' : ''
      const date = (time: number) => `${new Date(time).toISOString().slice(5, 16).replace('T', ' ')}Z`
      const timeline = Array.from({ length: 57 }, (_, i) => start + i * span / 56)
      const nearest = timeline.map(time => points.reduce((a, b) => Math.abs(a.time - time) <= Math.abs(b.time - time) ? a : b))
      const captions = nearest.map(p => `${label} ${fmt(p.value)}${suffix} · ${date(p.time)}${feed.failed ? ` · ${t.stale}` : ''}`)
      text(`${key}-caption`, captions, left + 8, y0, w - 16)
      const plotTop = y0 + line, ph = chartHeight - line - 8
      const lo = key === 'kp' ? 0 : Math.min(...points.map(p => p.value)) - 2
      const hi = key === 'kp' ? 9 : Math.max(lo + 4, ...points.map(p => p.value)) + 2
      const px = (time: number) => Math.max(4, Math.min(w - 4, 4 + (time - start) / (now - start || 1) * (w - 8)))
      const py = (value: number) => ph - 3 - (value - lo) / (hi - lo) * (ph - 6)
      const lineColor = key === 'wind' ? c.onSurfaceVariant : key === 'kp' ? c.onSurface : c.accent
      let art = `<path d="M0 ${ph} H${w}" stroke="${c.outlineVariant}"/>`
      if (key === 'kp') {
        for (const p of points) art += `<rect x="${px(p.time)}" y="${py(p.value)}" width="${Math.max(1, Math.min(w - px(p.time), (w - 8) * BUCKET / span - 1))}" height="${Math.max(.5, ph - py(p.value))}" fill="${solarKColor(p.value, status)}"/>`
      } else {
        let path = points.map((p, i) => `${i === 0 || p.time - points[i - 1].time > (key === 'wind' ? windBucket * 2 : 30 * HOUR) ? 'M' : 'L'}${px(p.time)} ${py(p.value)}`).join(' ')
        // Carry the endpoint readings to the pane edges, as the native chart does.
        if (key === 'flux') path = `M0 ${py(points[0].value)} L${path.slice(1)} L${w} ${py(points[points.length - 1].value)}`
        art += `<defs><linearGradient id="${key}-fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${lineColor}" stop-opacity="${key === 'wind' ? .16 : .20}"/><stop offset="1" stop-color="${lineColor}" stop-opacity="0"/></linearGradient></defs>`
        // Close each continuous segment separately so gaps remain unfilled.
        for (const segment of path.split('M').filter(Boolean)) {
          const coords = segment.trim().split(/\s*L/), firstX = coords[0].split(' ')[0], lastX = coords[coords.length - 1].split(' ')[0]
          art += `<path d="M${segment} L${lastX} ${ph} L${firstX} ${ph} Z" fill="url(#${key}-fill)"/>`
        }
        art += `<path d="${path}" stroke="${lineColor}" stroke-width="2" fill="none"/>`
      }
      const sample = (samples: number[]): SceneBinding => ({ value: 'time', input: [0, 56], output: [samples[0], samples[56]], samples })
      layers.push(svg(`${key}-chart`, left, plotTop, w, ph + 1, art))
      layers.push({ ...svg(`${key}-cursor`, left, plotTop, 1, ph, `<path d="M.5 0V${ph}" stroke="${c.onSurfaceVariant}" stroke-dasharray="3 3"/>`), translateX: sample(nearest.map(p => px(p.time))) })
      layers.push({ ...svg(`${key}-point`, left - 4, plotTop - 4, 8, 8, `<circle cx="4" cy="4" r="3" fill="${c.surface}" stroke="${lineColor}" stroke-width="2"/>`), translateX: sample(nearest.map(p => px(p.time))), translateY: sample(nearest.map(p => py(p.value))) })
      // Every history shares the one moment: sliding across any of them moves them all.
      scene.controls!.push({ id: `${key}-history`, label: t.inspect, kind: 'slider', x: left, y: y0, width: w, height: chartHeight, value: 'time', min: 0, max: 56, step: 1, hover: true, valueLabels: captions })
    } }
  }

  // The age of the oldest reading shown on the left; a Sources link on the right, in the accent color, that
  // opens the sheet crediting them. With nothing below the top row the line has no link: the MUF and
  // foF2 at their shortest, or the age, on the left, the next sunrise or sunset on the right, and the
  // whole line opens the sheet.
  const weatherShown = !!now_ && fitted.some(b => b.section === 'details' || b.section === 'forecast')
  // The NOAA histories drawn count with the indices and the weather: their age, and their failure;
  // so does a failed request for ionosonde readings while a MUF from the last ones is on show.
  const charts = fitted.flatMap(b => b.section in FEED && historyBlocks.get(b.section) ? [d.feeds[FEED[b.section as keyof typeof FEED]]] : [])
  const mufShown = !!d.station && (fitted.length ? fitted.some(b => b.section === 'muf') : options.sections.includes('muf'))
  const ages = [r ? d.solarFetched : null, now_ ? d.weatherFetched ?? null : null, ...charts.map(feed => feed.fetched ?? null)].filter((v): v is number => v !== null)
  const stale = (!!r && d.solarFailed) || (!!now_ && d.weatherFailed) || charts.some(feed => feed.failed) || (mufShown && !!d.stationsFailed)
  const chars = (s: string) => textWidth(s, style.scaledFontSize, style.fontWeight)
  const creditsWidth = Math.min(w - 20, chars(t.sourcesLink) + 6)
  // A narrow line leaves out the time zone first, then says a failure at its shortest. A failure
  // has the whole line to say it in; otherwise the age leaves the Sources link its room.
  const minutes = Math.max(0, Math.floor((now - Math.min(...ages, now)) / 60000))
  const long = `${stale ? `${t.stale} · ` : ''}${minutes} ${t.age}`
  const zone = weatherShown && now_?.zone ? ` · ${now_.zone}` : ''
  const forms = [...(zone ? [long + zone] : []), long, ...(stale ? [t.staleShort(minutes)] : [])]
  const ageRoom = stale || !fitted.length ? w - 20 : w - 20 - creditsWidth - 8
  const age = forms.find(s => chars(s) + 4 <= ageRoom) ?? forms[forms.length - 1]
  if (!footer) {
    // No line to say a refresh failed: the readings it left behind are dimmed instead, and the top
    // row opens the sources sheet, which says which source failed.
    const dim = (ids: string[], iconId: string, iconColor: string) => {
      for (const l of layers) {
        if (ids.includes(l.id) && l.text) l.text.color = c.outline
        if (l.id === iconId && l.svg) l.svg = l.svg.split(iconColor).join(c.outline)
      }
    }
    if (r && d.solarFailed) dim(metrics.map(m => m.id), 'sun', sunColor)
    if (now_ && d.weatherFailed) dim(['temperature'], 'condition-icon', c.accent)
    scene.controls!.push({ id: 'sources', label: t.sources, kind: 'button', event: 'sources', x: left, y: top, width: w, height: Math.max(1, Math.min(rowBottom, top + h) - top) })
    return scene
  }
  if (!fitted.length) {
    // The MUF and foF2 at their shortest on the left, where the placement shows them, else the age,
    // and the age in its place whenever a refresh failed, so stale indices never pass for fresh;
    // the next sunrise or sunset on the right, while the MUF or the failed refresh leaves it room.
    const muf = !stale && d.station && options.sections.includes('muf') ? mufRuns(d.station)[3] : null
    const iconSize = 16, next = now_ ? nextSunOf(now_) : undefined
    const sunText = next ? `${next.rise ? t.sunrise : t.sunset} ${next.label}` : ''
    const sunWidth = Math.min(w - 20, chars(sunText) + 2), sunRoom = sunWidth + iconSize + 14
    const sun = next && (muf ? runWidth(muf) + sunRoom <= w - 20 : !stale || chars(age) + 4 + sunRoom <= w - 20) ? next : undefined
    const leftWidth = Math.max(0, w - 20 - (sun ? sunRoom : 0)), sunX = left + w - 10 - sunWidth
    if (muf) drawRun('footer-muf', muf, left + 10, end, left + 10 + leftWidth)
    else text('source', age, left + 10, end, leftWidth, 'label', stale ? c.error : c.onSurfaceVariant)
    if (sun) {
      icon('footer-sun-icon', sun.rise ? 'weather-sunset-up' : 'weather-sunset-down', sunX - iconSize - 6, end + (line - iconSize) / 2, iconSize)
      // Left-aligned against its icon: a width misjudged shows in the margin, not between the two.
      text('footer-sun', sunText, sunX, end, sunWidth, 'label', c.onSurfaceVariant)
    }
    // No room to name the sources here, so the whole line opens the sheet that does.
    scene.controls!.push({ id: 'sources', label: t.sources, kind: 'button', event: 'sources', x: left, y: end, width: w, height: line })
    return scene
  }
  // "Sources" on the right opens the sheet that credits them. A failed refresh is said first: the
  // link gives way to it, and the whole line opens the sheet instead.
  const credits = !stale || chars(age) + 4 + 8 + creditsWidth <= w - 20
  text('source', age, left + 10, end, credits ? Math.max(0, w - 20 - creditsWidth - 8) : w - 20, 'label', stale ? c.error : c.onSurfaceVariant)
  const creditsLayer = credits ? text('credits', t.sourcesLink, left + w - 10 - creditsWidth, end, creditsWidth, 'label', c.accent) : undefined
  if (creditsLayer?.text) {
    creditsLayer.text.align = 'end'
    scene.controls!.push({ id: 'sources', label: t.sources, kind: 'button', event: 'sources', x: creditsLayer.x - 4, y: creditsLayer.y, width: creditsLayer.width + 8, height: creditsLayer.height })
  } else scene.controls!.push({ id: 'sources', label: t.sources, kind: 'button', event: 'sources', x: left, y: end, width: w, height: line })
  if (!scene.controls!.length) delete scene.controls
  return scene
}
