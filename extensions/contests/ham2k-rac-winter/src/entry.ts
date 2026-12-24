// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The entry we declare, which part of the log it scores, and the Cabrillo
// `CATEGORY-` lines it becomes.
//
// The 2026 rules' categories (Categories, and Table 2):
//   Single Operator, no spotting assistance
//     SOABHP, SOABLP            all bands, CW and phone both required
//     SOABQRP                   all bands, and any QRP entry on fewer
//     SOABCW, SOABPH            all bands, one mode, any power
//     SOSB                      one band, any power
//   Single Operator Assisted    SOAHP, SOALP
//   Multi-Operator              MOSTHP, MOSTLP (single transmitter),
//                               MOMT (multi-transmitter, any power)
// and the Rookie overlay. QRP has one category: a single-band or single-mode
// QRP entry is moved to SOABQRP. Those open to any power still ask for high
// or low, which the results list them by (General Rules 2).
//
// "The contents of a log that is submitted for a specific category must
// reflect that category", and contacts outside it go "in a separate check log
// file" (Category Notes 1): [entryCounts] is what tells the two apart, for the
// score and for the files alike.
//
// NOTHING is defaulted, as in `cqww`: the category is a claim about how we
// operated, so an unanswered one writes no category lines rather than a
// guessed one.

import type { JSONValue } from "@ham2k/extension-sdk"
import type { ContestRules } from "@ham2k/lib-contest-rules"
import { superModeForMode } from "@ham2k/lib-operation-data"

export const ENTRY_CLASSES = [
  'SOAB-HIGH', 'SOAB-LOW', 'SOAB-QRP',
  'SOAB-CW', 'SOAB-PH', 'SOSB',
  'SOA-HIGH', 'SOA-LOW',
  'MOST-HIGH', 'MOST-LOW', 'MOMT',
  'CHECKLOG',
] as const
export type EntryClass = typeof ENTRY_CLASSES[number]

/// The categories open to any power, which ask for it apart.
export const ANY_POWER_CLASSES: EntryClass[] = ['SOAB-CW', 'SOAB-PH', 'SOSB', 'MOMT']

/// The single-operator categories: only they may be a rookie's, "defined as a
/// single operator" (General Rules 6).
export const SINGLE_OP_CLASSES: EntryClass[] = ENTRY_CLASSES.filter((entry) => entry.startsWith('SO'))

export const POWER_CLASSES = ['HIGH', 'LOW'] as const

export const OVERLAY_CLASSES = ['ROOKIE'] as const

/// The eight contest bands.
export const BANDS = ['160m', '80m', '40m', '20m', '15m', '10m', '6m', '2m'] as const

/// The two modes a station and a multiplier count once in, on each band.
export type ModeGroup = 'CW' | 'PH'
export const MODE_GROUPS: ModeGroup[] = ['CW', 'PH']

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/// The mode group a contact's mode is in — "CW and phone (SSB, FM, AM,
/// etc.)", which takes in digital voice — or undefined for one the contest
/// does not run.
export function modeGroupOf(mode: JSONValue | undefined): ModeGroup | undefined {
  const superMode = superModeForMode(str(mode).toUpperCase())
  return superMode === 'CW' ? 'CW' : superMode === 'PHONE' ? 'PH' : undefined
}

export function declaredEntry(ref: Record<string, JSONValue> | undefined): EntryClass | undefined {
  const upper = str(ref?.entry).toUpperCase()
  return ENTRY_CLASSES.find((option) => option === upper)
}

/// The mode the entry scores, or undefined for both.
export function scoredMode(ref: Record<string, JSONValue> | undefined): ModeGroup | undefined {
  const entry = declaredEntry(ref)
  return entry === 'SOAB-CW' ? 'CW' : entry === 'SOAB-PH' ? 'PH' : undefined
}

/// The one band a single-band entry scores, or undefined for all eight — as
/// for a single-band entry whose band is not chosen yet, which scores them all
/// rather than nothing.
export function scoredBand(ref: Record<string, JSONValue> | undefined): string | undefined {
  if (declaredEntry(ref) !== 'SOSB') return undefined
  return BANDS.find((band) => band === str(ref?.band).toLowerCase())
}

/// Whether [qso] is a contest contact at all: on one of the eight bands, CW or
/// phone.
export function isContestQso(qso: Record<string, JSONValue>): boolean {
  return modeGroupOf(qso.mode) !== undefined && (BANDS as readonly string[]).includes(str(qso.band))
}

