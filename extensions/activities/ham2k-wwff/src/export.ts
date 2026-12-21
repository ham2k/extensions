// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// WWFF's activation export: the SDK's per-reference file, named and trimmed
// the way https://wwff.co/rules-faq/confirming-and-sending-log/ asks.
//
// - The name is "{callsign} @ {reference} {YYYYMMDD}.ADI", the callsign's
//   slashes as dashes and the date the activation's first day:
//   "M0YMA-P @ GFF-0354 20191209.ADI". The same name whatever the operator's
//   "compact file names" setting, since the log manager files logs by it.
// - The records hold only the fields WWFF reads. Everything else is "ignored"
//   by their tooling, and the national log managers who open the file by hand
//   are better served without it.

import { activityExportHook, startMillisOf, utcDateCompact } from "@ham2k/extension-sdk"
import type { ExportOption, ExportOptionsRequest, ExportRequest, ExportResult, ExportTypeDefinition, HookContext, JSONValue } from "@ham2k/extension-sdk"

/// The rules' file name, as an export filename template. The app renders the
/// name from the type's template, not from the option's `filename`, so this is
/// what decides it; `wwffFilename` builds the same name for the option and the
/// result, for an app that reads those instead.
///
/// The extension is part of the template: the app appends a lowercase `.adi`
/// to a name that doesn't already end in it, and WWFF's own example is `.ADI`.
/// An operation without a station call is named by its reference alone, as the
/// SDK's own reference names are, rather than starting with a stray " @ ".
export const FILENAME_TEMPLATE = '{% assign s = log.station | dash %}{% if s != blank %}{{ s }} @ {% endif %}{{ log.ref | dash }} {{ op.dateCompact }}.ADI'

/// The `dash` template filter: anything but letters, digits and dashes becomes
/// one dash, none at either end. "M0YMA/P" -> "M0YMA-P".
function dash(text: string): string {
  return text.replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

export function wwffFilename(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], ref: string): string {
  const station = dash(String(operation.stationCall ?? '').trim())
  return `${station ? `${station} @ ` : ''}${dash(ref)} ${utcDateCompact(startMillisOf(operation, qsos) ?? Date.now())}.ADI`
}

/// The fields WWFF reads from each record, and `SUBMODE`, without which an FT4
/// contact reads as a bare `MFSK`. A `MY_SIG`/`SIG` pair is kept only
/// when it names WWFF: another program's pair would claim its reference here.
const RECORD_FIELDS = new Set([
  'CALL',
  'QSO_DATE',
  'TIME_ON',
  'BAND',
  'MODE',
  'SUBMODE',
  'STATION_CALLSIGN',
  'OPERATOR',
  'MY_SIG',
  'MY_SIG_INFO',
  'SIG',
  'SIG_INFO',
])

/// The header fields that say what the file is, and the operation's title the
/// writer adds when private data is included. Not the operation's notes.
const HEADER_FIELDS = new Set(['ADIF_VER', 'PROGRAMID', 'PROGRAMVERSION', 'CREATED_TIMESTAMP', 'APP_HAM2K_OP_TITLE'])

interface AdifField {
  name: string
  value: string
}

interface AdifFile {
  /// The header's free-text first line, which the writer leaves unescaped: an
  /// operation title holding `<EOH>` or `<CALL:4>` is still only text there.
  preamble: string
  header: AdifField[]
  records: AdifField[][]
}

/// An ADIF file's fields, read by their declared lengths so a value holding
/// `<`, even `<EOR>`, is read whole. Text between fields is skipped. A file
/// that doesn't open with a field has a header, per the ADIF spec.
function readAdif(text: string): AdifFile {
  const tag = /<([A-Za-z0-9_]+)(?::(\d+)(?::[A-Za-z])?)?>/g
  const file: AdifFile = { preamble: '', header: [], records: [] }
  const hasHeader = !text.trimStart().startsWith('<')
  if (hasHeader) {
    const lineEnd = text.indexOf('\n')
    file.preamble = (lineEnd >= 0 ? text.slice(0, lineEnd) : text).trim()
    tag.lastIndex = lineEnd >= 0 ? lineEnd : text.length
  }
  let inHeader = hasHeader
  let current: AdifField[] = []
  let match: RegExpExecArray | null
  while ((match = tag.exec(text)) !== null) {
    const name = match[1].toUpperCase()
    if (match[2] === undefined) {
      if (name === 'EOH' && inHeader) {
        inHeader = false
      } else if (name === 'EOR' && !inHeader) {
        if (current.length > 0) file.records.push(current)
        current = []
      }
      continue
    }
    const start = match.index + match[0].length
    const field = { name, value: text.slice(start, start + Number(match[2])) }
    if (inHeader) file.header.push(field)
    else current.push(field)
    tag.lastIndex = start + field.value.length
  }
  // A last record the file never closed is still a contact.
  if (current.length > 0) file.records.push(current)
  return file
}

