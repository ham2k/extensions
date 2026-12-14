// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Who is a 9A station, and what each side sends. The exchange is asymmetric:
// a Croatian station sends a report and its licence-plate area ("county"), any
// other station a report and its ITU zone.
//
// Separate from index.ts so these can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { JSONValue } from "@ham2k/extension-sdk"
import { annotateCallAgainstCountryFile } from "@ham2k/extension-sdk"

import { COUNTIES } from "./counties.ts"

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

/// The country file, read the way the contest counts countries: "countries on
/// the DXCC and WAE lists", so Sicily, European Turkey and the rest are
/// countries of their own.
export function callInfo(call: string) {
  return annotateCallAgainstCountryFile(call, { wae: true })
}

/// Whether [call] is a Croatian station: one the country file places in 9A. A
/// maritime mobile is in no country, wherever its call is from.
export function is9A(call: string): boolean {
  if (isMaritimeMobile(call)) return false
  return String(callInfo(call).entityPrefix ?? '') === '9A'
}

/// Whether [call] signs maritime mobile: it sends a zone, and counts for no
/// country.
export function isMaritimeMobile(call: string): boolean {
  return /\/MM$/i.test(call.trim())
}

/// The country [call] counts as, by the DXCC and WAE lists (`9A`, `IT9`,
/// `JA`), or '' for a maritime mobile or a call the country file can't place.
export function countryOf(call: string): string {
  if (isMaritimeMobile(call)) return ''
  return String(callInfo(call).entityPrefix ?? '')
}

/// The continent [call] is on (`EU`, `NA`…), or ''.
export function continentOf(call: string): string {
  return String(callInfo(call).continent ?? '')
}

/// A county as sent, if it is one of the 34; '' otherwise.
export function normalizeCounty(value: JSONValue | undefined): string {
  const code = str(value).toUpperCase()
  return code in COUNTIES ? code : ''
}

/// An ITU zone as sent, 1 to 90 with or without a leading zero; '' otherwise.
/// The country file reports zones as numbers, so this takes more than a
/// string.
export function normalizeZone(value: JSONValue | undefined): string {
  const digits = String(value ?? '').trim().replace(/^0+(?=\d)/, '')
  return /^([1-9]|[1-8][0-9]|90)$/.test(digits) ? digits : ''
}

/// [value] as it should be shown and exported: the valid code, or else what
/// was typed — a value that isn't one is still what the operator copied, and
/// dropping it would make the exchange look complete.
export function asTyped(value: JSONValue | undefined, normalize: (value: JSONValue | undefined) => string): string {
  return normalize(value) || String(value ?? '').replace(/\s+/g, '').toUpperCase()
}

/// The ITU zone the lookup or the country file gives [their] station.
export function guessedZone(their: Record<string, JSONValue>): string {
  const guess = (their.guess as Record<string, JSONValue>) ?? {}
  const call = str(their.call)
  return (
    normalizeZone(their.ituZone) ||
    normalizeZone(guess.ituZone) ||
    (call && !is9A(call) ? normalizeZone(callInfo(call).ituZone) : '')
  )
}

/// Which side we're on: whatever setup said, else inferred from our own
/// callsign — right for almost everyone, and it keeps a half-configured
/// operation scoring sensibly.
export function weAre9A(operation: Record<string, JSONValue>, ref?: Record<string, JSONValue>): boolean {
  const configured = str(ref?.stationType)
  if (configured === '9a') return true
  if (configured === 'dx') return false
  return is9A(str(operation.stationCall))
}

/// What we send after the report: our county as a 9A station, our ITU zone
/// otherwise — each as set up, and nothing where none is. The zone is seeded
/// from our call when the contest is added and in the setup form, but never
/// filled in here: the CW keyer reads the ref and nothing else, so a zone
/// known only here would be exported and shown and never sent.
export function ourExchange(operation: Record<string, JSONValue>, ref?: Record<string, JSONValue>): string {
  return weAre9A(operation, ref) ? asTyped(ref?.county, normalizeCounty) : asTyped(ref?.zone, normalizeZone)
}
