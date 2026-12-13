// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// A Test Operation's self-spot, through `postSelfSpot`. The app appends both
// the /TEST suffix and a multi-station operator suffix before the hook sees
// the call, so what arrives is `KI2D/TEST/OP1`. An extension that stops
// recognising that as a test call posts a LIVE spot to a real park nobody is
// at — the one failure the K-TEST sandbox exists to prevent, and one no local
// check can see.

import { test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"

const sent: { url: string; body?: string }[] = []
/// What the stand-in POTA server answers a spot for [activator] with.
let respond = (_activator: string) => ({ status: 200, body: "{}" })
/// What the stand-in POTA server lists as its activator spots.
let listed: Record<string, unknown>[] = []

const pota = await loadExtension(() => import("./index.ts"), {
  hostCalls: {
    fetch: (params) => {
      const request = params as unknown as { url: string; body?: string }
      if (request.url.endsWith("/spot/activator")) return { status: 200, body: JSON.stringify(listed) }
      sent.push(request)
      return respond(JSON.parse(request.body ?? "{}").activator)
    },
  },
})

const listedSpot = {
  spotId: 1,
  activator: "N0CALL",
  frequency: "14285",
  mode: "SSB",
  reference: "US-1234",
  name: "Okefenokee",
  locationDesc: "US-GA",
  spotTime: "2026-12-12T15:00:00",
  spotter: "N0CALL",
  comments: "",
  source: "Web",
  count: 1,
  otherReferences: null,
}

/// The body of the one spot [refs] post as a self-spot.
async function selfSpotBody(refs: Record<string, unknown>[]): Promise<Record<string, unknown>> {
  sent.length = 0
  const result = (await pota.runHook("spots", "postSelfSpot", {
    operation: { stationCall: "KI2D", refs },
    freq: 14285,
    mode: "SSB",
  })) as { ok: boolean }
  assert.equal(result.ok, true)
  assert.equal(sent.length, 1)
  return JSON.parse(sent[0].body ?? "{}")
}

test("a listed n-fer reaches the board as one spot carrying every park", async () => {
  // A spot carrying only `reference` logs the hunter one park of the three
  // they worked, and the other two go unclaimed.
  listed = [{ ...listedSpot, otherReferences: "US-3752,US-2195" }, listedSpot]
  const [nfer, single] = (await pota.runHook("spots", "fetchSpots", {}, { ctx: { online: true } })) as {
    refs: { ref: string; type: string; location?: string }[]
    spot: { label: string }
  }[]
  assert.deepEqual(nfer.refs, ["US-1234", "US-3752", "US-2195"].map((ref) => ({ ref, type: "pota", location: "US-GA" })))
  assert.equal(nfer.spot.label, "US-1234 US-3752 US-2195: GA • Okefenokee")
  assert.deepEqual(single.refs, [{ ref: "US-1234", type: "pota", location: "US-GA" }])
  assert.equal(single.spot.label, "US-1234: GA • Okefenokee")
})

test("a listed n-fer repeating its lead park, or carrying junk, still lists each park once", async () => {
  // A throw on one malformed entry empties the whole board, every other
  // activator's spot with it.
  listed = [
    { ...listedSpot, otherReferences: " US-3752 , US-1234,," },
    { ...listedSpot, spotId: 2, activator: "N1CALL", otherReferences: ["US-3752", null, 7] },
  ]
  const spots = (await pota.runHook("spots", "fetchSpots", {}, { ctx: { online: true } })) as { refs: { ref: string }[] }[]
  assert.deepEqual(
    spots.map((spot) => spot.refs.map((r) => r.ref)),
    [["US-1234", "US-3752"], ["US-1234", "US-3752"]],
  )
})

test("a one-park self-spot posts the shape a server without n-fers takes", async () => {
  // An unknown key in a one-park spot risks a server that predates n-fers
  // refusing every spot, not only the n-fers.
  const body = await selfSpotBody([{ type: "potaActivation", ref: "US-1234", location: "US-GA" }])
  assert.equal(body.reference, "US-1234")
  assert.equal("otherReferences" in body, false)
  assert.equal("locationDesc" in body, false)
})

test("an n-fer self-spot names its other parks and their area, not a comment", async () => {
  const body = await selfSpotBody([
    { type: "potaActivation", ref: "US-1234", location: "US-GA" },
    { type: "potaActivation", ref: "US-3752", location: "US-GA" },
  ])
  assert.equal(body.reference, "US-1234")
  assert.deepEqual(body.otherReferences, ["US-3752"])
  assert.equal(body.locationDesc, "US-GA")
  assert.equal(body.comments, "")
})

test("a park across several states narrows the n-fer to the one it shares, or the one its activator picked", async () => {
  // Sending the trail's whole `US-GA,US-FL` as the area, or leaving it out,
  // has POTA refuse a spot whose parks all sit in Georgia.
  const trail = { type: "potaActivation", ref: "US-4556", location: "US-GA,US-FL", locationChoices: ["GA", "FL"] }
  const shared = await selfSpotBody([trail, { type: "potaActivation", ref: "US-1234", location: "US-GA" }])
  assert.deepEqual(shared.otherReferences, ["US-1234"])
  assert.equal(shared.locationDesc, "US-GA")

  const picked = await selfSpotBody([{ ...trail, state: "FL" }, { type: "potaActivation", ref: "US-0500", location: "US-FL" }])
  assert.deepEqual(picked.otherReferences, ["US-0500"])
  assert.equal(picked.locationDesc, "US-FL")
})

test("an n-fer whose one shared area is unconfirmed posts its first park, listing the rest in the comment", async () => {
  // An n-fer without a single `locationDesc` risks POTA refusing it, and a
  // refused spot posts not even the first park.
  const trail = (ref: string) => ({ type: "potaActivation", ref, location: "US-GA,US-FL", locationChoices: ["GA", "FL"] })
  for (const refs of [
    [trail("US-4556"), trail("US-4557")],
    [{ type: "potaActivation", ref: "US-1234", location: "US-GA" }, { type: "potaActivation", ref: "US-9999" }],
    [{ type: "potaActivation", ref: "US-9999" }, { type: "potaActivation", ref: "US-1234", location: "US-GA" }],
  ]) {
    const body = await selfSpotBody(refs)
    assert.equal(body.reference, refs[0].ref)
    assert.equal("otherReferences" in body, false)
    assert.equal("locationDesc" in body, false)
    assert.equal(body.comments, `2-fer: ${refs.map((r) => r.ref).join(" ")}`)
  }
})

test("parks in another area stay out of the n-fer and are named in the comment", async () => {
  // POTA refuses an n-fer across areas outright; dropping the odd park
  // silently would hide a park the activator is on from every hunter.
  const body = await selfSpotBody([
    { type: "potaActivation", ref: "US-1234", location: "US-GA" },
    { type: "potaActivation", ref: "US-0500", location: "US-FL" },
    { type: "potaActivation", ref: "US-3752", location: "US-GA" },
  ])
  assert.equal(body.reference, "US-1234")
  assert.deepEqual(body.otherReferences, ["US-3752"])
  assert.equal(body.locationDesc, "US-GA")
  assert.equal(body.comments, "3-fer: US-1234 US-0500 US-3752")
})

test("spotting a hunted n-fer QSO posts every park it hunted", async () => {
  sent.length = 0
  const qso = {
    their: { call: "N0CALL" },
    our: { call: "KI2D" },
    freq: 14285,
    refs: [{ type: "pota", ref: "US-1234", location: "US-GA" }, { type: "pota", ref: "US-3752", location: "US-GA" }],
  }
  const result = (await pota.runHook("spots", "postOtherSpot", { qso })) as { ok: boolean }
  assert.equal(result.ok, true)
  const body = JSON.parse(sent[0].body ?? "{}")
  assert.equal(body.reference, "US-1234")
  assert.deepEqual(body.otherReferences, ["US-3752"])
  assert.equal(body.locationDesc, "US-GA")
})

test("a multi-station Test Operation spots the K-TEST sandbox ref, not its real park", async () => {
  sent.length = 0
  const result = (await pota.runHook("spots", "postSelfSpot", {
    operation: { stationCall: "KI2D/TEST/OP1", refs: [{ type: "potaActivation", ref: "US-0001" }] },
    freq: 14285,
    mode: "SSB",
  })) as { ok: boolean }
  assert.equal(result.ok, true)
  assert.equal(sent.length, 1)
  const body = JSON.parse(sent[0].body ?? "{}")
  assert.equal(body.reference, "K-TEST")
  assert.equal(body.activator, "KI2D/TEST/OP1")
})

test("a multi-call operation posts one spot per call, each spotted by itself", async () => {
  // One spot listing every call reaches a hunter as a single call to log,
  // `KI2D/OP1,NK2Y`, which matches nobody's log.
  sent.length = 0
  const result = (await pota.runHook("spots", "postSelfSpot", {
    operation: { stationCall: "KI2D/OP1, NK2Y", refs: [{ type: "potaActivation", ref: "US-0001" }] },
    freq: 14285,
    mode: "SSB",
  })) as { ok: boolean }
  assert.equal(result.ok, true)
  const bodies = sent.map((r) => JSON.parse(r.body ?? "{}"))
  assert.deepEqual(
    bodies.map((b) => [b.activator, b.spotter]).sort(),
    [["KI2D/OP1", "KI2D/OP1"], ["NK2Y", "NK2Y"]],
  )
})

test("a partly refused multi-call spot names the refused call, its reason, and how many went out", async () => {
  // Reported as a bare failure, the operator resends and posts the call that
  // already went out a second time, while the refused one stays unnamed.
  sent.length = 0
  respond = (activator) => (activator === "NK2Y" ? { status: 400, body: "Invalid activator" } : { status: 200, body: "{}" })
  try {
    const result = (await pota.runHook("spots", "postSelfSpot", {
      operation: { stationCall: "KI2D/OP1,NK2Y", refs: [{ type: "potaActivation", ref: "US-0001" }] },
      freq: 14285,
      mode: "SSB",
    })) as { ok: boolean; message?: string }
    assert.equal(result.ok, false)
    assert.match(result.message ?? "", /NK2Y \(POTA API returned HTTP 400: Invalid activator\)/)
    assert.match(result.message ?? "", /1 other spot/)
    assert.doesNotMatch(result.message ?? "", /KI2D/)
  } finally {
    respond = () => ({ status: 200, body: "{}" })
  }
})

test("spotting a hunted QSO credits the operator as spotter, falling back past an empty our.call", async () => {
  // The spotted call is the activator; posting it as its own spotter (or as
  // nobody) credits the spot to the station that never sent it.
  const qso = { their: { call: "N0CALL" }, refs: [{ type: "pota", ref: "US-0002" }], freq: 14285 }
  for (const [our, spotterCall, expected] of [[{ call: "KI2D/P" }, "N0DEV", "KI2D/P"], [{ call: "" }, "N0DEV", "N0DEV"]] as const) {
    sent.length = 0
    const result = (await pota.runHook("spots", "postOtherSpot", { qso: { ...qso, our }, spotterCall })) as { ok: boolean }
    assert.equal(result.ok, true)
    const body = JSON.parse(sent[0].body ?? "{}")
    assert.equal(body.activator, "N0CALL")
    assert.equal(body.spotter, expected)
  }
})

test("a refused single-call spot reports POTA's reason alone, cut short", async () => {
  // The server's words tell a refused park from an outage, but a proxy's
  // whole HTML error page in the message buries everything else in it.
  sent.length = 0
  const long = "x".repeat(300)
  respond = () => ({ status: 400, body: `  ${long}  ` })
  try {
    const result = (await pota.runHook("spots", "postSelfSpot", {
      operation: { stationCall: "KI2D", refs: [{ type: "potaActivation", ref: "US-0001" }] },
      freq: 14285,
      mode: "SSB",
    })) as { ok: boolean; message?: string }
    assert.equal(result.ok, false)
    assert.equal(result.message, `POTA API returned HTTP 400: ${long.slice(0, 200)}`)
  } finally {
    respond = () => ({ status: 200, body: "{}" })
  }
})

test("a multi-call spot refused for every call claims none went out", async () => {
  // Counting spots that did not go out tells the operator not to resend
  // calls that are in fact unspotted.
  sent.length = 0
  respond = () => ({ status: 503, body: "" })
  try {
    const result = (await pota.runHook("spots", "postSelfSpot", {
      operation: { stationCall: "KI2D/OP1,NK2Y", refs: [{ type: "potaActivation", ref: "US-0001" }] },
      freq: 14285,
      mode: "SSB",
    })) as { ok: boolean; message?: string }
    assert.equal(result.ok, false)
    assert.equal(result.message, "POTA refused the spot for KI2D/OP1 (POTA API returned HTTP 503), NK2Y (POTA API returned HTTP 503)")
  } finally {
    respond = () => ({ status: 200, body: "{}" })
  }
})
