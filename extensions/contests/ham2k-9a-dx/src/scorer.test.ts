// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The 9A DX Contest's scoring turns on which side each station is on: a 9A
// entrant scores by continent and band, anyone else by whether the station
// is 9A, on their continent or not; counties, zones and countries multiply
// per band and per mode. Callsigns resolve against the bundled country file.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { NineADXScorer, pointsFor } from "./scorer.ts"

const ctx = { online: false, locale: 'en' } as never
const START = Date.UTC(2026, 11, 19, 14, 0)

function qso(call: string, exchange: Record<string, JSONValue> | undefined, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return {
    their: { call },
    band: '20m',
    mode: 'CW',
    startAtMillis: START,
    refs: exchange === undefined ? [] : [{ type: '9a-dx', ...exchange }],
    ...extra,
  }
}

function run(stationCall: string, qsos: Record<string, JSONValue>[], ref: Record<string, JSONValue> = { type: '9a-dx' }) {
  const operation = { uuid: 'op', stationCall }
  let sheet = NineADXScorer.startScoresheet({ operation, ref }, ctx)
  const scores = qsos.map((q) => {
    const r = NineADXScorer.scoreQso({ scoresheet: sheet, qso: q, operation, ref, isNewDay: false }, ctx)
    sheet = r.scoresheet
    return r.score
  })
  const summary = NineADXScorer.summarizeScore({ scoresheet: sheet, operation, ref, scope: 'operation' }, ctx)['9a-dx']
  return { sheet, scores, summary }
}

test("a 9A station's points: 1 for 9A, Europe 4 and 2, elsewhere 10, 8 and 6", () => {
  const points = (theyAre9A: boolean, theirContinent: string, band: string) =>
    pointsFor({ weAre9A: true, theyAre9A, ourContinent: 'EU', theirContinent, band })
  assert.deepEqual(['160m', '80m', '40m', '20m', '15m', '10m'].map((band) => points(true, 'EU', band)), [1, 1, 1, 1, 1, 1])
  assert.deepEqual(['160m', '80m', '40m', '20m', '15m', '10m'].map((band) => points(false, 'EU', band)), [4, 4, 2, 2, 2, 2])
  assert.deepEqual(['160m', '80m', '40m', '20m', '15m', '10m'].map((band) => points(false, 'NA', band)), [10, 10, 8, 6, 6, 6])
})

test("anyone else's points: 9A 10 and 6, another continent 6 and 3, their own 2 and 1", () => {
  const points = (theyAre9A: boolean, theirContinent: string, band: string) =>
    pointsFor({ weAre9A: false, theyAre9A, ourContinent: 'NA', theirContinent, band })
  assert.deepEqual(['160m', '80m', '40m', '20m', '15m', '10m'].map((band) => points(true, 'EU', band)), [10, 10, 10, 6, 6, 6])
  assert.deepEqual(['160m', '80m', '40m', '20m', '15m', '10m'].map((band) => points(false, 'EU', band)), [6, 6, 6, 3, 3, 3])
  assert.deepEqual(['160m', '80m', '40m', '20m', '15m', '10m'].map((band) => points(false, 'NA', band)), [2, 2, 2, 1, 1, 1])
})

