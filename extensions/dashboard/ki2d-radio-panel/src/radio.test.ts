// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { JSONValue, PanelEnvironment, PanelRenderArgs, HookContext, PanelRadioState, PanelRadioSet, PanelRadioResult, PanelRadioSpectrumSet, SvgScene } from '@ham2k/extension-sdk'
import { host as sdkHost } from '@ham2k/extension-sdk'
import { createRadioPanel, powerSteps, radioDocument } from './radio.ts'

type Host = Parameters<typeof createRadioPanel>[0]
const style = { fontFamily: 'Roboto', fontFamilyFallback: ['NotoColorEmoji'], fontSize: 14, scaledFontSize: 14, fontWeight: 400, lineHeight: 1.2, letterSpacing: 0 }
const environment: PanelEnvironment = {
  version: 1, width: 640, height: 600, safeInsets: { left: 0, top: 0, right: 0, bottom: 0 },
  brightness: 'dark', colors: {
    surface: '#101010', surfaceContainer: '#202020', onSurface: '#eeeeee', onSurfaceVariant: '#bbbbbb',
    accent: '#00ffff', primary: '#00cccc', onPrimary: '#000000', primaryLight: '#66e0e0', primaryDarker: '#004444', 'dialog.header': '#c4d6dd', secondary: '#ff00ff',
    outline: '#aaaaaa', outlineVariant: '#555555', error: '#ff0000', onError: '#ffffff',
    positive: '#2e9e4f', warning: '#c98a16', danger: '#d04a34', onDanger: '#fff8f0', warningBright: '#ffd400', warningLight: '#f2dc8c', warningDarker: '#2b2410',
  },
  typography: { body: style, label: style, title: style, display: { ...style, fontSize: 36, scaledFontSize: 36 }, mono: { ...style, fontFamily: 'RobotoMono' } },
  locale: 'en', textDirection: 'ltr', devicePixelRatio: 2, reducedMotion: false, highContrast: false,
}
const now = Date.UTC(2026, 8, 17, 12)
const args: PanelRenderArgs = { panelKey: 'front-face', operation: { grid: 'FN42' }, qsoCount: 0, config: {}, reason: 'initial', environment, clock: { nowMillis: now, realNowMillis: now } }
const at = (millis: number): PanelRenderArgs => ({ ...args, clock: { nowMillis: millis, realNowMillis: millis } })
/** A binding as the app evaluates it for [reading]: a missing one is the bottom of its range, whatever its `scale`. */
const valueOf = (binding: unknown, reading: number | undefined) => {
  const b = binding as { scale?: number; offset?: number; input: [number, number]; output: [number, number] }
  const source = reading === undefined ? -Infinity : (reading + (b.offset ?? 0)) * (b.scale ?? 1)
  const t = source === -Infinity ? 0 : Math.min(1, Math.max(0, (source - b.input[0]) / (b.input[1] - b.input[0])))
  return b.output[0] + (b.output[1] - b.output[0]) * t
}
const ctx: HookContext = { online: true, locale: 'en', distanceUnits: 'kilometers' }

const live: PanelRadioState = { id: 'rig-a', name: 'Test radio', status: 'connected', stale: false, problem: null, frequencyHz: 14074000, mode: 'USB', powerWatts: 5, transmitting: false, meters: {}, canTune: true }

/** A host whose radio reads [state] and records every command it is sent. */
function radioHost(state: () => PanelRadioState | null, extra: Partial<Host> = {}) {
  const commands: PanelRadioSet[] = []
  const host: Host = { readRadio: async () => state(), setRadio: async command => { commands.push(command); return { accepted: true, state: state() } }, ...extra }
  return { host, commands }
}
const sceneOf = (rendered: Awaited<ReturnType<ReturnType<typeof createRadioPanel>['render']>>): SvgScene => {
  assert.equal(rendered.kind, 'svgScene')
  return (rendered as { scene: SvgScene }).scene
}
const event = (controlId: string, action: string, phase: 'activate' | 'change' | 'commit', value?: number) =>
  ({ ...args, event: { controlId, action, phase, sequence: 1, ...(value === undefined ? {} : { value }) } })
const tuningControls = (scene: SvgScene) => scene.controls!.filter(c => ['frequency-knob', 'mode', 'power-pill', 'atu-pill'].includes(c.id) || /^(passband|antenna)/.test(c.id))

test('a dial tune is a request: the readout shows it until the radio reports one, then follows the radio', async () => {
  let state = { ...live }
  const { host, commands } = radioHost(() => state)
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await panel.onEvent!(event('frequency-knob', 'tune', 'change', 14075.3), ctx)
  // `dial` lets the app's Smart VFO Snap settle it like the radio's own knob.
  assert.deepEqual(commands, [{ id: 'rig-a', frequencyHz: 14075300, dial: true }])
  const pending = sceneOf(await panel.render(args, ctx))
  assert.equal(pending.values.reported, 14074)
  assert.equal(pending.values.requested, 14075.3)
  // Snap rounds where the dial stopped, so the radio never reports the request: once the dial has
  // been still a moment the readout shows where the radio is, rather than holding the request forever.
  state = { ...state, frequencyHz: 14075000 }
  assert.equal(sceneOf(await panel.render(at(now + 500), ctx)).values.requested, 14075.3)
  assert.equal(sceneOf(await panel.render(at(now + 2000), ctx)).values.requested, 14075)
})

test('the digits and the mode follow the radio between renders, and a pending tune shows the request instead', async () => {
  // A render comes at most every 750 ms after the last: digits drawn only from the render's value
  // would show a turn of the radio's own knob that late.
  const { host } = radioHost(() => live)
  const panel = createRadioPanel(host)
  const idle = sceneOf(await panel.render(args, ctx))
  assert.equal(idle.values.pending, 0)
  for (const id of ['frequency-mhz', 'frequency-khz', 'frequency-hz']) {
    const request = idle.layers.find(l => l.id === id)!, radio = idle.layers.find(l => l.id === `${id}-radio`)!
    assert.equal(radio.text?.value, 'radio.frequencyHz')
    assert.deepEqual(radio.when, { value: 'pending', is: 0 })
    assert.deepEqual(request.when, { value: 'pending', is: 1 })
    assert.deepEqual([radio.x, radio.y], [request.x, request.y], `${id}: one place, whichever shows`)
  }
  assert.equal(idle.layers.find(l => l.id === 'mode')?.text?.value, 'radio.mode')

  // The event's answer flips to the request at once, without waiting for a render to say so.
  const answer = await panel.onEvent!(event('frequency-knob', 'tune', 'change', 14076), ctx)
  assert.deepEqual(answer.values, { requested: 14076, pending: 1 })
  assert.equal(sceneOf(await panel.render(args, ctx)).values.pending, 1)

  // Until the radio has said where it is there is nothing live to show, and a hidden pair would show nothing.
  const silent = radioDocument(environment, { ...live, frequencyHz: null, mode: null } as unknown as PanelRadioState)
  assert.ok(!silent.layers.some(l => l.id.endsWith('-radio')))
  assert.equal(silent.layers.find(l => l.id === 'mode')?.text?.literal, '—')
})

