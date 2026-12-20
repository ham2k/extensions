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
export const OVER_GAP_MILLIS = 5_000

/// Another station on the stream starts a new line only after a pause this
/// long: one that answers at once reads on, its words not split off alone.
export const VOICE_GAP_MILLIS = 1_500

/// At most this many lanes: the four a search reads, and those gone quiet
/// whose overs the transcript still shows, the least lately heard dropped
/// first. A quiet lane dropped by time would take its overs out of the
/// middle of the transcript.
export const LANES_MAX = 16

/// Letters that are one to four of the same element, or the fewest of them,
/// what noise and key clicks read as.
export const NOISE_LETTERS = /^[EISH5TMO0]*$/

/// Whether a word is made only of [NOISE_LETTERS], unsure marks and prosigns.
export function isNoiseWord(word: string): boolean {
  return NOISE_LETTERS.test(word.toUpperCase().replace(/<[A-Z]*>|[*?]/g, ""))
}

export const PITCH_RANGE = { low: 300, high: 1_200 }
export const DEFAULT_PITCH = 600

/// The speed a station is expected at, in wpm, by default: a contest's.
/// The modem weighs what it hears against it, and reads a station keyed
/// faster or slower at its own speed once it has heard enough of it.
export const DEFAULT_WPM = 28
export const WPM_RANGE = { low: 5, high: 60 }

/// How far over the noise a station must be to be read, in dB: 7 on a band
/// with a steady floor, 10 by default, more as static crashes key the
/// decoder with noise.
export const MIN_SNRS = [7, 10, 13, 16] as const
export const DEFAULT_MIN_SNR = 10

/// The most words the pane tells the modem to expect.
export const HINTS_MAX = 200

/// A modem handle as an app from Extension API 35 offers it: an older one
/// has no `setSpeed`, `setHints` or `setMinSnr`, and reads at the
/// decoder's own speed and sensitivity, expecting no words.
type SpeedHandle = ModemHandle & {
  setSpeed?(speed: { wpm: number } | null): Promise<void>
  setHints?(words: string[]): Promise<void>
  setMinSnr?(minSnr: number | null): Promise<void>
}

export interface SessionHost {
  open(kind: "cw", options: ModemOpenOptions): ModemHandle
  report(error: unknown): void
  now(): number
}

/// Where one over starts in its lane's copy, when the modem read its first
/// piece (on the modem's clock, which every lane shares), the station that
/// sent it, and its station's tone and speed as it was last read.
export interface Over {
  from: number
  timeMillis: number
  voice?: number
  audioHz?: number
  wpm?: number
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
  /// Every over still in `copy`, oldest first.
  overs: Over[] = []
  /// The over the pending text would start, read apart from the last.
  pendingOver: Over | null = null
  private confidences: { from: number; to: number; confidence: number }[] = []
  private lastMillis: number | null = null
  private lastVoice: number | undefined

  /// The next piece of copy starts an over of its own: another side of
  /// the QSO has sent since this lane's last.
  private interrupted = false

  constructor(key: number, stream: number | null, heardAt: number) {
    this.key = key
    this.stream = stream
    this.heardAt = heardAt
  }

  /// Another side has sent: what this lane reads next is a new over.
  interrupt(): void {
    if (this.copy !== "") this.interrupted = true
  }

  get text(): string {
    return this.copy + this.pending
  }

  /// A final piece of copy, on a new line after a pause, or when another
  /// station on the stream sent it (`voice`, the modem's tell of which).
  hear(text: string, timeMillis: number, confidence: number | undefined, voice?: number): void {
    const started = this.pendingOver
    this.pending = ""
    this.pendingOver = null
    const apart = this.apart(text, timeMillis, voice) && (text.trim() !== "" || !this.interrupted)
    if (text.trim() !== "") this.interrupted = false
    this.lastMillis = timeMillis
    if (voice != null && text.trim() !== "") this.lastVoice = voice
    const piece = apart && this.copy !== "" && !this.copy.endsWith("\n") ? `\n${text.trimStart()}` : text
    const from = this.base + this.copy.length + (piece.startsWith("\n") ? 1 : 0)
    if ((apart || this.overs.length === 0) && this.overs.at(-1)?.from !== from) this.overs.push({ ...started, from, timeMillis: started?.timeMillis ?? timeMillis })
    this.note(this.overs.at(-1), text, voice)
    this.append(piece, confidence)
  }

