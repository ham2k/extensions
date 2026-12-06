// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { JSONValue } from '@ham2k/extension-sdk'
import { renderTemplate, templateContext } from '@ham2k/extension-sdk'

import set from '../assets/CWT.h2kset.json' with { type: 'json' }
import { fixtureOperation, loadExtension } from './sdkGapTesting.ts'

function renderSet(
  opStyle: 'run' | 'normal' | undefined,
  ref = { type: 'cwt', ourName: ' Rob Jackson ', ourNumber: ' cwa ' },
  qso: Record<string, JSONValue> = { their: { call: 'W1AW' } },
) {
  const operation = fixtureOperation({ stationCall: 'n1rwj, N0DEV', refs: [ref] })
  const args = { operation, qso }
  return {
    messages: set.messages.map((template, index) =>
      renderTemplate(template, templateContext({ ...args, keyer: { messages: set.messages, opStyle, current: index + 1 } })),
    ),
    labels: set.labels.map((template) =>
      renderTemplate(template, templateContext({ ...args, keyer: { messages: set.messages, opStyle } })),
    ),
  }
}

test('the extension offers the same CWT preset that operators can import', async () => {
  const cwt = await loadExtension(() => import('./index.ts'))
  const { name, messages, labels } = set
  assert.deepEqual(await cwt.runHook('keyerSets', 'getSets'), [
    { kind: 'cw', id: 'cwt-cw', name, messages, labels },
  ])
})

test('the standalone CWT preset uses the same ESM slots in Run and S&P', () => {
  assert.equal(set['ham2k-set'], 1)
  assert.equal(set.kind, 'cw-messages')
  assert.equal(set.name, 'CWT CW')
  const run = renderSet('run')
  const sp = renderSet('normal')
  assert.deepEqual(run.messages, ['CQ CWT N1RWJ', 'ROB CWA', 'TU N1RWJ CWT', 'N1RWJ', 'W1AW', 'W1AW ROB CWA', 'QRS PSE', 'AGN?'])
  assert.deepEqual(sp.messages, ['CQ CWT N1RWJ', 'ROB CWA', 'TU', 'N1RWJ', 'W1AW', 'ROB CWA', 'QRS PSE', 'AGN?'])
  assert.deepEqual(run.labels, ['CQ CWT', 'ROB CWA', 'TU', 'My call', 'Their call', 'Answer', 'Slow down', 'Again?'])
  assert.deepEqual(sp.labels, ['CQ CWT', 'ROB CWA', 'TU', 'My call', 'Their call', 'Repeat exchange', 'Slow down', 'Again?'])
  assert.deepEqual(renderSet(undefined), sp)
})

test('the exchange sends the configured first name and member number, QTH, or CWA unchanged', () => {
  for (const ourNumber of ['109', 'RI', 'EA8', 'CWA']) {
    const rendered = renderSet('normal', { type: 'cwt', ourName: ' ROB JACKSON ', ourNumber })
    assert.equal(rendered.messages[1], `ROB ${ourNumber}`)
    assert.equal(rendered.labels[1], `ROB ${ourNumber}`)
  }
  for (const ref of [
    { type: 'other', ourName: 'ROB', ourNumber: 'RI' },
    { type: 'cwt', ourName: '', ourNumber: 'RI' },
    { type: 'cwt', ourName: 'ROB', ourNumber: '' },
  ]) {
    for (const style of ['run', 'normal'] as const) {
      const rendered = renderSet(style, ref)
      assert.equal(rendered.messages[1], '')
      assert.equal(rendered.messages[5], '')
      assert.equal(rendered.labels[1], 'Set CWT exchange')
    }
  }
})

test('the Run answer asks back a partial and the CQ and thanks use the active station', () => {
  const ref = { type: 'cwt', ourName: 'ROB', ourNumber: 'CWA' }
  for (const call of ['W1A', 'W1A?']) {
    const run = renderSet('run', ref, {
      our: { call: 'n1rwj/p' },
      callField: { call, fullCall: '', partial: call },
    })
    assert.equal(run.messages[0], 'CQ CWT N1RWJ/P')
    assert.equal(run.messages[2], 'TU N1RWJ/P CWT')
    assert.equal(run.messages[3], 'N1RWJ/P')
    assert.equal(run.messages[4], 'W1A?')
    assert.equal(run.messages[5], 'W1A?')
  }
  assert.equal(renderSet('run', ref, {}).messages[5], '')
})
