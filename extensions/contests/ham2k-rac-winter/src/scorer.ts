// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// RAC Canada Winter Contest scoring, per the 2026 rules
// (rac.ca/canadawinter):
//   * 160, 80, 40, 20, 15, 10, 6 and 2m, CW and phone. Everyone works
//     everyone, "once on each of the two modes, on each of the eight contest
//     bands".
//   * QSO points: 10 for a station in Canada or a VEØ, 20 for one of the RAC
//     official stations, 2 for a station outside Canada — the same for every
//     entrant and on every band.
//   * Multipliers: Canada's 10 provinces and 3 territories, each once per
//     band and per mode. Only a station that sends one counts for one, so a
//     VEØ is no multiplier.
//   * Final score = the sum of QSO points × the sum of multipliers. A log that
//     worked no Canadian station is "granted a multiplier count of 1".
//   * A single-band entry scores only its band, a CW or phone entry only its
//     mode (see entry.ts).

import { bandBreakdown } from "@ham2k/lib-contest-summary"
import { fmtInteger } from "@ham2k/lib-format-tools"
import type { ContestScorer, JSONValue, QsoScoreVerdict } from "@ham2k/extension-sdk"
import { contestArithmetic, contestScorer, contestSummary } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { BANDS, MODE_GROUPS, modeGroupOf, needsBothModes, scoredBand, scoredMode } from "./entry.ts"
import type { ModeGroup } from "./entry.ts"
import { isRacStation, kindOf, normalizeProvince, normalizeSerial } from "./exchange.ts"
import { likelyProvince } from "./history.ts"
import { TYPE } from "./type.ts"

