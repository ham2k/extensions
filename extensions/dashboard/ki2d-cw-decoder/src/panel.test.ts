// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// The pane against a stand-in modem and host: each station's copy reaching
// its own lane, a click
// landing in the field it names and in the radio's own logging set, and the
// exchange read with the contest's fields for the call being copied. A click
// that fills the wrong set types into the entry the operator is working on
// the other radio; a field written as a bare patch would drop every other ref
// the contact carries. A call is checked as a dupe on the band and mode of
// that set, not of whatever contact the app has in front.

import assert from "node:assert/strict"
import { test } from "node:test"

import type { CandidateVerdict, ExchangeField, HookContext, JSONValue, LoggingDraft, LoggingSet, ModemHandle, PanelEnvironment, PanelSceneEvent } from "@ham2k/extension-sdk"

import { createDecoder, type DecoderHost, paletteOf, type Shade } from "./panel.ts"
import { COPY_KEPT, DecoderSession, LANE_QUIET_MILLIS } from "./session.ts"

/// A run's look: its weight, and its color where it has one.
const lookOf = (run: { weight?: number; color?: string }) => ({ weight: run.weight, ...(run.color != null ? { color: run.color } : {}) })

const ENV = { width: 400, height: 240, typography: {}, colors: { onSurface: "#000000", surface: "#ffffff", outlineVariant: "#cccccc" } } as unknown as PanelEnvironment
const palette = paletteOf(ENV.colors)
/// The look of a word drawn in `shade`, regular unless said.
const shaded = (shade: Shade, weight = 400) => ({ weight, ...(palette(shade) != null ? { color: palette(shade) } : {}) })

class FakeModem {
  onstate: ModemHandle["onstate"] = null
  onstream: ModemHandle["onstream"] = null
  ontext: ModemHandle["ontext"] = null
  ondecode = null
  onslot = null
  onstop = null
  onerror: ModemHandle["onerror"] = null
  onclose: ModemHandle["onclose"] = null
  kind = "cw" as const
  tracks: number[] = []
  searches = 0
  speeds: ({ wpm: number } | null)[] = []
  hints: string[][] = []
  minSnrs: (number | null)[] = []
  closed = false
  async track(options: { audioHz: number }) {
    this.tracks.push(options.audioHz)
    return 1
  }
  async search() {
    this.searches++
  }
  async transmit() {
    return { sent: false }
  }
  async stop() {}
  async setRange() {}
  async setSpeed(speed: { wpm: number } | null) {
    this.speeds.push(speed)
  }
  async setHints(words: string[]) {
    this.hints.push(words)
  }
  async setMinSnr(db: number | null) {
    this.minSnrs.push(db)
  }
  close() {
    this.closed = true
  }
  /// The modem reading `text` from a stream, the first by default.
  hear(text: string, options: { final?: boolean; at?: number; confidence?: number; streamId?: number; audioHz?: number; voice?: number } = {}) {
    this.ontext!({
      streamId: options.streamId ?? 1,
      text,
      final: options.final ?? true,
      timeMillis: options.at ?? 0,
      confidence: options.confidence,
      ...(options.audioHz != null ? { audioHz: options.audioHz } : {}),
      ...(options.voice != null ? { voice: options.voice } : {}),
    })
  }
}

interface Calls {
  updates: { patch: Record<string, JSONValue>; set?: LoggingSet }[]
  opened: { radio?: string }[]
}

function harness(options: { draft?: LoggingDraft | null; refuseSet?: LoggingSet } = {}) {
  const modems: FakeModem[] = []
  const calls: Calls = { updates: [], opened: [] }
  const host: DecoderHost = {
    modems: {
      open(_kind, opts) {
        calls.opened.push({ radio: opts?.radio })
        const modem = new FakeModem()
        modems.push(modem)
        return modem as unknown as ModemHandle
      },
    },
    async updateDraft(patch, opts) {
      calls.updates.push({ patch, set: opts?.set })
      return { accepted: opts?.set !== options.refuseSet }
    },
    async getDraft(opts) {
      if (opts?.set != null && opts.set === options.refuseSet) return null
      return options.draft === undefined ? { set: opts?.set ?? "A", qso: null } : options.draft
    },
    log() {},
  }
  const clock = { now: 1_000_000 }
  const decoder = createDecoder(host, () => clock.now)
  return { decoder, modems, calls, clock }
}

