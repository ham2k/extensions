// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// 9A DX Contest scoring, per the rules (9adx-contest.com/rules.php, October
// 2026, and the Croatian text at hamradio.hr/9a-dx-contest, which settles
// what the English leaves open):
//   * 160, 80, 40, 20, 15 and 10m, CW and SSB. Everyone works everyone.
//   * QSO points, from a 9A station: 1 for another 9A station on any band;
//     Europe 4 on 160/80m and 2 above; outside Europe 10 on 160/80m, 8 on 40m
//     and 6 above.
//   * From anyone else: a 9A station 10 on 160/80/40m and 6 above; another
//     continent 6 and 3; their own continent, own country included, 2 and 1.
//   * The night bonus: "2 points are added for each QSO" made between 23:00
//     UTC Saturday and 05:00 UTC Sunday, for everyone.
//   * Multipliers, for 9A and DX stations alike and each "separately per band
//     and per mode": the 34 Croatian counties, the ITU zones and the countries
//     of the DXCC and WAE lists. A 9A station sends a county rather than a
//     zone, so it counts for its county and for 9A, and for no zone.
//   * A station counts once per band and per mode, as the multipliers do.
//   * Final score = the sum of QSO points × the sum of multipliers.
//   * A single-band entry scores only its band, a two-band entry its two, a
//     CW or SSB entry only its mode (see entry.ts).

import { bandBreakdown } from "@ham2k/lib-contest-summary"
import { fmtInteger } from "@ham2k/lib-format-tools"
import type { ContestScorer, JSONValue, QsoScoreVerdict } from "@ham2k/extension-sdk"
import { contestArithmetic, contestScorer, contestSummary } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { BANDS, scoredBands, scoredMode, twoBandsMissLowBand } from "./entry.ts"
import { continentOf, countryOf, guessedZone, is9A, normalizeCounty, normalizeZone, weAre9A } from "./exchange.ts"
import { isNightBonus } from "./schedule.ts"
import { TYPE } from "./type.ts"

export type ModeGroup = 'CW' | 'SSB'

/// The contest's two modes; any other is no contest contact.
export function modeGroupOf(mode: string): ModeGroup | undefined {
  const upper = mode.toUpperCase()
  if (upper === 'CW') return 'CW'
  if (upper === 'SSB' || upper === 'USB' || upper === 'LSB') return 'SSB'
  return undefined
}

