// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The Cabrillo log RAC's checker reads, the check log that goes beside it, and
// the contest's half of the ADIF export. The ADIF file is written by the core
// `adif` exporter, which this hook only DELEGATES to; the kernel's
// local-invoke seam stands in for it.

import { beforeEach, test } from "node:test"
import assert from "node:assert/strict"

import { prepareExportOption, resolveExportSettings } from "@ham2k/extension-sdk"
import type { ExportOption, ExportTypeDefinition, JSONValue } from "@ham2k/extension-sdk"

import { loadExtension } from "./sdkGapTesting.ts"
import manifest from "../manifest.json" with { type: "json" }

const contest = await loadExtension(() => import("./index.ts"), {
  hostCalls: { getSettings: () => ({ operatorName: 'Sam Doe', operatorEmail: 'sam@example.com', operatorSection: section }) },
})

let section = ''
let delegated: { args: Record<string, unknown>; key: string | null | undefined }[] = []
const polo = (globalThis as unknown as { __polo: Record<string, unknown> }).__polo
polo.invokeLocal = async (_category: string, _method: string, args: Record<string, unknown>, _online: unknown, key?: string | null) => {
  delegated.push({ args, key })
  return [{ ok: true, value: { content: '<CALL:4>W1AW <EOR>' } }]
}

beforeEach(() => {
  delegated = []
  section = ''
})

type Data = Record<string, JSONValue>

const canada = (ref: Data = {}): Data => ({ uuid: 'op-1', stationCall: 'VE3ABC', grid: 'FN03', refs: [{ type: 'rac-winter', stationType: 'canada', location: 'ON', entry: 'SOAB-LOW', ...ref }] })
const outside = (ref: Data = {}): Data => ({ uuid: 'op-2', stationCall: 'K1ABC/7', refs: [{ type: 'rac-winter', stationType: 'dx', qth: 'AZ', ...ref }] })

const at = (minute: number) => Date.UTC(2026, 11, 27, 14, minute)
const QSOS: Data[] = [
  { uuid: 'q1', their: { call: 'VA7XYZ' }, band: '20m', mode: 'CW', freq: 14025, startAtMillis: at(0), refs: [{ type: 'rac-winter', theirLocation: 'BC', ourSerial: '1' }] },
  { uuid: 'q2', their: { call: 'DL1ABC', sent: '57' }, our: { sent: '55' }, band: '40m', mode: 'SSB', freq: 7150, startAtMillis: at(1), refs: [{ type: 'rac-winter', theirSerial: '012', ourSerial: '2' }] },
  // A province left over from before the call was corrected.
  { uuid: 'q3', their: { call: 'JA1ABC' }, band: '20m', mode: 'CW', freq: 14030, startAtMillis: at(2), refs: [{ type: 'rac-winter', theirLocation: 'ON', ourSerial: '3' }] },
  { uuid: 'q4', their: { call: 'VE3XYZ' }, band: '6m', mode: 'SSB', freq: 50125, startAtMillis: at(3), refs: [{ type: 'rac-winter', theirLocation: 'ON', ourSerial: '4' }] },
  { uuid: 'q5', their: { call: 'VE3XYZ' }, band: '2m', mode: 'FM', freq: 146520, startAtMillis: at(4), refs: [{ type: 'rac-winter', theirLocation: 'ON', ourSerial: '5' }] },
  { uuid: 'q6', their: { call: 'VE3XYZ' }, band: '2m', mode: 'CW', startAtMillis: at(5), refs: [{ type: 'rac-winter', theirLocation: 'ON', ourSerial: '6' }] },
  // No contest contacts.
  { uuid: 'q7', their: { call: 'VE3XYZ' }, band: '20m', mode: 'FT8', freq: 14074, startAtMillis: at(6), refs: [] },
  { uuid: 'q8', their: { call: 'VE3XYZ' }, band: '30m', mode: 'CW', freq: 10110, startAtMillis: at(7), refs: [] },
]

async function exportAs(operation: Data, exportType: string, qsos = QSOS) {
  return (await contest.runHook('export', 'generateExport', { operation, qsos, exportType })) as { filename: string; content: string }
}

const rawQsoLines = (content: string) => content.split('\n').filter((line) => line.startsWith('QSO:'))
const qsoLines = (content: string) => rawQsoLines(content).map((line) => line.trimEnd().split(/\s+/).slice(1))
const calls = (content: string) => qsoLines(content).map((parts) => `${parts[7]} ${parts[0]}`)

