// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// AUSParks — Australia's own park program, on the air from 0000 UTC on
// 1 January 2027. Rules: https://ausparks.com/rules.php.
//
// Ten contacts qualify a park, over as many visits as it takes (rules §7).
// Hunters upload nothing: their credit comes from the activator's log, so
// there is no hunter export.
//
// AUSParks publishes no API. Its spots reach the app through ParksnPeaks,
// which carries them as class `AUSP` (`ham2k-parksnpeaks`), so this extension
// registers no `spots` of its own.

import {
  activityExportHook,
  activityScorer,
  contestScorer,
  defineExtension,
  referenceActivity,
} from "@ham2k/extension-sdk"
import type { DataFileDefinition, HookContext, RefTransform } from "@ham2k/extension-sdk"
import { locationToGrid6 } from "@ham2k/lib-geo-tools"

import { tFor } from "./i18n.ts"
import { onePerContact } from "./scoring.ts"

import manifest from "../manifest.json" with { type: "json" }

const HUNTING_TYPE = 'ausparks'
const ACTIVATION_TYPE = 'ausparksActivation'

/// `AUS-0133`. The directory numbers its parks past 9,200 already, so a fifth
/// digit is accepted before it is needed. POTA's Australian parks are `AU-`,
/// and are not these.
export const REFERENCE_REGEX = /^AUS-[0-9]{4,5}$/i

/// Live-typing reformatting: "0133" and "AUS0133" both become "AUS-0133". The
/// separator is captured and replayed, so a second reference after a comma is
/// shaped the same way.
export const TRANSFORMS: RefTransform[] = [
  { pattern: '(^|,\\s*)(\\d\\d+)', replacement: '${1}AUS-${2}', flags: 'gi' },
  // A run of spaces between two references becomes ", ".
  { pattern: '(AUS-\\d{4,}) +(?=[A-Z0-9])', replacement: '${1}, ', flags: 'gi' },
  { pattern: '(?<![A-Z0-9])AUS(\\d+)', replacement: 'AUS-${1}', flags: 'gi' },
  { pattern: '[^A-Z0-9\\-, ]', replacement: '', flags: 'gi' },
]

/// Ten contacts, accrued across visits rather than per day. A repeat is a
/// duplicate on the same band, mode and UTC day, the only definition AUSParks
/// gives (rules §13, for park-to-park credit). There, a station that moved to
/// another park is new again; whether it also counts again toward the ten is
/// not said, so it earns the park-to-park credit alone. Told nine, an operator
/// works one more; told ten too early, they go home.
const AUSPARKS_SCORING = {
  label: 'AUSParks',
  icon: manifest.icon,
  activationType: ACTIVATION_TYPE,
  huntingType: HUNTING_TYPE,
  qsosToActivate: 10,
  allowsMultipleReferences: true,
  uniquePer: ['band', 'mode', 'day', 'ref'] as const,
  freshRefRescuesActivation: false,
  activates: 'once' as const,
  refNoun: (ctx: HookContext) => tFor(ctx)('park'),
  refNounPlural: (ctx: HookContext) => tFor(ctx)('parksPlural'),
  p2pLabel: 'P2P',
}

const { refHandler, activityHook, adifFieldsHook, adifImportHook } = referenceActivity({
  key: 'ausparks',
  label: 'AUSParks',
  activationType: ACTIVATION_TYPE,
  huntingType: HUNTING_TYPE,
  referenceRegex: REFERENCE_REGEX,
  icon: manifest.icon,
  color: manifest.accentColor,
  placeholder: 'AUS-0001',
  transforms: TRANSFORMS,
  tFor,
  linkUrl: (reference: string) => `https://ausparks.com/park.php?ref=${encodeURIComponent(reference)}`,
  // The upload instructions are behind a member login, so the program name is
  // the one other loggers write, not one AUSParks has published.
  adifProgram: 'AUSPARKS',
  // A park-to-park contact credits each park worked, so each gets a record.
  splitRecordsPerHuntedRef: true,
  // Protected areas overlap: a wilderness area inside a national park, an
  // aquatic reserve beside a nature reserve.
  allowsMultiple: AUSPARKS_SCORING.allowsMultipleReferences,
})

