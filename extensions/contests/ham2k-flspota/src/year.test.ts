// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// An operation's label names its own year: the running its log begins
// nearest, stored on its ref when the activity is added. Not the year the
// event's dates name, which moves on each season while the operation stays
// in the year it was logged.

import { test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"

const ext = await loadExtension(() => import("./index.ts"))

const TYPE = 'flspota'
const NAME = 'Florida State Parks on the Air'
const EDITION = 2026
const START = Date.parse('2026-04-17T12:00:00Z')
const YEAR = 365 * 24 * 60 * 60 * 1000

const decorate = async (ref: Record<string, unknown>) =>
  (await ext.runHook(`ref:${TYPE}`, 'decorateRef', { ref })) as Record<string, unknown>

const suggest = async (operation: Record<string, unknown>) =>
  ((await ext.runHook('activity', 'suggest', { searchTerm: '', operation })) as Record<string, unknown>[])[0]

test("an activity added to an operation logged on the event's dates carries their year", async () => {
  const suggestion = await suggest({ uuid: 'op', startAtMillisMin: START })
  assert.equal(suggestion.year, EDITION)
  assert.equal(suggestion.label, `${NAME} ${EDITION}`)
  assert.equal(suggestion.name, `${NAME} • 2026-04-17`)

  const decorated = await decorate({ type: TYPE, year: suggestion.year })
  assert.equal(decorated.year, EDITION)
  assert.equal(decorated.label, suggestion.label)
  assert.equal(decorated.name, suggestion.name)
})

test("an activity added to last year's log is last year's, whatever the dates say", async () => {
  const suggestion = await suggest({ uuid: 'op', startAtMillisMin: START - YEAR })
  assert.equal(suggestion.year, EDITION - 1)
  assert.equal(suggestion.label, `${NAME} ${EDITION - 1}`)
  // That year's day is not known here, so the subtitle names the year.
  assert.equal(suggestion.name, `${NAME} • ${EDITION - 1}`)
})

test("an operation from an earlier year keeps its year when its setup is saved again", async () => {
  const past = await decorate({ type: TYPE, year: EDITION - 1 })
  assert.equal(past.label, `${NAME} ${EDITION - 1}`)
  assert.equal(past.name, `${NAME} • ${EDITION - 1}`)

  // Saved before years were stored, it has its year in the label it saved.
  const legacy = await decorate({ type: TYPE, label: `${NAME} ${EDITION - 1}` })
  assert.equal(legacy.year, EDITION - 1)
  assert.equal(legacy.label, `${NAME} ${EDITION - 1}`)

  // One that names no year is not given a guess.
  const unknown = await decorate({ type: TYPE })
  assert.equal(unknown.year, undefined)
  assert.equal(unknown.label, NAME)
})

test("the setup form's Year comes from the operation's log", async () => {
  const operation = { uuid: 'op', startAtMillisMin: START - YEAR, refs: [{ type: TYPE }] }
  const controls = (await ext.runHook('activity', 'operationControls', { operation })) as {
    input: { form: { elements: { type: string; key?: string; value?: unknown }[] } }
  }[]
  const year = controls[0].input.form.elements.find((element) => element.key === 'year')
  assert.equal(year?.value, EDITION - 1)
})
