// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Winter Field Day scoring.
//
// DUPLICATED with `fd`, on purpose. The two contests are near-identical —
// same exchange, same points table, same dupe rule, same three-way section
// tally — and a factory would say so in one place. Each extension standing
// alone, readable and movable without reaching into a sibling, is worth more
// here than not repeating it.
//
// What actually differs from ARRL Field Day, and why a shared version would
// have had to be parameterised on all of it anyway:
//   - class is `1H`..`9O` — Home, Indoor, Mobile, Outdoor, no `PC` prefix
//   - the multiplier is the objectives met, each with its OWN weight, and the
//     list of them changes from one running to the next
//   - there are no bonus points; the objectives ARE the bonus
//   - the WSJT modes are not allowed
//   - satellite contacts earn no QSO credit
//
// The rules: https://winterfieldday.org/sop.php

import { contestArithmetic, contestSummary } from "@ham2k/extension-sdk"
import type { ContestScorer, HookContext, JSONValue, QsoScoreVerdict } from "@ham2k/extension-sdk"
import { fmtInteger } from "@ham2k/lib-format-tools"
import { bandBreakdown, sectionsChecklist } from "@ham2k/lib-contest-summary"
import { superModeForMode } from "@ham2k/lib-operation-data"

import { ARRL_SECTIONS, RAC_SECTIONS, WFD_SECTION_ROWS } from "./sections.ts"
import { runningYear } from "./schedule.ts"
import { tFor } from "./i18n.ts"

/// The ref type an operation stores. It is data in the operator's log, so it
/// stays what the app's own built-in wrote there whatever this package is
/// called: the manifest key names the package, `TYPE` names the activation.
export const TYPE = 'wfd'

/// The contest as the operation's title names it — and so as its score is
/// titled, so the two cannot disagree.
export function contestTitle(): string {
  return 'WFD'
}

/// `1H`, `3O`. The letter is the category — Home, Indoor, Mobile, Outdoor —
/// and unlike ARRL Field Day there is no "please copy" prefix.
export const CLASS_REGEX = /^([1-9][0-9]*)([HIMO])$/

/// Phone is worth one, everything else two.
const POINTS: Record<string, number> = { PHONE: 1, CW: 2, DATA: 2 }

/// Winter Field Day excludes the same four WARC bands as ARRL Field Day.
const INVALID_BANDS = new Set(['60m', '30m', '17m', '12m'])

/// The "WSJT modes" the rules name, with the submodes a log may carry them as
/// (`JT65B`, `JT9H FAST`, `Q65-30A`): they can't pass emergency traffic, so
/// they are not allowed. A LIST, not "whatever WSJT-X sends": its JTTY can, and
/// WFDA has said it is allowed.
const INVALID_MODES = /^(FT[248]|FST4W?|JT4[A-G]?|JT9([A-H -].*)?|JT65([A-C].*)?|Q65.*|MSK144|WSPR|ECHO)$/

/// The rules' three groups. `superModeForMode` files MCW under digital; the
/// rules file it under CW, so the two together are one contact, not two.
function modeGroup(mode: string): string {
  return mode === 'MCW' ? 'CW' : superModeForMode(mode)
}

/// Valid to receive, but not sections — they are tallied on their own.
const NON_SECTION_LOCATIONS = new Set(['MX', 'DX'])

