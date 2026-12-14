// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { cabrilloCategories, contestRules, scoredBands, scoredMode, transmitterColumns, twoBandSoapbox, twoBandsMissLowBand } from "./entry.ts"

const lines = (ref: Record<string, string>) => Object.fromEntries(cabrilloCategories({ type: '9a-dx', ...ref }).filter(([, value]) => value))

test("each category writes the Cabrillo lines it claims, and nothing undeclared", () => {
  assert.deepEqual(lines({}), {})
  assert.deepEqual(lines({ entry: 'CHECKLOG' }), { 'CATEGORY-OPERATOR': 'CHECKLOG' })
  assert.deepEqual(lines({ entry: 'SOAB-CW-LOW', overlay: 'YOUTH' }), {
    'CATEGORY-OPERATOR': 'SINGLE-OP', 'CATEGORY-BAND': 'ALL', 'CATEGORY-MODE': 'CW', 'CATEGORY-POWER': 'LOW', 'CATEGORY-TRANSMITTER': 'ONE', 'CATEGORY-OVERLAY': 'YOUTH',
  })
  assert.deepEqual(lines({ entry: 'SOSB', band: '40m' }), {
    'CATEGORY-OPERATOR': 'SINGLE-OP', 'CATEGORY-BAND': '40M', 'CATEGORY-MODE': 'MIXED', 'CATEGORY-POWER': 'HIGH', 'CATEGORY-TRANSMITTER': 'ONE',
  })
  // Cabrillo has no word for two bands: none is claimed, and the bands go on the soapbox.
  assert.equal(lines({ entry: 'SO2B', band: '80m', band2: '20m' })['CATEGORY-BAND'], undefined)
  assert.equal(twoBandSoapbox({ entry: 'SO2B', band: '80m', band2: '20m' }), 'Single Op Two Bands: 80m and 20m')
  // The overlay is for single operators only.
  assert.deepEqual(lines({ entry: 'MOST', overlay: 'YOUTH' }), {
    'CATEGORY-OPERATOR': 'MULTI-OP', 'CATEGORY-BAND': 'ALL', 'CATEGORY-MODE': 'MIXED', 'CATEGORY-POWER': 'HIGH', 'CATEGORY-TRANSMITTER': 'ONE',
  })
})

test("what each category scores", () => {
  assert.equal(scoredMode({ entry: 'SOAB-SSB-HIGH' }), 'SSB')
  assert.equal(scoredMode({ entry: 'SOAB-MIXED-QRP' }), undefined)
  assert.deepEqual(scoredBands({ entry: 'SOSB', band: '15m' }), ['15m'])
  assert.equal(scoredBands({ entry: 'SO2B', band: '15m' }), undefined)
  assert.equal(scoredBands({ entry: 'SOAB-CW-HIGH', band: '15m' }), undefined)
  // The same band twice is not yet two bands.
  assert.equal(scoredBands({ entry: 'SO2B', band: '40m', band2: '40m' }), undefined)
  assert.equal(twoBandSoapbox({ entry: 'SO2B', band: '40m', band2: '40m' }), undefined)
})

test("a European two-band entry needs 160, 80 or 40m among its bands", () => {
  assert.equal(twoBandsMissLowBand({ entry: 'SO2B', band: '20m', band2: '15m' }, 'EU'), true)
  assert.equal(twoBandsMissLowBand({ entry: 'SO2B', band: '40m', band2: '15m' }, 'EU'), false)
  assert.equal(twoBandsMissLowBand({ entry: 'SO2B', band: '20m', band2: '15m' }, 'NA'), false)
  assert.equal(twoBandsMissLowBand({ entry: 'SOSB', band: '20m' }, 'EU'), false)
})

test("self-spotting is allowed on SSB only, and assistance for everyone", () => {
  assert.deepEqual(contestRules('SOAB-CW-LOW'), { assistance: true, selfSpotting: false })
  assert.deepEqual(contestRules('SOAB-SSB-LOW'), { assistance: true, selfSpotting: true })
  assert.deepEqual(contestRules(undefined), { assistance: true, selfSpotting: true })
})

test("a multi-op log marks each contact RUN (0) or MULT (1) by its operating position", () => {
  const qsos: Record<string, JSONValue>[] = [{ our: { operatingPosition: 'mult' } }, { our: { operatingPosition: '1' } }, {}]
  const columns = transmitterColumns({ entry: 'MOST' }, qsos)
  assert.deepEqual(qsos.map(columns), [['1'], ['0'], ['0']])
  assert.deepEqual(qsos.map(transmitterColumns({ entry: 'SOAB-CW-LOW' }, qsos)), [[], [], []])
})
