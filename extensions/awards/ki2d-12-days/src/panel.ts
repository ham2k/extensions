// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The 12 Days panel: the year's twelve gifts and bonus stations as cards
// (./scene.ts), each marked once worked, with the bands worked, and lit
// while the station is spotted, with its latest spot in each mode, those in
// the mode being logged in bold. Tapping a card puts the station in the
// logging fields, tuned to its spot in the mode being logged, else to its
// newest, or on the band in use when it has none.
//
// The mode being logged is the logging fields', which follow the radio where
// there is one. The pane reads them only while a station is spotted: the
// draft changes with every pause in typing, and asking for it renders the
// pane each time.
//
// What is worked comes from the log itself, through the same claims the
// checklist keeps (./program.ts), so the pane needs no chasing turned on.
// It reads every operation with contacts in the event's window, and counts
// those made by the station of the operation in front, the checklist's
// holder; with no operation open, every station's.

import type { BoardSpot, HookContext, JSONValue, PanelHook, PanelRenderArgs, PanelSceneEventResult, SettingsField, SuggestedQso } from "@ham2k/extension-sdk"
import { fmtInteger } from "@ham2k/lib-format-tools"

import { modeOf } from "./activator.ts"
import { BACKGROUND } from "./background.ts"
import { tFor } from "./i18n.ts"
import { awardOf, bandsAndModes, baseCallOf, claimsForQso, editionAt, headlineOf, type Edition } from "./program.ts"
import { FALLBACK_COLORS, FALLBACK_ENVIRONMENT, type GiftCard, type Look, appLook, festiveLook, giftsScene, type SceneEnvironment } from "./scene.ts"

export const PANEL_KEY = "gifts"

/// Where the certificates come from: K2RYD issues them.
export const CERTIFICATE_URL = "https://www.qrz.com/db/K2RYD"

/// Spots older than this are not shown on a card.
export const SPOT_MINUTES = 20

/// How a placement is drawn: festive, following the app's light or dark;
/// festive at night whatever the app's brightness; or in the app's colors.
export const LOOKS = ["festive", "night", "app"] as const

function lookField(t: ReturnType<typeof tFor>): SettingsField {
  return { type: "field", fieldType: "select", key: "look", label: t("lookLabel"), value: "festive", options: LOOKS.map((look) => ({ value: look, label: t(`look_${look}`) })) }
}

export function lookFor(config: Record<string, JSONValue> | undefined, environment: PanelRenderArgs["environment"]): Look {
  if (config?.look === "app") return appLook(environment?.colors ?? FALLBACK_COLORS)
  return { ...festiveLook(config?.look === "night" ? "dark" : (environment?.brightness ?? "light")), backdrop: BACKGROUND }
}

/// The host calls a tap makes, passed in so a test can stand in for them.
export interface PanelHost {
  suggestQso(args: { qso: SuggestedQso; operationUuid?: string }): Promise<{ accepted: boolean }>
  updateDraft(patch: Record<string, JSONValue | null>, options?: { replace?: boolean; operationUuid?: string }): Promise<{ accepted: boolean }>
}

type Ctx = Pick<HookContext, "locale" | "getQsos" | "listOperations" | "getSpots">
type Qso = Record<string, JSONValue>

/// The contacts made in [event]'s window: those of every operation with
/// contacts in it, or, on a host that cannot list operations, the open one's.
export async function contactsIn(event: Edition, operation: Record<string, JSONValue> | undefined, ctx: Ctx): Promise<Qso[]> {
  const uuids = ctx.listOperations
    ? (await ctx.listOperations({ limit: 500 }))
        .filter((op) => op.startAtMillisMin != null && op.startAtMillisMax != null && op.startAtMillisMax >= event.from && op.startAtMillisMin < event.until)
        .map((op) => op.uuid)
    : typeof operation?.uuid === "string"
      ? [operation.uuid]
      : []
  const logs = await Promise.all(uuids.map((uuid) => ctx.getQsos?.(uuid)))
  return logs.flatMap((qsos) => qsos ?? []).filter((qso) => typeof qso.startAtMillis === "number" && qso.startAtMillis >= event.from && qso.startAtMillis < event.until)
}

