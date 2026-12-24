// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Who is a Canadian station, what each station sends, and which province a
// callsign names.
//
// "Stations in Canada send RS(T) and province or territory. VEØs (maritime
// mobile Canadian stations) and stations outside Canada send RS(T) and a
// serial number." (2026 rules, Exchange)
//
// Separate from index.ts so these can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { JSONValue } from "@ham2k/extension-sdk"
import { annotateCallAgainstCountryFile } from "@ham2k/extension-sdk"
import { parseCallsign } from "@ham2k/lib-callsigns"

/// The thirteen multipliers, "Canada's 10 provinces and three territories",
/// by the abbreviations the rules ask for.
export const PROVINCES: Record<string, string> = {
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NS: 'Nova Scotia',
  NT: 'Northwest Territories',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
}

/// Older and longer abbreviations an operator may type for one of the
/// thirteen. Labrador is no multiplier of its own here.
const ALIASES: Record<string, string> = { NF: 'NL', LB: 'NL', PEI: 'PE', PQ: 'QC', NWT: 'NT' }

/// The RAC official stations, worth 20 points: the rules' own list.
const RAC_STATIONS = new Set([
  'VA2RAC', 'VA3RAC', 'VE1RAC', 'VE3RHQ', 'VE4RAC', 'VE5RAC', 'VE6RAC', 'VE7RAC', 'VE8RAC', 'VE9RAC',
  'VO1RAC', 'VO2RAC', 'VY0RAC', 'VY1RAC', 'VY2RAC',
])

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

/// Where a station is, which decides what it sends and what it is worth:
///
///   * `canada` — a province or territory;
///   * `ve0` — a Canadian maritime mobile: a serial, but worth what a station
///     in Canada is. A `VE3ABC/MM` is one, however it signs;
///   * `dx` — anywhere else: a serial.
export type StationKind = 'canada' | 've0' | 'dx'

/// Canada as the rules draw it: Sable and St. Paul are DXCC entities of their
/// own, and here part of Nova Scotia ("Nova Scotia [NS] (VE1, VA1, CY9, CYØ)").
const CANADIAN_ENTITIES = new Set(['VE', 'CY0', 'CY9'])

/// The prefix blocks the ITU gives Canada, for a special event call the
/// country file does not list: CF–CK, CY–CZ, VA–VG, VO, VX–VY and XJ–XO.
const CANADIAN_BLOCKS = /^(C[F-KYZ]|V[A-GOXY]|X[J-O])$/

/// The first of the callsigns in [text], which for our own station and for a
/// call list holds several, separated by commas.
export function firstCall(text: JSONValue | undefined): string {
  return str(text).toUpperCase().split(/[\s,]+/).find((call) => call) ?? ''
}

/// The country a call names, from the country file, or ''. One copied in part
/// (`K1A?`, `DL?`) is judged by what stands before the `?`, and one with no
/// digit (`RAEM`) by its first letters, each made up into a whole call for the
/// file to read.
function entityOf(call: string): string {
  const entity = (candidate: string) => String(annotateCallAgainstCountryFile(candidate).entityPrefix ?? '')
  const heard = call.split('?')[0]
  if (heard === call && !/^[A-Z]{4,}$/.test(call)) return entity(call)
  if (!heard) return ''
  return [heard, `${heard}A`, `${heard}1A`, `${heard.slice(0, 2)}1A`].map(entity).find((found) => found) ?? ''
}

/// What kind of station [call] is. A call still being typed, which names no
/// country yet, counts as Canadian: this is Canada's contest.
export function kindOf(call: string): StationKind {
  const upper = firstCall(call)
  const entity = entityOf(upper)
  const parsed = parseCallsign(upper)
  const block = String(parsed.ituPrefix ?? '')
  const canadian = entity ? CANADIAN_ENTITIES.has(entity) : !block || CANADIAN_BLOCKS.test(block)
  if (!canadian) return 'dx'
  return parsed.prefix === 'VE0' || /\/MM$/.test(upper) ? 've0' : 'canada'
}

