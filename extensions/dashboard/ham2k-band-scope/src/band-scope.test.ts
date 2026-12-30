// Copyright ©️ 2026 Robert Jackson <me@rwjblue.com>
// SPDX-License-Identifier: MIT
import { test } from "node:test"
import assert from "node:assert/strict"
import type { PanelEnvironment, PanelRadioSpectrum, PanelRadioState, PanelRenderArgs, PanelScene, PanelSceneLayoutNode } from "@ham2k/extension-sdk"
import type { HookContext } from "@ham2k/extension-sdk"
import { annotationsFor } from "../../../spots/ham2k-band-plan/src/plan.ts"
import { createBandScope, modeGroup, scene, settingsFrom, viewFrom, viewKeys, type BandScopeHost } from "./band-scope.ts"

const spectrum: PanelRadioSpectrum = {
  problem: null,
  mode: "fixed",
  spanHz: 48000,
  lowHz: 13997000,
  highHz: 14093000,
  refLevelDb: 0,
  speed: "mid",
  spansHz: [12000, 24000, 48000],
  refMinDb: -30,
  refMaxDb: 30,
  refStepDb: 1,
  modes: ["fixed"],
  speeds: ["slow", "mid", "fast"],
}

function radio(overrides: Partial<PanelRadioSpectrum> = {}): PanelRadioState {
  return {
    id: "k4",
    name: "K4",
    status: "connected",
    stale: false,
    problem: null,
    frequencyHz: 14047440,
    mode: "CW",
    powerWatts: 10,
    transmitting: false,
    meters: {},
    canTune: true,
    spectrum: { ...spectrum, ...overrides },
  }
}

function placedControls(node: PanelSceneLayoutNode): string[] {
  if ("control" in node) return [node.control]
  if ("row" in node) return node.row.flatMap(placedControls)
  if ("column" in node) return node.column.flatMap(placedControls)
  if ("wrap" in node) return node.wrap.flatMap(placedControls)
  return []
}

/** These scene-contract violations reject the whole panel, not just a knob. */
function assertValidControls(panel: PanelScene) {
  const controls = panel.controls ?? []
  assert.deepEqual(
    placedControls(panel.layout!).sort(),
    controls.map((control) => control.id).sort(),
    "every native control, including each paired label, must be placed exactly once",
  )
  for (const control of controls) {
    if (control.kind === "nativeDropdown" || control.kind === "nativeSegmented") {
      assert.ok(control.options?.length, `${control.id} needs choices`)
      const value = panel.strings?.[control.value!]
      assert.ok(value === "" || control.options.some((option) => option.value === value), `${control.id} must select an advertised choice`)
    }
    if (control.kind === "nativeSlider") {
      assert.ok(control.min! < control.max!, `${control.id} needs a nonempty range`)
      assert.ok(control.step! > 0, `${control.id} needs a positive step`)
      const value = panel.values[control.value!]
      assert.ok(value >= control.min! && value <= control.max!, `${control.id} must start in range`)
    }
  }
}

const byId = (panel: PanelScene, id: string) => panel.controls!.find((control) => control.id === id)!
const key = (id: string, control: string) => `${encodeURIComponent(id)}-${control}`

test("the app tunes, zooms and pans: the scope names no step or gestures, and the scale is there to drag", () => {
  const panel = scene(radio())
  assertValidControls(panel)
  const scope = byId(panel, "spectrum")
  // A step or a gesture named here would take the app's own, which follow the zoom.
  assert.equal(scope.tuneStep, undefined)
  assert.equal(scope.gestures, undefined)
  assert.equal(scope.span, undefined, "the whole sweep until the operator zooms")
  assert.ok(scope.scale && scope.scale !== true, "the scale is the strip a drag zooms on")
  assert.equal(scope.follow, 0.15)
})

