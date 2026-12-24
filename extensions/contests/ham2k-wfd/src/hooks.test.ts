// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Winter Field Day through its HOOKS — the scoring, the search and the ref's
// names — the way the app calls them.
//
// This extension is a deliberate copy of `ham2k-fd` (see `scorer.ts`), so
// nothing but tests notices when one drifts from the other on a rule they are
// supposed to share. The rules both contests share are asserted here AND in
// `ham2k-fd/src/hooks.test.ts`; a fix applied to one and forgotten in the
// other fails the file that was forgotten. What is Winter Field Day's own —
// weighted objectives, the modes it bars, satellite contacts, Yukon's section —
// is asserted only here.

import assert from "node:assert/strict"
import { describe, test } from "node:test"

import type { JSONValue } from "@ham2k/extension-sdk"

import { loadExtension } from "./sdkGapTesting.ts"

const wfd = await loadExtension(() => import("./index.ts"))

type Score = { value: number; dupe?: boolean; notices?: string[]; alerts?: string[] }
type Tally = { total: number; summary?: string; longSummary?: string }
type ScoreResult = { qsoScores: Record<string, Score>; operationSummary: Record<string, Tally> }

/// A QSO carrying Winter Field Day's exchange ref.
function contestQso(
  call: string,
  opts: { band: string; mode: string; uuid?: string; section?: string },
): Record<string, JSONValue> {
  const ref: Record<string, JSONValue> = { type: 'wfd' }
  if (opts.section) ref.location = opts.section
  return {
    uuid: opts.uuid ?? `${call}-${opts.band}-${opts.mode}`,
    their: { call },
    band: opts.band,
    mode: opts.mode,
    startAtMillis: Date.UTC(2026, 0, 24, 19),
    refs: [ref],
  }
}

async function score(setup: Record<string, JSONValue>, qsos: Record<string, JSONValue>[]): Promise<ScoreResult> {
  const ref = { type: 'wfd', ...setup }
  return (await wfd.runHook('scoring', 'scoreQsos', {
    operation: { uuid: 'op', stationCall: 'W1AW', refs: [ref] },
    qsos,
    ref,
  })) as ScoreResult
}

/// The contest's one operation tally, whatever the scorer keys it by.
function tally(result: ScoreResult): Tally {
  const tallies = Object.values(result.operationSummary)
  assert.equal(tallies.length, 1)
  return tallies[0]
}

async function suggest(searchTerm?: string): Promise<Record<string, unknown>[]> {
  return (await wfd.runHook('activity', 'suggest', searchTerm === undefined ? {} : { searchTerm })) as Record<string, unknown>[]
}

async function decorate(ref: Record<string, JSONValue>): Promise<Record<string, unknown>> {
  return (await wfd.runHook('ref:wfd', 'decorateRef', { ref: { type: 'wfd', ...ref } })) as Record<string, unknown>
}

