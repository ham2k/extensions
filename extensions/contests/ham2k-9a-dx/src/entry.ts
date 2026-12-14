// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The entry we declare, which part of the log it scores, and the Cabrillo
// `CATEGORY-` lines it becomes.
//
// The rules' categories, A01–A10 for 9A stations and B01–B10 for everyone
// else, the same ten on each side:
//   01 Single Op All Bands Mixed, High Power    06 Single Op All Bands SSB, High Power
//   02 Single Op All Bands Mixed, Low Power     07 Single Op All Bands SSB, Low Power
//   03 Single Op All Bands Mixed, QRP           08 Single Op Single Band Mixed, High Power
//   04 Single Op All Bands CW, High Power       09 Single Op Two Bands Mixed, High Power
//   05 Single Op All Bands CW, Low Power        10 Multi-Op Single Transmitter Mixed, High Power
// and the YOUTH overlay, for a single operator under 26. Spotting assistance
// is allowed in every category, so none of them is "assisted".
//
// A single-band entry's log holds every contact, but "only contacts on the
// band named in the Cabrillo header are scored"; a two-band entry's, the two
// bands chosen. A CW or SSB entry scores only its mode.
//
// NOTHING is defaulted, as in `cqww`: the category is a claim about how we
// operated, so an unanswered one writes no category lines rather than a
// guessed one.

import type { JSONValue } from "@ham2k/extension-sdk"
import type { ContestRules } from "@ham2k/lib-contest-rules"

export const ENTRY_CLASSES = [
  'SOAB-MIXED-HIGH', 'SOAB-MIXED-LOW', 'SOAB-MIXED-QRP',
  'SOAB-CW-HIGH', 'SOAB-CW-LOW',
  'SOAB-SSB-HIGH', 'SOAB-SSB-LOW',
  'SOSB', 'SO2B', 'MOST',
  'CHECKLOG',
] as const
export type EntryClass = typeof ENTRY_CLASSES[number]

export const BANDS = ['160m', '80m', '40m', '20m', '15m', '10m'] as const

export const OVERLAY_CLASSES = ['YOUTH'] as const

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

export function declaredEntry(ref: Record<string, JSONValue> | undefined): EntryClass | undefined {
  const upper = str(ref?.entry).toUpperCase()
  return ENTRY_CLASSES.find((option) => option === upper)
}

function declaredBand(value: JSONValue | undefined): string | undefined {
  const lower = str(value).toLowerCase()
  return (BANDS as readonly string[]).includes(lower) ? lower : undefined
}

/// The mode the entry scores, `CW` or `SSB`, or undefined for both.
export function scoredMode(ref: Record<string, JSONValue> | undefined): 'CW' | 'SSB' | undefined {
  const entry = declaredEntry(ref)
  if (entry?.startsWith('SOAB-CW-')) return 'CW'
  if (entry?.startsWith('SOAB-SSB-')) return 'SSB'
  return undefined
}

/// The bands the entry scores, or undefined for all six. A single- or
/// two-band entry whose bands are not chosen yet scores them all, rather
/// than nothing.
export function scoredBands(ref: Record<string, JSONValue> | undefined): string[] | undefined {
  const entry = declaredEntry(ref)
  if (entry === 'SOSB') {
    const band = declaredBand(ref?.band)
    return band ? [band] : undefined
  }
  if (entry === 'SO2B') {
    // The same band twice is one band, and no choice of two yet.
    const bands = [...new Set([declaredBand(ref?.band), declaredBand(ref?.band2)].filter((band): band is string => !!band))]
    return bands.length === 2 ? bands : undefined
  }
  return undefined
}

/// What the rules allow an entry declared as [entry]: DX cluster, skimmers
/// and RBN for everyone, and self-spotting "allowed on SSB only, not on CW" —
/// so not for a CW entry, and left to the operator on a mixed one.
export function contestRules(entry: JSONValue | undefined): ContestRules {
  const cw = str(entry).toUpperCase().startsWith('SOAB-CW-')
  return { assistance: true, selfSpotting: !cw }
}

