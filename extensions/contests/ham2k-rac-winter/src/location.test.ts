// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import { test } from "node:test"
import assert from "node:assert/strict"

import { cabrilloLocation, ourLocationFor, ourProvinceFor } from "./location.ts"

test("our province is the one our call names, else our profile's section's", () => {
  assert.equal(ourProvinceFor('VE3ABC', 'QC'), 'ON')
  assert.equal(ourProvinceFor('VC1A', 'NL'), 'NL')
  assert.equal(ourProvinceFor('VY9AA', 'ONE'), 'ON')
  // The three territories share one section, which names none of them.
  assert.equal(ourProvinceFor('VY9AA', 'TER'), '')
})

test("outside Canada, a US station's state or a DXCC entity", () => {
  assert.equal(ourLocationFor('K1ABC', 'CT'), 'CT')
  assert.equal(ourLocationFor('K2ABC', 'NLI'), 'NY')
  assert.equal(ourLocationFor('KH6AA', 'PAC'), 'HI')
  assert.equal(ourLocationFor('K1ABC', ''), '')
  // A Canadian's profile, operating from the US.
  assert.equal(ourLocationFor('K1ABC', 'ON'), '')
  assert.equal(ourLocationFor('DL1ABC', ''), 'DL')
  assert.equal(ourLocationFor('VE0ABC', ''), '')
  assert.equal(ourLocationFor('VE3ABC', 'ONS'), '')
})

test("the Cabrillo LOCATION is what we set up, on the side we are on", () => {
  assert.equal(cabrilloLocation({ stationCall: 'VE3ABC' }, { stationType: 'canada', location: 'on', qth: 'NY' }), 'ON')
  assert.equal(cabrilloLocation({ stationCall: 'K2ABC' }, { stationType: 'dx', location: 'ON', qth: ' ny ' }), 'NY')
  // Added from the search and never set up.
  assert.equal(cabrilloLocation({ stationCall: 'DL1ABC' }, { stationType: 'dx' }), 'DL')
  assert.equal(cabrilloLocation({ stationCall: 'DL1ABC' }, { stationType: 'dx', qth: '' }), '')
})

test("a contest never set up falls back on our call, and on our profile's section", () => {
  assert.equal(cabrilloLocation({ stationCall: 'VE3ABC' }, {}), 'ON')
  assert.equal(cabrilloLocation({ stationCall: 'VE3ABC, VE3DEF' }, { stationType: 'canada', location: '' }), 'ON')
  assert.equal(cabrilloLocation({ stationCall: 'VY9AA' }, {}, 'QC'), 'QC')
  assert.equal(cabrilloLocation({ stationCall: 'K2ABC' }, { stationType: 'dx' }, 'NLI'), 'NY')
  // One the operator emptied stays empty.
  assert.equal(cabrilloLocation({ stationCall: 'K2ABC' }, { stationType: 'dx', qth: '' }, 'NLI'), '')
})
