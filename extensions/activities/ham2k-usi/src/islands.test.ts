// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Designations as operators type them, and the island list as USI publishes it.

import { test } from "node:test"
import assert from "node:assert/strict"

import { flatListEntry, islandPosition, parseDesignation, qsosToActivate, waterOf } from "./islands.ts"

test("a designation typed short or loose is the island's number, with USI's letter", () => {
  // AK001 is Prince of Wales, a shore island.
  assert.deepEqual(parseDesignation("ak1"), { number: "AK001", state: "AK", type: "S", ref: "AK001S" })
  assert.equal(parseDesignation("AK-001")?.ref, "AK001S")
  assert.equal(parseDesignation("AK001 S")?.ref, "AK001S")
  // The table's letter is USI's record, and wins over a mistyped one.
  assert.equal(parseDesignation("AK001L")?.ref, "AK001S")
})

test("an island not yet qualified has no letter, and keeps one typed for it", () => {
  // AK002, Chichagof, is on the list without a letter.
  assert.equal(parseDesignation("AK002")?.ref, "AK002")
  assert.equal(parseDesignation("AK002")?.type, undefined)
  // Qualified since the table was written: the typed letter stands.
  assert.equal(parseDesignation("AK002L")?.ref, "AK002L")
  // A number the table has never seen.
  assert.equal(parseDesignation("ZZ999R")?.ref, "ZZ999R")
})

test("anything else is no designation", () => {
  for (const text of ["", "NY", "NY1234", "N005L", "NY005X", "US-1234", undefined]) {
    assert.equal(parseDesignation(text), undefined, String(text))
  }
})

test("lakes and rivers are fresh water, the shore is salt", () => {
  assert.equal(waterOf("L"), "fresh")
  assert.equal(waterOf("R"), "fresh")
  assert.equal(waterOf("S"), "salt")
  assert.equal(waterOf(undefined), undefined)
})

test("the island table places the islands USI's map does", () => {
  const position = islandPosition("AK001")
  assert.ok(position && Math.abs(position.lat - 55.67) < 0.01 && Math.abs(position.lon - -132.85) < 0.01)
})

test("each line of the flat list becomes an island, and its comments nothing", () => {
  assert.equal(flatListEntry([";"]), null)
  assert.equal(flatListEntry(["; U.S. Islands Awards Program - Island List"]), null)

  const entry = flatListEntry(["AK001", "Prince of Wales (AK001S)"])!
  assert.equal(entry.key, "AK001S")
  assert.equal(entry.name, "Prince of Wales")
  assert.equal(entry.subCategory, "AK")
  assert.ok(entry.lat != null && entry.lon != null)
  assert.equal((entry.data as Record<string, unknown>).grid, "CO35nq")
})

test("the flat list's quirks are read as USI meant them", () => {
  // A stray lowercase state, and a space or a tab inside the parentheses.
  assert.equal(flatListEntry(["Fl569", "Spoil SL17 (FL569R)"])!.key, "FL569R")
  assert.equal(flatListEntry(["MD054", "Prettyboy B (MD054 )"])!.key, "MD054")
  assert.equal(flatListEntry(["MN139", "West Reipas (MN139L\t)"])!.key, "MN139L")
  // Windows-1252 typography, decoded as Latin-1.
  assert.equal(flatListEntry(["GA059", "Webster\u0092s Ferry (GA059R)"])!.name, "Webster’s Ferry")
  // The list's letter is newer than the bundled table's.
  assert.equal(flatListEntry(["AK002", "Chichagof (AK002L)"])!.key, "AK002L")
})

test("an island already qualified is activated by one contact, a new one takes 15", () => {
  assert.equal(qsosToActivate(["NY011R"]), 1)
  assert.equal(qsosToActivate(["AK002"]), 15)
  assert.equal(qsosToActivate(["AK001S", "AK002"]), 15)
})

test("a line's own number is the island, whatever its parentheses say", () => {
  // Typos in the parentheses: only their letter is taken.
  assert.equal(flatListEntry(["KY029", "Devil's Elbow (KT029 )"])!.key, "KY029")
  assert.equal(flatListEntry(["NJ043", "Osborn (NK043S)"])!.key, "NJ043S")
  assert.equal(flatListEntry(["MO106", "Cuivre (MO016R)"])!.key, "MO106R")
  assert.equal(flatListEntry(["NJ043", "Osborn (NK043S)"])!.subCategory, "NJ")
})

test("a parenthesis closed with a brace, or not at all, is still the designation", () => {
  const old = flatListEntry(["SC071", "Old (SC071R}"])!
  assert.deepEqual([old.key, old.name], ["SC071R", "Old"])
  assert.equal(flatListEntry(["WI053", "Island 205 (WI053r)"])!.key, "WI053R")
  // Left open, it may have lost its letter: the island table's stands.
  const plum = flatListEntry(["DE019", "Plum Beach (DE019"])!
  assert.deepEqual([plum.key, plum.name], ["DE019S", "Plum Beach"])
  const ellicott = flatListEntry(["NY035", "Ellicott aka Threemile (NY035R"])!
  assert.deepEqual([ellicott.key, ellicott.name], ["NY035R", "Ellicott aka Threemile"])
})

test("a parenthesis holding words is part of the name", () => {
  const desecheo = flatListEntry(["OI002", "Desecheo (see PR046S)"])!
  assert.deepEqual([desecheo.key, desecheo.name], ["OI002", "Desecheo (see PR046S)"])
})

test("a space before the letter, inside the parentheses, still gives it", () => {
  assert.equal(flatListEntry(["AK002", "Chichagof (AK002 L)"])!.key, "AK002L")
})

test("a number written any other way than the list's is no island line", () => {
  assert.equal(flatListEntry(["AK1", "Prince of Wales (AK001S)"]), null)
  assert.equal(flatListEntry(["AK001S", "Prince of Wales (AK001S)"]), null)
})
