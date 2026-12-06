// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"
import { renderTemplate, templateContext } from "@ham2k/extension-sdk"
import type { JSONValue, KeyerSet } from "@ham2k/extension-sdk"

import type { EntryClass } from "./entry.ts"
import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"))
const sets = await contest.runHook("keyerSets", "getSets") as KeyerSet[]
const [set] = sets
assert.ok(set?.kind === 'cw')
const { messages, labels = [] } = set

const draft = {
  their: { call: 'W1AW' },
  refs: [{ type: 'arrl-ss', ourSerial: 9 }],
}

function renderSet(opStyle?: 'run' | 'normal', {
  setup = {},
  stationCall = ' n1rwj, N0DEV ',
  qso = draft,
}: {
  setup?: Record<string, JSONValue>
  stationCall?: string
  qso?: Record<string, JSONValue>
} = {}) {
  const operation = fixtureOperation({
    stationCall,
    refs: [
      { type: 'potaActivation', ref: 'US-0001' },
      { type: 'arrl-ss', mode: 'CW', entry: 'SO-LOW', check: '00', section: 'ENY', ...setup },
    ],
  })
  return {
    messages: messages.map((message, index) =>
      renderTemplate(message, templateContext({ operation, qso, keyer: { messages, opStyle, current: index + 1 } })),
    ),
    labels: labels.map((label) =>
      renderTemplate(label, templateContext({ operation, qso, keyer: { messages, opStyle } })),
    ),
  }
}

test("the selectable CW set uses the same key positions for manual use and ESM", () => {
  assert.equal(sets.length, 1)
  assert.equal(set.id, 'sweepstakes-cw')
  assert.equal(set.name, 'Sweepstakes CW')

  const run = renderSet('run')
  const sp = renderSet('normal')
  assert.deepEqual(run.messages, [
    'CQ SS N1RWJ', '9 A N1RWJ 00 ENY', 'TU N1RWJ SS', 'N1RWJ', 'W1AW', 'W1AW 9 A N1RWJ 00 ENY', 'NR?', 'AGN?',
  ])
  assert.deepEqual(sp.messages, [
    'CQ SS N1RWJ', '9 A N1RWJ 00 ENY', 'TU', 'N1RWJ', 'W1AW', '9 A N1RWJ 00 ENY', 'NR?', 'AGN?',
  ])
  assert.deepEqual(run.labels, ['CQ SS', 'Exchange', 'TU / next', 'My call', 'Their call', 'Answer', 'Serial?', 'Again?'])
  assert.deepEqual(sp.labels, ['CQ SS', 'Exchange', 'TU', 'My call', 'Their call', 'Repeat exch', 'Serial?', 'Again?'])
  assert.deepEqual(renderSet(), sp)
})

test("F2 sends the precedence for every entry category and preserves check 00", () => {
  const precedences = {
    'SO-QRP': 'Q', 'SO-LOW': 'A', 'SO-HIGH': 'B',
    'SOU-QRP': 'U', 'SOU-LOW': 'U', 'SOU-HIGH': 'U',
    'MULTI-LOW': 'M', 'MULTI-HIGH': 'M', SCHOOL: 'S',
  } satisfies Record<EntryClass, string>

  for (const [entry, precedence] of Object.entries(precedences)) {
    const { messages } = renderSet('normal', { setup: { entry: ` ${entry.toLowerCase()} `, check: ' 00 ', section: ' eny ' } })
    assert.equal(messages[1], `9 ${precedence} N1RWJ 00 ENY`, entry)
  }
})

test("F2 repeats the displayed serial and uses manual corrections and new draft serials", () => {
  const corrected = {
    ...draft,
    refs: [{ type: 'cqwpx', ourSerial: 99 }, { type: 'arrl-ss', ourSerial: '0042' }],
  }
  const before = structuredClone(corrected)
  assert.equal(renderSet('run', { qso: corrected }).messages[1], '0042 A N1RWJ 00 ENY')
  assert.equal(renderSet('run', { qso: corrected }).messages[1], '0042 A N1RWJ 00 ENY')
  assert.deepEqual(corrected, before)
  const next = { ...draft, refs: [{ type: 'arrl-ss', ourSerial: 43 }] }
  assert.equal(renderSet('run', { qso: next }).messages[1], '43 A N1RWJ 00 ENY')
})

test("F2 and the full-call F6 answer stay empty without a CW exchange", () => {
  const incompleteSetups: Record<string, JSONValue>[] = [
    { mode: 'SSB' }, { entry: 'UNKNOWN' }, { check: ' ' }, { section: '' },
  ]
  for (const setup of incompleteSetups) {
    const { messages } = renderSet('run', { setup })
    assert.equal(messages[1], '')
    assert.equal(messages[5], '')
  }
  const incompleteRefs: Record<string, JSONValue>[][] = [
    [],
    [{ type: 'cqwpx', ourSerial: 99 }],
    [{ type: 'arrl-ss', theirSerial: '123' }],
    [{ type: 'arrl-ss', ourSerial: '   ' }],
  ]
  for (const refs of incompleteRefs) {
    const { messages } = renderSet('normal', { qso: { ...draft, refs } })
    assert.equal(messages[1], '')
    assert.equal(messages[5], '')
  }
  assert.equal(renderSet('run', { stationCall: ' ' }).messages[1], '')
})

test("the exchange uses the draft's station callsign and F6 can ask back a partial", () => {
  const qso = {
    ...draft,
    our: { call: ' n0dev/p ' },
    callField: { call: 'W1A?', fullCall: '', partial: 'W1A?' },
  }
  const { messages } = renderSet('run', { qso })
  assert.equal(messages[0], 'CQ SS N0DEV/P')
  assert.equal(messages[1], '9 A N0DEV/P 00 ENY')
  assert.equal(messages[3], 'N0DEV/P')
  assert.equal(messages[4], 'W1A?')
  assert.equal(messages[5], 'W1A?')
})