export type WFDScoresheet = {
  /// `call|band|superMode`. The dupe rule is per band AND mode, so the same
  /// station on two bands is two contacts.
  worked: Record<string, true>
  /// Bands and modes already seen per call, so a second contact can be told it
  /// is new on one of them rather than merely refused.
  bandsByCall: Record<string, Record<string, true>>
  modesByCall: Record<string, Record<string, true>>
  qsoPoints: number
  qsoCount: number
  /// The setup as it stood while these QSOs were scored.
  ///
  /// `summarizeScore` is handed the FIRST segment's ref, so reading the
  /// multiplier there loses a mid-contest change — checking off another
  /// objective partway through is normal. Latched here instead, the way
  /// `stateparks` does it.
  multiplier: number
  /// The objectives the contacts themselves have met. Optional: a checkpoint
  /// cached before it existed has none, and reads as none until the next contact.
  earnedFromLog?: string[]
  byMode: Record<string, number>
  /// band → its contacts and points. Optional: a checkpoint cached before it
  /// existed has none, and reads as no bands until the log is rescored.
  bands?: Record<string, { qsos: number, points: number }>
  /// Three tallies because the rules count them three ways.
  /// Sections already worked, so the notice fires on news rather than on every
  /// contact — matching how newBand/newMode behave.
  sectionsSeen: Record<string, true>
  arrlSections: Record<string, number>
  racSections: Record<string, number>
  otherSections: Record<string, number>
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function refsOfType(
  container: Record<string, JSONValue> | undefined,
  type: string,
): Record<string, JSONValue>[] {
  const refs = (container?.refs as Record<string, JSONValue>[] | undefined) ?? []
  return Array.isArray(refs) ? refs.filter((r) => r?.type === type) : []
}

export function refOfType(
  container: Record<string, JSONValue> | undefined,
  type: string,
): Record<string, JSONValue> | undefined {
  const refs = (container?.refs as Record<string, JSONValue>[] | undefined) ?? []
  return Array.isArray(refs) ? refs.find((r) => r?.type === type) : undefined
}

/// The objectives of the 2027 running on, and what each adds to the
/// multiplier. In the rules' order, which is the setup form's.
const OBJECTIVES: Record<string, number> = {
  objectiveAltPower: 1,
  objectiveFullAltPower: 2,
  objectiveAwayFromHome: 3,
  objectiveMultipleAntennas: 1,
  objectiveSstvImage: 2,
  objectiveCrossBandRepeater: 3,
  objectiveWinlink: 1,
  objectiveSpecialBulletin: 1,
  objectiveSixBands: 6,
  objectiveTwelveBands: 6,
  objectiveMultipleModes: 2,
  objectiveQrp: 4,
  objectiveSixContinuousHours: 2,
}

/// The objectives up to the 2026 running, so that a log from then keeps the
/// score it was submitted with. Its alternative power asked for the station
/// alone, lights and heating excepted: what is `objectiveAltPower` still.
const OBJECTIVES_TO_2026: Record<string, number> = {
  objectiveAltPower: 1,
  objectiveAwayFromHome: 3,
  objectiveMultipleAntennas: 1,
  objectiveFmSatellite: 2,
  objectiveSsbCwSatellite: 3,
  objectiveWinlink: 1,
  objectiveSpecialBulletin: 1,
  objectiveSixBands: 6,
  objectiveTwelveBands: 6,
  objectiveMultipleModes: 2,
  objectiveQrp: 4,
  objectiveSixContinuousHours: 2,
}

/// An objective earned by meeting a harder one, since the 2027 rules:
/// "achieving this objective qualifies you for the 'Operate station equipment
/// on alternative power' objective". Claiming the harder one alone counts both.
const EARNED_BY: Record<string, string> = {
  objectiveAltPower: 'objectiveFullAltPower',
}

/// The objectives a log proves by itself, so since the 2027 running nobody has
/// to claim them. A claim of one is not read either: the setup form no longer
/// offers it, so one saved before then could never be taken back. Up to 2026
/// they stay the operator's claims, and a past score stays what it was.
const FROM_LOG = new Set(['objectiveSixBands', 'objectiveTwelveBands', 'objectiveMultipleModes'])

/// Which of those [sheet]'s contacts have met: "at least three QSOs on at least
/// six different bands", the same on twelve, whose first six count toward both,
/// and "at least one QSO on multiple modes". The sheet tallies only contacts
/// that earned credit, so a duplicate or a barred mode moves none of them.
function earnedFromLog(sheet: WFDScoresheet): string[] {
  // `other` is any frequency outside the bands the app knows, not a band.
  const bands = Object.entries(sheet.bands ?? {}).filter(([band, { qsos }]) => band !== 'other' && qsos >= 3).length
  const modes = Object.keys(POINTS).filter((mode) => sheet.byMode[mode]).length
  const earned: string[] = []
  if (bands >= 6) earned.push('objectiveSixBands')
  if (bands >= 12) earned.push('objectiveTwelveBands')
  if (modes >= 2) earned.push('objectiveMultipleModes')
  return earned
}

/// The objectives of [year]'s running and their weights, in form order. The
/// setup checklist and the multiplier both read this, so they cannot drift.
function objectivesFor(year: number): Record<string, number> {
  return year <= 2026 ? OBJECTIVES_TO_2026 : OBJECTIVES
}

/// The ones an operator claims in the setup form.
export function claimableObjectives(year: number): string[] {
  return Object.keys(objectivesFor(year)).filter((key) => year <= 2026 || !FROM_LOG.has(key))
}

/// The multiplier in [year]'s running: one for taking part, plus each
/// objective's OWN weight.
///
/// NOT one per objective. They are weighted 1 to 6, so the real maximum is 35
/// (33 up to 2026) — counting them flat reports a well-equipped station's
/// score at a fraction of the truth. An objective [ref] claims that is not
/// one of [year]'s adds nothing. [earned] are those the log has met.
function objectiveMultiplier(ref: Record<string, JSONValue> | undefined, year: number, earned: string[]): number {
  let total = 1
  const claimable = claimableObjectives(year)
  for (const [key, weight] of Object.entries(objectivesFor(year))) {
    const claimed = claimable.includes(key) && (ref?.[key] === true || (year > 2026 && ref?.[EARNED_BY[key]] === true))
    if (claimed || earned.includes(key)) total += weight
  }
  return total
}

/// Latches the multiplier as it stands: [setup]'s claims, and what the contacts
/// tallied in [sheet] so far have met.
function latchMultiplier(sheet: WFDScoresheet, setup: Record<string, JSONValue> | undefined, year: number): void {
  sheet.earnedFromLog = year <= 2026 ? [] : earnedFromLog(sheet)
  sheet.multiplier = objectiveMultiplier(setup, year, sheet.earnedFromLog)
}

export const WFDScorer: ContestScorer<WFDScoresheet> = {
  startScoresheet(): WFDScoresheet {
    return {
      worked: {},
      bandsByCall: {},
      modesByCall: {},
      qsoPoints: 0,
      qsoCount: 0,
      multiplier: 1,
      byMode: {},
      bands: {},
      sectionsSeen: {},
      arrlSections: {},
      racSections: {},
      otherSections: {},
    }
  },

  scoreQso({ scoresheet, qso, operation, ref }, _ctx) {
    const sheet = scoresheet

    // Latched per QSO from the segment-effective operation, so a setup change
    // partway through the contest counts for the QSOs after it.
    const setup = refOfType(operation, TYPE) ?? ref
    const year = runningYear(setup, qso.startAtMillis)
    latchMultiplier(sheet, setup, year)

    const their = (qso.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).toUpperCase()
    if (!call) return { scoresheet: sheet, score: { value: 0 } }

    const band = str(qso.band)
    // NOT `superModeForMode(mode) ?? 'PHONE'` — that fallback is dead, because
    // the library answers 'DATA' for an empty mode rather than nullish. A
    // mode-less QSO would score 2 instead of 1 and dupe-key as DATA, so a
    // later real SSB contact with the same station on the same band would not
    // be caught. `stateparks` and `naqp` guard it the same way.
    const mode = str(qso.mode).toUpperCase()
    const superMode = mode ? modeGroup(mode) : ''

    if (INVALID_BANDS.has(band)) {
      // An alert rather than silence: an operator who has drifted onto 30m
      // wants to know while they can still move.
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidBand'] } }
    }
    if (INVALID_MODES.test(mode)) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidMode'] } }
    }

    // QSO credit is for contacts "made directly to the receiving station", so
    // one through a satellite earns none. Nothing is recorded of it either: the
    // same station worked directly on that band and mode later still counts.
    // The `satellites` extension is what records them, so the ref it writes is
    // the signal.
    if (refsOfType(qso, 'satellite').length > 0) {
      return { scoresheet: sheet, score: { value: 0 } }
    }

    const qsoRef = refOfType(qso, TYPE)
    const section = str(qsoRef?.location).toUpperCase()
    const theirClass = str(qsoRef?.class).toUpperCase()

    const key = `${call}|${band}|${superMode}`
    if (sheet.worked[key] === true) {
      return { scoresheet: sheet, score: { value: 0, dupe: true, alerts: ['duplicate'] } }
    }

    const notices: string[] = []
    const seenBands = sheet.bandsByCall[call]
    const seenModes = sheet.modesByCall[call]
    // Only news for a station already worked — on a first contact every band is
    // a new band, which is not worth saying.
    if (seenBands && !seenBands[band]) notices.push('newBand')
    if (seenModes && !seenModes[superMode]) notices.push('newMode')

    // A stable KEY, never the section's display name. `notices` is a
    // translation-key vocabulary (the app's lib/tools/scoring_labels.dart) that falls
    // back to printing the key itself, so a name pushed through it reaches a
    // Spanish operator in English and is written into the QSO's score cache
    // that way. Every other scorer emits keys only.
    const known = ARRL_SECTIONS[section] ?? RAC_SECTIONS[section]
    const firstOfItsSection = Boolean(section) && !sheet.sectionsSeen[section]
    if (known && firstOfItsSection) notices.push('newSection')

    // An unknown or absent mode is worth the phone rate, not the data rate.
    const value = POINTS[superMode] ?? 1

    sheet.worked[key] = true
    ;(sheet.bandsByCall[call] ??= {})[band] = true
    ;(sheet.modesByCall[call] ??= {})[superMode] = true
    sheet.qsoCount += 1
    sheet.qsoPoints += value
    if (section) sheet.sectionsSeen[section] = true
    sheet.byMode[superMode] = (sheet.byMode[superMode] ?? 0) + 1
    // A contact with no band has no line to sit on; it still counts above.
    if (band) {
      sheet.bands ??= {}
      const bandTally = sheet.bands[band] ??= { qsos: 0, points: 0 }
      bandTally.qsos += 1
      bandTally.points += value
    }

    if (section) {
      if (ARRL_SECTIONS[section]) {
        sheet.arrlSections[section] = (sheet.arrlSections[section] ?? 0) + 1
      } else if (RAC_SECTIONS[section]) {
        sheet.racSections[section] = (sheet.racSections[section] ?? 0) + 1
      } else if (NON_SECTION_LOCATIONS.has(section)) {
        sheet.otherSections[section] = (sheet.otherSections[section] ?? 0) + 1
      }
    }

    // Again, now that this contact is in the tallies: it may be the one that
    // completes a band or adds a mode.
    latchMultiplier(sheet, setup, year)

    const score: QsoScoreVerdict = { value }
    if (notices.length > 0) score.notices = notices
    return { scoresheet: sheet, score }
  },

  summarizeScore({ scoresheet, scope }, ctx) {
    const t = tFor(ctx)
    // Latched during the fold, not read off `ref` — the ref handed here is the
    // FIRST segment's, which loses a mid-contest change of objectives.
    const multiplier = scoresheet.multiplier
    const points = scoresheet.qsoPoints

    return contestSummary(
      {
        // Saved postcard sections are keyed by it.
        key: 'contest',
        scope,
        icon: 'snowflake',
        title: contestTitle(),
        total: points * multiplier,
        arithmetic: contestArithmetic({ qsos: scoresheet.qsoCount, points, mults: multiplier }, ctx),
        // The checklist, then where the points came from: per band, then per
        // mode, since a CW or digital contact is worth twice a phone one. Last,
        // the objectives those bands and modes met.
        // No multipliers on the band lines — the multiplier here is the whole
        // entry's, not something worked.
        detail: [
          sectionsChecklist(
            [...Object.keys(scoresheet.arrlSections), ...Object.keys(scoresheet.racSections), ...Object.keys(scoresheet.otherSections)],
            ctx,
            WFD_SECTION_ROWS,
          ),
          bandBreakdown(Object.entries(scoresheet.bands ?? {}).map(([band, { qsos, points }]) => ({ band, qsos, points })), ctx),
          modeLine(scoresheet, t),
          earnedLine(scoresheet, t),
        ]
          .filter((block) => block)
          .join('\n\n'),
        grid: true,
      },
      ctx,
    )
  },
}

