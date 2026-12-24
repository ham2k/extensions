// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// When the RAC Canada Winter Contest runs, and how close it is.
//
// ANNOUNCED, not computed: the rules give each year's date outright and state
// no rule it follows, beyond late December. Each new one goes in [ANNOUNCED],
// and into the manifest's `relevance.dates` with it.

import { sameDayEachYear } from "@ham2k/lib-event-year"

const DAY = 24 * 60 * 60 * 1000

/// Each running's start by year, 0000 UTC. "Sunday, December 27, 2026 –
/// 00:00:00 UTC to 23:59:59 UTC" (2026 rules, Contest Periods).
export const ANNOUNCED: Record<number, number> = {
  2026: Date.UTC(2026, 11, 27),
}

/// The start of [year]'s running: the date RAC announced, or the 2026 one's
/// day in a year whose date isn't listed. Close enough to say which running a
/// log belongs to and to rank the search, and never shown (see
/// [contestDate]).
export function startOfContest(year: number): number {
  return ANNOUNCED[year] ?? sameDayEachYear(ANNOUNCED[2026])(year)
}

/// The end — 24 hours later, as an EXCLUSIVE bound.
export function endOfContest(year: number): number {
  return startOfContest(year) + DAY
}

/// How long a finished running is still offered — long enough to log it
/// afterwards, short enough that the search reads as "what is coming".
const GRACE_DAYS = 3

/// The YEAR whose running is the next one. Rolls once the running is
/// [GRACE_DAYS] past.
export function nextRunningYear(nowMillis: number): number {
  // A running's grace days can reach into January, so last year's counts too.
  const year = new Date(nowMillis).getUTCFullYear()
  return [year - 1, year].find((candidate) => endOfContest(candidate) >= nowMillis - GRACE_DAYS * DAY) ?? year + 1
}

/// `2026-12-27` — the UTC day [year]'s running is on, or only `2027` for one
/// whose date isn't listed.
export function contestDate(year: number): string {
  const start = ANNOUNCED[year]
  return start === undefined ? `${year}` : new Date(start).toISOString().slice(0, 10)
}

/// Whether the contest is on the air right now, by its announced date.
export function isContestOn(nowMillis: number): boolean {
  const year = new Date(nowMillis).getUTCFullYear()
  return year in ANNOUNCED && nowMillis >= startOfContest(year) && nowMillis < endOfContest(year)
}

/// Relevance for the next running. This only ORDERS the suggestion list. A
/// running in its grace days ranks below every upcoming contest, as in `cqww`.
export function relevanceFor(nowMillis: number): number {
  if (isContestOn(nowMillis)) return 1
  const days = Math.ceil((startOfContest(nextRunningYear(nowMillis)) - nowMillis) / DAY)
  if (days <= 0) return 0.05
  return 1 / (1 + days / 60)
}
