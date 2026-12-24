// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import { test } from "node:test"
import assert from "node:assert/strict"

import manifest from "../manifest.json" with { type: "json" }
import { ANNOUNCED, contestDate, endOfContest, isContestOn, nextRunningYear, relevanceFor, startOfContest } from "./schedule.ts"

test("the whole UTC day RAC announced", () => {
  assert.equal(startOfContest(2026), Date.UTC(2026, 11, 27))
  assert.equal(endOfContest(2026), Date.UTC(2026, 11, 28))
  assert.equal(isContestOn(Date.UTC(2026, 11, 26, 23, 59)), false)
  assert.equal(isContestOn(Date.UTC(2026, 11, 27)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 27, 23, 59)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 28)), false)
})

test("a year whose date isn't announced shows only the year, and is never on", () => {
  assert.equal(contestDate(2026), '2026-12-27')
  assert.equal(contestDate(2027), '2027')
  assert.equal(isContestOn(startOfContest(2027)), false)
  assert.equal(new Date(startOfContest(2027)).getUTCFullYear(), 2027)
})

test("the next running rolls over three days after one ends", () => {
  assert.equal(nextRunningYear(Date.UTC(2026, 11, 24)), 2026)
  assert.equal(nextRunningYear(Date.UTC(2026, 11, 30)), 2026)
  assert.equal(nextRunningYear(Date.UTC(2027, 0, 5)), 2027)
})

test("the search ranks it first while it runs, and last once it is over", () => {
  assert.equal(relevanceFor(Date.UTC(2026, 11, 27, 12)), 1)
  assert.ok(relevanceFor(Date.UTC(2026, 11, 24)) > relevanceFor(Date.UTC(2026, 10, 1)))
  assert.equal(relevanceFor(Date.UTC(2026, 11, 29)), 0.05)
})

test("the catalog lists the dates the contest knows", () => {
  assert.deepEqual(manifest.relevance.dates, Object.keys(ANNOUNCED).map((year) => contestDate(Number(year))))
})
