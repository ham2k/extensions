// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { alpha, mix } from "./palette.ts"

test("a see-through colour keeps its own alpha under another, as the theme's worked token does", () => {
  // `worked` is the ink at 60%: veiling it to half without reading its alpha would draw it at 50%, not 30%.
  assert.equal(alpha("#99123456", 0.5), "#4D123456")
  assert.equal(alpha("#2EC5F0", 0.15), "#262EC5F0")
})

test("a mix moves from one colour toward the other, leaving any alpha out", () => {
  assert.equal(mix("#000000", "#FFFFFF", 0.5), "#808080")
  assert.equal(mix("#80000000", "#FF00FF00", 1), "#00FF00")
})
