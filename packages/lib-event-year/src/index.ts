// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Which running of an event an operation's ref belongs to.
//
// An event extension knows one edition at a time, the dates it carries, and
// moves to the next when they are updated. A label built from those dates
// would name the new year on an operation logged in the old one, the next time
// the host re-decorates it (whenever its setup is saved). So the running is
// stored on the ref, in `year` (and `month`, for an event that runs more than
// once a year), and every label is built from the ref rather than from the
// extension's dates.
//
// The operation's own log says which running it is: the running its first
// contact falls nearest. An activity added to an empty operation is for the
// running nearest today. The setup form carries the year as a field, filled in
// from the log, so an operation stored without one, or with the wrong one,
// is put right by opening its setup and saving it.
//
// `year` rather than `ref`: Field Day keeps its year in `ref`, but other
// events use `ref` for which running they are (`ref: event.key`), and an
// operation logged under the app's legacy `qp` extension carries the party's
// code there.

import type { FormField, HookContext, JSONValue } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"

/// What a ref is read as here: the stored running and the label the host saved.
type RefLike = Record<string, unknown>

/// A plausible event year, as a number: 1900–2999.
export function asYear(value: unknown): number | undefined {
  const year = typeof value === 'string' ? Number(value.trim()) : value
  return typeof year === 'number' && Number.isInteger(year) && year >= 1900 && year <= 2999 ? year : undefined
}

/// A month, 1–12, as stored on a ref, or undefined.
export function asMonth(value: unknown): number | undefined {
  const month = typeof value === 'string' ? Number(value.trim()) : value
  return typeof month === 'number' && Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined
}

/// The year [ref] names: its own `year`, else the year its saved label ends
/// in (`New York QSO Party 2026`), which is how a ref decorated before `year`
/// was stored still names its own. Undefined when it names none: a guess
/// stored here would read as the operator's own answer from then on, and keep
/// the setup form from offering the year the log says.
export function knownYear(ref: RefLike | undefined): number | undefined {
  const stored = asYear(ref?.year)
  if (stored) return stored
  const label = typeof ref?.label === 'string' ? ref.label : ''
  return asYear(label.match(/\b(\d{4})\s*$/)?.[1])
}

