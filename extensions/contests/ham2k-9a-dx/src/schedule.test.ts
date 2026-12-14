// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import { test } from "node:test"
import assert from "node:assert/strict"

import { contestDate, endOfContest, isContestOn, isNightBonus, nextRunningYear, startOfContest } from "./schedule.ts"

test("the third full weekend of December, 1400 Saturday to 1359 Sunday", () => {
  assert.deepEqual([2025, 2026, 2027, 2028].map(contestDate), ['2025-12-20', '2026-12-19', '2027-12-18', '2028-12-16'])
  assert.equal(startOfContest(2026), Date.UTC(2026, 11, 19, 14))
  assert.equal(endOfContest(2026), Date.UTC(2026, 11, 20, 14))
  assert.equal(isContestOn(Date.UTC(2026, 11, 20, 13, 59)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 20, 14)), false)
})

test("the next running rolls over three days after one ends", () => {
  assert.equal(nextRunningYear(Date.UTC(2026, 11, 13)), 2026)
  assert.equal(nextRunningYear(Date.UTC(2026, 11, 22)), 2026)
  assert.equal(nextRunningYear(Date.UTC(2026, 11, 24)), 2027)
})

test("the night bonus runs from 2300 Saturday to 0500 Sunday", () => {
  assert.equal(isNightBonus(Date.UTC(2026, 11, 19, 22, 59)), false)
  assert.equal(isNightBonus(Date.UTC(2026, 11, 19, 23, 0)), true)
  assert.equal(isNightBonus(Date.UTC(2026, 11, 20, 4, 59)), true)
  assert.equal(isNightBonus(Date.UTC(2026, 11, 20, 5, 0)), false)
  assert.equal(isNightBonus(undefined), false)
})