const REQUIRED_COLUMNS = ['reference_code', 'name', 'latitude', 'longitude']

/// The directory page's own "Download CSV", which without filters is every
/// active park. The list is AUSParks' to distribute, so each device downloads
/// it from them and none of it ships in the bundle.
const ausparksDataFile: DataFileDefinition = {
  key: `${manifest.key}-all-parks`,
  name: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('dataFileName'),
  description: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('dataFileDescription'),
  url: 'https://ausparks.com/parks.php?download=csv',
  // A new program still correcting its directory.
  maxAgeInDays: 7,
  fetchType: 'csv',
  category: 'ausparks',
  csvOptions: { hasHeaders: true, delimiter: ',' },
  csvToLookupEntry: (row: Record<string, string> | string[]) => {
    const r = row as Record<string, string>
    // Thrown rather than skipped: a page of HTML, or a renamed column, would
    // import as an empty or unplaced list and replace the good one. The app
    // keeps what it has when a mapper throws. A row cut short, with no last
    // column either, is only that row's problem.
    const missing = REQUIRED_COLUMNS.filter((column) => r[column] === undefined)
    if (missing.includes('reference_code') || (missing.length > 0 && r.status !== undefined)) {
      throw new Error(`AUSParks answered with something other than its park list (no ${missing.join(', ')})`)
    }
    const ref = (r.reference_code ?? '').trim().toUpperCase()
    if (!REFERENCE_REGEX.test(ref)) return null
    // For historical lookup only. The download leaves them out today. Named
    // rather than "anything but Active", which a reworded status would turn
    // into an empty list.
    if (/^(retired|suspended)$/i.test((r.status ?? '').trim())) return null

    // Over a hundred parks have no coordinates yet. They stay in the list,
    // findable by name and reference, and are left out of the nearby ones.
    const parsedLat = Number.parseFloat(r.latitude ?? '')
    const parsedLon = Number.parseFloat(r.longitude ?? '')
    const located = !Number.isNaN(parsedLat) && !Number.isNaN(parsedLon)
    const lat = located ? parsedLat : undefined
    const lon = located ? parsedLon : undefined

    const name = (r.name ?? '').trim() || ref
    // The state, or `VK0` and `VK9` for Antarctica and the external
    // territories, as the directory files them.
    const state = (r.state_code ?? '').trim() || undefined

    return {
      subCategory: state,
      key: ref,
      name,
      lat,
      lon,
      flags: 1,
      data: {
        ref,
        name,
        type: (r.category ?? '').trim() || undefined,
        location: state,
        grid: lat != null && lon != null ? locationToGrid6(lat, lon) : undefined,
        lat,
        lon,
      },
    }
  },
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook(`ref:${HUNTING_TYPE}`, { hook: refHandler, key: manifest.key })
    registerHook(`ref:${ACTIVATION_TYPE}`, { hook: refHandler, key: manifest.key })
    registerHook('activity', { hook: activityHook, key: manifest.key })
    registerHook('adifFields', { hook: adifFieldsHook, key: manifest.key })
    registerHook('adifImport', { hook: adifImportHook, key: manifest.key })
    registerHook('dataFile', { hook: ausparksDataFile, key: `${manifest.key}-all-parks` })
    registerHook('scoring', {
      hook: contestScorer(onePerContact(activityScorer(AUSPARKS_SCORING), HUNTING_TYPE), {
        scope: { refTypes: [ACTIVATION_TYPE, HUNTING_TYPE], huntingRefTypes: [HUNTING_TYPE] },
      }),
      key: manifest.key,
    })
    registerHook('export', {
      hook: activityExportHook({ key: manifest.key, label: 'AUSParks', activationType: ACTIVATION_TYPE, icon: manifest.icon }),
      key: manifest.key,
    })
  },
})
