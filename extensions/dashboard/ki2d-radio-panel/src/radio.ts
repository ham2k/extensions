// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
import type { JSONValue, PanelHook, PanelRadioState, PanelRadioSet, PanelRadioResult, PanelRadioSpectrumSet, PanelEnvironment, PanelSceneSpectrumLayer, SvgScene, SvgSceneLayer } from '@ham2k/extension-sdk'
import { entityForCall, regionAndCountryForDxccCode } from '@ham2k/extension-sdk'
import { bandForFrequency, superModeForMode } from '@ham2k/lib-operation-data'
import { bandEdges, bandPlan, planLayers, type PlanInk, type Where } from './band-plan.ts'
type RadioHost = {
  setRadioConnection?(args: { id: string; selection?: string; connected: boolean }): Promise<PanelRadioResult>; listRadios?(): Promise<PanelRadioState[]>
  readRadio(id?: string): Promise<PanelRadioState | null>; setRadio(args: PanelRadioSet): Promise<PanelRadioResult>; setRadioSpectrum?(args: PanelRadioSpectrumSet): Promise<PanelRadioResult>
  kvGet?(key: string): Promise<JSONValue | null>; kvSet?(key: string, value: JSONValue): Promise<void>
  /** The logging radio's settings dialog (extension API 36). */
  showRadioSettings?(args: { id: string; selection?: string }): Promise<PanelRadioResult>
}
type RitXit = NonNullable<PanelRadioState['ritXit']>
type RitXitSet = NonNullable<PanelRadioSet['ritXit']>
const en = {
  connect: 'Connect', disconnect: 'Disconnect', radioSettings: 'Settings for', mode: 'Mode', radio: 'Radio', automatic: 'Automatic (logging radio)', meterScale: 'Switch signal scale between dBm and S-units', powerAdjust: 'Adjust power', antenna: 'Antenna', rxAntenna: 'Receive antenna', txAntenna: 'Transmit antenna', filter: 'Receive filter: shift and width', filterLow: 'Receive filter low edge', filterHigh: 'Receive filter high edge', filterPreset: 'Receive filter width', compression: 'COMP', alc: 'ALC',
  rit: 'RIT', xit: 'XIT', ritToggle: 'RIT on or off', xitToggle: 'XIT on or off', clarifierOffset: 'Clarifier offset', clarifierDown: 'Clarifier down', clarifierUp: 'Clarifier up', clarifierClear: 'Clear the clarifier',
  display: 'Display', both: 'Panadapter and waterfall', panOnly: 'Panadapter only', waterfallOnly: 'Waterfall only', off: 'Off',
  background: 'Background', normal: 'Normal', muted: 'Muted', traceColors: 'Spectrum colors', primary: 'Primary', secondary: 'Secondary', tertiary: 'Tertiary', colors: 'Waterfall colors', theme: 'Theme', classic: 'Classic', gray: 'Gray', heat: 'Heat', tune: 'Tune frequency', panadapter: 'Panadapter', tuner: 'Antenna tuner', atu: 'ATU', bypass: 'BYPASS', bypassShort: 'BYP', tuning: 'TUNING', tuneFailed: 'ATU FAIL', tuneFailedShort: 'FAIL', startTune: 'Start a tune', tuneButton: 'TUNE', tuneShort: 'T',
  title: 'KI2D’s Radio Panel', description: 'Live CAT readout, meters and panadapter',
  none: 'Select a local radio in Station Configuration', disconnected: 'Disconnected', connecting: 'Connecting',
  connected: 'Connected', stale: 'No current radio data', error: 'Radio error', disconnecting: 'Disconnecting',
  unavailable: 'Radio API unavailable', changed: 'The selected radio changed. Try again.',
  transmitting: 'Tuning is unavailable while transmitting.', invalid: 'Unsupported radio command.', unsupported: 'This radio cannot do that.',
  noSettings: 'This radio’s settings cannot open here.', rejected: 'Radio is not connected or its readings are stale.', awaiting: 'Awaiting radio confirmation', unconfirmed: 'Radio has not confirmed the requested tune',
}
const es: typeof en = {
  connect: 'Conectar', disconnect: 'Desconectar', radioSettings: 'Ajustes de', mode: 'Modo', radio: 'Radio', automatic: 'Automática (radio del registro)', meterScale: 'Cambiar la escala de señal entre dBm y unidades S', powerAdjust: 'Ajustar potencia', antenna: 'Antena', rxAntenna: 'Antena de recepción', txAntenna: 'Antena de transmisión', filter: 'Filtro de recepción: desplazamiento y ancho', filterLow: 'Borde inferior del filtro', filterHigh: 'Borde superior del filtro', filterPreset: 'Ancho del filtro de recepción', compression: 'COMP', alc: 'ALC',
  rit: 'RIT', xit: 'XIT', ritToggle: 'Activar o desactivar RIT', xitToggle: 'Activar o desactivar XIT', clarifierOffset: 'Desplazamiento del clarificador', clarifierDown: 'Bajar el clarificador', clarifierUp: 'Subir el clarificador', clarifierClear: 'Poner el clarificador a cero',
  display: 'Pantalla', both: 'Panorámico y cascada', panOnly: 'Solo panorámico', waterfallOnly: 'Solo cascada', off: 'Apagada',
  background: 'Fondo', normal: 'Normal', muted: 'Atenuado', traceColors: 'Colores del espectro', primary: 'Primario', secondary: 'Secundario', tertiary: 'Terciario', colors: 'Colores de la cascada', theme: 'Tema', classic: 'Clásicos', gray: 'Grises', heat: 'Calor', tune: 'Sintonizar frecuencia', panadapter: 'Panorámico', tuner: 'Acoplador de antena', atu: 'ATU', bypass: 'BYPASS', bypassShort: 'BYP', tuning: 'AFINANDO', tuneFailed: 'ATU FALLO', tuneFailedShort: 'FALLO', startTune: 'Iniciar el afinado', tuneButton: 'AFINAR', tuneShort: 'T',
  title: 'Panel de radio de KI2D', description: 'Lecturas CAT, medidores y panorámico',
  none: 'Selecciona una radio local en Configuración de estación', disconnected: 'Desconectada', connecting: 'Conectando',
  connected: 'Conectada', stale: 'Sin datos actuales de la radio', error: 'Error de radio', disconnecting: 'Desconectando',
  unavailable: 'API de radio no disponible', changed: 'Cambió la radio seleccionada. Inténtalo de nuevo.',
  transmitting: 'No se puede sintonizar durante la transmisión.', invalid: 'Comando de radio no compatible.', unsupported: 'Esta radio no puede hacer eso.',
  noSettings: 'Los ajustes de esta radio no se pueden abrir aquí.', rejected: 'La radio está desconectada o sus datos no son actuales.', awaiting: 'Esperando confirmación de la radio', unconfirmed: 'La radio no confirmó la sintonía solicitada',
}
const words = (locale?: string) => locale?.startsWith('es') ? es : en
const modes = ['LSB', 'USB', 'CW', 'AM', 'FM'] as const
type MeterScale = 'dbm' | 's'
/** The panafall's settings, as the panel's form stores them. */
type Spectrum = { display: 'both' | 'pan' | 'waterfall' | 'off'; trace: 'primary' | 'secondary' | 'tertiary'; colors: 'theme' | 'classic' | 'gray' | 'heat' }
/** The waterfall's rows a second until the operator drags its level strip. */
const defaultWaterfallRows = 4
function spectrumConfig(config: Record<string, unknown>): Spectrum {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T) => allowed.includes(value as T) ? value as T : fallback
  return {
    display: pick(config.display, ['both', 'pan', 'waterfall', 'off'] as const, 'both'),
    trace: pick(config.trace, ['primary', 'secondary', 'tertiary'] as const, 'primary'),
    colors: pick(config.colors, ['theme', 'classic', 'gray', 'heat'] as const, 'theme'),
  }
}
/** Each kind of mode keeps its own panadapter width, zoomed to by dragging the scale. */
type PanCategory = 'cw' | 'phone' | 'digital'
const panCategory = (mode?: string | null): PanCategory =>
  mode === 'CW' || mode === 'CW-R' ? 'cw' : ['USB', 'LSB', 'AM', 'FM'].includes(mode ?? '') ? 'phone' : 'digital'
const defaultPanWidths: Record<PanCategory, number> = { cw: 50000, phone: 75000, digital: 30000 }
/** What the operator dragged on the panafall: the split between panadapter and waterfall, and the level strip's floor, range and rows a second. */
type ScopeView = { split?: number; floor?: number; range?: number; rows?: number }
/** How the operator has the face arranged, as opposed to what the radio reports. */
type View = ScopeView & { longSwrHold?: boolean; radio?: string; spectrum?: Spectrum; panWidthHz?: number; meterScale?: MeterScale; where?: Where; muted?: boolean
  /** The host opens the logging radio's settings dialog. */
  settings?: boolean }
/** Above this an SWR reads as a warning. */
const swrWarning = 1.8
const swrHoldMillis = 3000
/** The transmit meters stay up this long after the radio unkeys, so a short transmission can be read. */
const txLingerSeconds = 1
/** A bad match stays up longer, so it is not missed. */
const swrHighHoldMillis = 10000, swrHigh = 2.0

/**
 * Each mode's usual receive passband, in Hz from the tuned frequency — shown, dimmed, for a radio that
 * does not report its own filter.
 */
const passbands: Record<string, [number, number]> = {
  USB: [100, 2800], LSB: [-2800, -100], CW: [-250, 250], AM: [-3000, 3000], FM: [-5000, 5000],
  'DATA-USB': [0, 3000], 'DATA-LSB': [-3000, 0], RTTY: [-250, 250],
}