test('the panel asks to be rendered when the dial moves, to lay the digits out for a new band', async () => {
  const [descriptor] = await createRadioPanel(radioHost(() => live).host).getPanels({}, ctx)
  assert.deepEqual(descriptor.on, ['tick:1', 'radio'])
})

test('a disconnected, stale or transmitting radio offers nothing that would command it', () => {
  for (const state of [null, { ...live, status: 'disconnected' as const }, { ...live, stale: true }, { ...live, transmitting: true }]) {
    assert.deepEqual(tuningControls(radioDocument(environment, state)), [], JSON.stringify(state))
  }
  assert.equal(radioDocument(environment, null).layers.find(l => l.id === 'frequency')?.text?.literal, '— MHz')
  assert.ok(tuningControls(radioDocument(environment, { ...live, passband: { lowHz: 100, highHz: 2800 }, tuner: 'inline' })).length >= 6)
})

test('a refusal reaches the operator in words, and a placement whose radio changed sends nothing', async () => {
  const { host, commands } = radioHost(() => live)
  host.setRadio = async command => { commands.push(command); return { accepted: false, reason: 'transmitting', state: live } }
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await assert.rejects(panel.onEvent!(event('mode', 'mode-CW', 'activate'), ctx), /while transmitting/)
  assert.deepEqual(commands, [{ id: 'rig-a', mode: 'CW' }])
  await assert.rejects(panel.onEvent!({ ...event('mode', 'mode-CW', 'activate'), config: { radio: 'rig-b' } }, ctx), /selected radio changed/)
  await assert.rejects(panel.onEvent!(event('fake', 'tune', 'commit', 14000), ctx), /Unsupported/)
  assert.equal(commands.length, 1)
})

test('a placement pinned to a radio reads, commands and draws that radio, whatever the logging radio is', async () => {
  const other = { ...live, id: 'rig-b', name: 'Second radio' }, reads: (string | undefined)[] = []
  const { host, commands } = radioHost(() => other, { listRadios: async () => [live, other], readRadio: async id => { reads.push(id); return id === 'rig-b' ? other : live } })
  const panel = createRadioPanel(host)
  // A form may hold section headers too (SDK 1.20); the first is the radio's field.
  const first = (await panel.getPanels({}, ctx))[0].form![0]
  const options = first.type === 'field' ? first.options : undefined
  assert.ok(Array.isArray(options))
  assert.deepEqual(options.map(o => o.value), ['auto', 'rig-a', 'rig-b'])
  const pinned = { ...args, instanceId: 'pinned', config: { radio: 'rig-b' } }
  const scene = sceneOf(await panel.render(pinned, ctx))
  assert.equal(reads.at(-1), 'rig-b')
  // The live meters and the panadapter come from the host: they must name the same radio.
  assert.deepEqual(scene.radio, { node: 'rig-b' })
  assert.equal(scene.controls!.find(c => c.id === 'panadapter')?.radio, 'rig-b')
  await panel.onEvent!({ ...pinned, event: { controlId: 'mode', action: 'mode-CW', phase: 'activate', sequence: 1 } }, ctx)
  assert.deepEqual(commands, [{ id: 'rig-b', selection: 'rig-b', mode: 'CW' }])
})

test('the power button connects and disconnects the radio the placement shows', async () => {
  const connections: unknown[] = []
  const { host } = radioHost(() => live, { setRadioConnection: async c => { connections.push(c); return { accepted: true, state: live } } })
  const panel = createRadioPanel(host)
  const pinned = { ...args, config: { radio: live.id } }
  await panel.render(pinned, ctx)
  await panel.onEvent!({ ...pinned, event: { controlId: 'connection', action: 'disconnect', phase: 'activate', sequence: 1 } }, ctx)
  assert.deepEqual(connections, [{ id: live.id, selection: live.id, connected: false }])
})

test('the meters are bound to the host\'s live readings, not drawn from the last render', () => {
  // A render comes once a second at most: a reading baked in as a literal would move the bar at
  // that pace, and keep showing receive for a second after the radio keyed.
  const scene = radioDocument(environment, { ...live, maxWatts: 10, meters: { signalDbm: -93.5 } })
  assert.deepEqual(scene.radio, {})
  assert.equal(scene.layers.find(l => l.id === 'receive-level')?.text?.value, 'radio.signalDbm')
  assert.equal(scene.layers.find(l => l.id === 'rx-cover')?.scaleX?.value, 'radio.signalDbm')
  assert.deepEqual(scene.layers.find(l => l.id === 'tx-fill')?.scaleX, { value: 'radio.powerOut', input: [0, 10], output: [0, 1] })
  assert.equal(scene.layers.find(l => l.id === 'tx-swr-reading')?.text?.value, 'radio.swr')
  assert.ok(!JSON.stringify(scene).includes('-93'))
})

test('a bad match holds its SWR for ten seconds, and the dBm and receive level stay away until then', async () => {
  let state: PanelRadioState = { ...live, lastTransmission: { swrAverage: 2.4, endedAtMillis: now - 5000 } }
  const panel = createRadioPanel(radioHost(() => state).host)
  const ids = async (millis = now) => sceneOf(await panel.render(at(millis), ctx)).layers.map(l => l.id)
  // Held, at so many seconds since the radio unkeyed: a hold runs from when the transmit meters give
  // way, a second after, or the second they linger eats into it.
  const heldAt = async (since: number) => valueOf(sceneOf(await panel.render(at(now), ctx)).layers.find(l => l.id === 'rx-hold-cover')!.opacity, since)
  assert.ok(!(await ids()).includes('receive-level'))
  assert.ok((await ids()).includes('swr-held-long'))
  assert.equal(await heldAt(10.9), 1)
  assert.equal(await heldAt(11.1), 0)
  assert.ok(!(await ids(now + 5001)).includes('receive-level'))
  assert.ok((await ids(now + 6001)).includes('receive-level'))
  // At the warning level but under 2.0, the ordinary 3-second hold: the host times that one alone.
  state = { ...state, lastTransmission: { swrAverage: 1.9, endedAtMillis: now - 5000 } }
  assert.ok((await ids()).includes('receive-level'))
  assert.equal(await heldAt(3.9), 1)
  assert.equal(await heldAt(4.1), 0)
})

