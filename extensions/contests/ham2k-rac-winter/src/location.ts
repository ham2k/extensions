// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Where we are, for the exchange we send and the Cabrillo LOCATION: "Canadian
// Province or Territory (RAC Section), US State or Territory, DXCC entity
// (Country) [for those outside CA or US]" (RAC Cabrillo v3.4).

import type { JSONValue } from "@ham2k/extension-sdk"
import { annotateCallAgainstCountryFile } from "@ham2k/extension-sdk"

import { asTyped, firstCall, kindOf, normalizeProvince, prefixProvince, weSendProvince } from "./exchange.ts"

/// The state or province an ARRL or RAC section lies in, where the two codes
/// differ: the operator's profile holds a section. A section whose code IS its
/// state's or province's (`CT`, `QC`) is answered by the code itself, and `TER`
/// spans three territories, so it names none.
///
/// DUPLICATED from `lib-qso-party`'s table, on purpose: each extension is
/// meant to stand alone.
const STATE_FOR_SECTION: Record<string, string> = {
  EB: 'CA', EMA: 'MA', ENY: 'NY', EPA: 'PA', EWA: 'WA', GH: 'ON', LAX: 'CA', MDC: 'MD', NFL: 'FL', NLI: 'NY',
  NNJ: 'NJ', NNY: 'NY', NTX: 'TX', ONE: 'ON', ONN: 'ON', ONS: 'ON', ORG: 'CA', PAC: 'HI', SB: 'CA', SCV: 'CA',
  SDG: 'CA', SF: 'CA', SFL: 'FL', SJV: 'CA', SNJ: 'NJ', STX: 'TX', SV: 'CA', WCF: 'FL', WMA: 'MA', WNY: 'NY',
  WPA: 'PA', WTX: 'TX', WWA: 'WA', TER: '',
}

/// The entities whose stations are in an ARRL section, which says the state.
const US_ENTITIES = ['K', 'KL', 'KH6', 'KP4', 'KP2']

/// The province to seed a new setup with: the one our call names, else the one
/// the profile's [section] is in.
export function ourProvinceFor(call: string, section: string): string {
  return prefixProvince(call) || normalizeProvince(STATE_FOR_SECTION[section] ?? section)
}

/// The LOCATION to seed a new setup outside Canada with: the state the
/// profile's [section] is in for a US station, our DXCC entity for any other.
/// '' for a VEØ, which is in neither.
export function ourLocationFor(call: string, section: string): string {
  if (!call || kindOf(call) !== 'dx') return ''
  const entity = String(annotateCallAgainstCountryFile(call).entityPrefix ?? '')
  if (!US_ENTITIES.includes(entity)) return entity
  const state = STATE_FOR_SECTION[section] ?? section
  return /^[A-Z]{2}$/.test(state) && !normalizeProvince(state) ? state : ''
}

/// The province we send from Canada: the one set up, else the one our call
/// names, for a contest added before the operation had a call.
export function ourProvince(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined, section = ''): string {
  return asTyped(ref?.location, normalizeProvince) || ourProvinceFor(firstCall(operation.stationCall), section)
}

/// The LOCATION line: our province from Canada, else what setup holds, or
/// would seed from our profile's [section] where it was never opened.
export function cabrilloLocation(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined, section = ''): string {
  if (weSendProvince(operation, ref)) return ourProvince(operation, ref, section)
  return String(ref?.qth ?? ourLocationFor(firstCall(operation.stationCall), section)).replace(/\s+/g, ' ').trim().toUpperCase()
}