export type NineADXScoresheet = {
  /// `call|band|mode` slots already worked.
  worked: Record<string, true>
  /// Every multiplier, keyed `band|mode|K:ZG` (county), `band|mode|Z:28`
  /// (zone) or `band|mode|C:DL` (country), with its contact count.
  mults: Record<string, number>
  bands: Record<string, number>
  bandPoints: Record<string, number>
  qsos: number
  points: number
  /// Contacts that earned the night bonus.
  bonusQsos: number
  /// Resolved once: every point is relative to which side we are on and
  /// which continent we're on.
  weAre9A: boolean
  ourContinent: string
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

const LOW_BANDS_9A = ['160m', '80m']
const LOW_BANDS_DX = ['160m', '80m', '40m']

/// The QSO points for one contact, before the night bonus.
export function pointsFor(args: { weAre9A: boolean; theyAre9A: boolean; ourContinent: string; theirContinent: string; band: string }): number {
  const { band } = args
  if (args.weAre9A) {
    if (args.theyAre9A) return 1
    if (args.theirContinent === 'EU') return LOW_BANDS_9A.includes(band) ? 4 : 2
    if (LOW_BANDS_9A.includes(band)) return 10
    return band === '40m' ? 8 : 6
  }
  const low = LOW_BANDS_DX.includes(band)
  if (args.theyAre9A) return low ? 10 : 6
  if (args.ourContinent && args.ourContinent === args.theirContinent) return low ? 2 : 1
  return low ? 6 : 3
}

export const NineADXScorer: ContestScorer<NineADXScoresheet> = {
  startScoresheet({ operation, ref }): NineADXScoresheet {
    return {
      worked: {}, mults: {}, bands: {}, bandPoints: {},
      qsos: 0, points: 0, bonusQsos: 0,
      weAre9A: weAre9A(operation, ref),
      ourContinent: continentOf(str(operation.stationCall)),
    }
  },

  // Mutates and returns the given scoresheet — see ContestScorer.scoreQso.
  scoreQso({ scoresheet, qso, ref }) {
    const sheet = scoresheet
    const their = (qso.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).trim().toUpperCase()
    if (!call) return { scoresheet: sheet, score: { value: 0 } }

    const band = str(qso.band)
    const group = modeGroupOf(str(qso.mode))
    const onlyMode = scoredMode(ref)
    if (!group || (onlyMode && group !== onlyMode)) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidMode'] } }
    }
    if (!(BANDS as readonly string[]).includes(band) || !(scoredBands(ref) ?? [band]).includes(band)) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidBand'] } }
    }

    const slot = `${call}|${band}|${group}`
    if (sheet.worked[slot]) {
      return { scoresheet: sheet, score: { value: 0, dupe: true, alerts: ['duplicate'] } }
    }
    // From here on the dupe test has run and passed, which the verdict says
    // with `dupe: false`: core's own call+band+mode rule would split USB from
    // LSB.
    const theyAre9A = is9A(call)
    const bonus = isNightBonus(typeof qso.startAtMillis === 'number' ? qso.startAtMillis : undefined)
    const points = pointsFor({
      weAre9A: sheet.weAre9A,
      theyAre9A,
      ourContinent: sheet.ourContinent,
      theirContinent: continentOf(call),
      band,
    }) + (bonus ? 2 : 0)

    sheet.worked[slot] = true
    sheet.qsos += 1
    sheet.points += points
    if (bonus) sheet.bonusQsos += 1
    sheet.bands[band] = (sheet.bands[band] ?? 0) + 1
    sheet.bandPoints[band] = (sheet.bandPoints[band] ?? 0) + points
    const score: QsoScoreVerdict = { value: points, band, dupe: false }

    // What they sent. PRESENCE of the field decides, not truthiness: the core
    // writes `theirZone: ''` for a zone the operator deliberately emptied and
    // drops the key when none was entered, and only the second is guessed.
    const contestRef = ((qso.refs as Record<string, JSONValue>[] | undefined) ?? []).find((r) => r?.type === TYPE)
    const field = theyAre9A ? 'theirCounty' : 'theirZone'
    const typed = contestRef && field in contestRef ? String(contestRef[field] ?? '').trim() : undefined
    const exchange = theyAre9A ? normalizeCounty(typed) : (typed !== undefined ? normalizeZone(typed) : guessedZone(their))

    const mults = [
      exchange ? `${band}|${group}|${theyAre9A ? 'K' : 'Z'}:${exchange}` : '',
      countryOf(call) ? `${band}|${group}|C:${countryOf(call)}` : '',
    ]
    let newMult = false
    for (const mult of mults) {
      if (!mult) continue
      if (sheet.mults[mult] === undefined) newMult = true
      sheet.mults[mult] = (sheet.mults[mult] ?? 0) + 1
    }
    if (newMult) score.notices = ['newMult']

    if (!exchange) {
      // Not copied yet holds the contact back, named by its field, while the
      // station is still there to ask; one that is no county or zone still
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
    const keys = Object.keys(scoresheet.mults)
    const count = (kind: string) => keys.filter((key) => key.includes(`|${kind}:`)).length
    const counties = count('K')
    const zones = count('Z')
    const countries = count('C')
    const mults = keys.length
    const total = scoresheet.points * mults
    // The short summary carries the multipliers beside the score: `×45: 1,234`.
    const summary = `×${fmtInteger(mults)}: ${fmtInteger(total)}`
    // A day is summarized with the sheet as it stands at the day's end, so
    // the QSO list's day header shows the score so far.
    if (scope === 'day') return { [TYPE]: { key: TYPE, for: 'day', icon: 'earth', total, summary } }
    const part = (n: number, one: string, many: string) => (n === 1 ? t(one) : n > 1 ? t(many, { formatted: fmtInteger(n) }) : '')
    const tallies = contestSummary(
      {
        key: TYPE,
        scope,
        icon: 'earth',
        title: contestTitle(ref),
        total,
        arithmetic: contestArithmetic(
          {
            qsos: scoresheet.qsos,
            points: scoresheet.points,
            mults,
            multParts: [
              part(counties, 'countyOne', 'countyMany'),
              part(zones, 'zoneOne', 'zoneMany'),
              part(countries, 'countryOne', 'countryMany'),
            ].filter((p) => p),
            more: [
              ...(scoresheet.bonusQsos > 0 ? [t('nightBonus', { formatted: fmtInteger(scoresheet.bonusQsos * 2) })] : []),
              ...(twoBandsMissLowBand(ref, scoresheet.ourContinent) ? [t('twoBandRuleBroken')] : []),
            ],
          },
          ctx,
        ),
        detail: bandBreakdown(
          Object.entries(scoresheet.bands).map(([band, qsos]) => ({
            band,
            qsos,
            points: scoresheet.bandPoints[band] ?? 0,
            mults: keys.filter((key) => key.startsWith(`${band}|`)).length,
          })),
          ctx,
          { bands: scoredBands(ref) ?? [...BANDS] },
        ),
        extra: { points: scoresheet.points, mults, counties, zones, countries, qsos: scoresheet.qsos, bonusQsos: scoresheet.bonusQsos },
      },
      ctx,
    )
    if (tallies[TYPE]) tallies[TYPE].summary = summary
    return tallies
  },
}

/// The scorer as the app runs it.
export function scoringHook() {
  return contestScorer(NineADXScorer, { scope: { refTypes: [TYPE] } })
}

/// "9A DX" — the name the operation's title gives the contest, which its
/// summary repeats.
export function contestTitle(_ref?: Record<string, JSONValue>): string {
  return '9A DX'
}
