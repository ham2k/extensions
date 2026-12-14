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

type OperationStyle = "run" | "normal" | undefined
type Data = Record<string, JSONValue>

function renderSet(opStyle: OperationStyle, {
  refs = [{ type: "9a-dx", stationType: "9a", county: " zg " }],
  stationCall = "9a1aa",
  qso = { their: { call: "DL1ABC" } },
}: { refs?: Data[]; stationCall?: string; qso?: Data } = {}) {
  const operation = fixtureOperation({ stationCall, refs })
  const args = { operation, qso }
  return {
    messages: messages.map((template, index) =>
      renderTemplate(template, templateContext({ ...args, keyer: { messages, opStyle, current: index + 1 } })),
    ),
    labels: labels.map((label) =>
      renderTemplate(label, templateContext({ ...args, keyer: { messages, opStyle } })),
    ),
  }
}

test("a 9A entrant sends its county, in Run and in S&P", () => {
  assert.equal(set.id, "9a-dx-cw")
  const run = renderSet("run")
  const sp = renderSet("normal")
  assert.deepEqual(run.messages, ["CQ TEST 9A1AA", "5NN ZG", "TU 9A1AA TEST", "9A1AA", "DL1ABC", "DL1ABC 5NN ZG", "NR?", "AGN?"])
  assert.deepEqual(sp.messages, ["CQ TEST 9A1AA", "5NN ZG", "TU", "9A1AA", "DL1ABC", "5NN ZG", "NR?", "AGN?"])
  assert.equal(run.labels[1], "5NN ZG")
  assert.ok([1, 2, 5].every((index) => labels[index].includes("{{")), "HaLo renders only labels with an output expression")
})

test("anyone else sends their zone, including after switching from 9A", () => {
  const refs = [{ type: "9a-dx", stationType: "dx", zone: "8", county: "ZG" }]
  const run = renderSet("run", { refs, stationCall: "K1ABC", qso: { their: { call: "9A1AA" } } })
  assert.equal(run.messages[1], "5NN 8")
  assert.equal(run.messages[5], "9A1AA 5NN 8")
})

test("it sends what the log says we send, and nothing where setup holds none", () => {
  const sent = (refs: Data[], stationCall = "K1ABC") => renderSet("normal", { refs, stationCall }).messages[1]
  assert.equal(sent([{ type: "9a-dx", stationType: "dx", zone: "08" }]), "5NN 8")
  assert.equal(sent([{ type: "9a-dx", stationType: "dx", zone: "10" }]), "5NN 10")
  assert.equal(sent([{ type: "9a-dx", stationType: "dx", zone: "" }]), "")
  assert.equal(sent([{ type: "9a-dx", stationType: "9a", county: "", zone: "28" }], "9A1AA"), "")
  // Saved before our call was known: whichever it holds.
  assert.equal(sent([{ type: "9a-dx", county: "st" }], "9A1AA"), "5NN ST")
})
