// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The activity and ref hooks, the way the app calls them.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

let section = 'NLI'
const contest = await loadExtension(() => import("./index.ts"), {
  hostCalls: { getSettings: () => ({ operatorSection: section }) },
})

type Suggestion = { year?: number; name: string; label: string; shortLabel: string; stationType?: string; location?: string }
type Element = { type?: string; key?: string; value?: unknown; visibleWhen?: { field: string; equals: unknown }; options?: { value: string }[] }
type Control = { key: string; skipFocus?: boolean; input: { kind: string; field?: string; suggestedValue?: string; options?: unknown[]; sequence?: unknown } }

const suggest = async (args: Record<string, unknown>) => (await contest.runHook("activity", "suggest", { searchTerm: "", ...args })) as Suggestion[]

test("the activity search offers the contest, dated and labelled as the operation will show it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 24) })
  for (const searchTerm of ['rac', 'rac winter', 'canada winter', 'winter contest']) assert.equal((await suggest({ searchTerm })).length, 1, searchTerm)
  assert.deepEqual(await suggest({ searchTerm: 'sweepstakes' }), [])
  assert.deepEqual(await suggest({ operation: fixtureOperation({ refs: [{ type: 'rac-winter' }] }) }), [])

  const [canadian] = await suggest({ operation: fixtureOperation({ stationCall: 'VE3ABC' }) })
  assert.equal(canadian.name.split(" • ")[1], "2026-12-27")
  // Saved as offered: a contest added here and never set up still knows which
  // side we are on and what we send, for the keyer as for the export.
  assert.equal(canadian.stationType, 'canada')
  assert.equal(canadian.location, 'ON')
  const decorated = (await contest.runHook("ref:rac-winter", "decorateRef", { ref: { type: "rac-winter", stationType: 'canada', location: 'on', year: canadian.year } })) as Suggestion
  assert.equal(canadian.label, "RAC Winter 2026")
  assert.equal(canadian.label, decorated.label)
  assert.equal(canadian.shortLabel, decorated.shortLabel)
  assert.equal(decorated.name, 'ON')

  for (const stationCall of ['K1ABC', 'VE0ABC']) {
    const [outside] = await suggest({ operation: fixtureOperation({ stationCall }) })
    assert.equal(outside.stationType, 'dx')
    assert.equal(outside.location, undefined)
  }
  // Before the operation has a call, the station default decides; with
  // neither, no side is saved, to be inferred from the call later.
  assert.equal((await suggest({ operation: { uuid: 'op' }, callsign: 've7abc' }))[0].location, 'BC')
  assert.equal((await suggest({ operation: { uuid: 'op' } }))[0].stationType, undefined)
  assert.equal((await suggest({ operation: fixtureOperation({ stationCall: 'K1ABC, K2DEF' }) }))[0].stationType, 'dx')
})

