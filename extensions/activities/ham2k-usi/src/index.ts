// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// USI, the US Islands Awards Program (usislands.org): operating from islands
// in US states and territories, and chasing those who do.
//
// An island already qualified is activated by any contact made from it; one
// not yet qualified takes 15, which the program's Qualification Manager then
// numbers. USI keeps no record of activations and has no spot feed, so this
// has neither a log upload nor spots: what it adds is the island list, the
// activation, the hunted islands in each contact, and the awards a chaser
// works toward (./chasing.ts).
//
// Designations are keyed on the island's number; the letter that says lake,
// shore or river comes from USI's list (./islands.ts), so `NY11` and `NY011R`
// are the same island and are stored as `NY011R`.

import {
  activityExportHook,
  activityScorer,
  contestScorer,
  defineExtension,
  host,
  huntingExportHook,
  referenceActivity,
} from "@ham2k/extension-sdk"
import type { DataFileDefinition, HookContext, Ref } from "@ham2k/extension-sdk"

import { usiProgram } from "./chasing.ts"
import { tFor } from "./i18n.ts"
import { REFERENCE_REGEX, flatListEntry, parseDesignation, qsosToActivate } from "./islands.ts"

import manifest from "../manifest.json" with { type: "json" }

const HUNTING_TYPE = "usIslands"
const ACTIVATION_TYPE = "usIslandsActivation"
const CATEGORY = "usi"

/// What the controls accept while the operator types: any case, a dash or a
/// space, a number without its zeros. Every handler stores the designation
/// `parseDesignation` makes of it.
const TYPED_REGEX = /^[A-Z]{2}[\s-]*\d{1,3}\s*[LSR]?$/i

const USI_SCORING = {
  label: "USI",
  icon: manifest.icon,
  activationType: ACTIVATION_TYPE,
  huntingType: HUNTING_TYPE,
  qsosToActivate,
  // An island in two states has two numbers, and both are activated at once.
  allowsMultipleReferences: true,
  uniquePer: ["band", "mode"] as const,
  activates: "once" as const,
  refNoun: (ctx: HookContext) => tFor(ctx)("island"),
  refNounPlural: (ctx: HookContext) => tFor(ctx)("islandsPlural"),
  p2pLabel: (ctx: HookContext) => tFor(ctx)("i2i"),
}

const base = referenceActivity({
  key: "usIslands",
  label: "USI",
  activationType: ACTIVATION_TYPE,
  huntingType: HUNTING_TYPE,
  referenceRegex: TYPED_REGEX,
  icon: manifest.icon,
  color: manifest.accentColor,
  placeholder: "NY011R",
  category: CATEGORY,
  transforms: [{ pattern: "[^A-Z0-9, ]", replacement: "", flags: "gi" }],
  tFor,
  splitRecordsPerHuntedRef: false,
  adifProgram: "USI",
  allowsMultiple: USI_SCORING.allowsMultipleReferences,
})

type RefHandler = {
  validateRef: (args: { ref: Ref }, ctx: HookContext) => Promise<{ valid: boolean; normalized: string }>
  decorateRef: (args: { ref: Ref }, ctx: HookContext) => Promise<Ref>
}
const baseRefHandler = base.refHandler as RefHandler
const baseActivityHook = base.activityHook as Record<string, any>

/// The designation USI's list stores for what was typed. The island table
/// bundled here may predate the island's qualification, so the downloaded
/// list is asked too: the number as typed or put right, then with each
/// letter, and the first it knows is the one stored.
async function canonicalRef(typed: string): Promise<string> {
  const island = parseDesignation(typed)
  if (!island) return typed.toUpperCase().trim()
  const candidates = [...new Set([island.ref, island.number, `${island.number}L`, `${island.number}S`, `${island.number}R`])]
  for (const candidate of candidates) {
    try {
      if (await host.dbLookupSelectOne(CATEGORY, candidate)) return candidate
    } catch (e) {
      // A missing row answers null; this is the lookup itself failing. The
      // island table's answer stands.
      host.log(`${manifest.key}: island lookup failed for ${candidate}: ${e}`)
      break
    }
  }
  return island.ref
}

const refHandler = {
  ...baseRefHandler,
  async validateRef({ ref }: { ref: Ref }, _ctx: HookContext) {
    const island = parseDesignation(ref.ref)
    return island ? { valid: REFERENCE_REGEX.test(island.ref), normalized: island.ref } : { valid: false, normalized: String(ref.ref ?? "").toUpperCase().trim() }
  },
  async decorateRef({ ref }: { ref: Ref }, ctx: HookContext) {
    const island = parseDesignation(ref.ref)
    if (!island) return baseRefHandler.decorateRef({ ref }, ctx)
    return baseRefHandler.decorateRef({ ref: { ...ref, ref: await canonicalRef(island.ref) } }, ctx)
  },
}

const activityHook = {
  ...baseActivityHook,
  // A designation typed short (`ny5`) is searched for as USI writes it.
  async suggest(args: Record<string, any>, ctx: HookContext) {
    const island = args.searchTerm ? parseDesignation(args.searchTerm) : undefined
    return baseActivityHook.suggest(island ? { ...args, searchTerm: island.ref } : args, ctx)
  },
}

const usiDataFile: DataFileDefinition = {
  key: `${manifest.key}-islands`,
  name: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)("dataFileName"),
  description: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)("dataFileDescription"),
  url: "https://usislands.org/files/USI%20Flat%20List.txt",
  maxAgeInDays: 30,
  fetchType: "csv",
  encoding: "latin1",
  category: CATEGORY,
  csvOptions: { hasHeaders: false, delimiter: "=" },
  csvToLookupEntry: flatListEntry,
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook(`ref:${HUNTING_TYPE}`, { hook: refHandler, key: manifest.key })
    registerHook(`ref:${ACTIVATION_TYPE}`, { hook: refHandler, key: manifest.key })
    registerHook("activity", { hook: activityHook, key: manifest.key })
    registerHook("adifFields", { hook: base.adifFieldsHook, key: manifest.key })
    registerHook("adifImport", { hook: base.adifImportHook, key: manifest.key })
    registerHook("dataFile", { hook: usiDataFile, key: `${manifest.key}-islands` })
    registerHook("chasing", { hook: usiProgram(HUNTING_TYPE, manifest.accentColor), key: manifest.key })
    registerHook("scoring", {
      hook: contestScorer(activityScorer(USI_SCORING), {
        scope: { refTypes: [ACTIVATION_TYPE, HUNTING_TYPE], huntingRefTypes: [HUNTING_TYPE] },
      }),
      key: manifest.key,
    })
    registerHook("export", {
      hook: activityExportHook({ key: manifest.key, label: "USI", activationType: ACTIVATION_TYPE, icon: manifest.icon }),
      key: manifest.key,
    })
    registerHook("export", {
      hook: huntingExportHook({ key: manifest.key, label: "USI", huntingType: HUNTING_TYPE, activationType: ACTIVATION_TYPE, icon: manifest.icon, color: manifest.accentColor }),
      key: `${manifest.key}-hunter`,
    })
  },
})
