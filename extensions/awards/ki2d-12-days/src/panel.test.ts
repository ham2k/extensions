// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What the 12 Days panel reads and shows. The calls are reissued 1x2s, so a
// contact or a spot outside the event's window is a stranger; a contact made
// under another station's call is not the operator's; and a tap that tunes
// to the wrong spot sends the operator to an empty frequency.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { BoardSpot, JSONValue, PanelRenderArgs, PanelScene, PanelSceneEvent, SuggestedQso } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { BACKDROP, cardsFor, claimsFromLog, claimsIn, contactsIn, fmtMHz, holderOf, lookFor, spotToTune, spotsOf, twelveDaysPanel } from "./panel.ts"
import { EDITIONS } from "./program.ts"

const t = tFor({ locale: "en" })
const event = EDITIONS["2026"]
const at = { edition: "2026", event }
const DEC_20 = Date.UTC(2026, 11, 20, 18, 30)

function qso(their: string, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { uuid: their, startAtMillis: DEC_20, our: { call: "KI2D" }, their: { call: their }, band: "20m", mode: "SSB", ...extra }
}

function spot(call: string, freq: number, minutesAgo: number, mode = "SSB"): BoardSpot {
  return { their: { call }, freq, mode, band: "20m", spot: { timeInMillis: DEC_20 - minutesAgo * 60_000, source: "pota" } } as BoardSpot
}

test("the log read takes every operation with contacts in the window, and only those contacts", async () => {
  const asked: string[] = []
  const ctx = {
    locale: "en",
    listOperations: async () => [
      { uuid: "home", startAtMillisMin: Date.UTC(2026, 0, 1), startAtMillisMax: Date.UTC(2026, 11, 31) },
      { uuid: "summer", startAtMillisMin: Date.UTC(2026, 6, 1), startAtMillisMax: Date.UTC(2026, 6, 2) },
      { uuid: "empty", startAtMillisMin: null, startAtMillisMax: null },
    ],
    getQsos: async (uuid: string) => {
      asked.push(uuid)
      return [qso("W2P"), qso("W2T", { startAtMillis: Date.UTC(2026, 6, 4) })]
    },
  } as unknown as Parameters<typeof contactsIn>[2]
  const qsos = await contactsIn(event, undefined, ctx)
  assert.deepEqual(asked, ["home"], "an operation all before the event is never read")
  assert.deepEqual(
    qsos.map((each) => (each.their as Record<string, JSONValue>).call),
    ["W2P"],
    "W2T in July is someone else",
  )
})

// The checklist the app keeps is the point: a pane that read the log anyway
// would claim every contact in the window on every spot, the cost it exists
// to spare. Where the app keeps none, the log is the only way to count.
test("what is worked is the app's checklist where it keeps one, else the log's", async () => {
  let readLog = false
  const log = {
    listOperations: async () => [{ uuid: "home", startAtMillisMin: DEC_20, startAtMillisMax: DEC_20 }],
    getQsos: async () => {
      readLog = true
      return [qso("W2T")]
    },
  }
  const ctx = (extra: object) => ({ locale: "en", ...log, ...extra }) as unknown as Parameters<typeof claimsIn>[2]
  const asked: Record<string, JSONValue>[] = []
  const kept = await claimsIn(
    at,
    undefined,
    ctx({
      getChecklist: async (options: Record<string, JSONValue>) => {
        asked.push(options)
        return [{ holder: "KI2D", ref: "W2P", band: null, mode: null, level: "confirmed" }]
      },
    }),
  )
  assert.deepEqual(asked, [{ program: "ki2d-12-days", edition: "2026" }])
  assert.equal(readLog, false, "with a checklist kept, the log is never read")
  assert.deepEqual(cardsFor(at, kept, "KI2D", {}, DEC_20, t).days.map((gift) => [gift.call, gift.worked, gift.confirmed]).slice(0, 2), [
    ["W2P", true, true],
    ["W2T", false, false],
  ])

  const counted = await claimsIn(at, undefined, ctx({ getChecklist: async () => null }))
  assert.equal(readLog, true)
  assert.deepEqual(counted.map((claim) => claim.ref), ["W2T", "W2T"], "the station, and its band in its mode")
  readLog = false
  assert.equal((await claimsIn(at, undefined, ctx({}))).length, 2, "an app older than the checklist read")
  assert.equal(readLog, true)
})

