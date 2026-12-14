// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The word an event station gets when its call is spotted elsewhere in its
// mode. A false one, for the operator's own spot left behind by a QSY, cries
// wolf; a missed one leaves two stations on one call.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { BoardSpot, FyiMessageParams, HookContext, JSONValue } from "@ham2k/extension-sdk"

import { eventStationAssistant } from "./assistant.ts"
import { currentWhere, spotsElsewhere } from "./elsewhere.ts"

const NOW = Date.UTC(2026, 11, 16, 14, 0)
const MIN = 60_000

function spot(freq: number, mode: string, minutesAgo: number, call = "W2R"): BoardSpot {
  return { their: { call }, freq, mode, spot: { timeInMillis: NOW - minutesAgo * MIN, source: "dx" } }
}

function contact(freq: number, mode: string, minutesAgo: number): Record<string, JSONValue> {
  return { uuid: `q${freq}-${minutesAgo}`, freq, mode, startAtMillis: NOW - minutesAgo * MIN, their: { call: "K1ABC" } }
}

const SSB_20 = { freq: 14250, mode: "SSB" }

test("a spot of the call on another frequency in the same mode is news", () => {
  const found = spotsElsewhere("W2R", SSB_20, [spot(7185, "SSB", 4), spot(21300, "LSB", 12)], [], NOW)
  assert.deepEqual(found, [{ freq: 7185, minutes: 4 }, { freq: 21300, minutes: 12 }])
})

test("the operator's own frequency, another mode, another call, or an old spot is not", () => {
  const spots = [spot(14251.5, "SSB", 1), spot(7030, "CW", 2), spot(7185, "SSB", 3, "W2P"), spot(7185, "SSB", 20)]
  assert.deepEqual(spotsElsewhere("W2R", SSB_20, spots, [], NOW), [])
})

test("a portable suffix is still the call, and one frequency is named once", () => {
  const found = spotsElsewhere("W2R", SSB_20, [spot(7185, "SSB", 2, "W2R/4"), spot(7186, "SSB", 5)], [], NOW)
  assert.deepEqual(found, [{ freq: 7185, minutes: 2 }])
  assert.deepEqual(spotsElsewhere("W2R", SSB_20, [spot(7185, "SSB", 2, "K1ABC,W2R")], [], NOW), [{ freq: 7185, minutes: 2 }], "a merged spot names W2R among others")
})

test("a spot of where the operator was before a QSY is theirs", () => {
  // Spotted on 40m at 13:50, logging there until 13:55, now on 20m.
  const qsos = [contact(7185, "SSB", 5), contact(14250, "SSB", 1)]
  assert.deepEqual(spotsElsewhere("W2R", SSB_20, [spot(7185, "SSB", 10)], qsos, NOW), [])
  // A contact there long before the spot does not make it theirs.
  assert.deepEqual(spotsElsewhere("W2R", SSB_20, [spot(7185, "SSB", 10)], [contact(7185, "SSB", 60)], NOW), [{ freq: 7185, minutes: 10 }])
})

test("where the operator is: the logging fields, else the last contact", () => {
  assert.deepEqual(currentWhere({ freq: 14250, mode: "USB" }, []), { freq: 14250, mode: "SSB" })
  assert.deepEqual(currentWhere({}, [contact(7030, "CW", 1), contact(14250, "SSB", 30)]), { freq: 7030, mode: "CW" })
  assert.deepEqual(currentWhere({}, [{ ...contact(0, "", 0), band: "event" }, contact(7030, "CW", 1)]), { freq: 7030, mode: "CW" }, "a break or a note is no contact")
  assert.equal(currentWhere(undefined, []), undefined)
})

test("the assistant posts for an event station's operation and takes the line down when it is over", async () => {
  const fyi: (FyiMessageParams | { cleared: string })[] = []
  const host = { fyi: { post: async (params: FyiMessageParams) => void fyi.push(params), clear: async (key: string) => void fyi.push({ cleared: key }) } }
  let spots = [spot(7185, "SSB", 4)]
  let log: Record<string, JSONValue>[] | null = []
  const ctx = { locale: "en", online: true, getQsos: async () => log, getSpots: async () => spots } as unknown as HookContext
  const assistant = eventStationAssistant(host)
  const observe = (operation: Record<string, JSONValue>) =>
    assistant.observe({ assistantKey: "eventStation", operation, qso: { freq: 14250, mode: "SSB" }, qsoCount: 0, config: {}, reasons: ["spots"], clock: { nowMillis: NOW, realNowMillis: NOW } }, ctx)

  await observe({ uuid: "op", stationCall: "W2R", startAtMillisMax: NOW })
  assert.equal(fyi.length, 1)
  assert.equal((fyi[0] as FyiMessageParams).text, "W2R also spotted in SSB on 7.185 (4m ago)")
  assert.equal((fyi[0] as FyiMessageParams).category, "alert")
  assert.ok(((fyi[0] as FyiMessageParams).expiresInSeconds ?? 0) > 0, "a line nobody is left to clear goes on its own")

  // Another open operation, under another call, leaves the line alone.
  await observe({ uuid: "other", stationCall: "KI2D", startAtMillisMax: NOW })
  assert.equal(fyi.length, 1)

  // Without the log, a spot of the frequency just left cannot be told apart.
  log = null
  await observe({ uuid: "op", stationCall: "W2R", startAtMillisMax: NOW })
  assert.deepEqual(fyi[1], { cleared: "spottedElsewhere" })

  log = []
  await observe({ uuid: "op", stationCall: "W2R", startAtMillisMax: NOW })
  spots = []
  await observe({ uuid: "op", stationCall: "W2R", startAtMillisMax: NOW })
  assert.deepEqual(fyi[3], { cleared: "spottedElsewhere" })
})