/// Field Day's modes, in the order the rules' points table lists them.
const MODE_KEYS: [string, string][] = [['CW', 'modeCW'], ['PHONE', 'modePhone'], ['DATA', 'modeData']]

/// `CW 12 · Phone 30 · Digital 4` — contacts per mode. A contact with no mode
/// is in the totals but on no mode.
function modeLine(sheet: WFDScoresheet, t: (key: string, args?: Record<string, string>) => string): string {
  return MODE_KEYS
    .filter(([mode]) => sheet.byMode[mode])
    .map(([mode, key]) => `${t(key)} ${fmtInteger(sheet.byMode[mode])}`)
    .join(' · ')
}

/// `**Earned from the log**: Six bands (×6) · Multiple modes (×2)`. The setup
/// form has no box for these, and the organizers ask for every objective met
/// when the log is submitted, so the score is where the operator reads them.
function earnedLine(sheet: WFDScoresheet, t: (key: string, args?: Record<string, string>) => string): string {
  const earned = sheet.earnedFromLog ?? []
  if (earned.length === 0) return ''
  return `**${t('earnedFromLog')}**: ${earned.map((key) => `${t(EARNED_NAMES[key])} (×${OBJECTIVES[key]})`).join(' · ')}`
}

const EARNED_NAMES: Record<string, string> = {
  objectiveSixBands: 'earnedSixBands',
  objectiveTwelveBands: 'earnedTwelveBands',
  objectiveMultipleModes: 'earnedMultipleModes',
}
