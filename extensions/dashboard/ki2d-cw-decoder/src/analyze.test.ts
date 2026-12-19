// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// The decoder's reading of a contest copy: what is a call, where an exchange
// starts and which field each of its words fills, and how sure each is. A
// word read as the wrong field lands in the wrong place on a click, and a
// level that never rises paints a solid call as doubtful as a garbled one.

import assert from "node:assert/strict"
import { test } from "node:test"

import type { ExchangeField } from "@ham2k/extension-sdk"

import { acceptValue, analyze, callOf, callsBeforeReports, currentCall, digitsOf, type FieldSpec, fieldsOf, isReport } from "./analyze.ts"

const zone = (): ExchangeField =>
  ({
    key: "cqww/zone",
    label: "Zone",
    extensionKey: "ham2k-cqww",
    input: { kind: "text", refType: "cqww", field: "theirZone", numeric: true, maxLength: 3 },
  }) as unknown as ExchangeField

const county = (): ExchangeField =>
  ({
    key: "9adx/theirCounty",
    label: "County",
    extensionKey: "ham2k-9a-dx",
    input: { kind: "options", refType: "9adx", field: "theirCounty", options: [{ code: "ZG" }, { code: "SD" }, { code: "OB" }] },
  }) as unknown as ExchangeField

const serialAndName = (): ExchangeField[] =>
  [
    { key: "qp/serial", label: "Nr", input: { kind: "text", refType: "qp", field: "theirSerial", numeric: true, maxLength: 5 } },
    { key: "qp/name", label: "Name", input: { kind: "text", refType: "qp", field: "theirName", maxLength: 12 } },
    { key: "qp/ourSerial", label: "Sent", input: { kind: "serial", refType: "qp", ourExchange: true } },
  ] as unknown as ExchangeField[]

const always = (fields: FieldSpec[]) => () => fields

test("cut numbers read as digits only where the word already holds one", () => {
  assert.equal(digitsOf("TT1"), "001")
  assert.equal(digitsOf("1T"), "10")
  assert.equal(digitsOf("5N"), "59")
  assert.equal(digitsOf("14"), "14")
  // A word of letters alone is a word: TEA is not 051.
  assert.equal(digitsOf("TEA"), null)
  assert.equal(digitsOf("A"), null)
})

test("5NN, 599 and a cut ENN open an exchange; a call is never one", () => {
  for (const report of ["5NN", "599", "5n9", "ENN"]) assert.ok(isReport(report), report)
  assert.ok(!isReport("559"))
  assert.equal(callOf("9a1a"), "9A1A")
  assert.equal(callOf("KI2D/P"), "KI2D/P")
  for (const word of ["CQ", "TEST", "5NN", "TU", "599", "14", "ABC"]) assert.equal(callOf(word), null, word)
})

test("our own serial is not a field copy fills", () => {
  assert.deepEqual(
    fieldsOf(serialAndName()).map((field) => field.key),
    ["qp/serial", "qp/name"],
  )
})

test("a numeric field takes cut numbers, and refuses what is too long for it", () => {
  const [spec] = fieldsOf([zone()])
  assert.equal(acceptValue(spec, "TT5"), "5")
  assert.equal(acceptValue(spec, "1T"), "10")
  assert.equal(acceptValue(spec, "12345"), null)
  assert.equal(acceptValue(spec, "ZG"), null)
})

test("the words after a report fill the fields in order", () => {
  const fields = fieldsOf(serialAndName())
  const words = analyze("K1ABC 5NN 123 BOB TU", { fieldsFor: always(fields) })
  const byText = new Map(words.map((word) => [word.text, word]))
  assert.equal(byText.get("K1ABC")!.kind, "call")
  assert.equal(byText.get("5NN")!.kind, "report")
  assert.deepEqual(
    byText.get("123")!.matches!.map((match) => [match.field.key, match.value]),
    [["qp/serial", "123"]],
  )
  assert.equal(byText.get("BOB")!.matches![0].field.key, "qp/name")
  assert.equal(byText.get("TU")!.kind, "word", "TU closes the exchange")
})

test("an options field takes only its own codes", () => {
  const words = analyze("9A1A 5NN ZG TU 9A2B 5NN XX", { fieldsFor: always(fieldsOf([county()])) })
  const zg = words.find((word) => word.text === "ZG")!
  assert.equal(zg.kind, "exchange")
  assert.deepEqual(zg.matches!.map((match) => match.value), ["ZG"])
  assert.equal(words.find((word) => word.text === "XX")!.kind, "word")
})

