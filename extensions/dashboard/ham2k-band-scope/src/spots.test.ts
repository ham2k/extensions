// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import { test } from "node:test"
import assert from "node:assert/strict"
import type {
  BoardSpot,
  GetSpotsOptions,
  HeldBandAnnotation,
  HookContext,
  PanelEnvironment,
  PanelRadioSet,
  PanelRadioState,
  PanelRenderArgs,
  PanelScene,
  PanelSceneEvent,
  SuggestedQso,
} from "@ham2k/extension-sdk"
import { annotationsFor } from "../../../spots/ham2k-band-plan/src/plan.ts"
import { createBandScope, type BandScopeHost } from "./band-scope.ts"
import { contrast } from "@ham2k/lib-panel-themes"
import { instrumentColors, scopePalette } from "./palette.ts"
import { laneHeight, noteSpots, scopeSpots, spotMarks, type ScopeSpot } from "./spots.ts"

const palette = scopePalette(instrumentColors)

const now = 1_800_000_000_000

/** 14.000–14.100 MHz across a 1000 px pane: 100 Hz a pixel. */
const radio: PanelRadioState = {
  id: "k4",
  name: "K4",
  status: "connected",
  stale: false,
  problem: null,
  frequencyHz: 14050000,
  mode: "CW",
  modes: ["CW", "USB", "LSB", "DATA-USB"],
  powerWatts: 10,
  transmitting: false,
  meters: {},
  canTune: true,
  spectrum: {
    problem: null,
    mode: "fixed",
    spanHz: 50000,
    lowHz: 14000000,
    highHz: 14100000,
    refLevelDb: 0,
    speed: "mid",
    spansHz: [50000],
    refMinDb: -30,
    refMaxDb: 30,
    refStepDb: 1,
    modes: ["fixed"],
    speeds: ["mid"],
  },
}

const typography = { fontFamily: "RobotoMono", fontFamilyFallback: [], fontSize: 14, scaledFontSize: 14, fontWeight: 400, lineHeight: 1.2, letterSpacing: 0 }
/** A light theme, so a scope drawn in the instrument's own dark colours shows up as wrong. */
const theme = {
  ...instrumentColors,
  surface: "#FFFBFE",
  onSurface: "#1C1B1F",
  primary: "#6750A4",
  secondary: "#625B71",
  tertiary: "#7D5260",
}
const environment = {
  version: 1,
  width: 1000,
  height: 400,
  safeInsets: { left: 0, top: 0, right: 0, bottom: 0 },
  brightness: "dark",
  colors: theme,
  typography: { body: typography, label: typography, title: typography, display: typography, mono: typography },
  locale: "en",
  textDirection: "ltr",
  devicePixelRatio: 2,
  reducedMotion: false,
  highContrast: false,
} as unknown as PanelEnvironment

function spot(call: string, khz: number, extra: Partial<BoardSpot> & { ageMinutes?: number; source?: string } = {}): BoardSpot {
  const { ageMinutes = 1, source = "pota", ...rest } = extra
  return { their: { call }, freq: khz, band: "20m", spot: { timeInMillis: now - ageMinutes * 60000, source }, ...rest }
}

/** 20 m's plan as the host hands it over. */
const plan20 = (): HeldBandAnnotation[] => annotationsFor("20m").map((a) => ({ ...a, band: "20m", importance: a.importance ?? "primary", source: "band-plan" }))

function note(key: string, fromHz: number, extra: Partial<HeldBandAnnotation> = {}): HeldBandAnnotation {
  return { type: "general", key, fromHz, band: "20m", importance: "primary", source: "user", ...extra }
}

