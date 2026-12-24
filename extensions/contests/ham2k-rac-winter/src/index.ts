// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// RAC Canada Winter Contest — new here; app-polo never had it.
//
// One UTC day in late December, run by Radio Amateurs of Canada: CW and phone
// on eight bands, 160 to 2m, with everyone working everyone. A station in
// Canada sends its province or territory; a VEØ, and anyone outside Canada, a
// serial. So both halves of the exchange follow a call: ours follows ours, set
// up once (and the serial counts itself), and the field for theirs follows
// theirs, contact by contact (see exchange.ts).
//
// The rules: https://www.rac.ca/canadawinter/, "RAC Canada Winter Contest
// Rules 2026", and "RAC Cabrillo Format v3.4" beside them.

import { exportTypeDefinition } from "@ham2k/extension-sdk"
import { qsonToCabrillo } from "@ham2k/lib-qson-cabrillo"
import { rulesNotes, withRules } from "@ham2k/lib-contest-rules"
import { cabrilloClub, cabrilloOperators, clubField } from "@ham2k/lib-contest-station"
import { knownYear, runningForOperation, yearField, yearly } from "@ham2k/lib-event-year"
import { needsGuess, stampedExchange, theirStateFields, withTheirFields } from "@ham2k/lib-contest-exchange"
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
import { PROVINCES, asTyped, firstCall, normalizeProvince, normalizeSerial, sendsProvince, weSendProvince } from "./exchange.ts"
import { HISTORY_URL, likelyProvince, loadHistory, parseHistory, removeHistory, suggestedProvince } from "./history.ts"
import { ANY_POWER_CLASSES, BANDS, ENTRY_CLASSES, OVERLAY_CLASSES, POWER_CLASSES, SINGLE_OP_CLASSES, cabrilloCategories, contestRules, entryCounts, isContestQso, modeGroupOf, rookieSoapbox, transmitterColumns } from "./entry.ts"
import { cabrilloLocation, ourLocationFor, ourProvince, ourProvinceFor } from "./location.ts"
import { keyerSets } from "./keyer.ts"

import manifest from "../manifest.json" with { type: "json" }

/// The Cabrillo CONTEST line: "The contest-name must be: CANADA-DAY or
/// CANADA-WINTER".
const CABRILLO_ID = 'CANADA-WINTER'

/// ADIF's own name for the contest, from its Contest_ID enumeration.
const ADIF_ID = 'RAC-CANADA-WINTER'

const RULES_URL = 'https://www.rac.ca/canadawinter/'

/// The year [operation] runs the contest in: the running its log begins
/// nearest, or for an empty log the one nearest today. Stored on the ref,
/// never re-derived from today, which would move a past operation's label to
/// the next running whenever its setup was saved.
async function yearFor(operation: Record<string, JSONValue> | undefined, ctx: HookContext): Promise<number> {
  const running = await runningForOperation(operation, ctx, yearly(startOfContest))
  return running?.year ?? new Date().getUTCFullYear()
}

/// What a search has to contain to offer the contest. Matched as "does the
/// alias contain what was typed", so "rac" or "canada" finds it.
const ALIASES = ['RAC WINTER CONTEST', 'RAC CANADA WINTER CONTEST', 'CANADA WINTER CONTEST', 'CANADIAN WINTER CONTEST']

/// Every province and territory as a selectable option, with its name — what
/// the operator searches.
const PROVINCE_OPTIONS = Object.entries(PROVINCES).map(([code, name]) => ({ code, name }))

