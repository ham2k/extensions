// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The activity and ref hooks, the way the app calls them.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"))

type Suggestion = { year?: number; name: string; label: string; shortLabel: string; relevance: number; stationType?: string; zone?: string }
type Element = { type?: string; key?: string; value?: unknown; visibleWhen?: unknown }
type Control = { key: string; input: { kind: string; field?: string; suggestedValue?: string } }

test("the activity search offers the contest, dated and labelled as the operation will show it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 13) })
  for (const term of ['9a', '9a dx', 'croatia']) {
    const suggestions = (await contest.runHook("activity", "suggest", { searchTerm: term })) as Suggestion[]
    assert.equal(suggestions.length, 1, term)
  }
  const [suggestion] = (await contest.runHook("activity", "suggest", { searchTerm: "", operation: fixtureOperation({ stationCall: 'K1ABC' }) })) as Suggestion[]
  assert.equal(suggestion.name.split(" • ")[1], "2026-12-19")
  // Saved as offered: a contest added here and never set up still knows
  // which side we are on and what we send, for the keyer as for the scorer.
  assert.equal(suggestion.stationType, 'dx')
  assert.equal(suggestion.zone, '8')
  const decorated = (await contest.runHook("ref:9a-dx", "decorateRef", { ref: { type: "9a-dx", stationType: 'dx', zone: '8', year: suggestion.year } })) as Suggestion
  assert.equal(suggestion.label, decorated.label)
  assert.equal(suggestion.shortLabel, decorated.shortLabel)
  assert.equal(decorated.name, '8')

  const [croatian] = (await contest.runHook("activity", "suggest", { searchTerm: "", operation: fixtureOperation({ stationCall: '9A1AA' }) })) as Suggestion[]
  assert.equal(croatian.stationType, '9a')
  assert.equal(croatian.zone, undefined)
  // Before the operation has a call, the station default decides; with
  // neither, no side is saved, to be inferred from the call later.
  const [byDefault] = (await contest.runHook("activity", "suggest", { searchTerm: "", operation: { uuid: 'op' }, callsign: '9a1aa' })) as Suggestion[]
  assert.equal(byDefault.stationType, '9a')
  assert.equal(byDefault.zone, undefined)
  const [unknown] = (await contest.runHook("activity", "suggest", { searchTerm: "", operation: { uuid: 'op' } })) as Suggestion[]
  assert.equal(unknown.stationType, undefined)
  assert.equal(unknown.zone, undefined)

  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "sweepstakes" }), [])
  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "", operation: fixtureOperation({ refs: [{ type: '9a-dx' }] }) }), [])
})

test("setup asks which side we are on, seeded from our call, and our county or our zone to match", async () => {
  const form = async (stationCall: string) => {
    const [control] = (await contest.runHook("activity", "operationControls", { operation: fixtureOperation({ stationCall }) })) as { input: { form: { elements: Element[] } } }[]
    return control.input.form.elements
  }
  const croatian = await form('9A1AA')
  assert.equal(croatian.find((e) => e.key === 'stationType')?.value, '9a')
  // The hidden zone field is not seeded for a 9A call.
  assert.equal(croatian.find((e) => e.key === 'zone')?.value, '')
  assert.deepEqual(croatian.find((e) => e.key === 'county')?.visibleWhen, { field: 'stationType', equals: '9a' })
  const dx = await form('JA1ABC')
  assert.equal(dx.find((e) => e.key === 'stationType')?.value, 'dx')
  const zone = dx.find((e) => e.key === 'zone')!
  assert.equal(zone.value, '45')
  assert.deepEqual(zone.visibleWhen, { field: 'stationType', equals: 'dx' })
  assert.deepEqual(dx.find((e) => e.key === 'band2')?.visibleWhen, { field: 'entry', equals: 'SO2B' })
})