const zoneFields = [
  { key: "cqww/zone", label: "Zone", extensionKey: "ham2k-cqww", input: { kind: "text", refType: "cqww", field: "theirZone", numeric: true, maxLength: 2 } },
] as unknown as ExchangeField[]

type Score = (candidates: Record<string, Record<string, JSONValue>>) => Record<string, CandidateVerdict> | null

function ctxWith(fieldsFor: (qso: Record<string, JSONValue>) => ExchangeField[] | null, score?: Score): HookContext {
  return {
    locale: "en",
    getExchangeFields: async (qso: Record<string, JSONValue>) => fieldsFor(qso),
    ...(score != null ? { scoreCandidates: async (candidates: Record<string, Record<string, JSONValue>>) => score(candidates) } : {}),
  } as unknown as HookContext
}

const dupe: CandidateVerdict = { notices: [], alerts: ["duplicate"] }

const args = (config: Record<string, JSONValue> = {}, qsoCount = 0) => ({
  panelKey: "ki2d-cw-decoder",
  instanceId: "pane-1",
  operation: { uuid: "op-1" },
  qso: { band: "40m", mode: "SSB" },
  qsoCount,
  reason: "tick",
  config,
  environment: ENV,
})

async function place(decoder: ReturnType<typeof createDecoder>, config: Record<string, JSONValue> = {}) {
  await decoder.onPlacement!({ panelKey: "ki2d-cw-decoder", instanceId: "pane-1", placed: true, visible: true, fullSize: false, config }, ctxWith(() => null))
}

interface Run {
  text: string
  id?: string
  menu?: { label: string; event: string }[]
  event?: string
  weight?: number
  italic?: boolean
  color?: string
  strikethrough?: boolean
}

interface Shown {
  header: Run
  runs: Run[]
}

/// Each lane the pane shows, in its order: its header and its copy.
async function lanesOf(decoder: ReturnType<typeof createDecoder>, ctx: HookContext, config: Record<string, JSONValue> = {}, qsoCount = 0): Promise<Shown[]> {
  const content = (await decoder.render(args(config, qsoCount), ctx)) as {
    kind: string
    scene: { controls: { id: string; runs?: Run[] }[]; strings: Record<string, string> }
  }
  assert.equal(content.kind, "scene")
  const controls = content.scene.controls
  return controls
    .filter((control) => control.id.startsWith("copy:"))
    .map((copy) => ({ header: controls.find((control) => control.id === `head:${copy.id.slice(5)}`)!.runs![0], runs: copy.runs! }))
}

/// Every lane's copy, one lane after another.
async function runsOf(decoder: ReturnType<typeof createDecoder>, ctx: HookContext, config: Record<string, JSONValue> = {}, qsoCount = 0) {
  return (await lanesOf(decoder, ctx, config, qsoCount)).flatMap((lane) => lane.runs)
}

const textOf = (runs: Run[]) => runs.map((run) => run.text).join("")

async function click(decoder: ReturnType<typeof createDecoder>, layer: string, action: string) {
  const event = { controlId: "copy", action, phase: "activate", sequence: 1, layer } as PanelSceneEvent
  return decoder.onEvent!({ ...args(), event }, ctxWith(() => null))
}

test("placed, it searches the chosen radio's passband, or reads at the pane's pitch when set to", async () => {
  const every = harness()
  await place(every.decoder, { radio: "B" })
  assert.deepEqual(every.calls.opened, [{ radio: "B" }])
  await Promise.resolve()
  assert.equal(every.modems[0].searches, 1)
  assert.deepEqual(every.modems[0].tracks, [])

  const one = harness()
  await place(one.decoder, { listen: "pitch", pitch: 650 })
  await Promise.resolve()
  assert.deepEqual(one.modems[0].tracks, [650])
  assert.equal(one.modems[0].searches, 0)
})