describe('the rules Winter Field Day shares with ARRL Field Day', () => {
  test('data scores as CW does, not as phone', async () => {
    // scorer.test.ts totals one SSB and one CW contact; the data rate is the
    // third column of the points table and nothing else reaches it.
    const result = await score({}, [
      contestQso('K1AAA', { band: '20m', mode: 'SSB', uuid: 'a' }),
      contestQso('K1BBB', { band: '20m', mode: 'CW', uuid: 'b' }),
      contestQso('K1CCC', { band: '20m', mode: 'RTTY', uuid: 'c' }),
    ])
    assert.equal(result.qsoScores.a.value, 1)
    assert.equal(result.qsoScores.b.value, 2)
    assert.equal(result.qsoScores.c.value, 2)
  })

  test('the same station counts again on a new band or mode, and only then', async () => {
    // The dupe rule is per band AND mode. A key missing either half refuses
    // real points; a key with more than both awards the same contact twice.
    const result = await score({}, [
      contestQso('K1AAA', { band: '20m', mode: 'SSB', uuid: 'a' }),
      contestQso('K1AAA', { band: '40m', mode: 'SSB', uuid: 'b' }),
      contestQso('K1AAA', { band: '20m', mode: 'CW', uuid: 'c' }),
      contestQso('K1AAA', { band: '20m', mode: 'SSB', uuid: 'd' }),
    ])
    const scores = result.qsoScores
    assert.equal(scores.b.value, 1, 'new band')
    assert.ok(scores.b.notices?.includes('newBand'))
    assert.equal(scores.c.value, 2, 'new mode')
    assert.ok(scores.c.notices?.includes('newMode'))
    assert.equal(scores.d.value, 0, 'same band and mode')
    assert.equal(scores.d.dupe, true)
  })

  test('ARRL, RAC and non-section locations are all on the sections checklist', async () => {
    // Three tallies because the rules count them three ways; a checklist that
    // read only the ARRL one would hide a log's Canada and DX contacts.
    const result = await score({}, [
      contestQso('K1AAA', { band: '20m', mode: 'SSB', section: 'ENY', uuid: 'a' }),
      contestQso('VE3BBB', { band: '20m', mode: 'SSB', section: 'ONS', uuid: 'b' }),
      contestQso('G0CCC', { band: '20m', mode: 'SSB', section: 'DX', uuid: 'c' }),
    ])
    const detail = tally(result).longSummary ?? ''
    assert.match(detail, /### Sections: 2 of 86/)
    assert.match(detail, /\*\*~~ENY~~\*\*/)
    assert.match(detail, /\*\*~~ONS~~\*\*/)
    assert.match(detail, /^Other \*\*~~DX~~\*\*$/m)
  })

  test('the WARC bands score nothing, and say so', async () => {
    // Winter Field Day excludes 12/17/30/60m exactly as ARRL Field Day does —
    // a copy that "corrected" one of them would score a band the rules refuse.
    const result = await score({}, [
      contestQso('K1AAA', { band: '30m', mode: 'CW', uuid: 'a' }),
      contestQso('K1BBB', { band: '20m', mode: 'CW', uuid: 'b' }),
    ])
    assert.equal(result.qsoScores.a.value, 0)
    assert.ok(result.qsoScores.a.alerts?.includes('invalidBand'))
    assert.equal(result.qsoScores.b.value, 2, '20m still counts')
  })
})

describe("Winter Field Day's own rules", () => {
  async function totalWith(setup: Record<string, JSONValue>): Promise<number> {
    return tally(await score(setup, [contestQso('K1AAA', { band: '20m', mode: 'SSB', uuid: 'a' })])).total
  }

  /// The 2027 event summary's objectives and multipliers, as printed, less the
  /// three a log proves by itself.
  const OBJECTIVES_2027: Record<string, number> = {
    objectiveAltPower: 1,
    objectiveFullAltPower: 2,
    objectiveAwayFromHome: 3,
    objectiveMultipleAntennas: 1,
    objectiveSstvImage: 2,
    objectiveCrossBandRepeater: 3,
    objectiveWinlink: 1,
    objectiveSpecialBulletin: 1,
    objectiveQrp: 4,
    objectiveSixContinuousHours: 2,
  }
  const FROM_LOG = { objectiveSixBands: true, objectiveTwelveBands: true, objectiveMultipleModes: true }

  /// The bands the rules allow, lowest first: twelve of them.
  const BANDS = ['160m', '80m', '40m', '20m', '15m', '10m', '6m', '2m', '1.25m', '70cm', '33cm', '23cm']

  /// [count] contacts on [band], each with a station not worked anywhere else.
  function contactsOn(band: string, count = 3, mode = 'SSB'): Record<string, JSONValue>[] {
    return Array.from({ length: count }, (_, i) => contestQso(`K${i}${band.replace('.', '')}${mode}`.toUpperCase(), { band, mode }))
  }

  /// What the points were multiplied by, and the line that says what the log earned.
  async function fromLog(qsos: Record<string, JSONValue>[], setup: Record<string, JSONValue> = { ref: '2027' }) {
    const result = await score(setup, qsos)
    const points = Object.values(result.qsoScores).reduce((sum, { value }) => sum + value, 0)
    const line = /^\*\*Earned from the log\*\*: (.*)$/m.exec(tally(result).longSummary ?? '')
    return { multiplier: tally(result).total / points, earned: line?.[1] }
  }

  test('each objective adds its own weight to the multiplier, not one each', async () => {
    // The objectives are the whole multiplier. Counted flat, a well-equipped
    // station tops out at ×14 instead of the published ×35.
    assert.equal(await totalWith({ ref: '2027' }), 1, '×1 for taking part')
    for (const [key, weight] of Object.entries(OBJECTIVES_2027)) {
      // What a harder objective also earns is the next test's.
      const alsoEarns = key === 'objectiveFullAltPower' ? 1 : 0
      assert.equal(await totalWith({ ref: '2027', [key]: true }), 1 + weight + alsoEarns, key)
    }
    const all = Object.fromEntries(Object.keys(OBJECTIVES_2027).map((key) => [key, true]))
    const everything = [...BANDS.flatMap((band) => contactsOn(band)), ...contactsOn('20m', 1, 'CW')]
    assert.equal((await fromLog(everything, { ref: '2027', ...all })).multiplier, 35, 'all thirteen is the published maximum')
  })

  test('a harder objective earns the one it contains, once', async () => {
    // "Achieving this objective qualifies you for" the easier one. Without it
    // an operator who claims only the harder is short; adding it on top of a
    // claimed one would count it twice.
    assert.equal(await totalWith({ ref: '2027', objectiveFullAltPower: true }), 4)
    assert.equal(await totalWith({ ref: '2027', objectiveFullAltPower: true, objectiveAltPower: true }), 4)
    // Never the other way round.
    assert.equal(await totalWith({ ref: '2027', objectiveAltPower: true }), 2)
  })

  test('six and then twelve bands are earned by three contacts on each', async () => {
    // Counting a band from its first contact, or in place of three, hands out
    // the two heaviest objectives there are for a third of the work.
    const five = BANDS.slice(0, 5).flatMap((band) => contactsOn(band))
    assert.deepEqual(await fromLog([...five, ...contactsOn('10m', 2)]), { multiplier: 1, earned: undefined })
    assert.deepEqual(await fromLog([...five, ...contactsOn('10m', 3)]), { multiplier: 7, earned: 'Six bands (×6)' })
    const eleven = BANDS.slice(0, 11).flatMap((band) => contactsOn(band))
    assert.equal((await fromLog(eleven)).multiplier, 7)
    // The first six count toward the twelve, so both are earned: 1 + 6 + 6.
    assert.deepEqual(await fromLog([...eleven, ...contactsOn('23cm')]), { multiplier: 13, earned: 'Six bands (×6) · Twelve bands (×6)' })
  })

  test('multiple modes takes two of phone, CW and digital, and three earn no more', async () => {
    // Two spellings of one mode are not two modes, and "making a QSO on all
    // three modes does not increase this OM".
    const on = (...modes: string[]) => fromLog(modes.map((mode, i) => contestQso(`K${i}AAA`, { band: '2m', mode })))
    assert.deepEqual(await on('SSB', 'FM'), { multiplier: 1, earned: undefined })
    assert.deepEqual(await on('CW', 'MCW'), { multiplier: 1, earned: undefined })
    assert.deepEqual(await on('RTTY', 'PSK31'), { multiplier: 1, earned: undefined })
    assert.deepEqual(await on('SSB', 'CW'), { multiplier: 3, earned: 'Multiple modes (×2)' })
    assert.deepEqual(await on('SSB', 'CW', 'RTTY'), { multiplier: 3, earned: 'Multiple modes (×2)' })
    // A contact with no mode is not a mode of its own.
    assert.deepEqual(await on('SSB', ''), { multiplier: 1, earned: undefined })
  })

  test('contacts that earn no credit earn no objective either', async () => {
    // Each of these is in the log and on a band or mode it would add.
    const five = BANDS.slice(0, 5).flatMap((band) => contactsOn(band))
    const [first, second] = contactsOn('10m', 2)
    const none = { multiplier: 1, earned: undefined }
    assert.deepEqual(await fromLog([...five, first, second, { ...second, uuid: 'again' }]), none, 'a duplicate')
    assert.deepEqual(await fromLog([...five, ...contactsOn('17m')]), none, 'a barred band')
    assert.deepEqual(await fromLog([...five, ...contactsOn('20m', 1, 'FT8')]), none, 'a barred mode')
    assert.deepEqual(await fromLog([...five, ...contactsOn('other')]), none, 'no band the app knows')
    const satellite = contactsOn('70cm').map((qso) => ({ ...qso, refs: [...(qso.refs as JSONValue[]), { type: 'satellite', ref: 'SO-50' }] }))
    assert.deepEqual(await fromLog([...five, ...satellite]), none, 'satellites')
  })

  test('since 2027 the log decides those three, whatever the setup claims', async () => {
    // The form has no box for them any more, so a claim saved by an earlier
    // version could not be taken back and would inflate the score for good.
    assert.equal(await totalWith({ ref: '2027', ...FROM_LOG }), 1)
    const six = BANDS.slice(0, 6).flatMap((band) => contactsOn(band))
    assert.equal((await fromLog(six, { ref: '2027', ...FROM_LOG })).multiplier, 7, 'and never counts twice')
  })

  test('up to 2026 they stay the claims the score was submitted with', async () => {
    const all = [...BANDS.flatMap((band) => contactsOn(band)), ...contactsOn('20m', 1, 'CW')]
    assert.deepEqual(await fromLog(all, { ref: '2026' }), { multiplier: 1, earned: undefined })
    assert.equal(await totalWith({ ref: '2026', ...FROM_LOG }), 15)
  })

  test("a log is scored by its own running's objectives", async () => {
    // The satellite objectives went in 2027 and three came in. Scoring every
    // log by the newest list changes a 2026 score already submitted.
    const satellites = { objectiveFmSatellite: true, objectiveSsbCwSatellite: true }
    const added = { objectiveFullAltPower: true, objectiveSstvImage: true, objectiveCrossBandRepeater: true }
    assert.equal(await totalWith({ ref: '2026', ...satellites }), 6)
    assert.equal(await totalWith({ ref: '2026', ...added }), 1)
    assert.equal(await totalWith({ ref: '2027', ...satellites }), 1)
    assert.equal(await totalWith({ ref: '2027', ...added }), 9)
    // A ref saved without a year goes by the contact's own: these are of 2026.
    assert.equal(await totalWith(satellites), 6)
    // The 2026 list whole, at its published maximum.
    const { objectiveFullAltPower: _p, objectiveSstvImage: _s, objectiveCrossBandRepeater: _r, ...kept } = OBJECTIVES_2027
    const all2026 = { ...Object.fromEntries(Object.keys(kept).map((key) => [key, true])), ...FROM_LOG }
    assert.equal(await totalWith({ ref: '2026', ...all2026, ...satellites }), 33)
  })

  test("the setup form offers its own running's objectives", async () => {
    // Offering a retired objective invites a claim the score then ignores; a
    // 2026 setup reopened without its satellite boxes can't be corrected.
    const offered = async (refs: Record<string, JSONValue>[]) => {
      const controls = (await wfd.runHook('activity', 'operationControls', { operation: { refs } })) as {
        input: { form: { elements: { key?: string; label?: string; fieldType?: string }[] } }
      }[]
      const boxes = controls[0].input.form.elements.filter((el) => el.fieldType === 'checkbox')
      // A key with no string reads as itself on screen.
      for (const box of boxes) assert.notEqual(box.label, box.key)
      return boxes.map((box) => box.key)
    }
    assert.deepEqual(await offered([{ type: 'wfd', ref: '2027' }]), Object.keys(OBJECTIVES_2027))
    const for2026 = await offered([{ type: 'wfd', ref: '2026' }])
    assert.equal(for2026.length, 12)
    assert.ok(for2026.includes('objectiveSixBands'))
    assert.ok(for2026.includes('objectiveFmSatellite'))
    assert.ok(!for2026.includes('objectiveSstvImage'))
  })

  test('the WSJT modes score nothing and say so; other digital modes count', async () => {
    // superModeForMode calls every one of these digital, so without the list
    // an evening of FT8 shows a score WFDA will throw out.
    const barred = ['FT2', 'FT4', 'FT8', 'FST4', 'FST4W', 'JT4', 'JT4G', 'JT9', 'JT9H FAST', 'JT65', 'JT65B', 'Q65', 'Q65-30A', 'MSK144', 'WSPR', 'ECHO', 'ft8']
    const allowed = ['RTTY', 'PSK31', 'OLIVIA', 'JS8', 'JTTY', 'MFSK', 'SSTV', 'PKT']
    const result = await score({ ref: '2027' }, [...barred, ...allowed].map((mode, i) => contestQso(`K1A${String.fromCharCode(65 + i)}`, { band: '20m', mode, uuid: mode })))
    for (const mode of barred) {
      assert.equal(result.qsoScores[mode].value, 0, mode)
      assert.ok(result.qsoScores[mode].alerts?.includes('invalidMode'), mode)
    }
    for (const mode of allowed) assert.equal(result.qsoScores[mode].value, 2, mode)
  })

  test('CW and MCW are one mode, so the second is a duplicate', async () => {
    // The mode table files MCW under digital, which would credit the same
    // station twice on a band for what the rules call one mode.
    const result = await score({ ref: '2027' }, [
      contestQso('K1AAA', { band: '2m', mode: 'CW', uuid: 'a' }),
      contestQso('K1AAA', { band: '2m', mode: 'MCW', uuid: 'b' }),
      contestQso('K1BBB', { band: '2m', mode: 'MCW', uuid: 'c' }),
    ])
    assert.equal(result.qsoScores.b.dupe, true)
    assert.equal(result.qsoScores.c.value, 2)
  })

  test('a satellite contact earns no credit, and does not spend the direct one', async () => {
    // Credit is for contacts made directly. Recorded as worked, the satellite
    // contact would make the same station's direct one a duplicate; the
    // `satellite` ref the satellites extension writes is the tell.
    const viaSatellite = contestQso('K1AAA', { band: '2m', mode: 'FM', section: 'CT', uuid: 'a' })
    viaSatellite.refs = [{ type: 'wfd', location: 'CT' }, { type: 'satellite', ref: 'SO-50/145.85/fm' }]
    const direct = contestQso('K1AAA', { band: '2m', mode: 'FM', section: 'CT', uuid: 'b' })
    const result = await score({ ref: '2027' }, [viaSatellite, direct])
    assert.equal(result.qsoScores.a.value, 0)
    assert.equal(result.qsoScores.b.value, 1)
    assert.ok(!result.qsoScores.b.dupe)
    assert.match(tally(await score({ ref: '2027' }, [viaSatellite])).longSummary ?? '', /Sections: 0 of 86/)
  })

  test('Yukon is a section of its own, offered first to a VY1', async () => {
    // RAC made it one in 2025; ARRL Field Day still files it under TER, and
    // this extension began as a copy of that one.
    const result = await score({ ref: '2027' }, [contestQso('VY1AAA', { band: '20m', mode: 'SSB', section: 'YT', uuid: 'a' })])
    assert.ok(result.qsoScores.a.notices?.includes('newSection'))
    assert.match(tally(result).longSummary ?? '', /Sections: 1 of 86/)

    const preferredFor = async (call: string) => {
      const controls = (await wfd.runHook('activity', 'loggingControls', {
        operation: { refs: [{ type: 'wfd' }] },
        qso: { their: { call, entityPrefix: 'VE' } },
      })) as { key: string; input: { preferredCodes?: string[]; options?: { code: string }[] } }[]
      const section = controls.find((c) => c.key === 'wfd/section')
      assert.ok(section?.input.options?.some((o) => o.code === 'YT'))
      return section?.input.preferredCodes
    }
    assert.deepEqual(await preferredFor('VY1AAA'), ['YT'])
    assert.deepEqual(await preferredFor('VE8AAA'), ['TER'])
  })
})

describe('finding it in the activity search', () => {
  // The dates are a rule, not a data file, so these hold for any year the
  // suite runs in.
  test('an empty search offers it', async () => {
    // Nothing typed is the nearby-suggestions case: the operator opened the
    // picker, and a contest that runs next weekend is worth surfacing.
    assert.equal((await suggest()).length, 1)
  })

  test('it is found by its own names, and by "field day" and "fd" too', async () => {
    // It IS a field day, and "WFD" contains "FD": both searches find both
    // events, and which leads is left to the date ranking.
    for (const term of ['wfd', 'winter', 'Winter Field Day', 'winterfieldday', 'field day', 'fd']) {
      assert.equal((await suggest(term)).length, 1, `"${term}" should find WFD`)
    }
  })

  test('a search for something else finds nothing', async () => {
    // The picker fans out to every enabled extension, so a contest that
    // answered every query would push real hits down the list.
    for (const term of ['pota', 'US-0001', 'sota', 'zzz']) {
      assert.deepEqual(await suggest(term), [], `WFD should ignore "${term}"`)
    }
  })

  test('the suggestion carries everything the operation row shows', async (t) => {
    // October 2026: the next running is next year's.
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 19) })
    // A suggestion is persisted VERBATIM and never runs through
    // `decorateRef`, so a missing field reads as a blank row.
    const [suggestion] = await suggest('field day')
    assert.equal(suggestion.type, 'wfd')
    // The ref is the YEAR of the running — the duplicate guard's half.
    assert.match(String(suggestion.ref), /^20\d\d$/)
    // A contest row leads with `label`: the event and its year.
    assert.match(String(suggestion.label), /20\d\d/)
    // The same words `decorateRef` composes, or one operation reads two ways
    // depending on how it was added.
    assert.equal(suggestion.shortLabel, `WFD ${suggestion.ref}`)
    // The row's second line says what the event IS — not a not-configured
    // warning about something not yet added, and not the label again — and
    // the day this running opens.
    const [description, date] = String(suggestion.name).split(' • ')
    assert.ok(description)
    assert.ok(!description.includes(String(suggestion.ref)))
    assert.equal(suggestion.ref, '2027')
    assert.equal(date, '2027-01-23')
    assert.notEqual(suggestion.name, suggestion.label)
    assert.equal(typeof suggestion.relevance, 'number')
  })
})