test("setup asks which side we are on, seeded from our call, and our province or location to match", async () => {
  const form = async (stationCall: string) => {
    const [control] = (await contest.runHook("activity", "operationControls", { operation: fixtureOperation({ stationCall }) })) as { input: { form: { elements: Element[] } } }[]
    const elements = control.input.form.elements
    return (key: string) => elements.find((element) => element.key === key)
  }
  section = 'ONE'
  const canadian = await form('VE3ABC')
  assert.equal(canadian('stationType')?.value, 'canada')
  assert.equal(canadian('location')?.value, 'ON')
  assert.equal(canadian('location')?.options?.length, 14)
  assert.deepEqual(canadian('location')?.visibleWhen, { field: 'stationType', equals: 'canada' })
  assert.equal(canadian('qth')?.value, '')
  section = 'NLI'
  const american = await form('K2ABC')
  assert.equal(american('stationType')?.value, 'dx')
  // The hidden province is not seeded for a station that sends none.
  assert.equal(american('location')?.value, '')
  assert.equal(american('qth')?.value, 'NY')
  assert.deepEqual(american('qth')?.visibleWhen, { field: 'stationType', equals: 'dx' })
  // With no call yet, no side is answered for them.
  const unknown = await form('')
  assert.deepEqual(['stationType', 'location', 'qth'].map((key) => unknown(key)?.value), ['', '', ''])
  assert.equal((await form('K2ABC, K2DEF'))('stationType')?.value, 'dx')
  // The category, and what each asks for on top, are never answered for them.
  for (const key of ['entry', 'band', 'power', 'overlay']) assert.equal(american(key)?.value, '', key)
  assert.deepEqual(american('band')?.visibleWhen, { field: 'entry', equals: 'SOSB' })
  assert.deepEqual(american('power')?.visibleWhen, { field: 'entry', equals: ['SOAB-CW', 'SOAB-PH', 'SOSB', 'MOMT'] })
  assert.equal((american('overlay')?.visibleWhen?.equals as string[]).includes('MOMT'), false)
  assert.deepEqual(american('licensed')?.visibleWhen, { field: 'overlay', equals: 'ROOKIE' })
})

test("the field logged follows the call: a province from Canada, a serial from anyone else", async () => {
  const controls = async (stationCall: string, call: string) => {
    const operation = fixtureOperation({ stationCall, refs: [{ type: 'rac-winter' }] })
    return (await contest.runHook("activity", "loggingControls", { operation, qso: { their: { call } } })) as Control[]
  }
  const [province, ...rest] = await controls('VE7ABC', 'VE3XYZ')
  assert.equal(rest.length, 0)
  assert.equal(province.input.field, 'theirLocation')
  assert.equal(province.input.suggestedValue, 'ON')
  assert.equal(province.input.options?.length, 13)
  assert.deepEqual((await controls('VE7ABC', 'DL1ABC')).map((c) => c.input.field), ['theirSerial'])
  assert.deepEqual((await controls('VE7ABC', 'VE0ABC')).map((c) => c.input.field), ['theirSerial'])
  // Our number comes first from outside Canada, and the cursor skips it.
  const outside = await controls('K1ABC', 'VE3XYZ')
  assert.deepEqual(outside.map((c) => c.input.field), ['ourSerial', 'theirLocation'])
  assert.equal(outside[0].input.kind, 'serial')
  assert.equal(outside[0].skipFocus, true)
  assert.deepEqual((await controls('VE0ABC', '')).map((c) => c.input.field), ['ourSerial', 'theirLocation'])

  assert.deepEqual(await contest.runHook("activity", "loggingControls", { operation: fixtureOperation(), qso: { their: { call: 'DL1ABC' } } }), [])
})

