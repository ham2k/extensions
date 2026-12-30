// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The app draws the sweeps and handles the pointer — a click or the wheel
// tunes, a drag along the scale zooms and across it resizes, a drag on the
// picture pans (extension API 17) — so this panel only lays the scope out,
// takes its settings from the pane's own form, behind its gear, keeps
// the zoom, the split and the waterfall's speed the operator left in each
// mode and the levels on each band, and marks the band
// plan and the spots on the band, a click on a spot working it as a Spots
// Panel tap does.
import { bandForExactFrequencyInMHz } from "@ham2k/lib-operation-data"
import type {
  FormHeader,
  HookContext,
  JSONValue,
  PanelContent,
  PanelHook,
  PanelRadioResult,
  PanelRadioSet,
  PanelRadioSpectrumSet,
  PanelRadioState,
  PanelScene,
  PanelSceneControl,
  PanelSceneSpectrumAnnotation,
  PanelSceneSpectrumLayer,
  SettingsField,
  SuggestedQso,
} from "@ham2k/extension-sdk"
import { planLayers, planRow, type PlanDetail } from "./band-plan.ts"
import { instrumentColors, SCOPE_COLORS, scopePalette, type ScopeColors, type ScopePalette } from "./palette.ts"
import { laneHeight, noteSpots, radioModeFor, scopeSpots, spotId, spotMarks, suggestionFor, type ScopeSpot } from "./spots.ts"

/** The host calls this panel makes, handed in so a test can stand in for them. */
export interface BandScopeHost {
  readRadio(id?: string, options?: { scope?: string }): Promise<PanelRadioState | null>
  listRadios(): Promise<PanelRadioState[]>
  setRadioSpectrum(args: PanelRadioSpectrumSet): Promise<PanelRadioResult>
  setRadio(args: PanelRadioSet): Promise<PanelRadioResult>
  /** The spot's station into the panel's operation's logging fields, as a Spots Panel tap. */
  suggestQso(args: { qso: SuggestedQso; operationUuid?: string }): Promise<{ accepted: boolean }>
}

type Display = "both" | "spectrum" | "waterfall"
type Speed = "slow" | "mid" | "fast"

/** The pane's settings, from its form: what every receiver it shows is drawn with. */
export interface Settings {
  display: Display
  /** The spectrum's floor, in dB above the radio's. */
  floor: number
  average: number
  fps: number
  rows: number
  /** How far the waterfall's baseline is lowered, in dB: higher brightens it, as a radio's REF does. */
  waterfallRef: number
  /** The radio's sweep speed; absent, left as the radio has it. */
  speed?: Speed
  /** The spots on the band, no older than `age` minutes. */
  spots: boolean
  /** The band's `general` annotations — the operator's band tags, what extensions mark — whether or not the spots show. */
  notes: boolean
  age: number
  /** How far over the noise the spots stand on the spectrum, in dB; under it when negative. */
  spotLevel: number
  /** How much of the band plan is drawn. */
  plan: PlanDetail
  /** The spectrum's and the waterfall's colours: the classic purple to red over black, or a theme's hue over dark or light. */
  colors: ScopeColors
  /** The radio the pane shows, as `readRadio` takes it: absent for set A's, `B` for set B's, or a radio's id. */
  radio?: string
  /** An SDR or a Flex the radio is drawn through, by its id from `$core.scopes`; absent, the radio's own scope. */
  scope?: string
}
/** What the operator dragged on a scope in one mode: kept with the pane, in `byMode`, over the settings. */
export interface ModeView {
  /** The width the operator zoomed to, in Hz; absent, the whole sweep. */
  span?: number
  /** The spectrum's share of the height. */
  split?: number
  /** The waterfall's rows a second, from the level strip. */
  rows?: number
}
/** What the operator dragged on a scope on one band: kept with the pane, in `byBand`, over the settings. */
export interface BandView {
  /** The spectrum's floor and height in dB, from the level strip. */
  floor?: number
  range?: number
  /** dB added to the form's waterfall reference on this band, from an Alt-drag of its levels. */
  waterfallShift?: number
}
/** One receiver's scope as the operator left it: its mode's view and its band's. */
export type RadioView = ModeView & BandView
/** Where a receiver's drags are kept: its mode's group and its band, each led by a second receiver's own key. */
interface ViewKeys {
  mode: string
  band: string
}
interface PanelView {
  selection?: string
  defaultId?: string | null
  endpoints: Set<string>
  /** Each receiver's mode and band as last drawn, where a drag on its scope is kept. */
  keys: Record<string, ViewKeys>
  /** The speed last sent to each receiver, so it is sent once per change of the form. */
  sent: Record<string, { speed?: Speed }>
  /** The spots each receiver's scope last marked, by annotation id, for a click to find. */
  spots: Record<string, Map<string, ScopeSpot>>
}
/** The spots' marks on one receiver's scope. */
export interface Marks {
  annotations: PanelSceneSpectrumAnnotation[]
  layers: PanelSceneSpectrumLayer[]
}
export interface SceneOptions {
  selection?: string
  settings?: Partial<Settings>
  views?: Record<string, RadioView>
  marks?: Record<string, Marks>
  /** The scope's colours, on the ground the form picks; fitted from the app's dark theme's where there is no environment. */
  palette?: ScopePalette
}
const defaultSettings: Settings = {
  display: "both",
  floor: 0,
  average: 40,
  fps: 15,
  rows: 10,
  waterfallRef: 0,
  spots: true,
  notes: true,
  age: 30,
  spotLevel: 30,
  plan: "modes",
  colors: "standard",
}