export type RACWinterScoresheet = {
  /// `call|band|mode` slots already worked.
  worked: Record<string, true>
  /// Every multiplier, keyed `band|mode|ON`, with its contact count.
  mults: Record<string, number>
  bands: Record<string, { qsos: number; points: number }>
  modes: Record<ModeGroup, number>
  qsos: number
  points: number
  /// Contacts with RAC official stations.
  racQsos: number
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/// The QSO points for a contact with [call].
export function pointsFor(call: string): number {
  if (isRacStation(call)) return 20
  return kindOf(call) === 'dx' ? 2 : 10
}

export const RACWinterScorer: ContestScorer<RACWinterScoresheet> = {
  startScoresheet(): RACWinterScoresheet {
    return { worked: {}, mults: {}, bands: {}, modes: { CW: 0, PH: 0 }, qsos: 0, points: 0, racQsos: 0 }
  },

  // Mutates and returns the given scoresheet — see ContestScorer.scoreQso.
  scoreQso({ scoresheet, qso, ref }) {
    const sheet = scoresheet
    const their = (qso.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).trim().toUpperCase()
    if (!call) return { scoresheet: sheet, score: { value: 0 } }

    const band = str(qso.band)
    const group = modeGroupOf(qso.mode)
    if (!group || group !== (scoredMode(ref) ?? group)) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidMode'] } }
    }
    if (!(BANDS as readonly string[]).includes(band) || band !== (scoredBand(ref) ?? band)) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidBand'] } }
    }

    const slot = `${call}|${band}|${group}`
    if (sheet.worked[slot]) {
      return { scoresheet: sheet, score: { value: 0, dupe: true, alerts: ['duplicate'] } }
    }
    // From here on the dupe test has run and passed, which the verdict says
    // with `dupe: false`: core's own call+band+mode rule would split USB from
    // LSB.
    const points = pointsFor(call)
    const tally = sheet.bands[band] ?? { qsos: 0, points: 0 }
    sheet.worked[slot] = true
    sheet.bands[band] = { qsos: tally.qsos + 1, points: tally.points + points }
    sheet.modes[group] += 1
    sheet.qsos += 1
    sheet.points += points
    const score: QsoScoreVerdict = { value: points, band, dupe: false }
    if (isRacStation(call)) {
      sheet.racQsos += 1
      // Marks the station on the spots board: worth twice any other.
      score.icon = 'leaf-maple'
    }

    // What they sent. PRESENCE of the field decides, not truthiness: the core
    // writes `theirLocation: ''` for a province the operator deliberately
    // emptied and drops the key when none was entered, and only the second is
    // guessed.
    const canadian = kindOf(call) === 'canada'
    const field = canadian ? 'theirLocation' : 'theirSerial'
    const contestRef = ((qso.refs as Record<string, JSONValue>[] | undefined) ?? []).find((r) => r?.type === TYPE)
    const typed = contestRef && field in contestRef ? String(contestRef[field] ?? '').trim() : undefined
    const exchange = canadian
      ? (typed !== undefined ? normalizeProvince(typed) : likelyProvince(their))
      : normalizeSerial(typed)

    if (canadian && exchange) {
      const mult = `${band}|${group}|${exchange}`
      if (sheet.mults[mult] === undefined) score.notices = ['newMult']
      sheet.mults[mult] = (sheet.mults[mult] ?? 0) + 1
    }
    if (!exchange) {
      // Not copied yet holds the contact back, named by its field, while the
      // station is still there to ask; one that is no province or serial still
      // scores its points, but is a multiplier going unclaimed — and a typo
      // the operator can still fix, if told.
      if (typed) score.alerts = ['invalidExchange']
      else score.incomplete = [`${TYPE}/${field}`]
    }
    return { scoresheet: sheet, score }
  },

  /// The contest's tally for the whole operation.
  summarizeScore({ scoresheet, ref, scope }, ctx) {
    const t = tFor(ctx)
    const worked = Object.keys(scoresheet.mults)
    // "A multiplier of zero (0) would not create a valid calculation of a
    // final score", so a log with contacts and no province gets one.
    const granted = scoresheet.qsos > 0 && worked.length === 0
    const mults = granted ? 1 : worked.length
    const total = scoresheet.points * mults
    // The short summary carries the multipliers beside the score: `×45: 1,234`.
    const summary = `×${fmtInteger(mults)}: ${fmtInteger(total)}`
    // The QSO list's day header shows only the tallies a day carries; the
    // contest is one UTC day, so the day's score is the contest's.
    if (scope === 'day') return { [TYPE]: { key: TYPE, for: 'day', icon: 'leaf-maple', total, summary } }

    /// The provinces worked on [band], by mode: `CW: BC, ON`.
    const provinces = (band: string) => MODE_GROUPS.map((group) => {
      const prefix = `${band}|${group}|`
      const codes = worked.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)).sort()
      return codes.length ? `${t(`modeGroup_${group}`)}: ${codes.join(', ')}` : ''
    }).filter((part) => part)

    const only = scoredBand(ref)
    const oneModeOnly = scoresheet.qsos > 0 && MODE_GROUPS.some((group) => scoresheet.modes[group] === 0)
    const tallies = contestSummary(
      {
        key: TYPE,
        scope,
        icon: 'leaf-maple',
        title: contestTitle(),
        total,
        arithmetic: contestArithmetic(
          {
            qsos: scoresheet.qsos,
            points: scoresheet.points,
            mults,
            more: [
              ...(scoresheet.racQsos > 0 ? [t(scoresheet.racQsos === 1 ? 'racOne' : 'racMany', { formatted: fmtInteger(scoresheet.racQsos) })] : []),
              ...(granted ? [t('multiplierGranted')] : []),
              ...(oneModeOnly && needsBothModes(ref) ? [t('bothModesNeeded')] : []),
            ],
          },
          ctx,
        ),
        detail: bandBreakdown(
          Object.entries(scoresheet.bands).map(([band, tally]) => ({
            band,
            ...tally,
            mults: worked.filter((key) => key.startsWith(`${band}|`)).length,
            more: provinces(band),
          })),
          ctx,
          { bands: only ? [only] : [...BANDS] },
        ),
        extra: { points: scoresheet.points, mults, qsos: scoresheet.qsos, racQsos: scoresheet.racQsos },
      },
      ctx,
    )
    if (tallies[TYPE]) tallies[TYPE].summary = summary
    return tallies
  },
}

/// The scorer as the app runs it.
export function scoringHook() {
  return contestScorer(RACWinterScorer, { scope: { refTypes: [TYPE] } })
}

/// "RAC Winter" — the name the operation's title gives the contest, which its
/// summary repeats.
export function contestTitle(): string {
  return 'RAC Winter'
}
