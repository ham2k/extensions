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
  PanelSceneTextRun,
} from "@ham2k/extension-sdk"

import { analyze, callsBeforeReports, countCalls, type FieldSpec, fieldsOf, type Word } from "./analyze.ts"
import { tFor } from "./i18n.ts"
import { DecoderSession, DEFAULT_MIN_SNR, DEFAULT_PITCH, DEFAULT_WPM, type Lane, type Listen, MIN_SNRS, PITCH_RANGE, type Radio, WPM_RANGE } from "./session.ts"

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
    const session = new DecoderSession({ open: (kind, options) => host.modems.open(kind, options), report, now }, setupOf(config))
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
      return [
        {
          key: PANEL_KEY,
          title: t("title"),
          description: t("description"),
          icon: "waveform",
          on: ["tick:1", "qsoLogged"],
          initialConfig: { radio: "A", listen: "all", pitch: DEFAULT_PITCH, wpm: DEFAULT_WPM, sensitivity: String(DEFAULT_MIN_SNR) },
          form: [
            {
              type: "field",
              fieldType: "select",
              key: "radio",
              label: t("radio"),
              options: [
                { label: t("radioA"), value: "A" },
                { label: t("radioB"), value: "B" },
              ],
            },
            {
              type: "field",
              fieldType: "select",
              key: "listen",
              label: t("listen"),
              options: [
                { label: t("listenAll"), value: "all" },
                { label: t("listenPitch"), value: "pitch" },
              ],
            },
            { type: "field", fieldType: "number", key: "pitch", label: t("pitch"), description: t("pitchDescription"), placeholder: String(DEFAULT_PITCH) },
            { type: "field", fieldType: "number", key: "wpm", label: t("wpm"), description: t("wpmDescription"), placeholder: String(DEFAULT_WPM) },
            {
              type: "field",
              fieldType: "select",
              key: "sensitivity",
              label: t("sensitivity"),
              options: MIN_SNRS.map((db) => ({ label: t("sensitivityDb", { db }), value: String(db) })),
            },
          ],
        },
      ]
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
      // A change in the settings form reaches the pane as its config.
      await session.configure(setupOf(args.config ?? {}))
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
      await session.hint(hintsOf(heard, draft?.qso ?? args.qso, args.operation)).catch(report)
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

/// The words the modem should expect: every call read twice, the call of
/// the contact being logged, and the station's own, which every caller
/// sends.
export function hintsOf(heard: ReadonlyMap<string, number>, qso: Record<string, JSONValue> | null | undefined, operation: unknown): string[] {
  const words = [...heard].filter(([, count]) => count >= 2).map(([call]) => call)
  const their = qso?.their
  if (their != null && typeof their === "object" && !Array.isArray(their) && typeof their.call === "string") words.push(their.call)
  const own = (operation as { stationCall?: unknown } | null | undefined)?.stationCall
  if (typeof own === "string") words.push(own)
  return words
}

/// How a placement's config says to read: Radio A, every station, the
/// default pitch, a contest's speed and stations 10 dB over the noise unless
/// it says otherwise, a pitch or speed past its range taken at the nearest
/// end of it.
export function setupOf(config: Record<string, JSONValue>): { radio: Radio; listen: Listen; pitch: number; wpm: number; minSnr: number } {
  const pitch = typeof config.pitch === "number" && Number.isFinite(config.pitch) ? Math.round(config.pitch) : DEFAULT_PITCH
  const wpm = typeof config.wpm === "number" && Number.isFinite(config.wpm) ? Math.round(config.wpm) : DEFAULT_WPM
  return {
    radio: config.radio === "B" ? "B" : "A",
    listen: config.listen === "pitch" ? "pitch" : "all",
    pitch: Math.min(PITCH_RANGE.high, Math.max(PITCH_RANGE.low, pitch)),
    wpm: Math.min(WPM_RANGE.high, Math.max(WPM_RANGE.low, wpm)),
    minSnr: MIN_SNRS.find((db) => String(db) === String(config.sensitivity)) ?? DEFAULT_MIN_SNR,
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
    case "follow": {
      // Reads only the station of the lane, at its tone.
      const lane = event.layer?.startsWith("lane:") ? session.lane(Number(event.layer.slice(5))) : undefined
      if (lane?.audioHz == null) return null
      return (await session.setPitch(lane.audioHz)) ? { ...config, listen: session.listen, pitch: session.pitch } : null
    }
    case "all":
      await session.setListen("all")
      return { ...config, listen: "all" }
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

/// The shades copy is drawn in, the surest first: each the share of the
/// text color in it, the rest the pane's ground, so the scale follows the
/// theme light or dark.
export const INK = [1, 0.84, 0.7, 0.58, 0.47, 0.38, 0.3] as const
export type Shade = 0 | 1 | 2 | 3 | 4 | 5 | 6

/// How sure the copy is of a word as a shade, by its confidence: none said
/// is drawn in the text color.
export function shadeOfConfidence(confidence: number | null): Shade {
  if (confidence == null || confidence >= 0.8) return 0
  if (confidence >= 0.7) return 1
  if (confidence >= 0.6) return 2
  if (confidence >= 0.5) return 3
  if (confidence >= 0.4) return 4
  if (confidence > 0.25) return 5
  return 6
}

/// From this confidence a word is bold, and a call still needed green.
export const BOLD_FROM = 0.9

/// How sure the copy is of a word: the modem's own confidence, raised to
/// [BOLD_FROM] for a call or exchange value heard again, which a second
/// reading confirms whatever the modem made of either.
export function confidenceOf(word: Word, modem: number | null): number | null {
  return word.repeated === true ? Math.max(modem ?? 0, BOLD_FROM) : modem
}

/// The color of each shade in `colors`, none for the text color itself. A
/// theme that gives no plain text and ground colors gets its secondary and
/// faint text colors, the scale in two steps.
export function paletteOf(colors: Record<string, string> | undefined): (shade: Shade) => string | undefined {
  const ink = rgbOf(colors?.onSurface)
  const ground = rgbOf(colors?.surface)
  return (shade) => {
    if (shade === 0) return undefined
    if (ink == null || ground == null) return shade <= 2 ? "onSurfaceVariant" : "outline"
    const share = INK[shade]
    return `#${ink.map((c, i) => Math.round(c * share + ground[i] * (1 - share)).toString(16).padStart(2, "0")).join("")}`
  }
}

function rgbOf(hex: string | undefined): [number, number, number] | null {
  const match = hex != null ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) : null
  return match != null ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)] : null
}

