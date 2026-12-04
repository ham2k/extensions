// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"
import { renderTemplate, templateContext } from "@ham2k/extension-sdk"
import type { JSONValue, KeyerSet } from "@ham2k/extension-sdk"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const cqww = await loadExtension(() => import("./index.ts"))
const sets = await cqww.runHook("keyerSets", "getSets") as KeyerSet[]
const [set] = sets
assert.ok(set?.kind === "cw")
const { messages, labels = [] } = set

function renderSet(opStyle: "run" | "normal" | undefined, {
  zone = "05",
  mode = "CW",
  qso = { their: { call: "DL1ABC" } },
}: { zone?: string; mode?: string; qso?: Record<string, JSONValue> } = {}) {
  const operation = fixtureOperation({ stationCall: "n0dev, N1DEV", refs: [{ type: "cqww", mode, zone }] })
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

test("the offered set fits Enter Sends Messages in Run and S&P", () => {
  assert.equal(sets.length, 1)
  assert.equal(set.id, "cqww-cw")
  const run = renderSet("run")
  const sp = renderSet("normal")
  assert.deepEqual(run.messages, ["CQ TEST N0DEV", "5NN 5", "TU N0DEV TEST", "N0DEV", "DL1ABC", "DL1ABC 5NN 5", "ZONE?", "AGN?"])
  assert.deepEqual(sp.messages, ["CQ TEST N0DEV", "5NN 5", "TU", "N0DEV", "DL1ABC", "5NN 5", "ZONE?", "AGN?"])
  assert.deepEqual(run.labels, ["CQ TEST", "5NN 5", "TU / next", "My call", "Their call", "Answer", "Zone?", "Again?"])
  assert.deepEqual(sp.labels, ["CQ TEST", "5NN 5", "TU", "My call", "Their call", "Repeat exch", "Zone?", "Again?"])
  assert.ok([1, 2, 5].every((index) => labels[index].includes("{{")), "HaLo renders only labels with an output expression")
  assert.deepEqual(renderSet(undefined), sp, "the set uses S&P messages when style tracking is off")
})

test("the exchange cuts transmitted digits and waits for a configured CW zone", () => {
  for (const [zone, exchange] of [["009", "5NN N"], ["10", "5NN 1T"], ["40", "5NN 4T"]]) {
    assert.equal(renderSet("normal", { zone }).messages[1], exchange)
  }
  assert.equal(renderSet("normal", { zone: "19", qso: { our: { sent: "579" } } }).messages[1], "57N 1N")
  for (const setup of [{ zone: "" }, { zone: "5.5" }, { zone: "41" }, { mode: "RTTY" }]) {
    for (const style of ["run", "normal"] as const) {
      const rendered = renderSet(style, setup)
      assert.equal(rendered.messages[1], "")
      assert.equal(rendered.messages[5], "")
      assert.equal(rendered.labels[1], "Set CQ zone")
    }
  }
})

test("the run answer asks back a partial and the CQ uses the draft's station", () => {
  const qso = { our: { call: "n1dev/p" }, callField: { call: "DL1?", fullCall: "", partial: "DL1?" } }
  const run = renderSet("run", { qso })
  assert.equal(run.messages[0], "CQ TEST N1DEV/P")
  assert.equal(run.messages[3], "N1DEV/P")
  assert.equal(run.messages[4], "DL1?")
  assert.equal(run.messages[5], "DL1?")
  assert.equal(renderSet("run", { qso: {} }).messages[5], "")
})