test("each station has its own lane, lowest pitch first, its header saying how it comes in", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  const modem = modems[0]
  modem.onstream!({ id: 1, state: "locked", tracked: false, audioHz: 720, widthHz: 100, wpm: 28.4, snr: 14 })
  modem.onstream!({ id: 2, state: "locked", tracked: false, audioHz: 610, widthHz: 100 })
  modem.hear("CQ TEST K1ABC ")
  modem.hear("W9XYZ ", { streamId: 2 })
  modem.hear("K1ABC ", { streamId: 2 })
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(
    lanes.map((lane) => textOf(lane.runs)),
    ["W9XYZ K1ABC ", "CQ TEST K1ABC "],
  )
  assert.equal(lanes[1].header.text, "720 Hz · 28 WPM · 14 dB")
  assert.deepEqual(
    lanes[1].header.menu?.map((item) => item.event),
    ["follow"],
  )
})

test("a call heard from two stations counts as heard twice", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ TEST K1ABC ", { audioHz: 610, confidence: 0.55 })
  modems[0].hear("K1ABC W9XYZ ", { streamId: 2, audioHz: 720, confidence: 0.55 })
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(
    lanes.map((lane) => lookOf(lane.runs.find((run) => run.text === "K1ABC")!)),
    [shaded(0, 700), shaded(0, 700)],
  )
  assert.deepEqual(lookOf(lanes[1].runs.find((run) => run.text === "W9XYZ")!), shaded(3))
})

test("at pitch, a search another pane started is not the pane's copy", async () => {
  const { decoder, modems } = harness()
  await place(decoder, { listen: "pitch" })
  const modem = modems[0]
  modem.onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modem.onstream!({ id: 2, state: "locked", tracked: false, widthHz: 100 })
  modem.hear("CQ TEST K1ABC ")
  modem.hear("W9XYZ ", { streamId: 2 })
  assert.equal(textOf(await runsOf(decoder, ctxWith(() => null), { listen: "pitch" })), "CQ TEST K1ABC ")
})

test("following a lane reads only its station, at its tone", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ TEST K1ABC ", { audioHz: 712.4 })
  const [lane] = await lanesOf(decoder, ctxWith(() => null))
  const answer = await click(decoder, lane.header.id!, "follow")
  assert.deepEqual(modems[0].tracks, [712])
  assert.deepEqual(answer.config, { listen: "pitch", pitch: 712 })
})

test("a station gone quiet keeps its lane a while, then loses it", async () => {
  const { decoder, modems, clock } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: false, widthHz: 100 })
  modems[0].hear("CQ TEST K1ABC ")
  modems[0].onstream!({ id: 1, state: "lost", tracked: false, widthHz: 100 })
  let lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.match(lanes[0].header.text, /gone quiet/)
  clock.now += LANE_QUIET_MILLIS + 1
  lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(lanes, [])
  // A stream the modem numbers afresh is a new station, not the lost one.
  modems[0].hear("W9XYZ ")
  assert.equal(textOf(await runsOf(decoder, ctxWith(() => null))), "W9XYZ ")
})

// Tuned away, the stations read are gone: their copy kept a minute would
// sit beside the new frequency's as if heard there.
test("a station the dial took out of range loses its lane at once", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: false, widthHz: 100, audioHz: 700 })
  modems[0].hear("CQ TEST K1ABC ")
  modems[0].onstream!({ id: 1, state: "lost", tracked: false, widthHz: 100, audioHz: 200 })
  assert.deepEqual(await lanesOf(decoder, ctxWith(() => null)), [])
})

test("the exchange is read with the contest's fields for the call being copied", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  const modem = modems[0]
  modem.onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modem.hear("K1ABC 5NN 5 TU ", { confidence: 0.65 })
  const asked: JSONValue[] = []
  const runs = await runsOf(
    decoder,
    ctxWith((qso) => {
      asked.push(qso)
      return zoneFields
    }),
  )
  assert.deepEqual(asked, [{ their: { call: "K1ABC" } }])
  const five = runs.find((run) => run.text === "5")!
  assert.equal(five.event, "field:cqww/zone")
  assert.deepEqual(lookOf(five), shaded(2), "heard once: as sure as the modem is of it")
})