function refOfType(container: Record<string, JSONValue>, type: string): Record<string, JSONValue> | undefined {
  return (((container.refs as Record<string, JSONValue>[] | undefined) ?? [])).find((r) => r?.type === type)
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

function theirCall(qso: Record<string, JSONValue>): string {
  return str(((qso.their as Record<string, JSONValue>) ?? {}).call).trim()
}

/// What we send after the report on [qso]: our province from Canada, else the
/// serial the contact was logged with.
function ourExchange(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined, qso?: Record<string, JSONValue>): string {
  if (weSendProvince(operation, ref)) return ourProvince(operation, ref)
  return normalizeSerial(qso && refOfType(qso, TYPE)?.ourSerial)
}

/// What they sent after the report, as received on [qso]: a Canadian station's
/// province, anyone else's serial, each as typed. Never the other one: a part
/// left on the contact from before its call was corrected is not what that
/// station sent.
///
/// A province never entered, on a contact logged before the operation ran the
/// contest, is the likely one, as the scorer has it: the log sent has to show
/// the multiplier the score claims.
function theirExchange(qso: Record<string, JSONValue>): string {
  const ref = refOfType(qso, TYPE)
  if (!sendsProvince(theirCall(qso))) return asTyped(ref?.theirSerial, normalizeSerial)
  if (ref && 'theirLocation' in ref) return asTyped(ref.theirLocation, normalizeProvince)
  return likelyProvince((qso.their as Record<string, JSONValue>) ?? {})
}

/// The operator's section, from their profile. STICKY ON FAILURE, as in
/// `arrl-ss`: the form re-applies a field's `value` when a re-fetched
/// definition disagrees with the previous one, so a host that answers once and
/// then cannot must not blank a field in front of the operator.
let lastKnownSection = ''

async function profileSection(): Promise<string> {
  try {
    const settings = (await host.getSettings()) as Record<string, JSONValue> | undefined
    lastKnownSection = str(settings?.operatorSection).trim().toUpperCase()
  } catch (e) {
    console.warn(`[${TYPE}] profile settings unavailable, keeping the last section read:`, e)
  }
  return lastKnownSection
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

/// How wide our serial's field is: as many characters as the next number
/// has, never under 3 and growing to 5.
async function ourSerialChars(ctx: HookContext, operation: Record<string, JSONValue>): Promise<{ min: number; ideal: number; max: number }> {
  const uuid = str(operation.uuid)
  let qsos: Record<string, JSONValue>[] = []
  try {
    qsos = (uuid && (await ctx.getQsos?.(uuid))) || []
  } catch (e) {
    // Only the field's width rides on this: a failed read must not take the
    // whole exchange row with it.
    console.warn(`[${TYPE}] log unavailable, sizing our serial for 3 digits:`, e)
  }
  const highest = qsos.reduce((max, qso) => Math.max(max, Number(normalizeSerial(refOfType(qso, TYPE)?.ourSerial))), 0)
  const digits = Math.min(5, Math.max(3, String(highest + 1).length))
  return { min: digits, ideal: digits, max: 5 }
}

function select(key: string, label: string, options: { value: string; label: string }[], t: (key: string) => string, visibleWhen?: { field: string; equals: JSONValue }, value = '') {
  return {
    type: 'field' as const,
    fieldType: 'select' as const,
    key,
    label,
    value,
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

    // The running this operation is for, kept on the ref so that its label
    // never follows the calendar to a later year.
    const year = await yearFor(operation, ctx)
    // Our call, or the station default before the operation has one. With
    // neither, the side is left unsaved, to be inferred from the call once
    // there is one.
    const call = firstCall(operation?.stationCall) || firstCall(callsign)
    const canadian = !!call && sendsProvince(call)
    const province = canadian ? ourProvinceFor(call, await profileSection()) : ''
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
      relevance: relevanceFor(Date.now()),
      // What setup would seed, so a contest added from the search and never
      // set up keys the same exchange it scores and exports.
      ...(call ? { stationType: canadian ? 'canada' : 'dx' } : {}),
      ...(province ? { location: province } : {}),
    }, contestRules(undefined))]
  },

  async operationControls(
    args: { operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    const t = tFor(ctx)
    const call = firstCall(args.operation.stationCall)
    const section = await profileSection()
    const canadian = weSendProvince(args.operation)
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
                // With no call yet it is left open, for the call to answer.
                value: !call ? '' : canadian ? 'canada' : 'dx',
                options: [
                  { value: 'canada', label: t('stationTypeCanada') },
                  { value: 'dx', label: t('stationTypeDx') },
                ],
              },
              select('location', t('ourProvinceLabel'), PROVINCE_OPTIONS.map(({ code, name }) => ({ value: code, label: `${code} ${name}` })), t, { field: 'stationType', equals: 'canada' }, canadian ? ourProvinceFor(call, section) : ''),
              {
                type: 'field',
                fieldType: 'text',
                key: 'qth',
                label: t('ourLocationLabel'),
                placeholder: t('ourLocationPlaceholder'),
                uppercase: true,
                value: ourLocationFor(call, section),
                visibleWhen: { field: 'stationType', equals: 'dx' },
              },
              select('entry', t('entryLabel'), ENTRY_CLASSES.map((value) => ({ value, label: t(`entry_${value}`) })), t),
              select('band', t('bandLabel'), BANDS.map((band) => ({ value: band, label: band })), t, { field: 'entry', equals: 'SOSB' }),
              select('power', t('powerLabel'), POWER_CLASSES.map((value) => ({ value, label: t(`power_${value}`) })), t, { field: 'entry', equals: [...ANY_POWER_CLASSES] }),
              select('overlay', t('overlayLabel'), OVERLAY_CLASSES.map((value) => ({ value, label: t(`overlay_${value}`) })), t, { field: 'entry', equals: [...SINGLE_OP_CLASSES] }),
              {
                type: 'field',
                fieldType: 'text',
                key: 'licensed',
                label: t('licensedLabel'),
                placeholder: t('licensedPlaceholder'),
                visibleWhen: { field: 'overlay', equals: 'ROOKIE' },
              },
              // What the rules allow, following the entry above.
              ...rulesNotes(ctx, 'entry', ENTRY_CLASSES, contestRules),
              await clubField(ctx, TYPE),
            ],
          },
        },
      },
    ]
  },

  /// Our serial, from outside Canada, then the field for what they send, which
  /// follows their call: a province or a serial.
  async loggingControls(
    args: { operation: Record<string, JSONValue>; qso?: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    // Off-contest, contribute nothing. The core already refuses a primary field
    // to an activity the operation isn't running; this saves the work.
    const opRef = refOfType(args.operation, TYPE)
    if (!opRef) return []

    const t = tFor(ctx)
    const control = (key: string, order: number) => ({
      key: `${TYPE}/${key}`,
      label: t(`${key}Label`),
      shortLabel: t(`${key}LabelShort`),
      icon: manifest.icon,
      color: manifest.accentColor,
      order,
    })

    const controls: LoggingControlDescriptor[] = []
    if (!weSendProvince(args.operation, opRef)) {
      // One series for the whole contest: the rules ask for "a serial number"
      // and split it by neither band nor mode.
      controls.push({
        ...control('ourSerial', 10),
        skipFocus: true,
        input: {
          kind: 'serial',
          refType: TYPE,
          field: 'ourSerial',
          sequence: { key: 'serial' },
          placeholder: '#',
          chars: await ourSerialChars(ctx, args.operation),
        },
      } as LoggingControlDescriptor)
    }

    if (!sendsProvince(theirCall(args.qso ?? {}))) {
      controls.push({
        ...control('theirSerial', 20),
        input: { kind: 'text', refType: TYPE, field: 'theirSerial', numeric: true, maxLength: 5 },
      } as LoggingControlDescriptor)
      return controls
    }

    // The province this station is likely to send, written in as a guess: the
    // core fills a field with it only while the field is empty or still holds
    // an earlier guess, so what the operator copies always stands.
    const suggested = await suggestedProvince(ctx, args.operation, args.qso)
    controls.push({
      ...control('theirLocation', 20),
      input: {
        kind: 'options',
        refType: TYPE,
        field: 'theirLocation',
        options: PROVINCE_OPTIONS,
        ...(suggested ? { preferredCodes: [suggested], suggestedValue: suggested } : {}),
        uppercase: true,
        minCharsForSuggestions: 1,
        chars: { min: 2, ideal: 3, max: 4 },
      },
    } as LoggingControlDescriptor)
    return controls
  },

  /// Records what they sent, and mirrors both serials and their province into
  /// the generic fields the QSO row, a plain ADIF export and everything outside
  /// the contest read: `their.exchange`, `our.exchange`, `their.state`.
  ///
  /// When the operator typed no province, the guessed one is written onto the
  /// ref as DATA OF RECORD, as in `naqp`: the scorer falls back to the same
  /// value, so without this a contact could earn a multiplier and export a
  /// dash. A serial is never guessed.
  async processQsoBeforeSave(
    args: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<Record<string, JSONValue> | null> {
    const opRef = refOfType(args.operation, TYPE)
    if (!opRef) return null
    const call = theirCall(args.qso)
    if (!call) return null
    const canadian = sendsProvince(call)
    const qsoRef = refOfType(args.qso, TYPE)
    const guess = canadian && needsGuess(qsoRef, ['theirLocation']) ? await suggestedProvince(ctx, args.operation, args.qso) : ''

    let province = ''
    const received = stampedExchange(TYPE, qsoRef, {
      theirLocation: canadian ? { read: (value) => asTyped(value, normalizeProvince), guess: () => guess } : { read: () => '' },
      theirSerial: canadian ? { read: () => '' } : { read: (value) => asTyped(value, normalizeSerial), stamp: false },
    }, ({ theirLocation, theirSerial }) => ((province = theirLocation), theirLocation || theirSerial))
    const their = (args.qso.their as Record<string, JSONValue>) ?? {}
    // The State this contest wrote for a Canadian call since corrected to one
    // that sends a serial: the province on the ref says it was ours to write.
    const stale = !canadian && !!their.state && their.state === normalizeProvince(qsoRef?.theirLocation)
    const patch = withTheirFields(received, stale ? { state: '' } : theirStateFields(their, normalizeProvince(province)))
    if (weSendProvince(args.operation, opRef)) return patch
    // The part of ours that varies, and even with nothing of theirs to write:
    // an edited contact's stale one would outlive a changed serial.
    return { ...(patch ?? {}), our: { exchange: ourExchange(args.operation, opRef, args.qso) } }
  },
}

const RefHandler = {
  async validateRef({ ref }: { ref: Ref }, _ctx: HookContext) {
    return { valid: true, normalized: (ref.ref ?? '').trim() }
  },

  async decorateRef({ ref }: { ref: Ref }, ctx: HookContext): Promise<Ref> {
    const t = tFor(ctx)
    const r = ref as Record<string, JSONValue>
    const sent = str(r.stationType) === 'dx' ? t('sendsSerial') : asTyped(r.location, normalizeProvince)
    // The operation's own year, never today's running: this runs again on
    // every setup saved. A ref that names none stays without one, rather than
    // storing a guess that would then read as the operator's answer; its setup
    // form offers the year its log says.
    const year = knownYear(r)
    const decorated = { ...ref, year, program: 'Contest', label: year ? `${contestTitle()} ${year}` : contestTitle(), shortLabel: contestTitle(), name: sent || t('notConfigured') }
    return withRules(decorated, contestRules(r.entry))
  },

  /// "VE3ABC for RAC Winter" with "ON" beneath it: what we send is the one
  /// thing an operator re-reads constantly during a contest. A serial changes
  /// every contact, so a title outside Canada carries none.
  async suggestOperationTitle({ ref, operation }: { ref: Ref; operation: Record<string, JSONValue> }, _ctx: HookContext) {
    return { for: contestTitle(), subtitle: ourExchange(operation ?? {}, ref as Record<string, JSONValue>) || undefined }
  },

  /// The contest's page, which links its rules, team registration and log
  /// upload.
  async linkForRef(_args: { ref: Ref }, _ctx: HookContext): Promise<RefLink | null> {
    return { url: RULES_URL, label: 'RAC Canada Winter Contest' }
  },
}

const AdifFieldsHook = {
  async fieldsForOneQSO(
    { qso, operation }: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<{ name: string; value: string }[]> {
    const opRef = refOfType(operation, TYPE)
    if (!opRef) return []
    const fields: { name: string; value: string }[] = [{ name: 'CONTEST_ID', value: ADIF_ID }]
    const add = (name: string, value: string) => {
      if (value) fields.push({ name, value })
    }
    const sent = ourExchange(operation, opRef, qso)
    const received = theirExchange(qso)
    // STX and SRX are numbers: only for a side that sends a serial.
    if (!weSendProvince(operation, opRef)) add('STX', normalizeSerial(sent))
    if (!sendsProvince(theirCall(qso))) add('SRX', normalizeSerial(received))
    add('STX_STRING', sent)
    add('SRX_STRING', received)
    return fields
  },
}

/// The report as sent or received: whatever was logged, else 599 on CW and
/// 59 on phone.
function reportFor(qso: Record<string, JSONValue>, side: 'our' | 'their'): string {
  const sideData = (qso[side] as Record<string, JSONValue>) ?? {}
  return str(sideData.sent) || (str(qso.mode) === 'CW' ? '599' : '59')
}

/// [qso] with its frequency and mode as RAC's log checker takes them.
///
/// The Cabrillo writer names a VHF contact by its band (`50`, `144`), where RAC
/// asks for kilohertz: "50 MHz=50000, 144 MHz=144000 or 44000", the second
/// because the column holds five digits. So 2m is written without its leading
/// 1, and the band is left off for the writer to use the frequency as given.
/// One outside the band, as a radio behind a transverter reports, is written
/// as the band's edge. Digital voice, which the writer takes for data, is
/// phone here.
function asRacWritesIt(qso: Record<string, JSONValue>): Record<string, JSONValue> {
  const written = modeGroupOf(qso.mode) === 'PH' ? { ...qso, mode: 'SSB' } : qso
  const freq = Number(qso.freq) || 0
  if (qso.band === '6m') return { ...written, band: '', freq: freq >= 50000 && freq <= 54000 ? freq : 50000 }
  if (qso.band === '2m') return { ...written, band: '', freq: (freq >= 144000 && freq <= 148000 ? freq : 144000) - 100000 }
  return written
}

/// The three files, by the export type's suffix. A Cabrillo log is named for
/// our call alone: "naming the file using your call sign with a file extension
/// of .LOG" (Entries, Special Note 4), and the check log needs "a different
/// name than the primary entry".
const CABRILLO_FILENAME = '{{ log.station | dash }}'
const CHECKLOG_FILENAME = `${CABRILLO_FILENAME}-checklog`

function cabrilloFilename(operation: Record<string, JSONValue>, checklog: boolean): string {
  const call = firstCall(operation.stationCall).replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export'
  return `${call}${checklog ? '-checklog' : ''}.log`
}

function adifFilename(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], compact?: boolean): string {
  return exportFilename({
    stationCall: operation.stationCall,
    activity: contestTitle(),
    startAtMillis: startMillisOf(operation, qsos),
    extension: 'adi',
    compact,
  })
}

/// The contacts each Cabrillo file holds: the log, those the entry counts; the
/// check log, the contest's others, which the rules want sent apart so that
/// their stations still get credit. What is no contest contact at all, on
/// another band or mode, goes in neither.
function cabrilloQsos(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], checklog: boolean): Record<string, JSONValue>[] {
  const opRef = refOfType(operation, TYPE)
  return qsos.filter((qso) => qso.deleted !== true && isContestQso(qso) && entryCounts(opRef, qso) !== checklog)
}

