// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What the extension offers the operator of one of the event's own stations:
// an operation whose station call is one of the twelve or a bonus station.
//
// The export is the log the event's organizer asked the stations for ("James
// style"): an ADIF file with only the other station's call, the band, the
// mode, the date and time, the station call and the operator, named
// `W2R-KI2D-20261214.adi` after the station, the operator and the local date
// of the last contact.
//
// The assistant in ./assistant.ts says when the station's call is spotted on
// another frequency in the mode it is working, and reminds the operator to
// identify.

import { exportTypeDefinition, utcDateCompact, utcTime } from "@ham2k/extension-sdk"
import type { ExportHook, ExportOption, JSONValue } from "@ham2k/extension-sdk"

import { baseCallOf, eventStationAt } from "./program.ts"
import { tFor } from "./i18n.ts"

const ACTIVATION_TYPE = "twelveDaysJames"
export const EXPORT_TYPE = `${ACTIVATION_TYPE}-adif`

export function obj(value: JSONValue | undefined): Record<string, JSONValue> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {}
}

export function upper(value: JSONValue | undefined): string | undefined {
  const text = typeof value === "string" ? value.trim().toUpperCase() : ""
  return text || undefined
}

/// The event station an operation is on the air as, by the base call of its
/// station call (`W2R/4` is W2R; of several, the first), while the event is
/// on: at its last contact, or now before it has any. The calls are
/// special-event 1x2s, someone else's the rest of the year.
export function eventStationOf(operation: Record<string, JSONValue>): string | undefined {
  const first = typeof operation.stationCall === "string" ? operation.stationCall.split(",")[0] : ""
  const call = baseCallOf({ call: first })
  if (!call) return undefined
  const at = typeof operation.startAtMillisMax === "number" ? operation.startAtMillisMax : Date.now()
  return eventStationAt(call, at) ? call : undefined
}

/// The contacts the file holds: the operation's own, with a call and a time,
/// in the order they were made. One logged without a band or a mode is still
/// a contact, and its record goes without that field.
function contactsOf(qsos: Record<string, JSONValue>[]): Record<string, JSONValue>[] {
  return qsos
    .filter((qso) => qso.deleted !== true && qso.band !== "event" && typeof qso.startAtMillis === "number" && upper(obj(qso.their).call))
    .sort((a, b) => (a.startAtMillis as number) - (b.startAtMillis as number))
}

/// The operator of a contact: its own, else the operation's.
function operatorOf(qso: Record<string, JSONValue> | undefined, operation: Record<string, JSONValue>): string | undefined {
  return upper(obj(qso?.our).operatorCall) ?? upper(operation.operatorCall)
}

/// The mode as logged, with either sideband SSB, as the organizer's tally
/// reads it.
export function modeOf(mode: JSONValue | undefined): string | undefined {
  const text = upper(mode)
  return text === "USB" || text === "LSB" ? "SSB" : text
}

/// `20261214`: the date of [millis] on the device's own clock. The SDK warns
/// that the engine's local-time methods follow the device's zone and not a
/// requested one; the device's zone is exactly the one wanted here, the
/// operator's, so a Christmas Eve evening in the Americas is the 24th.
export function localDateCompact(millis: number): string {
  const date = new Date(millis)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}

/// A call as a filename piece: `/` cannot be in one.
function forFilename(call: string): string {
  return call.replace(/[^A-Z0-9]+/g, "_")
}

/// `W2R-KI2D-20261214`, after the station, the last contact's operator and
/// that contact's local date; `W2R-20261214` when no operator is known.
export function nameFor(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[]): string | undefined {
  const station = eventStationOf(operation)
  const last = contactsOf(qsos).at(-1)
  if (!station || !last) return undefined
  const operator = operatorOf(last, operation)
  return [station, ...(operator ? [forFilename(operator)] : []), localDateCompact(last.startAtMillis as number)].join("-")
}

/// The app names an export from its type's filename template, never from
/// the option's `filename`, and a template reads only the fixed `log`
/// values. So the option hands the whole name over as `log.activity`, and
/// the type's own templates are just that. An operator who turns on custom
/// templates for the type can still change it.
export const FILENAME_TEMPLATE = "{{ log.activity }}"

/// `W2R-KI2D-20261214.adi`.
export function filenameFor(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[]): string | undefined {
  const name = nameFor(operation, qsos)
  return name ? `${name}.adi` : undefined
}

function field(name: string, value: string | undefined): string {
  return value ? `<${name}:${value.length}>${value} ` : ""
}

/// The file: a header, then one record per contact holding only CALL, BAND,
/// MODE, QSO_DATE, TIME_ON (UTC, as ADIF keeps them), STATION_CALLSIGN and
/// OPERATOR.
export function adifFor(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[]): string {
  const header = `12 Days of Christmas log\n${field("ADIF_VER", "3.1.4")}${field("PROGRAMID", "Ham2K 12 Days")}<EOH>\n`
  const records = contactsOf(qsos).map((qso) => {
    const millis = qso.startAtMillis as number
    const station = upper(obj(qso.our).call) ?? upper(operation.stationCall)
    return [
      field("CALL", upper(obj(qso.their).call)),
      field("BAND", typeof qso.band === "string" ? qso.band.trim().toLowerCase() : undefined),
      field("MODE", modeOf(qso.mode)),
      field("QSO_DATE", utcDateCompact(millis)),
      field("TIME_ON", utcTime(millis)),
      field("STATION_CALLSIGN", station),
      field("OPERATOR", operatorOf(qso, operation)),
      "<EOR>\n",
    ].join("")
  })
  return header + records.join("")
}

export const activatorExportHook: ExportHook = {
  // The file holds fixed fields, so of the export settings only the
  // filename templates change it.
  async getExportTypes(_args, ctx) {
    const label = tFor({ locale: ctx?.locale })("jamesExportType")
    return [exportTypeDefinition(ACTIVATION_TYPE, "adif", label, { filenameTemplate: FILENAME_TEMPLATE, compactFilenameTemplate: FILENAME_TEMPLATE, titleTemplate: FILENAME_TEMPLATE })]
  },
  async suggestExportOptions({ operation, qsos }, ctx) {
    // The Chasing view asks with no operation of its own: a hunter's log.
    if (typeof operation.uuid !== "string" || !operation.uuid) return []
    const name = nameFor(operation, qsos)
    if (!name) return []
    const t = tFor(ctx)
    const option: ExportOption = {
      exportType: EXPORT_TYPE,
      format: "adif",
      label: t("jamesExportLabel"),
      filename: `${name}.adi`,
      templateData: { activity: name },
      icon: "gift",
      color: "#c62828",
      qsoCount: contactsOf(qsos).length,
    }
    return [option]
  },
  async generateExport({ operation, qsos }) {
    // Only an option this hook offered comes back here, so no name means the
    // operation changed under it: no longer an event station, or no contacts.
    const filename = filenameFor(operation, qsos)
    if (!filename) throw new Error("12 Days: this operation is not on the air as one of the event's stations, or has no contacts to export")
    return {
      filename,
      mimeType: "application/x-adif",
      content: adifFor(operation, qsos),
    }
  },
}
