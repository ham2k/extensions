// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// The CW Decoder pane: a lane of copy for each station the radio's CW modem
// reads in the passband, or for the one at the operator's pitch, each call
// and exchange word in it weighted by how sure the copy is of it,
// each call green, or grey and struck out when it would be a dupe, and a
// click on one filling its field in the logging set of the radio the pane
// reads.

import type {
  CandidateVerdict,
  ExchangeField,
  HookContext,
  JSONValue,
  LoggingDraft,
  LoggingSet,
  ModemHandle,
  ModemOpenOptions,
  PanelEnvironment,
  PanelHook,
  PanelScene,
  PanelSceneEvent,
  PanelSceneLayoutNode,
  PanelSceneTextRun,
} from "@ham2k/extension-sdk"

import { analyze, callsBeforeReports, countCalls, type FieldSpec, fieldsOf, type Level, type Word } from "./analyze.ts"
import { tFor } from "./i18n.ts"
import { DecoderSession, DEFAULT_PITCH, type Lane, type Listen, PITCH_RANGE, type Radio } from "./session.ts"

export const PANEL_KEY = "ki2d-cw-decoder"

/// How long the exchange fields for one call are trusted before asking the
/// operation again: its contest may change under the pane.
const FIELDS_FRESH_MILLIS = 30_000

/// At most this many calls' exchange fields asked for in one render: the
/// copy kept rarely holds more exchanges than that.
const FIELD_ASKS_MAX = 6

/// How long a call's dupe verdict stands while no contact is logged: an edit
/// to the log, or the contest's own rules, may change it meanwhile.
const DUPES_FRESH_MILLIS = 15_000

/// `ctx.scoreCandidates` takes at most this many calls at a time; the copy
/// kept rarely holds more.
const SCORE_MAX = 20

export interface DecoderHost {
  modems: { open(kind: "cw", options?: ModemOpenOptions): ModemHandle }
  updateDraft(patch: Record<string, JSONValue>, options?: { replace?: boolean; set?: LoggingSet; operationUuid?: string }): Promise<{ accepted: boolean }>
  getDraft(options?: { set?: LoggingSet; operationUuid?: string }): Promise<LoggingDraft | null>
  log(message: string): void
}

type T = ReturnType<typeof tFor>

interface Held {
  session: DecoderSession
  /// The words the last render showed, by run id, for a click to find.
  words: Map<string, Word>
}

