// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import type { JSONValue } from "@ham2k/extension-sdk"
import { test } from "node:test"
import assert from "node:assert/strict"

import {
  asMonth,
  knownYear,
  monthField,
  monthName,
  nearestMonth,
  nearestRunning,
  operationStartMillis,
  runningForOperation,
  sameDayEachYear,
  storedYearIn,
  utcYear,
  yearField,
  yearly,
} from "./index.ts"

test("a ref's own year wins over its label", () => {
  assert.equal(knownYear({ year: 2025, label: 'New York QSO Party 2026' }), 2025)
  assert.equal(knownYear({ year: '2025' }), 2025)
})

test("a ref saved before years were stored keeps the year its label names", () => {
  assert.equal(knownYear({ label: 'New York QSO Party 2026' }), 2026)
  assert.equal(knownYear({ label: 'NAQP CW January 2026' }), 2026)
})

test("a ref that names no year has none, rather than a guess", () => {
  assert.equal(knownYear({ label: 'ARRL Sweepstakes' }), undefined)
  assert.equal(knownYear({}), undefined)
  assert.equal(knownYear(undefined), undefined)
  // A label ending in a number that is not a year names none.
  assert.equal(knownYear({ label: 'Region 1 Field Day 12345' }), undefined)
  assert.equal(knownYear({ year: 'soon', label: 'CQ WW' }), undefined)
})

test("a year is its UTC year", () => {
  assert.equal(utcYear(Date.UTC(2027, 0, 1, 0, 30)), 2027)
})

test("months are named in English and read back from a ref", () => {
  assert.equal(monthName(1), 'January')
  assert.equal(monthName(12), 'December')
  assert.equal(asMonth('8'), 8)
  assert.equal(asMonth(13), undefined)
})

test("a running's month snaps to the nearest one in the same year", () => {
  // CW's January to RTTY's February; its August to RTTY's July.
  assert.equal(nearestMonth(1, [2, 7]), 2)
  assert.equal(nearestMonth(8, [2, 7]), 7)
  // Never round the turn of the year: December stays in the year it names.
  assert.equal(nearestMonth(12, [1, 6]), 6)
  assert.equal(nearestMonth(3, []), undefined)
})

/// ARRL 160 starts the first Friday of December, 2200Z.
const arrl160 = yearly((year) => {
  const first = new Date(Date.UTC(year, 11, 1))
  const friday = 1 + ((5 - first.getUTCDay() + 7) % 7)
  return Date.UTC(year, 11, friday, 22)
})

test("the nearest running is the one just past as well as the one coming", () => {
  // A week after the 2026 running: that one, not 2027's.
  assert.equal(nearestRunning(Date.UTC(2026, 11, 10), arrl160)?.year, 2026)
  // In January, still the December just past.
  assert.equal(nearestRunning(Date.UTC(2027, 0, 20), arrl160)?.year, 2026)
  // From July on, the one coming.
  assert.equal(nearestRunning(Date.UTC(2027, 6, 20), arrl160)?.year, 2027)
})

test("an event that runs more than once a year has a month in its running", () => {
  const naqpCw = (year: number) => [
    { year, month: 1, startMillis: Date.UTC(year, 0, 10, 18) },
    { year, month: 8, startMillis: Date.UTC(year, 7, 1, 18) },
  ]
  assert.deepEqual(nearestRunning(Date.UTC(2026, 7, 2), naqpCw), { year: 2026, month: 8, startMillis: Date.UTC(2026, 7, 1, 18) })
  assert.equal(nearestRunning(Date.UTC(2026, 11, 20), naqpCw)?.month, 1)
  assert.equal(nearestRunning(Date.UTC(2026, 11, 20), naqpCw)?.year, 2027)
})

test("a listed running is taken only within the distance given", () => {
  const onlyIn2026 = yearly((year) => (year === 2026 ? Date.UTC(2026, 3, 18) : undefined))
  // With no limit, the nearest listed running is taken however far it is.
  assert.equal(nearestRunning(Date.UTC(2027, 3, 18), onlyIn2026)?.year, 2026)
  // A running a year off is not the one a log or a setup two months ahead is for.
  assert.equal(nearestRunning(Date.UTC(2027, 3, 18), onlyIn2026, 60 * 24 * 60 * 60 * 1000), undefined)
  assert.equal(nearestRunning(Date.UTC(2026, 3, 20), onlyIn2026, 60 * 24 * 60 * 60 * 1000)?.year, 2026)
  // No year near it is listed at all.
  assert.equal(nearestRunning(Date.UTC(2030, 3, 18), onlyIn2026), undefined)
})