test("the scope is all the pane shows: its settings are behind the gear, with no toolbar and no readouts under it", async () => {
  const panel = scene(radio())
  assertValidControls(panel)
  assert.deepEqual(
    panel.controls!.map((control) => control.id),
    ["spectrum"],
  )
  assert.deepEqual(panel.layers ?? [], [])
  assert.ok(!JSON.stringify(panel.layout).includes('"scene"'), "no row left for the artwork")
  const [descriptor] = await createBandScope(
    fakeHost(
      () => [],
      () => radio(),
    ),
  ).getPanels({}, context)
  assert.deepEqual(
    descriptor.form!.map((field) => ("key" in field ? field.key : "title" in field ? field.title : field.type)),
    // The radio, the view and the spots up front; what the scope draws and asks of the radio folded under a heading.
    ["radio", "scope", "display", "spots", "notes", "age", "spotLevel", "plan", "Band Scope Settings", "floor", "average", "fps", "rows", "colors", "waterfallRef", "speed"],
  )
  // One list names the radio being logged on and every radio of the station, in the app's words. A
  // settings row shows a field's description and never its chosen value, so each says what is
  // chosen now: fixed, it would say the same under every choice.
  const field = (key: string) =>
    descriptor.form!.find((f) => "key" in f && f.key === key) as { options?: unknown; none?: string; description?: string; descriptionOff?: string }
  assert.equal(field("radio").options, "$core.radioChoices")
  assert.equal(field("radio").description, "Follow the VFO of ${value}")
  assert.deepEqual([field("scope").options, field("scope").none, field("scope").description], ["$core.scopes", "The selected radio", "${value}"])
  assert.deepEqual([field("notes").description, field("notes").descriptionOff], ["Show spot annotations (enter as QRM!)", "Don't show spot annotations"])
  // Each select's default must be one of its choices, or the form opens on a blank.
  for (const field of descriptor.form!) {
    // A system list is the app's to fill: the radio field's `A` is its first choice.
    if (field.type === "field" && field.fieldType === "select" && typeof field.options !== "string") {
      assert.ok(Array.isArray(field.options) && field.options.some((option) => option.value === field.value), `${field.key} opens on a choice`)
      assert.deepEqual(settingsFrom({ [field.key]: field.value }), settingsFrom({}), `${field.key}'s default is the panel's own`)
    }
  }
})

test("the form values a pane holds draw its scope, brought into range, with blanks and unknowns as the defaults", () => {
  const drawn = (config: Parameters<typeof settingsFrom>[0]) => byId(scene(radio(), { settings: settingsFrom(config) }), "spectrum")
  const scope = drawn({ display: "waterfall", floor: "12", average: 80, fps: 20, rows: 5 })
  assert.deepEqual([scope.display, scope.floor, scope.average, scope.fps, scope.waterfallSpeed], ["waterfall", 12, 80, 20, 5])
  const wild = drawn({ display: "sideways", floor: 900, average: -4, fps: "fast", rows: "" })
  assert.deepEqual([wild.display, wild.floor, wild.average, wild.fps, wild.waterfallSpeed], ["both", 60, 0, 15, 10])
  assert.deepEqual(settingsFrom({ speed: "radio" }), settingsFrom({}), "the radio's own speed leaves the radio alone")
  // The waterfall reference lowers the waterfall's baseline: higher brightens, as a radio's REF does.
  assert.deepEqual([drawn({}).waterfallFloor, drawn({ waterfallRef: "6" }).waterfallFloor, drawn({ waterfallRef: 99 }).waterfallFloor], [5, -1, -25])
})

// readRadio's own spellings: none for set A's, "B" for set B's, an id for one radio.
test("the pane shows the radio its form picks: set A's, set B's, or one of the station's by id", async () => {
  const asked: (string | undefined)[] = []
  const hook = createBandScope({
    ...fakeHost(
      () => [],
      () => radio(),
    ),
    readRadio: async (id?: string) => {
      asked.push(id)
      // The app's answer for a radio that is not there: one with every field empty, not null.
      return id === "-" || id === "B" ? ({ id: null } as unknown as PanelRadioState) : radio()
    },
  })
  const named: (string | undefined)[] = []
  const configs: PanelRenderArgs["config"][] = [{}, { radio: "A" }, { radio: "B" }, { radio: "ft891" }, { radio: "" }]
  for (const config of configs) {
    const content = await hook.render(args("picked", config), context)
    const scope = (content as { scene: PanelScene }).scene.controls!.find((c) => c.id.endsWith("spectrum")) as { radio?: string }
    named.push(scope.radio)
  }
  assert.deepEqual(asked, [undefined, undefined, "B", "ft891", "-"])
  // Set B's with no SO2R, or a radio picked and since removed: an unnamed scope would draw set A's.
  assert.deepEqual(named, ["k4", "k4", "B", "k4", "-"])
})

