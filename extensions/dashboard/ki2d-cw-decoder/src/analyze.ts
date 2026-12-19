// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// Reads a station's copy as a contest operator does: the calls in it, the
// report that opens an exchange, and what follows it, matched against the
// fields the operation's contest asks for. Each recognised word carries how
// sure the copy is of it: a call heard again, and a number that repeats or
// runs in sequence, are more likely right than one heard once.

import { parseCallsign } from "@ham2k/lib-callsigns"
import type { ExchangeField } from "@ham2k/extension-sdk"

/// 1 low, 2 medium, 3 high.
export type Level = 1 | 2 | 3

export type WordKind = "call" | "report" | "exchange" | "word"

/// An exchange field as the decoder matches against it.
export interface FieldSpec {
  key: string
  label: string
  refType: string
  field: string
  kind: "text" | "options"
  numeric: boolean
  pattern: RegExp | null
  codes: Set<string> | null
  maxLength: number | null
}

export interface Match {
  field: FieldSpec
  value: string
}

export interface Word {
  /// Where the word starts in the session's whole copy: stable as old copy is
  /// dropped from the front.
  at: number
  text: string
  kind: WordKind
  level?: Level
  /// A call heard more than once, or an exchange value the station sent
  /// before or the next in its run of serials: not a single reading.
  repeated?: boolean
  /// The call as it would be logged.
  call?: string
  /// The fields an exchange word fills, the one it was read as first.
  matches?: Match[]
  /// Read from text the modem may still read differently.
  pending?: boolean
}

/// The fields `getExchangeFields` answered with that copy can fill: theirs, not
/// the ones we send.
export function fieldsOf(fields: readonly ExchangeField[]): FieldSpec[] {
  const specs: FieldSpec[] = []
  for (const control of fields) {
    const input = control.input as unknown as Record<string, unknown>
    if (input.kind !== "text" && input.kind !== "options") continue
    if (input.ourExchange === true || typeof input.refType !== "string" || typeof input.field !== "string") continue
    const options = Array.isArray(input.options) ? input.options : null
    specs.push({
      key: control.key,
      label: control.shortLabel ?? control.label,
      refType: input.refType,
      field: input.field,
      kind: input.kind,
      numeric: input.numeric === true,
      pattern: patternOf(input.pattern),
      codes: options != null ? new Set(options.map((option) => String((option as { code?: unknown }).code ?? "").toUpperCase()).filter((code) => code !== "")) : null,
      maxLength: typeof input.maxLength === "number" ? input.maxLength : null,
    })
  }
  return specs
}

function patternOf(pattern: unknown): RegExp | null {
  if (typeof pattern !== "string" || pattern === "") return null
  try {
    return new RegExp(`^(?:${pattern})$`, "i")
  } catch {
    // The app disables a malformed pattern rather than refusing the field.
    return null
  }
}

/// Cut numbers, the letters CW sends for digits to save time.
const CUT: Record<string, string> = { T: "0", O: "0", A: "1", U: "2", V: "3", E: "5", B: "7", D: "8", N: "9" }

/// `token` as digits, cut numbers read as the digits they stand for: only
/// where it already holds a digit, since a word of letters alone (`TEA`,
/// `NE`) is far more often a word than a number.
export function digitsOf(token: string): string | null {
  const up = token.toUpperCase()
  if (/^\d+$/.test(up)) return up
  if (!/\d/.test(up) || !/^[0-9TOAUVEBDN]+$/.test(up)) return null
  return [...up].map((c) => CUT[c] ?? c).join("")
}

/// The signal report that opens an exchange: `5NN`, `599` and their mixes,
/// and `ENN` for a cut 5.
export function isReport(token: string): boolean {
  return /^[5E][N9]{2}$/i.test(token)
}

/// Words a contest QSO is made of that are never a call or an exchange.
const PROCEDURE = new Set([
  "CQ",
  "TEST",
  "DE",
  "TU",
  "TNX",
  "TKS",
  "K",
  "KN",
  "BK",
  "R",
  "RR",
  "QRZ",
  "AGN",
  "NR",
  "73",
  "GL",
  "EE",
  "QSL",
  "UR",
  "FB",
  "OP",
  "SK",
  "AR",
  "BT",
  "PSE",
  "HW",
  "CFM",
  "ES",
  "?",
])

/// Words that end an exchange: the station has finished sending it.
const CLOSING = new Set(["TU", "TNX", "TKS", "BK", "K", "KN", "73", "CQ", "TEST", "DE", "QRZ", "AGN", "?", "SK"])

const CALL_SHAPE = /^(?:[A-Z0-9]{1,4}\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]{0,4}[A-Z](?:\/[A-Z0-9]{1,4})?$/

/// `token` as a callsign, or null when it is not shaped like one.
export function callOf(token: string): string | null {
  const up = token.toUpperCase()
  if (up.length < 3 || up.length > 14 || PROCEDURE.has(up) || isReport(up) || !CALL_SHAPE.test(up)) return null
  const parsed = parseCallsign(up) as { baseCall?: string } | undefined
  return parsed?.baseCall ? up : null
}

/// The value `field` takes from `token`, or null when the field would not
/// take it.
export function acceptValue(field: FieldSpec, token: string): string | null {
  const up = token.toUpperCase()
  if (field.codes != null) {
    if (field.codes.has(up)) return up
    const digits = digitsOf(up)
    return digits != null && field.codes.has(digits) ? digits : null
  }
  if (field.numeric) {
    const digits = digitsOf(up)
    if (digits == null) return null
    const value = String(Number(digits))
    if (field.maxLength != null && value.length > field.maxLength) return null
    if (field.pattern != null && !field.pattern.test(value) && !field.pattern.test(digits)) return null
    return value
  }
  if (field.pattern != null) return field.pattern.test(up) ? up : null
  if (field.maxLength != null && up.length > field.maxLength) return null
  return /^[A-Z]+$/.test(up) ? up : null
}