export function createDecoder(host: DecoderHost, now: () => number = () => Date.now()): PanelHook & { sessions: Map<string, Held> } {
  const sessions = new Map<string, Held>()
  const fieldCache = new Map<string, { at: number; fields: FieldSpec[] }>()
  const dupeCache = new Map<string, { at: number; dupe: boolean }>()
  const report = (error: unknown) => host.log(`cw-decoder: ${error instanceof Error ? error.message : String(error)}`)

  function open(instanceId: string, config: Record<string, JSONValue>): Held {
    const held = sessions.get(instanceId)
    if (held != null) return held
    const session = new DecoderSession(
      { open: (kind, options) => host.modems.open(kind, options), report, now },
      {
        radio: config.radio === "B" ? "B" : "A",
        listen: config.listen === "pitch" ? "pitch" : "all",
        pitch: typeof config.pitch === "number" ? config.pitch : DEFAULT_PITCH,
      },
    )
    const created = { session, words: new Map<string, Word>() }
    sessions.set(instanceId, created)
    session.open()
    return created
  }

  function close(instanceId: string): void {
    sessions.get(instanceId)?.session.close()
    sessions.delete(instanceId)
  }

  /// The exchange fields of the operation's contest for a contact with
  /// `call`, by call, asked once and kept a while.
  async function exchangeFields(calls: (string | null)[], ctx: HookContext, operationUuid: string | undefined): Promise<Map<string | null, FieldSpec[]>> {
    const fields = new Map<string | null, FieldSpec[]>()
    for (const call of calls.slice(-FIELD_ASKS_MAX)) {
      const key = `${operationUuid ?? ""}|${call ?? ""}`
      const cached = fieldCache.get(key)
      if (cached != null && now() - cached.at < FIELDS_FRESH_MILLIS) {
        fields.set(call, cached.fields)
        continue
      }
      let asked: ExchangeField[] | null = null
      try {
        asked = (await ctx.getExchangeFields?.(call != null ? { their: { call } } : {}, operationUuid != null ? { operationUuid } : {})) ?? null
      } catch (error) {
        report(error)
      }
      // Null is "could not ask": ask again next render rather than keep no fields.
      if (asked == null) continue
      const specs = fieldsOf(asked)
      fieldCache.set(key, { at: now(), fields: specs })
      fields.set(call, specs)
    }
    return fields
  }

  /// Whether a contact with each of `calls` would be a dupe on the band and
  /// mode of the radio's logging set, by the operation's scorers. A call is
  /// missing while they cannot say: the operation is not in front, or is
  /// still being scored.
  async function dupesOf(
    calls: string[],
    ctx: HookContext,
    operationUuid: string | undefined,
    qso: Record<string, JSONValue> | null | undefined,
    qsoCount: number,
  ): Promise<Map<string, boolean>> {
    const dupes = new Map<string, boolean>()
    const score = ctx.scoreCandidates?.bind(ctx)
    if (score == null) return dupes
    const band = typeof qso?.band === "string" ? qso.band : undefined
    const mode = typeof qso?.mode === "string" ? qso.mode : undefined
    // A contact logged makes a dupe of its call at once, so the count keys it.
    const keyOf = (call: string) => [operationUuid ?? "", qsoCount, band ?? "", mode ?? "", call].join("|")
    const asking: string[] = []
    for (const call of new Set(calls)) {
      const cached = dupeCache.get(keyOf(call))
      if (cached != null && now() - cached.at < DUPES_FRESH_MILLIS) dupes.set(call, cached.dupe)
      else asking.push(call)
    }
    const latest = asking.slice(-SCORE_MAX)
    if (latest.length === 0) return dupes
    const candidates = Object.fromEntries(latest.map((call) => [call, { their: { call }, ...(band != null ? { band } : {}), ...(mode != null ? { mode } : {}) }]))
    let verdicts: Record<string, CandidateVerdict> | null = null
    try {
      verdicts = await score(candidates, operationUuid != null ? { operationUuid } : {})
    } catch (error) {
      report(error)
    }
    if (verdicts == null) return dupes
    for (const call of latest) {
      // No verdict is no scorer with anything to say: not a dupe.
      const verdict = verdicts[call]
      const dupe = verdict != null && (verdict.alerts.includes("duplicate") || verdict.notices.includes("duplicate"))
      dupeCache.set(keyOf(call), { at: now(), dupe })
      dupes.set(call, dupe)
    }
    return dupes
  }

  return {
    sessions,

    async getPanels(_args, ctx) {
      const t = tFor(ctx)
      return [{ key: PANEL_KEY, title: t("title"), description: t("description"), icon: "waveform", on: ["tick:1", "qsoLogged"] }]
    },

    async onPlacement(args) {
      if (args.placed) open(args.instanceId, args.config)
      else close(args.instanceId)
    },

    async render(args, ctx) {
      const t = tFor(ctx)
      const held = args.instanceId != null ? open(args.instanceId, args.config ?? {}) : undefined
      if (held == null || args.environment == null) return { kind: "markdown", content: `_${t("starting")}_` }
      const { session } = held
      const lanes = session.shown()
      const operationUuid = typeof args.operation?.uuid === "string" ? args.operation.uuid : undefined
      const fields = await exchangeFields(
        lanes.flatMap((lane) => callsBeforeReports(lane.text)),
        ctx,
        operationUuid,
      )
      // A call one station sends and another answers with is heard twice.
      const heard = countCalls(lanes.map((lane) => lane.text))
      const read = lanes.map((lane) => ({
        lane,
        words: analyze(lane.text, {
          base: lane.base,
          pendingFrom: lane.base + lane.copy.length,
          fieldsFor: (call) => fields.get(call) ?? fields.get(null) ?? [],
          confidenceAt: (at, length) => lane.confidenceAt(at, length),
          heard,
        }),
      }))
      held.words = new Map(
        read.flatMap(({ lane, words }) => words.filter((word) => word.kind === "call" || word.kind === "exchange").map((word) => [runId(lane, word), word] as const)),
      )
      const draft = await draftOf(host, session.radio, operationUuid).catch((error: unknown) => (report(error), null))
      const calls = read.flatMap(({ words }) => words.flatMap((word) => (word.kind === "call" && word.call != null ? [word.call] : [])))
      const dupes = await dupesOf(calls, ctx, operationUuid, draft?.qso ?? args.qso, args.qsoCount)
      return { kind: "scene", scene: sceneOf(session, read, dupes, args.environment, t) }
    },

    async onEvent(args, ctx) {
      const t = tFor(ctx)
      const held = args.instanceId != null ? sessions.get(args.instanceId) : undefined
      if (held == null) throw new Error(t("starting"))
      const operationUuid = typeof args.operation?.uuid === "string" ? args.operation.uuid : undefined
      const config = await handle(held, args.event, args.config ?? {}, operationUuid, host)
      return { values: {}, ...(config != null ? { config } : {}) }
    },
  }
}

