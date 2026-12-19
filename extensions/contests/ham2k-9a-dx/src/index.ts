// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// 9A DX Contest — new here; app-polo never had it.
//
// Twenty-four hours of CW and SSB on the third full weekend of December, run
// by the Croatian Amateur Radio Association (HRS). Everyone works everyone.
// The exchange is asymmetric: a 9A station sends a report and its
// licence-plate area ("county"), anyone else a report and their ITU zone. So
// what is copied is a county from a 9A station and a zone from any other, and
// the field shown follows the call. Counties, zones and countries all
// multiply, per band and per mode (see scorer.ts).

import { exportTypeDefinition } from "@ham2k/extension-sdk"
import { qsonToCabrillo } from "@ham2k/lib-qson-cabrillo"
import { rulesNotes, withRules } from "@ham2k/lib-contest-rules"
import { cabrilloClub, cabrilloOperators, clubField } from "@ham2k/lib-contest-station"
import { knownYear, runningForOperation, yearField, yearly } from "@ham2k/lib-event-year"
import { needsGuess, stampedExchange } from "@ham2k/lib-contest-exchange"
import { adifForExport, defineExtension, exportFilename, host, startMillisOf } from "@ham2k/extension-sdk"
import type {
  ActivitySuggestion,
  DataFileDefinition,
  ExportOption,
  ExportOptionsRequest,
  ExportRequest,
  ExportResult,
  HookContext,
  JSONValue,
  LoggingControlDescriptor,
  Ref,
  RefLink,
  SuggestArgs,
} from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { contestDate, relevanceFor, startOfContest } from "./schedule.ts"
import { contestTitle, scoringHook } from "./scorer.ts"
import { TYPE } from "./type.ts"
import { COUNTIES } from "./counties.ts"
import { asTyped, callInfo, is9A, normalizeCounty, normalizeZone, ourExchange, weAre9A } from "./exchange.ts"
import { HISTORY_URL, loadHistory, parseHistory, removeHistory, suggestedCounty, suggestedZone } from "./history.ts"
import { BANDS, ENTRY_CLASSES, OVERLAY_CLASSES, cabrilloCategories, contestRules, transmitterColumns, twoBandSoapbox } from "./entry.ts"
import { keyerSets } from "./keyer.ts"

import manifest from "../manifest.json" with { type: "json" }

/// The CONTEST line and ADIF CONTEST_ID. The rules name none; this is the
/// name Super Check History files the contest under.
const CONTEST_ID = '9A-DX'

const RULES_URL = 'https://9adx-contest.com/rules.php'

/// The year [operation] runs the contest in: the running its log begins
/// nearest, or for an empty log the one nearest today. Stored on the ref,
/// never re-derived from today, which would move a past operation's label to
/// the next running whenever its setup was saved.
async function yearFor(operation: Record<string, JSONValue> | undefined, ctx: HookContext): Promise<number> {
  const running = await runningForOperation(operation, ctx, yearly(startOfContest))
  return running?.year ?? new Date().getUTCFullYear()
}

/// What a search has to contain to offer the contest. Matched as "does the
/// alias contain what was typed", so "9a" or "croatia" finds it.
const ALIASES = ['9A DX', '9ADX', '9A DX CONTEST', 'CROATIAN DX', 'CROATIA DX', 'CROATIA', 'CROATIAN']

/// Every county as a selectable option, with its name — what the operator
/// searches. Built once: the list is static.
const COUNTY_OPTIONS = Object.keys(COUNTIES)
  .sort()
  .map((code) => ({ code, name: COUNTIES[code] }))