  /// Text the modem may still read differently, after the copy: in an over
  /// of its own when it would start one.
  pend(text: string, timeMillis: number, voice?: number): void {
    this.pending = text
    const apart = this.overs.length === 0 || (this.copy !== "" && !this.copy.endsWith("\n") && this.apart(text, timeMillis, voice))
    this.pendingOver = apart ? { ...this.pendingOver, from: this.base + this.copy.length, timeMillis: this.pendingOver?.timeMillis ?? timeMillis } : null
    this.note(this.pendingOver ?? this.overs.at(-1), text, voice)
  }

  /// Whether `text` reads apart from the copy before it: after a pause, or
  /// from another station on the stream once it has paused a moment.
  private apart(text: string, timeMillis: number, voice: number | undefined): boolean {
    const gap = this.lastMillis != null ? timeMillis - this.lastMillis : 0
    return this.interrupted || gap > OVER_GAP_MILLIS || (gap > VOICE_GAP_MILLIS && voice != null && this.lastVoice != null && voice !== this.lastVoice && text.trim() !== "")
  }

  /// The over's station, as its first piece with any says, and the lane's
  /// figures as they are now.
  private note(over: Over | undefined, text: string, voice: number | undefined): void {
    if (over == null) return
    if (over.voice == null && voice != null && text.trim() !== "") over.voice = voice
    if (this.audioHz != null) over.audioHz = this.audioHz
    if (this.wpm != null) over.wpm = this.wpm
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
    // An over whose next one starts inside what is kept still shows its end.
    while (this.overs.length > 1 && this.overs[1].from <= this.base) this.overs.shift()
  }
}

export class DecoderSession {
  radio: Radio
  listen: Listen
  pitch: number
  wpm: number
  minSnr: number
  handle: ModemHandle | null = null
  state: ModemState | null = null
  /// Why the modem could not be opened, or went away.
  error: string | null = null

  /// Every station's copy, oldest lane first.
  lanes: Lane[] = []
  /// What the operator sent, read in the radio's sidetone or monitor: each
  /// transmission an over of its own, and the stations' copy after it in
  /// overs of their own, as the QSO takes turns.
  own: Lane | null = null
  /// The stream the operator's pending text came on.
  private ownPendingStream: number | null = null
  /// Each stream the modem reads now: its lane, once it has sent text,
  /// whether it is tracked, and what the modem last said of it.
  private streams = new Map<number, { lane: Lane | null; tracked: boolean; figures?: Figures }>()
  private nextKey = 1
  /// The words last told to the modem, joined: told again only when they change.
  private hinted: string | null = null

  private readonly host: SessionHost

  constructor(host: SessionHost, options: { radio?: Radio; listen?: Listen; pitch?: number; wpm?: number; minSnr?: number } = {}) {
    this.host = host
    this.radio = options.radio ?? "A"
    this.listen = options.listen ?? "all"
    this.pitch = options.pitch ?? DEFAULT_PITCH
    this.wpm = options.wpm ?? DEFAULT_WPM
    this.minSnr = options.minSnr ?? DEFAULT_MIN_SNR
  }

