// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The province a station is likely to send: what it sent before, from Super
// Check History's call history file (supercheckhistory.com, in N1MM Logger+'s
// format) and from the log, the one the lookup has it in, or the one its
// callsign names.
//
// Offered as a suggestion the operator overwrites, never as the exchange
// itself: log what you copy.
//
// Separate from index.ts so it can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { HookContext, JSONValue } from "@ham2k/extension-sdk"
import { priorSent } from "@ham2k/lib-contest-exchange"

import { TYPE } from "./type.ts"
import { isPortableElsewhere, lookupProvince, normalizeProvince, prefixProvince, sendsProvince } from "./exchange.ts"

/// What a station sent, by call: its province. A plain string per call: the
/// host caches this as JSON and replays it at every start.
export type HistoryIndex = Record<string, string>

/// Where the file is published.
export const HISTORY_URL = 'https://supercheckhistory.com/downloads/N1MM/CANADA-WINTER.txt'

/// Parses a call history file in N1MM's format into a [HistoryIndex].
///
/// The `!!Order!!` line names the columns — `!!Order!!,Call,Exch1,UserText`
/// in today's file, `Exch1` being the province — and is read rather than
/// assumed, case aside, as N1MM reads it. Lines starting `#` are comments,
/// other `!!` lines are N1MM import directives, and either separator, comma
/// or semicolon, is accepted. A row whose province is not one of the thirteen
/// is skipped.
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
    const province = normalizeProvince(column('exch1'))
    if (call && province) index[call] = province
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

/// The province [call] sent in an earlier running, or ''. A portable call the
/// file does not list finds nothing under the plain call: the province is
/// wherever the station is today.
export function historyFor(call: string): string {
  const upper = call.trim().toUpperCase()
  if (!upper || !index) return ''
  return index[upper] ?? ''
}

/// The province [their] station is likely to send, best source first: the
/// State on the contact itself, [here] (sent earlier in this operation), the
/// call history file, the lookup, [before] (sent in an earlier running) and
/// the one its prefix names. '' for a station that sends a serial.
///
/// The prefix comes last because a station that moves can keep its call, and
/// ahead of the lookup only for one signing from another call area: there it
/// says where the station is today, and the lookup knows its home address.
export function likelyProvince(their: Record<string, JSONValue>, { here = '', before = '' } = {}): string {
  const call = typeof their.call === 'string' ? their.call : ''
  if (!call || !sendsProvince(call)) return ''
  return normalizeProvince(their.state)
    || here
    || historyFor(call)
    || (isPortableElsewhere(call) ? prefixProvince(call) : '')
    || lookupProvince(their)
    || before
    || prefixProvince(call)
}

/// The province to offer [qso]'s station in [operation]: [likelyProvince],
/// with what the log says it sent.
export async function suggestedProvince(
  ctx: HookContext,
  operation: Record<string, JSONValue>,
  qso: Record<string, JSONValue> | undefined,
): Promise<string> {
  const their = (qso?.their as Record<string, JSONValue>) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  if (!call || !sendsProvince(call)) return ''
  const { here, before } = await priorSent(ctx, {
    call,
    operation,
    qso,
    refTypes: [TYPE],
    read: { province: (ref) => normalizeProvince(ref.theirLocation) },
  })
  return likelyProvince(their, { here: here.province, before: before.province })
}