/// Whether [call]'s station sends a province rather than a serial.
export function sendsProvince(call: string): boolean {
  return kindOf(call) === 'canada'
}

/// Whether [call] is one of the RAC official stations, portable or not.
export function isRacStation(call: string): boolean {
  const upper = call.trim().toUpperCase()
  return RAC_STATIONS.has(String(parseCallsign(upper).baseCall ?? upper))
}

/// A province or territory as sent, if it is one of the thirteen; ''
/// otherwise.
export function normalizeProvince(value: JSONValue | undefined): string {
  const code = str(value).toUpperCase()
  const known = ALIASES[code] ?? code
  return known in PROVINCES ? known : ''
}

/// A serial as sent: digits, without leading zeros; '' otherwise.
export function normalizeSerial(value: JSONValue | undefined): string {
  const digits = String(value ?? '').trim()
  return /^\d+$/.test(digits) && Number(digits) > 0 ? digits.replace(/^0+/, '') : ''
}

/// [value] as it should be shown and exported: the valid one, or else what
/// was typed — a value that isn't one is still what the operator copied, and
/// dropping it would make the exchange look complete.
export function asTyped(value: JSONValue | undefined, normalize: (value: JSONValue | undefined) => string): string {
  return normalize(value) || String(value ?? '').replace(/\s+/g, '').toUpperCase()
}

/// The rules' own table of prefixes, by which they define the multipliers.
const PROVINCE_BY_PREFIX: Record<string, string> = {
  VE1: 'NS', VA1: 'NS', CY0: 'NS', CY9: 'NS', VE2: 'QC', VA2: 'QC', VE3: 'ON', VA3: 'ON',
  VE4: 'MB', VA4: 'MB', VE5: 'SK', VA5: 'SK', VE6: 'AB', VA6: 'AB', VE7: 'BC', VA7: 'BC',
  VE8: 'NT', VE9: 'NB', VO1: 'NL', VO2: 'NL', VY0: 'NU', VY1: 'YT', VY2: 'PE',
}

/// The digits of a special event prefix (VC3, XJ7) that only one province
/// uses. 1 is Nova Scotia, Newfoundland or Yukon, 2 is Quebec, Labrador or
/// Prince Edward Island, so those name none.
const PROVINCE_BY_DIGIT: Record<string, string> = { 3: 'ON', 4: 'MB', 5: 'SK', 6: 'AB', 7: 'BC', 8: 'NT', 9: 'NB' }

/// The province [call] names by its prefix, where it is operating from
/// (`VE7ABC/VE3` is in Ontario), or ''. VY9 is the federal government's, in no
/// one province.
export function prefixProvince(call: string): string {
  if (!sendsProvince(call)) return ''
  const parsed = parseCallsign(call.trim().toUpperCase())
  const prefix = String(parsed.prefix ?? '')
  if (prefix in PROVINCE_BY_PREFIX) return PROVINCE_BY_PREFIX[prefix]
  return prefix.startsWith('VY') ? '' : PROVINCE_BY_DIGIT[prefix.slice(-1)] ?? ''
}

/// Whether [call] is signed from another call area than its own, as
/// `VE7ABC/VE3` is: then the prefix says where the station is today.
export function isPortableElsewhere(call: string): boolean {
  return !!parseCallsign(call.trim().toUpperCase()).prefixOverride
}

/// The province the lookup places [their] station in, or ''.
export function lookupProvince(their: Record<string, JSONValue>): string {
  return normalizeProvince(((their.guess as Record<string, JSONValue> | undefined) ?? {}).state)
}

/// Whether we send a province: whatever setup said, else by our own callsign —
/// right for almost everyone, and it keeps a half-configured operation scoring
/// sensibly. An operation with no call yet is on neither side, so it claims no
/// province.
export function weSendProvince(operation: Record<string, JSONValue>, ref?: Record<string, JSONValue>): boolean {
  const configured = str(ref?.stationType)
  if (configured === 'canada') return true
  if (configured === 'dx') return false
  const call = firstCall(operation.stationCall)
  return !!call && sendsProvince(call)
}