test("a log from Canada: our province, and a province or serial from each station", async () => {
  const { content } = await exportAs(canada(), 'rac-winter-cabrillo')
  const lines = content.split('\n').map((line) => line.trimEnd())
  for (const header of [
    'START-OF-LOG: 3.0',
    'CONTEST: CANADA-WINTER',
    'CALLSIGN: VE3ABC',
    'LOCATION: ON',
    'CATEGORY-OPERATOR: SINGLE-OP',
    'CATEGORY-ASSISTED: NON-ASSISTED',
    'CATEGORY-BAND: ALL',
    'CATEGORY-MODE: MIXED',
    'CATEGORY-POWER: LOW',
    'GRID-LOCATOR: FN03',
    'NAME: Sam Doe',
    'EMAIL: sam@example.com',
    'END-OF-LOG:',
  ]) {
    assert.ok(lines.includes(header), `missing ${header}`)
  }
  assert.deepEqual(qsoLines(content), [
    ['14025', 'CW', '2026-12-27', '1400', 'VE3ABC', '599', 'ON', 'VA7XYZ', '599', 'BC'],
    ['7150', 'PH', '2026-12-27', '1401', 'VE3ABC', '55', 'ON', 'DL1ABC', '57', '12'],
    // An exchange not copied is a dash, never a column dropped.
    ['14030', 'CW', '2026-12-27', '1402', 'VE3ABC', '599', 'ON', 'JA1ABC', '599', '-'],
    // 6 and 2m in kilohertz, 2m without the digit the column has no room for.
    ['50125', 'PH', '2026-12-27', '1403', 'VE3ABC', '59', 'ON', 'VE3XYZ', '59', 'ON'],
    ['46520', 'PH', '2026-12-27', '1404', 'VE3ABC', '59', 'ON', 'VE3XYZ', '59', 'ON'],
    ['44000', 'CW', '2026-12-27', '1405', 'VE3ABC', '599', 'ON', 'VE3XYZ', '599', 'ON'],
  ])
})

test("every part sits on the column RAC's specification gives it", async () => {
  const { content } = await exportAs(outside({ entry: 'MOST-LOW' }), 'rac-winter-cabrillo')
  // 1-based, inclusive, from the specification's QSO template.
  const column = (line: string, from: number, to: number) => line.slice(from - 1, to).trim()
  for (const line of rawQsoLines(content)) {
    assert.equal(column(line, 31, 43), 'K1ABC/7')
    assert.match(column(line, 6, 10), /^\d{4,5}$/)
    assert.match(column(line, 12, 13), /^(CW|PH)$/)
    assert.equal(column(line, 15, 24), '2026-12-27')
    assert.match(column(line, 26, 29), /^14\d\d$/)
    assert.match(column(line, 45, 47), /^\d+$/)
    assert.match(column(line, 49, 54), /^\d+$/)
    assert.match(column(line, 56, 68), /^[A-Z0-9]+$/)
    assert.match(column(line, 70, 72), /^\d+$/)
    assert.match(column(line, 74, 79), /^([A-Z]{2}|\d+|-)$/)
    assert.equal(column(line, 81, 81), '0')
  }
})

test("a log from outside Canada sends each contact's serial, and our state", async () => {
  const { content } = await exportAs(outside(), 'rac-winter-cabrillo')
  assert.ok(content.split('\n').includes('LOCATION: AZ'))
  assert.deepEqual(qsoLines(content).map((parts) => parts[6]), ['1', '2', '3', '4', '5', '6'])
  // No category was declared, so none is claimed.
  assert.doesNotMatch(content, /^CATEGORY-/m)
})

test("a contest added before the call was known, or never set up, still says what we send and where we are", async () => {
  const log = async (stationCall: string, ref: Data) => (await exportAs({ uuid: 'op-4', stationCall, refs: [{ type: 'rac-winter', ...ref }] }, 'rac-winter-cabrillo')).content
  const canadian = await log('VE3ABC', {})
  assert.match(canadian, /^LOCATION: ON$/m)
  assert.deepEqual(qsoLines(canadian).map((parts) => parts[6]), Array(6).fill('ON'))
  section = 'NLI'
  const american = await log('K2ABC, K2DEF', { stationType: 'dx' })
  assert.match(american, /^LOCATION: NY$/m)
  assert.match(american, /^CALLSIGN: K2ABC$/m)
  assert.deepEqual(qsoLines(american)[0].slice(4, 7), ['K2ABC', '599', '1'])
})

test("a contact logged before the contest was added exports the province it is scored for", async () => {
  const [bare, emptied] = [{ ...QSOS[0], refs: [] }, { ...QSOS[0], refs: [{ type: 'rac-winter', theirLocation: '' }] }]
  const { content } = await exportAs(canada(), 'rac-winter-cabrillo', [bare, emptied])
  assert.deepEqual(qsoLines(content).map((parts) => parts[9]), ['BC', '-'])
})