// Drawn through an SDR or a Flex, the pane reads, sets and draws that scope; through the radio's own,
// its speed and levels would be another scope's, and a two-receiver radio would draw both through one.
test("a pane drawn through another scope reads, sets and draws that scope, for the radio alone", async (t) => {
  const radios = dualRadios()
  const host = fakeHost(
    () => radios,
    () => radios[0],
  )
  const reads = t.mock.method(host, "readRadio", async () => radios[0])
  const lists = t.mock.method(host, "listRadios", async () => radios)
  const writes = t.mock.method(host, "setRadioSpectrum", async () => ({ accepted: true, state: radios[0] }))
  const hook = createBandScope(host)
  const content = await hook.render(args("through", { scope: "flex/scope:follow", speed: "mid" }), context)
  assert.deepEqual(reads.mock.calls[0].arguments, [undefined, { scope: "flex/scope:follow" }])
  assert.equal(lists.mock.callCount(), 0, "one receiver: the scope follows one dial")
  assert.deepEqual(
    writes.mock.calls.map((call) => call.arguments[0]),
    [{ id: "k4", selection: "k4", scope: "flex/scope:follow", speed: "mid" }],
  )
  const scopes = (content as { scene: PanelScene }).scene.controls!.filter((c) => c.id.endsWith("spectrum")) as { radio?: string; scope?: string }[]
  assert.deepEqual(scopes, [{ ...scopes[0], radio: "k4", scope: "flex/scope:follow" }])
  assert.equal(settingsFrom({ scope: "" }).scope, undefined, "the form's None is the radio's own scope")
})

function dualRadios(deviceId = "k4-device", mainId = "k4", subId = "k4/sub"): [PanelRadioState, PanelRadioState] {
  return [
    { ...radio(), id: mainId, deviceId, channel: { key: "main", label: "Main" } },
    {
      ...radio(),
      id: subId,
      deviceId,
      channel: { key: "sub", label: "Sub" },
      frequencyHz: 7045000,
      mode: "USB",
      passband: { lowHz: 300, highHz: 2400 },
      spectrum: { ...spectrum, spanHz: 12000, spansHz: [3000, 6000, 12000], lowHz: 7033000, highHz: 7057000, refLevelDb: 5 },
    },
  ]
}

const args = (instanceId = "one", config: PanelRenderArgs["config"] = {}): PanelRenderArgs => ({
  instanceId,
  panelKey: "band-scope",
  operation: {},
  qsoCount: 0,
  config,
  reason: "initial",
})
/** 20 m's plan as the host hands it over. */
const context = {
  online: false,
  getBandAnnotations: async ({ band }: { band: string }) =>
    annotationsFor(band).map((a) => ({ ...a, band, importance: a.importance ?? "primary", source: "band-plan" })),
} as unknown as HookContext

/** The app tunes on a click, so this panel never tunes. */
const fakeHost = (radios: () => PanelRadioState[], designated: () => PanelRadioState): BandScopeHost => ({
  readRadio: async (id?: string) => (id ? (radios().find((receiver) => receiver.id === id) ?? null) : designated()),
  listRadios: async () => radios(),
  setRadioSpectrum: async () => ({ accepted: true, state: designated() }),
  setRadio: async () => ({ accepted: true, state: designated() }),
  suggestQso: async () => ({ accepted: true }),
})