function harness(board: BoardSpot[], said: HeldBandAnnotation[] = plan20()) {
  const asked: GetSpotsOptions[] = [],
    askedAbout: { band: string; station?: string }[] = [],
    suggested: SuggestedQso[] = [],
    tuned: PanelRadioSet[] = []
  let accepts = true
  let fetched: Promise<void> | undefined
  const host: BandScopeHost = {
    readRadio: async () => radio,
    listRadios: async () => [radio],
    setRadioSpectrum: async () => ({ accepted: true, state: radio }),
    setRadio: async (args) => (tuned.push(args), { accepted: true, state: radio }),
    suggestQso: async ({ qso }) => (suggested.push(qso), { accepted: accepts }),
  }
  const ctx = {
    online: false,
    getSpots: async (options?: GetSpotsOptions) => (asked.push(options ?? {}), await fetched, board),
    getBandAnnotations: async (options: { band: string; station?: string }) => (askedAbout.push(options), said),
  } as unknown as HookContext
  const hook = createBandScope(host)
  const args = (config: PanelRenderArgs["config"] = {}): PanelRenderArgs => ({
    instanceId: "one",
    panelKey: "band-scope",
    operation: { uuid: "op-1" },
    qsoCount: 0,
    config,
    reason: "initial",
    environment,
    clock: { nowMillis: now, realNowMillis: now },
  })
  // What the pane keeps, as the app does: an event's answer writes it, and every render and event after reads it.
  const kept: PanelRenderArgs["config"] = {}
  const render = async (config: PanelRenderArgs["config"] = {}) => {
    const content = await hook.render(args({ ...kept, ...config }), ctx)
    assert.equal(content.kind, "scene")
    return (content as { scene: PanelScene }).scene.controls!.find((c) => c.id === "spectrum")!
  }
  const event = async (event: Partial<PanelSceneEvent>) => {
    const answer = await hook.onEvent!({ ...args(kept), event: { controlId: "spectrum", phase: "commit", sequence: 1, action: "", ...event } }, ctx)
    Object.assign(kept, answer.config)
    return answer
  }
  /** Holds every fetch of the spots until the function returned is called. */
  const hold = () => {
    let release = () => {}
    fetched = new Promise((resolve) => (release = resolve))
    return () => ((fetched = undefined), release())
  }
  return { render, event, asked, askedAbout, suggested, tuned, refuse: () => (accepts = false), hold }
}

const offsets = (scope: { annotations?: { id: string; offset?: unknown }[] }) => Object.fromEntries((scope.annotations ?? []).map((a) => [a.id, a.offset]))

test("spots too close to read apart go to separate lanes, and a zoom that spreads them lays them out again", async () => {
  // 300 Hz apart is 3 px at the whole sweep: one box would hide the other.
  const { render, event } = harness([spot("K1ABC", 14030.0), spot("W2XYZ", 14030.3)])
  // The band plan's labels take the spectrum's top, leaving a pane this short one lane.
  let scope = await render({ plan: "none" })
  const wide = offsets(scope)
  assert.notEqual(wide["spot:K1ABC"], wide["spot:W2XYZ"], "overlapping boxes must not share a lane")
  // Each box has its leader from the spectrum's foot, so a box in a far lane still points at its frequency.
  assert.deepEqual(
    scope.layers?.filter((l) => l.id.startsWith("leader:")).map((l) => l.x),
    ["freq:14030000", "freq:14030300"],
  )

  // Zoomed to 5 kHz across the pane, 300 Hz is 60 px: room for both beside the axis. The app
  // zooms natively, so without laying out again on the zoom's commit they would stay apart.
  await event({ action: "scope:k4", gesture: "zoom", value: 5000 })
  scope = await render({ plan: "none" })
  const narrow = offsets(scope)
  assert.equal(narrow["spot:K1ABC"], narrow["spot:W2XYZ"])
})