test("what they sent is kept on the ref and projected into the exchange", async () => {
  const save = (stationCall: string, qso: Record<string, unknown>) =>
    contest.runHook("activity", "processQsoBeforeSave", { operation: fixtureOperation({ stationCall, refs: [{ type: 'rac-winter' }] }), qso }) as Promise<Record<string, unknown> | null>
  const saved = async (stationCall: string, qso: Record<string, unknown>) => {
    const patch = await save(stationCall, qso)
    const ref = (patch?.refs as Record<string, unknown>[] | undefined)?.find((r) => r.type === 'rac-winter')
    return { theirs: (patch?.their as Record<string, unknown> | undefined)?.exchange, ours: (patch?.our as Record<string, unknown> | undefined)?.exchange, ref }
  }

  assert.equal((await saved('VE7ABC', { their: { call: 'VE3XYZ' }, refs: [{ type: 'rac-winter', theirLocation: 'on' }] })).theirs, 'ON')
  // A province not typed is guessed, and the guess is written down.
  const guessed = await saved('VE7ABC', { their: { call: 'VE3XYZ' }, refs: [] })
  assert.equal(guessed.theirs, 'ON')
  assert.equal(guessed.ref?.theirLocation, 'ON')
  // One the operator emptied is not.
  assert.equal((await saved('VE7ABC', { their: { call: 'VE3XYZ' }, refs: [{ type: 'rac-winter', theirLocation: '' }] })).ref?.theirLocation || '', '')
  // A serial is not guessed, and a province left from before the call was
  // corrected is not what that station sent.
  assert.equal(await save('VE7ABC', { their: { call: 'DL1ABC' }, refs: [] }), null)
  assert.equal((await saved('VE7ABC', { their: { call: 'DL1ABC' }, refs: [{ type: 'rac-winter', theirLocation: 'ON' }] })).theirs, '')
  assert.equal((await saved('VE7ABC', { their: { call: 'DL1ABC' }, refs: [{ type: 'rac-winter', theirSerial: '007' }] })).theirs, '7')
  // From outside Canada, our number goes along, even with nothing of theirs.
  const outside = await saved('K1ABC', { their: { call: 'VE3XYZ' }, refs: [{ type: 'rac-winter', ourSerial: '12', theirLocation: 'ON' }] })
  assert.deepEqual([outside.ours, outside.theirs], ['12', 'ON'])
  assert.equal((await saved('K1ABC', { their: { call: 'DL1ABC' }, refs: [{ type: 'rac-winter', ourSerial: '13' }] })).ours, '13')
})

test("a Canadian station's province is saved as its state, and withdrawn once the call is corrected", async () => {
  const their = async (theirs: Record<string, unknown>, ref: Record<string, unknown>) => ((await contest.runHook("activity", "processQsoBeforeSave", {
    operation: fixtureOperation({ stationCall: 'VE7ABC', refs: [{ type: 'rac-winter' }] }),
    qso: { their: theirs, refs: [{ type: 'rac-winter', ...ref }] },
  })) as { their: Record<string, unknown> }).their
  assert.equal((await their({ call: 'VE3XYZ' }, { theirLocation: 'QC' })).state, 'QC')
  assert.deepEqual(await their({ call: 'K1ABC', state: 'ON' }, { theirLocation: 'ON', theirSerial: '5' }), { exchange: '5', state: '' })
  // A state this contest did not write is left alone.
  assert.equal('state' in await their({ call: 'K1ABC', state: 'CT' }, { theirLocation: 'ON', theirSerial: '5' }), false)
  // A State the operator typed is the province, where none was entered.
  assert.equal((await their({ call: 'VE3XYZ', state: 'QC' }, {})).exchange, 'QC')
})

test("the operation's title and row carry what we send", async () => {
  const title = (ref: Record<string, unknown>, stationCall: string) =>
    contest.runHook("ref:rac-winter", "suggestOperationTitle", { ref: { type: 'rac-winter', ...ref }, operation: fixtureOperation({ stationCall }) })
  assert.deepEqual(await title({ location: 'on' }, 'VE3ABC'), { for: 'RAC Winter', subtitle: 'ON' })
  assert.deepEqual(await title({ stationType: 'dx' }, 'K1ABC'), { for: 'RAC Winter', subtitle: undefined })
  const name = async (ref: Record<string, unknown>) => ((await contest.runHook("ref:rac-winter", "decorateRef", { ref: { type: "rac-winter", ...ref } })) as { name: string }).name
  assert.equal(await name({ stationType: 'canada', location: 'on' }), 'ON')
  assert.equal(await name({ stationType: 'canada', location: '' }), 'Not configured!')
  assert.equal(await name({ stationType: 'dx', location: 'ON' }), 'Serial #')
})

test("an operation keeps the year it was set up for", async () => {
  const decorated = (await contest.runHook("ref:rac-winter", "decorateRef", { ref: { type: "rac-winter", year: 2025 } })) as { label: string; year?: number }
  assert.equal(decorated.label, "RAC Winter 2025")
  assert.equal(decorated.year, 2025)
})
