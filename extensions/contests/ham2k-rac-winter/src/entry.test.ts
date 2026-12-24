// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { cabrilloCategories, contestRules, entryCounts, needsBothModes, rookieSoapbox, scoredBand, scoredMode, transmitterColumns } from "./entry.ts"

const lines = (ref: Record<string, string>) => Object.fromEntries(cabrilloCategories({ type: 'rac-winter', ...ref }).filter(([, value]) => value))

test("each category writes the Cabrillo lines it claims, and nothing undeclared", () => {
  assert.deepEqual(lines({}), {})
  assert.deepEqual(lines({ entry: 'CHECKLOG' }), { 'CATEGORY-OPERATOR': 'CHECKLOG' })
  assert.deepEqual(lines({ entry: 'SOAB-QRP' }), {
    'CATEGORY-OPERATOR': 'SINGLE-OP', 'CATEGORY-ASSISTED': 'NON-ASSISTED', 'CATEGORY-BAND': 'ALL', 'CATEGORY-MODE': 'MIXED', 'CATEGORY-POWER': 'QRP', 'CATEGORY-TRANSMITTER': 'ONE',
  })
  // The specification's word for phone is SSB.
  assert.deepEqual(lines({ entry: 'SOAB-PH', power: 'LOW', overlay: 'ROOKIE' }), {
    'CATEGORY-OPERATOR': 'SINGLE-OP', 'CATEGORY-ASSISTED': 'NON-ASSISTED', 'CATEGORY-BAND': 'ALL', 'CATEGORY-MODE': 'SSB', 'CATEGORY-POWER': 'LOW', 'CATEGORY-TRANSMITTER': 'ONE', 'CATEGORY-OVERLAY': 'ROOKIE',
  })
  assert.deepEqual(lines({ entry: 'SOSB', band: '40m' }), {
    'CATEGORY-OPERATOR': 'SINGLE-OP', 'CATEGORY-ASSISTED': 'NON-ASSISTED', 'CATEGORY-BAND': '40M', 'CATEGORY-MODE': 'MIXED', 'CATEGORY-TRANSMITTER': 'ONE',
  })
  assert.equal(lines({ entry: 'SOA-HIGH' })['CATEGORY-ASSISTED'], 'ASSISTED')
  // A power left over from another category is not this one's, nor a rookie's overlay a team's.
  assert.deepEqual(lines({ entry: 'MOST-LOW', power: 'HIGH', overlay: 'ROOKIE' }), {
    'CATEGORY-OPERATOR': 'MULTI-OP', 'CATEGORY-BAND': 'ALL', 'CATEGORY-MODE': 'MIXED', 'CATEGORY-POWER': 'LOW', 'CATEGORY-TRANSMITTER': 'ONE',
  })
  assert.equal(lines({ entry: 'MOMT', power: 'HIGH' })['CATEGORY-TRANSMITTER'], 'MULTI')
})

test("a rookie's log says when they were first licensed", () => {
  assert.equal(rookieSoapbox({ entry: 'SOAB-LOW', overlay: 'ROOKIE', licensed: ' January  2025 ' }), 'First licensed in January 2025')
  assert.equal(rookieSoapbox({ entry: 'SOAB-LOW', overlay: 'ROOKIE' }), undefined)
  assert.equal(rookieSoapbox({ entry: 'SOAB-LOW', overlay: '', licensed: 'January 2025' }), undefined)
  assert.equal(rookieSoapbox({ entry: 'MOMT', overlay: 'ROOKIE', licensed: 'January 2025' }), undefined)
})

test("what each category counts", () => {
  const cw20 = { band: '20m', mode: 'CW' }
  const ssb40 = { band: '40m', mode: 'LSB' }
  assert.equal(scoredMode({ entry: 'SOAB-PH' }), 'PH')
  assert.equal(scoredMode({ entry: 'SOAB-LOW' }), undefined)
  assert.equal(scoredBand({ entry: 'SOSB', band: '2m' }), '2m')
  assert.equal(scoredBand({ entry: 'SOAB-LOW', band: '2m' }), undefined)
  const counted = (ref: Record<string, JSONValue> | undefined) => [cw20, ssb40].map((qso) => entryCounts(ref, qso))
  assert.deepEqual(counted(undefined), [true, true])
  assert.deepEqual(counted({ entry: 'SOAB-CW' }), [true, false])
  assert.deepEqual(counted({ entry: 'SOSB', band: '40m' }), [false, true])
  assert.deepEqual(counted({ entry: 'SOSB' }), [true, true])
  // Digital voice is phone; data is no mode of this contest.
  assert.equal(entryCounts({ entry: 'SOAB-PH' }, { band: '2m', mode: 'C4FM' }), true)
  for (const qso of [{ band: '20m', mode: '' }, { band: '20m', mode: 'FT8' }, { band: '20m', mode: 'RTTY' }, { band: '30m', mode: 'CW' }]) assert.equal(entryCounts(undefined, qso), false)
})

test("the high and low power all-band categories need both modes; QRP takes single-mode entries too", () => {
  assert.deepEqual(['SOAB-HIGH', 'SOAB-LOW', 'SOAB-QRP', 'SOAB-CW', 'SOA-LOW', 'MOMT', ''].map((entry) => needsBothModes({ entry })), [true, true, false, false, false, false, false])
})

test("spotting and self-spotting are for the Assisted and Multi-Op categories", () => {
  for (const entry of ['SOAB-LOW', 'SOAB-CW', 'SOSB']) assert.deepEqual(contestRules(entry), { assistance: false, selfSpotting: false }, entry)
  for (const entry of ['SOA-LOW', 'MOST-HIGH', 'MOMT', undefined]) assert.deepEqual(contestRules(entry), { assistance: true, selfSpotting: true }, String(entry))
})

test("a multi-op, single-transmitter log marks each contact run (0) or multiplier (1)", () => {
  const qsos: Record<string, JSONValue>[] = [{ our: { operatingPosition: 'mult' } }, { our: { operatingPosition: '1' } }, {}]
  assert.deepEqual(qsos.map(transmitterColumns({ entry: 'MOST-LOW' }, qsos)), [['1'], ['0'], ['0']])
  assert.deepEqual(qsos.map(transmitterColumns({ entry: 'SOAB-LOW' }, qsos)), [[], [], []])
  assert.deepEqual(qsos.map(transmitterColumns({ entry: 'MOMT' }, qsos)), [[], [], []])
})
