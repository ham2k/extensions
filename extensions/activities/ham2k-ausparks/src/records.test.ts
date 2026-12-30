// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The park list's mapper, and the references written to an ADIF file and read
// back, through the registered hooks.

import { test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"

const ausparks = await loadExtension(() => import("./index.ts"))

function mapCsv(rows: Record<string, string>[]) {
  const { hook } = ausparks.hooks.find((h) => h.category === "dataFile")! as { hook: Record<string, any> }
  assert.equal(hook.category, "ausparks", "the data file must fill the table referenceActivity reads")
  return rows.map((row) => hook.csvToLookupEntry(Object.assign(Object.create(null), row))).filter((entry) => entry != null)
}

/// Rows as the live download publishes them.
const ARANDA = {
  reference_code: "AUS-0133",
  name: "Aranda Bushland Nature Reserve",
  state_code: "ACT",
  category: "Nature Reserve",
  latitude: "-35.2709310",
  longitude: "149.0817920",
  status: "Active",
}

test("the list files each park under its state, with its position and grid", () => {
  const [park] = mapCsv([ARANDA])
  assert.equal(park.key, "AUS-0133")
  assert.equal(park.subCategory, "ACT")
  assert.equal(park.name, "Aranda Bushland Nature Reserve")
  assert.equal(park.lat, -35.270931)
  assert.equal(park.lon, 149.081792)
  assert.equal(park.data.grid, "QF44mr")
  assert.equal(park.data.location, "ACT")
})

test("a park with no coordinates stays in the list, placed nowhere", () => {
  // Read as zero, over a hundred parks would sit off the coast of Africa.
  const [park] = mapCsv([{ ...ARANDA, reference_code: "AUS-1388", name: "Casey Station", state_code: "VK0", latitude: "", longitude: "" }])
  assert.equal(park.key, "AUS-1388")
  assert.equal(park.lat, undefined)
  assert.equal(park.lon, undefined)
  assert.equal(park.data.grid, undefined)
})

test("a retired park and a row with no reference are left out", () => {
  assert.deepEqual(mapCsv([{ ...ARANDA, status: "Retired" }, { ...ARANDA, reference_code: "" }]), [])
})

test("an answer that is not the park list fails, so the app keeps the list it has", () => {
  // Skipped row by row, it would import as an empty list and report success.
  assert.throws(() => mapCsv([{ "<!DOCTYPE html>": "<html>" }]), /no reference_code/)
  const { latitude, ...renamed } = ARANDA
  assert.throws(() => mapCsv([{ ...renamed, lat: latitude }]), /no latitude/)
  // A row cut short fails alone.
  assert.equal(mapCsv([{ reference_code: "AUS-0133", name: "Aranda" }]).length, 1)
})

const fieldsOf = (record: { name: string; value: string }[]) => Object.fromEntries(record.map((f) => [f.name, f.value]))

test("a contact with a station in two parks is one record per park", async () => {
  const records = (await ausparks.runHook("adifFields", "fieldCombinationsForOneQSO", {
    qso: { their: { call: "VK3AAA" }, refs: [{ type: "ausparks", ref: "AUS-0179" }, { type: "ausparks", ref: "AUS-0591" }] },
    operation: { refs: [{ type: "ausparksActivation", ref: "AUS-0133" }] },
  })) as { name: string; value: string }[][]

  assert.deepEqual(records.map(fieldsOf), [
    { MY_SIG: "AUSPARKS", MY_SIG_INFO: "AUS-0133", SIG: "AUSPARKS", SIG_INFO: "AUS-0179" },
    { MY_SIG: "AUSPARKS", MY_SIG_INFO: "AUS-0133", SIG: "AUSPARKS", SIG_INFO: "AUS-0591" },
  ])
})

test("reads both parks back from a file, whichever way the program is spelled, and leaves another program's alone", async () => {
  const importOne = async (fields: Record<string, string>) =>
    ((await ausparks.runHook("adifImport", "refsForRecords", { records: [{ fields }] })) as unknown[])[0]

  assert.deepEqual(await importOne({ sig: "AUSParks", sig_info: "aus-0179", my_sig: "AUSPARKS", my_sig_info: "AUS-0133" }), {
    refs: [
      { type: "ausparks", ref: "AUS-0179" },
      { type: "ausparksActivation", ref: "AUS-0133", for: "operation" },
    ],
  })
  assert.equal(await importOne({ my_sig: "POTA", my_sig_info: "AUS-0133" }), null)
})

test("each park activated is its own file, and there is no hunter export", async () => {
  // Hunters are credited from the activator's log.
  assert.deepEqual(ausparks.hooks.filter((h) => h.category === "export").map((h) => h.key), ["ham2k-ausparks"])

  const options = (await ausparks.runHook("export", "suggestExportOptions", {
    operation: { stationCall: "VK1ABC", refs: [{ type: "ausparksActivation", ref: "AUS-0133" }, { type: "ausparksActivation", ref: "AUS-0179" }] },
    qsos: [],
  })) as { ref: string }[]
  assert.deepEqual(options.map((o) => o.ref), ["AUS-0133", "AUS-0179"])
})
