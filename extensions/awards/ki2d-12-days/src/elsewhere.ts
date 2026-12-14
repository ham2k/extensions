// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// For the operator of one of the event's stations: a line on the FYI line
// when the station's own call is spotted on another frequency in the mode
// they are working, another operator on the same call, or a busted spot.
//
// The operator's own frequency is the one in the logging fields, which
// follows the radio where there is one, else their last contact's. A spot
// of the frequency they themselves were on until a QSY stays on the board
// for a while; a spot where the operation logged a contact around or after
// its time is theirs, and says nothing.

import { fmtInteger } from "@ham2k/lib-format-tools"
import type { BoardSpot, FyiMessageParams, HookContext, JSONValue, ObserveArgs } from "@ham2k/extension-sdk"

import type { FyiHost } from "./assistant.ts"

import { modeOf } from "./activator.ts"
import { baseCallOf } from "./program.ts"
import { tFor } from "./i18n.ts"

const FYI_KEY = "spottedElsewhere"

/// How far apart, kHz, two frequencies are before they are different ones:
/// wide enough for a phone spot a couple of kHz off and an FT8 signal's
/// audio offset, narrow enough that two stations in it would be on top of
/// each other.
export const SAME_FREQUENCY_KHZ = 3
/// How old a spot can be and still be news.
export const MAX_AGE_MINUTES = 15
/// How long before a spot a contact on its frequency still makes it ours.
const OURS_BEFORE_MILLIS = 10 * 60 * 1000
/// The most frequencies the line names.
const MAX_SHOWN = 3
/// How long the line stays up unless posted again. Every spots refresh posts
/// it again while it holds, so this only takes down a line nobody is left to
/// clear: its operation closed, the assistant turned off, the runtime
/// restarted.
const FYI_SECONDS = 5 * 60

export interface Where {
  freq: number
  mode: string
}

export interface ElsewhereSpot {
  freq: number
  minutes: number
}

function whereOf(qso: Record<string, JSONValue> | undefined): Where | undefined {
  const freq = qso?.freq
  const mode = modeOf(qso?.mode)
  return typeof freq === "number" && freq > 0 && mode ? { freq, mode } : undefined
}

/// Where the operator is: the logging fields, else the last contact.
export function currentWhere(draft: Record<string, JSONValue> | undefined, qsos: Record<string, JSONValue>[]): Where | undefined {
  const fromDraft = whereOf(draft)
  if (fromDraft) return fromDraft
  const last = qsos
    .filter((qso) => qso.deleted !== true && qso.band !== "event" && typeof qso.startAtMillis === "number")
    .reduce<Record<string, JSONValue> | undefined>((latest, qso) => (!latest || (qso.startAtMillis as number) > (latest.startAtMillis as number) ? qso : latest), undefined)
  return whereOf(last)
}

/// The spots of [station] in [where]'s mode on other frequencies, newest
/// first and one per frequency, leaving out those the operation's own
/// contacts account for.
export function spotsElsewhere(station: string, where: Where, spots: BoardSpot[], qsos: Record<string, JSONValue>[], now: number): ElsewhereSpot[] {
  const near = (a: number, b: number) => Math.abs(a - b) <= SAME_FREQUENCY_KHZ
  const ours = (spot: BoardSpot) =>
    qsos.some(
      (qso) =>
        qso.deleted !== true &&
        typeof qso.freq === "number" &&
        typeof qso.startAtMillis === "number" &&
        qso.startAtMillis >= spot.spot.timeInMillis - OURS_BEFORE_MILLIS &&
        near(qso.freq, spot.freq as number) &&
        modeOf(qso.mode) === where.mode,
    )
  const found: ElsewhereSpot[] = []
  const candidates = spots
    .filter((spot) => typeof spot.freq === "number" && spot.freq > 0 && typeof spot.spot?.timeInMillis === "number")
    .filter((spot) => String(spot.their?.call ?? "").split(",").some((call) => baseCallOf({ call }) === station))
    .filter((spot) => modeOf(spot.mode) === where.mode && !near(spot.freq as number, where.freq))
    .filter((spot) => now - spot.spot.timeInMillis <= MAX_AGE_MINUTES * 60_000)
    .sort((a, b) => b.spot.timeInMillis - a.spot.timeInMillis)
  for (const spot of candidates) {
    if (found.some((other) => near(other.freq, spot.freq as number)) || ours(spot)) continue
    found.push({ freq: spot.freq as number, minutes: Math.max(0, Math.floor((now - spot.spot.timeInMillis) / 60_000)) })
  }
  return found
}

function fmtMHz(khz: number): string {
  return (khz / 1000).toFixed(Number.isInteger(khz) ? 3 : 4)
}

/// "W2R also spotted in SSB on 7.185 (4m ago), 21.300 (12m ago)".
export function messageFor(station: string, mode: string, found: ElsewhereSpot[], ctx: Pick<HookContext, "locale">): FyiMessageParams {
  const t = tFor(ctx)
  const where = found
    .slice(0, MAX_SHOWN)
    .map((spot) => t("elsewhereSpot", { freq: fmtMHz(spot.freq), formatted: fmtInteger(spot.minutes) }))
    .join(", ")
  return { key: FYI_KEY, category: "alert", icon: "radio-tower", text: t("elsewhere", { call: station, where, mode }), expiresInSeconds: FYI_SECONDS }
}

/// The line for one operation, as the assistant observes it: posted while
/// the call is spotted elsewhere, taken down once it is not.
export function elsewhereWatch(host: FyiHost) {
  // The FYI line is the app's, not an operation's: only the operation that
  // put the line up takes it down, so another open operation's call does
  // not clear it.
  let postedFor: string | undefined
  const clear = async (uuid: string) => {
    if (postedFor !== uuid) return
    postedFor = undefined
    await host.fyi.clear(FYI_KEY)
  }
  return async ({ operation, qso, clock }: ObserveArgs, ctx: HookContext, station: string | undefined) => {
    const uuid = typeof operation.uuid === "string" ? operation.uuid : ""
    if (!uuid) return
    if (!station) return await clear(uuid)
    // Without the log, the spot of a frequency just left would read as
    // someone else's.
    const qsos = await ctx.getQsos?.(uuid)
    if (!qsos) return await clear(uuid)
    const where = currentWhere(qso, qsos)
    if (!where) return await clear(uuid)
    // Every source's spots, those the operator filtered out or hid too:
    // another station on the call is news wherever it was reported.
    const spots = (await ctx.getSpots?.({ filter: "all", maxAgeMinutes: MAX_AGE_MINUTES, annotate: false })) ?? []
    const found = spotsElsewhere(station, where, spots, qsos, clock?.nowMillis ?? Date.now())
    if (found.length === 0) return await clear(uuid)
    postedFor = uuid
    await host.fyi.post(messageFor(station, where.mode, found, ctx))
  }
}
