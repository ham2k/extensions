// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Who sends a province and which one a call names. Callsigns resolve against
// the bundled country file.

import { test } from "node:test"
import assert from "node:assert/strict"

import { asTyped, isRacStation, kindOf, normalizeProvince, normalizeSerial, prefixProvince, weSendProvince } from "./exchange.ts"

test("a station in Canada sends a province; a VEØ and anyone outside, a serial", () => {
  for (const call of ['VE3ABC', 'VA7XYZ', 'VO2AB', 'VY1AA', 'VY9AA', 'CY0S', 'CY9C', 'VE7ABC/VE3', 'K1ABC/VE3', 'VC3A', 'CZ3A', 'VE3ABC/P']) assert.equal(kindOf(call), 'canada', call)
  for (const call of ['VE0ABC', 'VE3ABC/VE0', 'VE3ABC/MM']) assert.equal(kindOf(call), 've0', call)
  for (const call of ['K1ABC', 'DL1ABC', 'VE3ABC/W1', 'KL7AA', 'VK3ABC', 'VP9AA', 'XE1AA', 'CX1AA']) assert.equal(kindOf(call), 'dx', call)
})

test("a call still being typed counts as Canadian", () => {
  for (const call of ['', 'V', 'VE', 'VE3']) assert.equal(kindOf(call), 'canada', call)
})

test("a prefix names the province the station is operating from", () => {
  const named = (calls: string[]) => calls.map(prefixProvince)
  assert.deepEqual(named(['VE1AA', 'VA2AA', 'VE3AA', 'VE4AA', 'VE5AA', 'VA6AA', 'VE7AA', 'VE8AA', 'VE9AA']), ['NS', 'QC', 'ON', 'MB', 'SK', 'AB', 'BC', 'NT', 'NB'])
  assert.deepEqual(named(['VO1AA', 'VO2AA', 'VY0AA', 'VY1AA', 'VY2AA', 'CY0S', 'CY9C']), ['NL', 'NL', 'NU', 'YT', 'PE', 'NS', 'NS'])
  assert.deepEqual(named(['VE7ABC/VE3', 'K1ABC/VE9', 'VC3A']), ['ON', 'NB', 'ON'])
  // One digit in several provinces, the federal government's calls, and
  // stations that send no province.
  assert.deepEqual(named(['VC1A', 'VC2A', 'VY9AA', 'VE0ABC', 'K1ABC', '']), ['', '', '', '', '', ''])
})

test("the RAC official stations, portable or not", () => {
  for (const call of ['VA3RAC', 've3rhq', 'VY0RAC', 'VE6RAC/P']) assert.equal(isRacStation(call), true, call)
  for (const call of ['VE3RAC', 'VE2RAC', 'VA7RAC', 'VE3ABC']) assert.equal(isRacStation(call), false, call)
})

test("an exchange is read as sent, and a bad one is kept as typed", () => {
  assert.deepEqual([' on ', 'PEI', 'nf', 'LB', 'PQ', 'NY', '', undefined].map(normalizeProvince), ['ON', 'PE', 'NL', 'NL', 'QC', '', '', ''])
  assert.deepEqual(['007', 12, '0', 'ON', ''].map(normalizeSerial), ['7', '12', '', '', ''])
  assert.equal(asTyped('x y', normalizeProvince), 'XY')
})

test("we send what setup says, else what our call does", () => {
  assert.equal(weSendProvince({ stationCall: 'VE3ABC' }), true)
  assert.equal(weSendProvince({ stationCall: 'VE0ABC' }), false)
  assert.equal(weSendProvince({ stationCall: 'K1ABC' }, { stationType: 'canada' }), true)
  assert.equal(weSendProvince({ stationCall: 'VE3ABC' }, { stationType: 'dx' }), false)
})

test("a call copied in part, or with no digit, is judged by the letters it has", () => {
  for (const call of ['K1A?', 'K1?', 'DL?ABC', 'DL?', '9A?', 'RAEM', 'DL1ABC,DL2XYZ']) assert.equal(kindOf(call), 'dx', call)
  for (const call of ['VE3?', 'VE?', 'VA7X?', '?', '?ABC', 'VE3ABC,VA3XYZ']) assert.equal(kindOf(call), 'canada', call)
})

test("our side is our first call's, and nobody's before there is a call", () => {
  assert.equal(weSendProvince({ stationCall: 'K1ABC, K2DEF' }), false)
  assert.equal(weSendProvince({ stationCall: 've3abc,VE3DEF' }), true)
  assert.equal(weSendProvince({ stationCall: '' }), false)
  assert.equal(weSendProvince({}), false)
})