// Claims are remembered by the contact object, which the log copy replaces
// when the contact changes: remembered by uuid instead, an edited contact
// would keep counting what it no longer is.
test("a contact edited is claimed again", () => {
  const first = Object.freeze(qso("W2P"))
  assert.deepEqual(claimsFromLog([first], "2026").map((claim) => claim.ref), ["W2P", "W2P"])
  assert.deepEqual(claimsFromLog([first], "2026").map((claim) => claim.ref), ["W2P", "W2P"], "the same contact, the same claims")
  const edited = Object.freeze(qso("W2P", { their: { call: "W2T" } }))
  assert.deepEqual(claimsFromLog([edited], "2026").map((claim) => claim.ref), ["W2T", "W2T"])
})

// The picture's bytes in every render are what a spot-driven pane cannot
// afford to send; its name, and the file in the bundle, are enough.
test("the festive look names the backdrop in the bundle, and the bundle has it", async () => {
  assert.equal(lookFor({}, undefined).backdrop, BACKDROP)
  assert.equal(lookFor({ look: "app" }, undefined).backdrop, undefined)
  const { stat } = await import("node:fs/promises")
  assert.ok((await stat(new URL(`../${BACKDROP}`, import.meta.url))).size > 0)
})

test("a card is worked by the operation's own station only, with its bands, and a confirmation shows", () => {
  const qsos = [
    qso("W2P"),
    qso("W2P/4", { band: "40m", mode: "CW", qsl: { lotw: { received: true } } }),
    qso("W2T", { our: { call: "W2CLUB" } }),
  ]
  const content = cardsFor(at, claimsFromLog(qsos, "2026"), "KI2D", {}, DEC_20, t)
  const [w2p, w2t] = content.days
  assert.equal(w2p.worked, true)
  assert.equal(w2p.confirmed, true)
  assert.equal(w2p.detail, "CW 40m; SSB 20m")
  assert.equal(w2t.worked, false, "a contact made as the club station is the club's")
  assert.equal(content.headline, "1 of 12 gifts · 6 days left")
  assert.equal(content.award, "Certificate")
  assert.equal(cardsFor(at, claimsFromLog(qsos, "2026"), undefined, {}, DEC_20, t).days[1].worked, true, "with no operation open, every station's count")
  // Contacts are logged under the first of several station calls; the whole
  // field matches none of them, and every card would read not worked.
  assert.equal(holderOf({ stationCall: "ki2d/p, K2XYZ" }), "KI2D")
})

test("a station on the air shows its newest spot in each mode, and only while the event is on", () => {
  const spots = [
    spot("W2P", 14245, 12),
    spot("W2P", 14250, 6, "USB"),
    spot("W2P", 7185.5, 3, "CW"),
    spot("W2P", 7030, 9, "CW"),
    spot("K1ABC,W2D", 21300, 1),
    spot("W2X", 14200, 1),
  ]
  const found = spotsOf(event, spots, DEC_20)
  assert.deepEqual(Object.keys(found).sort(), ["W2D", "W2P"], "a merged spot names W2D among others")
  assert.deepEqual(found.W2P.map((each) => each.freq), [7185.5, 14250], "the newest CW and the newest SSB, either sideband, newest first")
  assert.deepEqual(spotsOf(event, spots, Date.UTC(2026, 11, 1)), {}, "W2P spotted before the event is someone else")

  const card = cardsFor(at, [], "KI2D", found, DEC_20, t).days[0]
  assert.deepEqual(card.spots, [{ text: "7.1855 CW · 3m", strong: true }, { text: "14.250 SSB · 6m", strong: true }], "with no mode being logged, every spot in bold")
  const loggingSsb = cardsFor(at, [], "KI2D", found, DEC_20, t, "SSB").days[0]
  assert.deepEqual(loggingSsb.spots?.map((each) => each.strong), [false, true], "logging SSB, the SSB spot in bold")
  assert.equal(card.description, "W2P, Partridge in a Pear Tree, not worked yet, on the air on 7.1855 CW, 14.250 SSB")
  assert.equal(cardsFor(at, [], "KI2D", found, DEC_20, t).days[1].spots, undefined, "a station not spotted has no spot lines")
  assert.equal(fmtMHz(14245), "14.245")
})

test("a tap tunes to the spot in the mode being logged, else the newest", () => {
  const spots = [spot("W2P", 7030, 2, "CW"), spot("W2P", 14250, 6, "USB")]
  assert.equal(spotToTune(spots, "SSB")?.freq, 14250)
  assert.equal(spotToTune(spots, "CW")?.freq, 7030)
  assert.equal(spotToTune(spots, "FT8")?.freq, 7030, "no spot in the mode: the newest")
  assert.equal(spotToTune(spots, undefined)?.freq, 7030)
  assert.equal(spotToTune(undefined, "SSB"), undefined)
})

