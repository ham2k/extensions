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

type Suggestion = { mode?: string; year?: number; name: string; label: string; shortLabel: string; relevance: number }

test("the activity search offers all three runnings, the nearest first, dated and labelled as the operation will show them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 2, 1) })
  const suggestions = (await contest.runHook("activity", "suggest", { searchTerm: "wpx" })) as Suggestion[]
  // Ranked by the calendar, not by a fixed order.
  const ranked = [...suggestions].sort((a, b) => b.relevance - a.relevance).map((s) => s.mode)
  assert.deepEqual(ranked, ["SSB", "CW", "RTTY"])

  // Each names the weekend nearest today, `description • date`: RTTY's two
  // weeks past, the one an operation set up now is likeliest to be entering.
  const dates = Object.fromEntries(suggestions.map((s) => [s.mode, s.name.split(" • ")[1]]))
  assert.deepEqual(dates, { SSB: "2026-03-28", CW: "2026-05-30", RTTY: "2026-02-14" })

  // A label that differs from decorateRef's would change the moment the
  // operation is edited.
  for (const s of suggestions) {
    const decorated = (await contest.runHook("ref:cqwpx", "decorateRef", { ref: { type: "cqwpx", mode: s.mode, year: s.year } })) as Suggestion
    assert.equal(s.label, decorated.label)
    assert.equal(s.shortLabel, decorated.shortLabel)
  }
})

test("an operation already running the contest is offered nothing", async () => {
  // A suggestion has no `ref` for the picker's duplicate guard to match, so
  // tapping one would replace the configured ref and lose its setup.
  const configured = fixtureOperation({ stationCall: "N0DEV", refs: [{ type: "cqwpx", mode: "CW" }] })
  assert.deepEqual(await contest.runHook("activity", "suggest", { operation: configured, searchTerm: "wpx" }), [])
})

test("the activity search stays out of unrelated searches", async () => {
  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "pota" }), [])
})

test("the ref states the rules for its operator class, and only what they forbid", async () => {
  // The host forces a switch off for any ref holding `false`, and reads an
  // absent key as no say: a ref re-decorated after the class changed has to
  // drop the `false` the old class left on it.
  const decorate = async (extra: Record<string, unknown>) =>
    (await contest.runHook("ref:cqwpx", "decorateRef", { ref: { type: "cqwpx", mode: "CW", ...extra } })) as Record<string, unknown>

  // The plain single operator is the entry the header files as NON-ASSISTED.
  assert.equal((await decorate({ operator: "SINGLE-OP" })).assistance, false)
  assert.equal("assistance" in (await decorate({ operator: "SINGLE-OP-ASSISTED", assistance: false })), false)
  // Classic is dropped from any other class's header, so it locks nothing.
  assert.equal("assistance" in (await decorate({ operator: "MULTI-ONE", overlay: "CLASSIC" })), false)
  // Nobody self-spots, whatever the entry.
  assert.equal((await decorate({})).selfSpotting, false)

  const suggestions = (await contest.runHook("activity", "suggest", { searchTerm: "wpx" })) as Record<string, unknown>[]
  assert.ok(suggestions.length > 0 && suggestions.every((s) => s.selfSpotting === false && !("assistance" in s)))
})

test("the setup form's rules line follows the operator class", async () => {
  const controls = (await contest.runHook("activity", "operationControls", { operation: fixtureOperation({ refs: [] }) })) as {
    input: { form: { elements: { type: string; text?: string; visibleWhen?: { field: string; equals: unknown[] } }[] } }
  }[]
  const notes = controls[0].input.form.elements.filter((el) => el.type === "markdown")
  const shownFor = (op: string) => notes.filter((el) => el.visibleWhen?.equals.includes(op)).map((el) => el.text)
  assert.deepEqual(shownFor("SINGLE-OP"), ["🔴 Assistance: OFF, 🔴 Self-spotting: OFF"])
  assert.deepEqual(shownFor("MULTI-ONE"), ["🟢 Assistance: ON, 🔴 Self-spotting: OFF"])
})

test("an operation keeps the year it was set up for, whenever its setup is saved again", async () => {
  const decorate = async (ref: Record<string, unknown>) =>
    (await contest.runHook("ref:cqwpx", "decorateRef", { ref: { type: "cqwpx", mode: "SSB", ...ref } })) as { label: string; shortLabel: string; year?: number }
  const past = await decorate({ year: 2025 })
  assert.equal(past.label, "CQ WPX SSB 2025")
  assert.equal(past.shortLabel, "CQ WPX SSB")
  assert.equal(past.year, 2025)
  // One saved before years were stored, with none in its label, is not given
  // a guess: its setup form offers the year its log says.
  const legacy = await decorate({ label: "CQ WPX SSB" })
  assert.equal(legacy.label, "CQ WPX SSB")
  assert.equal(legacy.year, undefined)
  // A mode the form no longer offers keeps its name rather than reading as
  // not set up.
  assert.equal((await decorate({ mode: "PH", year: 2024 })).label, "CQ WPX PH 2024")
})

test("an activity is for the running its operation's log begins nearest", async () => {
  const suggest = async (operation: Record<string, unknown>) =>
    (await contest.runHook("activity", "suggest", { operation })) as { mode: string; year: number; label: string; name: string }[]
  // Logged on the 2025 SSB weekend and set up afterwards: 2025's, every mode.
  const suggestions = await suggest({ uuid: "op", startAtMillisMin: Date.UTC(2025, 2, 30, 3) })
  const first = suggestions.find((s) => s.mode === "SSB")!
  assert.equal(first.year, 2025)
  assert.equal(first.label, "CQ WPX SSB 2025")
  assert.match(first.name, / • 2025-03-29$/)
  assert.ok(suggestions.every((s) => s.year === 2025))

  const controls = (await contest.runHook("activity", "operationControls", {
    operation: { uuid: "op", startAtMillisMin: Date.UTC(2025, 4, 25, 3), refs: [{ type: "cqwpx", mode: "CW" }] },
  })) as { input: { form: { elements: { key?: string; value?: unknown }[] } } }[]
  const year = controls[0].input.form.elements.find((element) => element.key === "year")
  assert.equal(year?.value, 2025)
})
