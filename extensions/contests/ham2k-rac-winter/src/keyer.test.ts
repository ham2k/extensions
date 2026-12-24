// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"
import { renderTemplate, templateContext } from "@ham2k/extension-sdk"
import type { JSONValue, KeyerSet } from "@ham2k/extension-sdk"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"))
const sets = (await contest.runHook("keyerSets", "getSets")) as KeyerSet[]
const [set] = sets
assert.ok(set?.kind === "cw")
const { messages, labels = [] } = set

type Data = Record<string, JSONValue>

const CANADA: Data = { type: "rac-winter", stationType: "canada", location: " on " }
const DX: Data = { type: "rac-winter", stationType: "dx", location: "ON" }

/// A contact numbered [ourSerial], the way the logging row leaves it.
const numbered = (call: string, ourSerial: string): Data => ({ their: { call }, refs: [{ type: "rac-winter", ourSerial }] })

function renderSet(opStyle: "run" | "normal" | undefined, {
  ref = CANADA,
  stationCall = "ve3abc",
  qso = { their: { call: "DL1ABC" } },
  next,
}: { ref?: Data; stationCall?: string; qso?: Data; next?: Data } = {}) {
  const operation = fixtureOperation({ stationCall, refs: [ref] })
  const args = { operation, qso, ...(next ? { next } : {}) }
  return {
    messages: messages.map((template, index) => renderTemplate(template, templateContext({ ...args, keyer: { messages, opStyle, current: index + 1 } }))),
    labels: labels.map((label) => renderTemplate(label, templateContext({ ...args, keyer: { messages, opStyle } }))),
  }
}

test("from Canada, our province, in Run and in S&P", () => {
  assert.equal(set.id, "rac-winter-cw")
  const run = renderSet("run")
  assert.deepEqual(run.messages, ["CQ TEST VE3ABC", "5NN ON", "TU VE3ABC TEST", "VE3ABC", "DL1ABC", "DL1ABC 5NN ON", "NR?", "AGN?"])
  assert.equal(run.labels[1], "5NN ON")
  assert.deepEqual(renderSet("normal").messages, ["CQ TEST VE3ABC", "5NN ON", "TU", "VE3ABC", "DL1ABC", "5NN ON", "NR?", "AGN?"])
  assert.ok([1, 2, 5].every((index) => labels[index].includes("{{")), "HaLo renders only labels with an output expression")
})

test("from outside Canada, the contact's serial, even with a province left in setup", () => {
  const run = renderSet("run", { ref: DX, stationCall: "K1ABC", qso: numbered("VE3XYZ", "12") })
  assert.equal(run.messages[1], "5NN 12")
  assert.equal(run.messages[5], "VE3XYZ 5NN 12")
  assert.equal(renderSet("normal", { ref: DX, stationCall: "K1ABC", qso: numbered("VE3XYZ", "12") }).messages[5], "5NN 12")
})

test("the thanks hands over to a stacked caller with its own number, or asks a partial back", () => {
  const thanks = (ref: Data, next: Data) => renderSet("run", { ref, stationCall: "K1ABC", qso: numbered("VE3XYZ", "12"), next }).messages[2]
  assert.equal(thanks(DX, numbered("VE7AA", "13")), "TU VE7AA 5NN 13")
  assert.equal(thanks(CANADA, { their: { call: "VE7AA" } }), "TU VE7AA 5NN ON")
  assert.match(thanks(DX, { their: { call: "VE7?" } }), /^TU VE7\?+$/)
})

test("nothing is sent where setup holds no province, or the contact no serial", () => {
  const sent = (ref: Data, qso?: Data) => renderSet("normal", { ref, stationCall: "K1ABC", ...(qso ? { qso } : {}) }).messages[1]
  assert.equal(sent({ type: "rac-winter", stationType: "canada", location: "" }, numbered("VE3XYZ", "12")), "")
  assert.equal(sent(DX), "")
  // Saved before our call was known: whichever it holds.
  assert.equal(sent({ type: "rac-winter", location: "qc" }), "5NN QC")
  assert.equal(sent({ type: "rac-winter" }, numbered("VE3XYZ", "12")), "5NN 12")
})