/** The common widths a click on the passband box offers, by mode. */
const filterWidths: Record<string, number[]> = {
  USB: [1800, 2100, 2400, 2700, 2900, 3300], LSB: [1800, 2100, 2400, 2700, 2900, 3300],
  CW: [50, 100, 250, 500, 1000], RTTY: [250, 500, 1000], AM: [5000, 6000, 8000, 10000], FM: [8000, 10000, 12000],
  'DATA-USB': [1500, 2400, 3000, 3600], 'DATA-LSB': [1500, 2400, 3000, 3600],
}

/** The four widths beside the passband box, by mode. */
const presetWidths: Record<string, number[]> = {
  USB: [1800, 2400, 2700, 3000], LSB: [1800, 2400, 2700, 3000], CW: [250, 400, 500, 600], 'CW-R': [250, 400, 500, 600],
  'DATA-USB': [500, 1500, 2400, 3000], 'DATA-LSB': [500, 1500, 2400, 3000], RTTY: [250, 500, 1000, 2400],
  AM: [4000, 6000, 8000, 10000], FM: [8000, 10000, 12000, 15000],
}

/**
 * [current] at [width]: sidebands keep the edge nearest the carrier, where the voice starts, as
 * SmartSDR's presets do; everything else keeps its centre.
 */
function widened([low, high]: [number, number], width: number): [number, number] {
  if (low >= 0) return [low, low + width]
  if (high <= 0) return [high - width, high]
  const centre = Math.round((low + high) / 2)
  return [centre - Math.round(width / 2), centre + Math.round(width / 2)]
}

/** One step of the clarifier's buttons and knob: CW and data by the ten, phone (or no mode) by the fifty, as the app's own Radio panel steps. */
const clarifierStep = (mode?: string | null) => mode != null && superModeForMode(mode) !== 'PHONE' ? 10 : 50
/** The offset the knob and the buttons move, and the one shown: XIT's while it alone is on, else RIT's, as in the app's own Radio panel. */
const movedOffset = (x: RitXit) => x.xit && !x.rit ? x.xitHz : x.ritHz
/** [x] moved by [delta] Hz: with both on and an offset each, both move together. */
function nudged(x: RitXit, delta: number): RitXitSet {
  const to = (hz: number) => Math.max(-9999, Math.min(9999, Math.round(hz + delta)))
  if (x.xit && !x.rit) return { xitHz: to(x.xitHz) }
  return x.rit && x.xit && !x.shared ? { ritHz: to(x.ritHz), xitHz: to(x.xitHz) } : { ritHz: to(x.ritHz) }
}

/** `2700` as `2.7K`, `250` as is — the preset menu's labels. */
const hz = (v: number) => v >= 1000 ? `${Number((v / 1000).toFixed(1))}K` : `${v}`

/**
 * The power menu's steps, by the radio's maximum: those listed for the first maximum at or above it,
 * ending at the radio's own — a 15 W radio gets the 20 W radio's steps under 15, then 15.
 */
const powerTiers: [number, number[]][] = [
  [5, [1, 2, 3, 4, 5]],
  [10, [1, 2, 5, 7, 8, 10]],
  [20, [1, 5, 10, 15, 18, 20]],
  [100, [1, 5, 20, 50, 80, 90, 100]],
  [200, [1, 5, 20, 75, 100, 150, 200]],
  [600, [1, 5, 20, 100, 200, 400, 600]],
  [1500, [1, 5, 50, 100, 400, 800, 1200, 1500]],
]
export function powerSteps(maxWatts: number) {
  const [, steps] = powerTiers.find(([most]) => most >= maxWatts) ?? powerTiers[powerTiers.length - 1]
  return [...steps.filter(watts => watts < maxWatts), maxWatts]
}

/** A port's name as it fits a pill beside `RX:`: `ANT1` as `A1`, `RX_A` as `RA`, `XVTA` as `XA`. */
const shortPort = (port: string | null) => !port ? '—' : port.replace(/^ANT(\d)$/, 'A$1').replace(/^RX_?([A-Z])$/, 'R$1').replace(/^XVT([A-Z])$/, 'X$1')

/** The scene values the passband box's labels and knobs are bound to. */
const passbandValues = ([low, high]: [number, number]) => ({ pbLow: low, pbHigh: high, pbCentre: Math.round((low + high) / 2), pbWidth: high - low })


/**
 * [a] and [b], `#rrggbb` or `#aarrggbb`, mixed [t] of the way to [b] — a translucent colour made
 * opaque over its background. Either's own alpha is left out.
 */
function mix(a: string, b: string, t: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(-6).slice(i * 2, i * 2 + 2), 16)
  return '#' + [0, 1, 2].map(i => Math.round(channel(a, i) * (1 - t) + channel(b, i) * t).toString(16).padStart(2, '0')).join('')
}
/** [color], `#rrggbb` or `#aarrggbb`, at [opacity] of its own alpha, as the scene's `#aarrggbb`. */
export function alpha(color: string, opacity: number) {
  const own = color.length === 9 ? parseInt(color.slice(1, 3), 16) / 255 : 1
  return '#' + Math.round(Math.min(1, Math.max(0, opacity * own)) * 255).toString(16).padStart(2, '0') + color.slice(-6)
}
/**
 * The waterfall in the theme: from the panafall's background through its primary colour, the loudest
 * toward its ink. The lowest two stay close to the background: the noise sits there, and a colour it
 * reached would speckle the whole picture.
 */
const themeWaterfall = (c: PanelEnvironment['colors']) => [c.surfaceContainer, mix(c.surfaceContainer, c.primary, .12), mix(c.surfaceContainer, c.primary, .4),
  mix(c.surfaceContainer, c.primary, .75), c.primary, mix(c.primary, c.onSurface, .5), c.onSurface]