test('the S-unit scale is the operator\'s choice per placement, and survives a restart', async () => {
  const stored = new Map<string, JSONValue>()
  const storage = { kvGet: async (k: string) => stored.get(k) ?? null, kvSet: async (k: string, v: JSONValue) => { stored.set(k, v) } }
  const placement = { ...args, instanceId: 'left' }
  const panel = createRadioPanel(radioHost(() => live, storage).host)
  await panel.render(placement, ctx)
  // The axis labels switch it as well as the number.
  await panel.onEvent!({ ...placement, event: { controlId: 'meter-scale-axis', action: 'toggle-scale', phase: 'activate', sequence: 1 } }, ctx)
  assert.ok(sceneOf(await panel.render(placement, ctx)).layers.some(l => l.id === 'rx-scale-S9'))
  assert.ok(!sceneOf(await panel.render({ ...args, instanceId: 'right' }, ctx)).layers.some(l => l.id === 'rx-scale-S9'))
  const restarted = createRadioPanel(radioHost(() => live, storage).host)
  assert.ok(sceneOf(await restarted.render(placement, ctx)).layers.some(l => l.id === 'rx-scale-S9'))
})

test('a preset width keeps a sideband\'s edge by the carrier, and the centre knob widens about the centre', async () => {
  const state: PanelRadioState = { ...live, passband: { lowHz: 100, highHz: 2800 } }
  const { host, commands } = radioHost(() => state)
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  // Moving the low edge with the width would cut the bottom of every voice.
  await panel.onEvent!(event('passband-centre', 'width-1800', 'activate'), ctx)
  assert.deepEqual(commands.at(-1)?.passband, { lowHz: 100, highHz: 1900 })
  await panel.onEvent!(event('passband-centre', 'pb-width', 'change', 1000), ctx)
  assert.deepEqual(commands.at(-1)?.passband, { lowHz: 500, highHz: 1500 })
  await panel.onEvent!(event('passband-centre', 'pb-shift', 'change', 1200), ctx)
  assert.deepEqual(commands.at(-1)?.passband, { lowHz: 700, highHz: 1700 })
  // A filter cannot close: a scroll that would cross the edges is not sent.
  const sent = commands.length
  await panel.onEvent!(event('passband-high', 'pb-high', 'change', 720), ctx)
  assert.equal(commands.length, sent)
})

const gesture = (gesture: 'zoom' | 'pan' | 'split' | 'floor' | 'range' | 'speed', value: number, instanceId?: string) =>
  ({ ...args, ...(instanceId ? { instanceId } : {}), event: { controlId: 'panadapter', action: 'scope', phase: 'commit' as const, sequence: 1, gesture, value } })

test('the panadapter keeps the width zoomed to per kind of mode, and asks the scope for its span only when that changes', async () => {
  let state: PanelRadioState = { ...live, spectrum: { problem: null, mode: 'center', spanHz: 50000, lowHz: null, highHz: null, refLevelDb: null, speed: null,
    spansHz: [2500, 5000, 12500, 25000, 50000, 100000], refMinDb: -30, refMaxDb: 10, refStepDb: 1, modes: ['center'], speeds: [] } }
  const asked: PanelRadioSpectrumSet[] = []
  const panel = createRadioPanel(radioHost(() => state, { setRadioSpectrum: async s => { asked.push(s); return { accepted: true, state } } }).host)
  const span = async () => sceneOf(await panel.render(args, ctx)).controls!.find(c => c.id === 'panadapter')?.span
  assert.equal(await span(), 75000)
  assert.equal(await span(), 75000)
  // The narrowest span that covers it: a span is half the width shown.
  assert.deepEqual(asked, [{ id: 'rig-a', spanHz: 50000 }])
  // Not kept, the next render would snap the picture back from where the operator zoomed it.
  await panel.onEvent!(gesture('zoom', 150000), ctx)
  assert.equal(await span(), 150000)
  // The app fitted the scope where the zoom ended, to a window panned off the dial and to the radio's
  // other displays: asked again here, the span would be narrowed back under them.
  assert.equal(asked.length, 1)
  state = { ...state, mode: 'CW' }
  assert.equal(await span(), 50000, 'CW keeps its own width')
  state = { ...state, mode: 'LSB' }
  assert.equal(await span(), 150000, 'back on phone, the phone width')
  assert.deepEqual(asked.slice(1), [{ id: 'rig-a', spanHz: 25000 }, { id: 'rig-a', spanHz: 100000 }], 'a change of mode is the panel\'s to fit')
  // A double click on the scale is 0: the default width back.
  await panel.onEvent!(gesture('zoom', 0), ctx)
  assert.equal(await span(), 75000)
})

test('the app tunes, pans and zooms the panafall itself, and what the operator dragged survives a restart', async () => {
  const stored = new Map<string, JSONValue>()
  const storage = { kvGet: async (k: string) => stored.get(k) ?? null, kvSet: async (k: string, v: JSONValue) => { stored.set(k, v) } }
  const { host, commands } = radioHost(() => live, storage)
  const panel = createRadioPanel(host)
  const scope = async (p = panel) => sceneOf(await p.render({ ...args, instanceId: 'left' }, ctx)).controls!.find(c => c.id === 'panadapter')!
  const first = await scope()
  // A bandScope at extension API 17 gets the native gestures; a tuneStep would fix every click to it
  // where the app's own step follows the zoom.
  assert.equal(first.kind, 'bandScope')
  assert.equal(first.tuneStep, undefined)
  for (const [kind, value] of [['zoom', 20000], ['split', .7], ['floor', -10], ['range', 60], ['speed', 16], ['pan', 14100000]] as const) {
    await panel.onEvent!(gesture(kind, value, 'left'), ctx)
  }
  // The radio is moved by the app, never by the panel answering a gesture.
  assert.deepEqual(commands, [])
  // Only a click the app could not tune itself comes as a commit with no gesture: the host is asked,
  // so a refusal names its reason rather than reading as a command the panel does not know.
  await panel.onEvent!({ ...args, instanceId: 'left', event: { controlId: 'panadapter', action: 'scope', phase: 'commit', sequence: 2, value: 14074000 } }, ctx)
  assert.deepEqual(commands, [{ id: 'rig-a', frequencyHz: 14074000 }])
  const restarted = await scope(createRadioPanel(radioHost(() => live, storage).host))
  assert.deepEqual([restarted.span, restarted.split, restarted.floor, restarted.range, restarted.waterfallSpeed], [20000, .7, -10, 60, 16])
})