test("words outside an exchange are never read as one", () => {
  const words = analyze("CQ TEST 14 ZG", { fieldsFor: always(fieldsOf([zone(), county()])) })
  assert.ok(words.every((word) => word.kind === "word"))
})

test("a call gains confidence each time it is heard again", () => {
  const levels = (text: string) => analyze(text).filter((word) => word.call === "K1ABC").map((word) => word.level)
  assert.deepEqual(levels("K1ABC"), [1])
  assert.deepEqual(levels("K1ABC K1ABC"), [2, 2])
  assert.deepEqual(levels("K1ABC K1ABC K1ABC TU K1ABC"), [3, 3, 3, 3])
})

test("a number gains confidence when it repeats, or runs on in sequence", () => {
  const fields = always(fieldsOf(serialAndName()))
  const serials = (text: string) =>
    analyze(text, { fieldsFor: fields })
      .filter((word) => word.matches?.[0].field.key === "qp/serial")
      .map((word) => [word.matches![0].value, word.level])
  // A running station's serials to one caller after another.
  assert.deepEqual(serials("K1A 5NN 101 TU K2B 5NN 102 TU K3C 5NN 105"), [
    ["101", 2],
    ["102", 3],
    ["105", 3],
  ])
  // Going back, or jumping far ahead, is no run: likely a misread.
  assert.deepEqual(serials("K1A 5NN 101 TU K2B 5NN 99 TU K3C 5NN 900"), [
    ["101", 2],
    ["99", 2],
    ["900", 2],
  ])
  const zones = analyze("K1A 5NN 5 TU K2B 5NN 5", { fieldsFor: always(fieldsOf([zone()])) }).filter((word) => word.kind === "exchange")
  assert.deepEqual(
    zones.map((word) => word.level),
    [2, 3],
    "a zone sent every time is the same every time",
  )
  assert.deepEqual(
    zones.map((word) => word.repeated ?? false),
    [false, true],
  )
})

// What the pane raises to sure: a call heard again, an exchange value sent
// again or running on, never one in order once, and never cut back by the
// modem's doubt as the level is.
test("a call heard again, or a number sent again or in sequence, is marked repeated, whatever the modem made of it", () => {
  const calls = analyze("K1ABC K1ABC W9XYZ", { confidenceAt: () => 0.2 })
  assert.deepEqual(
    calls.map((word) => word.repeated),
    [true, true, false],
  )
  const serials = analyze("K1A 5NN 101 TU K2B 5NN 102 TU K3C 5NN 900", { fieldsFor: always(fieldsOf(serialAndName())) }).filter((word) => word.kind === "exchange")
  assert.deepEqual(
    serials.map((word) => [word.text, word.repeated ?? false]),
    [
      ["101", false],
      ["102", true],
      ["900", false],
    ],
  )
})

test("a word only a free-text field takes is read with low confidence", () => {
  const name = analyze("K1A 5NN 1 BOB", { fieldsFor: always(fieldsOf(serialAndName())) }).find((word) => word.text === "BOB")!
  assert.equal(name.level, 1)
})

test("the modem's own doubt caps what repetition claims", () => {
  const words = analyze("K1ABC K1ABC K1ABC", { confidenceAt: (at) => (at === 6 ? 0.3 : 0.9) })
  assert.deepEqual(
    words.map((word) => word.level),
    [3, 1, 3],
  )
})

test("text the modem may still read again is marked pending", () => {
  const words = analyze("CQ K1ABC", { base: 100, pendingFrom: 103 })
  assert.deepEqual(
    words.map((word) => [word.at, word.pending ?? false]),
    [
      [100, false],
      [103, true],
    ],
  )
})

test("the exchange is read with the fields for the call before its report", () => {
  const asked: (string | null)[] = []
  analyze("5NN 14 TU 9A1A 5NN ZG", {
    fieldsFor: (call) => {
      asked.push(call)
      return []
    },
  })
  assert.deepEqual(asked, [null, "9A1A"])
  assert.deepEqual(callsBeforeReports("5NN 14 TU 9A1A 5NN ZG TU 9A1A 5NN ZG"), [null, "9A1A"])
})

test("the call the copy is about is the last one heard twice, else the last one heard", () => {
  assert.equal(currentCall(analyze("K1ABC K1ABC TU W2XYZ")), "K1ABC")
  assert.equal(currentCall(analyze("K1ABC TU W2XYZ")), "W2XYZ")
  assert.equal(currentCall(analyze("CQ TEST")), null)
})