const ExportHook = {
  async getExportTypes() {
    const named = (template: string) => ({ filenameTemplate: template, compactFilenameTemplate: template })
    return [
      exportTypeDefinition(TYPE, 'adif', manifest.shortName),
      exportTypeDefinition(TYPE, 'cabrillo', manifest.shortName, named(CABRILLO_FILENAME)),
      { ...exportTypeDefinition(TYPE, 'cabrillo', `${manifest.shortName} Checklog`, named(CHECKLOG_FILENAME)), exportType: `${TYPE}-checklog` },
    ]
  },

  async suggestExportOptions(args: ExportOptionsRequest, ctx: HookContext): Promise<ExportOption[]> {
    if (!refOfType(args.operation, TYPE)) return []
    const t = tFor(ctx)
    const qsos = args.qsos ?? []
    const contest = manifest.shortName
    const outside = cabrilloQsos(args.operation, qsos, true)
    return [
      {
        exportType: `${TYPE}-adif`,
        templateData: { activity: contestTitle() },
        format: 'adif',
        label: t('adifExport', { contest }),
        filename: adifFilename(args.operation, qsos, args.compactFilenames),
        selectedByDefault: true,
        refType: TYPE,
      },
      {
        exportType: `${TYPE}-cabrillo`,
        templateData: { activity: contestTitle() },
        format: 'cabrillo',
        label: t('cabrilloExport', { contest }),
        filename: cabrilloFilename(args.operation, false),
        selectedByDefault: true,
        refType: TYPE,
      },
      ...(outside.length > 0
        ? [{
            exportType: `${TYPE}-checklog`,
            templateData: { activity: contestTitle() },
            format: 'cabrillo',
            label: t('checklogExport', { contest }),
            filename: cabrilloFilename(args.operation, true),
            qsoCount: outside.length,
            selectedByDefault: true,
            refType: TYPE,
          }]
        : []),
    ]
  },

  async generateExport(args: ExportRequest, _ctx: HookContext): Promise<ExportResult> {
    const operation = args.operation

    if (args.exportType === `${TYPE}-cabrillo` || args.exportType === `${TYPE}-checklog`) {
      const checklog = args.exportType === `${TYPE}-checklog`
      return {
        filename: cabrilloFilename(operation, checklog),
        mimeType: 'text/plain',
        content: await cabrilloLog(operation, cabrilloQsos(operation, args.qsos, checklog), checklog),
      }
    }

    // Only the export types `suggestExportOptions` above offers. A hook that
    // answers for an exportType it never offered makes the ADIF delegation
    // recurse into itself.
    if (args.exportType !== `${TYPE}-adif`) return { filename: '', mimeType: '', content: '' }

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
      filename: adifFilename(operation, args.qsos, args.compactFilenames),
      mimeType: 'text/plain',
      content,
    }
  },
}