function refOfType(container: Record<string, JSONValue>, type: string): Record<string, JSONValue> | undefined {
  return (((container.refs as Record<string, JSONValue>[] | undefined) ?? [])).find((r) => r?.type === type)
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

function theirCall(qso: Record<string, JSONValue>): string {
  return str(((qso.their as Record<string, JSONValue>) ?? {}).call).trim()
}

/// The zone the country file gives [call], to seed a new setup with; none
/// for a 9A call, which sends a county.
function zoneForCall(call: string): string {
  return call && !is9A(call) ? normalizeZone(callInfo(call).ituZone) : ''
}

/// What they sent after the report, as received on [qso]: a 9A station's
/// county, anyone else's zone, each as typed. Never the other one: a part
/// left on the contact from before its call was corrected is not what that
/// station sent.
function theirExchange(qso: Record<string, JSONValue>): string {
  const ref = refOfType(qso, TYPE)
  return is9A(theirCall(qso)) ? asTyped(ref?.theirCounty, normalizeCounty) : asTyped(ref?.theirZone, normalizeZone)
}

/// The operator's name and email from their profile, for the Cabrillo header.
/// Both optional and free-form in the profile, so each may be ''. A host that
/// cannot answer costs these lines, never the log itself.
async function profileDetails(): Promise<{ name: string; email: string }> {
  try {
    const settings = (await host.getSettings()) as Record<string, JSONValue> | undefined
    const line = (value: JSONValue | undefined) => str(value).replace(/\s+/g, ' ').trim()
    return { name: line(settings?.operatorName), email: line(settings?.operatorEmail) }
  } catch (e) {
    console.warn(`[${TYPE}] profile settings unavailable, exporting without name and email:`, e)
    return { name: '', email: '' }
  }
}

function select(key: string, label: string, options: { value: string; label: string }[], t: (key: string) => string, visibleWhen?: { field: string; equals: JSONValue }) {
  return {
    type: 'field' as const,
    fieldType: 'select' as const,
    key,
    label,
    value: '',
    options: [{ value: '', label: t('notDeclared') }, ...options],
    ...(visibleWhen ? { visibleWhen } : {}),
  }
}

const ActivityHook = {
  /// Offered in the activity search by NAME and by NEARNESS.
  ///
  /// Nothing is offered to an operation that already runs the contest: the
  /// picker's duplicate guard only fires for a suggestion with a `ref`, so a
  /// tapped suggestion would REPLACE the configured ref and lose its setup.
  async suggest({ operation, callsign, searchTerm }: SuggestArgs, ctx: HookContext): Promise<ActivitySuggestion[]> {
    if (refOfType(operation ?? {}, TYPE)) return []
    const t = tFor(ctx)
    const term = (searchTerm ?? '').trim().toUpperCase()
    if (term && !ALIASES.some((alias) => alias.includes(term))) return []

    const now = Date.now()
    // The running this operation is for, kept on the ref so that its label
    // never follows the calendar to a later year.
    const year = await yearFor(operation, ctx)
    // Our call, or the station default before the operation has one. With
    // neither, the side is left unsaved, to be inferred from the call once
    // there is one.
    const call = (str(operation?.stationCall) || str(callsign)).trim().toUpperCase()
    const zone = zoneForCall(call)
    return [withRules({
      type: TYPE,
      // A suggestion is persisted VERBATIM and never runs through
      // `decorateRef`, so everything the operation row reads has to be here,
      // and the labels must match what `decorateRef` composes.
      program: 'Contest',
      year,
      name: `${t('activityDescription')} • ${contestDate(year)}`,
      label: `${contestTitle()} ${year}`,
      shortLabel: contestTitle(),
      relevance: relevanceFor(now),
      // What setup would seed, so a contest added from the search and never
      // set up keys the same exchange it scores and exports.
      ...(call ? { stationType: is9A(call) ? '9a' : 'dx' } : {}),
      ...(zone ? { zone } : {}),
    }, contestRules(undefined))]
  },

  async operationControls(
    args: { operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    const t = tFor(ctx)
    const bandOptions = BANDS.map((band) => ({ value: band, label: band }))
    return [
      {
        key: `${TYPE}/setup`,
        label: t('activityLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: {
          kind: 'form',
          refType: TYPE,
          form: {
            title: t('setupLabel'),
            elements: [
              // Which year's running, from the log: how an operation stored
              // without a year, or with the wrong one, is put right.
              yearField(ctx, await yearFor(args.operation, ctx), refOfType(args.operation, TYPE)?.year),
              {
                type: 'field',
                fieldType: 'radio',
                key: 'stationType',
                label: t('stationTypeLabel'),
                // Seeds a new setup from our own callsign; the operator only
                // has to touch it when operating from somewhere unexpected.
                value: weAre9A(args.operation) ? '9a' : 'dx',
                options: [
                  { value: '9a', label: t('stationType9a') },
                  { value: 'dx', label: t('stationTypeDx') },
                ],
              },
              select('county', t('ourCountyLabel'), COUNTY_OPTIONS.map(({ code, name }) => ({ value: code, label: `${code} ${name}` })), t, { field: 'stationType', equals: '9a' }),
              {
                type: 'field',
                fieldType: 'text',
                key: 'zone',
                label: t('ourZoneLabel'),
                placeholder: t('ourZonePlaceholder'),
                value: zoneForCall(str(args.operation.stationCall)),
                visibleWhen: { field: 'stationType', equals: 'dx' },
              },
              select('entry', t('entryLabel'), ENTRY_CLASSES.map((value) => ({ value, label: t(`entry_${value}`) })), t),
              select('band', t('bandLabel'), bandOptions, t, { field: 'entry', equals: ['SOSB', 'SO2B'] }),
              select('band2', t('band2Label'), bandOptions, t, { field: 'entry', equals: 'SO2B' }),
              { type: 'markdown', text: t('twoBandRule'), visibleWhen: { field: 'entry', equals: 'SO2B' } },
              select('overlay', t('overlayLabel'), OVERLAY_CLASSES.map((value) => ({ value, label: t(`overlay_${value}`) })), t),
              // What the rules allow, following the entry above.
              ...rulesNotes(ctx, 'entry', ENTRY_CLASSES, contestRules),
              await clubField(ctx, TYPE),
            ],
          },
        },
      },
    ]
  },

  /// Their county from a 9A station, their ITU zone from anyone else: the
  /// field follows the call.
  async loggingControls(
    args: { operation: Record<string, JSONValue>; qso?: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    // Off-contest, contribute nothing. The core already refuses a primary field
    // to an activity the operation isn't running; this saves the work.
    if (!refOfType(args.operation, TYPE)) return []

    const t = tFor(ctx)
    const call = theirCall(args.qso ?? {})
    if (call && is9A(call)) {
      // The county this station sent before, written in as a guess: the core
      // fills a field with it only while the field is empty or still holds an
      // earlier guess, so what the operator copies always stands.
      const suggested = await suggestedCounty(ctx, args.operation, args.qso)
      return [{
        key: `${TYPE}/theirCounty`,
        label: t('countyLabel'),
        shortLabel: t('countyLabelShort'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: {
          kind: 'options',
          refType: TYPE,
          field: 'theirCounty',
          options: COUNTY_OPTIONS,
          ...(suggested ? { preferredCodes: [suggested], suggestedValue: suggested } : {}),
          uppercase: true,
          minCharsForSuggestions: 1,
          chars: { min: 2, ideal: 3, max: 3 },
        },
      }] as LoggingControlDescriptor[]
    }

    const suggested = await suggestedZone(ctx, args.operation, args.qso)
    return [{
      key: `${TYPE}/theirZone`,
      label: t('zoneLabel'),
      shortLabel: t('zoneLabelShort'),
      icon: manifest.icon,
      color: manifest.accentColor,
      order: 10,
      input: {
        kind: 'text',
        refType: TYPE,
        field: 'theirZone',
        numeric: true,
        maxLength: 2,
        // Only ever the guessed zone for THIS callsign — never a format hint,
        // which reads as a real value at a glance.
        placeholder: suggested || undefined,
        suggestedValue: suggested || undefined,
      },
    }] as LoggingControlDescriptor[]
  },

  /// Records what they sent, and mirrors it into `their.exchange`, where the
  /// QSO row and a plain ADIF export read it.
  ///
  /// When the operator typed no zone, the guessed one is written onto the ref
  /// as DATA OF RECORD, as in `cqww`: the scorer falls back to the same value,
  /// so without this a contact could earn a zone multiplier and export a dash.
  /// A county is never guessed into the log: it is offered while logging, and
  /// what the operator copies is what is kept.
  async processQsoBeforeSave(
    args: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<Record<string, JSONValue> | null> {
    if (!refOfType(args.operation, TYPE)) return null
    const call = theirCall(args.qso)
    if (!call) return null
    const croatian = is9A(call)
    const qsoRef = refOfType(args.qso, TYPE)
    const guess = !croatian && needsGuess(qsoRef, ['theirZone']) ? await suggestedZone(ctx, args.operation, args.qso) : ''

    return stampedExchange(TYPE, qsoRef, {
      theirCounty: croatian ? { read: (value) => asTyped(value, normalizeCounty), stamp: false } : { read: () => '' },
      theirZone: croatian ? { read: () => '' } : { read: (value) => asTyped(value, normalizeZone), guess: () => guess },
    }, ({ theirCounty, theirZone }) => theirCounty || theirZone)
  },
}

const RefHandler = {
  async validateRef({ ref }: { ref: Ref }, _ctx: HookContext) {
    return { valid: true, normalized: (ref.ref ?? '').trim() }
  },

  async decorateRef({ ref }: { ref: Ref }, ctx: HookContext): Promise<Ref> {
    const t = tFor(ctx)
    const r = ref as Record<string, JSONValue>
    // What we send, by the side setup says we're on — as `ourExchange` and the
    // keyer read it. No call here, so a ref with no side set shows whichever
    // it holds.
    const side = str(r.stationType)
    const county = asTyped(r.county, normalizeCounty)
    const zone = asTyped(r.zone, normalizeZone)
    const sent = side === '9a' ? county : side === 'dx' ? zone : county || zone
    // The operation's own year, never today's running: this runs again on
    // every setup saved. A ref that names none stays without one, rather than
    // storing a guess that would then read as the operator's answer; its setup
    // form offers the year its log says.
    const year = knownYear(r)
    const decorated = { ...ref, year, program: 'Contest', label: year ? `${contestTitle()} ${year}` : contestTitle(), shortLabel: contestTitle(), name: sent || t('notConfigured') }
    return withRules(decorated, contestRules(r.entry))
  },

  /// "9A1AA for 9A DX" with "ZG" or "Zone 8" beneath it: what we send is the
  /// one thing an operator re-reads constantly during a contest. A bare zone
  /// number says nothing on its own; a county's two letters do.
  async suggestOperationTitle({ ref, operation }: { ref: Ref; operation: Record<string, JSONValue> }, ctx: HookContext) {
    const r = ref as Record<string, JSONValue>
    const sent = ourExchange(operation ?? {}, r)
    if (!sent) return { for: contestTitle(), subtitle: undefined }
    return { for: contestTitle(), subtitle: weAre9A(operation ?? {}, r) ? sent : `${tFor(ctx)('zoneLabelShort')} ${sent}` }
  },

  /// The contest's published rules.
  async linkForRef(_args: { ref: Ref }, _ctx: HookContext): Promise<RefLink | null> {
    return { url: RULES_URL, label: '9A DX Contest' }
  },
}

const AdifFieldsHook = {
  async fieldsForOneQSO(
    { qso, operation }: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<{ name: string; value: string }[]> {
    const opRef = refOfType(operation, TYPE)
    if (!opRef) return []
    const fields: { name: string; value: string }[] = [{ name: 'CONTEST_ID', value: CONTEST_ID }]
    const add = (name: string, value: string) => {
      if (value) fields.push({ name, value })
    }
    add('STX_STRING', ourExchange(operation, opRef))
    add('SRX_STRING', theirExchange(qso))
    return fields
  },
}

function filenameFor(
  operation: Record<string, JSONValue>,
  qsos: Record<string, JSONValue>[],
  extension: string,
  compact?: boolean,
): string {
  return exportFilename({
    stationCall: operation.stationCall,
    activity: CONTEST_ID,
    startAtMillis: startMillisOf(operation, qsos),
    extension,
    compact,
  })
}

/// The report as sent or received: whatever was logged, else 599 on CW and
/// 59 on SSB.
function reportFor(qso: Record<string, JSONValue>, side: 'our' | 'their'): string {
  const sideData = (qso[side] as Record<string, JSONValue>) ?? {}
  return str(sideData.sent) || (str(qso.mode) === 'CW' ? '599' : '59')
}

const ExportHook = {
  async getExportTypes() {
    return [exportTypeDefinition(TYPE, 'adif', manifest.shortName), exportTypeDefinition(TYPE, 'cabrillo', manifest.shortName)]
  },

  async suggestExportOptions(args: ExportOptionsRequest, ctx: HookContext): Promise<ExportOption[]> {
    if (!refOfType(args.operation, TYPE)) return []
    const t = tFor(ctx)
    const named = (extension: string) => filenameFor(args.operation, args.qsos ?? [], extension, args.compactFilenames)
    return [
      {
        exportType: `${TYPE}-adif`,
        templateData: { activity: CONTEST_ID },
        format: 'adif',
        label: t('adifExport', { contest: manifest.shortName }),
        filename: named('adi'),
        selectedByDefault: true,
        refType: TYPE,
      },
      {
        exportType: `${TYPE}-cabrillo`,
        templateData: { activity: CONTEST_ID },
        format: 'cabrillo',
        label: t('cabrilloExport', { contest: manifest.shortName }),
        filename: named('log'),
        selectedByDefault: true,
        refType: TYPE,
      },
    ]
  },

  async generateExport(args: ExportRequest, _ctx: HookContext): Promise<ExportResult> {
    // Only the two exportTypes `suggestExportOptions` above offers. A hook that
    // answers for an exportType it never offered makes the ADIF delegation
    // recurse into itself.
    if (args.exportType !== `${TYPE}-cabrillo` && args.exportType !== `${TYPE}-adif`) {
      return { filename: '', mimeType: '', content: '' }
    }

    const operation = args.operation
    const opRef = refOfType(operation, TYPE)
    const ourCall = str(operation.stationCall)

    if (args.exportType === `${TYPE}-cabrillo`) {
      const profile = await profileDetails()
      const sent = ourExchange(operation, opRef)
      const transmitter = transmitterColumns(opRef, args.qsos)
      const content = qsonToCabrillo(args.qsos, {
        headers: [
          ['CONTEST', CONTEST_ID],
          ['CALLSIGN', ourCall],
          ['OPERATORS', cabrilloOperators(operation, args.qsos)],
          ...cabrilloCategories(opRef),
          ['GRID-LOCATOR', str(operation.grid)],
          ['CLUB', await cabrilloClub(opRef, TYPE)],
          ['NAME', profile.name],
          ['EMAIL', profile.email],
          ['SOAPBOX', twoBandSoapbox(opRef)],
        ],
        // After freq, mode, date and time, each side's call, report and
        // exchange: `QSO: 14025 CW 2026-12-19 1400 DL1ABC 599 28 9A1AA 599 ZG`,
        // and a multi-op entry's transmitter last.
        qsoParts: (qso) => [
          ourCall || '-',
          reportFor(qso, 'our'),
          sent || '-',
          theirCall(qso) || '-',
          reportFor(qso, 'their'),
          theirExchange(qso) || '-',
          ...transmitter(qso),
        ],
      })
      return {
        filename: filenameFor(operation, args.qsos, 'log', args.compactFilenames),
        mimeType: 'text/plain',
        content,
      }
    }

    const content = await adifForExport({
      operation: args.operation,
      qsos: args.qsos,
      segments: args.segments,
      includePrivateData: args.includePrivateData,
      includeLookupData: args.includeLookupData,
      exportSettings: args.exportSettings,
      exportData: args.exportData,
      exportTitle: args.exportTitle,
      // This file is the CONTEST's log, so the core exporter asks this
      // extension's `adifFields` hook and no other's.
      mainHandler: manifest.key,
    })
    return {
      filename: filenameFor(operation, args.qsos, 'adi', args.compactFilenames),
      mimeType: 'text/plain',
      content,
    }
  },
}

/// Super Check History's call history file. Kept a week: the site rebuilds
/// its files twice a week, and a stale copy only costs a suggestion.
const historyDataFile: DataFileDefinition = {
  key: `${manifest.key}-history`,
  name: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('historyFileName'),
  description: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('historyFileDescription'),
  url: HISTORY_URL,
  maxAgeInDays: 7,
  fetchType: 'raw',
  category: TYPE,
  rawToJSONData: async ({ body }) => parseHistory(body),
  onLoadRawData: (data) => loadHistory(data),
  onRemoveRawData: async () => removeHistory(),
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook('dataFile', { hook: historyDataFile, key: historyDataFile.key })
    registerHook('activity', { hook: ActivityHook, key: manifest.key })
    registerHook(`ref:${TYPE}`, { hook: RefHandler, key: manifest.key })
    registerHook('adifFields', { hook: AdifFieldsHook, key: manifest.key })
    registerHook('export', { hook: ExportHook, key: manifest.key })
    registerHook('scoring', { hook: scoringHook(), key: manifest.key })
    registerHook('keyerSets', { hook: keyerSets, key: manifest.key })
  },
})