export function createRadioPanel(host: RadioHost): PanelHook {
  const placements = new Map<string, {
    id: string | null; selection?: string; requested?: number; mode?: string; sent?: number
    /** The scope span last asked of the radio for the panadapter's width: asked once per change. */
    spanAsked?: number
    /**
     * A zoom ended, and the app fitted the scope to where it left the window, off the dial and for the
     * radio's other displays too: whatever span the new width calls for is taken as asked, not narrowed
     * back over the app's.
     */
    zoomed?: boolean
    panCategory?: PanCategory
    /** The filter the box's knobs move from: as last rendered, then as last asked for while scrolling. */
    passband?: [number, number]
    passbandSent?: number
    /** The clarifiers the knob moves from, as with the passband: as last rendered, then as last asked for while turning. */
    ritXit?: RitXit
    ritXitSent?: number
    /** The clarifier's step in the radio's mode as last rendered. */
    ritXitStep?: number
  }>()
  // Outside `placements`, which is reset whenever the radio changes: these are the operator's choices, not the radio's.
  const views = new Map<string, ScopeView & { meterScale?: MeterScale; panWidths?: Partial<Record<PanCategory, number>> }>()
  const view = (key: string) => views.get(key) ?? views.set(key, {}).get(key)!
  // The scale, the zoom and what was dragged on the panafall are kept per placement across restarts.
  // Read once, the first time a placement renders.
  const stored = (key: string) => `view:${key}`
  async function restore(key: string) {
    if (views.has(key)) return
    const saved = await host.kvGet?.(stored(key)).catch(() => null)
    const v = view(key)
    if (saved && typeof saved === 'object') {
      const { meterScale, panWidths, split, floor, range, rows } = saved as Record<string, unknown>
      if (meterScale === 'dbm' || meterScale === 's') v.meterScale = meterScale
      if (panWidths && typeof panWidths === 'object') {
        v.panWidths = Object.fromEntries(Object.entries(panWidths).filter(([category, hz]) => category in defaultPanWidths && typeof hz === 'number' && hz > 0))
      }
      const number = (n: unknown) => typeof n === 'number' && Number.isFinite(n) ? n : undefined
      Object.assign(v, JSON.parse(JSON.stringify({ split: number(split), floor: number(floor), range: number(range), rows: number(rows) })))
    }
  }
  function persist(key: string) {
    const { meterScale, panWidths, split, floor, range, rows } = view(key)
    host.kvSet?.(stored(key), JSON.parse(JSON.stringify({ meterScale, panWidths, split, floor, range, rows })) as JSONValue).catch(() => {})
  }
  return {
    async getPanels(_args, ctx) {
      const t = words(ctx.locale)
      const radios = await host.listRadios?.() ?? []
      return [{ key: 'front-face', title: t.title, description: t.description, icon: 'radio-handheld', multiple: true, on: ['tick:1', 'radio'], form: [
        { type: 'field', fieldType: 'select', key: 'radio', label: t.radio, value: 'auto', options: [
          { value: 'auto', label: t.automatic }, ...radios.filter(r => r.id).map(r => ({ value: r.id!, label: r.name ?? r.id! })),
        ] },
        { type: 'field', fieldType: 'select', key: 'background', label: t.background, value: 'normal', options: [
          { value: 'normal', label: t.normal }, { value: 'muted', label: t.muted },
        ] },
        { type: 'field', fieldType: 'select', key: 'display', label: t.display, value: 'both', options: [
          { value: 'both', label: t.both }, { value: 'pan', label: t.panOnly }, { value: 'waterfall', label: t.waterfallOnly }, { value: 'off', label: t.off },
        ] },
        { type: 'field', fieldType: 'select', key: 'trace', label: t.traceColors, value: 'primary', options: [
          { value: 'primary', label: t.primary }, { value: 'secondary', label: t.secondary }, { value: 'tertiary', label: t.tertiary },
        ] },
        { type: 'field', fieldType: 'select', key: 'colors', label: t.colors, value: 'theme', options: [
          { value: 'theme', label: t.theme }, { value: 'classic', label: t.classic }, { value: 'gray', label: t.gray }, { value: 'heat', label: t.heat },
        ] },
      ] } ]
    },
    async render(args, ctx) {
      const t = words(args.environment?.locale ?? ctx.locale)
      if (!args.environment || !args.clock) return { kind: 'markdown', content: t.unavailable }
      const selection = typeof args.config.radio === 'string' && args.config.radio !== 'auto' ? args.config.radio : undefined
      const r = await host.readRadio(selection)
      const key = args.instanceId ?? 'default'
      await restore(key)
      let p = placements.get(key)
      if (!p || p.id !== r?.id || p.selection !== selection) {
        p = { id: r?.id ?? null, selection }; placements.set(key, p)
        if (placements.size > 64) placements.delete(placements.keys().next().value!)
      }
      if (p.requested !== undefined && r?.frequencyHz === p.requested) delete p.requested
      // A dial's last step is not where the radio stays when Smart VFO Snap rounds it: once the dial
      // has been still a moment, the readout follows the radio again.
      if (p.requested !== undefined && args.clock.realNowMillis - (p.sent ?? 0) > 1500) delete p.requested
      if (p.mode !== undefined && r?.mode === p.mode) delete p.mode
      // Mid-scroll the radio's report lags what was asked: the knobs keep moving from the request.
      if (args.clock.realNowMillis - (p.passbandSent ?? 0) > 1500) p.passband = r?.passband ? [r.passband.lowHz, r.passband.highHz] : undefined
      const reportedRitXit = r?.ritXit ?? undefined
      if (args.clock.realNowMillis - (p.ritXitSent ?? 0) > 1500 || !reportedRitXit) p.ritXit = reportedRitXit
      p.ritXitStep = clarifierStep(r?.mode)
      // The panadapter's width: the scope set to the narrowest span covering it, the display cropped to it.
      // Where the app sizes the scope itself to every display's width (`autoSpan`, extension API 12),
      // the crop alone says it: asking too would fight the other displays.
      const category = panCategory(r?.mode), panWidthHz = view(key).panWidths?.[category] ?? defaultPanWidths[category]
      p.panCategory = category
      const spans = r?.spectrum?.spansHz ?? [], autoSpan = r?.spectrum?.autoSpan === true
      const span = spans.find(s => s * 2 >= panWidthHz) ?? spans[spans.length - 1]
      if (p.zoomed) { p.spanAsked = span; delete p.zoomed }
      if (span !== undefined && span !== p.spanAsked && !autoSpan && r?.id && r.spectrum && host.setRadioSpectrum) {
        const result = await host.setRadioSpectrum({ id: r.id, ...(selection ? { selection } : {}), spanHz: span })
        if (result.accepted) p.spanAsked = span
      }
      // A bad match's longer hold: the host times the SWR shown, but only here is it known to keep the dBm away.
      const last = r?.lastTransmission
      const longSwrHold = last?.swrAverage != null && last.swrAverage > swrHigh && args.clock.realNowMillis - last.endedAtMillis < txLingerSeconds * 1000 + swrHighHoldMillis
      const waiting = p.requested !== undefined || p.mode !== undefined
      const pending = waiting ? ((args.clock.realNowMillis - (p.sent ?? 0)) > 5000 ? t.unconfirmed : t.awaiting) : ''
      // The band plan where the operation's station is. With no station, or a call that names no country,
      // the library's plan mixes every region's, and an edge of one lands inside another's band: the
      // widest edges alone then.
      const station = typeof args.operation?.stationCall === 'string' ? args.operation.stationCall.trim().toUpperCase() : ''
      const found = station ? regionAndCountryForDxccCode(entityForCall(station).dxccCode) : {}
      const where = found.ituRegion != null || found.countryCode ? found : undefined
      const shown: PanelRadioState | null = r && p.ritXit ? { ...r, ritXit: p.ritXit } : r
      return { kind: 'svgScene', title: r?.name?.trim() || t.title, scene: radioDocument(args.environment, shown, p.requested, pending, {
        ...view(key), radio: selection, spectrum: spectrumConfig(args.config), panWidthHz, longSwrHold, where, muted: args.config.background === 'muted', settings: host.showRadioSettings !== undefined,
      }) }
    },
    async onEvent(args, ctx) {
      const t = words(args.environment?.locale ?? ctx.locale), key = args.instanceId ?? 'default', p = placements.get(key)
      const event = args.event
      // The app tunes, pans and zooms the panafall itself, and tells where a zoom, a split or a level
      // drag ended, to be kept. A pan is not: the radio will have moved by the time it is drawn again.
      // 0 is a double click, on the scale or the level strip: the default width, or levels, back.
      if (event.controlId === 'panadapter' && event.gesture) {
        const v = view(key), value = event.value
        if (typeof value !== 'number' || !Number.isFinite(value)) return { values: {} as Record<string, number> }
        const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
        if (event.gesture === 'zoom') {
          const widths = v.panWidths ??= {}, category = p?.panCategory ?? 'phone'
          if (value > 0) widths[category] = Math.round(value)
          else delete widths[category]
          if (p && event.phase === 'commit') p.zoomed = true
        } else if (event.gesture === 'split') v.split = clamp(value, .1, .9)
        else if (event.gesture === 'floor') { if (value !== 0) v.floor = clamp(value, -200, 200); else delete v.floor }
        else if (event.gesture === 'range') { if (value > 0) v.range = clamp(value, 1, 200); else delete v.range }
        else if (event.gesture === 'speed') { if (value > 0) v.rows = clamp(value, .1, 60); else delete v.rows }
        if (event.phase === 'commit') persist(key)
        return { values: {} as Record<string, number> }
      }
      if ((event.controlId === 'meter-scale' || event.controlId === 'meter-scale-axis') && event.phase === 'activate') {
        view(key).meterScale = view(key).meterScale === 's' ? 'dbm' : 's'
        persist(key)
        return { values: {} as Record<string, number> }
      }
      if (!p?.id) throw new Error(t.rejected)
      const selection = typeof args.config.radio === 'string' && args.config.radio !== 'auto' ? args.config.radio : undefined
      if (selection !== p.selection) throw new Error(t.changed)
      if (event.controlId === 'radio-name' && event.phase === 'activate' && event.action === 'settings') {
        if (!host.showRadioSettings) throw new Error(t.unavailable)
        const result = await host.showRadioSettings({ id: p.id, ...(selection ? { selection } : {}) })
        if (!result.accepted) throw new Error(result.reason === 'changed' ? t.changed : t.noSettings)
        return { values: {} as Record<string, number> }
      }
      if (event.controlId === 'connection' && event.phase === 'activate' && ['connect', 'disconnect'].includes(event.action)) {
        if (!host.setRadioConnection) throw new Error(t.unavailable)
        const result = await host.setRadioConnection({ id: p.id, ...(selection ? { selection } : {}), connected: event.action === 'connect' })
        if (!result.accepted) throw new Error(result.reason === 'changed' ? t.changed : t.rejected)
        delete p.requested; delete p.mode
        return { values: {} as Record<string, number> }
      }
      let command: PanelRadioSet
      const x = p.ritXit
      // A tap drawn before this radio's clarifiers were read, or after they went.
      if (!x && event.controlId.startsWith('rit-xit')) throw new Error(t.stale)
      // What a refusal puts back: the boxes show what was asked only while the radio may yet follow.
      const before = { ritXit: p.ritXit, ritXitSent: p.ritXitSent, passband: p.passband, passbandSent: p.passbandSent }
      if (x && event.controlId.startsWith('rit-xit') && (event.phase === 'activate' || (['change', 'commit'].includes(event.phase) && Number.isFinite(event.value)))) {
        const step = p.ritXitStep ?? 50
        const change: RitXitSet | null = event.action === 'rit-toggle' ? { rit: !x.rit }
          : event.action === 'xit-toggle' ? { xit: !x.xit }
          : event.action === 'down' ? nudged(x, -step)
          : event.action === 'up' ? nudged(x, step)
          : event.action === 'clear' ? (x.shared ? { ritHz: 0 } : { ritHz: 0, xitHz: 0 })
          : event.action === 'offset' && event.phase !== 'activate' ? nudged(x, Math.round(event.value!) - movedOffset(x))
          : null
        if (!change) throw new Error(t.invalid)
        // The radio's one offset, wherever the change names it.
        const offset = x.shared ? change.ritHz ?? change.xitHz : undefined
        p.ritXit = { ...x, ...change, ...(offset !== undefined ? { ritHz: offset, xitHz: offset } : {}) }
        p.ritXitSent = args.clock?.realNowMillis ?? 0
        command = { id: p.id, ritXit: change }
      } else if (event.controlId.startsWith('passband-') && event.phase === 'activate' && event.action.startsWith('width-') && p.passband) {
        const next = widened(p.passband, Number(event.action.slice(6)))
        p.passband = next
        p.passbandSent = args.clock?.realNowMillis ?? 0
        command = { id: p.id, passband: { lowHz: next[0], highHz: next[1] } }
      } else if (event.controlId.startsWith('passband-') && ['change', 'commit'].includes(event.phase) && Number.isFinite(event.value) && p.passband) {
        // Each knob moves one thing and keeps the rest: an edge, the centre (keeping the width), or
        // the width (keeping the centre).
        const [low, high] = p.passband, v = Math.round(event.value!), centre = (low + high) / 2, width = high - low
        const next: [number, number] = event.action === 'pb-low' ? [v, high]
          : event.action === 'pb-high' ? [low, v]
          : event.action === 'pb-shift' ? [Math.round(v - width / 2), Math.round(v + width / 2)]
          : [Math.round(centre - v / 2), Math.round(centre + v / 2)]
        if (next[1] - next[0] < 50) return { values: passbandValues(p.passband) }
        p.passband = next
        p.passbandSent = args.clock?.realNowMillis ?? 0
        command = { id: p.id, passband: { lowHz: next[0], highHz: next[1] } }
      } else if (event.controlId === 'panadapter' && event.phase === 'commit' && Number.isFinite(event.value)) {
        // A click the app could not tune itself, without the radio to command: asked of the host, whose refusal says why.
        command = { id: p.id, frequencyHz: Math.round(event.value!) }
      } else if (event.controlId === 'frequency-knob' && event.action === 'tune' && ['change', 'commit'].includes(event.phase) && Number.isFinite(event.value)) {
        command = { id: p.id, frequencyHz: Math.round(event.value! * 1000), dial: true }
      } else if (event.controlId.startsWith('antenna') && event.phase === 'activate' && /^ant-(rx|tx):/.test(event.action)) {
        const port = event.action.slice(7)
        command = { id: p.id, antenna: event.action.startsWith('ant-rx:') ? { rx: port } : { tx: port } }
      } else if (event.controlId === 'atu-pill' && event.phase === 'activate' && ['tuner-inline', 'tuner-bypass'].includes(event.action)) {
        command = { id: p.id, tunerInline: event.action === 'tuner-inline' }
      } else if (event.controlId === 'tune-pill' && event.phase === 'activate' && event.action === 'start-tune') {
        command = { id: p.id, startTune: true }
      } else if (event.controlId === 'power-pill' && event.phase === 'activate' && event.action.startsWith('watts-') && Number.isFinite(Number(event.action.slice(6)))) {
        command = { id: p.id, powerWatts: Number(event.action.slice(6)) }
      } else if (event.controlId === 'mode' && event.phase === 'activate' && event.action.startsWith('mode-') && modes.includes(event.action.slice(5) as typeof modes[number])) {
        command = { id: p.id, mode: event.action.slice(5) as typeof modes[number] }
      } else throw new Error(t.invalid)
      if (selection) command.selection = selection
      const result = await host.setRadio(command).catch(error => { Object.assign(p, before); throw error })
      if (!result.accepted) {
        Object.assign(p, before)
        const reason = result.reason
        throw new Error(reason === 'changed' ? t.changed : reason === 'transmitting' ? t.transmitting : reason === 'invalid' ? t.invalid : reason === 'unsupported' ? t.unsupported : t.rejected)
      }
      // The pill follows the radio's report, not the request; the box shows what was asked until the radio answers.
      if (command.tunerInline !== undefined || command.startTune || command.antenna || command.powerWatts !== undefined) return { values: {} as Record<string, number> }
      if (command.passband) return { values: passbandValues([command.passband.lowHz, command.passband.highHz]) }
      if (command.ritXit) return { values: { clarifierHz: movedOffset(p.ritXit!) } }
      p.requested = command.frequencyHz ?? p.requested
      p.mode = command.mode ?? p.mode
      p.sent = args.clock?.realNowMillis ?? 0
      // Reported readouts only change on radio telemetry, never on acceptance.
      return { values: { requested: (p.requested ?? result.state?.frequencyHz ?? 0) / 1000, pending: p.requested !== undefined ? 1 : 0 } }
    },
  }
}