test("with the receiver picked gone, the one the scene falls back to keeps its band plan", async () => {
  // The scene shows the radio's own receiver for a selection no longer there; marking only the
  // receiver selected, the panel would leave that pane bare.
  let radios: PanelRadioState[] = dualRadios()
  const hook = createBandScope(
    fakeHost(
      () => radios,
      () => radios[0],
    ),
  )
  const environment = { width: 600, height: 300, typography: { mono: {} } } as unknown as PanelEnvironment
  const render = { ...args("gone", { plan: "edges", spots: false }), environment }
  await hook.render(render, context)
  await hook.onEvent!({ ...render, event: { controlId: "radios", phase: "commit", sequence: 1, action: "select", text: "k4/sub" } }, context)
  radios = [radios[0]]
  const content = await hook.render(render, context)
  const controls = (content as { scene: PanelScene }).scene.controls ?? []
  const spectrum = controls.find((c) => c.id.endsWith("spectrum")) as { layers?: { id: string }[] }
  assert.ok(spectrum.layers?.some((l) => l.id.startsWith("plan:edge:")))
})

test("Main/Sub/Both pins two stable spectrum slots to logical radio IDs", () => {
  const radios = dualRadios()
  for (const selection of [radios[0].id!, radios[1].id!, "both"]) {
    // Host list order does not decide which receiver occupies the first pane.
    const panel = scene(radios[0], { selection }, [...radios].reverse())
    assertValidControls(panel)
    assert.deepEqual(byId(panel, "radios").options, [
      { label: "Main", value: "k4" },
      { label: "Sub", value: "k4/sub" },
      { label: "Both", value: "both" },
    ])
    assert.equal(panel.strings!.selection, selection)
    const layout = panel.layout!
    assert.ok("column" in layout)
    for (const [index, receiver] of radios.entries()) {
      const id = receiver.id!
      const visible = selection === "both" || selection === id
      const control = byId(panel, key(id, "spectrum"))
      assert.equal(control.radio, id)
      assert.equal(control.opacity, visible ? 1 : 0)
      const slot: PanelSceneLayoutNode = layout.column[index + 1]
      assert.ok("column" in slot)
      assert.ok(placedControls(slot).includes(key(id, "spectrum")))
      assert.equal(slot.height, visible ? undefined : 0)
      assert.equal(slot.flex, visible ? 1 : undefined)
      // The selector names the one receiver shown; with both, each pane names its own.
      assert.equal(!!byId(panel, key(id, "heading")), selection === "both")
    }
  }
  assert.equal(scene(radios[1], {}, radios).strings!.selection, radios[1].id, "the designated Sub endpoint is the initial selection")
})

test("each logical radio draws its own scope and passband, with the levels dragged on its own strip", () => {
  const radios = dualRadios()
  const panel = scene(radios[0], { selection: "both", settings: { display: "spectrum", floor: 3 }, views: { "k4/sub": { floor: -5, rows: 25 } } }, radios)
  assertValidControls(panel)
  const main = byId(panel, key("k4", "spectrum")),
    sub = byId(panel, key("k4/sub", "spectrum"))
  assert.deepEqual([main.display, main.floor, main.waterfallSpeed], ["spectrum", 3, 10])
  assert.deepEqual([sub.display, sub.floor, sub.waterfallSpeed], ["spectrum", -5, 25])
  assert.ok(sub.center?.spectrum)
  assert.deepEqual(sub.overlays, [{ from: 300, to: 2400, spectrum: { fill: "#472EC5F0", color: "#D92EC5F0" } }])
  radios[1] = { ...radios[1], canTune: false, frequencyHz: null, passband: null }
  const unavailable = byId(scene(radios[0], { selection: "both" }, radios), key("k4/sub", "spectrum"))
  assert.deepEqual(unavailable.center, {})
  assert.deepEqual(unavailable.overlays, [])
})