test("the pane reads the mode being logged only while a station is spotted", async () => {
  const panel = twelveDaysPanel({ suggestQso: async () => ({ accepted: true }), updateDraft: async () => ({ accepted: true }) })
  const render = (spots: BoardSpot[]) =>
    panel.render(
      { panelKey: "gifts", operation: {}, qsoCount: 0, config: {}, reason: "spots", clock: { nowMillis: DEC_20, realNowMillis: DEC_20 } },
      { locale: "en", listOperations: async () => [], getQsos: async () => [], getSpots: async () => spots } as never,
    )
  assert.deepEqual((await render([spot("W2P", 14245, 2)])).triggers, ["qso"])
  assert.equal((await render([])).triggers, undefined)
})

test("tapping a card puts the station in the logging fields, on its spot when it has one", async () => {
  const suggested: { qso: SuggestedQso; operationUuid?: string }[] = []
  const drafted: unknown[] = []
  const panel = twelveDaysPanel({
    suggestQso: async (args) => (suggested.push(args), { accepted: true }),
    updateDraft: async (patch, options) => (drafted.push([patch, options]), { accepted: true }),
  })
  const ctx = { locale: "en", getSpots: async () => [spot("W2P/4", 14245, 2)] } as never
  const args = (controlId: string) =>
    ({
      panelKey: "gifts",
      operation: { uuid: "op1" },
      qsoCount: 0,
      config: {},
      reason: "event",
      clock: { nowMillis: DEC_20, realNowMillis: DEC_20 },
      event: { controlId, action: "pick", phase: "activate", sequence: 1 },
    }) as PanelRenderArgs & { event: PanelSceneEvent }
  await panel.onEvent!(args("card-W2P"), ctx)
  await panel.onEvent!(args("card-W2T"), ctx)
  assert.deepEqual(suggested, [{ qso: { their: { call: "W2P/4" }, freq: 14245, band: "20m", mode: "SSB" }, operationUuid: "op1" }])
  // A suggestion with no frequency would leave the new contact with no band.
  assert.deepEqual(drafted, [[{ their: { call: "W2T" } }, { operationUuid: "op1" }]], "a station not spotted gets the call alone, without replacing the contact")

  // A refused tap that answered quietly would leave the operator tapping a
  // card that does nothing; thrown, the pane says it failed.
  const refusing = twelveDaysPanel({ suggestQso: async () => ({ accepted: false }), updateDraft: async () => ({ accepted: false }) })
  await assert.rejects(refusing.onEvent!(args("card-W2T"), ctx), /W2T could not be put in the logging fields/)
  await assert.rejects(refusing.onEvent!(args("card-W2P"), ctx), /W2P could not be put in the logging fields/)
})

test("the certificate opens K2RYD's page, who issues it", async () => {
  const panel = twelveDaysPanel({ suggestQso: async () => ({ accepted: true }), updateDraft: async () => ({ accepted: true }) })
  const event = { controlId: "certificate", action: "certificate", phase: "activate", sequence: 1 } as PanelSceneEvent
  const answer = await panel.onEvent!({ panelKey: "gifts", operation: {}, qsoCount: 0, config: {}, reason: "event", event }, { locale: "en" } as never)
  assert.equal((answer as { openUrl?: string }).openUrl, "https://www.qrz.com/db/K2RYD")
  assert.equal(cardsFor(at, claimsFromLog([qso("W2P")], "2026"), "KI2D", {}, DEC_20, t).awardDescription, "Certificate, on K2RYD’s QRZ.com page")
})

test("the panel renders a scene with a card and a button for every station", async () => {
  const panel = twelveDaysPanel({ suggestQso: async () => ({ accepted: true }), updateDraft: async () => ({ accepted: true }) })
  const ctx = { locale: "en", listOperations: async () => [], getQsos: async () => [], getSpots: async () => [] } as never
  const result = await panel.render({ panelKey: "gifts", operation: {}, qsoCount: 0, config: {}, reason: "show", clock: { nowMillis: DEC_20, realNowMillis: DEC_20 } }, ctx)
  assert.equal(result.kind, "scene")
  const scene = (result as { scene: PanelScene }).scene
  assert.equal(scene.controls?.length, 14)
  assert.ok(scene.layers.some((layer) => layer.text?.literal === "🎄 12 Days of Christmas 2026"))
})

// The checklist takes a contact in a moment after it is logged: rendered at
// `qsoLogged` alone, the card for the station just worked would stay unworked
// until a spot or the hourly tick woke the pane.
test("the pane wakes when the app's checklist changes, as well as when the log does", async () => {
  const panel = twelveDaysPanel({ suggestQso: async () => ({ accepted: true }), updateDraft: async () => ({ accepted: true }) })
  const [descriptor] = await panel.getPanels({} as never, { locale: "en" } as never)
  assert.ok(descriptor.on?.includes("qsoLogged"))
  assert.ok(descriptor.on?.includes("checklist" as never))
})
