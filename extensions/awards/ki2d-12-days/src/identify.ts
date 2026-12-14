// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// For the operator of one of the event's stations: a reminder on the FYI
// line, every ten minutes while they are on the air, to identify with their
// own call ("Identify as KI2D"), as a special-event call is signed with the
// operator's own.
//
// On the air means a contact logged in the last ten minutes. The first
// reminder comes ten minutes after the assistant sees the operator on the
// air, and one every ten minutes after that until they stop.

import type { FyiMessageParams, HookContext, JSONValue, ObserveArgs } from "@ham2k/extension-sdk"

import type { FyiHost } from "./assistant.ts"

import { upper } from "./activator.ts"
import { tFor } from "./i18n.ts"

export const IDENTIFY_MINUTES = 10
const IDENTIFY_MILLIS = IDENTIFY_MINUTES * 60_000
const FYI_KEY = "identify"
/// How long a reminder stays up unless the operator dismisses it.
const FYI_SECONDS = 2 * 60

/// Whether a reminder is due at [now], from when the current stretch on the
/// air was first seen or last reminded of ([since]) and the last contact; and
/// what to remember for next time, nothing once the operator is off the air.
export function identifyDue(since: number | undefined, lastContactAt: number | undefined, now: number): { due: boolean; since?: number } {
  if (lastContactAt == null || now - lastContactAt >= IDENTIFY_MILLIS) return { due: false }
  if (since == null) return { due: false, since: now }
  return now - since >= IDENTIFY_MILLIS ? { due: true, since: now } : { due: false, since }
}

/// "Identify as KI2D", or, with no operator call set, with their own.
export function identifyMessage(operation: Record<string, JSONValue>, ctx: Pick<HookContext, "locale">): FyiMessageParams {
  const t = tFor(ctx)
  const call = upper(operation.operatorCall)
  return {
    key: FYI_KEY,
    category: "warning",
    icon: "account-voice",
    text: call ? t("identify", { call }) : t("identifyOwn"),
    expiresInSeconds: FYI_SECONDS,
  }
}

/// The reminders for each open operation, as the assistant observes it.
export function identifyWatch(host: FyiHost) {
  const since = new Map<string, number>()
  return async ({ operation, clock }: ObserveArgs, ctx: HookContext, station: string | undefined) => {
    const uuid = typeof operation.uuid === "string" ? operation.uuid : ""
    if (!uuid) return
    const lastContactAt = typeof operation.startAtMillisMax === "number" ? operation.startAtMillisMax : undefined
    const next = station ? identifyDue(since.get(uuid), lastContactAt, clock?.nowMillis ?? Date.now()) : { due: false }
    if (next.since == null) since.delete(uuid)
    else since.set(uuid, next.since)
    if (next.due) await host.fyi.post(identifyMessage(operation, ctx))
  }
}
