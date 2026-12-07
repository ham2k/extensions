// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// RSGB VHF+ contests. Ported from app-polo's RSGBVHFContestsExtension.
//
// 124 named events (events.ts) sharing one ref type, same shape
// r1-vhf-tests already proved — a two-part exchange (auto-allocated serial +
// 6-character grid) plus, for the five "Backpackers" events, a third
// district field (`hasDistrictExchange`) that also unlocks scorer.ts's
// grid/district/DXCC bonuses. The exchange, the ref readers and the
// REG1TEST writer come from `@ham2k/lib-vhf-contests`, not a copy — this
// family and the R1 one submit the same format.
//
// Deliberately not ported: the class/section (`PSect`) picker polo's setup
// form shows. It narrows which RSGB_CLASSES code is valid for a given event
// and writes a REG1TEST header field competition software reads for
// category — real, but not required for a working export, and the
// ~50-entry class table plus its per-event `classes` restriction is its own
// increment on top of the exchange/scoring/writer core this port proves.

import { exportTypeDefinition } from "@ham2k/extension-sdk"
import { adifForExport, contestScorer, defineExtension, exportFilename, startMillisOf } from "@ham2k/extension-sdk"
import type {
  ActivitySuggestion,
  ExportOption,
  ExportOptionsRequest,
  ExportRequest,
  ExportResult,
  FormElement,
  HookContext,
  JSONValue,
  LoggingControlDescriptor,
  Ref,
  RefLink,
  SuggestArgs,
  TitleSuggestion,
} from "@ham2k/extension-sdk"

import { rulesNotes, withRules } from "@ham2k/lib-contest-rules"
import { knownYear, nearestRunning, operationStartMillis, storedYearIn, utcYear, yearField, yearly } from "@ham2k/lib-event-year"
import { GRID_PATTERN, REG1TEST_BAND, suggestedGrid, qsonToReg1test, refOfType, serial as serialFor, str, theirGridFields, trimmedGrid } from "@ham2k/lib-vhf-contests"

import { dateIn, isComputed, nextStartDate, startIn } from "./calendar.ts"
import { EVENTS, contestRules, eventFor, hasDistrictExchange, type RsgbVhfEvent } from "./events.ts"
import { tFor } from "./i18n.ts"
import { RSGBVHFScorer, contestTitle } from "./scorer.ts"

import manifest from "../manifest.json" with { type: "json" }

/// How far a log, or a setup made ahead, may be from a listed running and
/// still be that running's: operations are set up a month or two ahead.
const NEAR_MILLIS = 60 * 24 * 60 * 60 * 1000

/// The year of [event]'s running nearest [millis]. An event whose dates are
/// listed rather than computed is known only in the years listed: a running
/// past is that one only while it is near, since the next may simply not be
/// listed yet; else the next listed one, however far ahead; else [millis]'s
/// own year, with no date to show.
function yearAt(event: RsgbVhfEvent, millis: number): number {
  const near = isComputed(event.key) ? Infinity : NEAR_MILLIS
  const next = nextStartDate(event.key, millis)
  return nearestRunning(millis, yearly((year) => startIn(event.key, year)), near)?.year
    ?? (next ? Number(next.slice(0, 4)) : utcYear(millis))
}

/// When [operation]'s log begins, or for an empty log now: what the year of
/// the running it is for is read from. Stored on the ref, never re-derived
/// from today, which would move a past operation's label to the next running
/// whenever its setup was saved.
async function logStart(operation: Record<string, JSONValue> | undefined, ctx: HookContext): Promise<number> {
  return (await operationStartMillis(operation, ctx)) ?? Date.now()
}

/// The event's name and [year], or the name alone for an operation whose year
/// is not known.
function labelFor(event: RsgbVhfEvent, year: number | undefined): string {
  return year ? `${event.name} ${year}` : event.name
}

/// The ref type an operation stores. It is data in the operator's log, so it
/// stays what the app's own built-in wrote there whatever this package is
/// called: the manifest key names the package, `TYPE` names the activation.
const TYPE = 'rsgb-vhf-tests'