test("RIT and XIT each draw a line where the radio listens and where it transmits, and nothing while off", () => {
  const overlays = (ritXit: unknown) => byId(scene({ ...radio(), ritXit } as PanelRadioState), "spectrum").overlays!
  const passbandOnly = [{ from: -250, to: 250, spectrum: { fill: "#472EC5F0", color: "#D92EC5F0" } }]
  // A driver that cannot read the clarifiers, or both off: a stray line would say the radio listens or transmits off the dial.
  assert.deepEqual(overlays(undefined), passbandOnly)
  assert.deepEqual(overlays(null), passbandOnly)
  assert.deepEqual(overlays({ rit: false, xit: false, ritHz: 600, xitHz: 600, shared: true }), passbandOnly)

  // The offset is from the dial, not an absolute frequency, and the passband stays where the radio reports it.
  const rit = overlays({ rit: true, xit: false, ritHz: -350, xitHz: -350, shared: true })
  assert.deepEqual(rit, [...passbandOnly, { at: -350, spectrum: { color: "#D92EC5F0", width: 2 } }])

  const split = overlays({ rit: true, xit: true, ritHz: 200, xitHz: 1500, shared: false })
  assert.deepEqual(
    split.map((o) => o.at),
    [undefined, 200, 1500],
  )
  // Where it transmits must not read as where it listens, nor as the dial.
  const [, listens, transmits] = split
  assert.notEqual(transmits.spectrum!.color, listens.spectrum!.color)
  assert.notEqual(transmits.spectrum!.color, byId(scene(radio()), "spectrum").center!.spectrum!.color)
  // Only the spectrum: in CW a line down the waterfall would cover the signal being copied.
  assert.deepEqual([listens.waterfall, transmits.waterfall], [undefined, undefined])

  // With no frequency there is no dial to measure from.
  assert.deepEqual(byId(scene({ ...radio(), frequencyHz: null, ritXit: { rit: true, xit: true, ritHz: 1, xitHz: 1, shared: true } } as PanelRadioState), "spectrum").overlays, [])
})

test("single radios and unrelated devices retain the designated-radio view", () => {
  const [main, sub] = dualRadios()
  for (const [selected, available] of [
    [radio(), []],
    [main, [main, { ...sub, deviceId: "elsewhere" }]],
    [main, [main, sub, { ...sub, id: "third" }]],
  ] as [PanelRadioState, PanelRadioState[]][]) {
    const panel = scene(selected, { selection: "both" }, available)
    assertValidControls(panel)
    assert.equal(!!byId(panel, "radios"), false)
    assert.deepEqual(
      panel.controls!.filter((control) => control.kind === "bandScope").map((control) => control.id),
      ["spectrum"],
    )
    assert.equal(byId(panel, "spectrum").radio, selected.id)
  }
})