test("FT8 and FT4 spots draw no passband bar: they all share the band's window", () => {
  const spots: ScopeSpot[] = [
    { call: "K1FT8", khz: 14074, mode: "FT8", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
    { call: "K1FT4", khz: 14080, mode: "FT4", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
    { call: "K1JS8", khz: 14078, mode: "JS8", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
  ]
  const ids = spotMarks(spots, { hzPerPx: 100, lanes: 3, part: "spectrum", clear: 0, maxAgeMinutes: 30, event: "spot:k4", palette }).layers.map((l) => l.id)
  assert.deepEqual(
    ids.filter((id) => id.startsWith("passband:")),
    ["passband:K1JS8"],
    "only the modes whose spots share one window lose their bar",
  )
  assert.ok(ids.includes("leader:K1FT8") && ids.includes("dot:K1FT4"), "the spot itself is still marked")
})

test("the spots' lanes take the room from their level up to the dial's label, wherever the level strip puts it", async () => {
  // Eight within 400 Hz: at the whole sweep each wants a lane of its own.
  const { render, event } = harness(Array.from({ length: 8 }, (_, i) => spot(`K${i}ABC`, 14030 + i * 0.05)))
  const lanes = async () => new Set((await render({ plan: "none" })).annotations!.filter((a) => !a.collapsed).map((a) => a.offset)).size
  const before = await lanes()
  // The floor raised 20 dB moves the noise, and the spots over it, 20 dB down the display: counted as
  // half the spectrum whatever the strip says, the room it opens would go unused.
  await event({ action: "scope:k4", gesture: "floor", value: 20 })
  const lowered = await lanes()
  assert.ok(lowered > before, `${lowered} lanes after lowering the spots, ${before} before`)
  // Twice the range squeezes the same dB into half the height: the spots' level comes down again.
  await event({ action: "scope:k4", gesture: "floor", value: 0 })
  await event({ action: "scope:k4", gesture: "range", value: 160 })
  assert.ok((await lanes()) > before)
})

test("a crowd of spots stays under the dial's label though the noise is drawn 10 dB higher than guessed", async () => {
  // Counted with the noise where the app usually draws it, a radio whose noise sits higher stacks the
  // top lanes into the tuned frequency's label.
  const { render } = harness(Array.from({ length: 40 }, (_, i) => spot(`K${i}AB`, 14030 + i * 0.02)))
  // At the noise itself, so the spectrum has room for several lanes.
  const scope = await render({ plan: "none", spotLevel: 0 })
  const top = Math.max(...scope.annotations!.filter((a) => !a.collapsed).map((a) => a.offset as number)) + laneHeight - 3
  const spectrum = (environment.height - 26) * 0.4
  const spotsAt = ((10 + 10 - (scope.floor as number)) / 80) * spectrum
  assert.ok(spectrum - (spotsAt + top) >= 26, `the top lane ends ${spectrum - (spotsAt + top)} px under the spectrum's top`)
})

test("spots stand where the settings put them over the noise, 30 dB by default, on any radio's scale; on the waterfall only where there is no spectrum", async () => {
  const { render } = harness([spot("K1ABC", 14030)])
  const scope = await render()
  const both = scope.annotations![0]
  // Measured from the noise, not in pixels: a radio's floor and range move the picture under it.
  assert.deepEqual([both.part, both.y, both.offset], ["spectrum", "noise+30db", 4])
  // Its leader rises from the spectrum's foot, through its signal, to the box.
  const leader = scope.layers!.find((l) => l.id === "leader:K1ABC")!
  assert.deepEqual([leader.y, leader.y2], ["spectrum:bottom+0px", "noise+30db-4px"])
  // Under the noise when negative: the coordinate must say so, or the boxes would stand as far over it.
  const low = await render({ spotLevel: -10 })
  assert.equal(low.annotations![0].y, "noise-10db")
  assert.equal(low.layers!.find((l) => l.id === "leader:K1ABC")!.y2, "noise-10db-4px")
  assert.equal((await render({ spotLevel: "lots" })).annotations![0].y, "noise+30db", "an unreadable height keeps the default")
  const alone = (await render({ display: "spectrum" })).annotations![0]
  assert.deepEqual([alone.part, alone.y], ["spectrum", "noise+30db"])
  const falls = (await render({ display: "waterfall" })).annotations![0]
  assert.equal(falls.part, "waterfall", "a part not shown draws nothing on it")
  assert.equal(falls.y, undefined)
  assert.ok((falls.offset as number) > 26, "clear of the axis over the waterfall's head")
})

test("on the axis, a dot marks each spot's frequency and a bar the stretch its mode will be heard over", () => {
  const spots: ScopeSpot[] = [
    { call: "K1SSB", khz: 7200, mode: "SSB", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
    { call: "K1USB", khz: 14250, mode: "SSB", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
    { call: "K1CW", khz: 14030, mode: "CW", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
    { call: "K1ANY", khz: 14060, refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
  ]
  const { layers } = spotMarks(spots, { hzPerPx: 100, lanes: 3, part: "spectrum", clear: 0, maxAgeMinutes: 30, event: "spot:k4", palette })
  const byId = (id: string) => layers.find((l) => l.id === id)
  // SSB is lower sideband on 40 m and upper on 20 m: the bar is where to listen, not the dial alone.
  assert.deepEqual([byId("passband:K1SSB")?.x, byId("passband:K1SSB")?.x2], ["freq:7197200", "freq:7200000"])
  assert.deepEqual([byId("passband:K1USB")?.x, byId("passband:K1USB")?.x2], ["freq:14250000", "freq:14252800"])
  assert.deepEqual([byId("passband:K1CW")?.x, byId("passband:K1CW")?.x2], ["freq:14029875", "freq:14030125"])
  assert.equal(byId("passband:K1ANY"), undefined, "a spot naming no mode has no stretch to show")
  // The dot is the same size at any zoom, centred on the axis line where the leader starts.
  assert.deepEqual(
    [byId("dot:K1ANY")?.x, byId("dot:K1ANY")?.x2, byId("dot:K1ANY")?.y, byId("dot:K1ANY")?.y2],
    ["freq:14060000-3px", "freq:14060000+3px", "spectrum:bottom-3px", "spectrum:bottom+3px"],
  )
  assert.equal(byId("leader:K1ANY")?.width, 3)
})

test("a spot's box is the scope's own background, see-through, underlined in its colour rather than boxed in", () => {
  const spots: ScopeSpot[] = [{ call: "K1ABC", khz: 14030, refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: true }]
  const [box] = spotMarks(spots, { hzPerPx: 100, lanes: 1, part: "spectrum", clear: 0, maxAgeMinutes: 30, event: "spot:k4", palette }).annotations
  assert.equal((box.background as string).slice(3).toLowerCase(), palette.background.slice(1).toLowerCase())
  assert.ok(parseInt((box.background as string).slice(1, 3), 16) < 255, "the signals under it still show")
  assert.deepEqual([box.borderEdges, box.borderWidth, (box.borderColor as string).slice(3)], ["near", 1, (box.color as string).slice(3)])
})

// A worked station dropped first leaves a gap on the band where the operator tunes to it again to
// see who it was; kept, struck through, it says so at a glance.
test("when the lanes run out, something new keeps its place, then the newest, a worked one among them struck through", () => {
  const spots: ScopeSpot[] = [
    { call: "W1OLD", khz: 14030, refs: [], ageMinutes: 2, worked: true, isSelf: false, fresh: false },
    { call: "K9NEW", khz: 14030.1, refs: [], ageMinutes: 25, worked: false, isSelf: false, fresh: true },
    { call: "N0MID", khz: 14030.2, refs: [], ageMinutes: 5, worked: false, isSelf: false, fresh: false },
  ]
  const marks = spotMarks(spots, { hzPerPx: 100, lanes: 2, part: "spectrum", clear: 0, maxAgeMinutes: 30, event: "spot:k4", palette })
  const shown = marks.annotations.filter((a) => !a.collapsed)
  assert.deepEqual(shown.map((a) => a.id), ["spot:K9NEW", "spot:W1OLD"], "a new one first, then the newest, worked or not")
  assert.deepEqual(
    shown.map((a) => (a as { strikethrough?: boolean }).strikethrough ?? false),
    [false, true],
  )
})

test("a spot with no room for its label keeps its leader, dot and bar, its label collapsed to a line under the others", () => {
  const spots: ScopeSpot[] = [
    { call: "K9NEW", khz: 14030, refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: true, mode: "CW" },
    { call: "W1OLD", khz: 14030.1, refs: [], ageMinutes: 2, worked: true, isSelf: false, fresh: false, mode: "CW" },
  ]
  const { annotations, layers } = spotMarks(spots, {
    hzPerPx: 100,
    lanes: 1,
    part: "spectrum",
    clear: 0,
    from: "noise+10db",
    maxAgeMinutes: 30,
    event: "spot:k4",
    palette,
  })
  const [shown, hidden] = annotations
  assert.equal(shown.collapsed, undefined)
  // The first lane's border is 4 pixels up from the noise line; the hidden one's line 3 nearer the
  // foot, where its leader ends, and its label there whole while the pointer is on it.
  assert.deepEqual([hidden.id, hidden.collapsed, hidden.offset, hidden.event], ["spot:W1OLD", true, 1, "spot:k4"])
  const ids = layers.map((l) => l.id)
  for (const id of ["passband:W1OLD", "leader:W1OLD", "dot:W1OLD"]) assert.ok(ids.includes(id), `${id}: dropped whole, a crowded band looks empty`)
  assert.equal(layers.find((l) => l.id === "leader:W1OLD")!.y2, "noise+10db-1px")
})

test("spots stop where the layers a band scope takes run out, the best kept", () => {
  const spots: ScopeSpot[] = Array.from({ length: 10 }, (_, i) => ({
    call: `K${i}AA`,
    khz: 14000 + i * 10,
    refs: [],
    ageMinutes: i,
    worked: false,
    isSelf: false,
    fresh: false,
  }))
  const { layers } = spotMarks(spots, { hzPerPx: 100, lanes: 1, part: "spectrum", clear: 0, layers: 7, maxAgeMinutes: 30, event: "spot:k4", palette })
  assert.ok(layers.length <= 7)
  assert.ok(layers.some((l) => l.id === "dot:K0AA") && !layers.some((l) => l.id === "dot:K9AA"), "the newest first")
})

test("a spot whose bar no longer fits does not keep out a later one that needs none", () => {
  const spots: ScopeSpot[] = [
    { call: "K1CW", khz: 14030, mode: "CW", refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false },
    { call: "K2CW", khz: 14040, mode: "CW", refs: [], ageMinutes: 1, worked: false, isSelf: false, fresh: false },
    { call: "K3FT8", khz: 14074, mode: "FT8", refs: [], ageMinutes: 2, worked: false, isSelf: false, fresh: false },
  ]
  const ids = spotMarks(spots, { hzPerPx: 100, lanes: 3, part: "spectrum", clear: 0, layers: 5, maxAgeMinutes: 30, event: "spot:k4", palette }).layers.map((l) => l.id)
  assert.ok(!ids.includes("dot:K2CW") && ids.includes("dot:K3FT8"), `K2CW's three layers do not fit; K3FT8's two do: ${ids}`)
})

test("spots take the Spots panel's colors: the theme's important one for something new or a multiplier", () => {
  const annotated = (notices: string[]) => ({ annotations: { worked: false, isSelf: false, notices } })
  const spots = scopeSpots(
    [
      spot("K1BND", 14010, annotated(["newBand"])),
      spot("K1MLT", 14020, annotated(["newMult", "newBand"])),
      spot("K1DXC", 14030, annotated(["newDXCC"])),
      spot("K1PLN", 14040),
      spot("K1PRK", 14050, annotated(["chase:pota:newRef:alert"])),
      spot("K1QUT", 14060, annotated(["chase:pota:newRef"])),
    ],
    now,
  )
  const ink = Object.fromEntries(
    spotMarks(spots, { hzPerPx: 100, lanes: 3, part: "spectrum", clear: 0, maxAgeMinutes: 30, event: "spot:k4", palette }).annotations.map((a) => [
      a.id,
      (a.color as string).slice(3),
    ]),
  )
  assert.equal(ink["spot:K1BND"], instrumentColors.important.slice(1))
  assert.equal(ink["spot:K1MLT"], instrumentColors.important.slice(1))
  // A new DXCC is about the call being typed: on a whole band it would light up most spots.
  assert.equal(ink["spot:K1DXC"], ink["spot:K1PLN"])
  // A chasing program's verdict the operator is alerted to marks the call in the Spots panel; one
  // they are not, only orders the Chasing view.
  assert.equal(ink["spot:K1PRK"], instrumentColors.important.slice(1))
  assert.equal(ink["spot:K1QUT"], ink["spot:K1PLN"])
  assert.deepEqual(
    spots.map((s) => s.fresh),
    [true, true, false, false, true, false],
  )
})

test("the scope draws the standard colors over black whatever the theme, or a theme's hue over the dark or light the form picks", async () => {
  const { render } = harness([])
  const scope = await render()
  assert.deepEqual([scope.backgroundColor, scope.traceColor], ["#000000", "#2EC5F0"], "the light theme's surface is not the scope's")
  // The quietest stops stay near the ground, so the noise floor is black, not a purple speckle.
  const standard = scope.waterfallColors!
  assert.deepEqual([standard[0], standard.slice(2)], ["#000000", ["#4B0082", "#0000FF", "#00C8FF", "#00FF60", "#FFFF00", "#FF2000"]])
  // Over light, a light theme's hue reads as it is; over dark, it is lightened until it does.
  const light = await render({ colors: "secondary-light" })
  assert.deepEqual([light.backgroundColor, light.traceColor, light.waterfallColors![0], light.waterfallColors![4]], ["#ffffff", theme.secondary, "#ffffff", theme.secondary])
  const dark = await render({ colors: "tertiary-dark" })
  assert.equal(dark.backgroundColor, "#000000")
  assert.notEqual(dark.traceColor, theme.tertiary)
  assert.ok(contrast(dark.traceColor!, "#000000") >= 4.5, "the deep rose lightened to read on black")
  assert.deepEqual((await render({ colors: "sepia" })).waterfallColors, standard, "a style it does not know is the standard one")
  // A placement saved with a hue for its waterfall alone keeps it, over dark; its trace's hue goes with the standard.
  assert.deepEqual((await render({ waterfall: "tertiary", trace: "secondary" })).waterfallColors, dark.waterfallColors)
  assert.deepEqual((await render({ waterfall: "standard", trace: "secondary" })).waterfallColors, standard)
  assert.deepEqual((await render({ colors: "primary-light", waterfall: "tertiary" })).backgroundColor, "#ffffff", "the one choice wins once made")
  // A theme that names no tertiary draws its primary instead.
  const { tertiary: _, ...plain } = instrumentColors
  assert.equal(scopePalette(plain, "tertiary-dark").trace.line, scopePalette(plain, "primary-dark").trace.line)
})

test("older spots fade, and a source's icon comes with its call", () => {
  const spots: ScopeSpot[] = [
    { call: "K1NEW", khz: 14010, refs: [], ageMinutes: 0, worked: false, isSelf: false, fresh: false, icon: "pine-tree", iconColor: "#2E7D32" },
    { call: "K1OLD", khz: 14090, refs: [], ageMinutes: 30, worked: false, isSelf: false, fresh: false },
  ]
  const [fresh, old] = spotMarks(spots, { hzPerPx: 100, lanes: 3, part: "waterfall", clear: 26, maxAgeMinutes: 30, event: "spot:k4", palette }).annotations
  assert.equal((fresh.color as string).slice(0, 3), "#FF")
  assert.ok(parseInt((old.color as string).slice(1, 3), 16) < 128, "the oldest asked for is drawn faint")
  assert.deepEqual(fresh.icon, { name: "pine-tree", color: "#FF2E7D32" })
  assert.equal(old.icon, undefined)
})

test("one spot a station: where the newest report puts it, with the references of them all, and no stand-in tower", () => {
  const spots = scopeSpots(
    [
      spot("K1ABC", 14062, { source: "cluster" }),
      spot("K1ABC", 14061, { ageMinutes: 8, refs: [{ type: "potaActivation", ref: "US-0001" }], display: { icon: "pine-tree", iconColor: "#2E7D32" } }),
      spot("W2XYZ", 14020, { source: "cluster", display: { icon: "radio-tower" } }),
    ],
    now,
  )
  assert.deepEqual(
    spots.map((s) => [s.call, s.khz, s.refs.map((r) => r.ref), s.icon]),
    [
      ["K1ABC", 14062, ["US-0001"], "pine-tree"],
      ["W2XYZ", 14020, [], undefined],
    ],
  )
})

test("a click on a spot works it as a Spots Panel tap; with no operation to take it, the radio tunes there", async () => {
  const { render, event, suggested, tuned, refuse } = harness([spot("K1ABC", 14250.5, { mode: "SSB", refs: [{ type: "potaActivation", ref: "US-0001" }] })])
  await render()
  await event({ action: "scope:k4", phase: "activate" })
  assert.equal(suggested.length, 0, "a click on the picture is the app's to tune, not a spot")

  await event({ action: "spot:k4", phase: "activate", annotation: "spot:K1ABC" })
  assert.deepEqual(suggested, [{ their: { call: "K1ABC" }, freq: 14250.5, band: "20m", mode: "SSB", refs: [{ type: "potaActivation", ref: "US-0001" }] }])
  assert.deepEqual(tuned, [], "the logging fields move the radio themselves")

  refuse()
  await event({ action: "spot:k4", phase: "activate", annotation: "spot:K1ABC" })
  assert.deepEqual(tuned, [{ id: "k4", frequencyHz: 14250500, mode: "USB" }])
})

test("a spot's mode is sent with the radio in it already: a frequency alone would take the band plan's", async () => {
  const { render, event, tuned, refuse } = harness([spot("K1CW", 14250.5, { mode: "CW" })])
  await render()
  refuse()
  await event({ action: "spot:k4", phase: "activate", annotation: "spot:K1CW" })
  assert.equal(radio.mode, "CW")
  assert.deepEqual(tuned, [{ id: "k4", frequencyHz: 14250500, mode: "CW" }])
})

test("two calls copied alike are two places on the band, each worked where it is", async () => {
  // Grouped by call like a station's reports, the second "W1A?" would vanish under the first.
  const { render, event, suggested } = harness([spot("W1A?", 14030, { mode: "CW" }), spot("W1A?", 14300, { mode: "SSB" })])
  const scope = await render({ plan: "none" })
  const ids = (scope.annotations ?? []).map((a) => a.id).sort()
  assert.deepEqual(ids, ["spot:W1A?@14030", "spot:W1A?@14300"])
  await event({ action: "spot:k4", phase: "activate", annotation: "spot:W1A?@14300" })
  assert.deepEqual(
    suggested.map((q) => [q.their?.call, q.freq]),
    [["W1A?", 14300]],
  )
})

test("the band's general annotations stand among the spots, in their own ink, and a click tunes there with nothing to log", async () => {
  // Two of one text are two places on the band: keyed by their text, one would hide the other.
  const said = [...plan20(), note("qrm-1", 14020000, { label: "QRM" }), note("qrm-2", 14060000, { label: "QRM", color: "#FF4040", toHz: 14062000 })]
  const { render, event, suggested, tuned } = harness([spot("K1ABC", 14030)], said)
  const scope = await render({ plan: "none" })
  const notes = (scope.annotations ?? []).filter((a) => a.id.startsWith("spot:note:"))
  assert.deepEqual(
    notes.map((a) => [a.id, a.text, a.hz]),
    [
      ["spot:note:user:qrm-1", "QRM", 14020000],
      // A stretch is marked in its middle, its bar along the whole of it.
      ["spot:note:user:qrm-2", "QRM", 14061000],
    ],
  )
  assert.equal(notes[1].color, "#FFFF4040")
  const bar = scope.layers?.find((l) => l.id === "passband:note:user:qrm-2")
  assert.deepEqual([bar?.x, bar?.x2], ["freq:14060000", "freq:14062000"])
  await event({ action: "spot:k4", phase: "activate", annotation: "spot:note:user:qrm-2" })
  assert.deepEqual(suggested, [], "a note names no station for the logging fields")
  assert.deepEqual(tuned, [{ id: "k4", frequencyHz: 14061000 }])
  // The spots and the annotations are each the operator's to switch: off, either leaves the other.
  const off = await render({ plan: "none", spots: false })
  assert.deepEqual(
    (off.annotations ?? []).map((a) => a.id),
    ["spot:note:user:qrm-1", "spot:note:user:qrm-2"],
  )
  const quiet = await render({ plan: "none", notes: false })
  assert.deepEqual(
    (quiet.annotations ?? []).map((a) => a.id),
    ["spot:K1ABC"],
  )
})

test("the annotations asked for are the radio's band's, for the operation's station by default", async () => {
  const { render, askedAbout } = harness([])
  await render()
  // The station is the kernel's to fill in from the operation the render was handed.
  assert.deepEqual(askedAbout, [{ band: "20m" }])
})

test("a click while the spots are being fetched again works the spot on the screen", async () => {
  // A render re-fetches the spots every tick: emptied before the fetch and filled after, the
  // table of spots would drop any click landing in between, with nothing to say so.
  const { render, event, suggested, hold } = harness([spot("K1ABC", 14250.5, { mode: "SSB" })])
  await render()
  const release = hold()
  const again = render()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await event({ action: "spot:k4", phase: "activate", annotation: "spot:K1ABC" })
  assert.equal(suggested.length, 1)
  release()
  await again
})

test("the spots asked for are the radio's band's, as old as the pane says; switched off, none", async () => {
  const { render, asked } = harness([spot("K1ABC", 14030)])
  await render({ age: 10 })
  assert.deepEqual(asked, [{ filter: "sources", band: "20m", maxAgeMinutes: 10 }])
  const off = await render({ spots: false })
  assert.equal(asked.length, 1)
  assert.equal(off.annotations, undefined)
})

test("the band plan is drawn across the whole band, not only about the dial", async () => {
  // The operator pans natively and the panel hears where only when a pan ends: drawn about the
  // dial alone, the band's far edge would be missing once the picture was panned to it.
  const { render } = harness([])
  const scope = await render({ plan: "edges" })
  assert.deepEqual(
    scope.layers?.filter((l) => l.id.startsWith("plan:edge:")).map((l) => l.id),
    ["plan:edge:14000000", "plan:edge:14350000"],
  )
})

test("one note key said twice, by a hook and by a put, is two marks with no key twice", () => {
  // A duplicate mark id makes the scene refuse the whole picture.
  const note = { type: "general" as const, fromHz: 14300000, band: "20m", importance: "primary" as const, source: "nets", key: "net" }
  const keys = noteSpots([note, { ...note, label: "again" }]).map((s) => s.key)
  assert.equal(new Set(keys).size, 2)
})
