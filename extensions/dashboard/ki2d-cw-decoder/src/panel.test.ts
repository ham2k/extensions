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

import { createDecoder, type DecoderHost, huesOf, paletteOf, type Shade } from "./panel.ts"
import { COPY_KEPT, DecoderSession, LANES_MAX } from "./session.ts"

/// A run's look: its weight, and its color where it has one.
const lookOf = (run: { weight?: number; color?: string }) => ({ weight: run.weight, ...(run.color != null ? { color: run.color } : {}) })

const ENV = { width: 400, height: 240, typography: {}, colors: { onSurface: "#000000", surface: "#ffffff", outlineVariant: "#cccccc", "band.40m": "#1686F0", "band.12m": "#E69119" } } as unknown as PanelEnvironment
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
  hear(text: string, options: { final?: boolean; at?: number; confidence?: number; streamId?: number; audioHz?: number; voice?: number; own?: boolean } = {}) {
    this.ontext!({
      streamId: options.streamId ?? 1,
      text,
      final: options.final ?? true,
      timeMillis: options.at ?? 0,
      confidence: options.confidence,
      ...(options.audioHz != null ? { audioHz: options.audioHz } : {}),
      ...(options.voice != null ? { voice: options.voice } : {}),
      ...(options.own === true ? { own: true } : {}),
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
  background?: string
  strikethrough?: boolean
  style?: string
  width?: number
}

interface Shown {
  pill: Run
  runs: Run[]
}

/// Each message the transcript shows, oldest first: its pill and its copy.
async function lanesOf(decoder: ReturnType<typeof createDecoder>, ctx: HookContext, config: Record<string, JSONValue> = {}, qsoCount = 0): Promise<Shown[]> {
  const content = (await decoder.render(args(config, qsoCount), ctx)) as {
    kind: string
    scene: { controls: { id: string; runs?: Run[] }[]; strings: Record<string, string> }
  }
  assert.equal(content.kind, "scene")
  const copy = content.scene.controls.find((control) => control.id === "copy")
  const shown: Shown[] = []
  for (const run of copy?.runs ?? []) {
    if (run.id?.startsWith("lane:")) shown.push({ pill: run, runs: [] })
    else shown.at(-1)!.runs.push(run)
  }
  // The space after a pill and the line break before the next are the transcript's, not the copy's.
  for (const message of shown) {
    assert.equal(message.runs.shift()?.text, " ")
    if (message !== shown.at(-1)) assert.equal(message.runs.pop()?.text, "\n")
  }
  return shown
}

/// Every message's copy, one after another.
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

// The station is what the pill's color says: two stations side by side in
// one color would read as one.
test("each over is a message in the order it was read, its pill saying the station's pitch and speed in the station's own color", async () => {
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
    ["CQ TEST K1ABC ", "W9XYZ K1ABC "],
  )
  assert.equal(lanes[0].pill.text, "720 Hz · 28 WPM")
  assert.equal(lanes[1].pill.text, "610 Hz")
  // One width for every pill, so each over's copy starts in the same place.
  assert.deepEqual(
    lanes.map((lane) => [lane.pill.style, lane.pill.width]),
    [
      ["label", lanes[0].pill.width],
      ["label", lanes[0].pill.width],
    ],
  )
  assert.ok(lanes[0].pill.width! > 0)
  assert.deepEqual(
    lanes.map((lane) => [lane.pill.background, lane.pill.color]),
    [
      ["band.40m", "#FFFFFF"],
      ["band.12m", "#000000"],
    ],
  )
  assert.deepEqual(
    lanes[0].pill.menu?.map((item) => item.event),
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
  const answer = await click(decoder, lane.pill.id!, "follow")
  assert.deepEqual(modems[0].tracks, [712])
  assert.deepEqual(answer.config, { listen: "pitch", pitch: 712 })
})

// A quiet station's overs sit among the others' in the transcript: dropped
// by time, they would leave a hole in the middle of it.
test("a station gone quiet keeps its messages, until more have gone quiet than the pane keeps, the least lately heard going first", async () => {
  const { decoder, modems, clock } = harness()
  await place(decoder)
  for (let id = 1; id <= LANES_MAX + 1; id++) {
    modems[0].onstream!({ id, state: "locked", tracked: false, widthHz: 100 })
    modems[0].hear(`W${id}XYZ `, { streamId: id, at: id })
    clock.now += 1_000
    // The first station is still sending: it is never the one dropped.
    if (id > 1) modems[0].onstream!({ id, state: "lost", tracked: false, widthHz: 100 })
  }
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.equal(lanes.length, LANES_MAX)
  assert.deepEqual(
    lanes.slice(0, 3).map((lane) => textOf(lane.runs)),
    ["W1XYZ ", "W3XYZ ", "W4XYZ "],
  )
  // A stream the modem numbers afresh is a new station, not the lost one.
  modems[0].onstream!({ id: 2, state: "locked", tracked: false, widthHz: 100 })
  modems[0].hear("W9XYZ ", { streamId: 2, at: 100 })
  assert.equal(textOf((await lanesOf(decoder, ctxWith(() => null))).at(-1)!.runs), "W9XYZ ")
})

// Noise comes and goes all evening: counted against the most a pane keeps,
// each burst of it would push a quiet station's messages out and show
// nothing in their place.
test("noise the pane does not show takes no station's place among those it keeps", async () => {
  const { decoder, modems, clock } = harness()
  await place(decoder)
  for (let id = 1; id <= LANES_MAX; id++) {
    modems[0].onstream!({ id, state: "locked", tracked: false, widthHz: 100 })
    modems[0].hear(`W${id}XYZ `, { streamId: id, at: id })
    clock.now += 1_000
    modems[0].onstream!({ id, state: "lost", tracked: false, widthHz: 100 })
  }
  const stations = Array.from({ length: LANES_MAX }, (_, i) => `W${i + 1}XYZ `)
  modems[0].onstream!({ id: 99, state: "locked", tracked: false, widthHz: 100, wpm: 22 })
  modems[0].hear("EE TTT ", { streamId: 99, at: 99 })
  assert.deepEqual(
    (await lanesOf(decoder, ctxWith(() => null))).map((lane) => textOf(lane.runs)),
    stations,
  )
  modems[0].onstream!({ id: 99, state: "lost", tracked: false, widthHz: 100 })
  assert.deepEqual(
    (await lanesOf(decoder, ctxWith(() => null))).map((lane) => textOf(lane.runs)),
    stations,
  )
})

// A contest QSO goes back and forth faster than the pause that ends an over:
// added to the station's message from before, its reply sorts above the
// answer it replies to. Noise between them takes no turn, or every burst of
// it would cut a station's message in pieces.
test("each station's turn is a message of its own in the order sent, however quick the exchange, and noise takes no turn", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ TEST K1ABC ", { streamId: 1, at: 0 })
  modems[0].hear("W9XYZ ", { streamId: 2, at: 3_000 })
  modems[0].hear("W9XYZ ", { streamId: 1, at: 5_000 })
  modems[0].hear("EE ", { streamId: 3, at: 5_500 })
  modems[0].hear("5NN 5 ", { streamId: 1, at: 6_000 })
  assert.deepEqual(
    (await lanesOf(decoder, ctxWith(() => null))).map((lane) => textOf(lane.runs).trim()),
    ["CQ TEST K1ABC", "W9XYZ", "W9XYZ 5NN 5"],
  )
})

// The transcript is one radio's: what the operator sent on the other, left
// in it, would sort among this radio's stations as though sent to them.
test("switched to another radio, the pane shows none of what the operator sent on the first", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("TU 5NN 4 ", { own: true })
  assert.equal((await lanesOf(decoder, ctxWith(() => null))).length, 1)
  assert.deepEqual(await lanesOf(decoder, ctxWith(() => null), { radio: "B" }), [])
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

test("a pause between overs starts a new message, and another station's over read meanwhile shows between the two", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC ", { at: 0 })
  modems[0].hear("TEST ", { at: 1_000 })
  modems[0].hear("W9XYZ ", { at: 6_000, streamId: 2 })
  modems[0].hear("CQ K1ABC ", { at: 10_000 })
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(
    lanes.map((lane) => textOf(lane.runs)),
    ["CQ K1ABC TEST ", "W9XYZ ", "CQ K1ABC "],
  )
  assert.equal(lanes[0].pill.background, lanes[2].pill.background, "one station, one color")
})

// A caller answering on the run station's pitch shares its stream, well
// inside a pause: without the modem's word on who sent what, the two run
// together on one line. A station the modem only thinks changed, sending on
// at once, is one fist's slip: split off, its words would stand alone.
test("another station taking its turn on a stream starts a message in its own color, and one sending on at once does not", async () => {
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
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(
    lanes.map((lane) => textOf(lane.runs)),
    ["CQ K1ABC ", "N0DEV N0DEV"],
  )
  assert.notEqual(lanes[0].pill.background, lanes[1].pill.background)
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
  assert.deepEqual(lane.pill.menu?.map((item) => item.event), ["all"])
  const answer = await click(decoder, lane.pill.id!, "all")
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
  const copy = controls.find((control) => control.id === "copy")!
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

// Noise and key clicks read as runs of single elements: shown, they fill
// the transcript with stations that are not there.
test("a stream of nothing but dits, dahs and unsure marks is not shown, and is dropped once gone quiet", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: false, widthHz: 100, wpm: 22 })
  modems[0].hear("EE TTT E?E <HH>I5 *S ", { streamId: 1 })
  modems[0].onstream!({ id: 2, state: "locked", tracked: false, widthHz: 100, wpm: 22 })
  modems[0].hear("DE TU ", { streamId: 2 })
  assert.deepEqual(
    (await lanesOf(decoder, ctxWith(() => null))).map((lane) => textOf(lane.runs)),
    ["DE TU "],
  )
  modems[0].onstream!({ id: 1, state: "lost", tracked: false, widthHz: 100 })
  await lanesOf(decoder, ctxWith(() => null))
  assert.equal(decoder.sessions.get("pane-1")!.session.lanes.length, 1)
})