test("one edition's dates stand for the same day in every year", () => {
  const startOf = sameDayEachYear(Date.UTC(2027, 3, 17, 12))
  assert.equal(startOf(2026), Date.UTC(2026, 3, 17, 12))
  // A party run in April 2026, its log opened after the dates moved to 2027.
  assert.equal(nearestRunning(Date.UTC(2026, 3, 18, 15), yearly(startOf))?.year, 2026)
})

test("an operation's log begins with what the host passes, else its first contact", async () => {
  const ctx = (qsos: Record<string, unknown>[] | null) => ({ getQsos: async () => qsos as never })

  assert.equal(await operationStartMillis({ uuid: 'op', startAtMillisMin: 5000 }, ctx([{ startAtMillis: 1000 }])), 5000)
  assert.equal(
    await operationStartMillis({ uuid: 'op' }, ctx([
      { band: 'event', startAtMillis: 1000 },
      { startAtMillis: 3000, deleted: true },
      { startAtMillis: 4000 },
      { startAtMillis: 2000 },
    ])),
    2000,
  )
  assert.equal(await operationStartMillis({ uuid: 'op' }, ctx([])), undefined)
  assert.equal(await operationStartMillis({ uuid: 'op' }, ctx(null)), undefined)
  assert.equal(await operationStartMillis({ uuid: 'op' }, {}), undefined)
  // A log that cannot be read, or reads as something else, counts as empty.
  assert.equal(await operationStartMillis({ uuid: 'op' }, { getQsos: async () => { throw new Error('no log') } }), undefined)
  assert.equal(await operationStartMillis({ uuid: 'op' }, { getQsos: async () => ({}) as never }), undefined)
  assert.equal(await operationStartMillis({ uuid: 'op' }, ctx([null as never, { startAtMillis: 1000 }])), 1000)
  assert.equal(await operationStartMillis(undefined, ctx([{ startAtMillis: 1000 }])), undefined)
})

test("an operation is for the running its log begins nearest, else the one nearest now", async () => {
  const logged = { uuid: 'op', startAtMillisMin: Date.UTC(2025, 11, 6, 1) }
  assert.equal((await runningForOperation(logged, {}, arrl160, Date.UTC(2026, 11, 7)))?.year, 2025)
  assert.equal((await runningForOperation({ uuid: 'op' }, {}, arrl160, Date.UTC(2026, 11, 10)))?.year, 2026)
})

test("the Year field offers the years around today and the ref's and log's own", () => {
  const now = Date.UTC(2026, 11, 7)
  const field = yearField({ locale: 'en' }, 2026, 2003, now)
  assert.equal(field.key, 'year')
  assert.equal(field.fieldType, 'select')
  assert.equal(field.label, 'Year')
  assert.equal(field.value, 2026)
  const years = (field.options as { value: number }[]).map((option) => option.value)
  assert.equal(years[0], 2027)
  assert.ok(years.includes(2016))
  assert.ok(years.includes(2003))
  assert.equal(new Set(years).size, years.length)

  assert.equal(yearField({ locale: 'es' }, undefined, undefined, now).label, 'Año')
  assert.equal(yearField({ locale: 'en' }, undefined, undefined, now).value, 2026)
})

test("the year stored on an operation's ref of a type", () => {
  const operation: Record<string, JSONValue> = { refs: [{ type: 'pota', ref: 'US-1234' }, { type: 'qp', year: 2024 }, { type: 'nyqp', year: 2025 }] }
  assert.equal(storedYearIn(operation, ['nyqp', 'qp']), 2025)
  assert.equal(storedYearIn(operation, ['qp']), 2024)
  assert.equal(storedYearIn(operation, ['wfd']), undefined)
  assert.equal(storedYearIn(undefined, ['wfd']), undefined)
})

test("the Month field names each month the event runs in, and what runs then", () => {
  const field = monthField({ locale: 'es' }, 2, [{ month: 1, note: 'CW, SSB' }, { month: 2, note: 'RTTY' }])
  assert.equal(field.key, 'month')
  assert.equal(field.label, 'Mes')
  assert.equal(field.value, 2)
  assert.deepEqual(field.options, [{ label: 'Enero (CW, SSB)', value: 1 }, { label: 'Febrero (RTTY)', value: 2 }])
})
