// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// When the 9A DX Contest runs, and how close it is.
//
// COMPUTED, not published in a data file: the rules state the date as a RULE
// — "the 3rd full weekend in December, from 1400 UTC Saturday to 1359 UTC
// Sunday" — so it is right for every year. Same approach as `arrl-160`.

const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

/// The Saturday of the third full weekend of December. A month's first
/// Saturday always has its Sunday in the same month, so the third full
/// weekend is simply the third Saturday.
function contestSaturday(year: number): number {
  const firstDay = new Date(Date.UTC(year, 11, 1)).getUTCDay()
  return Date.UTC(year, 11, 1 + ((6 - firstDay + 7) % 7) + 14)
}

/// The start — 1400 UTC on that Saturday.
export function startOfContest(year: number): number {
  return contestSaturday(year) + 14 * HOUR
}

/// The end — 24 hours later, as an EXCLUSIVE bound: "1359 UTC Sunday" runs to
/// the instant 1400 begins.
export function endOfContest(year: number): number {
  return startOfContest(year) + DAY
}

/// Whether [millis] falls in the night bonus: "QSOs made between 23:00 UTC on
/// Saturday and 05:00 UTC on Sunday" earn 2 points more each. Read off the
/// contact's own UTC day and hour, so it needs no year.
export function isNightBonus(millis: number | undefined): boolean {
  if (typeof millis !== 'number' || !Number.isFinite(millis)) return false
  const at = new Date(millis)
  const day = at.getUTCDay()
  const hour = at.getUTCHours()
  return (day === 6 && hour >= 23) || (day === 0 && hour < 5)
}

/// How long a finished running is still offered — long enough to log it
/// after the weekend, short enough that the search reads as "what is coming".
const GRACE_DAYS = 3

/// The YEAR whose running is the next one. Rolls once the running is
/// [GRACE_DAYS] past.
export function nextRunningYear(nowMillis: number): number {
  const year = new Date(nowMillis).getUTCFullYear()
  return endOfContest(year) < nowMillis - GRACE_DAYS * DAY ? year + 1 : year
}

/// `2026-12-19` — the Saturday [year]'s running starts. Written out rather
/// than localized, the same form the QSO parties use: these are the sponsor's
/// UTC dates, and an operator checks them against the rules.
export function contestDate(year: number): string {
  const at = new Date(startOfContest(year))
  const pad = (value: number) => `${value}`.padStart(2, '0')
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`
}

/// Days until the next running, negative while it is on.
export function daysUntilContest(nowMillis: number): number {
  return Math.ceil((startOfContest(nextRunningYear(nowMillis)) - nowMillis) / DAY)
}

/// Whether the contest is on the air right now.
export function isContestOn(nowMillis: number): boolean {
  const year = new Date(nowMillis).getUTCFullYear()
  return nowMillis >= startOfContest(year) && nowMillis < endOfContest(year)
}

/// Relevance for the next running. This only ORDERS the suggestion list. A
/// running in its grace days ranks below every upcoming contest, as in `cqww`.
export function relevanceFor(nowMillis: number): number {
  if (isContestOn(nowMillis)) return 1
  const days = daysUntilContest(nowMillis)
  if (days <= 0) return 0.05
  return 1 / (1 + days / 60)
}