/// Whether the entry on [ref] counts [qso]: a contest contact, in the mode and
/// on the band the category is for.
export function entryCounts(ref: Record<string, JSONValue> | undefined, qso: Record<string, JSONValue>): boolean {
  return isContestQso(qso)
    && (scoredMode(ref) ?? modeGroupOf(qso.mode)) === modeGroupOf(qso.mode)
    && (scoredBand(ref) ?? qso.band) === qso.band
}

/// Whether the entry on [ref] needs a contact on CW and one on phone, to be
/// told from the single-mode categories. Not a QRP one: a QRP entry on a single
/// band or mode belongs in SOAB-QRP too (Categories, 3).
export function needsBothModes(ref: Record<string, JSONValue> | undefined): boolean {
  return ['SOAB-HIGH', 'SOAB-LOW'].includes(declaredEntry(ref) ?? '')
}

/// What the rules allow an entry declared as [entry]: spotting assistance for
/// the Assisted and Multi-Operator categories (Category Notes 3 and 4), and
/// self-spotting for the same ones (General Rules 5).
export function contestRules(entry: JSONValue | undefined): ContestRules {
  const declared = declaredEntry({ entry: entry ?? '' })
  const unassisted = !!declared && (declared.startsWith('SOAB-') || declared === 'SOSB')
  return { assistance: !unassisted, selfSpotting: !unassisted }
}

/// The `CATEGORY-` lines for the entry declared on [ref], in the words RAC's
/// Cabrillo specification lists (v3.4). A line with no value is dropped by the
/// Cabrillo writer.
///
/// A multi-operator entry writes no CATEGORY-ASSISTED: those categories use
/// spotting "without special identification" (Category Notes 4).
export function cabrilloCategories(ref: Record<string, JSONValue> | undefined): [string, string | undefined][] {
  const entry = declaredEntry(ref)
  if (entry === undefined) return []
  if (entry === 'CHECKLOG') return [['CATEGORY-OPERATOR', 'CHECKLOG']]

  const single = SINGLE_OP_CLASSES.includes(entry)
  const power = ANY_POWER_CLASSES.includes(entry)
    ? POWER_CLASSES.find((option) => option === str(ref?.power).toUpperCase())
    : entry.split('-')[1]
  const mode = scoredMode(ref)

  return [
    ['CATEGORY-OPERATOR', single ? 'SINGLE-OP' : 'MULTI-OP'],
    ['CATEGORY-ASSISTED', !single ? undefined : entry.startsWith('SOA-') ? 'ASSISTED' : 'NON-ASSISTED'],
    ['CATEGORY-BAND', entry === 'SOSB' ? scoredBand(ref)?.toUpperCase() : 'ALL'],
    ['CATEGORY-MODE', mode === 'PH' ? 'SSB' : mode ?? 'MIXED'],
    ['CATEGORY-POWER', power],
    ['CATEGORY-TRANSMITTER', entry === 'MOMT' ? 'MULTI' : 'ONE'],
    ['CATEGORY-OVERLAY', isRookie(ref) ? 'ROOKIE' : undefined],
  ]
}

function isRookie(ref: Record<string, JSONValue> | undefined): boolean {
  const entry = declaredEntry(ref)
  return !!entry && SINGLE_OP_CLASSES.includes(entry) && str(ref?.overlay).toUpperCase() === 'ROOKIE'
}

/// The SOAPBOX line a rookie has to send with the date they were first
/// licensed (General Rules 6), or undefined.
export function rookieSoapbox(ref: Record<string, JSONValue> | undefined): string | undefined {
  const licensed = str(ref?.licensed).replace(/\s+/g, ' ').trim()
  return isRookie(ref) && licensed ? `First licensed in ${licensed}` : undefined
}

/// The transmitter column for each QSO line of a multi-op, single-transmitter
/// entry: "a 0 for the run transmitter and a 1 for the multiplier
/// transmitter", from the operating position each contact was logged at
/// (`our.multiIdentifier`, else `our.operatingPosition`). The positions in the
/// log are sorted — numbers in numeric order, ahead of other labels — and the
/// first is the run transmitter; a contact logged at no position is taken to
/// be from it. Nothing for any other entry, which needs no column.
export function transmitterColumns(ref: Record<string, JSONValue> | undefined, qsos: Record<string, JSONValue>[]): (qso: Record<string, JSONValue>) => string[] {
  if (!declaredEntry(ref)?.startsWith('MOST-')) return () => []
  const written = qsos.filter((qso) => qso.band !== 'event' && qso.deleted !== true)
  const [run] = [...new Set(written.map(positionOf).filter((label) => label))].sort(byPosition)
  return (qso) => {
    const label = positionOf(qso)
    return [label && label !== run ? '1' : '0']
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