/// The copy as runs: every word greyer the less sure the copy is of it
/// ([confidenceOf]) and bold from [BOLD_FROM]; each call and exchange word
/// its own run, a sure call green when `dupes` says it is needed, any call
/// grey and struck out when it would be a dupe; every word the modem said
/// a confidence for its own run, its menu, opened by a click or a
/// right-click, saying it. The app draws no hover labels, so the menu is
/// where the figure is.
export function runsOf(lane: Lane, words: readonly Word[], dupes: ReadonlyMap<string, boolean>, palette: (shade: Shade) => string | undefined, t: T): PanelSceneTextRun[] {
  const { text, base } = lane
  const runs: PanelSceneTextRun[] = []
  let plain = ""
  // The look of the text in `plain`: in italics, still pending, or else its color.
  let plainStyle: { pending: boolean; color?: string; bold?: boolean } = { pending: false }
  let from = 0
  const flush = () => {
    if (plain !== "")
      runs.push(
        plainStyle.pending
          ? { text: plain, italic: true, color: "onSurfaceVariant" }
          : { text: plain, ...(plainStyle.color != null ? { color: plainStyle.color } : {}), ...(plainStyle.bold === true ? { weight: 700 } : {}) },
      )
    plain = ""
  }
  const addPlain = (piece: string, style: { pending: boolean; color?: string; bold?: boolean }) => {
    if (piece === "") return
    if (style.pending !== plainStyle.pending || style.color !== plainStyle.color || style.bold !== plainStyle.bold) flush()
    plainStyle = style
    plain += piece
  }
  for (const word of words) {
    const start = word.at - base
    // The space between words goes with the word before it, unbolded.
    addPlain(text.slice(from, start), { ...plainStyle, bold: undefined })
    from = start + word.text.length
    if (word.kind === "report") {
      flush()
      plainStyle = { pending: false }
      runs.push({ text: word.text, color: "outline", ...(word.pending ? { italic: true } : {}) })
      continue
    }
    if (word.kind !== "call" && word.kind !== "exchange") {
      const confidence = word.pending === true ? null : lane.confidenceAt(word.at, word.text.length)
      if (confidence == null) {
        addPlain(word.text, { pending: word.pending === true })
        continue
      }
      // Its own run, so its menu can say how sure the modem is of it.
      flush()
      plainStyle = { pending: false }
      const color = palette(shadeOfConfidence(confidence))
      runs.push({
        text: word.text,
        id: runId(lane, word),
        ...(color != null ? { color } : {}),
        ...(confidence >= BOLD_FROM ? { weight: 700 } : {}),
        menu: [{ label: t("sure", { percent: Math.round(confidence * 100) }), event: "sure" }],
      })
      continue
    }
    flush()
    plainStyle = { pending: false }
    const modem = lane.confidenceAt(word.at, word.text.length)
    const confidence = confidenceOf(word, modem)
    const sureEnough = confidence != null && confidence >= BOLD_FROM
    const color = palette(shadeOfConfidence(confidence))
    const run: PanelSceneTextRun = { text: word.text, id: runId(lane, word), weight: sureEnough ? 700 : 400, ...(color != null ? { color } : {}) }
    const sure =
      modem != null ? [{ label: t(word.repeated === true ? "sureRepeated" : "sure", { percent: Math.round(modem * 100) }), event: "sure" }] : []
    if (word.pending) run.italic = true
    if (word.kind === "call") {
      const dupe = dupes.get(word.call!)
      if (dupe === true) {
        run.color = "worked"
        run.strikethrough = true
      } else if (dupe === false && sureEnough) {
        run.color = "positive"
      }
      run.event = "call"
      run.menu = [...sure, { label: t("useAsCall", { call: word.call }), event: "call" }]
    } else {
      run.underline = true
      run.event = `field:${word.matches![0].field.key}`
      run.menu = [...sure, ...word.matches!.map((match) => ({ label: t("fillField", { field: match.field.label, value: match.value }), event: `field:${match.field.key}` }))]
    }
    runs.push(run)
  }
  addPlain(text.slice(from), plainStyle)
  flush()
  return runs
}

