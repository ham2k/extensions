// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The Cabrillo log the contest's robot reads, and the contest's half of the
// ADIF export. The ADIF file is written by the core `adif` exporter, which
// this hook only DELEGATES to; the kernel's local-invoke seam stands in for
// it.

import { beforeEach, test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"
import manifest from "../manifest.json" with { type: "json" }

const contest = await loadExtension(() => import("./index.ts"), {
  hostCalls: { getSettings: () => ({ operatorName: 'Sam Doe', operatorEmail: 'sam@example.com' }) },
})

let delegated: { args: Record<string, unknown>; key: string | null | undefined }[] = []
const polo = (globalThis as unknown as { __polo: Record<string, unknown> }).__polo
polo.invokeLocal = async (_category: string, _method: string, args: Record<string, unknown>, _online: unknown, key?: string | null) => {
  delegated.push({ args, key })
  return [{ ok: true, value: { content: '<CALL:4>W1AW <EOR>' } }]
}

beforeEach(() => {
  delegated = []
})

const CROATIAN = { uuid: 'op-1', stationCall: '9A1AA', grid: 'JN75', refs: [{ type: '9a-dx', stationType: '9a', county: 'ZG', entry: 'SOAB-MIXED-LOW' }] }
const DX = { uuid: 'op-2', stationCall: 'K1ABC', refs: [{ type: '9a-dx', stationType: 'dx', zone: '8', entry: 'SO2B', band: '80m', band2: '20m' }] }

const at = (minute: number) => Date.UTC(2026, 11, 19, 14, minute)
const QSOS = [
  { uuid: 'q1', their: { call: '9A2BB' }, band: '20m', mode: 'CW', freq: 14025, startAtMillis: at(0), refs: [{ type: '9a-dx', theirCounty: 'ST' }] },
  { uuid: 'q2', their: { call: 'DL1ABC', sent: '57' }, our: { sent: '55' }, band: '20m', mode: 'SSB', freq: 14250, startAtMillis: at(1), refs: [{ type: '9a-dx', theirZone: '28' }] },
  { uuid: 'q3', their: { call: 'JA1ABC' }, band: '40m', mode: 'CW', freq: 7012, startAtMillis: at(2), refs: [{ type: '9a-dx' }] },
  // A zone left over from before the call was corrected to a 9A one.
  { uuid: 'q4', their: { call: '9A3CC' }, band: '40m', mode: 'CW', freq: 7015, startAtMillis: at(3), refs: [{ type: '9a-dx', theirZone: '28' }] },
]

async function exportAs(operation: Record<string, unknown>, exportType: string) {
  return (await contest.runHook('export', 'generateExport', { operation, qsos: QSOS, exportType })) as { filename: string; content: string }
}

function qsoLines(content: string): string[][] {
  return content.split('\n').filter((line) => line.startsWith('QSO:')).map((line) => line.split(/\s+/).slice(1))
}

test("a 9A station's log: our county, and a county or zone from each station", async () => {
  const { content, filename } = await exportAs(CROATIAN, '9a-dx-cabrillo')
  const lines = content.split('\n')
  for (const header of [
    'CONTEST: 9A-DX',
    'CALLSIGN: 9A1AA',
    'CATEGORY-OPERATOR: SINGLE-OP',
    'CATEGORY-BAND: ALL',
    'CATEGORY-MODE: MIXED',
    'CATEGORY-POWER: LOW',
    'GRID-LOCATOR: JN75',
    'NAME: Sam Doe',
  ]) {
    assert.ok(lines.includes(header), `missing ${header}`)
  }
  assert.deepEqual(qsoLines(content), [
    ['14025', 'CW', '2026-12-19', '1400', '9A1AA', '599', 'ZG', '9A2BB', '599', 'ST'],
    ['14250', 'PH', '2026-12-19', '1401', '9A1AA', '55', 'ZG', 'DL1ABC', '57', '28'],
    // An exchange not copied is a dash, never a column dropped.
    ['7012', 'CW', '2026-12-19', '1402', '9A1AA', '599', 'ZG', 'JA1ABC', '599', '-'],
    ['7015', 'CW', '2026-12-19', '1403', '9A1AA', '599', 'ZG', '9A3CC', '599', '-'],
  ])
  assert.match(filename, /9A-DX/)
})

test("a DX station's log sends its zone, and a two-band entry names its bands", async () => {
  const { content } = await exportAs(DX, '9a-dx-cabrillo')
  const lines = content.split('\n')
  assert.ok(lines.includes('SOAPBOX: Single Op Two Bands: 80m and 20m'))
  assert.ok(!lines.some((line) => line.startsWith('CATEGORY-BAND:')))
  assert.deepEqual(qsoLines(content)[0], ['14025', 'CW', '2026-12-19', '1400', 'K1ABC', '599', '8', '9A2BB', '599', 'ST'])
})

test("the ADIF export delegates once, to the core exporter alone, as this contest's log", async () => {
  await exportAs(CROATIAN, '9a-dx-adif')
  assert.equal(delegated.length, 1)
  assert.equal(delegated[0].key, 'adif')
  assert.equal(delegated[0].args.mainHandler, manifest.key)
})

test("the ADIF fields carry the contest id and both exchanges", async () => {
  const fields = (await contest.runHook('adifFields', 'fieldsForOneQSO', { qso: QSOS[0], operation: DX })) as { name: string; value: string }[]
  assert.deepEqual(Object.fromEntries(fields.map((f) => [f.name, f.value])), { CONTEST_ID: '9A-DX', STX_STRING: '8', SRX_STRING: 'ST' })
})

test("only the two export types it offers are answered", async () => {
  assert.equal((await exportAs(CROATIAN, 'pota-adif')).content, '')
})
