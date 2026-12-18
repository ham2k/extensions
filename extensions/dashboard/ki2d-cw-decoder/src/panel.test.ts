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

import { createDecoder, type DecoderHost, WEIGHTS } from "./panel.ts"
import { COPY_KEPT, DecoderSession, LANE_QUIET_MILLIS } from "./session.ts"

const ENV = { width: 400, height: 240, typography: {} } as unknown as PanelEnvironment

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
  close() {
    this.closed = true
  }
  /// The modem reading `text` from a stream, the first by default.
  hear(text: string, options: { final?: boolean; at?: number; confidence?: number; streamId?: number; audioHz?: number } = {}) {
    this.ontext!({
      streamId: options.streamId ?? 1,
      text,
      final: options.final ?? true,
      timeMillis: options.at ?? 0,
      confidence: options.confidence,
      ...(options.audioHz != null ? { audioHz: options.audioHz } : {}),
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
  modems[0].hear("CQ TEST K1ABC ", { audioHz: 610 })
  modems[0].hear("K1ABC W9XYZ ", { streamId: 2, audioHz: 720 })
  const lanes = await lanesOf(decoder, ctxWith(() => null))
  assert.deepEqual(
    lanes.map((lane) => lane.runs.find((run) => run.text === "K1ABC")!.weight),
    [WEIGHTS[2], WEIGHTS[2]],
  )
  assert.equal(lanes[1].runs.find((run) => run.text === "W9XYZ")!.weight, WEIGHTS[1])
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

test("the exchange is read with the contest's fields for the call being copied", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  const modem = modems[0]
  modem.onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modem.hear("K1ABC 5NN 5 TU ")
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
  assert.equal(five.weight, WEIGHTS[2], "read in the exchange's order, once")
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
  const call = (await runsOf(decoder, ctxWith(() => null))).find((run) => run.text === "K1ABC")!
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

test("a call heard once is thinner than the copy around it, and one heard again and again is as bold as it goes, everywhere it shows", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC W9XYZ W9XYZ W9XYZ ")
  const runs = await runsOf(decoder, ctxWith(() => null))
  assert.equal(runs.find((run) => run.text === "K1ABC")!.weight, 300)
  assert.ok(WEIGHTS[1] < 400, "plain copy is drawn at 400")
  assert.deepEqual(
    runs.filter((run) => run.text === "W9XYZ").map((run) => run.weight),
    [700, 700, 700],
  )
})

test("a call that would be a dupe is grey and struck out, one that would not is green, and one not yet judged is neither", async () => {
  const { decoder, modems } = harness({ draft: { set: "A", qso: { band: "20m", mode: "CW" } } })
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC W9XYZ ")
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
  assert.deepEqual(style("K1ABC"), { color: undefined, strikethrough: false })

  answer = { K1ABC: dupe }
  runs = await runsOf(decoder, ctx)
  assert.deepEqual(style("K1ABC"), { color: "worked", strikethrough: true })
  assert.deepEqual(style("W9XYZ"), { color: "positive", strikethrough: false }, "no verdict is no scorer calling it a dupe")
  // The band and mode of the radio's own set, not the contact in front (40m SSB).
  assert.deepEqual(asked[1].K1ABC, { their: { call: "K1ABC" }, band: "20m", mode: "CW" })

  await runsOf(decoder, ctx)
  assert.equal(asked.length, 2, "a verdict stands a while")
})

test("a contact logged has every call judged again", async () => {
  const { decoder, modems } = harness()
  await place(decoder)
  modems[0].onstream!({ id: 1, state: "locked", tracked: true, widthHz: 100 })
  modems[0].hear("CQ K1ABC ")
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