test('the panafall marks the band\'s edges and where each kind of mode starts, and nothing else', async () => {
  const state: PanelRadioState = { ...live, spectrum: { problem: null, mode: 'center', spanHz: 50000, lowHz: 14024000, highHz: 14124000, refLevelDb: null, speed: null,
    spansHz: [50000], refMinDb: -30, refMaxDb: 10, refStepDb: 1, modes: ['center'], speeds: [] } }
  const panel = createRadioPanel(radioHost(() => state).host)
  const marks = async (config: Record<string, JSONValue> = {}) =>
    sceneOf(await panel.render({ ...args, config, operation: { stationCall: 'KI2D' } }, ctx)).controls!.find(c => c.id === 'panadapter')!.layers ?? []
  const layers = await marks()
  // The whole band, not only the sweep about the dial: a pan to an edge must find it drawn.
  assert.deepEqual(layers.filter(l => l.id.startsWith('plan:edge:')).map(l => l.x), ['freq:14000000-1.5px', 'freq:14350000-1.5px'])
  // The plan's own stretches come from the library the app hands the bundle, which differs from this
  // repo's: only the kinds are fixed here. band-plan.test.ts holds the shape.
  const labels = layers.filter(l => l.kind === 'text').map(l => l.text)
  assert.equal(labels[0], 'CW')
  assert.ok(labels.includes('Phone') && labels.every(text => ['CW', 'Data', 'Phone', 'All modes'].includes(text!)), labels.join())
  assert.ok(!layers.some(l => /FT[48]/.test(l.id)))
  assert.ok(layers.every(l => l.y === undefined || String(l.y).startsWith('spectrum+')))
  // With no panadapter, the labels hang from the waterfall's top.
  assert.ok((await marks({ display: 'waterfall' })).filter(l => l.kind === 'text').every(l => String(l.y).startsWith('waterfall+')))
  // Off the bands, nothing.
  assert.deepEqual(sceneOf(await createRadioPanel(radioHost(() => ({ ...state, frequencyHz: 9000000 })).host).render(args, ctx)).controls!.find(c => c.id === 'panadapter')!.layers, undefined)
})

test('with no station to place it, the panafall marks only the band\'s widest edges', async () => {
  const state: PanelRadioState = { ...live, frequencyHz: 1840000, mode: 'CW', spectrum: { problem: null, mode: 'center', spanHz: 50000, lowHz: 1790000, highHz: 1890000, refLevelDb: null, speed: null,
    spansHz: [50000], refMinDb: -30, refMaxDb: 10, refStepDb: 1, modes: ['center'], speeds: [] } }
  const panel = createRadioPanel(radioHost(() => state).host)
  for (const operation of [{}, { stationCall: '' }, { stationCall: 'XX0XXX' }] as Record<string, JSONValue>[]) {
    const layers = sceneOf(await panel.render({ ...args, operation }, ctx)).controls!.find(c => c.id === 'panadapter')!.layers ?? []
    // Every region's plan at once dims 160 m below 1810 kHz, as Region 1's, inside a US station's band.
    assert.deepEqual(layers.filter(l => l.id.startsWith('plan:edge:')).map(l => l.x), ['freq:1800000-1.5px', 'freq:2000000-1.5px'], JSON.stringify(operation))
    assert.ok(!layers.some(l => l.id.startsWith('plan:mode')), JSON.stringify(operation))
  }
})

// A FlexRadio's scope, which the app widens for the widest display on screen: a band map beside the
// panel may want all of it, and the panel asking for its own span would narrow the map's.
test('where the app sizes the scope itself, the panadapter only crops to its width', async () => {
  const state = { ...live, spectrum: { problem: null, mode: 'center', spanHz: 84000, lowHz: null, highHz: null, refLevelDb: null, speed: null,
    spansHz: [10500, 21000, 42000, 84000], refMinDb: -30, refMaxDb: 30, refStepDb: 1, modes: ['center'], speeds: [], autoSpan: true } } as PanelRadioState
  const asked: PanelRadioSpectrumSet[] = []
  const panel = createRadioPanel(radioHost(() => state, { setRadioSpectrum: async s => { asked.push(s); return { accepted: true, state } } }).host)
  assert.equal(sceneOf(await panel.render(args, ctx)).controls!.find(c => c.id === 'panadapter')?.span, 75000)
  assert.deepEqual(asked, [])
})

test('a tune shows in the transmit bar\'s red, as the carrier it is', () => {
  const art = (tuner: 'inline' | 'tuning') => radioDocument(environment, { ...live, tuner }).layers.find(l => l.id === 'atu-pill')!.svg!
  const label = (tuner: 'inline' | 'tuning') => radioDocument(environment, { ...live, tuner }).layers.find(l => l.id === 'atu')!.text!
  assert.ok(art('tuning').includes('#d04a34'))
  assert.equal(label('tuning').color, environment.colors.onDanger)
  assert.ok(!art('inline').includes('#d04a34'))
})

test('the face and the panafall draw in the pane\'s theme, whatever style a placement was saved with', async () => {
  const c = environment.colors
  const panel = createRadioPanel(radioHost(() => live).host)
  const face = async (config: Record<string, JSONValue>) => sceneOf(await panel.render({ ...args, config }, ctx))
  // A placement from before themes keeps its saved teal style and waterfall: neither may bring back
  // the panel's own colours over the operator's theme.
  const saved = await face({ theme: 'light', colors: 'teal' })
  assert.ok(saved.layers.find(l => l.id === 'face')!.svg!.includes(`fill="${c.surface}"`))
  const scope = saved.controls!.find(l => l.id === 'panadapter')!
  assert.deepEqual([scope.backgroundColor, scope.traceColor, scope.center?.spectrum?.color], [c.surfaceContainer, c.primary, c.primary])
  assert.equal((await face({ trace: 'secondary' })).controls!.find(l => l.id === 'panadapter')!.traceColor, c.secondary)
  // The quietest stops stay near the background, so the noise floor is the panafall, not a speckle of the hue.
  assert.deepEqual([scope.waterfallColors![0], scope.waterfallColors![4], scope.palette], [c.surfaceContainer, c.primary, undefined])
  // A palette picked by name is the app's.
  const heat = (await face({ colors: 'heat' })).controls!.find(l => l.id === 'panadapter')!
  assert.deepEqual([heat.palette, heat.waterfallColors], ['heat', undefined])
  assert.ok(!(await panel.getPanels({}, ctx))[0].form!.some(f => 'key' in f && f.key === 'theme'), 'no style of its own to pick')
})