test("a frequency outside the band is written as the band's edge, and digital voice as phone", async () => {
  const qsos = [{ ...QSOS[4], freq: 28200, mode: 'C4FM' }, { ...QSOS[3], freq: 28125 }]
  const { content } = await exportAs(canada(), 'rac-winter-cabrillo', qsos)
  assert.deepEqual(qsoLines(content).map((parts) => parts.slice(0, 2)), [['44000', 'PH'], ['50000', 'PH']])
})

test("a rookie's log carries the overlay and when they were first licensed", async () => {
  const { content } = await exportAs(canada({ overlay: 'ROOKIE', licensed: 'January 2025' }), 'rac-winter-cabrillo')
  assert.match(content, /^CATEGORY-OVERLAY: ROOKIE$/m)
  assert.match(content, /^SOAPBOX: First licensed in January 2025$/m)
})

test("contacts outside the category go to a check log of their own", async () => {
  const operation = canada({ entry: 'SOSB', band: '20m', power: 'LOW' })
  const log = await exportAs(operation, 'rac-winter-cabrillo')
  assert.deepEqual(calls(log.content), ['VA7XYZ 14025', 'JA1ABC 14030'])
  const check = await exportAs(operation, 'rac-winter-checklog')
  assert.deepEqual(calls(check.content), ['DL1ABC 7150', 'VE3XYZ 50125', 'VE3XYZ 46520', 'VE3XYZ 44000'])
  assert.deepEqual(check.content.split('\n').filter((line) => line.startsWith('CATEGORY-')), ['CATEGORY-OPERATOR: CHECKLOG'])

  const offered = async (op: Data) => ((await contest.runHook('export', 'suggestExportOptions', { operation: op, qsos: QSOS })) as ExportOption[])
  assert.deepEqual((await offered(operation)).map((option) => option.exportType), ['rac-winter-adif', 'rac-winter-cabrillo', 'rac-winter-checklog'])
  assert.equal((await offered(operation))[2].qsoCount, 4)
  // FT8 and 30m are no contest contacts, and make no check log.
  assert.deepEqual((await offered(canada())).map((option) => option.exportType), ['rac-winter-adif', 'rac-winter-cabrillo'])
})

test("the log is named for our call alone, and the check log apart from it", async () => {
  const operation = { ...canada({ entry: 'SOSB', band: '20m' }), stationCall: 'VE3ABC/P' }
  const types = (await contest.runHook('export', 'getExportTypes')) as ExportTypeDefinition[]
  const options = (await contest.runHook('export', 'suggestExportOptions', { operation, qsos: QSOS })) as ExportOption[]
  for (const compact of [false, true]) {
    const names = options.slice(1).map((option) => {
      const definition = types.find((type) => type.exportType === option.exportType)!
      return prepareExportOption({ ...option, exportSettings: resolveExportSettings(definition) }, operation, QSOS, compact).filename
    })
    assert.deepEqual(names, ['VE3ABC-P.log', 'VE3ABC-P-checklog.log'])
  }
})

test("the ADIF export delegates once, to the core exporter alone, as this contest's log", async () => {
  await exportAs(canada(), 'rac-winter-adif')
  assert.equal(delegated.length, 1)
  assert.equal(delegated[0].key, 'adif')
  assert.equal(delegated[0].args.mainHandler, manifest.key)
})

test("the ADIF fields carry the contest id and both exchanges, as numbers only where a serial was sent", async () => {
  const fields = async (qso: Data, operation: Data) =>
    Object.fromEntries(((await contest.runHook('adifFields', 'fieldsForOneQSO', { qso, operation })) as { name: string; value: string }[]).map((f) => [f.name, f.value]))
  assert.deepEqual(await fields(QSOS[0], outside()), { CONTEST_ID: 'RAC-CANADA-WINTER', STX: '1', STX_STRING: '1', SRX_STRING: 'BC' })
  assert.deepEqual(await fields(QSOS[1], canada()), { CONTEST_ID: 'RAC-CANADA-WINTER', SRX: '12', STX_STRING: 'ON', SRX_STRING: '12' })
  assert.deepEqual(await fields(QSOS[2], canada()), { CONTEST_ID: 'RAC-CANADA-WINTER', STX_STRING: 'ON' })
  assert.deepEqual(await fields(QSOS[0], { uuid: 'op-3', stationCall: 'K1ABC', refs: [] }), {})
})

test("only the export types it offers are answered", async () => {
  assert.equal((await exportAs(canada(), 'pota-adif')).content, '')
})
