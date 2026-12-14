// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The USI awards a chaser works toward, as one chasing program (the app's
// docs/design/claims.md): every island a contact hunted is a line of the
// checklist, on any band and in any mode. The awards are counts over that
// one list, so they are tallies of it rather than programs of their own:
//
// - the Honor Roll, 100 islands with both fresh and salt water among them,
//   then 300, 500, 750, 1000, 1250 and 1500 of any mix (50 to start,
//   outside North America);
// - Worked All States Islands, an island in each of the 50 states;
// - W-ten, ten islands in one state.
//
// USI takes any confirmation, on the honor system: LoTW, eQSL, Club Log, a
// paper card, an email. So any QSL the contact received confirms its line.

import { parseCallsign } from "@ham2k/lib-callsigns"
import { fmtInteger } from "@ham2k/lib-format-tools"
import { entityForCall } from "@ham2k/extension-sdk"
import type { ChasingHook, ClaimSlot, ClaimsTally, HookContext, JSONValue, QsoClaim } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { STATES, parseDesignation, tableDesignation, waterOf } from "./islands.ts"
import type { IslandType } from "./islands.ts"

/// The credits key is the program's key, which is the extension's.
export const PROGRAM_KEY = "ham2k-usi"

/// Raise it whenever the same contacts would claim something different —
/// including a new island table, whose letters change which line a contact
/// with a bare number fills.
export const PROGRAM_VERSION = 1

export const HONOR_ROLL_LEVELS = [100, 300, 500, 750, 1000, 1250, 1500]
export const DX_HONOR_ROLL_START = 50
export const W_TEN = 10

function obj(value: JSONValue | undefined): Record<string, JSONValue> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {}
}

/// Hunter credit goes to the operator's call without its portable prefix or
/// suffix: KI2D, KI2D/P and VE2/KI2D chase one checklist.
function holderFor(call: string): string {
  const trimmed = call.trim().toUpperCase()
  return parseCallsign(trimmed).baseCall || trimmed
}

/// USI's own credit verifies; any QSL the contact received confirms.
function levelOf(qso: Record<string, JSONValue>): Pick<QsoClaim, "level" | "by"> {
  const credit = obj(obj(qso.credits)[PROGRAM_KEY])
  if (credit.level === "verified") return { level: "verified", by: typeof credit.by === "string" ? credit.by : "usi" }
  for (const [source, value] of Object.entries(obj(qso.qsl))) {
    if (obj(value).received === true) return { level: "confirmed", by: source }
  }
  return { level: "worked" }
}

export function claimsForQso(qso: Record<string, JSONValue>, huntingType: string): QsoClaim[] {
  if (qso.band === "event" || qso.deleted === true) return []
  const ourCall = obj(qso.our).call
  if (typeof ourCall !== "string" || !ourCall.trim()) return []
  const level = levelOf(qso)
  const islands = new Map<string, string | undefined>()
  for (const ref of (Array.isArray(qso.refs) ? qso.refs : []).map(obj)) {
    if (ref.type !== huntingType) continue
    // A reference that is no designation was flagged when it was entered,
    // and claims nothing.
    const island = parseDesignation(typeof ref.ref === "string" ? ref.ref : undefined)
    if (!island) continue
    // One island typed two ways (`NY11`, `NY011R`) is one line of the checklist.
    const line = tableDesignation(island.number)
    const name = typeof ref.name === "string" && ref.name ? ref.name : islands.get(line)
    islands.set(line, name)
  }
  const holder = holderFor(ourCall)
  return [...islands].map(([ref, name]) => ({ holder, ref, band: null, mode: null, ...level, ...(name ? { label: name } : {}) }))
}

interface Progress {
  islands: number
  confirmed: number
  fresh: number
  salt: number
  states: Map<string, { worked: number; confirmed: number }>
}

function progressOf(slots: ClaimSlot[]): Progress {
  const progress: Progress = { islands: 0, confirmed: 0, fresh: 0, salt: 0, states: new Map() }
  for (const slot of slots) {
    if (slot.band !== null || slot.mode !== null) continue
    const island = parseDesignation(slot.ref)
    if (!island) continue
    const confirmed = slot.level !== "worked"
    progress.islands++
    if (confirmed) progress.confirmed++
    const water = waterOf(island.type as IslandType | undefined)
    if (water === "fresh" && confirmed) progress.fresh++
    if (water === "salt" && confirmed) progress.salt++
    const state = progress.states.get(island.state) ?? { worked: 0, confirmed: 0 }
    state.worked++
    if (confirmed) state.confirmed++
    progress.states.set(island.state, state)
  }
  return progress
}

/// The level of the Honor Roll whose islands must include fresh and salt
/// water; the DX start and the levels above it take any mix.
export const HONOR_ROLL_MIXED_LEVEL = 100