test('a radio that tunes apart from its tuner switch gets a Tune pill beside the ATU pill, and a press tunes', async () => {
  const state = { ...live, tuner: 'bypassed' as const, canStartTune: true }
  const { host, commands } = radioHost(() => state)
  const scene = radioDocument(environment, state)
  const tune = scene.controls!.find(c => c.id === 'tune-pill')!, atu = scene.controls!.find(c => c.id === 'atu-pill')!
  assert.equal(tune.y, atu.y, 'side by side')
  assert.ok(tune.x! + tune.width! <= atu.x!, 'to its left, not over it')
  assert.equal(scene.layers.find(l => l.id === 'tune')?.text?.literal, 'TUNE')
  assert.equal(scene.layers.find(l => l.id === 'atu')?.text?.literal, 'BYPASS')
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await panel.onEvent!(event('tune-pill', 'start-tune', 'activate'), ctx)
  // Alone: the host refuses a tune that rides with any other setting.
  assert.deepEqual(commands, [{ id: 'rig-a', startTune: true }])
})

test('without room for two pills, the Tune pill is a "T" in the one pill\'s width, the tuner\'s words shortened', () => {
  const state = { ...live, tuner: 'bypassed' as const, canStartTune: true }
  const scene = radioDocument({ ...environment, width: 320 }, state)
  const tune = scene.controls!.find(c => c.id === 'tune-pill')!, atu = scene.controls!.find(c => c.id === 'atu-pill')!
  const alone = radioDocument({ ...environment, width: 320 }, { ...state, canStartTune: false }).controls!.find(c => c.id === 'atu-pill')!
  assert.equal(tune.x, alone.x, 'the column does not widen into the frequency')
  assert.equal(atu.x! + atu.width!, alone.x! + alone.width!)
  assert.equal(scene.layers.find(l => l.id === 'tune')?.text?.literal, 'T')
  assert.equal(scene.layers.find(l => l.id === 'atu')?.text?.literal, 'BYP')
})

test('no Tune pill where the radio cannot start one apart — a Flex, whose in line is the tune — nor while one runs', () => {
  const flex = radioDocument(environment, { ...live, tuner: 'bypassed', canStartTune: false })
  assert.equal(flex.controls!.find(c => c.id === 'tune-pill'), undefined)
  assert.equal(flex.layers.find(l => l.id === 'tune'), undefined)
  // Pressed again mid-tune it would key the radio over its own carrier.
  const tuning = radioDocument(environment, { ...live, tuner: 'tuning', canStartTune: true })
  assert.equal(tuning.controls!.find(c => c.id === 'tune-pill'), undefined)
  assert.ok(tuning.layers.find(l => l.id === 'tune-pill')!.svg!.includes('#d04a34'), 'red, like the carrier it is')
})

test('too narrow for three columns, only the left column moves, to a row above the panafall', () => {
  const state = { ...live, tuner: 'inline' as const, passband: { lowHz: 100, highHz: 2800 } }
  const top = (scene: SvgScene, id: string) => scene.controls!.find(c => c.id === id)!.y!
  const wide = radioDocument(environment, state), narrow = radioDocument({ ...environment, width: 320 }, state)
  assert.equal(top(wide, 'mode'), top(wide, 'frequency-knob'))
  assert.ok(top(narrow, 'mode') > top(narrow, 'meter-scale'))
  assert.ok(top(narrow, 'mode') < top(narrow, 'panadapter'))
  assert.ok(top(narrow, 'atu-pill') < top(narrow, 'meter-scale'))
})

test('the meter and the passband box show whenever they fit, and never push the narrow row of pills out', () => {
  const state = { ...live, passband: { lowHz: 100, highHz: 2800 } }
  const has = (scene: SvgScene, id: string) => scene.layers.some(l => l.id === id)
  const inside = (scene: SvgScene, height: number) => scene.layers.filter(l => /^(rx-|tx-|passband-)/.test(l.id)).every(l => l.y + l.height <= height)
  const short = radioDocument({ ...environment, height: 130 }, state)
  assert.ok(has(short, 'rx-ramp') && has(short, 'passband-box'), 'a pane well short of 160 still has room for both')
  assert.ok(inside(short, 130))
  const tiny = radioDocument({ ...environment, height: 90 }, state)
  assert.ok(!has(tiny, 'rx-ramp') && !has(tiny, 'passband-box'))
  const problem = radioDocument({ ...environment, height: 130 }, { ...state, problem: 'Cable unplugged' })
  const notice = problem.layers.find(l => l.id === 'confirmation')!
  assert.ok(problem.layers.filter(l => /^(rx-|passband-)/.test(l.id)).every(l => l.y + l.height <= notice.y), 'nor do they run into a lasting notice')
  const narrow = (height: number) => radioDocument({ ...environment, width: 320, height }, state)
  const mode = narrow(140).controls!.find(c => c.id === 'mode')!
  assert.ok(!has(narrow(140), 'rx-ramp') && mode.y! + mode.height! <= 140, 'narrow, the pills come before the meter')
  assert.ok(has(narrow(220), 'rx-ramp'))
})