/// Acts on what the operator did; the placement's config when it changes.
async function handle(
  held: Held,
  event: PanelSceneEvent,
  config: Record<string, JSONValue>,
  operationUuid: string | undefined,
  host: DecoderHost,
): Promise<Record<string, JSONValue> | null> {
  const { session } = held
  switch (event.action) {
    case "radio": {
      const radio: Radio = event.text === "B" ? "B" : "A"
      session.setRadio(radio)
      return { ...config, radio }
    }
    case "listen": {
      const listen: Listen = event.text === "pitch" ? "pitch" : "all"
      await session.setListen(listen)
      return { ...config, listen }
    }
    case "pitch":
      // A tone out of range is not read: the field goes back to the one read.
      return (await session.setPitch(Number(event.text))) ? { ...config, listen: session.listen, pitch: session.pitch } : null
    case "follow": {
      // Reads only the station of the lane, at its tone.
      const lane = event.layer?.startsWith("lane:") ? session.lane(Number(event.layer.slice(5))) : undefined
      if (lane?.audioHz == null) return null
      return (await session.setPitch(lane.audioHz)) ? { ...config, listen: session.listen, pitch: session.pitch } : null
    }
    case "start":
      await session.start()
      return null
    case "clear":
      session.clear()
      return null
  }
  const word = event.layer != null ? held.words.get(event.layer) : undefined
  if (word == null) return null
  if (event.action === "call" && word.call != null) {
    await fill(host, { their: { call: word.call } }, session.radio, operationUuid)
  } else if (event.action.startsWith("field:")) {
    const match = word.matches?.find((candidate) => `field:${candidate.field.key}` === event.action)
    if (match == null) return null
    const draft = await draftOf(host, session.radio, operationUuid)
    // Nothing being composed there: an existing QSO is open, or no operation.
    if (draft == null) return null
    const refs = Array.isArray(draft.qso?.refs) ? (draft.qso.refs as Record<string, JSONValue>[]).map((ref) => ({ ...ref })) : []
    const ref = refs.find((candidate) => candidate.type === match.field.refType)
    if (ref != null) ref[match.field.field] = match.value
    else refs.push({ type: match.field.refType, [match.field.field]: match.value })
    // A list of refs replaces the draft's whole: every other ref goes back as it was.
    await fill(host, { refs }, draft.set, operationUuid)
  }
  return null
}

