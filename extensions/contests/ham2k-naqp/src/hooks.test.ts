// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The activity search, through the `activity` HOOK the way the app calls it.
// A suggestion is persisted verbatim, so what it carries is what the operation
// row shows until the ref is next decorated.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"))

type Suggestion = { mode?: string; year?: number; month?: number; name: string; label: string; shortLabel: string; relevance: number }

test("the activity search offers all three modes, the nearest running first, dated and labelled as the operation will show them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 6, 1) })
  const suggestions = (await contest.runHook("activity", "suggest", { searchTerm: "naqp" })) as Suggestion[]
  // Ranked by the calendar, not by a fixed order.
  const ranked = [...suggestions].sort((a, b) => b.relevance - a.relevance).map((s) => s.mode)
  assert.deepEqual(ranked, ["RTTY", "CW", "SSB"])

  // Each names the weekend it runs: `description • date`.
  const dates = Object.fromEntries(suggestions.map((s) => [s.mode, s.name.split(" • ")[1]]))
  assert.deepEqual(dates, { RTTY: "2026-07-18", CW: "2026-08-01", SSB: "2026-08-15" })

  // A label that differs from decorateRef's would change the moment the
  // operation is edited.
  for (const s of suggestions) {
    const decorated = (await contest.runHook("ref:naqp", "decorateRef", { ref: { type: "naqp", mode: s.mode, year: s.year, month: s.month } })) as Suggestion
    assert.equal(s.label, decorated.label)
    assert.equal(s.shortLabel, decorated.shortLabel)
  }
})

test("an operation already running the contest is offered nothing", async () => {
  // A suggestion has no `ref` for the picker's duplicate guard to match, so
  // tapping one would replace the configured ref and lose its setup.
  const configured = fixtureOperation({ stationCall: "N0DEV", refs: [{ type: "naqp", mode: "CW" }] })
  assert.deepEqual(await contest.runHook("activity", "suggest", { operation: configured, searchTerm: "naqp" }), [])
})

test("the activity search stays out of unrelated searches", async () => {
  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "pota" }), [])
})

test("the location they sent fills their State, which ADIF, SOTA and POTA files and WAS read", async () => {
  const operation = fixtureOperation({ stationCall: "N0DEV", refs: [{ type: "naqp", mode: "CW" }] })
  const save = async (location: string, their: Record<string, unknown> = {}) =>
    ((await contest.runHook("activity", "processQsoBeforeSave", {
      operation,
      qso: { their: { call: "W1AW/7", ...their }, refs: [{ type: "naqp", name: "hiram", location }] },
    })) as { their?: Record<string, unknown> } | null)?.their

  assert.deepEqual(await save("az", { guess: { state: "CT" } }), { exchange: "HIRAM AZ", state: "AZ" })
  assert.deepEqual(await save("XE"), { exchange: "HIRAM XE" })
  assert.deepEqual(await save("AZ", { state: "AZ" }), { exchange: "HIRAM AZ" })
})

test("an operation keeps the running it was set up for, month and year, whenever its setup is saved again", async () => {
  const decorate = async (ref: Record<string, unknown>) =>
    (await contest.runHook("ref:naqp", "decorateRef", { ref: { type: "naqp", ...ref } })) as { label: string; shortLabel: string; year: number; month: number }
  const past = await decorate({ mode: "CW", year: 2025, month: 8 })
  assert.equal(past.label, "NAQP CW August 2025")
  assert.equal(past.shortLabel, "NAQP CW")
  assert.deepEqual([past.year, past.month], [2025, 8])
  // Switched to RTTY in setup, the running moves to RTTY's nearest: July.
  assert.equal((await decorate({ mode: "RTTY", year: 2025, month: 8 })).label, "NAQP RTTY July 2025")
  // Never round the turn of the year: a December stays in its own year.
  assert.equal((await decorate({ mode: "CW", year: 2025, month: 12 })).label, "NAQP CW August 2025")
  // One saved before runnings were stored is not given a guess: its setup
  // form offers the running its log says.
  const legacy = await decorate({ mode: "SSB", label: "NAQP SSB" })
  assert.equal(legacy.label, "NAQP SSB")
  assert.equal(legacy.year, undefined)
  assert.equal(legacy.month, undefined)
})

test("an activity is for the running its operation's log begins nearest", async () => {
  // Logged on the August 2025 CW weekend and set up afterwards.
  const operation = { uuid: "op", startAtMillisMin: Date.UTC(2025, 7, 2, 19) }
  const suggestions = (await contest.runHook("activity", "suggest", { operation })) as Suggestion[]
  const cw = suggestions.find((s) => s.mode === "CW")
  assert.equal(cw?.label, "NAQP CW August 2025")
  assert.match(cw?.name ?? "", / • 2025-08-02$/)
  // RTTY's nearest is its July running.
  assert.equal(suggestions.find((s) => s.mode === "RTTY")?.label, "NAQP RTTY July 2025")

  const controls = (await contest.runHook("activity", "operationControls", {
    operation: { ...operation, refs: [{ type: "naqp", mode: "CW" }] },
  })) as { input: { form: { elements: { key?: string; value?: unknown; options?: { label: string; value: number }[] }[] } } }[]
  const elements = controls[0].input.form.elements
  assert.equal(elements.find((element) => element.key === "year")?.value, 2025)
  const month = elements.find((element) => element.key === "month")
  assert.equal(month?.value, 8)
  assert.deepEqual(month?.options?.map((option) => option.label), ["January (CW, SSB)", "February (RTTY)", "July (RTTY)", "August (CW, SSB)"])
})