test("a click on a call fills the call of the pane's radio's set", async () => {
  const { decoder, modems, calls } = harness()
  await place(decoder, { radio: "B" })
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC ")
  const call = (await runsOf(decoder, ctxWith(() => null), { radio: "B" })).find((run) => run.text === "K1ABC")!
  await click(decoder, call.id!, "call")
  assert.deepEqual(calls.updates, [{ patch: { their: { call: "K1ABC" } }, set: "B" }])
})

test("without SO2R, a pane on Radio B fills the one set there is", async () => {
  const { decoder, modems, calls } = harness({ refuseSet: "B" })
  await place(decoder, { radio: "B" })
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC ")
  const call = (await runsOf(decoder, ctxWith(() => null), { radio: "B" })).find((run) => run.text === "K1ABC")!
  await click(decoder, call.id!, "call")
  assert.deepEqual(
    calls.updates.map((update) => update.set),
    ["B", undefined],
  )
})

test("an exchange click sets its field on the contest's ref and keeps every other ref", async () => {
  const draft: LoggingDraft = {
    set: "A",
    qso: { their: { call: "K1ABC" }, refs: [{ type: "pota", ref: "US-0001" }, { type: "cqww", theirQth: "NJ" }] },
  }
  const { decoder, modems, calls } = harness({ draft })
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("K1ABC 5NN 5 TU ")
  const five = (await runsOf(decoder, ctxWith(() => zoneFields))).find((run) => run.text === "5")!
  await click(decoder, five.id!, five.event!)
  assert.deepEqual(calls.updates, [
    {
      patch: {
        refs: [
          { type: "pota", ref: "US-0001" },
          { type: "cqww", theirQth: "NJ", theirZone: "5" },
        ],
      },
      set: "A",
    },
  ])
})

test("nothing being composed, an exchange click writes nothing", async () => {
  const { decoder, modems, calls } = harness({ draft: null })
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("K1ABC 5NN 5 TU ")
  const five = (await runsOf(decoder, ctxWith(() => zoneFields))).find((run) => run.text === "5")!
  await click(decoder, five.id!, five.event!)
  assert.deepEqual(calls.updates, [])
})

test("text the modem may still read again shows in italics, and gives way to the final reading", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ ")
  modems[0].hear("K1AB", { final: false })
  let runs = await runsOf(decoder, ctxWith(() => null))
  assert.equal(runs.at(-1)!.text, "K1AB")
  assert.equal(runs.at(-1)!.italic, true)
  modems[0].hear("K1ABC ")
  runs = await runsOf(decoder, ctxWith(() => null))
  assert.equal(textOf(runs), "CQ K1ABC ")
})

test("a pause between overs starts a new line", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC ", { at: 0 })
  modems[0].hear("TEST ", { at: 1_000 })
  modems[0].hear("CQ K1ABC ", { at: 10_000 })
  const runs = await runsOf(decoder, ctxWith(() => null))
  assert.equal(textOf(runs), "CQ K1ABC TEST \nCQ K1ABC ")
})

// A caller answering on the run station's pitch shares its stream, well
// inside a pause: without the modem's word on who sent what, the two run
// together on one line. A station the modem only thinks changed, sending on
// at once, is one fist's slip: split off, its words would stand alone.
test("another station taking its turn on a stream starts a new line, and one sending on at once does not", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ", { at: 0, voice: 0 })
  modems[0].hear(" ", { at: 100, voice: 0 })
  modems[0].hear("K1ABC", { at: 200, voice: 0 })
  modems[0].hear(" ", { at: 300, voice: 0 })
  modems[0].hear("N0DEV", { at: 2_000, voice: 1 })
  modems[0].hear(" ", { at: 2_100, voice: 1 })
  modems[0].hear("N0DEV", { at: 2_400, voice: 0 })
  const runs = await runsOf(decoder, ctxWith(() => null))
  assert.equal(textOf(runs), "CQ K1ABC \nN0DEV N0DEV")
})