/// The newest spot in each mode of each of [event]'s stations, by base call,
/// newest first (either sideband is SSB); none outside the window, when the
/// calls are someone else's.
export function spotsOf(event: Edition, spots: BoardSpot[], now: number): Record<string, BoardSpot[]> {
  if (now < event.from || now >= event.until) return {}
  const newest: Record<string, Record<string, BoardSpot>> = {}
  for (const spot of spots) {
    const mode = modeOf(spot.mode) ?? ""
    for (const call of String(spot.their?.call ?? "").split(",")) {
      const base = baseCallOf({ call })
      if (!base || !(event.days[base] || event.bonus[base])) continue
      const byMode = (newest[base] ??= {})
      if ((byMode[mode]?.spot?.timeInMillis ?? -Infinity) < (spot.spot?.timeInMillis ?? 0)) byMode[mode] = spot
    }
  }
  const time = (spot: BoardSpot) => spot.spot?.timeInMillis ?? 0
  return Object.fromEntries(Object.entries(newest).map(([call, byMode]) => [call, Object.values(byMode).sort((a, b) => time(b) - time(a))]))
}

/// "14.245" from 14245 kHz; a fraction of a kHz keeps its digit.
export function fmtMHz(khz: number): string {
  return (khz / 1000).toFixed(Number.isInteger(khz) ? 3 : 4)
}

/// What the panel shows, from the contacts, the holder they count for, and
/// the stations' spots.
export function cardsFor(
  { edition, event }: { edition: string; event: Edition },
  qsos: Qso[],
  holder: string | undefined,
  spots: Record<string, BoardSpot[]>,
  now: number,
  t: ReturnType<typeof tFor>,
  /// The mode being logged; unknown, every spot is in bold.
  mode?: string,
) {
  const claims = qsos.flatMap(claimsForQso).filter((claim) => claim.edition === edition && (!holder || claim.holder === holder))
  const card = ([call, station]: [string, { label: string; emoji: string }]): GiftCard => {
    const mine = claims.filter((claim) => claim.ref === call)
    const worked = mine.length > 0
    const confirmed = mine.some((claim) => claim.level === "confirmed")
    const detail = worked ? bandsAndModes(mine.map((claim) => ({ ref: claim.ref, band: claim.band, mode: claim.mode, level: claim.level }))) : undefined
    const onAir = (spots[call] ?? []).flatMap((spot) => {
      if (typeof spot.freq !== "number") return []
      const where = [fmtMHz(spot.freq), modeOf(spot.mode)].filter(Boolean).join(" ")
      const minutes = spot.spot?.timeInMillis ? Math.max(0, Math.floor((now - spot.spot.timeInMillis) / 60_000)) : undefined
      const strong = !mode || modeOf(spot.mode) === mode
      return [{ where, text: minutes == null ? where : `${where} · ${t("minutesAgo", { formatted: fmtInteger(minutes) })}`, strong }]
    })
    const where = onAir.length ? onAir.map((each) => each.where).join(", ") : undefined
    return {
      call,
      emoji: station.emoji,
      label: station.label,
      worked,
      confirmed,
      ...(detail ? { detail } : {}),
      ...(onAir.length ? { spots: onAir.map(({ text, strong }) => ({ text, strong })) } : {}),
      description: [call, station.label, t(confirmed ? "confirmed" : worked ? "worked" : "notWorked"), ...(detail ? [detail] : []), ...(where ? [t("onAir", { where })] : [])].join(", "),
    }
  }
  const days = Object.entries(event.days).map(card)
  const bonus = Object.entries(event.bonus).map(card)
  const daysWorked = days.filter((gift) => gift.worked).length
  const bonusWorked = bonus.filter((gift) => gift.worked).length
  const award = awardOf(daysWorked, bonusWorked, event)
  return {
    heading: t("panelHeading", { year: edition }),
    headline: headlineOf(event, daysWorked, bonusWorked, now, t),
    ...(award ? { award: t(award), awardDescription: t("awardLink", { award: t(award) }) } : {}),
    days,
    bonus,
  }
}