// The decoder keys noise at its fastest: at that speed real letters come
// out of it too, so only what a station sends in a contact shows it is one.
test("a fast stream shows only once it sends a call, and then with all it sent", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: false, widthHz: 100, wpm: 60 })
  modems[0].hear("RI DV5 ", { streamId: 1 })
  assert.deepEqual(await lanesOf(decoder, ctxWith(() => null)), [])
  modems[0].hear("K1ABC ", { streamId: 1 })
  assert.deepEqual(
    (await lanesOf(decoder, ctxWith(() => null))).map((lane) => textOf(lane.runs)),
    ["RI DV5 K1ABC "],
  )
})

// The operator's sidetone is read on the stream of the station they work,
// at their pitch: merged into its copy, the operator's own call and report
// read as that station's, and the station's answer runs on after them.
test("what the operator sends is their own message under their call, and the station's answer after it is a message of its own", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ TEST W9XYZ ", { at: 0, audioHz: 600 })
  modems[0].ontext!({ streamId: 1, text: "N0DEV ", final: true, timeMillis: 1_000, wpm: 30, own: true } as never)
  modems[0].hear("N0DEV 5NN 5 ", { at: 2_000, audioHz: 600 })
  modems[0].hear("TU 5NN 4 ", { at: 3_000, own: true })
  const content = (await decoder.render({ ...args(), operation: { uuid: "op-1", stationCall: "N0DEV" } }, ctxWith(() => null))) as {
    scene: { controls: { id: string; runs?: Run[] }[] }
  }
  const messages: { pill: Run; runs: Run[] }[] = []
  for (const run of content.scene.controls.find((control) => control.id === "copy")!.runs!) {
    if (run.id?.startsWith("lane:")) messages.push({ pill: run, runs: [] })
    else messages.at(-1)!.runs.push(run)
  }
  assert.deepEqual(
    messages.map(({ pill, runs }) => [pill.text.trim().replace(/\u00a0/g, ""), textOf(runs).trim()]),
    [
      ["600 Hz", "CQ TEST W9XYZ"],
      ["N0DEV · 30 WPM", "N0DEV"],
      ["600 Hz", "N0DEV 5NN 5"],
      ["N0DEV · 30 WPM", "TU 5NN 4"],
    ],
  )
  assert.equal(messages[1].pill.background, "onSurfaceVariant")
  // The operator's own call is no station's to click into the log.
  assert.ok(messages[1].runs.every((run) => run.event == null))
})