test("the zoom, the split and the speed are kept per mode, the levels per band, with the pane; a double click gives the settings back", async (t) => {
  let radios = dualRadios()
  const host = fakeHost(
    () => radios,
    () => radios[0],
  )
  const scopeWrite = t.mock.method(host, "setRadioSpectrum", async () => {
    throw new Error("a kept zoom or level must not command the scope")
  })
  const hook = createBandScope(host)
  const settings = { floor: 6, rows: 15 }
  // What each pane keeps, as the app does: an event's answer writes it, and every render and event after reads it.
  const kept: Record<string, PanelRenderArgs["config"]> = { one: { ...settings }, two: { ...settings } }
  const render = async (instanceId = "one") => {
    const content = await hook.render(args(instanceId, kept[instanceId]), context)
    if (content.kind !== "scene") throw new Error("Expected scene")
    assertValidControls(content.scene)
    return content.scene
  }
  let panel = await render()
  const scope = key("k4", "spectrum")
  const told = async (
    gesture: "zoom" | "pan" | "split" | "floor" | "range" | "speed" | "waterfallFloor",
    value: number,
    phase: "change" | "commit" = "commit",
  ) => {
    const answer = await hook.onEvent!(
      { ...args("one", kept.one), event: { controlId: scope, action: byId(panel, scope).event!, phase, sequence: 1, gesture, value } },
      context,
    )
    Object.assign(kept.one, answer.config)
    panel = await render()
    return answer
  }
  const drawn = () => {
    const control = byId(panel, scope)
    return [control.span, control.split, control.floor, control.range, control.waterfallSpeed]
  }
  await told("zoom", 36787.9)
  await told("split", 0.62)
  await told("pan", 14072992)
  // Past the form's own ranges but within the app's: kept as dragged, or the picture snaps back.
  await told("floor", 120)
  await told("range", 70)
  await told("speed", 45)
  assert.deepEqual(drawn(), [36788, 0.62, 120, 70, 45])
  assert.deepEqual(kept.one.byMode, { cw: { span: 36788, split: 0.62, rows: 45 } }, "the zoom, the split and the speed are CW's")
  assert.deepEqual(kept.one.byBand, { "20m": { floor: 120, range: 70 } }, "the levels are 20 m's")
  // A drag that does not end is not written: a stream of them would write the config on every move.
  assert.equal((await told("zoom", 900, "change")).config, undefined)
  await told("speed", 0.5)
  assert.equal(byId(panel, scope).waterfallSpeed, 0.5)
  // An Alt-drag of the waterfall's levels is the band's step from the form's reference: written once,
  // where it ends, drawing the waterfall's floor where the drag left it.
  assert.equal((await told("waterfallFloor", 2.84, "change")).config, undefined)
  await told("waterfallFloor", 2.84)
  assert.deepEqual(kept.one.byBand, { "20m": { floor: 120, range: 70, waterfallShift: 2.2 } })
  assert.equal(kept.one.waterfallRef, undefined, "the form's reference stays the other bands'")
  assert.equal(byId(panel, scope).waterfallFloor, 2.8)
  // The form's reference still moves every band, this one by as much.
  kept.one.waterfallRef = -5
  panel = await render()
  assert.equal(byId(panel, scope).waterfallFloor, 7.8)
  delete kept.one.waterfallRef
  panel = await render()
  assert.equal(byId(panel, key("k4/sub", "spectrum")).span, undefined, "the other receiver, in USB on 40 m, keeps its own")
  assert.equal(byId(panel, key("k4/sub", "spectrum")).floor, 6)
  assert.equal(byId(panel, key("k4/sub", "spectrum")).waterfallFloor, 5)
  assert.equal(byId(await render("two"), scope).floor, 6, "one pane's drag is not another's")

  // In USB on 20 m: the band's levels, but not CW's zoom; back in CW, its zoom again.
  radios = [{ ...radios[0], mode: "USB" }, radios[1]]
  panel = await render()
  assert.deepEqual(drawn(), [undefined, undefined, 120, 70, 15])
  radios = [{ ...radios[0], mode: "CW", frequencyHz: 7030000 }, radios[1]]
  panel = await render()
  assert.deepEqual(drawn(), [36788, 0.62, 6, undefined, 0.5], "CW's zoom on 40 m, with 40 m's levels")
  assert.equal(byId(panel, scope).waterfallFloor, 5)
  radios = [{ ...radios[0], frequencyHz: 14047440 }, radios[1]]
  panel = await render()

  // A double click on the strip: the pane's settings back, not a floor of 0, a range of 0 or no waterfall at all.
  await told("floor", 0)
  await told("range", 0)
  await told("speed", 0)
  assert.deepEqual([byId(panel, scope).floor, byId(panel, scope).range, byId(panel, scope).waterfallSpeed], [6, undefined, 15])
  // Kept as span, the zoom is the scene's own: a reset that left it would put the zoom straight back.
  await told("zoom", 0)
  assert.equal(byId(panel, scope).span, undefined)
  // The strip's double click takes the band's waterfall reference back to the form's too.
  assert.deepEqual([kept.one.byMode, kept.one.byBand], [{ cw: { split: 0.62 } }, {}])
  assert.equal(byId(panel, scope).waterfallFloor, 5)
  await told("split", 0)
  assert.deepEqual(kept.one.byMode, {}, "a split of 0 gives the scene's own back")
  // A tune the app could not make itself arrives as a commit with no gesture: not a zoom.
  const tune = await hook.onEvent!(
    { ...args("one", kept.one), event: { controlId: scope, action: byId(panel, scope).event!, phase: "commit", sequence: 2, value: 14074000 } },
    context,
  )
  assert.equal(tune.config, undefined)
  assert.equal(scopeWrite.mock.callCount(), 0)
})

test("a drag just after a change of mode or band is kept for the one the radio is in now", async () => {
  let main = { ...radio(), mode: "USB" }
  const hook = createBandScope(
    fakeHost(
      () => [main],
      () => main,
    ),
  )
  const config: PanelRenderArgs["config"] = {}
  await hook.render(args("one", config), context)
  // Into CW and onto 40 m, and a zoom and a floor before the next render shows it.
  main = { ...main, mode: "CW", frequencyHz: 7030000 }
  for (const [gesture, value] of [
    ["zoom", 2000],
    ["floor", 8],
  ] as const) {
    const answer = await hook.onEvent!(
      { ...args("one", config), event: { controlId: "spectrum", action: "scope:k4", phase: "commit", sequence: 1, gesture, value } },
      context,
    )
    Object.assign(config, answer.config)
  }
  assert.deepEqual([config.byMode, config.byBand], [{ cw: { span: 2000 } }, { "40m": { floor: 8 } }])
})

