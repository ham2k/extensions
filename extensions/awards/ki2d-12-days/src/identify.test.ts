// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The reminder to identify: every ten minutes on the air as an event
// station, never off the air, and never for another call.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { FyiMessageParams, HookContext, JSONValue } from "@ham2k/extension-sdk"

import { eventStationAssistant } from "./assistant.ts"
import { identifyDue, identifyMessage } from "./identify.ts"

const MIN = 60_000
const START = Date.UTC(2026, 11, 16, 14, 0)

test("a reminder comes ten minutes into a stretch on the air, and every ten after", () => {
  let since: number | undefined
  const step = (minute: number, lastContactMinute: number | undefined) => {
    const next = identifyDue(since, lastContactMinute == null ? undefined : START + lastContactMinute * MIN, START + minute * MIN)
    since = next.since
    return next.due
  }
  assert.equal(step(0, 0), false, "the stretch starts")
  assert.equal(step(9, 8), false)
  assert.equal(step(10, 9), true)
  assert.equal(step(15, 14), false)
  assert.equal(step(20, 19), true)
  // Off the air: no contact for ten minutes, and the count starts over.
  assert.equal(step(30, 19), false)
  assert.equal(since, undefined)
  assert.equal(step(41, 40), false)
  assert.equal(step(50, 49), false)
  assert.equal(step(51, 50), true)
  assert.equal(step(60, undefined), false, "no contacts at all")
})

test("the reminder names the operator's own call", () => {
  const ctx = { locale: "en" }
  assert.equal(identifyMessage({ operatorCall: "ki2d" }, ctx).text, "Identify as KI2D")
  assert.equal(identifyMessage({}, ctx).text, "Identify with your own call")
  assert.equal(identifyMessage({ operatorCall: "KI2D" }, { locale: "es" }).text, "Identifícate como KI2D")
})

test("the assistant reminds an event station's operator, and no one else", async () => {
  const fyi: FyiMessageParams[] = []
  const host = { fyi: { post: async (params: FyiMessageParams) => void fyi.push(params), clear: async () => {} } }
  const ctx = { locale: "en", online: true, getQsos: async () => [], getSpots: async () => [] } as unknown as HookContext
  const assistant = eventStationAssistant(host)
  const observe = (operation: Record<string, JSONValue>, minute: number) =>
    assistant.observe(
      { assistantKey: "eventStation", operation: { startAtMillisMax: START + minute * MIN, ...operation }, qsoCount: 1, config: {}, reasons: ["tick"], clock: { nowMillis: START + minute * MIN, realNowMillis: START + minute * MIN } },
      ctx,
    )
  for (const minute of [0, 5, 10]) {
    await observe({ uuid: "op", stationCall: "W2R", operatorCall: "KI2D" }, minute)
    await observe({ uuid: "mine", stationCall: "KI2D", operatorCall: "KI2D" }, minute)
  }
  assert.deepEqual(
    fyi.map((message) => [message.key, message.text]),
    [["identify", "Identify as KI2D"]],
  )
  assert.ok((fyi[0].expiresInSeconds ?? 0) > 0)
})

test("the assistant is off until the operator turns it on", async () => {
  const assistant = eventStationAssistant({ fyi: { post: async () => {}, clear: async () => {} } })
  const [descriptor] = await assistant.getAssistants({}, { locale: "en", online: true })
  assert.equal(descriptor.enabledByDefault, false)
  assert.equal(descriptor.title, "12 Days station helper")
})