/// Lays `patch` over the contact of the radio's logging set. Without SO2R
/// there is only set A, the logging radio's: a pane reading Radio B then
/// fills that one.
async function fill(host: DecoderHost, patch: Record<string, JSONValue>, set: LoggingSet, operationUuid: string | undefined): Promise<void> {
  const where = operationUuid != null ? { operationUuid } : {}
  if ((await host.updateDraft(patch, { ...where, set })).accepted || set === "A") return
  await host.updateDraft(patch, where)
}

async function draftOf(host: DecoderHost, set: LoggingSet, operationUuid: string | undefined): Promise<LoggingDraft | null> {
  const where = operationUuid != null ? { operationUuid } : {}
  return (await host.getDraft({ ...where, set })) ?? (set === "A" ? null : await host.getDraft(where))
}

/// A word's run: the lane's key and where the word is in the lane's copy,
/// which stays put as old copy is dropped.
export function runId(lane: Lane, word: Word): string {
  return `${lane.key}:${word.at}`
}

/// How sure the copy is of a word, as its weight: a word read once is
/// thinner than the copy around it, one read again and again as bold as the
/// mono face draws.
export const WEIGHTS: Record<Level, number> = { 1: 300, 2: 500, 3: 700 }

/// The copy as runs: each call and exchange word its own, weighted by how
/// sure the copy is of it, each call green, or grey and struck out when
/// `dupes` says it would be a dupe, and the text between merged into plain
/// runs.
export function runsOf(lane: Lane, words: readonly Word[], dupes: ReadonlyMap<string, boolean>, t: T): PanelSceneTextRun[] {
  const { text, base } = lane
  const runs: PanelSceneTextRun[] = []
  let plain = ""
  let plainPending = false
  let from = 0
  const flush = () => {
    if (plain !== "") runs.push(plainPending ? { text: plain, italic: true, color: "onSurfaceVariant" } : { text: plain })
    plain = ""
  }
  const addPlain = (piece: string, pending: boolean) => {
    if (piece === "") return
    if (pending !== plainPending) flush()
    plainPending = pending
    plain += piece
  }
  for (const word of words) {
    const start = word.at - base
    addPlain(text.slice(from, start), plainPending)
    from = start + word.text.length
    if (word.kind === "report") {
      addPlain("", false)
      flush()
      runs.push({ text: word.text, color: "outline", ...(word.pending ? { italic: true } : {}) })
      continue
    }
    if (word.kind !== "call" && word.kind !== "exchange") {
      addPlain(word.text, word.pending === true)
      continue
    }
    flush()
    const level = word.level ?? 1
    const run: PanelSceneTextRun = { text: word.text, id: runId(lane, word), weight: WEIGHTS[level] }
    if (word.pending) run.italic = true
    if (word.kind === "call") {
      const dupe = dupes.get(word.call!)
      if (dupe === true) {
        run.color = "worked"
        run.strikethrough = true
      } else if (dupe === false) {
        run.color = "positive"
      }
      run.event = "call"
      run.menu = [{ label: t("useAsCall", { call: word.call }), event: "call" }]
    } else {
      run.underline = true
      run.color = "primary"
      run.event = `field:${word.matches![0].field.key}`
      run.menu = word.matches!.map((match) => ({ label: t("fillField", { field: match.field.label, value: match.value }), event: `field:${match.field.key}` }))
    }
    runs.push(run)
  }
  addPlain(text.slice(from), plainPending)
  flush()
  return runs
}

export function statusOf(session: DecoderSession, t: T): string {
  if (session.error != null) return t("unavailable")
  const state = session.state
  const problem = state?.problem
  if (problem != null) return t(problem === "noAudio" || problem === "dataOff" ? problem : "failed")
  // Another pane set the shared modem the other way.
  if (state?.searching === true && session.listen === "pitch") return t("takenSearching")
  if (state?.searching === false && session.listen === "all") return t("takenTracking")
  return session.listen === "all" ? t("listeningAll") : t("listening", { hz: session.pitch })
}