test("a second receiver keeps its own, even in the first's mode and on its band", async () => {
  const radios = dualRadios()
  radios[1] = { ...radios[1], mode: "CW", frequencyHz: 14030000 }
  const hook = createBandScope(
    fakeHost(
      () => radios,
      () => radios[0],
    ),
  )
  const config: PanelRenderArgs["config"] = {}
  const render = async () => ((await hook.render(args("one", config), context)) as { scene: PanelScene }).scene
  await render()
  await hook.onEvent!({ ...args("one", config), event: { controlId: "radios", phase: "commit", sequence: 1, action: "select", text: "both" } }, context)
  let panel = await render()
  const answer = await hook.onEvent!(
    {
      ...args("one", config),
      event: { controlId: key("k4", "spectrum"), action: byId(panel, key("k4", "spectrum")).event!, phase: "commit", sequence: 2, gesture: "zoom", value: 1000 },
    },
    context,
  )
  Object.assign(config, answer.config)
  panel = await render()
  assert.deepEqual([byId(panel, key("k4", "spectrum")).span, byId(panel, key("k4/sub", "spectrum")).span], [1000, undefined])
  assert.deepEqual([viewKeys(radios[0]), viewKeys(radios[1])], [
    { mode: "cw", band: "20m" },
    { mode: "sub/cw", band: "sub/20m" },
  ])
})

test("off the bands, levels are kept as off them: 432 kHz is not 70 cm", () => {
  assert.equal(viewKeys({ ...radio(), frequencyHz: 432000 }).band, "other")
  assert.equal(viewKeys({ ...radio(), frequencyHz: 5800000 }).band, "other")
  assert.equal(viewKeys({ ...radio(), frequencyHz: 432100000 }).band, "70cm")
  assert.equal(viewKeys({ ...radio(), frequencyHz: 136000 }).band, "2190m")
})

test("what a pane keeps is read back within what the scene takes, and junk is ignored", () => {
  const keys = { mode: "cw", band: "20m" }
  assert.deepEqual(viewFrom({}, keys), {})
  assert.deepEqual(viewFrom({ byMode: "lots", byBand: [1, 2] }, keys), {})
  assert.deepEqual(
    viewFrom({ byMode: { cw: { span: "1200.4", split: 3, rows: 0, junk: 1 } }, byBand: { "20m": { floor: -900, range: "x", waterfallShift: 99 } } }, keys),
    { span: 1200, split: 0.9, floor: -200, waterfallShift: 60 },
  )
  assert.deepEqual(
    ["CW", "CW-R", "USB", "LSB", "DATA-USB", "USB-D", "RTTY-R", "FSK", "FSK-R", "DIGU", "DIGL", "PSK-R", "FT8", "AM", "SAM", "DSB", "FM", "WFM", null, "C4FM", "DV"].map(
      modeGroup,
    ),
    ["cw", "cw", "ssb", "ssb", "data", "data", "data", "data", "data", "data", "data", "data", "data", "am", "am", "am", "fm", "fm", "other", "other", "other"],
  )
})

test("in CW, AM and FM the dial's line is on the spectrum alone, leaving the waterfall's trail clear; in CW a thin one", () => {
  const line = (mode: string) => {
    const center = byId(scene({ ...radio(), mode }), "spectrum").center
    return [center?.spectrum?.width, center?.waterfall?.width]
  }
  assert.deepEqual(["CW", "AM", "FM", "USB", "DATA-USB"].map(line), [
    [2, undefined],
    [4, undefined],
    [4, undefined],
    [4, 4],
    [4, 4],
  ])
})