/// The UTC year of [millis].
export function utcYear(millis: number): number {
  return new Date(millis).getUTCFullYear()
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/// `January` for 1, in English, as the events' own names are ("ARRL VHF
/// January"): a label is the event's name, which is not translated.
export function monthName(month: number): string {
  return MONTH_NAMES[month - 1] ?? ''
}

/// Of [months] (1–12), the one nearest [month] in the same year, the earlier
/// on a tie; undefined for none. Never round the turn of the year: the year
/// is stored beside the month, and a December moved to January would be a
/// running eleven months earlier than the one named.
export function nearestMonth(month: number, months: number[]): number | undefined {
  let best: number | undefined
  for (const m of months) {
    if (best === undefined || Math.abs(m - month) < Math.abs(best - month)) best = m
  }
  return best
}

/// One running of an event: the year it belongs to, its month for an event
/// that runs more than once a year, and when it starts.
export interface Running {
  year: number
  month?: number
  startMillis: number
}

/// The runnings an event has in a year, in any order; [] for a year it is not
/// known to run in.
export type RunningsIn = (year: number) => Running[]

/// An event that runs once a year, starting at [startOf(year)]; a year
/// [startOf] has no start for has no running.
export function yearly(startOf: (year: number) => number | undefined): RunningsIn {
  return (year) => {
    const startMillis = startOf(year)
    return startMillis === undefined || !Number.isFinite(startMillis) ? [] : [{ year, startMillis }]
  }
}

/// For an extension that carries one edition's dates: the same day and time
/// in every year. Close enough to say which running a log belongs to, which
/// is all it is used for; never shown as a date.
export function sameDayEachYear(editionStartMillis: number): (year: number) => number {
  const at = new Date(editionStartMillis)
  return (year) => Date.UTC(year, at.getUTCMonth(), at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes())
}

/// Of the runnings [runningsIn] gives for the years around [millis], the one
/// starting nearest it, and no further than [maxDistanceMillis] when given;
/// undefined when there is none. The limit is for an event whose dates are a
/// list kept by hand: a running not listed yet is not the listed one months
/// away.
export function nearestRunning(millis: number, runningsIn: RunningsIn, maxDistanceMillis = Infinity): Running | undefined {
  const year = utcYear(millis)
  let best: Running | undefined
  for (const candidate of [year - 1, year, year + 1].flatMap(runningsIn)) {
    const distance = Math.abs(candidate.startMillis - millis)
    if (distance <= maxDistanceMillis && (!best || distance < Math.abs(best.startMillis - millis))) best = candidate
  }
  return best
}

/// When [operation]'s log begins: the `startAtMillisMin` the host passes with
/// it, else its earliest contact, read through `ctx.getQsos`. Undefined for an
/// empty log, or a host that passes neither.
///
/// A log that cannot be read counts as an empty one, noted on the console:
/// what this answers is only the default of a setup field, and a failed read
/// must not cost the operator the whole setup form, or the activity its place
/// in the search.
export async function operationStartMillis(
  operation: Record<string, JSONValue> | undefined,
  ctx: Pick<HookContext, 'getQsos'>,
): Promise<number | undefined> {
  const passed = operation?.startAtMillisMin
  if (typeof passed === 'number' && passed > 0) return passed

  const uuid = operation?.uuid
  if (typeof uuid !== 'string' || !uuid || !ctx.getQsos) return undefined
  let qsos: unknown
  try {
    qsos = await ctx.getQsos(uuid)
  } catch (error) {
    console.warn(`[event-year] could not read the log of operation ${uuid}, so its year comes from today`, error)
    return undefined
  }
  if (qsos === null || qsos === undefined) return undefined
  if (!Array.isArray(qsos)) {
    console.warn(`[event-year] the log of operation ${uuid} did not read as a list (${typeof qsos}), so its year comes from today`)
    return undefined
  }
  let first: number | undefined
  for (const qso of qsos) {
    if (!qso || typeof qso !== 'object') continue
    // An event marker (`band: 'event'`) notes something about the log, a
    // break or a station change, and says nothing about when it was on the air.
    if (qso.band === 'event' || qso.deleted === true) continue
    const at = qso.startAtMillis
    if (typeof at === 'number' && at > 0 && (first === undefined || at < first)) first = at
  }
  return first
}

/// The running [operation] is for: the one its log begins nearest, else, for
/// an empty log, the one nearest [now].
export async function runningForOperation(
  operation: Record<string, JSONValue> | undefined,
  ctx: Pick<HookContext, 'getQsos'>,
  runningsIn: RunningsIn,
  now: number = Date.now(),
): Promise<Running | undefined> {
  return nearestRunning((await operationStartMillis(operation, ctx)) ?? now, runningsIn)
}

/// The `year` on [operation]'s ref of the first of [types] it carries, as
/// stored: what the setup form will show, and so has to offer.
export function storedYearIn(operation: Record<string, JSONValue> | undefined, types: string[]): unknown {
  const refs = Array.isArray(operation?.refs) ? operation.refs : []
  for (const type of types) {
    const ref = refs.find((candidate) => !!candidate && typeof candidate === 'object' && !Array.isArray(candidate) && candidate.type === type)
    if (ref && typeof ref === 'object' && !Array.isArray(ref)) return ref.year
  }
  return undefined
}

/// How far back the Year field offers, from this year.
const YEARS_BACK = 10

/// The setup form's Year field, `year` on the ref, offering [value] and the
/// years around today, newest first.
///
/// [value] is what the field shows for a ref with no year of its own: the
/// year the operation's log says. A ref that has one shows its own, since the
/// form fills each field from the saved ref first.
///
/// A select rather than a number field, which would show the year in the
/// operator's number format: "2,026".
export function yearField(
  ctx: Pick<HookContext, 'locale'>,
  value: number | undefined,
  stored?: unknown,
  now: number = Date.now(),
): FormField {
  const thisYear = utcYear(now)
  const years = new Set<number>()
  for (let year = thisYear + 1; year >= thisYear - YEARS_BACK; year--) years.add(year)
  // The ref's own year and the log's, however far back, so that neither is
  // dropped by a field that does not offer it.
  for (const extra of [asYear(stored), value]) if (extra) years.add(extra)

  return {
    type: 'field',
    fieldType: 'select',
    key: 'year',
    label: tFor(ctx)('year'),
    value: value ?? thisYear,
    options: [...years].sort((a, b) => b - a).map((year) => ({ label: `${year}`, value: year })),
  }
}

/// The setup form's Month field, `month` on the ref, for an event that runs
/// more than once a year: one option per month it runs in, each naming what
/// runs then (`January (CW, SSB)`), since which months those are depends on
/// the mode chosen beside it.
export function monthField(
  ctx: Pick<HookContext, 'locale'>,
  value: number | undefined,
  months: { month: number; note?: string }[],
): FormField {
  const t = tFor(ctx)
  return {
    type: 'field',
    fieldType: 'select',
    key: 'month',
    label: t('month'),
    value,
    options: months.map(({ month, note }) => ({ label: note ? `${t(`month${month}`)} (${note})` : t(`month${month}`), value: month })),
  }
}
