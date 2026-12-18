// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
//
// One placed pane's reading: the radio's CW modem searching the passband for
// every station, or tracking the one at the operator's pitch, and a lane of
// copy for each station it reads. The modem is the app's and shared, so
// another pane may switch it to the other way; at pitch, only a tracked
// stream's text is this pane's copy.

import type { ModemHandle, ModemOpenOptions, ModemState } from "@ham2k/extension-sdk"

export type Radio = "A" | "B"

/// Every station the modem finds in the passband, or the one at the pitch.
export type Listen = "all" | "pitch"

/// How much copy a lane keeps: the last several overs, well inside what one
/// rich text control lays out.
export const COPY_KEPT = 3_000

/// A pause this long between pieces of copy starts a new line: the station
/// has stopped sending, and its next over reads apart from the last.
export const OVER_GAP_MILLIS = 2_500

/// How long a station the modem no longer reads keeps its lane: long enough
/// to click its call or exchange after it has gone quiet.
export const LANE_QUIET_MILLIS = 60_000

/// At most this many lanes: the four a search reads, and a couple gone quiet.
export const LANES_MAX = 6

export const PITCH_RANGE = { low: 300, high: 1_200 }
export const DEFAULT_PITCH = 600

export interface SessionHost {
  open(kind: "cw", options: ModemOpenOptions): ModemHandle
  report(error: unknown): void
  now(): number
}

/// One station's copy.
export class Lane {
  /// The pane's own name for the lane: a stream's id is the modem's, and a
  /// new modem numbers its streams afresh.
  readonly key: number
  /// The modem's stream, while it still reads this station.
  stream: number | null
  audioHz?: number
  snr?: number
  wpm?: number
  /// When the station was last read, on the pane's clock.
  heardAt: number

  /// What has been read for good.
  copy = ""
  /// Where `copy` starts in everything this lane has read: what was dropped
  /// from its front, so a word keeps its place as copy is trimmed.
  base = 0
  /// What the modem has read since, and may still read differently.
  pending = ""
  private confidences: { from: number; to: number; confidence: number }[] = []
  private lastMillis: number | null = null

  constructor(key: number, stream: number, heardAt: number) {
    this.key = key
    this.stream = stream
    this.heardAt = heardAt
  }

  get text(): string {
    return this.copy + this.pending
  }

  /// A final piece of copy, on a new line after a pause.
  hear(text: string, timeMillis: number, confidence: number | undefined): void {
    this.pending = ""
    const apart = this.lastMillis != null && timeMillis - this.lastMillis > OVER_GAP_MILLIS
    this.lastMillis = timeMillis
    this.append(apart && this.copy !== "" && !this.copy.endsWith("\n") ? `\n${text.trimStart()}` : text, confidence)
  }

  /// The modem's confidence in the copy from `at` for `length` characters:
  /// the least it had in any piece there, or null where it said none.
  confidenceAt(at: number, length: number): number | null {
    let least: number | null = null
    for (const piece of this.confidences) {
      if (piece.to <= at || piece.from >= at + length) continue
      least = least == null ? piece.confidence : Math.min(least, piece.confidence)
    }
    return least
  }

  private append(text: string, confidence: number | undefined): void {
    const from = this.base + this.copy.length
    this.copy += text
    if (confidence != null) this.confidences.push({ from, to: from + text.length, confidence })
    if (this.copy.length <= COPY_KEPT) return
    // Cut at a word's start, never through one.
    let cut = this.copy.length - COPY_KEPT
    while (cut < this.copy.length && !/\s/.test(this.copy[cut - 1] ?? " ")) cut++
    this.copy = this.copy.slice(cut)
    this.base += cut
    this.confidences = this.confidences.filter((piece) => piece.to > this.base)
  }
}

export class DecoderSession {
  radio: Radio
  listen: Listen
  pitch: number
  handle: ModemHandle | null = null
  state: ModemState | null = null
  /// Why the modem could not be opened, or went away.
  error: string | null = null

  /// Every station's copy, oldest lane first.
  lanes: Lane[] = []
  /// Each stream the modem reads now: its lane, once it has sent text,
  /// whether it is tracked, and what the modem last said of it.
  private streams = new Map<number, { lane: Lane | null; tracked: boolean; figures?: Figures }>()
  private nextKey = 1

  private readonly host: SessionHost

  constructor(host: SessionHost, options: { radio?: Radio; listen?: Listen; pitch?: number } = {}) {
    this.host = host
    this.radio = options.radio ?? "A"
    this.listen = options.listen ?? "all"
    this.pitch = options.pitch ?? DEFAULT_PITCH
  }