export function radioDocument(e: PanelEnvironment, r: PanelRadioState | null, requestedHz?: number, pending = '', view: View = {}): SvgScene {
  // Muted: the theme's dialog header as the ground, its gray a step toward the primary hue, and the
  // boxes on it the same tint a step darker, in either mode, so they stand apart from it.
  const muted = e.colors['dialog.header'] ?? e.colors.surfaceContainer
  const t = words(e.locale), c = view.muted
    ? { ...e.colors, surface: muted, surfaceContainer: mix(muted, '#000000', e.brightness === 'dark' ? .45 : .12) }
    : e.colors
  const width = Math.max(1, Math.min(8192, e.width)), height = Math.max(1, Math.min(8192, e.height))
  const left = e.safeInsets.left, top = e.safeInsets.top, w = width - left - e.safeInsets.right, h = height - top - e.safeInsets.bottom
  const requested = (requestedHz ?? r?.frequencyHz ?? 0) / 1000
  const live = r?.status === 'connected' && !r.stale && !r.problem, canTune = live && r.canTune && r.transmitting !== true
  const maxWatts = r?.maxWatts ?? 100
  // Every lit button: a step lighter than the hue, its text two steps darker.
  const litFill = c.primaryLight ?? c.primary, litInk = c.primaryDarker ?? c.onPrimary
  const layers: SvgSceneLayer[] = [], scene: SvgScene = { version: 1, width, height, values: { reported: (r?.frequencyHz ?? 0) / 1000, requested, pending: requestedHz !== undefined ? 1 : 0, rf: r?.meters.powerOut ?? 0 }, layers, controls: [] }
  if (w < 70 || h < 50) return scene
  // The radio's live values (`scene.radio`), which the host updates as the radio reports them, with
  // no render between: the frequency, the mode, and the meters below.
  scene.radio = view.radio ? { node: view.radio } : {}
  const label = e.typography.label, line = label.scaledFontSize * label.lineHeight + 4
  function svg(id: string, x: number, y: number, sw: number, sh: number, art: string): SvgSceneLayer {
    return { id, x, y, width: sw, height: sh, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sw} ${sh}">${art}</svg>` }
  }
  /** [value] is the text itself, or the scene value it is bound to. */
  function text(id: string, value: string | { value: string }, x: number, y: number, tw: number, role: 'label' | 'display' | 'mono' = 'label', color = c.onSurface, align?: 'start' | 'center' | 'end') {
    const s = e.typography[role], th = s.scaledFontSize * s.lineHeight + 4
    if (tw < 1 || y + th > top + h) return
    layers.push({ id, x, y, width: tw, height: th, text: { ...(typeof value === 'string' ? { literal: value } : value), size: s.fontSize, fontFamily: s.fontFamily ?? undefined, fontWeight: s.fontWeight, lineHeight: s.lineHeight, color, ...(align ? { align } : {}) } })
  }
  layers.push(svg('face', 0, 0, width, height, `<rect width="${width}" height="${height}" fill="${c.surface}"/>`))

  // Top row: mode and power pills stacked on the left, the frequency with the meter under it, and a
  // column on the right — the radio's name and the power button over the tuner's pill. Too narrow for
  // all three, the pills and the passband box move to a row of their own above the panafall.
  const pillWidth = 64, pillGap = 4, pillsHeight = line * 2 + pillGap, iconSize = 14, iconTarget = 28, numberWidth = 64
  // The passband box and its presets beside it, a two-by-two grid as wide as the box: the left
  // column's widest row, whether or not the mode has presets, so the frequency does not move with it.
  const presetsWidth = numberWidth, leftWidth = numberWidth + pillGap + presetsWidth
  // Always the display size — a narrow pane clips the digits rather than shrinking them — in a field
  // as wide as `14,000.000`, the digits right-aligned in it.
  const base = e.typography.display, size = base.fontSize
  const scaled = size * base.scaledFontSize / base.fontSize, digit = scaled * .62
  const fieldWidth = (2 + .5 + 3 + .5 + 1.8) * digit
  const compact = w < 12 + leftWidth + 12 + fieldWidth + 4 + 12 + pillWidth + 12
  const iconX = left + w - 12 - iconSize
  const columnX = left + w - 12 - Math.min(160, Math.max(pillWidth, w * .3))
  const middleX = compact ? left + 12 : left + 12 + leftWidth + 12, middleWidth = columnX - 12 - middleX
  // The frequency and the meter under it, centred in what the button groups leave.
  const frequencyX = middleX + Math.max(0, (middleWidth - fieldWidth - 4) / 2)
  const tuner = r?.tuner ?? null, atuX = left + w - 12 - pillWidth
  const frequencyWidth = Math.max(1, fieldWidth + 4)
  // Under the tuner, the radio's own antenna ports when it has more than one: one pill, or a receive
  // and a transmit pill where the radio picks each on its own.
  const antennas = r?.antennas && (r.antennas.rxPorts.length > 1 || r.antennas.txPorts.length > 1) ? r.antennas : null
  const rightRows = 1 + (tuner ? 1 : 0) + (antennas ? (antennas.separate ? 2 : 1) : 0)
  // Three columns, each from the top: mode, power and passband; frequency and meter; the power button,
  // tuner and antennas. The panafall starts below the longest.
  const rowY = top + 8
  const leftBottom = rowY + pillsHeight + pillGap * 2 + 38, rightBottom = rowY + rightRows * (line + pillGap) - pillGap
  const pill = (id: string, x: number, y: number, fill = c.surfaceContainer, pw = pillWidth) => layers.push(svg(id, x, y, pw, line,
    `<rect width="${pw}" height="${line}" rx="${line / 2}" fill="${fill}"/>`))

  // Mode over power.
  function pills(y: number) {
    const modeY = y, powerY = y + line + pillGap
    pill('power-pill', left + 12, powerY)
    text('power', r?.powerWatts == null ? '— W' : `${r.powerWatts} W`, left + 12, powerY, pillWidth, 'label', c.onSurface, 'center')
    if (canTune) scene.controls!.push({ id: 'power-pill', label: t.powerAdjust, kind: 'button', x: left + 12, y: powerY, width: pillWidth, height: line,
      menu: powerSteps(maxWatts).map(watts => ({ label: `${watts} W`, event: `watts-${watts}` })) })
    pill('mode-pill', left + 12, modeY)
    // Once the radio has named a mode, its live one, which changes before any render could show it.
    text('mode', r?.mode ? { value: 'radio.mode' } : '—', left + 12, modeY, pillWidth, 'label', c.onSurface, 'center')
    if (canTune) scene.controls!.push({ id: 'mode', label: t.mode, kind: 'button', x: left + 12, y: modeY, width: pillWidth, height: line,
      menu: modes.map(mode => ({ label: mode, event: `mode-${mode}` })) })
  }

  // The name and the power button, over the tuner's pill. A long name runs left past the column,
  // over whatever is beside it: drawn after it, on top.
  function rightColumn(y: number, nameFromX: number) {
    const on = r?.status === 'connected' || r?.status === 'connecting'
    const iconY = y + (line - iconSize) / 2
    text('radio-name', r?.name ?? '', nameFromX, y, Math.max(1, iconX - 8 - nameFromX), 'label', c.onSurfaceVariant, 'end')
    // The logging radio's settings, from a click on its name: over the name alone, and never over
    // the frequency's dial, which a long name runs over. With no room beside the dial, no button.
    const nameWidth = Math.min(iconX - 8 - Math.max(nameFromX, frequencyEndX), (r?.name?.length ?? 0) * label.scaledFontSize * .6 + 8)
    if (r?.name && r.set === 'A' && view.settings && nameWidth > 0) {
      scene.controls!.push({ id: 'radio-name', label: `${t.radioSettings} ${r.name}`, kind: 'button', x: iconX - 8 - nameWidth, y, width: nameWidth, height: line, event: 'settings' })
    }
    layers.push(svg('connection-icon', iconX, iconY, iconSize, iconSize,
      `<g transform="scale(${iconSize / 20})"><path d="M10 2v8M5 5a7 7 0 1 0 10 0" fill="none" stroke="${on ? c.onSurface : c.outline}" stroke-width="2" stroke-linecap="round"/></g>`))
    if (r?.id && r.status !== 'disconnecting') scene.controls!.push({ id: 'connection', label: `${on ? t.disconnect : t.connect} ${r.name ?? t.radio}`, kind: 'button',
      // The icon is small; the place to tap is not.
      x: iconX - (iconTarget - iconSize) / 2, y: iconY - (iconTarget - iconSize) / 2, width: iconTarget, height: iconTarget, event: on ? 'disconnect' : 'connect' })
    if (tuner) {
      const atuY = y + line + pillGap
      // A tune is a carrier on the air: red, like the transmit bar, while it lasts.
      const tuning = tuner === 'tuning'
      // A radio that tunes apart from its in-line switch gets a Tune pill beside it: a whole one where
      // the column has room for two, otherwise a "T" sharing the one pill's width, the tuner's words
      // shortened to fit.
      const startable = r?.canStartTune === true
      const roomy = columnX <= atuX - pillGap - pillWidth
      const tuneWidth = !startable ? 0 : roomy ? pillWidth : Math.max(line, 24)
      const atuLeft = !startable || roomy ? atuX : atuX + tuneWidth + pillGap, atuWidth = atuX + pillWidth - atuLeft
      if (startable) {
        const tuneX = roomy ? atuX - pillGap - pillWidth : atuX
        pill('tune-pill', tuneX, atuY, tuning ? c.danger : c.surfaceContainer, tuneWidth)
        text('tune', roomy ? t.tuneButton : t.tuneShort, tuneX, atuY, tuneWidth, 'label', tuning ? c.onDanger : c.onSurface, 'center')
        // Not again while one runs: the radio is already on the air with it.
        if (canTune && !tuning) scene.controls!.push({ id: 'tune-pill', label: t.startTune, kind: 'button', x: tuneX, y: atuY, width: tuneWidth, height: line, event: 'start-tune' })
      }
      // In line is the tuner's active state, lit like every button here.
      pill('atu-pill', atuLeft, atuY, tuning ? c.danger : tuner === 'inline' ? litFill : c.surfaceContainer, atuWidth)
      const atuLabel = roomy || !startable
        ? { inline: t.atu, bypassed: t.bypass, tuning: t.tuning, failed: t.tuneFailed }[tuner]
        : { inline: t.atu, bypassed: t.bypassShort, tuning: t.atu, failed: t.tuneFailedShort }[tuner]
      text('atu', atuLabel, atuLeft, atuY, atuWidth, 'label', tuning ? c.onDanger : tuner === 'inline' ? litInk : tuner === 'bypassed' ? c.outline : c.onSurface, 'center')
      // In line takes the tuner out; anything else puts it back — on a Flex, by tuning.
      if (canTune) scene.controls!.push({ id: 'atu-pill', label: t.tuner, kind: 'button', x: atuLeft, y: atuY, width: atuWidth, height: line,
        event: tuner === 'inline' ? 'tuner-bypass' : 'tuner-inline' })
    }
    if (antennas) {
      let antY = y + (tuner ? 2 : 1) * (line + pillGap)
      const antennaPill = (id: string, shown: string, ports: string[], event: string, label: string) => {
        pill(`${id}-pill`, atuX, antY)
        text(id, shown, atuX, antY, pillWidth, 'label', c.onSurface, 'center')
        if (canTune) scene.controls!.push({ id, label, kind: 'button', x: atuX, y: antY, width: pillWidth, height: line,
          menu: ports.map(port => ({ label: port, event: `${event}${port}` })) })
        antY += line + pillGap
      }
      if (antennas.separate) {
        antennaPill('antenna-rx', `RX: ${shortPort(antennas.rx)}`, antennas.rxPorts, 'ant-rx:', t.rxAntenna)
        antennaPill('antenna-tx', `TX: ${shortPort(antennas.tx)}`, antennas.txPorts, 'ant-tx:', t.txAntenna)
      } else {
        antennaPill('antenna', antennas.rx ?? antennas.tx ?? '—', antennas.rxPorts, 'ant-rx:', t.antenna)
      }
    }
  }

  // The receive filter: the radio's when it reports one, else the mode's usual one, dimmed.
  const passband: [number, number] | undefined = r?.passband ? [r.passband.lowHz, r.passband.highHz] : passbands[r?.mode ?? '']
  const passbandHeight = 38
  function passbandBox(bx: number, y: number) {
    if (!passband) return
    const bw = numberWidth, bh = passbandHeight, real = r?.passband != null, ink = real ? c.primary : c.outline, label = real ? c.onSurface : c.onSurfaceVariant
    const base = bh - 13, top = 7
    // On a frequency scale that takes in both the filter and the tuned frequency, so the line marking
    // the tuned frequency sits where it is: beside the filter in a sideband, inside it in CW or AM.
    const [low, high] = passband, from = Math.min(low, 0), to = Math.max(high, 0), pad = (to - from) * .12
    const x = (f: number) => 4 + (f - from + pad) / (to - from + 2 * pad) * (bw - 8)
    const slope = Math.min(6, (x(high) - x(low)) / 4)
    layers.push(svg('passband-box', bx, y, bw, bh, `<rect width="${bw}" height="${bh}" rx="4" fill="${c.surfaceContainer}"/>` +
      `<path d="M${x(low)} ${base}L${x(low) + slope} ${top}H${x(high) - slope}L${x(high)} ${base}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-linejoin="round"/>` +
      `<path d="M${x(0)} 3V${base + 2}" stroke="${c.primary}" stroke-width="3" stroke-linecap="round"/>`))
    // Bound to values, so a scroll redraws the numbers at once rather than at the next render.
    Object.assign(scene.values, passbandValues(passband))
    const small = { size: 8, color: label }, wide = passband[1] - passband[0] >= 1000
    layers.push({ id: 'passband-low', x: bx + 2, y: y + bh - 11, width: bw / 2, height: 11, text: { ...small, value: 'pbLow' } })
    layers.push({ id: 'passband-high', x: bx - 2 + bw / 2, y: y + bh - 11, width: bw / 2, height: 11, text: { ...small, value: 'pbHigh', align: 'end' } })
    // Over the tuned-frequency line on a backing of the box's own colour, so the width stays legible where they cross.
    const labelWidth = 26
    layers.push(svg('passband-width-backing', bx + (bw - labelWidth) / 2, y + top + 5, labelWidth, 11,
      `<rect width="${labelWidth}" height="11" rx="2" fill="${c.surfaceContainer}" fill-opacity=".75"/>`))
    layers.push({ id: 'passband-width', x: bx, y: y + top + 5, width: bw, height: 11,
      text: { ...small, value: 'pbWidth', align: 'center', ...(wide ? { scale: .001, decimals: 1, suffix: 'K' } : {}) } })
    if (real && canTune) {
      // Scroll on an edge to move it; in the middle, sideways shifts the filter and up/down widens it.
      const step = r?.mode === 'CW' ? 10 : 50, third = bw / 3
      // A click anywhere on the box offers the mode's common widths.
      const presets = filterWidths[r?.mode ?? '']
      const knob = { kind: 'knob' as const, y, height: bh, min: -12000, max: 12000, step, sensitivity: step / 10, continuous: true,
        ...(presets ? { menu: presets.map(width => ({ label: hz(width), event: `width-${width}` })) } : {}) }
      scene.controls!.push({ ...knob, id: 'passband-low', label: t.filterLow, x: bx, width: third, value: 'pbLow', event: 'pb-low' })
      scene.controls!.push({ ...knob, id: 'passband-high', label: t.filterHigh, x: bx + 2 * third, width: third, value: 'pbHigh', event: 'pb-high' })
      scene.controls!.push({ ...knob, id: 'passband-centre', label: t.filter, x: bx + third, width: third, value: 'pbCentre', event: 'pb-shift',
        valueY: 'pbWidth', eventY: 'pb-width', minY: 50, maxY: 12000, stepY: step, sensitivityY: step / 5 })
    }
    presetGrid(bx + bw + pillGap, y)
  }

  // The mode's four widths, the one the filter has lit. Dimmed, and not buttons, while the radio's own
  // filter is unknown: a width is set from it.
  function presetGrid(gx: number, y: number) {
    const widths = presetWidths[r?.mode ?? '']
    if (!passband || !widths || gx + presetsWidth > left + w - 12) return
    const real = r?.passband != null, active = real && canTune, current = passband[1] - passband[0]
    const cw = (presetsWidth - pillGap) / 2, ch = (passbandHeight - pillGap) / 2
    widths.slice(0, 4).forEach((width, i) => {
      const cx = gx + (i % 2) * (cw + pillGap), cy = y + Math.floor(i / 2) * (ch + pillGap), lit = real && Math.abs(current - width) < 1
      layers.push(svg(`passband-preset-${i}-box`, cx, cy, cw, ch, `<rect width="${cw}" height="${ch}" rx="4" fill="${lit ? litFill : c.surfaceContainer}"/>`))
      layers.push({ id: `passband-preset-${i}`, x: cx, y: cy + (ch - 12) / 2, width: cw, height: 12,
        text: { literal: hz(width), size: 10, lineHeight: 1, fontWeight: lit ? 700 : 400, color: lit ? litInk : active ? c.onSurface : c.outline, align: 'center' } })
      if (active) scene.controls!.push({ id: `passband-preset-${i}`, label: `${t.filterPreset} ${hz(width)}`, kind: 'button', x: cx, y: cy, width: cw, height: ch, event: `width-${width}` })
    })
  }

  // The clarifiers, under the passband box: RIT and XIT, each switched by a tap, over the offset —
  // dragged or scrolled, or stepped by the buttons beside it — and a clear.
  const ritXit = r?.ritXit ?? null, ritXitHeight = 2 * line + pillGap
  function ritXitRows(x0: number, y: number) {
    if (!ritXit) return
    const step = clarifierStep(r?.mode)
    const toggle = (id: string, x: number, name: string, on: boolean, switches: boolean, said: string, event: string) => {
      layers.push(svg(`${id}-box`, x, y, pillWidth, line, `<rect width="${pillWidth}" height="${line}" rx="${line / 2}" fill="${on ? litFill : c.surfaceContainer}"/>`))
      layers.push({ id, x, y, width: pillWidth, height: line, text: { literal: name, size: label.fontSize, fontFamily: label.fontFamily ?? undefined,
        fontWeight: on ? 700 : label.fontWeight, lineHeight: label.lineHeight, color: on ? litInk : c.onSurfaceVariant, align: 'center' } })
      // A switch the radio's CAT cannot throw shows as the radio reports it.
      if (canTune && switches) scene.controls!.push({ id, label: said, kind: 'button', x, y, width: pillWidth, height: line, event })
    }
    toggle('rit-xit-rit', x0, t.rit, ritXit.rit, ritXit.canSwitchRit !== false, t.ritToggle, 'rit-toggle')
    toggle('rit-xit-xit', x0 + pillWidth + pillGap, t.xit, ritXit.xit, ritXit.canSwitchXit !== false, t.xitToggle, 'xit-toggle')
    // The offset in kHz to the hertz, signed, as a rig's own clarifier reads; bound to a value, so a
    // turn redraws it at once.
    const oy = y + line + pillGap, button = 20, offsetWidth = leftWidth - 3 * (button + pillGap)
    const hzNow = movedOffset(ritXit), lit = ritXit.rit || ritXit.xit
    scene.values.clarifierHz = hzNow
    layers.push(svg('rit-xit-offset-box', x0, oy, offsetWidth, line, `<rect width="${offsetWidth}" height="${line}" rx="4" fill="${c.surfaceContainer}"/>`))
    const reading = { value: 'clarifierHz', scale: .001, decimals: 3, size: 12, lineHeight: 1, align: 'center' as const, color: lit ? c.onSurface : c.onSurfaceVariant }
    layers.push({ id: 'rit-xit-offset-plus', x: x0, y: oy + (line - 12) / 2, width: offsetWidth, height: 12, when: { value: 'clarifierHz', min: 0 }, text: { ...reading, prefix: '+' } })
    layers.push({ id: 'rit-xit-offset-minus', x: x0, y: oy + (line - 12) / 2, width: offsetWidth, height: 12, when: { value: 'clarifierHz', max: -1 }, text: reading })
    if (canTune) scene.controls!.push({ id: 'rit-xit-offset', label: t.clarifierOffset, kind: 'knob', x: x0, y: oy, width: offsetWidth, height: line,
      value: 'clarifierHz', min: -9999, max: 9999, step, sensitivity: step / 10, continuous: true, event: 'offset' })
    const glyphs: Record<string, string> = { down: 'M6 10H14', up: 'M6 10H14M10 6V14', clear: 'M6.5 6.5L13.5 13.5M13.5 6.5L6.5 13.5' }
    ;([['down', t.clarifierDown], ['up', t.clarifierUp], ['clear', t.clarifierClear]] as const).forEach(([action, label], i) => {
      const bx = x0 + offsetWidth + pillGap + i * (button + pillGap), id = `rit-xit-${action}`
      layers.push(svg(`${id}-box`, bx, oy, button, line, `<rect width="${button}" height="${line}" rx="4" fill="${c.surfaceContainer}"/>` +
        `<g transform="translate(0 ${(line - 20) / 2})"><path d="${glyphs[action]}" stroke="${canTune ? c.onSurface : c.outline}" stroke-width="1.6" stroke-linecap="round" fill="none"/></g>`))
      if (canTune) scene.controls!.push({ id, label: action === 'clear' ? label : `${label} ${step} Hz`, kind: 'button', x: bx, y: oy, width: button, height: line, event: action })
    })
  }

  if (!compact) pills(rowY)
  // The digits' baseline on the bottom of the power pill, the second of the column beside them. A text
  // layer centres its line in a box 4 taller; the baseline sits half the leading plus the ascent below
  // the line's top (Roboto's ascent .927 and descent .244 of the size).
  const topY = rowY + pillsHeight - 2 - ((base.lineHeight - 1.171) / 2 + .927) * scaled
  const digitsBottom = topY + scaled * base.lineHeight + 4

  if (canTune) {
    // Over the digits, invisible: the wheel steps the frequency, a drag (or a trackpad's two-finger
    // scroll) spins it, and the arrow keys step it once it has focus. Narrow modes take finer steps.
    const fine = ['CW', 'RTTY', 'DATA-USB', 'DATA-LSB'].includes(r?.mode ?? '')
    scene.controls!.push({ id: 'frequency-knob', label: t.tune, kind: 'knob', x: frequencyX, y: rowY, width: frequencyWidth, height: digitsBottom - rowY,
      value: 'requested', min: .001, max: 1e7, step: fine ? .01 : .1, sensitivity: fine ? .002 : .01, event: 'tune', continuous: true })
  }
  // The receive bar below takes the field's width.
  const frequencyEndX = frequencyX + fieldWidth + 4
  if (r?.frequencyHz != null || requestedHz !== undefined) {
    const mhz = Math.floor(requested / 1000)
    const mhzDigits = Math.max(1, String(mhz).length)
    // From 100 MHz up the Hz are noise on the display, and the room goes to the MHz.
    const hz = mhz < 100
    const group = e.locale.startsWith('es') ? '.' : ',', decimal = e.locale.startsWith('es') ? ',' : '.'
    const digits = (mhz > 0 ? mhzDigits + .5 + 3 : Math.max(1, String(Math.floor(requested)).length)) + (hz ? .5 + 1.8 : 0)
    let x = Math.max(frequencyX, frequencyX + fieldWidth - digits * digit)
    // Each digit group twice, in the same place: the request while one is pending, and otherwise the
    // radio's own frequency in Hz, which follows the dial as the radio reports it. Bound to the
    // request alone, the digits would wait for the next render to show a turn of the radio's knob.
    const follows = r?.frequencyHz != null
    type Text = NonNullable<SvgSceneLayer['text']>
    function part(id: string, count: number, spec: Text, small = false, radio?: Text) {
      const partSize = small ? size * .6 : size
      const pw = count * digit
      const box = { x, y: topY + (small ? scaled * .4 * .85 : 0), width: pw + 4, height: scaled * (small ? .6 : 1) * base.lineHeight + 4 }
      const style = { size: partSize, fontFamily: base.fontFamily ?? undefined, lineHeight: base.lineHeight, color: live ? c.accent : c.outline }
      if (follows && radio) {
        layers.push({ id, ...box, when: { value: 'pending', is: 1 }, text: { ...style, ...spec } })
        layers.push({ id: `${id}-radio`, ...box, when: { value: 'pending', is: 0 }, text: { ...style, ...radio } })
      } else layers.push({ id, ...box, text: { ...style, ...spec } })
      x += pw
    }
    const hzOf = { value: 'radio.frequencyHz' }
    if (mhz > 0) {
      part('frequency-mhz', mhzDigits, { value: 'requested', scale: .001, truncate: true, fontWeight: 700 }, false, { ...hzOf, scale: 1e-6, truncate: true, fontWeight: 700 })
      part('frequency-group', .5, { literal: group })
      part('frequency-khz', 3, { value: 'requested', truncate: true, modulo: 1000, minIntegerDigits: 3 }, false, { ...hzOf, scale: .001, truncate: true, modulo: 1000, minIntegerDigits: 3 })
    } else {
      part('frequency-khz', Math.max(1, String(Math.floor(requested)).length), { value: 'requested', truncate: true, fontWeight: 700 }, false, { ...hzOf, scale: .001, truncate: true, fontWeight: 700 })
    }
    if (hz) {
      part('frequency-decimal', .5, { literal: decimal })
      part('frequency-hz', 1.8, { value: 'requested', scale: 1000, modulo: 1000, minIntegerDigits: 3 }, true, { ...hzOf, modulo: 1000, minIntegerDigits: 3 })
    }
  } else {
    text('frequency', '— MHz', frequencyX, topY, frequencyWidth, 'display', c.outline)
  }
  rightColumn(rowY, middleX)

  // Digits have no descenders: the meter starts just under their baseline, not under their line's box.
  let y = rowY + pillsHeight + 6
  const status = !r?.id ? t.none : r.stale ? t.stale : t[r.status]
  // As wide as the frequency above it.
  const barX = frequencyX, barWidth = Math.max(1, frequencyEndX - frequencyX)
  const bottom = top + h - line - 6
  // A tune's confirmation is transient: it never takes room from the panadapter, whose size would
  // otherwise jump with every click. Only a lasting state — a problem, no connection — does.
  const lasting = r?.problem || (!live ? status : '')
  // The meter and the passband box show whenever they end above the panel's bottom edge, or above
  // the lasting notice when there is one. Narrow, the row of pills under the meter comes first: the
  // meter shows only if that row still fits below it.
  // Receiving, one bar; transmitting, two rows of two thinner ones, in the same height.
  const floor = lasting ? bottom - 4 : top + h - 6, bar = 18, rxHeight = bar + 26, txBar = 10, txRow = txBar + 19
  const meterHeight = Math.max(line, rxHeight, 2 * txRow + 2)
  const meterEnd = compact ? Math.max(y + meterHeight + 6, rightBottom + 10) + Math.max(pillsHeight, passbandHeight) : y + meterHeight
  const meterFits = w >= 220 && meterEnd <= floor
  const passbandFits = !compact && w >= 220 && leftBottom <= floor
  const ritXitBottom = leftBottom + pillGap * 2 + ritXitHeight
  const ritXitFits = passbandFits && ritXit != null && ritXitBottom <= floor
  // Under the pills, beside the meter.
  if (passbandFits) passbandBox(left + 12, rowY + pillsHeight + pillGap * 2)
  if (ritXitFits) ritXitRows(left + 12, leftBottom + pillGap * 2)
  if (meterFits) {
    // Drawn from the radio's live values: no render is needed for the bars, the numbers, or the
    // switch between receive and transmit. Only the dBm/S-unit labels, the power ceiling and the SWR
    // hold come from here.
    // The receive level sits inside the bar at its left, the SWR at its right; the receive bar sits
    // in the middle of the height the transmit rows take.
    const meterWidth = barWidth, meterX = barX, ry = y + (meterHeight - rxHeight) / 2
    const numberX = meterX + 3, numberY = ry + 2, numberW = Math.min(60, meterWidth - 6)
    const swrX = meterX + meterWidth - 3 - numberW
    // Transmit is shown while the radio transmits and for a second after, by the seconds since it last
    // did (0 while it does): receive is shown only once that second has passed. Read negated, so that
    // receive is the bottom of the range, where a radio with no readings at all falls: unnegated, a
    // pane with no radio would show the transmit meters, empty, as though on the air.
    const since = 'radio.secondsSinceTransmit'
    const afterTx = (receiving: number, transmitting: number) =>
      ({ value: since, scale: -1, input: [-txLingerSeconds - .01, -txLingerSeconds] as [number, number], output: [receiving, transmitting] as [number, number] })
    const rx = afterTx(1, 0), tx = afterTx(0, 1)
    // Off the scene while receive shows: a layer that needs a second condition beside its own opacity.
    const offWhileRx = afterTx(10000, 0)
    const track = mix(c.surface, c.outlineVariant, .4)
    const frame = (fw: number, fb: number, ticks: number[], majors: number[], at: (v: number) => number, long = 6, short = 4) =>
      `<path d="M0 ${fb + 2.5}H${fw}" stroke="${c.onSurface}" stroke-width="1"/>` +
      ticks.map(v => `<path d="M${Math.min(fw - .5, Math.max(.5, at(v)))} ${fb + 2}v${majors.includes(v) ? long : short}" stroke="${c.onSurface}" stroke-width="1"/>`).join('')
    // A label at either end of its bar keeps inside it, so it never reaches the bar beside.
    const labelLayers = (id: string, labels: [number, string][], lx: number, lw: number, ly: number, at: (v: number) => number, opacity: typeof rx, size = 10) => {
      for (const [v, tick] of labels) {
        const x = at(v), align = x >= lw - 1 ? 'end' as const : x <= 1 ? 'start' as const : 'center' as const
        layers.push({ id: `${id}-${tick}`, x: lx + (align === 'end' ? lw - 28 : align === 'start' ? 0 : x - 14), y: ly, width: 28, height: size + 6, opacity,
          text: { literal: tick, size, color: c.onSurfaceVariant, align } })
      }
    }
    const numberText = { size: 10, fontFamily: label.fontFamily ?? undefined, fontWeight: 600, lineHeight: 1.2, color: c.onSurface }
    // SWR reads in the ink — above the warning level, in the error colour — on a glow of the face that lifts it off the bars.
    const swrColor = c.onSurface, swrWarningColor = c.error, swrGlow = c.surface

    // Receiving: dBm, linear, with a green/amber/red ramp fixed in place and a track-coloured cover
    // that shrinks from the right as the signal rises. The S-unit scale only relabels it (S9 = -73 dBm).
    const dbmAt = (db: number) => Math.max(0, Math.min(1, (db + 130) / 120)) * meterWidth
    const sUnits = view.meterScale === 's'
    const rxLabels: [number, string][] = sUnits
      ? [[-121, 'S1'], [-109, 'S3'], [-97, 'S5'], [-85, 'S7'], [-73, 'S9'], [-53, '+20'], [-33, '+40']]
      : [-120, -90, -60, -30].map(db => [db, `${db}`])
    // Every 10 dBm; on the S-scale every two S-units from S1 (12 dB), then every 10 dB over S9.
    const rxTicks = sUnits
      ? [...Array.from({ length: 5 }, (_, i) => -121 + i * 12), ...Array.from({ length: 6 }, (_, i) => -63 + i * 10)]
      : Array.from({ length: 13 }, (_, i) => -130 + i * 10)
    layers.push({ ...svg('rx-ramp', meterX, ry + 2, meterWidth, bar,
      `<defs><linearGradient id="level" x1="0" x2="1" y1="0" y2="0"><stop offset=".5" stop-color="${c.positive}"/><stop offset=".5" stop-color="${c.warning}"/>` +
      `<stop offset=".8" stop-color="${c.warning}"/><stop offset=".8" stop-color="${c.danger}"/></linearGradient></defs><rect width="${meterWidth}" height="${bar}" fill="url(#level)"/>`), opacity: rx })
    layers.push({ ...svg('rx-cover', meterX, ry + 2, meterWidth, bar, `<rect width="${meterWidth}" height="${bar}" fill="${track}"/>`),
      pivot: [1, .5], scaleX: { value: 'radio.signalDbm', input: [-130, -10], output: [1, 0] }, opacity: rx })
    const average = 'radio.swrAverage'
    const offWhileTx = afterTx(0, 10000)
    // A hold runs from when the transmit meters give way, a second after the radio unkeys.
    const heldUntil = (millis: number) => txLingerSeconds + millis / 1000
    const held = (millis: number) => ({ value: since, input: [heldUntil(millis), heldUntil(millis) + .01] as [number, number], output: [1, 0] as [number, number] })
    // While a transmission's SWR holds, it is all the meter shows: the receive level waits under the track.
    layers.push({ ...svg('rx-hold-cover', meterX, ry + 2, meterWidth, bar, `<rect width="${meterWidth}" height="${bar}" fill="${track}"/>`),
      translateY: offWhileTx, opacity: held(view.longSwrHold ? swrHighHoldMillis : swrHoldMillis) })
    layers.push({ ...svg('rx-frame', meterX, ry, meterWidth, bar + 10, frame(meterWidth, bar, rxTicks, rxLabels.map(([v]) => v), dbmAt)), opacity: rx })
    labelLayers('rx-scale', rxLabels, meterX, meterWidth, ry + bar + 9, dbmAt, rx)
    // After a transmission its average SWR shows at the bar's right end — 3 seconds, 10 when it was
    // over 2.0 — timed by the host, so it appears the moment the transmit meters give way. The dBm and the receive
    // level step aside meanwhile; the longer hold is known only here, so for that one the dBm waits for
    // the hold's render to clear.
    const above = (swr: number, shown: boolean) => ({ value: average, input: [swr, swr + .001] as [number, number], output: (shown ? [10000, 0] : [0, 10000]) as [number, number] })
    if (!view.longSwrHold) {
      layers.push({ id: 'receive-level', x: numberX, y: numberY, width: numberW, height: bar, opacity: rx,
        translateX: { value: since, input: [heldUntil(swrHoldMillis), heldUntil(swrHoldMillis) + .01], output: [10000, 0] }, text: { ...numberText, value: 'radio.signalDbm', suffix: ' dBm' } })
    }
    const heldText = { ...numberText, value: average, prefix: 'SWR ', decimals: 1, color: swrColor, glow: swrGlow, align: 'end' as const }, warningText = { ...heldText, color: swrWarningColor, fontWeight: 700 }
    layers.push({ id: 'swr-held', x: swrX, y: numberY, width: numberW, height: bar, translateY: offWhileTx, opacity: held(swrHoldMillis), translateX: above(swrWarning, false), text: heldText })
    layers.push({ id: 'swr-held-warning', x: swrX, y: numberY, width: numberW, height: bar, translateY: offWhileTx, opacity: held(swrHoldMillis), translateX: above(swrWarning, true), text: warningText })
    layers.push({ id: 'swr-held-long', x: swrX, y: numberY, width: numberW, height: bar, translateY: offWhileTx, opacity: held(swrHighHoldMillis), translateX: above(swrHigh, true), text: warningText })
    scene.controls!.push({ id: 'meter-scale', label: t.meterScale, kind: 'button', x: numberX, y: numberY, width: numberW, height: bar, event: 'toggle-scale', opacity: rx })
    // The scale's own labels switch it too.
    scene.controls!.push({ id: 'meter-scale-axis', label: t.meterScale, kind: 'button', x: meterX - 14, y: ry + bar + 7, width: meterWidth + 28, height: 18, event: 'toggle-scale', opacity: rx })

    // Transmitting, two rows: RF out and the speech processor's compression, then SWR and ALC. RF out
    // and SWR take 70% of the width, each read at its right end.
    const gap = 8, mainWidth = Math.round((meterWidth - gap) * .7), sideWidth = meterWidth - gap - mainWidth, sideX = meterX + mainWidth + gap
    const firstY = y, secondY = y + txRow + 2
    const txNumber = { ...numberText, size: 9, lineHeight: 1, glow: swrGlow, align: 'end' as const }
    /** A transmit bar from [min] to [max] of radio value [value], filled in [fill], its reading at its right end. */
    function txMeter(id: string, mx: number, my: number, mw: number, value: string, min: number, max: number, ticks: number[], labels: [number, string][], fill: string, reading: Record<string, unknown>) {
      const at = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min))) * mw
      layers.push({ ...svg(`${id}-track`, mx, my + 2, mw, txBar, `<rect width="${mw}" height="${txBar}" fill="${track}"/>`), opacity: tx })
      layers.push({ ...svg(`${id}-fill`, mx, my + 2, mw, txBar, `<rect width="${mw}" height="${txBar}" fill="${fill}"/>`),
        pivot: [0, .5], scaleX: { value, input: [min, max], output: [0, 1] }, opacity: tx })
      layers.push({ ...svg(`${id}-frame`, mx, my, mw, txBar + 8, frame(mw, txBar, ticks, labels.map(([v]) => v), at, 4, 3)), opacity: tx })
      labelLayers(`${id}-scale`, labels, mx, mw, my + txBar + 7, at, tx, 9)
      layers.push({ id: `${id}-reading`, x: mx + 2, y: my + 2, width: mw - 4, height: txBar, opacity: tx, text: { ...txNumber, value, ...reading } as NonNullable<SvgSceneLayer['text']> })
    }
    const watts = (v: number) => `${Number(v.toFixed(v < 10 && v % 1 ? 1 : 0))}`
    txMeter('tx', meterX, firstY, mainWidth, 'radio.powerOut', 0, maxWatts, Array.from({ length: 11 }, (_, i) => i * maxWatts / 10),
      [.25, .5, .75, 1].map(f => [f * maxWatts, f === 1 ? `${watts(maxWatts)} W` : watts(f * maxWatts)]), c.danger, { suffix: ' W', decimals: 0 })
    txMeter('tx-comp', sideX, firstY, sideWidth, 'radio.compression', 0, 20, [0, 5, 10, 15, 20], [[10, t.compression]], c.primary, { suffix: ' dB', decimals: 0 })
    txMeter('tx-swr', meterX, secondY, mainWidth, 'radio.swr', 1, 3, [1, 1.5, 2, 2.5, 3], [[1, '1'], [1.5, '1.5'], [2, '2'], [3, '3']], c.positive, { prefix: 'SWR ', decimals: 1 })
    // Over the SWR bar and its reading, in the warning colour, faded in above the warning level.
    const overWarning = { value: 'radio.swr', input: [swrWarning, swrWarning + .001] as [number, number], output: [0, 1] as [number, number] }
    layers.push({ ...svg('tx-swr-warning-fill', meterX, secondY + 2, mainWidth, txBar, `<rect width="${mainWidth}" height="${txBar}" fill="${c.danger}"/>`),
      pivot: [0, .5], scaleX: { value: 'radio.swr', input: [1, 3], output: [0, 1] }, translateX: offWhileRx, opacity: overWarning })
    layers.push({ id: 'tx-swr-warning', x: meterX + 2, y: secondY + 2, width: mainWidth - 4, height: txBar, translateX: offWhileRx, opacity: overWarning,
      text: { ...txNumber, value: 'radio.swr', prefix: 'SWR ', decimals: 1, color: swrWarningColor, fontWeight: 700 } })
    txMeter('tx-alc', sideX, secondY, sideWidth, 'radio.alc', 0, 1, [0, .25, .5, .75, 1], [[.5, t.alc]], c.warning, { scale: 100, suffix: '%', decimals: 0 })
    y += meterHeight + 6
  }
  // Narrow: the pills and the passband box, in a row of their own above the panafall.
  // The panafall below the longest column.
  y = Math.max(y, rightBottom + 10, passbandFits ? leftBottom + 10 : 0, ritXitFits ? ritXitBottom + 10 : 0)
  if (compact) {
    pills(y)
    passbandBox(left + 12 + pillWidth + 8, y)
    y += Math.max(pillsHeight, passbandHeight) + 10
    if (ritXit && y + ritXitHeight <= floor) {
      ritXitRows(left + 12, y)
      y += ritXitHeight + 10
    }
  }
  const panBottom = lasting ? bottom - 6 : top + h - 8
  const sp = view.spectrum ?? spectrumConfig({})
  const trace = c[sp.trace] ?? c.primary
  const panadapter = sp.display !== 'off' && r?.id !== undefined && r?.id !== null && panBottom - y >= (sp.display === 'both' ? 100 : 60)
  const notice = lasting || (panadapter ? '' : pending)
  if (notice) text('confirmation', notice, left + 12, bottom, w - 24, 'label', c.onSurfaceVariant)
  // The rest of the panel, drawn by the host from the radio's own scope. The app tunes on a click, the
  // wheel or a drag of the dial's line, pans on a drag of the picture, zooms on a drag of the scale, and
  // sets the levels on a drag of the strip at the right; the event hears where each but a pan ended.
  if (panadapter) {
    const pw = w - 24, ph = panBottom - y
    const plan = r ? planFor(r, view.panWidthHz, pw, ph, sp.display === 'waterfall' ? 'waterfall' : 'spectrum', view.where, {
      boundary: c.warningBright, stripe: c.warningDarker, modeTag: c.warningLight, modeInk: c.warningDarker, outside: alpha(c.onSurface, .14),
    }) : []
    scene.controls!.push({ id: 'panadapter', label: t.panadapter, kind: 'bandScope', x: left + 12, y, width: pw, height: ph, after: 'face',
      ...(view.panWidthHz ? { span: view.panWidthHz } : {}),
      ...(view.radio ? { radio: view.radio } : {}), display: sp.display === 'pan' ? 'spectrum' : sp.display as 'both' | 'waterfall',
      split: view.split ?? .5, follow: .15, event: 'scope',
      ...(view.floor !== undefined ? { floor: view.floor } : {}), ...(view.range !== undefined ? { range: view.range } : {}),
      // Each waterfall row is the loudest since the last; the theme's is quiet in the panafall's own colour.
      waterfallSpeed: view.rows ?? defaultWaterfallRows,
      // A tighter window than the panadapter's 80 dB, just above the noise: a weak signal lights up
      // where the trace would barely lift.
      waterfallFloor: 3, waterfallRange: 50,
      ...(sp.colors === 'theme' ? { waterfallColors: themeWaterfall(c) } : { palette: sp.colors }),
      center: { spectrum: { color: c.primary, width: 3 }, waterfall: { color: c.primary, width: 3 } },
      overlays: passband ? [{ from: passband[0], to: passband[1], spectrum: { fill: alpha(c.primary, .25) }, waterfall: { fill: alpha(c.onSurface, .15) } }] : [],
      backgroundColor: c.surfaceContainer, traceColor: trace, fillColor: alpha(trace, .4), fillColorBottom: alpha(trace, 0), gridColor: c.outlineVariant, gridDashed: true,
      // The level strip takes the scale's colours.
      scale: { gap: 18, background: c.surfaceContainer, ticks: { color: c.onSurfaceVariant, width: 1, offset: 0, length: 4 }, labels: { color: c.onSurfaceVariant, size: 10, offset: 4 } },
      ...(plan.length ? { layers: plan } : {}) })
  }
  return scene
}