/// The operation's first station call, as the app's checklist takes it: the
/// call its contacts are logged under. The whole field, with several calls,
/// is a holder no contact claims under.
export function holderOf(operation: Record<string, JSONValue> | undefined): string | undefined {
  return typeof operation?.stationCall === "string" ? baseCallOf({ call: operation.stationCall.split(",")[0] }) : undefined
}

/// The spot a tap tunes to: the one in the mode being logged, else the newest.
export function spotToTune(spots: BoardSpot[] | undefined, mode: string | undefined): BoardSpot | undefined {
  return (mode && spots?.find((spot) => modeOf(spot.mode) === mode)) || spots?.[0]
}

async function spotsNow(event: Edition, now: number, ctx: Ctx): Promise<Record<string, BoardSpot[]>> {
  if (now < event.from || now >= event.until || !ctx.getSpots) return {}
  return spotsOf(event, await ctx.getSpots({ filter: "sources", maxAgeMinutes: SPOT_MINUTES }), now)
}

export function twelveDaysPanel(host: PanelHost): PanelHook {
  return {
    async getPanels(_args, ctx) {
      const t = tFor(ctx)
      return [
        {
          key: PANEL_KEY,
          title: t("panelTitle"),
          description: t("panelDescription"),
          icon: "gift",
          on: ["operation", "qsoLogged", "spots", "tick:3600"],
          form: [lookField(t)],
        },
      ]
    },

    async render(args: PanelRenderArgs, ctx) {
      const t = tFor(ctx)
      const now = args.clock?.nowMillis ?? Date.now()
      const at = editionAt(now)
      const operation = args.operation as Record<string, JSONValue> | undefined
      const [qsos, spots] = await Promise.all([contactsIn(at.event, operation, ctx), spotsNow(at.event, now, ctx)])
      const content = cardsFor(at, qsos, holderOf(operation), spots, now, t, modeOf(args.qso?.mode))
      const environment = (args.environment as SceneEnvironment | undefined) ?? FALLBACK_ENVIRONMENT
      const spotted = Object.values(spots).some((each) => each.length > 0)
      return {
        kind: "scene",
        title: t("panelTab"),
        scene: giftsScene(content, environment, lookFor(args.config, args.environment)),
        // The mode being logged, only while there is a spot to bold.
        ...(spotted ? { triggers: ["qso"] } : {}),
      }
    },

    // `openUrl` (extension API 31) is newer than the SDK's types here.
    async onEvent(args, ctx): Promise<PanelSceneEventResult & { openUrl?: string }> {
      if (args.event.controlId === "certificate") return { values: {}, openUrl: CERTIFICATE_URL }
      const call = args.event.controlId.startsWith("card-") ? args.event.controlId.slice("card-".length) : undefined
      if (!call || args.event.action !== "pick") return { values: {} }
      const now = args.clock?.nowMillis ?? Date.now()
      const spot = spotToTune((await spotsNow(editionAt(now).event, now, ctx))[call], modeOf(args.qso?.mode))
      const theirs = spot ? String(spot.their.call).split(",").find((each) => baseCallOf({ call: each }) === call) : undefined
      const operationUuid = typeof args.operation?.uuid === "string" ? args.operation.uuid : undefined
      const where = operationUuid ? { operationUuid } : {}
      if (spot && typeof spot.freq === "number") {
        // On the air: as tapping the spot does, tuned to it.
        const qso: SuggestedQso = { their: { call: theirs ?? call }, freq: spot.freq, ...(spot.band ? { band: spot.band } : {}), ...(spot.mode ? { mode: spot.mode } : {}) }
        const { accepted } = await host.suggestQso({ qso, ...where })
        // The pane says the tap failed: the operation is no longer the one
        // in front, or none is open.
        if (!accepted) throw new Error(`12 Days: ${call} could not be put in the logging fields: no operation is open`)
      } else {
        // A new contact, from a suggestion with no frequency or a replacing
        // draft, starts with no band; setting the call alone, as typing it
        // does, keeps the band and mode in use.
        const { accepted } = await host.updateDraft({ their: { call } }, where)
        // A logged contact is open in place of the one being typed, or the
        // operation is no longer open.
        if (!accepted) throw new Error(`12 Days: ${call} could not be put in the logging fields: no contact is being typed in this operation`)
      }
      return { values: {} }
    },
  }
}