test("the form's speed reaches each receiver once per change, so the radio's own knob is not fought", async (t) => {
  let radios = dualRadios(),
    designated = radios[0]
  const host = fakeHost(
    () => radios,
    () => designated,
  )
  const scopeWrite = t.mock.method(host, "setRadioSpectrum", async () => ({ accepted: true, state: designated }))
  const hook = createBandScope(host)
  const render = (config: PanelRenderArgs["config"]) => hook.render(args("one", config), context)
  const sent = () => scopeWrite.mock.calls.map((call) => call.arguments[0])
  await render({})
  // A reference level an older form stored never reaches the radio: its screen is its own.
  await render({ speed: "radio", ref: 8 })
  assert.deepEqual(sent(), [], "the radio's own speed and a stored reference send nothing")
  // Medium is one of its speeds.
  await render({ speed: "mid" })
  assert.deepEqual(sent(), [
    { id: "k4", selection: "k4", speed: "mid" },
    { id: "k4/sub", selection: "k4/sub", speed: "mid" },
  ])
  // Every render after holds the same form: the knob turned on the radio meanwhile stays where it was turned.
  await render({ speed: "mid" })
  await render({ speed: "mid" })
  assert.equal(sent().length, 2)
  await render({ speed: "slow" })
  assert.deepEqual(sent().slice(2), [
    { id: "k4", selection: "k4", speed: "slow" },
    { id: "k4/sub", selection: "k4/sub", speed: "slow" },
  ])
  // A radio without the speed, or whose scope is down, is not asked for it.
  radios = [
    { ...radios[0], spectrum: { ...spectrum, speeds: ["slow"] } },
    { ...radios[1], spectrum: { ...spectrum, problem: "Spectrum disconnected" } },
  ]
  designated = radios[0]
  await render({ speed: "fast" })
  assert.equal(sent().length, 4)
})

test("a speed sent before the pane's scope runs goes out again once it does", async (t) => {
  const radios = [radio()]
  const host = fakeHost(
    () => radios,
    () => radios[0],
  )
  let running = false
  const scopeWrite = t.mock.method(host, "setRadioSpectrum", async () =>
    running ? { accepted: true, state: radios[0] } : { accepted: false, reason: "stopped" as const, state: radios[0] },
  )
  const hook = createBandScope(host)
  // The first render comes before the scope control has mounted and started the scope.
  await hook.render(args("one", { speed: "fast" }), context)
  running = true
  await hook.render(args("one", { speed: "fast" }), context)
  await hook.render(args("one", { speed: "fast" }), context)
  assert.equal(scopeWrite.mock.callCount(), 2, "sent again once running, then not again")
  assert.deepEqual(scopeWrite.mock.calls[1].arguments[0], { id: "k4", selection: "k4", speed: "fast" })
})

test("a speed the radio could not be sent goes out again on the next render", async (t) => {
  const radios = [radio()]
  const host = fakeHost(
    () => radios,
    () => radios[0],
  )
  let down = true
  const scopeWrite = t.mock.method(host, "setRadioSpectrum", async () => {
    if (down) throw new Error("radio reconnecting")
    return { accepted: true, state: radios[0] }
  })
  const hook = createBandScope(host)
  // Recorded as sent before the call, a send that failed would never be tried again.
  await assert.rejects(hook.render(args("one", { speed: "fast" }), context))
  down = false
  await hook.render(args("one", { speed: "fast" }), context)
  await hook.render(args("one", { speed: "fast" }), context)
  assert.deepEqual(
    scopeWrite.mock.calls.map((call) => call.arguments[0]),
    [
      { id: "k4", selection: "k4", speed: "fast" },
      { id: "k4", selection: "k4", speed: "fast" },
    ],
  )
})

test("with spectrum and waterfall, the axis has a gap of its own between them; with one, it lies over the picture", () => {
  const scale = (display: string) => byId(scene(radio(), { settings: settingsFrom({ display }) }), "spectrum").scale as { over?: string; gap?: number }
  // Laid over the waterfall's head, the axis hides its newest rows: the ones a signal just keyed shows on.
  assert.equal(scale("both").over, undefined)
  assert.equal(scale("both").gap, 26)
  // With one part a gap would only take its room.
  assert.equal(scale("waterfall").over, "waterfall")
  assert.equal(scale("spectrum").over, "waterfall")
})