function writeFields(fields: AdifField[]): string {
  return fields.map(({ name, value }) => `<${name}:${value.length}>${value} `).join('')
}

/// Whether a record's `prefix`SIG pair names WWFF; a record without the pair
/// has nothing to keep.
function sigIsWWFF(fields: AdifField[], prefix: string): boolean {
  return fields.some((f) => f.name === `${prefix}SIG` && f.value.trim().toUpperCase() === 'WWFF')
}

/// [adif], a file the app's ADIF writer produced, with only the header and
/// record fields WWFF reads.
///
/// Throws when the file holds records and none could be read: a writer that
/// changed its layout would otherwise hand the operator a log with a header
/// and no contacts, which nothing downstream treats as empty.
export function onlyWWFFFields(adif: string): string {
  const { preamble, header, records } = readAdif(adif)
  if (records.length === 0 && /<EOR>/i.test(adif)) {
    throw new Error('wwff: could not read the contacts the ADIF exporter wrote; refusing to write a WWFF log without them')
  }
  const lines: string[] = []
  if (preamble) lines.push(preamble)
  for (const f of header.filter((f) => HEADER_FIELDS.has(f.name))) lines.push(writeFields([f]).trimEnd())
  lines.push('<EOH>', '')

  for (const fields of records) {
    const mySig = sigIsWWFF(fields, 'MY_')
    const sig = sigIsWWFF(fields, '')
    const kept = fields.filter((f) => {
      if (!RECORD_FIELDS.has(f.name)) return false
      if (f.name === 'MY_SIG' || f.name === 'MY_SIG_INFO') return mySig
      if (f.name === 'SIG' || f.name === 'SIG_INFO') return sig
      return true
    })
    // Nothing WWFF reads, not even a callsign: an empty record would import
    // as a blank contact.
    if (kept.length === 0) continue
    lines.push(`${writeFields(kept)}<EOR>`)
  }
  return lines.join('\n') + '\n'
}

type ExportHookImpl = ReturnType<typeof activityExportHook>

/// The SDK's per-reference activation export, with WWFF's file name and fields.
export function wwffActivationExportHook(rules: Parameters<typeof activityExportHook>[0]): ExportHookImpl {
  const base = activityExportHook(rules)
  return {
    async getExportTypes(): Promise<ExportTypeDefinition[]> {
      const types = await base.getExportTypes()
      return types.map((type) => ({
        ...type,
        defaults: {
          ...type.defaults,
          filenameTemplate: FILENAME_TEMPLATE,
          compactFilenameTemplate: FILENAME_TEMPLATE,
        },
      }))
    },

    async suggestExportOptions(args: ExportOptionsRequest, ctx: HookContext): Promise<ExportOption[]> {
      const options = await base.suggestExportOptions(args, ctx)
      // The whole log's first contact dates the file, as the SDK's own name
      // does: the option is listed before the reference's slice is known.
      return options.map((option) => option.ref ? { ...option, filename: wwffFilename(args.operation, args.qsos ?? [], option.ref) } : option)
    },

    async generateExport(args: ExportRequest, ctx: HookContext): Promise<ExportResult> {
      const result = await base.generateExport(args, ctx)
      const ref = String(args.exportKey ?? '').split(':').slice(1).join(':')
      return {
        ...result,
        filename: ref ? wwffFilename(args.operation, args.qsos ?? [], ref) : result.filename,
        content: onlyWWFFFields(result.content),
      }
    },
  }
}