export function statusOf(session: DecoderSession, lanes: number, t: T): { text: string; event?: string } | null {
  if (session.error != null) return { text: t("unavailable") }
  const state = session.state
  const problem = state?.problem
  if (problem != null) return { text: t(problem === "noAudio" || problem === "dataOff" ? problem : "failed") }
  if (state?.searching === true && session.listen === "pitch") return { text: t("takenSearching"), event: "start" }
  if (state?.searching === false && session.listen === "all") return { text: t("takenTracking"), event: "start" }
  if (lanes > 0) return null
  return { text: session.listen === "all" ? t("listeningAll") : t("listening", { hz: session.pitch }) }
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
  else if (session.listen === "pitch") run.menu = [{ label: t("readAll"), event: "all" }]
  return [run]
}

/// The pane's own spacing, the height of a line of label text, and of the
/// Clear button, in logical pixels.
const PAD = 8
const LINE = 18
const BUTTON = 32

/// The lanes one under another, each its header over its copy, sharing the
/// pane's height, and the Clear button floating over their top right corner,
/// so it takes no line of its own. Placed by rect rather than by a layout: a
/// layout puts nothing over anything else.
export function sceneOf(
  session: DecoderSession,
  read: readonly { lane: Lane; words: readonly Word[] }[],
  dupes: ReadonlyMap<string, boolean>,
  env: PanelEnvironment,
  t: T,
): PanelScene {
  const width = env.width - 2 * PAD
  const controls: PanelScene["controls"] = []
  const layers: PanelScene["layers"] = []
  const palette = paletteOf(env.colors)
  const rule = env.colors?.outlineVariant ?? "#808080"
  let y = PAD
  const status = statusOf(session, read.length, t)
  if (status != null) {
    const run: PanelSceneTextRun = { text: status.text, id: "status", color: "onSurfaceVariant", ...(status.event != null ? { event: status.event, underline: true } : {}) }
    controls.push({ id: "status", kind: "richText", label: t("status"), style: "label", runs: [run], x: PAD, y, width: width - BUTTON - 4, height: LINE * 2 })
    y += LINE * 2 + 4
  }
  const gap = PAD
  const laneHeight = read.length > 0 ? (env.height - PAD - y - gap * (read.length - 1)) / read.length : 0
  for (const { lane, words } of read) {
    controls.push(
      { id: `head:${lane.key}`, kind: "richText", label: t("station"), style: "label", runs: headerRuns(session, lane, t), x: PAD, y, width, height: LINE },
      {
        id: `copy:${lane.key}`,
        kind: "richText",
        label: t("copy"),
        style: "mono",
        followEnd: true,
        runs: runsOf(lane, words, dupes, palette, t),
        x: PAD,
        y: y + LINE + 4,
        width,
        height: Math.max(LINE, laneHeight - LINE - 4),
      },
    )
    // A hairline under the header, between it and the copy.
    layers.push({ id: `rule:${lane.key}`, x: PAD, y: y + LINE + 1, width, height: 1, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1"><rect width="${width}" height="1" fill="${rule}"/></svg>` })
    y += laneHeight + gap
  }
  // Last, so it paints over the copy under it.
  controls.push({ id: "clear", kind: "nativeButton", variant: "icon", icon: "backspace-outline", label: t("clear"), event: "clear", x: env.width - PAD - BUTTON, y: Math.max(0, PAD - 6), width: BUTTON, height: BUTTON })
  return {
    version: 1,
    width: env.width,
    height: env.height,
    values: {},
    strings: {},
    layers,
    controls,
  }
}