test('a radio picking receive and transmit antennas apart gets a pill for each', async () => {
  const antennas = { rxPorts: ['ANT1', 'ANT2', 'RX_A'], txPorts: ['ANT1', 'ANT2'], rx: 'RX_A', tx: 'ANT1', separate: true }
  const { host, commands } = radioHost(() => ({ ...live, antennas }))
  const scene = radioDocument(environment, { ...live, antennas })
  assert.equal(scene.layers.find(l => l.id === 'antenna-rx')?.text?.literal, 'RX: RA')
  assert.equal(scene.layers.find(l => l.id === 'antenna-tx')?.text?.literal, 'TX: A1')
  assert.deepEqual(scene.controls!.find(c => c.id === 'antenna-rx')?.menu?.map(m => m.label), ['ANT1', 'ANT2', 'RX_A'])
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await panel.onEvent!(event('antenna-tx', 'ant-tx:ANT2', 'activate'), ctx)
  assert.deepEqual(commands, [{ id: 'rig-a', antenna: { tx: 'ANT2' } }])
  // One port for both, or only one port: no pill to choose with.
  assert.ok(radioDocument(environment, { ...live, antennas: { ...antennas, separate: false } }).layers.some(l => l.id === 'antenna'))
  assert.ok(!radioDocument(environment, { ...live, antennas: { rxPorts: ['ANT1'], txPorts: ['ANT1'], rx: 'ANT1', tx: 'ANT1', separate: false } }).layers.some(l => l.id.startsWith('antenna')))
})

test('the power pill offers steps that suit the radio\'s maximum, and picking one sets the power', async () => {
  const menu = (maxWatts?: number) => radioDocument(environment, { ...live, maxWatts }).controls!.find(c => c.id === 'power-pill')!.menu!.map(i => i.label)
  assert.deepEqual(menu(5), ['1 W', '2 W', '3 W', '4 W', '5 W'])
  assert.deepEqual(menu(10), ['1 W', '2 W', '5 W', '7 W', '8 W', '10 W'])
  assert.deepEqual(menu(20), ['1 W', '5 W', '10 W', '15 W', '18 W', '20 W'])
  assert.deepEqual(menu(100), ['1 W', '5 W', '20 W', '50 W', '80 W', '90 W', '100 W'])
  assert.deepEqual(menu(200), ['1 W', '5 W', '20 W', '75 W', '100 W', '150 W', '200 W'])
  assert.deepEqual(menu(600), ['1 W', '5 W', '20 W', '100 W', '200 W', '400 W', '600 W'])
  assert.deepEqual(menu(1500), ['1 W', '5 W', '50 W', '100 W', '400 W', '800 W', '1200 W', '1500 W'])
  // A radio stating no maximum is taken for a 100 W one.
  assert.deepEqual(menu(undefined), menu(100))
  // A maximum between the listed ones never offers more than the radio has, and always offers all of it.
  assert.deepEqual(powerSteps(15), [1, 5, 10, 15])
  assert.deepEqual(powerSteps(50), [1, 5, 20, 50])
  assert.deepEqual(powerSteps(300), [1, 5, 20, 100, 200, 300])
  assert.deepEqual(powerSteps(1000), [1, 5, 50, 100, 400, 800, 1000])
  assert.deepEqual(powerSteps(2000), [1, 5, 50, 100, 400, 800, 1200, 1500, 2000])
  const { host, commands } = radioHost(() => live)
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await panel.onEvent!(event('power-pill', 'watts-50', 'activate'), ctx)
  assert.deepEqual(commands, [{ id: 'rig-a', powerWatts: 50 }])
  // The pill shows the radio's report, which a radio rounds to its own steps, not the step picked.
  assert.equal(sceneOf(await panel.render(args, ctx)).layers.find(l => l.id === 'power')?.text?.literal, '5 W')
})

test('beside the passband box, four widths for the mode: the filter\'s own lit, each a button that sets it', async () => {
  const state = { ...live, passband: { lowHz: 100, highHz: 2800 } }
  const presets = (scene: SvgScene) => scene.controls!.filter(c => c.id.startsWith('passband-preset-')).map(c => c.event)
  const scene = radioDocument(environment, state)
  assert.deepEqual(presets(scene), ['width-1800', 'width-2400', 'width-2700', 'width-3000'])
  // The lit one is the filter's width, so a glance says which preset the radio is on.
  assert.equal(scene.layers.find(l => l.id === 'passband-preset-2')?.text?.fontWeight, 700)
  assert.equal(scene.layers.find(l => l.id === 'passband-preset-1')?.text?.fontWeight, 400)
  // Lit as every active button in the panel is: a step lighter than primary, its text two darker.
  assert.ok(scene.layers.find(l => l.id === 'passband-preset-2-box')?.svg?.includes(`fill="${environment.colors.primaryLight}"`))
  assert.equal(scene.layers.find(l => l.id === 'passband-preset-2')?.text?.color, environment.colors.primaryDarker)
  assert.deepEqual(presets(radioDocument(environment, { ...state, mode: 'CW', passband: { lowHz: -250, highHz: 250 } })), ['width-250', 'width-400', 'width-500', 'width-600'])
  // Without the radio's own filter there is nothing to set a width from: shown, but no buttons.
  const unknown = radioDocument(environment, live)
  assert.deepEqual(presets(unknown), [])
  assert.ok(unknown.layers.some(l => l.id === 'passband-preset-0'))
  // A sideband keeps the edge nearest the carrier.
  const { host, commands } = radioHost(() => state)
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await panel.onEvent!(event('passband-preset-1', 'width-2400', 'activate'), ctx)
  assert.deepEqual(commands.at(-1)?.passband, { lowHz: 100, highHz: 2500 })
})

test('transmitting, the meter is two rows in the receive bar\'s room: RF out and compression, then SWR and ALC', () => {
  const scene = radioDocument(environment, { ...live, maxWatts: 100 })
  const layer = (id: string) => scene.layers.find(l => l.id === id)!
  const [power, comp, swr, alc] = ['tx-fill', 'tx-comp-fill', 'tx-swr-fill', 'tx-alc-fill'].map(layer)
  assert.equal(power.y, comp.y)
  assert.equal(swr.y, alc.y)
  assert.ok(swr.y > power.y + power.height)
  // RF out and SWR take 70% of the width beside the two narrower bars.
  const whole = alc.x + alc.width - power.x
  assert.ok(Math.abs(power.width / (whole - (comp.x - power.x - power.width)) - .7) < .01)
  assert.equal(swr.width, power.width)
  assert.deepEqual([power, comp, swr, alc].map(l => l.scaleX?.value), ['radio.powerOut', 'radio.compression', 'radio.swr', 'radio.alc'])
  // Both rows end inside the room the receive bar has: keying never moves the panafall.
  const rxBottom = Math.max(...scene.layers.filter(l => l.id.startsWith('rx-')).map(l => l.y + l.height))
  const txBottom = Math.max(...scene.layers.filter(l => l.id.startsWith('tx-')).map(l => l.y + l.height))
  const pan = scene.controls!.find(c => c.id === 'panadapter')!
  assert.ok(txBottom <= pan.y! && rxBottom <= pan.y!)
})

