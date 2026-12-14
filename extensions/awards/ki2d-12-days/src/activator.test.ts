// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The file an event station sends the organizer: offered only to the event's
// own stations, holding only the fields asked for, and named after the
// station, the operator and the local date of the last contact.

import { test } from "node:test"
import assert from "node:assert/strict"

import { prepareExportOption, resolveExportSettings } from "@ham2k/extension-sdk"
import type { HookContext, JSONValue } from "@ham2k/extension-sdk"

import { EXPORT_TYPE, activatorExportHook, adifFor, eventStationOf, filenameFor, localDateCompact } from "./activator.ts"

const ctx = { locale: "en", online: true } as HookContext

const DEC_14 = Date.UTC(2026, 11, 14, 15, 2)
const DEC_15 = Date.UTC(2026, 11, 15, 1, 45, 30)

function operation(extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { uuid: "op1", stationCall: "W2R", operatorCall: "KI2D", startAtMillisMax: DEC_15, ...extra }
}

function qso(their: string, at: number, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { uuid: `q-${their}`, startAtMillis: at, our: { call: "W2R", operatorCall: "KI2D" }, their: { call: their }, band: "20m", mode: "SSB", ...extra }
}

const QSOS = [qso("N0CALL", DEC_15, { band: "40m", mode: "CW" }), qso("K1ABC", DEC_14, { mode: "USB" })]

test("only the event's stations are offered the file", async () => {
  assert.equal(eventStationOf(operation()), "W2R")
  assert.equal(eventStationOf(operation({ stationCall: "w2r/4" })), "W2R")
  assert.equal(eventStationOf(operation({ stationCall: "GB12XMAS" })), "GB12XMAS")
  assert.equal(eventStationOf(operation({ stationCall: "KI2D" })), undefined)
  assert.equal(eventStationOf(operation({ stationCall: null })), undefined)
  assert.equal(eventStationOf(operation({ stationCall: "W2R, KI2D" })), "W2R", "of several calls, the first")
  // The call is someone else's outside the event.
  assert.equal(eventStationOf(operation({ startAtMillisMax: Date.UTC(2026, 6, 4) })), undefined)
  assert.equal(eventStationOf(operation({ startAtMillisMax: Date.UTC(2027, 11, 20) })), undefined, "a year with no list")

  const offered = await activatorExportHook.suggestExportOptions!({ operation: operation(), qsos: QSOS }, ctx)
  assert.equal(offered.length, 1)
  assert.equal(offered[0].exportType, EXPORT_TYPE)
  assert.equal(offered[0].label, "Export for 12 Days (James Style)")
  assert.equal(offered[0].qsoCount, 2)

  assert.deepEqual(await activatorExportHook.suggestExportOptions!({ operation: operation({ stationCall: "KI2D" }), qsos: QSOS }, ctx), [])
  assert.deepEqual(await activatorExportHook.suggestExportOptions!({ operation: operation(), qsos: [] }, ctx), [])
  // The Chasing view's log, with no operation of its own.
  assert.deepEqual(await activatorExportHook.suggestExportOptions!({ operation: operation({ uuid: null }), qsos: QSOS }, ctx), [])
})

test("the file is named after the station, the operator and the last contact's local date", () => {
  assert.equal(filenameFor(operation(), QSOS), `W2R-KI2D-${localDateCompact(DEC_15)}.adi`)
  assert.equal(filenameFor(operation({ stationCall: "W2R/4" }), QSOS), `W2R-KI2D-${localDateCompact(DEC_15)}.adi`)
  // The last contact's own operator, then the operation's.
  const handedOver = [...QSOS, qso("K2XYZ", DEC_15 + 60_000, { our: { call: "W2R", operatorCall: "N2ABC/P" } })]
  assert.equal(filenameFor(operation(), handedOver), `W2R-N2ABC_P-${localDateCompact(DEC_15 + 60_000)}.adi`)
  const noOperator = QSOS.map((q) => ({ ...q, our: { call: "W2R" } }))
  assert.equal(filenameFor(operation({ operatorCall: null }), noOperator), `W2R-${localDateCompact(DEC_15)}.adi`)
})

test("the app names the file as the organizer asks, compact file names or not", async () => {
  // As the app does: the type's settings, then the option rendered by them.
  const [type] = await activatorExportHook.getExportTypes!({}, ctx)
  const named = async (op: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], compact: boolean) => {
    const [option] = await activatorExportHook.suggestExportOptions!({ operation: op, qsos }, ctx)
    return prepareExportOption({ ...option, exportSettings: resolveExportSettings(type) }, op, qsos, compact).filename
  }
  for (const compact of [false, true]) {
    assert.equal(await named(operation(), QSOS, compact), `W2R-KI2D-${localDateCompact(DEC_15)}.adi`)
    assert.equal(await named(operation({ stationCall: "W2R/4" }), QSOS, compact), `W2R-KI2D-${localDateCompact(DEC_15)}.adi`)
    const noOperator = QSOS.map((q) => ({ ...q, our: { call: "W2R" } }))
    assert.equal(await named(operation({ operatorCall: null }), noOperator, compact), `W2R-${localDateCompact(DEC_15)}.adi`)
  }
})

test("the local date follows the device's clock", () => {
  const at = new Date(2026, 11, 24, 21, 30).getTime()
  assert.equal(localDateCompact(at), "20261224")
})

test("each record holds only the fields asked for, in the order the contacts were made", () => {
  const adif = adifFor(operation(), [...QSOS, qso("W1DEL", DEC_14, { deleted: true })])
  const [header, body] = adif.split("<EOH>\n")
  assert.match(header, /<ADIF_VER:5>3\.1\.4/)
  assert.deepEqual(body.trim().split("\n"), [
    "<CALL:5>K1ABC <BAND:3>20m <MODE:3>SSB <QSO_DATE:8>20261214 <TIME_ON:4>1502 <STATION_CALLSIGN:3>W2R <OPERATOR:4>KI2D <EOR>",
    "<CALL:6>N0CALL <BAND:3>40m <MODE:2>CW <QSO_DATE:8>20261215 <TIME_ON:4>0145 <STATION_CALLSIGN:3>W2R <OPERATOR:4>KI2D <EOR>",
  ])
})

test("the file's type is listed before any operation is open", async () => {
  const types = await activatorExportHook.getExportTypes!({}, ctx)
  assert.deepEqual(types.map((type) => [type.exportType, type.format, type.label]), [[EXPORT_TYPE, "adif", "12 Days (James Style)"]])
})

test("generateExport writes the same file under the same name, and refuses an operation that is no longer an event station's", async () => {
  const result = await activatorExportHook.generateExport({ operation: operation(), qsos: QSOS, exportType: EXPORT_TYPE }, ctx)
  assert.equal(result.filename, filenameFor(operation(), QSOS))
  assert.equal(result.content, adifFor(operation(), QSOS))
  await assert.rejects(activatorExportHook.generateExport({ operation: operation({ stationCall: "KI2D" }), qsos: QSOS, exportType: EXPORT_TYPE }, ctx))
  await assert.rejects(activatorExportHook.generateExport({ operation: operation(), qsos: [], exportType: EXPORT_TYPE }, ctx))
})
