// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Ten valid CONTACTS qualify a park (rules §7), and `activityScorer` credits
// an activation once per park the other station is in (`huntedRefs.length ||
// 1`): five contacts with stations in two parks each would read as ten, and
// send the operator home at five.
//
// So the scorer runs as it is, and this caps what one contact added to each
// activated park at one. The park-to-park side keeps every park worked.

import type { ActivityScoresheet, ContestScorer, HookContext } from "@ham2k/extension-sdk"

type Tally = Record<string, number>

/// Lowers whatever [now] gained over [before] to one.
function capGains(now: Tally, before: Tally) {
  for (const key of Object.keys(now)) {
    const start = before[key] ?? 0
    if (now[key] - start > 1) now[key] = start + 1
  }
}

function copyShares(shares: Record<string, Tally>): Record<string, Tally> {
  return Object.fromEntries(Object.entries(shares).map(([ref, tally]) => [ref, { ...tally }]))
}

export function onePerContact(scorer: ContestScorer<ActivityScoresheet>, huntingType: string): ContestScorer<ActivityScoresheet> {
  return {
    startScoresheet: (args, ctx: HookContext) => scorer.startScoresheet(args, ctx),
    summarizeScore: (args, ctx: HookContext) => scorer.summarizeScore(args, ctx),

    scoreQso(args, ctx: HookContext) {
      const worked = ((args.qso.refs ?? []) as { type?: string; ref?: string }[]).filter((r) => r?.type === huntingType && r.ref)
      if (worked.length < 2) return scorer.scoreQso(args, ctx)

      // Copied first: the scorer adds to the sheet it is handed.
      const old = args.scoresheet
      const before = {
        activatedQsos: old.activatedQsos,
        dayActivatedQsos: old.dayActivatedQsos,
        activatedRefs: { ...old.activatedRefs },
        dayActivatedRefs: { ...old.dayActivatedRefs },
        operatorRefs: copyShares(old.operatorRefs),
        dayOperatorRefs: copyShares(old.dayOperatorRefs),
      }

      const { scoresheet: sheet, score } = scorer.scoreQso(args, ctx)
      const excess = sheet.activatedQsos - before.activatedQsos - 1
      if (excess <= 0) return { scoresheet: sheet, score }

      sheet.activatedQsos = before.activatedQsos + 1
      sheet.dayActivatedQsos = before.dayActivatedQsos + 1
      capGains(sheet.activatedRefs, before.activatedRefs)
      capGains(sheet.dayActivatedRefs, before.dayActivatedRefs)
      for (const ref of Object.keys(sheet.operatorRefs)) capGains(sheet.operatorRefs[ref], before.operatorRefs[ref] ?? {})
      for (const ref of Object.keys(sheet.dayOperatorRefs)) capGains(sheet.dayOperatorRefs[ref], before.dayOperatorRefs[ref] ?? {})
      return { scoresheet: sheet, score: { ...score, value: (score.value ?? 0) - excess } }
    },
  }
}