// A color that moved from one station to another as others come and go
// would make a station read as someone else mid-QSO.
test("a station keeps its color while it shows, and a new one takes a color no station shown holds", () => {
  const hues = new Map<string, number>()
  assert.deepEqual([...huesOf(["1/-", "2/-", "3/-"], hues)], [["1/-", 0], ["2/-", 1], ["3/-", 2]])
  assert.deepEqual([...huesOf(["2/-", "3/-", "4/-"], hues)], [["2/-", 1], ["3/-", 2], ["4/-", 0]])
})

// The pending text reads apart from the over before it after a pause: kept
// in that over, it would jump to a message of its own once final.
test("text still being read after a pause shows as a message of its own", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].hear("CQ K1ABC ", { at: 0 })
  modems[0].hear("W9X", { at: 8_000, final: false })
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(
    lanes.map((lane) => textOf(lane.runs)),
    ["CQ K1ABC ", "W9X"],
  )
  modems[0].hear("W9XYZ ", { at: 8_500 })
  assert.deepEqual(
    (await lanesOf(decoder, ctxWith(() => null))).map((lane) => textOf(lane.runs)),
    ["CQ K1ABC ", "W9XYZ "],
  )
})

// One rich text control takes 2,000 runs and 20,000 characters: past that
// the app refuses the scene, and the pane shows nothing at all.
test("the transcript leaves out its oldest messages past what one control holds, and keeps the newest", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  const over = "CQ TEST K1ABC ".repeat(200)
  for (let id = 1; id <= 10; id++) modems[0].hear(over + `S${id} `, { streamId: id, at: id, confidence: 0.6 })
  const content = (await decoder.render(args(), ctxWith(() => null))) as { scene: { controls: { id: string; runs?: Run[] }[] } }
  const runs = content.scene.controls.find((control) => control.id === "copy")!.runs!
  assert.ok(runs.length <= 2_000, `${runs.length} runs`)
  assert.ok(textOf(runs).length <= 20_000, `${textOf(runs).length} characters`)
  assert.ok(textOf(runs).endsWith("S10 "))
  assert.ok(!textOf(runs).includes("S1 "))
})