/**
 * The band plan over a panafall [width] by [height] pixels showing [shownHz] about [r]'s dial, its labels
 * hanging from [top]: the whole band, and whatever else the sweep takes in. The operator pans and zooms
 * natively and the panel hears where only once a gesture ends, so drawn about the dial alone, an edge
 * the picture was panned to would be missing.
 */
function planFor(r: PanelRadioState, shownHz: number | undefined, width: number, height: number, top: string, where: Where | undefined, ink: PlanInk): PanelSceneSpectrumLayer[] {
  const sp = r.spectrum, sweep = sp?.lowHz != null && sp.highHz != null && sp.highHz > sp.lowHz ? [sp.lowHz / 1000, sp.highHz / 1000] : undefined
  const sweepHz = sweep ? (sweep[1] - sweep[0]) * 1000 : (sp?.spanHz ?? 0) * 2
  const shown = shownHz ?? sweepHz
  if (r.frequencyHz == null || !shown || width <= 0) return []
  const band = bandForFrequency(r.frequencyHz / 1000), edges = bandEdges[band]
  if (!edges) return []
  const dial = r.frequencyHz / 1000, reach = Math.max(shown, sweepHz) / 1000
  return planLayers(where ? bandPlan(band, where) : [{ from: edges[0], to: edges[1], mode: null }], {
    hzPerPx: shown / width, top, height, edgesOnly: !where, ink,
    window: [Math.min(edges[0], dial - reach, sweep?.[0] ?? dial), Math.max(edges[1], dial + reach, sweep?.[1] ?? dial)],
  })
}