const choices = (values: number[], label: (value: number) => string) => values.map((value) => ({ value, label: label(value) }))

/** A field whose description says the value it holds (extension API 31): `${value}` in it is the chosen option's words, and a checkbox's `descriptionOff` is said while it is off. */
type DescribedField = SettingsField & { descriptionOff?: string }

/** The pane's form, behind its gear in Layout Setup; the app keeps each placed pane's values. */
const form: (DescribedField | FormHeader)[] = [
  // The radio being logged on (A, and B under SO2R), then each of the station's by id, in the app's words.
  { type: "field", fieldType: "select", key: "radio", label: "Radio", value: "A", options: "$core.radioChoices", description: "Follow the VFO of ${value}" },
  {
    type: "field",
    fieldType: "select",
    key: "scope",
    label: "Spectrum from",
    options: "$core.scopes",
    none: "The selected radio",
    description: "${value}",
  },
  {
    type: "field",
    fieldType: "select",
    key: "display",
    label: "Show",
    value: "both",
    options: [
      { value: "both", label: "Spectrum and waterfall" },
      { value: "spectrum", label: "Spectrum" },
      { value: "waterfall", label: "Waterfall" },
    ],
  },
  { type: "field", fieldType: "checkbox", key: "spots", label: "Show spots", value: true },
  {
    type: "field",
    fieldType: "checkbox",
    key: "notes",
    label: "Show annotations",
    value: true,
    description: "Show spot annotations (enter as QRM!)",
    descriptionOff: "Don't show spot annotations",
  },
  { type: "field", fieldType: "select", key: "age", label: "Spots no older than", value: 30, options: choices([10, 30, 60], (v) => `${v} minutes`) },
  {
    type: "field",
    fieldType: "number",
    key: "spotLevel",
    label: "Spots position (dB over noise floor)",
    value: 30,
    description: "How far over the noise floor the spots stand on the spectrum, about where a workable signal peaks. Negative puts them under it.",
  },
  {
    type: "field",
    fieldType: "select",
    key: "plan",
    label: "Show Band Plan limits",
    value: "modes",
    options: [
      { value: "none", label: "No" },
      { value: "edges", label: "Band Edges" },
      { value: "modes", label: "Edges & Modes" },
      { value: "all", label: "All details" },
    ],
  },
  // What the scope draws and asks of the radio: set once, so folded away.
  { type: "header", title: "Band Scope Settings", style: "section", collapsed: true },
  {
    type: "field",
    fieldType: "number",
    key: "floor",
    label: "Floor (dB)",
    value: 0,
    description: "The spectrum's bottom edge, in dB above the noise the radio reports. Dragging the level strip sets it for the band you're on.",
  },
  {
    type: "field",
    fieldType: "select",
    key: "average",
    label: "Averaging",
    value: 40,
    options: choices([0, 20, 40, 60, 80, 95], (v) => (v ? `${v}%` : "Off")),
  },
  { type: "field", fieldType: "select", key: "fps", label: "Spectrum frames a second", value: 15, options: choices([5, 10, 15, 20, 30], String) },
  { type: "field", fieldType: "select", key: "rows", label: "Waterfall rows a second", value: 10, options: choices([2, 5, 10, 15, 20, 30], String) },
  {
    type: "field",
    fieldType: "select",
    key: "colors",
    label: "Colors",
    value: "standard",
    options: [
      { value: "standard", label: "Standard (purple to red, over black)" },
      { value: "primary-dark", label: "The theme's primary color, over dark" },
      { value: "primary-light", label: "The theme's primary color, over light" },
      { value: "secondary-dark", label: "The theme's secondary color, over dark" },
      { value: "secondary-light", label: "The theme's secondary color, over light" },
      { value: "tertiary-dark", label: "The theme's tertiary color, over dark" },
      { value: "tertiary-light", label: "The theme's tertiary color, over light" },
    ],
  },
  {
    type: "field",
    fieldType: "number",
    key: "waterfallRef",
    label: "Waterfall reference level (dB)",
    value: 0,
    description: "Higher brightens the waterfall on every band, lower darkens it; Alt-drag the waterfall's levels to adjust the band you're on by eye. The radio's own screen is left as it is.",
  },
  {
    type: "field",
    fieldType: "select",
    key: "speed",
    label: "Sweep speed",
    value: "radio",
    options: [
      { value: "radio", label: "The radio's" },
      { value: "slow", label: "Slow" },
      { value: "mid", label: "Medium" },
      { value: "fast", label: "Fast" },
    ],
  },
]

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** A number the form holds, which may have been stored as text; blank is none. */
function numberIn(value: JSONValue | undefined): number | undefined {
  if (value == null || value === "") return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

/** The pane's form values as settings, out-of-range ones brought in and unknown ones dropped. */
export function settingsFrom(config: Record<string, JSONValue>): Settings {
  const display = config.display === "spectrum" || config.display === "waterfall" ? config.display : "both"
  const speed = config.speed === "slow" || config.speed === "mid" || config.speed === "fast" ? config.speed : undefined
  return {
    display,
    floor: clamp(numberIn(config.floor) ?? defaultSettings.floor, -60, 60),
    average: clamp(numberIn(config.average) ?? defaultSettings.average, 0, 95),
    fps: clamp(numberIn(config.fps) ?? defaultSettings.fps, 1, 30),
    rows: clamp(numberIn(config.rows) ?? defaultSettings.rows, 1, 30),
    waterfallRef: clamp(numberIn(config.waterfallRef) ?? defaultSettings.waterfallRef, -30, 30),
    ...(speed ? { speed } : {}),
    // A checkbox may have been stored as text.
    spots: config.spots !== false && config.spots !== "false",
    notes: config.notes !== false && config.notes !== "false",
    age: [10, 30, 60].includes(numberIn(config.age) ?? 0) ? numberIn(config.age)! : defaultSettings.age,
    spotLevel: clamp(numberIn(config.spotLevel) ?? defaultSettings.spotLevel, -60, 120),
    plan: config.plan === "none" || config.plan === "edges" || config.plan === "all" ? config.plan : defaultSettings.plan,
    colors: colorsFrom(config),
    ...radioFrom(config),
    ...(typeof config.scope === "string" && config.scope ? { scope: config.scope } : {}),
  }
}

/**
 * The colours the form picks. A placement saved before there was one choice, with a theme's hue for
 * its waterfall, keeps that hue, over dark; one with the standard waterfall keeps the standard.
 */
function colorsFrom(config: Record<string, JSONValue>): ScopeColors {
  if (SCOPE_COLORS.includes(config.colors as ScopeColors)) return config.colors as ScopeColors
  const hue = config.waterfall
  return hue === "primary" || hue === "secondary" || hue === "tertiary" ? `${hue}-dark` : defaultSettings.colors
}

/**
 * The radio the form picks, as `readRadio` takes it: none for set A's, `B` for set B's, or a radio's
 * id. One picked from the station and then removed from it shows no radio rather than set A's.
 */
function radioFrom(config: Record<string, JSONValue>): { radio?: string } {
  const picked = config.radio
  if (picked === undefined || picked === null || picked === "A") return {}
  return { radio: typeof picked === "string" && picked ? picked : "-" }
}

/** The group of modes a scope's zoom, split and speed are kept for: both sidebands are one, as are the data modes. */
export function modeGroup(mode: string | null | undefined): string {
  const m = (mode ?? "").toUpperCase()
  if (!m) return "other"
  if (m.startsWith("CW")) return "cw"
  const data = ["DATA", "DIG", "RTTY", "FSK", "PKT", "FT", "PSK"]
  if (data.some((prefix) => m.startsWith(prefix)) || m.endsWith("-D")) return "data"
  if (m.includes("LSB") || m.includes("USB") || m === "SSB") return "ssb"
  if (m.startsWith("AM") || m === "SAM" || m === "DSB") return "am"
  if (m.startsWith("FM") || m === "NFM" || m === "WFM") return "fm"
  return "other"
}

/**
 * The band [hz] is in, or none off the bands: looked up in kHz alone, where `bandForFrequency` would
 * take 432 kHz for 432 MHz, and an NDB's levels or band plan would be 70 cm's.
 */
function bandAt(hz: number | null | undefined): string | undefined {
  if (hz == null) return undefined
  const band = bandForExactFrequencyInMHz(hz / 1000)
  return band && band !== "other" ? band : undefined
}

/**
 * The keys under which a receiver's drags are kept: its mode's group, and its band, `other` off the
 * bands. A second receiver's (a Sub's) are its own, led by its key, as it may listen on another
 * antenna; a lone radio's and a Main's are plain.
 */
export function viewKeys(radio: PanelRadioState): ViewKeys {
  const channel = radio.channel?.key && radio.channel.key !== "main" ? `${radio.channel.key}/` : ""
  return { mode: `${channel}${modeGroup(radio.mode)}`, band: `${channel}${bandAt(radio.frequencyHz) ?? "other"}` }
}

/** [key]'s entry in the pane's [table], as an object, or an empty one. */
function entryIn(config: Record<string, JSONValue>, table: "byMode" | "byBand", key: string): Record<string, JSONValue> {
  const all = config[table]
  const entry = all && typeof all === "object" && !Array.isArray(all) ? all[key] : undefined
  return entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {}
}

/** A kept number, brought within what the scene takes; a stored zero, or nothing, is none. */
function keptNumber(value: JSONValue | undefined, min: number, max: number): number | undefined {
  const number = numberIn(value)
  return number === undefined || number === 0 ? undefined : clamp(number, min, max)
}

/** The waterfall's reference on a receiver's band: the form's, moved by what an Alt-drag left there. */
function waterfallRefOn(settings: Settings, view: RadioView): number {
  return clamp(settings.waterfallRef + (view.waterfallShift ?? 0), -30, 30)
}

/** What the pane keeps for a receiver in [keys]' mode and on its band. */
export function viewFrom(config: Record<string, JSONValue>, keys: ViewKeys): RadioView {
  const mode = entryIn(config, "byMode", keys.mode),
    band = entryIn(config, "byBand", keys.band)
  const view: RadioView = {
    span: keptNumber(mode.span, 1, 100_000_000),
    split: keptNumber(mode.split, 0.1, 0.9),
    rows: keptNumber(mode.rows, 0.1, 60),
    floor: keptNumber(band.floor, -200, 200),
    range: keptNumber(band.range, 1, 200),
    waterfallShift: keptNumber(band.waterfallShift, -60, 60),
  }
  if (view.span !== undefined) view.span = Math.round(view.span)
  return Object.fromEntries(Object.entries(view).filter(([, value]) => value !== undefined))
}

/**
 * The pane's config with [change] made to [key]'s entry in [table], a value of undefined taking
 * that one out: the whole table, as an event's answer writes it.
 */
function keptConfig(
  config: Record<string, JSONValue>,
  table: "byMode" | "byBand",
  key: string,
  change: Record<string, number | undefined>,
): Record<string, JSONValue> {
  const all = config[table] && typeof config[table] === "object" && !Array.isArray(config[table]) ? (config[table] as Record<string, JSONValue>) : {}
  const entry: Record<string, JSONValue> = { ...entryIn(config, table, key) }
  for (const [name, value] of Object.entries(change)) {
    if (value === undefined) delete entry[name]
    else entry[name] = value
  }
  const rest = Object.fromEntries(Object.entries(all).filter(([name]) => name !== key))
  return { [table]: Object.keys(entry).length ? { ...rest, [key]: entry } : rest }
}

/** A sketch of the passband when the radio does not report its filter's edges. */
function passband(mode: string | null | undefined): [number, number] | null {
  if (!mode) return null
  if (mode.includes("LSB")) return [-2800, -100]
  if (mode.includes("USB") || mode.startsWith("DATA") || mode === "FT8" || mode === "FT4") return [100, 2800]
  if (mode.startsWith("CW")) return [-250, 250]
  if (mode === "AM" || mode === "FM") return [-3000, 3000]
  return null
}

function radioScene(
  radio: PanelRadioState | null,
  settings: Settings,
  view: RadioView,
  multiple: boolean,
  visible: boolean,
  compact: boolean,
  marks: Marks | undefined,
  palette: ScopePalette,
): PanelScene {
  const id = radio?.id ?? ""
  const prefix = multiple ? `${encodeURIComponent(id)}-` : ""
  const key = (name: string) => `${prefix}${name}`
  const event = (action: string) => `${action}:${encodeURIComponent(id)}`
  const title = radio?.channel?.label ?? radio?.name ?? "Radio"
  const hasFrequency = radio?.frequencyHz != null
  const band = hasFrequency ? (radio?.passband ? [radio.passband.lowHz, radio.passband.highHz] : passband(radio?.mode)) : null
  // With both receivers shown, each pane says whose it is.
  const heading = visible && compact
  const controls: PanelSceneControl[] = heading ? [{ id: key("heading"), label: title, kind: "nativeText" }] : []
  // No `tuneStep`: the app tunes on a click, at a step that follows the zoom. The event only
  // hears where a zoom, a split or a level drag ended, to keep it.
  const scope: PanelSceneControl & { scope?: string } = {
    id: key("spectrum"),
    label: multiple ? `${title} band scope` : "Band scope",
    kind: "bandScope",
    // A radio the form picked that is not there is named still: left unnamed, the scope would draw set A's.
    ...(radio?.id ? { radio: radio.id } : settings.radio ? { radio: settings.radio } : {}),
    // Through an SDR or a Flex (extension API 31), which follows the radio's dial while this is shown.
    ...(settings.scope ? { scope: settings.scope } : {}),
    opacity: visible ? 1 : 0,
    event: event("scope"),
    display: settings.display,
    ...(view.span ? { span: view.span } : {}),
    ...(view.split ? { split: view.split } : {}),
    ...(view.range ? { range: view.range } : {}),
    floor: view.floor ?? settings.floor,
    average: settings.average,
    fps: settings.fps,
    waterfallSpeed: view.rows ?? settings.rows,
    follow: 0.15,
    backgroundColor: palette.background,
    traceColor: palette.trace.line,
    fillColor: palette.trace.fill,
    fillColorBottom: palette.trace.fillBottom,
    gridColor: palette.grid,
    gridDashed: true,
    // The frequency axis, the strip a drag zooms on: with both parts, in a gap of its own between
    // them, since laid over the waterfall's head it hides the newest rows; with one, over the
    // picture, which keeps all its room. The levels lie over the picture down the right, styled alike.
    scale: {
      ...(settings.display === "both" ? {} : { over: "waterfall" as const }),
      gap: axisGap,
      background: palette.scale.background,
      borderTop: { color: palette.scale.border, width: 1 },
      borderBottom: { color: palette.scale.border, width: 1 },
      labels: { color: palette.scale.ink, size: 12, offset: 8 },
      ticks: { color: palette.scale.ink, width: 1, offset: 0, length: 5 },
    },
    levelScale: { over: true, side: "end" },
    // 30 dB from the waterfall's floor: in the standard colours the noise stays at the pane's
    // surface, a signal 10 dB over it purple to blue, 20 dB over it cyan to green.
    waterfallFloor: waterfallFloorDb - waterfallRefOn(settings, view),
    waterfallRange: 30,
    waterfallColors: palette.waterfall,
    // On the spectrum alone in CW, AM and FM: the signal being copied sits right on the dial, and a
    // line down the waterfall would cover its trail. In CW a thin one, beside a signal as narrow.
    center: !hasFrequency
      ? {}
      : ["cw", "am", "fm"].includes(modeGroup(radio?.mode))
        ? { spectrum: { color: palette.tuned.line, width: modeGroup(radio?.mode) === "cw" ? 2 : 4 } }
        : {
            spectrum: { color: palette.tuned.line, width: 4 },
            waterfall: { color: palette.tuned.line, width: 4 },
          },
    overlays: [
      ...(band ? [{ from: band[0], to: band[1], spectrum: { fill: palette.tuned.passband, color: palette.tuned.passbandEdge } }] : []),
      // The clarifiers, on the spectrum alone, as the dial's line in CW: where the radio listens in
      // the passband's colour, where it transmits in another. XIT last, so with one offset serving
      // both, the line that says it transmits there is the one seen.
      ...(hasFrequency && radio?.ritXit?.rit ? [{ at: radio.ritXit.ritHz, spectrum: { color: palette.tuned.passbandEdge, width: 2 } }] : []),
      ...(hasFrequency && radio?.ritXit?.xit ? [{ at: radio.ritXit.xitHz, spectrum: { color: palette.tuned.xit, width: 2 } }] : []),
    ],
    ...(marks?.annotations.length ? { annotations: marks.annotations } : {}),
    ...(marks?.layers.length ? { layers: marks.layers } : {}),
  }
  return {
    version: 1,
    width: 600,
    height: 24,
    values: {},
    layers: [],
    controls: [...controls, scope],
    // Both spectrum slots stay in the document, so a change of selection keeps
    // each one's history. A hidden slot asks for no sweeps and takes no space.
    layout: {
      column: [
        ...(heading ? [{ control: key("heading"), padding: 4 }] : []),
        {
          control: key("spectrum"),
          ...(visible ? { flex: 1 } : { height: 0 }),
        },
      ],
      ...(visible ? { flex: 1 } : { height: 0 }),
      crossAxisAlignment: "stretch",
    },
  }
}

/** Only a pair of receivers offers Both; anything else keeps the designated one's view. */
function receivers(radio: PanelRadioState | null, available: PanelRadioState[]): (PanelRadioState | null)[] {
  if (!radio?.id || !radio.deviceId) return [radio]
  const siblings = available.filter((candidate) => candidate.id && candidate.deviceId === radio.deviceId)
  if (siblings.length !== 2 || !siblings.some((candidate) => candidate.id === radio.id)) return [radio]
  const rank = (candidate: PanelRadioState) => (candidate.channel?.key === "main" ? 0 : candidate.channel?.key === "sub" ? 1 : 2)
  return siblings.map((candidate) => (candidate.id === radio.id ? radio : candidate)).sort((a, b) => rank(a) - rank(b))
}

export function scene(radio: PanelRadioState | null, options: SceneOptions = {}, available: PanelRadioState[] = []): PanelScene {
  const radios = receivers(radio, available)
  const multiple = radios.length === 2
  const selected =
    options.selection != null && ((multiple && options.selection === "both") || radios.some((candidate) => candidate?.id === options.selection))
      ? options.selection!
      : (radio?.id ?? "")
  const settings = { ...defaultSettings, ...options.settings }
  const palette = options.palette ?? scopePalette(instrumentColors, settings.colors)
  const panes = radios.map((receiver) =>
    radioScene(
      receiver,
      settings,
      options.views?.[receiver?.id ?? ""] ?? {},
      multiple,
      selected === "both" || selected === (receiver?.id ?? ""),
      selected === "both",
      options.marks?.[receiver?.id ?? ""],
      palette,
    ),
  )
  return {
    version: 1,
    width: 600,
    height: 24,
    values: {},
    ...(multiple ? { strings: { selection: selected } } : {}),
    layers: [],
    controls: [
      ...(multiple
        ? [
            {
              id: "radios",
              label: "Receiver",
              kind: "nativeSegmented" as const,
              value: "selection",
              event: "select",
              options: [
                ...radios.map((receiver) => ({
                  label: receiver!.channel?.label ?? receiver!.name ?? "Radio",
                  value: receiver!.id!,
                })),
                { label: "Both", value: "both" },
              ],
            },
          ]
        : []),
      ...panes.flatMap((pane) => pane.controls!),
    ],
    layout: {
      column: [...(multiple ? [{ control: "radios", padding: 4 }] : []), ...panes.map((pane) => pane.layout!)],
      crossAxisAlignment: "stretch",
    },
  }
}

/**
 * The sweep speed the form names, sent to [radio] where it differs from what this pane last sent
 * it: once when it first shows, then once per change of the form, so the radio's own knob is not
 * fought on every render.
 */
async function sendSettings(host: BandScopeHost, view: PanelView, radio: PanelRadioState | null, settings: Settings) {
  const spectrum = radio?.spectrum
  if (!radio?.id || !spectrum || spectrum.problem) return
  const sent = (view.sent[radio.id] ??= {})
  const change: Omit<PanelRadioSpectrumSet, "id"> = {}
  if (settings.speed && settings.speed !== sent.speed && spectrum.speeds.includes(settings.speed)) change.speed = settings.speed
  if (change.speed) {
    // Recorded only once the radio has it, or never will: a pane's first render comes before its
    // scope runs, answered `stopped`, and recorded then it would never be sent at all. One that
    // throws fails this render; either way the next render sends it again.
    // Drawn through an SDR or a Flex, the speed is that scope's to change, not the radio's own scope's.
    const result = await host.setRadioSpectrum({ ...change, id: radio.id, selection: radio.id, ...(settings.scope ? { scope: settings.scope } : {}) })
    if (!result.accepted && result.reason !== "invalid" && result.reason !== "unsupported") return
  }
  sent.speed = settings.speed
}

/** The width a receiver's sweep shows unzoomed, in Hz: its edges, or twice its span either side of the dial. */
function sweepWidth(radio: PanelRadioState): number | undefined {
  const sp = radio.spectrum
  if (sp?.lowHz != null && sp.highHz != null && sp.highHz > sp.lowHz) return sp.highHz - sp.lowHz
  return sp?.spanHz ? sp.spanHz * 2 : undefined
}

/** The axis's depth, between the parts or over the picture, as `radioScene` draws it. */
const axisGap = 26

/** Room at the spectrum's top for the dial's own label. */
const dialLabel = 26
/**
 * Where the app puts the noise on a spectrum that follows it — `NoiseFloor.belowNoiseDb` up a
 * display 80 dB tall — which the level strip's floor and range then shift and stretch: what places
 * the spots' level up the spectrum, and so the room over it for their lanes. A radio left to its own
 * scale puts the noise where it will, and the count is a guess there.
 */
const noiseOverFloorDb = 10,
  displayRangeDb = 80

/**
 * How much higher than that guess the noise is allowed to sit when the spots' lanes are counted:
 * counted at the guess, a noise drawn higher stacks the top lanes into the dial's label.
 */
const noiseSlackDb = 10

/**
 * The waterfall's floor over the spectrum's at a waterfall reference of 0: 5 dB under the noise,
 * matched by eye to an IC-705's own waterfall. The reference lowers it, never the radio's REF.
 */
const waterfallFloorDb = 5

/** Rows of the band plan's labels at the picture's top: the modes', then the windows' and the markers'. */
const planRows: Record<PlanDetail, number> = { none: 0, edges: 0, modes: 2, all: 3 }

/**
 * The band's annotations and the spots on [radio]'s band, laid out at the width its scope shows
 * across a pane [width] pixels wide and [height] tall: the plan's labels along the picture's top,
 * and the spots and the band's `general` annotations up the spectrum from the settings' level over
 * the noise, or down the waterfall from under the axis and the plan where the pane shows no
 * spectrum. The annotations are those for the station of the operation the panel was rendered for.
 */
async function marksFor(
  ctx: HookContext,
  radio: PanelRadioState,
  settings: Settings,
  view: RadioView,
  nowMillis: number,
  { width, height, fontFamily, palette }: { width: number; height: number; fontFamily?: string; palette: ScopePalette },
): Promise<{ marks: Marks; spots: ScopeSpot[] }> {
  const none = { marks: { annotations: [], layers: [] }, spots: [] }
  const shownHz = view.span ?? sweepWidth(radio)
  if (radio.frequencyHz == null || !shownHz || width <= 0) return none
  const band = bandAt(radio.frequencyHz)
  if (!band) return none
  const part = settings.display === "waterfall" ? "waterfall" : "spectrum"
  const hzPerPx = shownHz / width
  const said = (await ctx.getBandAnnotations?.({ band })) ?? []
  // Whatever the sweep takes in, and the band's own edges: the operator pans and zooms natively,
  // and the panel hears where only once a gesture ends, so drawn about the dial alone, an edge the
  // picture was panned to would be missing.
  const dial = radio.frequencyHz,
    reach = Math.max(shownHz, sweepWidth(radio) ?? 0)
  const edges = said.filter((a) => a.type === "edge").flatMap((a) => [a.fromHz, a.toHz ?? a.fromHz])
  const sweep = radio.spectrum?.lowHz != null && radio.spectrum.highHz != null ? [radio.spectrum.lowHz, radio.spectrum.highHz] : [dial, dial]
  const plan = planLayers(said, settings.plan, {
    hzPerPx,
    top: part === "spectrum" ? "spectrum" : `waterfall+${axisGap}px`,
    rows: planRows[settings.plan],
    window: [Math.min(...edges, dial - reach, sweep[0]), Math.max(...edges, dial + reach, sweep[1])],
    most: 64,
    height,
    palette,
  })
  const board = settings.spots ? ((await ctx.getSpots?.({ filter: "sources", band, maxAgeMinutes: settings.age })) ?? []) : []
  const spots = [...(settings.notes ? noteSpots(said) : []), ...scopeSpots(board, nowMillis)]
  if (!spots.length) return { marks: { annotations: [], layers: plan }, spots: [] }
  const labels = planRows[settings.plan] * planRow
  // With both parts the axis sits between them, over neither; with one, it lies over its edge, and
  // with no spectrum the plan's labels hang under it.
  const clear = settings.display === "both" ? 0 : axisGap + (part === "waterfall" ? labels : 0)
  const spectrumHeight = settings.display === "both" ? (height - axisGap) * (view.split ?? 0.4) : height
  // From the spots' level up to just under the dial's label, or the plan's, with the noise taken
  // to sit higher than the guess.
  const floor = view.floor ?? settings.floor
  const spotsUp = Math.min(1, Math.max(0, (noiseOverFloorDb + noiseSlackDb - floor + settings.spotLevel) / (view.range ?? displayRangeDb)))
  const room = part === "spectrum" ? spectrumHeight * (1 - spotsUp) - Math.max(dialLabel, labels) : height - clear
  const { annotations, layers } = spotMarks(spots, {
    hzPerPx,
    lanes: Math.max(1, Math.floor((room - 4) / laneHeight)),
    part,
    clear,
    layers: 1024 - plan.length,
    ...(part === "spectrum" ? { from: `noise${settings.spotLevel < 0 ? "-" : "+"}${Math.abs(settings.spotLevel)}db` } : {}),
    maxAgeMinutes: settings.age,
    ...(fontFamily ? { fontFamily } : {}),
    event: `spot:${encodeURIComponent(radio.id ?? "")}`,
    palette,
  })
  return { marks: { annotations, layers: [...plan, ...layers] }, spots }
}

/**
 * The radio alone to [spot], in the spot's mode where [inItsMode] and the radio has one for it: said
 * even when the radio is in it already, since a frequency sent alone takes the band plan's mode. A
 * refusal is the host's to report, not a success.
 */
async function tuneAlone(host: BandScopeHost, id: string, spot: ScopeSpot, inItsMode: boolean) {
  const radio = await host.readRadio(id)
  if (!radio?.id) throw new Error("The radio is not connected")
  const mode = inItsMode ? radioModeFor(spot.mode, spot.khz, radio.modes ?? []) : undefined
  const result = await host.setRadio({ id: radio.id, frequencyHz: Math.round(spot.khz * 1000), ...(mode ? { mode } : {}) })
  if (!result.accepted) throw new Error(`The radio did not take it${result.reason ? ` (${result.reason})` : ""}`)
  return { values: {} }
}

export function createBandScope(host: BandScopeHost): PanelHook {
  const views = new Map<string, PanelView>()
  const viewFor = (instanceId = "") => {
    let view = views.get(instanceId)
    if (!view) {
      view = { endpoints: new Set(), keys: {}, sent: {}, spots: {} }
      views.set(instanceId, view)
    }
    return view
  }
  return {
    async getPanels() {
      return [
        {
          key: "band-scope",
          title: "Band Scope",
          description: "A radio's spectrum (or panadapter) and waterfall",
          icon: "waveform",
          multiple: true,
          on: ["tick:2", "spots"],
          form,
          // The zoom, split and waterfall speed dragged in each mode, and the levels on each band.
          config: ["byMode", "byBand"],
        },
      ]
    },
    async render(args, ctx): Promise<PanelContent> {
      const settings = settingsFrom(args.config)
      const radio = await host.readRadio(settings.radio, settings.scope ? { scope: settings.scope } : undefined)
      // Through another scope, the pane is that one receiver's: it follows one dial.
      const available = radio?.deviceId && !settings.scope ? await host.listRadios() : []
      const view = viewFor(args.instanceId)
      if (view.defaultId !== radio?.id) {
        view.defaultId = radio?.id
        view.selection = radio?.id ?? undefined
      }
      const shown = receivers(radio, available)
      view.endpoints = new Set(shown.map((receiver) => receiver?.id ?? ""))
      // Each receiver drawn as the operator left it in its mode and on its band.
      const views: Record<string, RadioView> = {}
      view.keys = {}
      for (const receiver of shown) {
        if (!receiver?.id) continue
        view.keys[receiver.id] = viewKeys(receiver)
        views[receiver.id] = viewFrom(args.config, view.keys[receiver.id])
      }
      for (const receiver of shown) await sendSettings(host, view, receiver, settings)
      // Only the receivers shown; each of two shown together has half the pane, under the picker.
      // The selection as the scene reads it: one no longer shown falls back to the radio's own.
      const selected =
        (view.selection === "both" && shown.length === 2) || shown.some((receiver) => receiver?.id === view.selection) ? view.selection : radio?.id
      const visible = shown.filter((receiver) => selected === "both" || receiver?.id === selected)
      const palette = scopePalette(args.environment?.colors ?? instrumentColors, settings.colors)
      const marks: Record<string, Marks> = {}
      // Filled whole, then swapped in: a click arriving while a receiver's spots are still being
      // fetched finds the table the last render drew, not an empty one.
      const spots: typeof view.spots = {}
      if (args.environment) {
        const width = args.environment.width
        // Calls in the app's call face, as the Spots Panel shows them.
        const fontFamily = args.environment.typography.mono.fontFamily ?? undefined
        const height = (args.environment.height - (shown.length === 2 ? 40 : 0)) / Math.max(1, visible.length)
        for (const receiver of visible) {
          if (!receiver?.id) continue
          const found = await marksFor(ctx, receiver, settings, views[receiver.id] ?? {}, args.clock?.nowMillis ?? Date.now(), {
            width,
            height,
            fontFamily,
            palette,
          })
          marks[receiver.id] = found.marks
          const byId = new Map(found.spots.map((spot) => [spotId(spot), spot]))
          spots[receiver.id] = new Map(found.marks.annotations.map((a) => [a.id, byId.get(a.id)!]))
        }
      }
      view.spots = spots
      return { kind: "scene", scene: scene(radio, { selection: view.selection, views, settings, marks, palette }, available) }
    },
    async onEvent(args) {
      const { action, value, text } = args.event
      const view = viewFor(args.instanceId)
      if (action === "select") {
        if (text && (view.endpoints.has(text) || (text === "both" && view.endpoints.size === 2))) view.selection = text
        return { values: {} }
      }
      const separator = action.indexOf(":")
      if (separator < 0) return { values: {} }
      const command = action.slice(0, separator)
      let id: string
      try {
        id = decodeURIComponent(action.slice(separator + 1))
      } catch {
        return { values: {} }
      }
      if (!view.endpoints.has(id)) return { values: {} }
      if (command === "spot") {
        const spot = args.event.annotation ? view.spots[id]?.get(args.event.annotation) : undefined
        if (!spot) return { values: {} }
        // Nothing to log at a note: the radio alone, to where it is, its mode the app's to pick.
        if (spot.note) return await tuneAlone(host, id, spot, false)
        // As a Spots Panel tap: the station into this operation's logging fields, which move the
        // radio there too. With no such operation open, the radio alone.
        const operationUuid = typeof args.operation?.uuid === "string" ? args.operation.uuid : undefined
        const { accepted } = await host.suggestQso({ qso: suggestionFor(spot), operationUuid })
        if (accepted) return { values: {} }
        return await tuneAlone(host, id, spot, true)
      }
      if (command === "scope") {
        // Kept with the pane, and so across sessions: the zoom, the split and the waterfall's speed
        // for the receiver's mode, its levels for its band. A pan is not kept: the radio will have
        // moved by the time it is drawn again.
        // 0 for any of them is a double click, on the scale or the level strip: the whole sweep,
        // or the pane's settings, back. The rest are kept within what the scene takes, the app's
        // own limits for a drag: kept narrower, the picture would snap back under the operator's hand.
        // Written once, where a drag ends: a stream of them would write the pane's config on every move.
        const { gesture } = args.event
        if (args.event.phase !== "commit" || typeof value !== "number" || !Number.isFinite(value)) return { values: {} }
        const kept = ["zoom", "split", "speed", "floor", "range", "waterfallFloor"]
        if (!gesture || !kept.includes(gesture)) return { values: {} }
        // Kept for the mode and band the receiver is in now: a drag just after a change of either
        // comes before the render that would show it, and would be kept for the ones it left.
        const settings = settingsFrom(args.config)
        const now = await host.readRadio(id, settings.scope ? { scope: settings.scope } : undefined)
        const keys = now?.id === id ? viewKeys(now) : view.keys[id]
        if (!keys) return { values: {} }
        const byMode = (change: Record<string, number | undefined>) => ({ values: {}, config: keptConfig(args.config, "byMode", keys.mode, change) })
        const byBand = (change: Record<string, number | undefined>) => ({ values: {}, config: keptConfig(args.config, "byBand", keys.band, change) })
        if (gesture === "zoom") return byMode({ span: value > 0 ? Math.round(value) : undefined })
        if (gesture === "split") return byMode({ split: value > 0 ? clamp(value, 0.1, 0.9) : undefined })
        if (gesture === "speed") return byMode({ rows: value > 0 ? clamp(value, 0.1, 60) : undefined })
        // A double click on the strip gives back the form's levels, the waterfall's reference with them.
        if (gesture === "floor") return byBand(value !== 0 ? { floor: clamp(value, -200, 200) } : { floor: undefined, waterfallShift: undefined })
        if (gesture === "range") return byBand({ range: value > 0 ? clamp(value, 1, 200) : undefined })
        // An Alt-drag of the waterfall's levels: the band's own step from the form's reference, so a
        // change of the form still moves every band.
        const ref = clamp(Math.round((waterfallFloorDb - value) * 10) / 10, -30, 30)
        const shift = Math.round((ref - settings.waterfallRef) * 10) / 10
        return byBand({ waterfallShift: shift !== 0 ? shift : undefined })
      }
      return { values: {} }
    },
  }
}