function eventOn(operation: Record<string, JSONValue> | undefined): RsgbVhfEvent | undefined {
  return eventFor(str(refOfType(operation ?? {}, TYPE)?.ref))
}

function serial(qso: Record<string, JSONValue>, field: string): string {
  return serialFor(qso, TYPE, field)
}

const ActivityHook = {
  async suggest({ searchTerm, operation }: SuggestArgs, ctx: HookContext): Promise<ActivitySuggestion[]> {
    const term = (searchTerm ?? '').trim().toUpperCase()
    const start = await logStart(operation, ctx)
    return EVENTS
      .filter((event) => !term
        || event.key.includes(term)
        || event.name.toUpperCase().includes(term)
        || event.short.toUpperCase().includes(term))
      .map((event) => [event, yearAt(event, start)] as const)
      .map(([event, year]) => withRules({
        type: TYPE,
        ref: event.key,
        // The date is what an operator scanning the list chooses by — the
        // same `name • date` line the QSO parties show, for the running this
        // operation is for. Only here: `decorateRef` names the event alone.
        // A year the calendar does not date the event in shows its name
        // alone rather than a wrong date.
        name: [event.name, dateIn(event.key, year)].filter((part) => part).join(' • '),
        program: 'Contest',
        // The running this suggestion is for, kept on the ref so that its
        // label never follows the calendar to a later year.
        year,
        label: labelFor(event, year),
        shortLabel: event.short,
      }, contestRules(event.key)))
  },

  async operationControls(
    { operation }: { operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    const t = tFor(ctx)
    const currentKey = str(refOfType(operation, TYPE)?.ref)
    const options = EVENTS.map((event) => ({ value: event.key, label: event.name }))
    if (currentKey && !eventFor(currentKey)) {
      options.unshift({ value: currentKey, label: currentKey })
    }

    const elements: FormElement[] = [
      {
        type: 'field',
        fieldType: 'select',
        key: 'ref',
        label: t('eventLabel'),
        value: currentKey || options[0]?.value,
        options,
      },
      // Which year's running, from the log: how an operation stored without
      // a year, or with the wrong one, is put right.
      yearField(ctx, yearAt(eventFor(currentKey) ?? EVENTS[0], await logStart(operation, ctx)), storedYearIn(operation, [TYPE])),
      // What the rules allow, following the event above.
      ...rulesNotes(ctx, 'ref', options.map((option) => option.value), contestRules),
    ]

    return [
      {
        key: 'rsgb-vhf-tests/setup',
        label: t('activityLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: { kind: 'form', refType: TYPE, form: { title: t('setupLabel'), elements } },
      },
    ]
  },

  async loggingControls(
    { operation, qso }: { operation: Record<string, JSONValue>; qso?: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    const event = eventOn(operation)
    if (!event) return []

    const t = tFor(ctx)
    const guess = await suggestedGrid(ctx, operation, qso, TYPE)

    const controls: LoggingControlDescriptor[] = [
      {
        key: 'rsgb-vhf-tests/ourSerial',
        label: t('ourSerialLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: { kind: 'serial', refType: TYPE, field: 'ourSerial', sequence: { key: 'serial' } },
      },
      {
        key: 'rsgb-vhf-tests/theirSerial',
        label: t('theirSerialLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 20,
        input: { kind: 'text', refType: TYPE, field: 'theirSerial', numeric: true, maxLength: 5 },
      },
      {
        key: 'rsgb-vhf-tests/grid',
        label: t('gridLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 30,
        input: {
          kind: 'text',
          refType: TYPE,
          field: 'grid',
          maxLength: 6,
          pattern: GRID_PATTERN,
          placeholder: guess || undefined,
          suggestedValue: guess || undefined,
        },
      },
    ]

    if (hasDistrictExchange(event)) {
      controls.push({
        key: 'rsgb-vhf-tests/district',
        label: t('districtLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 40,
        input: { kind: 'text', refType: TYPE, field: 'location', maxLength: 2 },
      })
    }

    return controls
  },

  /// Composes the exchange ("042 IO91wo" or, with a district, "042 IO91wo
  /// AB") into `their.exchange`, and our serial alone into `our.exchange` —
  /// same as r1-vhf-tests.
  async processQsoBeforeSave(
    { qso, operation }: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<Record<string, JSONValue> | null> {
    const event = eventOn(operation)
    if (!event) return null

    const qsoRef = refOfType(qso, TYPE)
    const gridDecided = qsoRef !== undefined && 'grid' in qsoRef
    const theirGrid = gridDecided
      ? trimmedGrid(str(qsoRef.grid))
      : await suggestedGrid(ctx, operation, qso, TYPE)
    const theirSerial = serial(qso, 'theirSerial')
    const ourSerial = serial(qso, 'ourSerial')
    const district = hasDistrictExchange(event) ? str(qsoRef?.location).toUpperCase() : ''

    const theirExchange = [theirSerial, theirGrid, district].filter((x) => x).join(' ')

    // Nothing of theirs to write, but ours still is: an edited QSO's stale
    // `our.exchange` would otherwise outlive a changed serial, and ride along
    // onto calls added to it.
    if (!theirExchange && !gridDecided) return { our: { exchange: ourSerial } }

    // Written whenever there's a grid to write, decided or guessed — a
    // guessed grid the operator never touched must still reach the ref, or
    // the scorer (which reads only the ref, never the guess) and the
    // REG1TEST export (WWL column) both silently treat the QSO as gridless.
    return {
      refs: theirGrid ? [{ type: TYPE, grid: theirGrid, ...(district ? { location: district } : {}) }] : [],
      // The grid also reaches `their.grid`, which every other reader takes
      // it from: the ADIF and SOTA exports' GRIDSQUARE, the map, distances.
      their: { exchange: theirExchange, ...theirGridFields(qso.their as Record<string, JSONValue> | undefined, theirGrid) },
      // Serial only: our grid never changes, and the QSO row shows this next to
      // their exchange, where repeating it on every line only costs width.
      our: { exchange: ourSerial },
    }
  },
}

const RefHandler = {
  async validateRef({ ref }: { ref: Ref }, _ctx: HookContext) {
    const normalized = (ref.ref ?? '').toUpperCase().trim()
    return { valid: eventFor(normalized) !== undefined, normalized }
  },

  async decorateRef({ ref }: { ref: Ref }, ctx: HookContext): Promise<Ref> {
    const event = eventFor(ref.ref)
    // Through `withRules` even here: an event this release no longer knows
    // must not keep the flags a restricted one left on the ref.
    if (!event) return withRules({ ...ref, program: 'Contest', label: tFor(ctx)('unconfigured') }, contestRules(ref.ref))
    // The operation's own year, never today's running: this runs again on
    // every setup saved, long after the running it was logged in.
    // A ref that names none stays without one, rather than storing a guess
    // that would then read as the operator's answer; its setup form offers
    // the year its log says.
    const year = knownYear(ref as Record<string, unknown>)
    return withRules({ ...ref, ref: event.key, year, program: 'Contest', label: labelFor(event, year), shortLabel: event.short, name: event.name }, contestRules(event.key))
  },

  async suggestOperationTitle(
    { ref, operation }: { ref: Ref; operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<TitleSuggestion | null> {
    const event = eventFor(ref.ref)
    if (!event) return { for: contestTitle(ref) }
    const grid = trimmedGrid(str(operation.grid))
    return { for: contestTitle(ref), subtitle: grid ? tFor(ctx)('ourExchangeSubtitle', { grid }) : undefined }
  },

  /// The contest's published rules — a reference here names an event, not a
  /// place, so what there is to read about it is the rules it is run under.
  async linkForRef(_args: { ref: Ref }, _ctx: HookContext): Promise<RefLink | null> {
    return { url: 'https://www.rsgbcc.org/vhf/', label: 'RSGB VHF contests' }
  },
}

const AdifFieldsHook = {
  async fieldsForOneQSO(
    { qso, operation }: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<{ name: string; value: string }[]> {
    const event = eventOn(operation)
    if (!event) return []

    const fields: { name: string; value: string }[] = [{ name: 'CONTEST_ID', value: event.key }]
    // The full sent exchange, grid included — `our.exchange` carries only the serial.
    const our = [serial(qso, 'ourSerial'), trimmedGrid(str(operation.grid))].filter((x) => x).join(' ')
    const their = str(((qso.their as Record<string, JSONValue>) ?? {}).exchange)
    if (our) fields.push({ name: 'STX_STRING', value: our })
    if (their) fields.push({ name: 'SRX_STRING', value: their })
    return fields
  },
}

function filenameFor(
  operation: Record<string, JSONValue>,
  qsos: Record<string, JSONValue>[],
  event: RsgbVhfEvent,
  extension: string,
  compact?: boolean,
): string {
  return exportFilename({
    stationCall: operation.stationCall,
    activity: event.key,
    startAtMillis: startMillisOf(operation, qsos),
    extension,
    compact,
  })
}

const ExportHook = {
  async getExportTypes() {
    return [exportTypeDefinition(TYPE, 'adif', manifest.shortName), exportTypeDefinition(TYPE, 'reg1test', manifest.shortName)]
  },
  async suggestExportOptions(args: ExportOptionsRequest, ctx: HookContext): Promise<ExportOption[]> {
    const event = eventOn(args.operation)
    if (!event) return []
    const t = tFor(ctx)
    const named = (extension: string) => filenameFor(args.operation, args.qsos ?? [], event, extension, args.compactFilenames)
    return [
      {
        exportType: `${TYPE}-adif`,
        templateData: { activity: event.key },
        format: 'adif',
        label: t('adifExport', { contest: manifest.shortName }),
        filename: named('adi'),
        selectedByDefault: true,
        refType: TYPE,
      },
      {
        exportType: 'rsgb-vhf-tests-reg1test',
        templateData: { activity: event.key },
        format: 'reg1test',
        label: t('reg1testExport', { contest: manifest.shortName }),
        filename: named('edi'),
        selectedByDefault: true,
        refType: TYPE,
      },
    ]
  },

  async generateExport(args: ExportRequest, ctx: HookContext): Promise<ExportResult> {
    if (args.exportType !== 'rsgb-vhf-tests-reg1test' && args.exportType !== `${TYPE}-adif`) {
      return { filename: '', mimeType: '', content: '' }
    }

    const operation = args.operation
    const event = eventOn(operation)
    if (!event) return { filename: '', mimeType: '', content: '' }

    if (args.exportType === 'rsgb-vhf-tests-reg1test') {
      const ourCall = str(operation.stationCall)
      const ourGrid = trimmedGrid(str(operation.grid))
      const content = qsonToReg1test(args.qsos, {
        headers: [
          ['PCall', ourCall],
          ['RCall', str(operation.operatorCall) || ourCall],
          ['PWWLo', ourGrid],
          ['PBand', event.bands.length === 1 ? REG1TEST_BAND[event.bands[0]] : undefined],
        ],
        remarks: str(operation.notes) || undefined,
        qsoFields: (qso) => {
          const qsoRef = refOfType(qso, TYPE)
          return {
            sequenceSent: serial(qso, 'ourSerial'),
            sequenceReceived: serial(qso, 'theirSerial'),
            exchangeReceived: hasDistrictExchange(event) ? str(qsoRef?.location).toUpperCase() : undefined,
            wwlReceived: trimmedGrid(str(qsoRef?.grid)),
          }
        },
      })
      return { filename: filenameFor(operation, args.qsos, event, 'edi', args.compactFilenames), mimeType: 'text/plain', content }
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
      // extension's `adifFields` hook and no other's — app-polo's main
      // handler (see `ExportRequest.mainHandler`).
      mainHandler: manifest.key,
    })
    return {
      filename: filenameFor(operation, args.qsos, event, 'adi', args.compactFilenames),
      mimeType: 'text/plain',
      content,
    }
  },
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook('activity', { hook: ActivityHook, key: manifest.key })
    registerHook(`ref:${TYPE}`, { hook: RefHandler, key: manifest.key })
    registerHook('adifFields', { hook: AdifFieldsHook, key: manifest.key })
    registerHook('export', { hook: ExportHook, key: manifest.key })
    registerHook('scoring', {
      hook: contestScorer(RSGBVHFScorer, { scope: { refTypes: [TYPE] } }),
      key: manifest.key,
    })
  },
})
