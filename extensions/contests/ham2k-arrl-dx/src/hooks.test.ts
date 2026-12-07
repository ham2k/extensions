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

test("the activity search offers both runnings, the nearest first, dated and labelled as the operation will show them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 9, 19) })
  const suggestions = (await contest.runHook("activity", "suggest", { searchTerm: "arrl" })) as Suggestion[]
  // Ranked by the calendar, not by a fixed order.
  const ranked = [...suggestions].sort((a, b) => b.relevance - a.relevance).map((s) => s.mode)
  assert.deepEqual(ranked, ["CW", "Phone"])

  // Each names the weekend it runs: `description • date`.
  const dates = Object.fromEntries(suggestions.map((s) => [s.mode, s.name.split(" • ")[1]]))
  assert.deepEqual(dates, { CW: "2027-02-20", Phone: "2027-03-06" })

  // A label that differs from decorateRef's would change the moment the
  // operation is edited.
  for (const s of suggestions) {
    const decorated = (await contest.runHook("ref:arrl-dx", "decorateRef", { ref: { type: "arrl-dx", mode: s.mode, year: s.year } })) as Suggestion
    assert.equal(s.label, decorated.label)
    assert.equal(s.shortLabel, decorated.shortLabel)
  }
})

test("an operation already running the contest is offered nothing", async () => {
  // A suggestion has no `ref` for the picker's duplicate guard to match, so
  // tapping one would replace the configured ref and lose its setup.
  const configured = fixtureOperation({ stationCall: "N0DEV", refs: [{ type: "arrl-dx", mode: "CW" }] })
  assert.deepEqual(await contest.runHook("activity", "suggest", { operation: configured, searchTerm: "arrl" }), [])
})

test("the activity search stays out of unrelated searches", async () => {
  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "pota" }), [])
})

test("the ref states the rules for its operator class, and only what they forbid", async () => {
  const decorate = async (extra: Record<string, unknown>) =>
    (await contest.runHook("ref:arrl-dx", "decorateRef", { ref: { type: "arrl-dx", mode: "CW", ...extra } })) as Record<string, unknown>

  assert.equal((await decorate({ operator: "SINGLE-OP" })).assistance, false)
  // A class that may use spots drops the `false` an earlier class left behind.
  assert.equal("assistance" in (await decorate({ operator: "SINGLE-OP-UNLIMITED", assistance: false })), false)
  // Self-spotting is the operator's call in ARRL DX, whatever the class.
  assert.equal("selfSpotting" in (await decorate({ operator: "SINGLE-OP" })), false)
})

test("the setup form's rules line follows the operator class", async () => {
  const controls = (await contest.runHook("activity", "operationControls", { operation: fixtureOperation({ refs: [] }) })) as {
    input: { form: { elements: { type: string; text?: string; visibleWhen?: { field: string; equals: unknown[] } }[] } }
  }[]
  const notes = controls[0].input.form.elements.filter((el) => el.type === "markdown")
  const shownFor = (op: string) => notes.filter((el) => el.visibleWhen?.equals.includes(op)).map((el) => el.text)
  assert.deepEqual(shownFor("SINGLE-OP"), ["🔴 Assistance: OFF, 🟢 Self-spotting: ON"])
  assert.deepEqual(shownFor("MULTI-ONE"), ["🟢 Assistance: ON, 🟢 Self-spotting: ON"])
})

test("a DX station's received state or province fills their State; a W/VE station's received power does not", async () => {
  const save = async (stationType: string, theirExchange: string) =>
    ((await contest.runHook("activity", "processQsoBeforeSave", {
      operation: fixtureOperation({ stationCall: "N0DEV", refs: [{ type: "arrl-dx", mode: "CW", stationType }] }),
      qso: { their: { call: "W1AW" }, refs: [{ type: "arrl-dx", theirExchange }] },
    })) as { their?: Record<string, unknown> } | null)?.their

  assert.deepEqual(await save("dx", "CT"), { exchange: "CT", state: "CT" })
  assert.deepEqual(await save("wve", "100"), { exchange: "100" })
})

test("an operation keeps the year it was set up for, whenever its setup is saved again", async () => {
  const decorate = async (ref: Record<string, unknown>) =>
    (await contest.runHook("ref:arrl-dx", "decorateRef", { ref: { type: "arrl-dx", mode: "CW", ...ref } })) as { label: string; shortLabel: string; year?: number }
  const past = await decorate({ year: 2025 })
  assert.equal(past.label, "ARRL DX CW 2025")
  assert.equal(past.shortLabel, "ARRL DX CW")
  assert.equal(past.year, 2025)
  // One saved before years were stored, with none in its label, is not given
  // a guess: its setup form offers the year its log says.
  const legacy = await decorate({ label: "ARRL DX CW" })
  assert.equal(legacy.label, "ARRL DX CW")
  assert.equal(legacy.year, undefined)
  // A mode the form no longer offers keeps its name rather than reading as
  // not set up.
  assert.equal((await decorate({ mode: "SSB", year: 2024 })).label, "ARRL DX SSB 2024")
})

test("an activity is for the running its operation's log begins nearest", async () => {
  const suggest = async (operation: Record<string, unknown>) =>
    (await contest.runHook("activity", "suggest", { operation })) as { mode: string; year: number; label: string; name: string }[]
  // Logged on the 2025 CW weekend and set up afterwards: 2025's, both modes.
  const [cw, phone] = await suggest({ uuid: "op", startAtMillisMin: Date.UTC(2025, 1, 15, 3) })
  assert.equal(cw.year, 2025)
  assert.equal(cw.label, "ARRL DX CW 2025")
  assert.match(cw.name, / • 2025-02-15$/)
  assert.equal(phone.year, 2025)

  const controls = (await contest.runHook("activity", "operationControls", {
    operation: { uuid: "op", startAtMillisMin: Date.UTC(2025, 2, 2, 3), refs: [{ type: "arrl-dx", mode: "Phone" }] },
  })) as { input: { form: { elements: { key?: string; value?: unknown }[] } } }[]
  const year = controls[0].input.form.elements.find((element) => element.key === "year")
  assert.equal(year?.value, 2025)
})