describe('how a configured entry names itself', () => {
  // `label` and `shortLabel` name the EVENT, `name` alone carries the
  // exchange. A shortLabel of "3A ENY" names no contest at all, and reads the
  // same for FD and WFD in the same season.
  const configured = { ref: '2027', ourClass: '3A', ourSection: 'ENY' }

  test('the event and its year lead, the exchange follows', async () => {
    const ref = await decorate(configured)
    assert.match(String(ref.label), /Winter/)
    assert.match(String(ref.label), /2027/)
    assert.ok(!String(ref.label).includes('3A'), 'the exchange belongs on the second line only')
    assert.equal(ref.name, '3A ENY')
    assert.equal(ref.shortLabel, 'WFD 2027')
  })

  test('an exchange replaces the not-configured line once it is set, and not before', async () => {
    // A `name` that kept the warning after configuration, or dropped it
    // before, makes the row lie in one direction or the other.
    const bare = await decorate({ ref: '2027' })
    assert.ok(bare.name)
    assert.notEqual(bare.name, '3A ENY')
    assert.ok(!String(bare.name).includes('3A'), 'an unconfigured entry invents no exchange')
    // Still names the event while unconfigured.
    assert.match(String(bare.label), /Winter/)
    assert.match(String(bare.label), /2027/)
    assert.equal(bare.shortLabel, 'WFD 2027')
  })

  test('decorateRef stamps program, so a QSO stays a contest QSO', async () => {
    // `program` is the signal that survives the extension being switched off.
    // The setup-form path never touches `suggest`, so this hook is the only
    // place those refs get one.
    assert.equal((await decorate(configured)).program, 'Contest')
  })
})

