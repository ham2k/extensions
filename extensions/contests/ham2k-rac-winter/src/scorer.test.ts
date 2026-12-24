// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The contest's scoring: 10 points for Canada and VEØs, 20 for the RAC
// official stations and 2 for anyone else, times the provinces and
// territories worked per band and per mode. Callsigns resolve against the
// bundled country file.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { RACWinterScorer, pointsFor } from "./scorer.ts"

const ctx = { online: false, locale: 'en' } as never

function qso(call: string, exchange: Record<string, JSONValue> | undefined, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return {
    their: { call },
    band: '20m',
    mode: 'CW',
    startAtMillis: Date.UTC(2026, 11, 27, 14),
    refs: exchange === undefined ? [] : [{ type: 'rac-winter', ...exchange }],
    ...extra,
  }
}

function run(qsos: Record<string, JSONValue>[], entry: Record<string, JSONValue> = {}, stationCall = 'K1ABC') {
  const operation = { uuid: 'op', stationCall }
  const ref = { type: 'rac-winter', ...entry }
  let sheet = RACWinterScorer.startScoresheet({ operation, ref }, ctx)
  const scores = qsos.map((q) => {
    const r = RACWinterScorer.scoreQso({ scoresheet: sheet, qso: q, operation, ref, isNewDay: false }, ctx)
    sheet = r.scoresheet
    return r.score
  })
  const summarize = (scope: 'operation' | 'day') => RACWinterScorer.summarizeScore({ scoresheet: sheet, operation, ref, scope }, ctx)['rac-winter']
  return { scores, summary: summarize('operation'), day: summarize('day') }
}

test("points: Canada and VEØ 10, the RAC official stations 20, anyone else 2", () => {
  assert.deepEqual(['VE3ABC', 'VY1AA', 'CY9C', 'VE0ABC', 'VE3ABC/MM'].map(pointsFor), [10, 10, 10, 10, 10])
  assert.deepEqual(['VA3RAC', 'VE3RHQ', 'VO2RAC'].map(pointsFor), [20, 20, 20])
  assert.deepEqual(['K1ABC', 'DL1ABC', 'VE3ABC/W1'].map(pointsFor), [2, 2, 2])
})