test("the field logged follows the call: a county from 9A, a zone from anyone else", async () => {
  const operation = fixtureOperation({ stationCall: 'K1ABC', refs: [{ type: '9a-dx' }] })
  const controls = async (call: string) => (await contest.runHook("activity", "loggingControls", { operation, qso: { their: { call } } })) as Control[]
  const [county] = await controls('9A1AA')
  assert.equal(county.input.field, 'theirCounty')
  assert.equal(county.input.kind, 'options')
  const [zone] = await controls('DL1ABC')
  assert.equal(zone.input.field, 'theirZone')
  assert.equal(zone.input.suggestedValue, '28')
  assert.deepEqual(await contest.runHook("activity", "loggingControls", { operation: fixtureOperation(), qso: { their: { call: 'DL1ABC' } } }), [])
})

test("what they sent is kept on the ref and projected into the exchange", async () => {
  const operation = fixtureOperation({ stationCall: 'K1ABC', refs: [{ type: '9a-dx' }] })
  const save = (qso: Record<string, unknown>) => contest.runHook("activity", "processQsoBeforeSave", { operation, qso })

  assert.deepEqual(await save({ their: { call: '9A1AA' }, refs: [{ type: '9a-dx', theirCounty: 'zg' }] }), { their: { exchange: 'ZG' } })
  // A zone not typed is guessed, and the guess is written down.
  assert.deepEqual(await save({ their: { call: 'DL1ABC' }, refs: [] }), { refs: [{ type: '9a-dx', theirZone: '28' }], their: { exchange: '28' } })
  assert.deepEqual(await save({ their: { call: 'DL1ABC' }, refs: [{ type: '9a-dx', theirZone: '028' }] }), { refs: [{ type: '9a-dx', theirZone: '28' }], their: { exchange: '28' } })
  // A zone left over from before the call was corrected to a 9A one is not
  // what that station sent.
  assert.deepEqual(await save({ their: { call: '9A1AA' }, refs: [{ type: '9a-dx', theirZone: '28' }] }), { their: { exchange: '' } })
  // A county is never guessed into the log.
  assert.equal(await save({ their: { call: '9A1AA' }, refs: [] }), null)
})

test("the operation's title carries what we send", async () => {
  const title = (ref: Record<string, unknown>, stationCall: string) =>
    contest.runHook("ref:9a-dx", "suggestOperationTitle", { ref: { type: '9a-dx', ...ref }, operation: fixtureOperation({ stationCall }) })
  assert.deepEqual(await title({ county: 'zg' }, '9A1AA'), { for: '9A DX', subtitle: 'ZG' })
  // A bare "8" under the title reads as anything; the county's letters need no label.
  assert.deepEqual(await title({ stationType: 'dx', zone: '08' }, 'K1ABC'), { for: '9A DX', subtitle: 'Zone 8' })
  // Nothing set up sends nothing, rather than a zone the keyer would not send.
  assert.deepEqual(await title({}, 'K1ABC'), { for: '9A DX', subtitle: undefined })
})

test("the operation row shows what the side set up sends, and only that", async () => {
  const name = async (ref: Record<string, unknown>) =>
    ((await contest.runHook("ref:9a-dx", "decorateRef", { ref: { type: "9a-dx", ...ref } })) as { name: string }).name
  assert.equal(await name({ stationType: '9a', county: 'zg', zone: '28' }), 'ZG')
  assert.equal(await name({ stationType: '9a', county: '', zone: '28' }), 'Not configured!')
  assert.equal(await name({ stationType: 'dx', county: 'ZG', zone: '' }), 'Not configured!')
  assert.equal(await name({ zone: '8' }), '8')
})

test("an operation keeps the year it was set up for", async () => {
  const decorated = (await contest.runHook("ref:9a-dx", "decorateRef", { ref: { type: "9a-dx", year: 2025 } })) as { label: string; year?: number; name: string }
  assert.equal(decorated.label, "9A DX 2025")
  assert.equal(decorated.year, 2025)
  assert.equal(decorated.name, "Not configured!")
})