// The modem reads a word it was told to expect through a fist's slips, so
// the pane tells it the calls it is most sure of. The modem is shared and
// renders come often: the same list again is not news.
test("the pane tells the modem the calls heard twice, the one being logged and the station's own, and only when they change", async () => {
  const { decoder, modems } = harness({ draft: { set: "A", qso: { their: { call: "w9xyz" } } } as unknown as LoggingDraft })
  await place(decoder)
  modems[0].hear("CQ TEST K1ABC ")
  modems[0].hear("K1ABC ", { streamId: 2 })
  modems[0].hear("KB2XX ", { streamId: 2 })
  const render = () => decoder.render({ ...args(), operation: { uuid: "op-1", stationCall: "N0DEV" } }, ctxWith(() => null))
  await render()
  await render()
  assert.deepEqual(modems[0].hints, [["K1ABC", "W9XYZ", "N0DEV"]], "a call heard once is not yet sure")
  modems[0].hear("KB2XX ")
  await render()
  assert.deepEqual(modems[0].hints.at(-1), ["K1ABC", "KB2XX", "W9XYZ", "N0DEV"])
})

test("copy past what a lane keeps is dropped from the front, a word at a time, and a click still finds its word", () => {
  const session = new DecoderSession({ open: () => new FakeModem() as unknown as ModemHandle, report() {}, now: () => 0 })
  session.open()
  const modem = session.handle as unknown as FakeModem
  const over = "CQ TEST K1ABC "
  for (let i = 0; i < Math.ceil(COPY_KEPT / over.length) + 5; i++) modem.hear(over)
  const [lane] = session.lanes
  assert.ok(lane.copy.length <= COPY_KEPT)
  assert.ok(lane.copy.startsWith("CQ") || lane.copy.startsWith("TEST") || lane.copy.startsWith("K1ABC"), lane.copy.slice(0, 10))
  assert.equal((lane.base + lane.copy.length) % over.length, 0, "the base counts what was dropped")
})

test("taken out of every layout, the pane closes its modem", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  await decoder.onPlacement!({ panelKey: "ki2d-cw-decoder", instanceId: "pane-1", placed: false, visible: false, fullSize: false, config: {} }, ctxWith(() => null))
  assert.equal(modems[0].closed, true)
  assert.equal(decoder.sessions.size, 0)
})

// A mono face draws only regular and bold: levels told apart by weight
// alone would show the operator two, so below bold they differ by shade,
// and the shades follow the theme's text and ground. A call heard once is
// only as sure as the modem; a second reading confirms it whatever the
// modem made of either.
test("a call heard once is as grey as the modem is unsure of it, and one heard twice is bold, everywhere it shows", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC W9XYZ W9XYZ ", { confidence: 0.45 })
  modems[0].hear("N0DEV ", { confidence: 0.92 })
  const runs = await runsOf(decoder, ctxWith(() => null))
  assert.deepEqual(lookOf(runs.find((run) => run.text === "K1ABC")!), shaded(4))
  assert.deepEqual(runs.filter((run) => run.text === "W9XYZ").map(lookOf), [shaded(0, 700), shaded(0, 700)])
  assert.deepEqual(lookOf(runs.find((run) => run.text === "N0DEV")!), shaded(0, 700), "heard once, but the modem is sure")
  const shades = ([1, 2, 3, 4, 5, 6] as Shade[]).map((shade) => parseInt(palette(shade)!.slice(1, 3), 16))
  assert.deepEqual(
    shades,
    [...shades].sort((a, b) => a - b),
    "each shade paler than the one before, over a white ground",
  )
  assert.equal(new Set(shades).size, 6, "and each its own")
  assert.equal(paletteOf({ onSurface: "#ffffff", surface: "#000000" })(6), "#4d4d4d", "on a dark ground, paler is darker")
})

