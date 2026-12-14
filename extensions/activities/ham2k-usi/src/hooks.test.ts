// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The extension through its HOOKS, the way the app calls them: what an
// operator types becomes the designation USI's list stores.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, fixtureQso, loadExtension } from "./sdkGapTesting.ts"

/// The downloaded list, as the lookup table holds it.
const rows: Record<string, Record<string, unknown>> = {
  NY011R: { key: "NY011R", name: "Manhattan", lat: 40.78, lon: -73.97, data: { ref: "NY011R", location: "NY" } },
  // Qualified after the bundled table was written, which has it without a letter.
  AK002L: { key: "AK002L", name: "Chichagof", lat: 57.78, lon: -135.69, data: { ref: "AK002L", location: "AK" } },
}

const usi = await loadExtension(() => import("./index.ts"), {
  hostCalls: { dbLookupSelectOne: (params) => rows[params.key as string] ?? null },
})

test("the extension registers what its manifest promises", () => {
  assert.deepEqual(usi.categories().sort(), ["activity", "adifFields", "adifImport", "chasing", "dataFile", "export", "ref:usIslands", "ref:usIslandsActivation", "scoring"])
})

test("a designation typed short validates as USI writes it", async () => {
  assert.deepEqual(await usi.runHook("ref:usIslands", "validateRef", { ref: { type: "usIslands", ref: "ny11" } }), { valid: true, normalized: "NY011R" })
  assert.deepEqual(await usi.runHook("ref:usIslands", "validateRef", { ref: { type: "usIslands", ref: "US-1234" } }), { valid: false, normalized: "US-1234" })
})

test("decorating names the island, from the list's own designation", async () => {
  const manhattan = (await usi.runHook("ref:usIslands", "decorateRef", { ref: { type: "usIslands", ref: "NY-11" } })) as Record<string, unknown>
  assert.equal(manhattan.ref, "NY011R")
  assert.equal(manhattan.name, "Manhattan")
  assert.equal(manhattan.shortLabel, "USI NY011R")

  // The list knows a letter the bundled table does not.
  const chichagof = (await usi.runHook("ref:usIslandsActivation", "decorateRef", { ref: { type: "usIslandsActivation", ref: "AK2" } })) as Record<string, unknown>
  assert.equal(chichagof.ref, "AK002L")
  assert.equal(chichagof.name, "Chichagof")
})

test("an island the list does not have is unknown, and keeps the designation typed", async () => {
  const ref = (await usi.runHook("ref:usIslands", "decorateRef", { ref: { type: "usIslands", ref: "ZZ999L" } })) as Record<string, unknown>
  assert.equal(ref.ref, "ZZ999L")
  assert.equal(ref.name, "Unknown island")
})

test("ADIF names the activated island as MY_SIG USI and the hunted one as SIG USI", async () => {
  const operation = fixtureOperation({ refs: [{ type: "usIslandsActivation", ref: "NY011R" }] })
  const qso = fixtureQso({ refs: [{ type: "usIslands", ref: "MI062L" }] })
  const fields = (await usi.runHook("adifFields", "fieldsForOneQSO", { operation, qso })) as { name: string; value: string }[]
  const byName = Object.fromEntries(fields.map((field) => [field.name, field.value]))
  assert.equal(byName.MY_SIG, "USI")
  assert.equal(byName.MY_SIG_INFO, "NY011R")
  assert.equal(byName.SIG, "USI")
  assert.equal(byName.SIG_INFO, "MI062L")
})

// The control keys are log data, like the ref types: never renamed once shipped.
test("the activation and hunting controls are keyed usIslands/activation and usIslands/hunter", async () => {
  const [activation] = (await usi.runHook("activity", "operationControls", { operation: fixtureOperation() })) as { key: string }[]
  const [hunting] = (await usi.runHook("activity", "loggingControls", { operation: fixtureOperation(), qso: fixtureQso() })) as { key: string }[]
  assert.equal(activation.key, "usIslands/activation")
  assert.equal(hunting.key, "usIslands/hunter")
})