test("a DX station: counties, zones and countries multiply, per band and per mode", () => {
  const { scores, summary } = run('K1ABC', [
    qso('9A1AA', { theirCounty: 'ZG' }),
    qso('9A2BB', { theirCounty: 'ZG' }),
    qso('DL1ABC', { theirZone: '28' }),
    qso('W1AW', { theirZone: '8' }),
    // The same station on another mode, and on another band, is a new contact.
    qso('9A1AA', { theirCounty: 'ZG' }, { mode: 'SSB' }),
    qso('9A1AA', { theirCounty: 'ZG' }, { band: '40m' }),
    // A repeat on the same band and mode is a dupe.
    qso('DL1ABC', { theirZone: '28' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [6, 6, 3, 1, 6, 10, 0])
  assert.equal(scores[6].dupe, true)
  assert.deepEqual(scores.map((s) => s.notices ?? []), [['newMult'], [], ['newMult'], ['newMult'], ['newMult'], ['newMult'], []])
  // 20m CW: ZG, 9A, Z28, DL, Z8, K; 20m SSB: ZG, 9A; 40m CW: ZG, 9A.
  assert.equal(summary.mults, 10)
  assert.equal(summary.counties, 3)
  assert.equal(summary.zones, 2)
  assert.equal(summary.countries, 5)
  assert.equal(summary.total, 32 * 10)
  assert.equal(summary.summary, '×10: 320')
})

// The QSO list's day header shows only the tallies a day section carries,
// and the contest's is the one the operator logs for.
test("a day's summary is the score so far, for the QSO list's day header", () => {
  const { sheet } = run('K1ABC', [
    qso('9A1AA', { county: 'ZG' }),
    qso('S51A', { zone: '15' }),
  ])
  const day = NineADXScorer.summarizeScore({ scoresheet: sheet, operation: { uuid: 'op', stationCall: 'K1ABC' }, ref: { type: '9a-dx' }, scope: 'day' }, ctx)['9a-dx']
  const whole = NineADXScorer.summarizeScore({ scoresheet: sheet, operation: { uuid: 'op', stationCall: 'K1ABC' }, ref: { type: '9a-dx' }, scope: 'operation' }, ctx)['9a-dx']
  assert.equal(day.for, 'day')
  assert.ok(day.icon)
  assert.equal(day.summary, whole.summary)
  assert.equal(day.total, whole.total)
})

test("a 9A station counts its county and 9A, and no zone; WAE countries count apart", () => {
  const { scores, summary } = run('9A1AA', [
    qso('9A2BB', { theirCounty: 'st' }),
    qso('IT9ABC', { theirZone: '28' }),
    qso('I1ABC', { theirZone: '28' }),
    qso('JA1ABC', { theirZone: '45' }, { band: '40m' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [1, 2, 2, 8])
  assert.equal(summary.counties, 1)
  assert.equal(summary.zones, 2)
  assert.equal(summary.countries, 4)
})

test("the night bonus adds 2 points from 2300 Saturday to 0500 Sunday", () => {
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour, minute)
  const { scores, summary } = run('K1ABC', [
    qso('DL1ABC', { theirZone: '28' }, { startAtMillis: at(19, 22, 59) }),
    qso('DL2ABC', { theirZone: '28' }, { startAtMillis: at(19, 23, 0) }),
    qso('DL3ABC', { theirZone: '28' }, { startAtMillis: at(20, 4, 59) }),
    qso('DL4ABC', { theirZone: '28' }, { startAtMillis: at(20, 5, 0) }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [3, 5, 5, 3])
  assert.equal(summary.bonusQsos, 2)
})

test("a zone not typed is the country file's; a blank or bad exchange holds the contact back or flags it", () => {
  const { scores, summary } = run('K1ABC', [
    qso('DL1ABC', undefined),
    qso('9A1AA', undefined),
    qso('9A2BB', { theirCounty: 'XX' }),
    qso('JA1ABC', { theirZone: '' }),
  ])
  assert.equal(scores[0].incomplete, undefined)
  assert.deepEqual(scores[1].incomplete, ['9a-dx/theirCounty'])
  assert.deepEqual(scores[2].alerts, ['invalidExchange'])
  assert.deepEqual(scores[3].incomplete, ['9a-dx/theirZone'])
  // Points either way; one zone (DL's), and three countries: DL, 9A once, JA.
  assert.deepEqual(scores.map((s) => s.value), [3, 6, 6, 3])
  assert.equal(summary.zones, 1)
  assert.equal(summary.countries, 3)
})

test("other modes and bands do not count, nor what a CW, SSB, single or two-band entry leaves out", () => {
  const plain = run('K1ABC', [qso('DL1ABC', { theirZone: '28' }, { mode: 'FT8' }), qso('DL1ABC', { theirZone: '28' }, { band: '30m' })])
  assert.deepEqual(plain.scores.map((s) => s.alerts), [['invalidMode'], ['invalidBand']])

  const cw = run('K1ABC', [qso('DL1ABC', { theirZone: '28' }, { mode: 'USB' })], { type: '9a-dx', entry: 'SOAB-CW-LOW' })
  assert.deepEqual(cw.scores[0].alerts, ['invalidMode'])
  const ssb = run('K1ABC', [qso('DL1ABC', { theirZone: '28' }, { mode: 'LSB' })], { type: '9a-dx', entry: 'SOAB-SSB-LOW' })
  assert.equal(ssb.scores[0].value, 3)

  const single = run('K1ABC', [qso('DL1ABC', { theirZone: '28' }), qso('DL1ABC', { theirZone: '28' }, { band: '40m' })], { type: '9a-dx', entry: 'SOSB', band: '40m' })
  assert.deepEqual(single.scores.map((s) => s.value), [0, 6])
  assert.deepEqual(single.scores[0].alerts, ['invalidBand'])

  const two = run('K1ABC', [qso('DL1ABC', { theirZone: '28' }), qso('DL1ABC', { theirZone: '28' }, { band: '80m' }), qso('DL1ABC', { theirZone: '28' }, { band: '40m' })], { type: '9a-dx', entry: 'SO2B', band: '80m', band2: '20m' })
  assert.deepEqual(two.scores.map((s) => s.value), [3, 6, 0])
})
