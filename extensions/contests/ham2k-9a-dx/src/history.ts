// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What a station sent before, offered while logging: the county each 9A
// station sent in earlier runnings, from Super Check History's call history
// file (supercheckhistory.com, in N1MM Logger+'s format), and whatever a
// station sent earlier in this operation or in an earlier one.
//
// Offered as a suggestion the operator overwrites, never as the exchange
// itself: log what you copy.
//
// Separate from index.ts so it can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { HookContext, JSONValue } from "@ham2k/extension-sdk"
import { priorSent } from "@ham2k/lib-contest-exchange"

import { TYPE } from "./type.ts"
import { guessedZone, normalizeCounty, normalizeZone } from "./exchange.ts"

/// What a station sent, by call: its county. A plain string per call: the
/// host caches this as JSON and replays it at every start.
export type HistoryIndex = Record<string, string>

/// Where the file is published.
export const HISTORY_URL = 'https://supercheckhistory.com/downloads/N1MM/9A-DX.txt'

/// Parses a call history file in N1MM's format into a [HistoryIndex].
///
/// The `!!Order!!` line names the columns — `!!Order!!,Call,Exch1,UserText`
/// in today's file, `Exch1` being the county — and is read rather than
/// assumed, case aside, as N1MM reads it. Lines starting `#` are comments,
/// other `!!` lines are N1MM import directives, and either separator, comma
/// or semicolon, is accepted. A row whose county is not one of the 34 is
/// skipped.
export function parseHistory(body: string): HistoryIndex {
  let columns = ['call', 'exch1']
  const index: HistoryIndex = {}
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const fields = line.split(/[,;]/).map((field) => field.trim())
    if (/^!!order!!$/i.test(fields[0])) {
      columns = fields.slice(1).map((name) => name.toLowerCase())
      continue
    }
    if (line.startsWith('!!')) continue

    const column = (name: string) => {
      const at = columns.indexOf(name)
      return at >= 0 ? fields[at] ?? '' : ''
    }
    const call = column('call').toUpperCase()
    const county = normalizeCounty(column('exch1'))
    if (call && county) index[call] = county
  }
  return index
}

let index: HistoryIndex | undefined

export function loadHistory(data: unknown): void {
  index = (data as HistoryIndex | null) ?? {}
}

export function removeHistory(): void {
  index = undefined
}

/// The county [call] sent in an earlier running, or ''. A portable call the
/// file does not list finds nothing under the plain call: the county is
/// wherever the station is today.
export function historyFor(call: string): string {
  const upper = call.trim().toUpperCase()
  if (!upper || !index) return ''
  return index[upper] ?? ''
}

function theirCall(qso: Record<string, JSONValue> | undefined): string {
  const their = (qso?.their as Record<string, JSONValue>) ?? {}
  return typeof their.call === 'string' ? their.call : ''
}

/// The county to offer a 9A station: what it sent earlier in THIS operation,
/// on another band or mode; else Super Check History's file; else what it
/// sent in an earlier running.
export async function suggestedCounty(
  ctx: HookContext,
  operation: Record<string, JSONValue>,
  qso: Record<string, JSONValue> | undefined,
): Promise<string> {
  const call = theirCall(qso)
  const { here, before } = await priorSent(ctx, {
    call,
    operation,
    qso,
    refTypes: [TYPE],
    read: { county: (ref) => normalizeCounty(ref.theirCounty) },
  })
  return here.county || historyFor(call) || before.county
}

/// The zone to offer any other station: what it sent earlier in THIS
/// operation; else the lookup's or the country file's zone; else what it
/// sent in an earlier running. A zone says where the station is, which can
/// change, and the lookup is the fresher word on it.
export async function suggestedZone(
  ctx: HookContext,
  operation: Record<string, JSONValue>,
  qso: Record<string, JSONValue> | undefined,
): Promise<string> {
  const their = (qso?.their as Record<string, JSONValue>) ?? {}
  const { here, before } = await priorSent(ctx, {
    call: theirCall(qso),
    operation,
    qso,
    refTypes: [TYPE],
    read: { zone: (ref) => normalizeZone(ref.theirZone) },
  })
  return here.zone || guessedZone(their) || before.zone
}