/// The Honor Roll level reached and the next one, by confirmed islands.
export function honorRoll(confirmed: number, fresh: number, salt: number, dx: boolean): { reached?: number; next?: number } {
  const levels = dx ? [DX_HONOR_ROLL_START, ...HONOR_ROLL_LEVELS] : HONOR_ROLL_LEVELS
  const mixed = fresh > 0 && salt > 0
  let reached: number | undefined
  for (const level of levels) {
    if (confirmed >= level && (mixed || level !== HONOR_ROLL_MIXED_LEVEL)) reached = level
  }
  const next = levels.find((level) => level > (reached ?? 0))
  return { reached, next }
}

function summarizeClaims({ holder, slots }: { holder: string; slots: ClaimSlot[] }, ctx: HookContext): Record<string, ClaimsTally> {
  const t = tFor(ctx)
  const progress = progressOf(slots)
  const dx = entityForCall(holder).continent !== undefined && entityForCall(holder).continent !== "NA"
  const { reached, next } = honorRoll(progress.confirmed, progress.fresh, progress.salt, dx)

  const lines: string[] = []
  if (reached) lines.push(t("honorRollReached", { level: fmtInteger(reached) }))
  if (next) lines.push(t("honorRollNext", { confirmed: fmtInteger(progress.confirmed), level: fmtInteger(next) }))
  if ((progress.fresh === 0 || progress.salt === 0) && (reached ?? 0) < HONOR_ROLL_MIXED_LEVEL) {
    lines.push(t("honorRollWater", { fresh: fmtInteger(progress.fresh), salt: fmtInteger(progress.salt) }))
  }

  const states = [...progress.states].filter(([state]) => STATES.has(state))
  const statesWorked = states.length
  const statesConfirmed = states.filter(([, counts]) => counts.confirmed > 0).length
  const missing = [...STATES].filter((state) => !progress.states.get(state)?.confirmed).sort()

  // W-ten: the states with ten confirmed islands, and the closest ones short of it.
  const tens = states.filter(([, counts]) => counts.confirmed >= W_TEN).map(([state]) => state).sort()
  const closest = states
    .filter(([, counts]) => counts.confirmed < W_TEN && counts.worked > 0)
    .sort(([a, x], [b, y]) => y.confirmed - x.confirmed || y.worked - x.worked || a.localeCompare(b))
    .slice(0, 3)

  return {
    islands: {
      key: "islands",
      icon: "island",
      label: progress.islands === 1 ? t("oneIsland") : t("manyIslands", { formatted: fmtInteger(progress.islands) }),
      summary: progress.confirmed === 1 ? t("oneConfirmed") : t("manyConfirmed", { formatted: fmtInteger(progress.confirmed) }),
      total: progress.islands,
      confirmed: progress.confirmed,
      ...(lines.length ? { longSummary: lines.join("\n\n") } : {}),
    },
    wasi: {
      key: "wasi",
      icon: "star",
      label: t("wasiStates", { formatted: fmtInteger(statesWorked) }),
      summary: statesConfirmed === 1 ? t("oneConfirmed") : t("manyConfirmed", { formatted: fmtInteger(statesConfirmed) }),
      total: statesWorked,
      confirmed: statesConfirmed,
      ...(missing.length > 0 && missing.length <= 10 ? { longSummary: t("wasiMissing", { states: missing.join(", ") }) } : {}),
    },
    wten: {
      key: "wten",
      icon: "numeric-10-box-outline",
      label: tens.length === 1 ? t("wtenOneState") : t("wtenManyStates", { formatted: fmtInteger(tens.length) }),
      summary: tens.length > 0
        ? tens.join(", ")
        : closest.length > 0
          ? t("wtenClosest", { state: closest[0][0], confirmed: fmtInteger(closest[0][1].confirmed) })
          : "",
      total: tens.length,
      ...(closest.length > 0
        ? { longSummary: closest.map(([state, counts]) => t("wtenState", { state, confirmed: fmtInteger(counts.confirmed), worked: fmtInteger(counts.worked) })).join("\n\n") }
        : {}),
    },
  }
}

export function usiProgram(huntingType: string, color: string): ChasingHook {
  return {
    program: {
      label: "USI",
      refLabel: "USI Island",
      icon: "island",
      color,
      version: PROGRAM_VERSION,
      editions: "lifetime",
    },
    // A contact without a uuid has no key to answer under, and is left out.
    claimsForQsos: ({ qsos }) =>
      Object.fromEntries(qsos.filter((qso) => typeof qso.uuid === "string" && qso.uuid).map((qso) => [qso.uuid as string, claimsForQso(qso, huntingType)])),
    holdersFor: ({ station }) => (typeof station.call === "string" && station.call.trim() ? [holderFor(station.call)] : []),
    summarizeClaims,
  }
}
