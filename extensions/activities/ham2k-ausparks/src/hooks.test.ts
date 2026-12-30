// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The extension through its HOOKS — what the app actually calls: the controls
// that shape a reference as it is typed, and the tally toward a park's ten.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, loadExtension, typeRefText } from "./sdkGapTesting.ts"

const ausparks = await loadExtension(() => import("./index.ts"))

test("a reference typed without its prefix or dash is completed, and a list keeps its comma", async () => {
  for (const method of ["operationControls", "loggingControls"] as const) {
    const [control] = (await ausparks.runHook("activity", method, { operation: fixtureOperation() })) as any[]
    const { transforms } = control.input
    assert.equal(typeRefText("0133", transforms), "AUS-0133", method)
    assert.equal(typeRefText("AUS0133", transforms), "AUS-0133", method)
    assert.equal(typeRefText("AUS-0133", transforms), "AUS-0133", method)
    assert.equal(typeRefText("0133, 0179", transforms), "AUS-0133, AUS-0179", method)
    assert.equal(typeRefText("0133 0179", transforms), "AUS-0133, AUS-0179", method)
  }
})

test("a reference validates and links to its page; POTA's and WWFF's Australian parks are not ours", async () => {
  const validate = async (ref: string) =>
    (await ausparks.runHook("ref:ausparks", "validateRef", { ref: { type: "ausparks", ref } })) as { valid: boolean; normalized: string }

  assert.deepEqual(await validate("aus-0133"), { valid: true, normalized: "AUS-0133" })
  for (const ref of ["AU-2210", "VKFF-0833", "AUS-133", "AUS0133"]) {
    assert.equal((await validate(ref)).valid, false, ref)
  }

  const link = (await ausparks.runHook("ref:ausparksActivation", "linkForRef", { ref: { type: "ausparksActivation", ref: "AUS-0133" } })) as { url: string }
  assert.equal(link.url, "https://ausparks.com/park.php?ref=AUS-0133")
})

const PARK = { type: "ausparksActivation", ref: "AUS-0133" }

function contact(i: number, call: string, extra: Record<string, unknown> = {}) {
  return {
    uuid: `q${i}`,
    startAtMillis: Date.UTC(2027, 0, 1, 1, i),
    band: "40m",
    mode: "SSB",
    our: { call: "VK1ABC" },
    their: { call },
    ...extra,
  }
}

async function score(qsos: Record<string, unknown>[]) {
  return (await ausparks.runHook("scoring", "scoreQsos", {
    operation: { uuid: "op", stationCall: "VK1ABC", refs: [PARK] },
    qsos,
    ref: PARK,
  })) as {
    qsoScores: Record<string, { dupe?: boolean }>
    operationSummary: { activation: { activated: boolean; summary: string; label: string } }
  }
}

test("ten contacts qualify a park, added up over days", async () => {
  // Rules §7: the ten may be cumulative. Counted per day, two visits of five
  // would never qualify the park.
  const visit = (day: number, from: number) =>
    Array.from({ length: 5 }, (_, i) => contact(from + i, `VK3AA${"ABCDEFGHIJ"[from + i]}`, { startAtMillis: Date.UTC(2027, 0, day, 1, i) }))

  assert.equal((await score(visit(1, 0))).operationSummary.activation.summary, "5/10")
  assert.equal((await score([...visit(1, 0), ...visit(2, 5)])).operationSummary.activation.activated, true)
})

test("a repeat counts on a new band, mode or UTC day, and at a new park toward park to park alone", async () => {
  // The rules' own list of park-to-park examples (§13).
  const at = (ref: string) => ({ refs: [{ type: "ausparks", ref }] })
  const result = await score([
    contact(0, "VK3AAA", at("AUS-0179")),
    contact(1, "VK3AAA", at("AUS-0179")),
    contact(2, "VK3AAA", { ...at("AUS-0179"), band: "20m" }),
    contact(3, "VK3AAA", { ...at("AUS-0179"), mode: "CW" }),
    contact(4, "VK3AAA", at("AUS-0591")),
    contact(5, "VK3AAA", { ...at("AUS-0179"), startAtMillis: Date.UTC(2027, 0, 2, 1, 0) }),
  ])
  assert.deepEqual(Object.keys(result.qsoScores).filter((id) => result.qsoScores[id].dupe), ["q1"])
  // q4, the station moved to another park, is no duplicate and no tenth
  // contact either.
  assert.equal(result.operationSummary.activation.summary, "4/10")
  assert.match(result.operationSummary.activation.label, /5 P2P/)
})

test("one contact with a station in two parks is one contact toward the ten, and two park to park", async () => {
  // Credited per park, five such contacts would send the operator home.
  const twoParks = { refs: [{ type: "ausparks", ref: "AUS-0179" }, { type: "ausparks", ref: "AUS-0591" }] }
  const five = await score(["A", "B", "C", "D", "E"].map((x, i) => contact(i, `VK3AA${x}`, twoParks)))
  assert.equal(five.operationSummary.activation.activated, false)
  assert.equal(five.operationSummary.activation.summary, "5/10")
  assert.match(five.operationSummary.activation.label, /5 activation QSOs, 10 P2P/)
})

test("two operators' shares, and two activated parks, each get one per contact", async () => {
  const parks = [PARK, { type: "ausparksActivation", ref: "AUS-0642" }]
  const twoParks = { refs: [{ type: "ausparks", ref: "AUS-0179" }, { type: "ausparks", ref: "AUS-0591" }] }
  const result = (await ausparks.runHook("scoring", "scoreQsos", {
    operation: { uuid: "op", stationCall: "VK1ABC", refs: parks },
    qsos: [
      contact(0, "VK3AAA", { ...twoParks, our: { call: "VK1ABC", operatorCall: "VK1XYZ" } }),
      contact(1, "VK3AAB", { our: { call: "VK1ABC", operatorCall: "VK1XYZ" } }),
    ],
    ref: PARK,
  })) as { operationSummary: { activation: { activatedRefs: Record<string, number>; longSummary: string } } }
  assert.deepEqual(result.operationSummary.activation.activatedRefs, { "AUS-0133": 2, "AUS-0642": 2 })
  assert.match(result.operationSummary.activation.longSummary, /VK1XYZ 2\/10/)
})