test('the transmit meters stay up a second after the radio unkeys, receive waits for them, and with no radio the meter is receive\'s', () => {
  // Bound to `radio.transmitting`, a short over's readings vanish the moment it ends, before they can be
  // read. A pane with no radio has no seconds since a transmission at all, and read as the bottom of a
  // range that counts them up, it would show empty transmit meters, as though on the air.
  for (const [r, since, transmitting] of [[live, 0, 1], [live, .9, 1], [live, 1.5, 0], [null, undefined, 0]] as const) {
    const scene = radioDocument(environment, r)
    const opacity = (id: string) => valueOf(scene.layers.find(l => l.id === id)!.opacity, since)
    assert.equal(opacity('tx-fill'), transmitting, `${since} seconds since`)
    assert.equal(opacity('tx-alc-fill'), transmitting, `${since} seconds since`)
    assert.equal(opacity('rx-ramp'), 1 - transmitting, `${since} seconds since`)
  }
})

const clarifiers = { rit: false, xit: false, ritHz: 0, xitHz: 0, shared: true, canSwitchRit: true, canSwitchXit: true }
const ritXitControls = (scene: SvgScene) => scene.controls!.filter(c => c.id.startsWith('rit-xit')).map(c => c.event)

// A radio whose driver reads no clarifiers has none to show, not clarifiers at zero; one whose CAT
// cannot throw a switch must not offer a tap the app refuses.
test('the clarifiers show under the passband box only for a radio that reads them, each switch a button only where the app can throw it', () => {
  const state = { ...live, passband: { lowHz: 100, highHz: 2800 } }
  assert.deepEqual(ritXitControls(radioDocument(environment, state)), [])
  const scene = radioDocument(environment, { ...state, ritXit: { ...clarifiers, rit: true, ritHz: -120, xitHz: -120 } } as PanelRadioState)
  assert.deepEqual(ritXitControls(scene), ['rit-toggle', 'xit-toggle', 'offset', 'down', 'up', 'clear'])
  const box = scene.layers.find(l => l.id === 'passband-box')!, rit = scene.layers.find(l => l.id === 'rit-xit-rit')!
  assert.equal(rit.x, box.x)
  assert.ok(rit.y >= box.y + box.height, 'under the passband box')
  assert.equal(rit.text?.fontWeight, 700, 'lit while on')
  assert.equal(rit.text?.color, environment.colors.primaryDarker)
  assert.ok(scene.layers.find(l => l.id === 'rit-xit-rit-box')?.svg?.includes(`fill="${environment.colors.primaryLight}"`))
  assert.equal(scene.values.clarifierHz, -120)
  // Signed as a rig's clarifier reads: a plus sign only on the layer drawn for zero and up.
  assert.equal(scene.layers.find(l => l.id === 'rit-xit-offset-plus')?.text?.prefix, '+')
  assert.deepEqual(scene.layers.find(l => l.id === 'rit-xit-offset-minus')?.when, { value: 'clarifierHz', max: -1 })
  const fixed = radioDocument(environment, { ...state, ritXit: { ...clarifiers, canSwitchXit: false } } as PanelRadioState)
  assert.deepEqual(ritXitControls(fixed), ['rit-toggle', 'offset', 'down', 'up', 'clear'])
  assert.ok(fixed.layers.some(l => l.id === 'rit-xit-xit'), 'a fixed switch still shows as the radio reports it')
  assert.deepEqual(ritXitControls(radioDocument(environment, { ...state, transmitting: true, ritXit: clarifiers } as PanelRadioState)), [])
})

test('the clarifier steps by the mode, moves what is on, and the knob sets the offset it shows', async () => {
  let state = { ...live, mode: 'CW', passband: { lowHz: -250, highHz: 250 }, ritXit: { ...clarifiers } } as PanelRadioState
  const { host, commands } = radioHost(() => state)
  const sentRitXit = () => commands.at(-1)?.ritXit
  const panel = createRadioPanel(host)
  await panel.render(args, ctx)
  await panel.onEvent!(event('rit-xit-rit', 'rit-toggle', 'activate'), ctx)
  assert.deepEqual(commands.at(-1), { id: 'rig-a', ritXit: { rit: true } })
  // CW by the ten.
  const up = await panel.onEvent!(event('rit-xit-up', 'up', 'activate'), ctx)
  assert.deepEqual(sentRitXit(), { ritHz: 10 })
  assert.equal(up.values?.clarifierHz, 10)
  // The knob sets the offset shown, and a second turn before the radio reports moves from the first.
  await panel.onEvent!(event('rit-xit-offset', 'offset', 'change', 300), ctx)
  assert.deepEqual(sentRitXit(), { ritHz: 300 })
  await panel.onEvent!(event('rit-xit-down', 'down', 'activate'), ctx)
  assert.deepEqual(sentRitXit(), { ritHz: 290 })
  // Past what the radios that keep one offset take, it stops there.
  await panel.onEvent!(event('rit-xit-offset', 'offset', 'change', 20000), ctx)
  assert.deepEqual(sentRitXit(), { ritHz: 9999 })
  // Two offsets, XIT alone on: the buttons move XIT's, and clear puts both back.
  state = { ...live, mode: 'USB', ritXit: { ...clarifiers, shared: false, xit: true, ritHz: -40, xitHz: 500 } } as PanelRadioState
  await panel.render(at(now + 5000), ctx)
  await panel.onEvent!(event('rit-xit-up', 'up', 'activate'), ctx)
  assert.deepEqual(sentRitXit(), { xitHz: 550 })
  await panel.onEvent!(event('rit-xit-clear', 'clear', 'activate'), ctx)
  assert.deepEqual(sentRitXit(), { ritHz: 0, xitHz: 0 })
  // Every data mode by the ten, as the app steps it, whatever name the driver gives it.
  state = { ...live, mode: 'RTTY-USB', ritXit: { ...clarifiers } } as PanelRadioState
  await panel.render(at(now + 10000), ctx)
  await panel.onEvent!(event('rit-xit-up', 'up', 'activate'), ctx)
  assert.deepEqual(sentRitXit(), { ritHz: 10 })
})