/// A field that takes any word, a name: matching one says little.
function loose(field: FieldSpec): boolean {
  return field.codes == null && !field.numeric && field.pattern == null
}

/// How far apart two serials sent to consecutive callers can be and still
/// read as one run of numbers.
const SEQUENCE_STEP = 50

export interface AnalyzeOptions {
  /// Where `text` starts in the session's whole copy.
  base?: number
  /// Where the text the modem may still read differently starts, in the
  /// session's whole copy.
  pendingFrom?: number
  /// The exchange fields for a contact with `call`, or with no call known.
  fieldsFor?: (call: string | null) => FieldSpec[]
  /// The modem's confidence in the text at `at`, 0 to 1, where it says.
  confidenceAt?: (at: number, length: number) => number | null
  /// How often each call was heard in all the copy read beside `text`, as
  /// `countCalls` counts it: a call one station sends and another answers
  /// with is heard twice. Omitted, only `text` counts.
  heard?: ReadonlyMap<string, number>
}

/// How often each call is heard in `texts`, together.
export function countCalls(texts: readonly string[]): Map<string, number> {
  const heard = new Map<string, number>()
  for (const text of texts) {
    for (const found of text.matchAll(/\S+/g)) {
      const call = callOf(found[0])
      if (call != null) heard.set(call, (heard.get(call) ?? 0) + 1)
    }
  }
  return heard
}

/// The words of `text`, each with what it was read as.
export function analyze(text: string, options: AnalyzeOptions = {}): Word[] {
  const base = options.base ?? 0
  const pendingFrom = options.pendingFrom ?? Number.POSITIVE_INFINITY
  const fieldsFor = options.fieldsFor ?? (() => [])
  const words: Word[] = []
  for (const found of text.matchAll(/\S+/g)) {
    const at = base + (found.index ?? 0)
    const token = found[0]
    const word: Word = { at, text: token, kind: "word" }
    if (at + token.length > pendingFrom) word.pending = true
    const call = callOf(token)
    if (call != null) {
      word.kind = "call"
      word.call = call
    } else if (isReport(token)) {
      word.kind = "report"
    }
    words.push(word)
  }

  const heard = options.heard ?? countCalls([text])
  for (const word of words) {
    if (word.call == null) continue
    word.level = Math.min(3, heard.get(word.call)!) as Level
    word.repeated = heard.get(word.call)! > 1
  }

  readExchanges(words, fieldsFor)

  if (options.confidenceAt != null) {
    for (const word of words) {
      if (word.level == null) continue
      const confidence = options.confidenceAt(word.at, word.text.length)
      if (confidence == null) continue
      // The modem's own doubt caps what repetition would claim.
      const cap: Level = confidence < 0.4 ? 1 : confidence < 0.7 ? 2 : 3
      word.level = Math.min(word.level, cap) as Level
    }
  }
  return words
}

/// Marks the words after each report that fill the contest's fields, and how
/// sure each is: a value the station sent before (a zone, a state) or the
/// next in a run of serials is more likely right than one heard once.
function readExchanges(words: Word[], fieldsFor: (call: string | null) => FieldSpec[]): void {
  const sent = new Map<string, string[]>()
  let call: string | null = null
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (word.kind === "call") call = word.call!
    if (word.kind !== "report") continue
    const fields = fieldsFor(call)
    if (fields.length === 0) continue
    let next = 0
    for (let j = i + 1; j < words.length && j <= i + fields.length + 2; j++) {
      const candidate = words[j]
      if (candidate.kind !== "word" || CLOSING.has(candidate.text.toUpperCase())) break
      const matches: Match[] = []
      let inOrder = false
      for (let f = 0; f < fields.length; f++) {
        const value = acceptValue(fields[f], candidate.text)
        if (value == null) continue
        if (f >= next && !inOrder) {
          inOrder = true
          matches.unshift({ field: fields[f], value })
          next = f + 1
        } else {
          matches.push({ field: fields[f], value })
        }
      }
      if (matches.length === 0) continue
      candidate.kind = "exchange"
      candidate.matches = matches
      const { field, value } = matches[0]
      const before = sent.get(field.key) ?? []
      let level: Level = inOrder && !loose(field) ? 2 : 1
      if (before.includes(value)) {
        level = loose(field) ? 2 : 3
        candidate.repeated = true
      } else if (field.numeric && before.length > 0) {
        const step = Number(value) - Number(before[before.length - 1])
        if (step > 0 && step <= SEQUENCE_STEP) {
          level = 3
          candidate.repeated = true
        }
      }
      candidate.level = level
      sent.set(field.key, [...before, value])
    }
  }
}

/// The call the copy is about now: the last one heard, preferring one heard
/// more than once.
export function currentCall(words: readonly Word[]): string | null {
  let last: string | null = null
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i]
    if (word.call == null) continue
    if ((word.level ?? 1) >= 2) return word.call
    last ??= word.call
  }
  return last
}

/// The calls whose exchanges the copy holds: each call heard last before a
/// report, and null where a report comes before any call.
export function callsBeforeReports(text: string): (string | null)[] {
  const calls = new Set<string | null>()
  let call: string | null = null
  for (const found of text.matchAll(/\S+/g)) {
    const token = found[0]
    const asCall = callOf(token)
    if (asCall != null) call = asCall
    else if (isReport(token)) calls.add(call)
  }
  return [...calls]
}