test("Winter Field Day rules out self-spotting for every entry, and leaves assistance to the operator", async () => {
  const decorated = (await wfd.runHook("ref:wfd", "decorateRef", { ref: { type: "wfd", ref: "2027", ourClass: "1O", assistance: false } })) as Record<string, unknown>
  assert.equal(decorated.selfSpotting, false)
  assert.equal("assistance" in decorated, false)
  // A suggestion is stored without being decorated, so it says the same.
  const suggestions = (await wfd.runHook("activity", "suggest", { searchTerm: "winter" })) as Record<string, unknown>[]
  assert.ok(suggestions.length > 0 && suggestions.every((s) => s.selfSpotting === false))

  const controls = (await wfd.runHook("activity", "operationControls", { operation: { refs: [] } })) as {
    input: { form: { elements: { type: string; text?: string }[] } }
  }[]
  assert.ok(controls[0].input.form.elements.some((el) => el.text === "🟢 Assistance: ON, 🔴 Self-spotting: OFF"))
})

describe("their State, from the section they sent", () => {
  const stateFor = async (call: string, section: string, state?: string) => {
    const qso = contestQso(call, { band: '20m', mode: 'SSB', section })
    qso.refs = [{ ...(qso.refs as Record<string, JSONValue>[])[0], class: '2A' }]
    if (state) (qso.their as Record<string, JSONValue>).state = state
    const patch = (await wfd.runHook('activity', 'processQsoBeforeSave', {
      qso,
      operation: { refs: [{ type: 'wfd', ourClass: '1H' }] },
    })) as { their: Record<string, string> }
    return patch.their.state
  }

  test("the section also fills the ARRL Section, which ARRL_SECT reads; MX and DX do not", async () => {
    const sectionFor = async (call: string, section: string) => {
      const qso = contestQso(call, { band: '20m', mode: 'SSB', section })
      qso.refs = [{ ...(qso.refs as Record<string, JSONValue>[])[0], class: '2A' }]
      const patch = (await wfd.runHook('activity', 'processQsoBeforeSave', {
        qso,
        operation: { refs: [{ type: 'wfd', ourClass: '1H' }] },
      })) as { their: Record<string, string> }
      return patch.their.arrlSection
    }
    assert.equal(await sectionFor('W2ABC', 'NLI'), 'NLI')
    assert.equal(await sectionFor('XE1ABC', 'MX'), undefined)
    assert.equal(await sectionFor('G4ABC', 'DX'), undefined)
  })

  test("a section that is its state, one of a split state's, and a Canadian one", async () => {
    assert.equal(await stateFor('W1AW', 'CT'), 'CT')
    assert.equal(await stateFor('K6ABC', 'SDG'), 'CA')
    assert.equal(await stateFor('W2ABC', 'NLI'), 'NY')
    assert.equal(await stateFor('VE3ABC', 'GH'), 'ON')
    assert.equal(await stateFor('VY1ABC', 'YT'), 'YT')
  })

  test("the section replaces a lookup's state, and MDC keeps a DC station's DC", async () => {
    assert.equal(await stateFor('K6ABC', 'SDG', 'NY'), 'CA')
    assert.equal(await stateFor('W3ABC', 'MDC'), 'MD')
    assert.equal(await stateFor('W3ABC', 'MDC', 'DC'), 'DC')
  })

  test("PAC is Hawaii except for a Pacific possession, and no single state fills nothing", async () => {
    assert.equal(await stateFor('KH6ABC', 'PAC'), 'HI')
    assert.equal(await stateFor('KH2ABC', 'PAC'), undefined)
    for (const [call, section] of [['KP4ABC', 'PR'], ['KP2ABC', 'VI'], ['VE8ABC', 'TER'], ['XE1ABC', 'MX'], ['G4ABC', 'DX']]) {
      assert.equal(await stateFor(call, section), undefined, section)
    }
  })
})