// The boxes show a change ahead of the radio's report of it; one the app refused never comes, so
// the box must not keep showing it, and the message must say why it was refused.
test('a refused clarifier change goes back to the radio\'s own, and says why', async () => {
  const state = { ...live, mode: 'CW', ritXit: { ...clarifiers } } as PanelRadioState
  let reason: PanelRadioResult['reason'] = 'expired'
  const { host } = radioHost(() => state, { setRadio: async () => ({ accepted: false, reason, state }) })
  const panel = createRadioPanel(host)
  const lit = (scene: SvgScene) => scene.layers.find(l => l.id === 'rit-xit-rit-box')?.svg?.includes(`fill="${environment.colors.primaryLight}"`)
  await panel.render(args, ctx)
  await assert.rejects(panel.onEvent!(event('rit-xit-rit', 'rit-toggle', 'activate'), ctx), { message: 'Radio is not connected or its readings are stale.' })
  assert.equal(lit(sceneOf(await panel.render(args, ctx))), false)
  reason = 'unsupported'
  await assert.rejects(panel.onEvent!(event('rit-xit-xit', 'xit-toggle', 'activate'), ctx), { message: 'This radio cannot do that.' })
  // A tap on a switch drawn before the radio's clarifiers were read.
  const unread = createRadioPanel(radioHost(() => live).host)
  await unread.render(args, ctx)
  await assert.rejects(unread.onEvent!(event('rit-xit-rit', 'rit-toggle', 'activate'), ctx), { message: 'No current radio data' })
})

// Narrow, the clarifiers go under the pills; a short pane has no room for them, and a control
// past its edge is one nobody can reach.
test('narrow and short, the clarifiers show only where they fit', () => {
  const state = { ...live, passband: { lowHz: 100, highHz: 2800 }, ritXit: { ...clarifiers } } as PanelRadioState
  for (const height of [200, 260, 600]) {
    const scene = radioDocument({ ...environment, width: 300, height }, state)
    for (const c of scene.controls!.filter(c => c.id.startsWith('rit-xit'))) assert.ok(c.y! + c.height! <= height, `${c.id} inside ${height}`)
    if (height === 600) assert.ok(ritXitControls(scene).length > 0, 'shown where there is room')
  }
})

// Muted only moves the ground: a box drawn in the ground's own colour would vanish into it.
test('a muted background is the theme\'s dialog header, and the boxes on it a darker step of it', async () => {
  const state = { ...live, passband: { lowHz: 100, highHz: 2800 } }
  const fill = (scene: SvgScene, id: string) => scene.layers.find(l => l.id === id)?.svg?.match(/fill="([^"]+)"/)?.[1]
  const normal = radioDocument(environment, state), muted = radioDocument(environment, state, undefined, '', { muted: true })
  assert.equal(fill(normal, 'face'), environment.colors.surface)
  assert.equal(fill(muted, 'face'), environment.colors['dialog.header'])
  // Darker than the ground in light mode too, where white boxes glare.
  const box = fill(radioDocument({ ...environment, brightness: 'light' }, state, undefined, '', { muted: true }), 'passband-box')!
  const level = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0)
  assert.ok(level(box) < level(environment.colors['dialog.header']))
  // An app whose theme names no dialog header: its gray.
  const { 'dialog.header': _, ...plain } = environment.colors
  assert.equal(fill(radioDocument({ ...environment, colors: plain }, state, undefined, '', { muted: true }), 'face'), environment.colors.surfaceContainer)
  // The setting reaches the drawing.
  const panel = createRadioPanel(radioHost(() => state).host)
  assert.equal(fill(sceneOf(await panel.render({ ...args, config: { background: 'muted' } }, ctx)), 'face'), environment.colors['dialog.header'])
})

// The dialog sets what the app does with the radio it follows, so only that radio's name opens it;
// and the name's button covers the name alone, never the frequency dial it can run over.
test('the logging radio\'s name opens its settings, where the app offers them', async () => {
  const logging = { ...live, set: 'A' as const }
  const opened: unknown[] = []
  const showRadioSettings = async (args: { id: string; selection?: string }) => { opened.push(args); return { accepted: true, state: logging } }
  const { host } = radioHost(() => logging, { showRadioSettings })
  const panel = createRadioPanel(host)
  const scene = sceneOf(await panel.render(args, ctx))
  const name = scene.controls!.find(c => c.id === 'radio-name')!
  assert.equal(name.event, 'settings')
  const dial = scene.controls!.find(c => c.id === 'frequency-knob')!
  assert.ok(name.x! >= dial.x! + dial.width!, 'clear of the frequency dial')
  await panel.onEvent!(event('radio-name', 'settings', 'activate'), ctx)
  assert.deepEqual(opened, [{ id: 'rig-a' }])
  // Another radio's, or an app that cannot open it: plain text.
  const other = createRadioPanel(radioHost(() => ({ ...live, set: null }), { showRadioSettings }).host)
  assert.ok(!sceneOf(await other.render(args, ctx)).controls!.some(c => c.id === 'radio-name'))
  const older = createRadioPanel(radioHost(() => logging).host)
  assert.ok(!sceneOf(await older.render(args, ctx)).controls!.some(c => c.id === 'radio-name'))
  // A long name in a narrower pane runs over the dial; its button still starts where the dial ends.
  const long = { ...logging, name: 'IC-7300 via flrig' }
  const narrow = sceneOf(await createRadioPanel(radioHost(() => long, { showRadioSettings }).host).render({ ...args, environment: { ...environment, width: 480 } }, ctx))
  const longName = narrow.controls!.find(c => c.id === 'radio-name')!, narrowDial = narrow.controls!.find(c => c.id === 'frequency-knob')!
  assert.ok(longName.x! >= narrowDial.x! + narrowDial.width!, 'clear of the frequency dial')
  // A refusal says the settings cannot open, not that the radio is gone: it may well be connected.
  const refused = createRadioPanel(radioHost(() => logging, { showRadioSettings: async () => ({ accepted: false, reason: 'unsupported', state: logging }) }).host)
  await refused.render(args, ctx)
  await assert.rejects(refused.onEvent!(event('radio-name', 'settings', 'activate'), ctx), { message: 'This radio’s settings cannot open here.' })
})

// Every test above hands the panel a host of its own; the bundle hands it the SDK's, and a method
// that SDK lacks leaves the name plain text in every real app.
test('the SDK the bundle is built with can open the radio\'s settings', () => {
  assert.equal(typeof (sdkHost as Host).showRadioSettings, 'function')
})