  open(): void {
    this.shut()
    this.error = null
    const handle = this.host.open("cw", { radio: this.radio })
    this.handle = handle
    handle.onstate = (state) => {
      this.state = state
    }
    handle.onstream = (stream) => {
      const known = this.streams.get(stream.id)
      if (stream.state === "lost") {
        // A stream lost is gone for good; its lane stays a while, unfed.
        if (known?.lane != null) known.lane.stream = null
        this.streams.delete(stream.id)
        return
      }
      const lane = known?.lane ?? null
      this.streams.set(stream.id, { lane, tracked: stream.tracked, figures: { ...known?.figures, ...figures(stream) } })
      if (lane != null) Object.assign(lane, figures(stream))
    }
    handle.ontext = (text) => {
      const known = this.streams.get(text.streamId)
      // At pitch, a search another pane started is not this pane's copy.
      if (this.listen === "pitch" && known?.tracked !== true) return
      let lane = known?.lane ?? null
      if (lane == null) {
        lane = new Lane(this.nextKey++, text.streamId, this.host.now())
        Object.assign(lane, known?.figures)
        this.lanes.push(lane)
        this.streams.set(text.streamId, { lane, tracked: known?.tracked ?? false })
      }
      lane.heardAt = this.host.now()
      Object.assign(lane, figures(text))
      if (text.final) lane.hear(text.text, text.timeMillis, text.confidence)
      else lane.pending = text.text
    }
    handle.onerror = (event) => {
      if (this.handle === handle) this.error = event.message
    }
    handle.onclose = () => {
      if (this.handle !== handle) return
      this.handle = null
      this.state = null
      this.forgetStreams()
      this.error ??= "closed"
    }
    this.start().catch((error) => this.host.report(error))
  }

  /// Sets the modem reading the way the pane listens, taking it back from
  /// another pane that set it the other way.
  async start(): Promise<void> {
    const handle = this.handle
    if (handle == null) return
    if (this.listen === "all") {
      await handle.search()
      return
    }
    const id = await handle.track({ audioHz: this.pitch })
    // Its stream may be read before the modem says it is tracked.
    if (id != null && this.handle === handle) this.streams.set(id, { ...this.streams.get(id), lane: this.streams.get(id)?.lane ?? null, tracked: true })
  }

  async setListen(listen: Listen): Promise<void> {
    if (listen === this.listen) return
    this.listen = listen
    await this.start()
  }

  async setPitch(hz: number): Promise<boolean> {
    if (!Number.isFinite(hz) || hz < PITCH_RANGE.low || hz > PITCH_RANGE.high) return false
    this.pitch = Math.round(hz)
    this.listen = "pitch"
    await this.start()
    return true
  }

  setRadio(radio: Radio): void {
    if (radio === this.radio && this.handle != null) return
    this.radio = radio
    this.lanes = []
    this.open()
  }

  /// Drops every lane's copy; the stations still read start lanes afresh.
  clear(): void {
    this.lanes = []
    for (const known of this.streams.values()) known.lane = null
  }

  /// The lanes to show, lowest pitch first, after dropping those gone quiet
  /// too long, and the quietest past the most a pane shows.
  shown(): Lane[] {
    const now = this.host.now()
    let kept = this.lanes.filter((lane) => lane.stream != null || now - lane.heardAt < LANE_QUIET_MILLIS)
    if (kept.length > LANES_MAX) {
      const quietest = [...kept].sort((a, b) => Number(a.stream != null) - Number(b.stream != null) || a.heardAt - b.heardAt)
      const dropped = new Set(quietest.slice(0, kept.length - LANES_MAX))
      kept = kept.filter((lane) => !dropped.has(lane))
    }
    this.lanes = kept
    return [...kept].sort((a, b) => (a.audioHz ?? Number.POSITIVE_INFINITY) - (b.audioHz ?? Number.POSITIVE_INFINITY) || a.key - b.key)
  }

  lane(key: number): Lane | undefined {
    return this.lanes.find((lane) => lane.key === key)
  }

  close(): void {
    this.shut()
  }

  private forgetStreams(): void {
    for (const known of this.streams.values()) if (known.lane != null) known.lane.stream = null
    this.streams.clear()
  }

  private shut(): void {
    const handle = this.handle
    this.handle = null
    this.state = null
    this.forgetStreams()
    if (handle != null) {
      handle.onstate = handle.onstream = handle.ontext = handle.onerror = handle.onclose = null
      handle.close()
    }
  }
}

type Figures = Partial<Pick<Lane, "audioHz" | "snr" | "wpm">>

/// The figures an event says about its station, leaving out those it does not.
function figures(event: { audioHz?: number; snr?: number; wpm?: number }): Figures {
  return {
    ...(event.audioHz != null ? { audioHz: event.audioHz } : {}),
    ...(event.snr != null ? { snr: event.snr } : {}),
    ...(event.wpm != null ? { wpm: event.wpm } : {}),
  }
}