test("a call that would be a dupe is grey and struck out, one that would not is green, and one not yet judged is neither", async () => {
  const { decoder, modems } = harness({ draft: { set: "A", qso: { band: "20m", mode: "CW" } } })
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC W9XYZ W9XYZ W9XYZ N0DEV ", { confidence: 0.6 })
  const asked: Record<string, Record<string, JSONValue>>[] = []
  let answer: Record<string, CandidateVerdict> | null = null
  const ctx = ctxWith(
    () => null,
    (candidates) => {
      asked.push(candidates)
      return answer
    },
  )

  // Still scoring the log: no colours, and asked again on the next render.
  let runs = await runsOf(decoder, ctx)
  const style = (call: string) => {
    const run = runs.find((candidate) => candidate.text === call)!
    return { color: run.color, strikethrough: run.strikethrough ?? false }
  }
  assert.deepEqual(style("W9XYZ"), { color: undefined, strikethrough: false })

  answer = { K1ABC: dupe }
  runs = await runsOf(decoder, ctx)
  assert.deepEqual(style("K1ABC"), { color: "worked", strikethrough: true })
  assert.deepEqual(style("W9XYZ"), { color: "positive", strikethrough: false }, "no verdict is no scorer calling it a dupe")
  assert.deepEqual(style("N0DEV"), { color: palette(2), strikethrough: false }, "green says needed only of a call the copy is sure of")
  // The band and mode of the radio's own set, not the contact in front (40m SSB).
  assert.deepEqual(asked[1].K1ABC, { their: { call: "K1ABC" }, band: "20m", mode: "CW" })

  await runsOf(decoder, ctx)
  assert.equal(asked.length, 2, "a verdict stands a while")
})

test("a contact logged has every call judged again", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC K1ABC K1ABC ")
  let answer: Record<string, CandidateVerdict> = {}
  const ctx = ctxWith(
    () => null,
    () => answer,
  )
  let runs = await runsOf(decoder, ctx, {}, 10)
  assert.equal(runs.find((run) => run.text === "K1ABC")!.color, "positive")
  answer = { K1ABC: dupe }
  runs = await runsOf(decoder, ctx, {}, 11)
  assert.equal(runs.find((run) => run.text === "K1ABC")!.strikethrough, true)
})

// The settings form is the only place the pane is steered from: a render
// that did not read its config would leave a change there unread, and one
// that steered the modem every time would restart its search each second.
test("a change in the pane's settings steers the decoder once, and a render that changes nothing leaves it be", async () => {
  const { decoder, modems, calls } = harness()
  await place(decoder)
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "all", pitch: 600 })
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "all", pitch: 600 })
  assert.equal(modems[0].searches, 1, "the search the placement started, and no other")

  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 650 })
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 650 })
  assert.deepEqual(modems[0].tracks, [650])

  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 5000 })
  assert.deepEqual(modems[0].tracks, [650, 1200], "a pitch past the range is read at its end")

  assert.deepEqual(modems[0].speeds, [{ wpm: 28 }], "a contest's speed, expected from the start")
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 1200, wpm: 22 })
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 1200, wpm: 22 })
  assert.deepEqual(modems[0].speeds, [{ wpm: 28 }, { wpm: 22 }])

  assert.deepEqual(modems[0].minSnrs, [10], "10 dB over the noise, from the start")
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 1200, wpm: 22, sensitivity: "13" })
  await lanesOf(decoder, ctxWith(() => null), { radio: "A", listen: "pitch", pitch: 1200, wpm: 22, sensitivity: "13" })
  assert.deepEqual(modems[0].minSnrs, [10, 13])

  await lanesOf(decoder, ctxWith(() => null), { radio: "B", listen: "pitch", pitch: 1200 })
  assert.deepEqual(calls.opened, [{ radio: "A" }, { radio: "B" }])
  assert.equal(modems[0].closed, true)
})

test("at pitch, a lane's menu goes back to every station, and says so in the pane's config", async () => {
  const { decoder, modems } = harness()
  await place(decoder, { listen: "pitch", pitch: 650 })
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100, audioHz: 650 })
  modems[0].hear("CQ K1ABC ")
  const [lane] = await lanesOf(decoder, ctxWith(() => null), { listen: "pitch", pitch: 650 })
  assert.deepEqual(lane.header.menu?.map((item) => item.event), ["all"])
  const answer = await click(decoder, lane.header.id!, "all")
  assert.equal(modems[0].searches, 1)
  assert.deepEqual(answer.config, { listen: "all" })
})