/// What a lane's header says of its station: its tone, speed and strength,
/// and that it has gone quiet.
export function headerOf(lane: Lane, t: T): string {
  return [
    lane.audioHz != null ? t("pitchHz", { hz: Math.round(lane.audioHz) }) : null,
    lane.wpm != null ? t("speed", { wpm: Math.round(lane.wpm) }) : null,
    lane.snr != null ? t("snr", { db: Math.round(lane.snr) }) : null,
    lane.stream == null ? t("quiet") : null,
  ]
    .filter((part) => part != null)
    .join(" · ")
}

function headerRuns(session: DecoderSession, lane: Lane, t: T): PanelSceneTextRun[] {
  const run: PanelSceneTextRun = { text: headerOf(lane, t) || t("station"), id: `lane:${lane.key}`, color: lane.stream == null ? "outline" : "onSurfaceVariant" }
  const followable = session.listen === "all" && lane.audioHz != null && lane.audioHz >= PITCH_RANGE.low && lane.audioHz <= PITCH_RANGE.high
  if (followable) run.menu = [{ label: t("follow"), event: "follow" }]
  return [run]
}

export function sceneOf(
  session: DecoderSession,
  read: readonly { lane: Lane; words: readonly Word[] }[],
  dupes: ReadonlyMap<string, boolean>,
  env: PanelEnvironment,
  t: T,
): PanelScene {
  const controls: PanelScene["controls"] = [
    {
      id: "radio",
      kind: "nativeSegmented",
      label: t("radio"),
      value: "radio",
      event: "radio",
      options: [
        { label: "A", value: "A" },
        { label: "B", value: "B" },
      ],
    },
    {
      id: "listen",
      kind: "nativeSegmented",
      label: t("listen"),
      value: "listen",
      event: "listen",
      options: [
        { label: t("listenAll"), value: "all" },
        { label: t("listenPitch"), value: "pitch" },
      ],
    },
    ...(session.listen === "pitch" ? [{ id: "pitch", kind: "nativeTextField" as const, label: t("pitch"), value: "pitch", event: "pitch" }] : []),
    { id: "start", kind: "nativeButton", label: t(session.listen === "all" ? "search" : "track"), event: "start", variant: "outlined" },
    { id: "clear", kind: "nativeButton", label: t("clear"), event: "clear", variant: "outlined" },
    { id: "status", kind: "nativeText", label: t("status"), value: "status", style: "label" },
  ]
  const lanes: PanelSceneLayoutNode[] = []
  for (const { lane, words } of read) {
    controls.push(
      { id: `head:${lane.key}`, kind: "richText", label: t("station"), style: "label", runs: headerRuns(session, lane, t) },
      { id: `copy:${lane.key}`, kind: "richText", label: t("copy"), style: "mono", followEnd: true, runs: runsOf(lane, words, dupes, t) },
    )
    lanes.push({ column: [{ control: `head:${lane.key}` }, { control: `copy:${lane.key}`, flex: 1 }], flex: 1, crossAxisAlignment: "stretch" })
  }
  return {
    version: 1,
    width: env.width,
    height: env.height,
    values: {},
    strings: { radio: session.radio, listen: session.listen, pitch: String(session.pitch), status: statusOf(session, t) },
    layers: [],
    controls,
    layout: {
      column: [
        {
          wrap: [
            { control: "radio" },
            { control: "listen" },
            ...(session.listen === "pitch" ? [{ control: "pitch", width: 90 }] : []),
            { control: "start" },
            { control: "clear" },
            { control: "status" },
          ],
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: "center",
        },
        ...lanes,
      ],
      spacing: 8,
      padding: 8,
      crossAxisAlignment: "stretch",
    },
  }
}