  open(): void {
    this.shut()
    this.error = null
    const handle = this.host.open("cw", { radio: this.radio })
    this.handle = handle
    this.hinted = null
    handle.onstate = (state) => {
      this.state = state
    }
    handle.onstream = (stream) => {
      const known = this.streams.get(stream.id)
      if (stream.state === "lost") {
        // A stream lost is gone for good; its lane stays a while, unfed,
        // unless the dial took it out of range: tuned away, it goes now.
        const away = stream.audioHz != null && (stream.audioHz < PITCH_RANGE.low || stream.audioHz > PITCH_RANGE.high)
        if (known?.lane != null) {
          known.lane.stream = null
          if (away) this.lanes = this.lanes.filter((lane) => lane !== known.lane)
        }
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
      const voice = (text as { voice?: number }).voice
      if ((text as { own?: boolean }).own === true) {
        // What the station's lane still held pending was this, read again as the operator's.
        if (known?.lane != null) {
          known.lane.pending = ""
          known.lane.pendingOver = null
        }
        const own = (this.own ??= new Lane(0, null, this.host.now()))
        if (text.final && text.text.trim() !== "") for (const other of this.lanes) other.interrupt()
        own.heardAt = this.host.now()
        Object.assign(own, figures(text))
        this.ownPendingStream = text.final ? null : text.streamId
        if (text.final) own.hear(text.text, text.timeMillis, text.confidence)
        else own.pend(text.text, text.timeMillis)
        return
      }
      if (this.own != null && this.ownPendingStream === text.streamId) {
        this.own.pending = ""
        this.own.pendingOver = null
        this.ownPendingStream = null
      }
      let lane = known?.lane ?? null
      if (lane == null) {
        lane = new Lane(this.nextKey++, text.streamId, this.host.now())
        Object.assign(lane, known?.figures)
        this.lanes.push(lane)
        this.streams.set(text.streamId, { lane, tracked: known?.tracked ?? false })
      }
      // A word from one side ends every other side's over, so the transcript keeps the turns in the
      // order they were sent. Noise does not take a turn: its dits would cut every station short.
      if (text.final && text.text.split(/\s+/).some((word) => word !== "" && !isNoiseWord(word))) {
        this.own?.interrupt()
        for (const other of this.lanes) if (other !== lane) other.interrupt()
      }
      lane.heardAt = this.host.now()
      Object.assign(lane, figures(text))
      if (text.final) lane.hear(text.text, text.timeMillis, text.confidence, voice)
      else lane.pend(text.text, text.timeMillis, voice)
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
    this.expect().catch((error) => this.host.report(error))
    this.sense().catch((error) => this.host.report(error))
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

  /// Reads on the radio, and the way, the pane's settings say, changing the
  /// modem only where they differ from what it reads: setting it again every
  /// render would restart its search each time, and take it from another pane
  /// that steered it since.
  async configure(setup: { radio: Radio; listen: Listen; pitch: number; wpm: number; minSnr?: number }): Promise<void> {
    const steer = setup.listen !== this.listen || (setup.listen === "pitch" && setup.pitch !== this.pitch)
    const speed = setup.wpm !== this.wpm
    const sensitivity = setup.minSnr != null && setup.minSnr !== this.minSnr
    this.listen = setup.listen
    this.pitch = setup.pitch
    this.wpm = setup.wpm
    this.minSnr = setup.minSnr ?? this.minSnr
    if (setup.radio !== this.radio) {
      this.setRadio(setup.radio)
      return
    }
    if (steer) await this.start()
    if (speed) await this.expect()
    if (sensitivity) await this.sense()
  }

  /// Tells the modem how far over the noise a station must be to be read.
  /// The app keeps it for every reader of the radio's CW.
  async sense(): Promise<void> {
    await (this.handle as SpeedHandle | null)?.setMinSnr?.(this.minSnr)
  }

  /// Tells the modem the speed the pane expects stations at.
  async expect(): Promise<void> {
    const handle = this.handle as SpeedHandle | null
    await handle?.setSpeed?.({ wpm: this.wpm })
  }

  /// Tells the modem the words to expect — the calls the pane has read
  /// twice, the one being logged — so it reads them through a fist's
  /// slips. Only a change reaches it: the modem is shared, and each render
  /// would otherwise send the same list again.
  async hint(words: Iterable<string>): Promise<void> {
    const handle = this.handle as SpeedHandle | null
    if (handle?.setHints == null) return
    const list = [...new Set([...words].map((word) => word.toUpperCase()).filter((word) => /^[A-Z0-9/?]{1,20}$/.test(word)))].slice(0, HINTS_MAX)
    const key = list.join(" ")
    if (key === this.hinted) return
    this.hinted = key
    await handle.setHints(list)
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
    // The operator's copy from the other radio is not theirs on this one.
    this.own = null
    this.ownPendingStream = null
    this.open()
  }

  /// Drops every lane's copy; the stations still read start lanes afresh.
  clear(): void {
    this.lanes = []
    this.own = null
    for (const known of this.streams.values()) known.lane = null
  }

  /// The lanes to show, oldest first. Those [hidden] (judged noise) are
  /// left out, and dropped once quiet, since they never will be anything
  /// else; of the rest, past the most a pane keeps, the least lately heard
  /// of those gone quiet are dropped. Hidden lanes do not count towards the
  /// most: counted, every burst of noise would push a station's messages out.
  shown(hidden: ReadonlySet<Lane> = new Set()): Lane[] {
    let kept = this.lanes.filter((lane) => !(hidden.has(lane) && lane.stream == null))
    const showing = kept.filter((lane) => !hidden.has(lane))
    if (showing.length > LANES_MAX) {
      const quietest = showing.filter((lane) => lane.stream == null).sort((a, b) => a.heardAt - b.heardAt)
      const dropped = new Set(quietest.slice(0, showing.length - LANES_MAX))
      kept = kept.filter((lane) => !dropped.has(lane))
    }
    this.lanes = kept
    return kept.filter((lane) => !hidden.has(lane))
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
