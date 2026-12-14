// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The USI awards through the `chasing` hook, the way the app calls it.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { honorRoll } from "./chasing.ts"
import islandTable from "./islands.json" with { type: "json" }
import { loadExtension } from "./sdkGapTesting.ts"

const extension = await loadExtension(() => import("./index.ts"))

function qso(uuid: string, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { uuid, our: { call: "KI2D" }, their: { call: "W1AW" }, band: "20m", mode: "SSB", refs: [{ type: "usIslands", ref: "NY011R", name: "Manhattan" }], ...extra }
}

async function claims(...qsos: Record<string, JSONValue>[]): Promise<Record<string, Record<string, JSONValue>[]>> {
  return (await extension.runHook("chasing", "claimsForQsos", { qsos })) as Record<string, Record<string, JSONValue>[]>
}

async function summary(slots: Record<string, JSONValue>[], holder = "KI2D"): Promise<Record<string, Record<string, JSONValue>>> {
  return (await extension.runHook("chasing", "summarizeClaims", { holder, slots })) as Record<string, Record<string, JSONValue>>
}

test("the program is registered under the extension key and describes itself as data", () => {
  const { hook, key } = extension.hooks.find((h) => h.category === "chasing")!
  assert.equal(key, "ham2k-usi")
  assert.equal((hook.program as Record<string, unknown>).editions, "lifetime")
  assert.equal((hook.program as Record<string, unknown>).refLabel, "USI Island")
})

test("every hunted island is a line of the checklist, on any band and in any mode", async () => {
  const { q1 } = await claims(qso("q1", { refs: [{ type: "usIslands", ref: "NY011R", name: "Manhattan" }, { type: "usIslands", ref: "ak1" }] }))
  assert.deepEqual(q1, [
    { holder: "KI2D", ref: "NY011R", band: null, mode: null, level: "worked", label: "Manhattan" },
    { holder: "KI2D", ref: "AK001S", band: null, mode: null, level: "worked" },
  ])
})

test("an island typed two ways is one line, and the activated island is no hunt", async () => {
  const { q1 } = await claims(qso("q1", { refs: [{ type: "usIslandsActivation", ref: "MI062L" }, { type: "usIslands", ref: "AK1" }, { type: "usIslands", ref: "AK001S" }] }))
  assert.deepEqual(q1.map((claim) => claim.ref), ["AK001S"])
})

test("any QSL confirms an island, and USI's own credit verifies it", async () => {
  const answer = await claims(
    qso("eqsl", { qsl: { eqsl: { received: true } } }),
    qso("card", { qsl: { qsl: { received: true }, lotw: { received: false } } }),
    qso("credited", { credits: { "ham2k-usi": { level: "verified" } } }),
    qso("sent", { qsl: { lotw: { sent: true } } }),
  )
  assert.deepEqual([answer.eqsl[0].level, answer.eqsl[0].by], ["confirmed", "eqsl"])
  assert.deepEqual([answer.card[0].level, answer.card[0].by], ["confirmed", "qsl"])
  assert.deepEqual([answer.credited[0].level, answer.credited[0].by], ["verified", "usi"])
  assert.equal(answer.sent[0].level, "worked")
})

test("event markers, deleted contacts and contacts without a uuid claim nothing", async () => {
  const answer = await claims(qso("marker", { band: "event", our: { call: "EVENT" } }), qso("gone", { deleted: true }), qso(""))
  assert.deepEqual(answer, { marker: [], gone: [] })
  assert.deepEqual(await extension.runHook("chasing", "holdersFor", { station: {} }), [])
})

test("portable calls chase the same checklist as the home call", async () => {
  const answer = await claims(qso("portable", { our: { call: "KI2D/P" } }))
  assert.equal(answer.portable[0].holder, "KI2D")
  assert.deepEqual(await extension.runHook("chasing", "holdersFor", { station: { call: "KI2D/M" } }), ["KI2D"])
})

test("the Honor Roll counts confirmed islands, and needs fresh and salt water among them", () => {
  assert.deepEqual(honorRoll(99, 50, 49, false), { reached: undefined, next: 100 })
  assert.deepEqual(honorRoll(120, 120, 0, false), { reached: undefined, next: 100 })
  assert.deepEqual(honorRoll(120, 100, 20, false), { reached: 100, next: 300 })
  assert.deepEqual(honorRoll(1500, 1000, 500, false), { reached: 1500, next: undefined })
  // Only the first level asks for both waters; 300 and up take any mix.
  assert.deepEqual(honorRoll(320, 320, 0, false), { reached: 300, next: 500 })
  // Outside North America the roll starts at 50, of any mix.
  assert.deepEqual(honorRoll(60, 60, 0, true), { reached: 50, next: 100 })
})

function slot(ref: string, level = "confirmed"): Record<string, JSONValue> {
  return { ref, band: null, mode: null, level }
}

test("the tallies count islands, states for WASI and states toward W-ten", async () => {
  const slots = [
    ...Array.from({ length: 10 }, (_, i) => slot(`FL${String(i + 1).padStart(3, "0")}`)),
    slot("NY011R"),
    slot("NY006", "worked"),
    slot("PR001"),
  ]
  const tallies = await summary(slots)
  assert.equal(tallies.islands.total, 13)
  assert.equal(tallies.islands.confirmed, 12)
  assert.equal(tallies.islands.label, "13 USI Islands")
  // Puerto Rico is no state: WASI counts Florida and New York.
  assert.equal(tallies.wasi.total, 2)
  assert.equal(tallies.wasi.label, "WASI: 2 of 50 states")
  assert.equal(tallies.wten.total, 1)
  assert.equal(tallies.wten.summary, "FL")
})

test("W-ten names the state closest to ten when none has them", async () => {
  const tallies = await summary([slot("NY011R"), slot("NY006"), slot("FL001")])
  assert.equal(tallies.wten.total, 0)
  assert.equal(tallies.wten.summary, "Closest: NY, 2 of 10")
})

test("an island logged before and after it qualified is one line", async () => {
  // AK002 has no letter in the island table: a contact stored as AK002L, once
  // the downloaded list had it, fills the same line as one stored as AK002.
  const answer = await claims(qso("before", { refs: [{ type: "usIslands", ref: "AK002" }] }), qso("after", { refs: [{ type: "usIslands", ref: "AK002L" }] }))
  assert.equal(answer.before[0].ref, "AK002")
  assert.equal(answer.after[0].ref, "AK002")
})

test("W-ten never names a territory, which counts for no state", async () => {
  const tallies = await summary([...Array.from({ length: 9 }, (_, i) => slot(`PR${String(i + 1).padStart(3, "0")}`)), slot("NY011R")])
  assert.equal(tallies.wten.summary, "Closest: NY, 1 of 10")
})

test("past the first level, the Honor Roll stops asking for both waters", async () => {
  // 300 confirmed lake and river islands, and no shore.
  const fresh = Object.entries(islandTable.islands as Record<string, string[]>)
    .filter(([, [letter]]) => letter === "L" || letter === "R")
    .slice(0, 300)
    .map(([number, [letter]]) => slot(`${number}${letter}`))
  const { islands } = await summary(fresh)
  assert.equal(islands.longSummary, "**Honor Roll 300** reached\n\nHonor Roll 500: 300 confirmed")
})