/// The `CATEGORY-` lines for the entry declared on [ref]. A line with no value
/// is dropped by the Cabrillo writer.
///
/// Cabrillo has no word for two bands, so a two-band entry writes no
/// CATEGORY-BAND rather than a wrong one; its bands go on the SOAPBOX.
export function cabrilloCategories(ref: Record<string, JSONValue> | undefined): [string, string | undefined][] {
  const entry = declaredEntry(ref)
  if (entry === undefined) return []
  if (entry === 'CHECKLOG') return [['CATEGORY-OPERATOR', 'CHECKLOG']]

  const single = entry !== 'MOST'
  const band = entry === 'SOSB'
    ? declaredBand(ref?.band)?.toUpperCase()
    : entry === 'SO2B' ? undefined : 'ALL'
  const power = entry.startsWith('SOAB-') ? entry.split('-')[2] : 'HIGH'
  const overlay = single ? OVERLAY_CLASSES.find((option) => option === str(ref?.overlay).toUpperCase()) : undefined

  return [
    ['CATEGORY-OPERATOR', single ? 'SINGLE-OP' : 'MULTI-OP'],
    ['CATEGORY-BAND', band],
    ['CATEGORY-MODE', scoredMode(ref) ?? 'MIXED'],
    ['CATEGORY-POWER', power],
    ['CATEGORY-TRANSMITTER', 'ONE'],
    ['CATEGORY-OVERLAY', overlay],
  ]
}

/// Whether a two-band entry from [continent] breaks the rule that a European
/// station's two bands, 9A's included, include 160, 80 or 40m — which moves
/// the log to Single Op All Bands Mixed High Power.
export function twoBandsMissLowBand(ref: Record<string, JSONValue> | undefined, continent: string): boolean {
  const bands = declaredEntry(ref) === 'SO2B' ? scoredBands(ref) : undefined
  return !!bands && continent === 'EU' && !bands.some((band) => ['160m', '80m', '40m'].includes(band))
}

/// The SOAPBOX line naming a two-band entry's bands, or undefined.
export function twoBandSoapbox(ref: Record<string, JSONValue> | undefined): string | undefined {
  if (declaredEntry(ref) !== 'SO2B') return undefined
  const bands = scoredBands(ref)
  return bands ? `Single Op Two Bands: ${bands.join(' and ')}` : undefined
}

/// The transmitter column for each QSO line of a multi-op entry, which "must
/// mark each QSO as RUN or MULT": 0 for the run transmitter, 1 for the
/// multiplier one, from the operating position each contact was logged at
/// (`our.multiIdentifier`, else `our.operatingPosition`). The positions in the
/// log are sorted — numbers in numeric order, ahead of other labels — and
/// numbered from 0, so the first is the run transmitter; a contact logged at
/// no position is taken to be from it. Nothing for any other entry.
export function transmitterColumns(ref: Record<string, JSONValue> | undefined, qsos: Record<string, JSONValue>[]): (qso: Record<string, JSONValue>) => string[] {
  if (declaredEntry(ref) !== 'MOST') return () => []
  const written = qsos.filter((qso) => qso.band !== 'event' && qso.deleted !== true)
  const positions = [...new Set(written.map(positionOf).filter((label) => label))].sort(byPosition)
  return (qso) => {
    const label = positionOf(qso)
    return [String(label ? positions.indexOf(label) : 0)]
  }
}

function positionOf(qso: Record<string, JSONValue>): string {
  const our = qso.our && typeof qso.our === 'object' && !Array.isArray(qso.our) ? qso.our : {}
  for (const value of [our.multiIdentifier, our.operatingPosition]) {
    const label = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
    // A number is one position however it is written: `02` is seat 2.
    if (/^\d+$/.test(label)) return String(Number(label))
    if (label) return label
  }
  return ''
}

function byPosition(a: string, b: string): number {
  const aNumber = /^\d+$/.test(a)
  const bNumber = /^\d+$/.test(b)
  if (aNumber && bNumber) return Number(a) - Number(b)
  if (aNumber !== bNumber) return aNumber ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}