test("provinces multiply per band and per mode, and a station counts once on each", () => {
  const { scores, summary } = run([
    qso('VE3ABC', { theirLocation: 'ON' }),
    qso('VA3RAC', { theirLocation: 'ON' }),
    qso('VE3ABC', { theirLocation: 'ON' }, { mode: 'USB' }),
    qso('VE3ABC', { theirLocation: 'ON' }, { band: '40m' }),
    // FM and SSB are both phone.
    qso('VE3ABC', { theirLocation: 'ON' }, { mode: 'FM' }),
    qso('DL1ABC', { theirSerial: '12' }),
    qso('VE0ABC', { theirSerial: '3' }),
    // Labrador and Newfoundland are one multiplier.
    qso('VO1AA', { theirLocation: 'NL' }),
    qso('VO2AA', { theirLocation: 'LB' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [10, 20, 10, 10, 0, 2, 10, 10, 10])
  assert.equal(scores[4].dupe, true)
  assert.deepEqual(scores.map((s) => !!s.notices?.includes('newMult')), [true, false, true, true, false, false, false, true, false])
  assert.equal(summary.mults, 4)
  assert.equal(summary.qsos, 8)
  assert.equal(summary.racQsos, 1)
  assert.equal(summary.total, 82 * 4)
  assert.equal(summary.summary, '×4: 328')
})

test("a log with no Canadian station is granted one multiplier, and only until it has one", () => {
  const none = run([qso('DL1ABC', { theirSerial: '1' }), qso('VE0ABC', { theirSerial: '1' })])
  assert.equal(none.summary.mults, 1)
  assert.equal(none.summary.total, 12)
  assert.match(JSON.stringify(none.summary), /1 multiplier granted/)
  const one = run([qso('DL1ABC', { theirSerial: '1' }), qso('VE3ABC', { theirLocation: 'ON' })])
  assert.equal(one.summary.mults, 1)
  assert.equal(one.summary.total, 12)
  assert.doesNotMatch(JSON.stringify(one.summary), /granted/)
})

test("a province not typed is the likely one; a blank or bad exchange holds the contact back or flags it", () => {
  const { scores, summary } = run([
    qso('VE3ABC', undefined),
    qso('VE7ABC', { theirLocation: '' }),
    qso('VE6ABC', { theirLocation: 'XX' }),
    qso('DL1ABC', undefined),
    // A province left from before the call was corrected is not a serial.
    qso('K1ABC', { theirLocation: 'ON' }),
  ])
  assert.equal(scores[0].incomplete, undefined)
  assert.deepEqual(scores[1].incomplete, ['rac-winter/theirLocation'])
  assert.deepEqual(scores[2].alerts, ['invalidExchange'])
  assert.deepEqual(scores[3].incomplete, ['rac-winter/theirSerial'])
  assert.deepEqual(scores[4].incomplete, ['rac-winter/theirSerial'])
  // The points count either way; the multiplier only when it is known.
  assert.deepEqual(scores.map((s) => s.value), [10, 10, 10, 2, 2])
  assert.equal(summary.mults, 1)
})

test("digital voice is phone, and a call copied in part is worth what its country is", () => {
  const { scores } = run([
    qso('VE3ABC', { theirLocation: 'ON' }, { band: '2m', mode: 'C4FM' }),
    qso('VE3ABC', { theirLocation: 'ON' }, { band: '2m', mode: 'FM' }),
    qso('K1A?', { theirSerial: '123' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [10, 0, 2])
  assert.equal(scores[1].dupe, true)
  assert.equal(scores[2].incomplete, undefined)
})

test("other modes and bands do not count, nor what the category leaves out", () => {
  const on = { theirLocation: 'ON' }
  const all = [qso('VE3ABC', on), qso('VE3ABC', on, { mode: 'SSB' }), qso('VE3ABC', on, { band: '40m' }), qso('VE3ABC', on, { mode: 'FT8' }), qso('VE3ABC', on, { band: '30m' }), qso('VE3ABC', on, { band: '2m', mode: 'FM' })]
  const values = (entry: Record<string, JSONValue>) => run(all, entry).scores.map((s) => s.value)
  assert.deepEqual(values({}), [10, 10, 10, 0, 0, 10])
  assert.deepEqual(values({ entry: 'SOAB-CW' }), [10, 0, 10, 0, 0, 0])
  assert.deepEqual(values({ entry: 'SOAB-PH' }), [0, 10, 0, 0, 0, 10])
  assert.deepEqual(values({ entry: 'SOSB', band: '40m' }), [0, 0, 10, 0, 0, 0])
  assert.deepEqual(run(all).scores.slice(3, 5).map((s) => s.alerts), [['invalidMode'], ['invalidBand']])
})

test("an all-band single operator is told while one mode is missing", () => {
  const cw = [qso('VE3ABC', { theirLocation: 'ON' })]
  const warned = (qsos: Record<string, JSONValue>[], entry: string) => /needs a contact on CW and one on phone/.test(JSON.stringify(run(qsos, { entry }).summary))
  assert.equal(warned(cw, 'SOAB-LOW'), true)
  assert.equal(warned([...cw, qso('VE3ABC', { theirLocation: 'ON' }, { mode: 'SSB' })], 'SOAB-LOW'), false)
  assert.equal(warned(cw, 'SOAB-CW'), false)
  assert.equal(warned([], 'SOAB-LOW'), false)
})

test("a day's summary is the score so far, for the QSO list's day header", () => {
  const { day, summary } = run([qso('VE3ABC', { theirLocation: 'ON' })])
  assert.equal(day.for, 'day')
  assert.ok(day.icon)
  assert.equal(day.summary, summary.summary)
  assert.equal(day.total, summary.total)
})