/// A Cabrillo log of [qsos], laid out on the columns of RAC's specification:
/// `QSO: 14025 CW 2026-12-27 0000 VE3ABC        599 ON     K1ABC         599 12`.
/// What was not copied is a dash, never a column dropped.
async function cabrilloLog(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], checklog: boolean): Promise<string> {
  const opRef = refOfType(operation, TYPE)
  const ourCall = firstCall(operation.stationCall)
  const profile = await profileDetails()
  const entry = checklog ? { entry: 'CHECKLOG' } : opRef
  const transmitter = transmitterColumns(entry, qsos)
  return qsonToCabrillo(qsos.map(asRacWritesIt), {
    headers: [
      ['CONTEST', CABRILLO_ID],
      ['CALLSIGN', ourCall],
      ['OPERATORS', cabrilloOperators(operation, qsos)],
      ['LOCATION', cabrilloLocation(operation, opRef, await profileSection())],
      ...cabrilloCategories(entry),
      ['GRID-LOCATOR', str(operation.grid)],
      ['CLUB', await cabrilloClub(opRef, TYPE)],
      ['NAME', profile.name],
      ['EMAIL', profile.email],
      ['SOAPBOX', rookieSoapbox(entry)],
    ],
    qsoParts: (qso) => [
      (ourCall || '-').padEnd(13, ' '),
      reportFor(qso, 'our').padEnd(3, ' '),
      (ourExchange(operation, opRef, qso) || '-').padEnd(6, ' '),
      (theirCall(qso) || '-').padEnd(13, ' '),
      reportFor(qso, 'their').padEnd(3, ' '),
      (theirExchange(qso) || '-').padEnd(6, ' '),
      ...transmitter(qso),
    ],
  })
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