// Clear floats over the copy: a control in a row of its own would take a
// line of copy from every pane, and one drawn first would be painted over.
test("Clear sits in the pane's top right corner, over the copy, and is the last thing drawn", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ K1ABC ")
  const content = (await decoder.render(args(), ctxWith(() => null))) as { scene: { controls: { id: string; x?: number; y?: number; width?: number; height?: number }[] } }
  const controls = content.scene.controls
  const clear = controls.at(-1)!
  assert.equal(clear.id, "clear")
  assert.equal(clear.x! + clear.width!, ENV.width - 8)
  const copy = controls.find((control) => control.id.startsWith("copy:"))!
  assert.ok(clear.y! < copy.y! && clear.y! + clear.height! > copy.y!, "it overlaps the copy's top")
})

test("another pane steering the decoder the other way says so, and a click on that takes it back", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  await Promise.resolve()
  modems[0].onstate!({ kind: "cw", problem: null, searching: false } as unknown as Parameters<NonNullable<ModemHandle["onstate"]>>[0])
  const content = (await decoder.render(args(), ctxWith(() => null))) as { scene: { controls: { id: string; runs?: Run[] }[] } }
  const status = content.scene.controls.find((control) => control.id === "status")!.runs![0]
  assert.equal(status.event, "start")
  await click(decoder, "status", "start")
  assert.equal(modems[0].searches, 2)
})

// Most of a lane's copy is neither a call nor an exchange: greyed only where
// those are, the noise the modem doubts reads as surely as a clean CQ.
test("a word that is no call or exchange is as grey as the modem doubts it, bold when it is sure, and the space after it is not", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ ", { confidence: 0.9 })
  modems[0].hear("TU ", { confidence: 0.85 })
  modems[0].hear("TEST ", { confidence: 0.5 })
  modems[0].hear("EEE ", { confidence: 0.3 })
  modems[0].hear("III ", { confidence: 0.2 })
  const runs = await runsOf(decoder, ctxWith(() => null))
  const runOf = (word: string) => runs.find((run) => run.text.includes(word))!
  assert.deepEqual(lookOf(runOf("CQ")), { weight: 700 })
  assert.equal(runOf("CQ").text, "CQ", "the space after a bold word is not bold")
  assert.deepEqual(lookOf(runOf("TU")), { weight: undefined }, "under 90%: the text color, not bold")
  assert.equal(runOf("TEST").color, palette(3))
  assert.equal(runOf("EEE").color, palette(5))
  assert.equal(runOf("III").color, palette(6), "a quarter or less: the palest")
  assert.deepEqual(runOf("TEST").menu?.map((item) => item.label), ["Decoded 50% sure"], "a click or right-click on any word says how sure")
  assert.equal(runOf("TEST").event, undefined, "with no event, a click opens the menu")
})

// The app draws no hover labels: the run's menu is the one place the
// operator can read the modem's own figure for a word.
test("a call's menu says how sure the modem is of it, first", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC ", { confidence: 0.824 })
  const run = (await runsOf(decoder, ctxWith(() => null))).find((candidate) => candidate.text === "K1ABC")!
  assert.deepEqual(
    run.menu?.map((item) => item.label),
    ["Decoded 82% sure", "Use K1ABC as the call"],
  )
  await click(decoder, run.id!, "sure")
})

test("each station's header has a hairline under it, in the theme's divider color", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ K1ABC ", { audioHz: 610 })
  modems[0].hear("W9XYZ ", { streamId: 2, audioHz: 720 })
  const content = (await decoder.render(args(), ctxWith(() => null))) as {
    scene: { layers: { id: string; y: number; svg?: string }[]; controls: { id: string; y?: number; height?: number }[] }
  }
  const { layers, controls } = content.scene
  assert.equal(layers.length, 2)
  for (const layer of layers) {
    const key = layer.id.slice(5)
    const head = controls.find((control) => control.id === `head:${key}`)!
    const copy = controls.find((control) => control.id === `copy:${key}`)!
    assert.ok(layer.y >= head.y! + head.height! && layer.y < copy.y!, "between the header and the copy")
    assert.match(layer.svg!, /fill="#cccccc"/)
  }
})
