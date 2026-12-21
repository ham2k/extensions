// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The activation export against https://wwff.co/rules-faq/confirming-and-sending-log/:
// its file name, and the fields its records hold.

import { test } from "node:test"
import assert from "node:assert/strict"

import { prepareExportOption, resolveExportSettings } from "@ham2k/extension-sdk"
import type { ExportOption, ExportTypeDefinition, JSONValue } from "@ham2k/extension-sdk"

import { loadExtension } from "./sdkGapTesting.ts"
import { onlyWWFFFields, wwffFilename } from "./export.ts"

const wwff = await loadExtension(() => import("./index.ts"))

// The kernel stand-in's fan-out: what the core `adif` extension answers the
// SDK's `adifForExport` with.
let written = ""
const kernel = (globalThis as unknown as { __polo: Record<string, unknown> }).__polo
kernel.invokeLocal = async () => [{ ok: true, value: { content: written } }]

/// A file the way the app's ADIF writer lays one out, private data included.
const WRITER_OUTPUT = [
  "ADIF export for M0YMA/P — Park day",
  "<ADIF_VER:5>3.1.4 ",
  "<PROGRAMID:12>Ham2K Logger ",
  "<CREATED_TIMESTAMP:15>20191209 120000 ",
  "<APP_HAM2K_OP_TITLE:8>Park day ",
  "<APP_HAM2K_OP_NOTES:12>Rain <again> ",
  "<EOH>",
  "",
  "<MY_SIG:4>WWFF <MY_SIG_INFO:8>GFF-0354 <MY_WWFF_REF:8>GFF-0354 <CALL:5>G4ABC <QSO_DATE:8>20191209 <TIME_ON:6>101500 <BAND:3>40m <FREQ:5>7.150 <MODE:3>SSB <RST_SENT:2>59 <RST_RCVD:2>57 <STATION_CALLSIGN:7>M0YMA/P <OPERATOR:5>M0YMA <MY_GRIDSQUARE:6>IO91wm <NOTES:9>a <b> c d <EOR>",
  "<MY_SIG:4>WWFF <MY_SIG_INFO:8>GFF-0354 <SIG:4>WWFF <SIG_INFO:8>GFF-0001 <WWFF_REF:8>GFF-0001 <CALL:7>G0XYZ/P <QSO_DATE:8>20191210 <TIME_ON:6>090000 <BAND:3>20m <MODE:4>MFSK <SUBMODE:3>FT4 <STATION_CALLSIGN:7>M0YMA/P <EOR>",
  "<MY_SIG:4>WWFF <MY_SIG_INFO:8>GFF-0354 <SIG:4>POTA <SIG_INFO:7>GB-0001 <CALL:5>M1ABC <QSO_DATE:8>20191210 <TIME_ON:6>091000 <BAND:3>20m <MODE:2>CW <STATION_CALLSIGN:7>M0YMA/P <EOR>",
  "",
].join("\n")

const operation: Record<string, JSONValue> = {
  uuid: "op",
  stationCall: "M0YMA/P",
  refs: [{ type: "wwffActivation", ref: "GFF-0354" }],
}
const qsos: Record<string, JSONValue>[] = [
  { uuid: "q1", startAtMillis: Date.UTC(2019, 11, 9, 10, 15), band: "40m", mode: "SSB", our: { call: "M0YMA/P" }, their: { call: "G4ABC" } },
  { uuid: "q2", startAtMillis: Date.UTC(2019, 11, 10, 9, 0), band: "20m", mode: "FT4", our: { call: "M0YMA/P" }, their: { call: "G0XYZ/P" } },
]

async function exportType(): Promise<ExportTypeDefinition> {
  const types = (await wwff.runHook("export", "getExportTypes", {}, { key: "ham2k-wwff" })) as ExportTypeDefinition[]
  assert.equal(types.length, 1)
  return types[0]
}

async function listed(): Promise<ExportOption> {
  const options = (await wwff.runHook("export", "suggestExportOptions", { operation, qsos }, { key: "ham2k-wwff" })) as ExportOption[]
  assert.equal(options.length, 1)
  return options[0]
}

test("the file is named the way WWFF asks, compact file names or not", async () => {
  // The rules' own example: M0YMA-P @ GFF-0354 20191209.ADI, dated by the
  // activation's first day though it ran into the next.
  const type = await exportType()
  const option = await listed()
  for (const compact of [false, true]) {
    const prepared = prepareExportOption({ ...option, exportSettings: resolveExportSettings(type) }, operation, qsos, compact)
    assert.equal(prepared.filename, "M0YMA-P @ GFF-0354 20191209.ADI")
  }
  assert.equal(option.filename, "M0YMA-P @ GFF-0354 20191209.ADI")
})

test("the name holds whatever the operator's global filename templates say", async () => {
  const type = await exportType()
  const option = await listed()
  const global = { referenceFilenameTemplate: "{{ op.date }} mine", referenceCompactFilenameTemplate: "mine-{{ op.dateCompact }}" }
  const prepared = prepareExportOption({ ...option, exportSettings: resolveExportSettings(type, global) }, operation, qsos, true)
  assert.equal(prepared.filename, "M0YMA-P @ GFF-0354 20191209.ADI")
})

test("the generated file carries the same name and only the fields WWFF reads", async () => {
  written = WRITER_OUTPUT
  const result = (await wwff.runHook(
    "export",
    "generateExport",
    { operation, qsos, exportType: "wwffActivation-adif", exportKey: "ham2k-wwff-adif:GFF-0354", includePrivateData: true },
    { key: "ham2k-wwff" },
  )) as { filename: string; content: string }
  assert.equal(result.filename, "M0YMA-P @ GFF-0354 20191209.ADI")
  assert.equal(
    result.content,
    [
      "ADIF export for M0YMA/P — Park day",
      "<ADIF_VER:5>3.1.4",
      "<PROGRAMID:12>Ham2K Logger",
      "<CREATED_TIMESTAMP:15>20191209 120000",
      "<APP_HAM2K_OP_TITLE:8>Park day",
      "<EOH>",
      "",
      "<MY_SIG:4>WWFF <MY_SIG_INFO:8>GFF-0354 <CALL:5>G4ABC <QSO_DATE:8>20191209 <TIME_ON:6>101500 <BAND:3>40m <MODE:3>SSB <STATION_CALLSIGN:7>M0YMA/P <OPERATOR:5>M0YMA <EOR>",
      "<MY_SIG:4>WWFF <MY_SIG_INFO:8>GFF-0354 <SIG:4>WWFF <SIG_INFO:8>GFF-0001 <CALL:7>G0XYZ/P <QSO_DATE:8>20191210 <TIME_ON:6>090000 <BAND:3>20m <MODE:4>MFSK <SUBMODE:3>FT4 <STATION_CALLSIGN:7>M0YMA/P <EOR>",
      // Another program's SIG pair would claim its park as a WWFF hunt.
      "<MY_SIG:4>WWFF <MY_SIG_INFO:8>GFF-0354 <CALL:5>M1ABC <QSO_DATE:8>20191210 <TIME_ON:6>091000 <BAND:3>20m <MODE:2>CW <STATION_CALLSIGN:7>M0YMA/P <EOR>",
      "",
    ].join("\n"),
  )
})

test("a value holding ADIF's own brackets is read by its length, not cut at the bracket", () => {
  const trimmed = onlyWWFFFields("<EOH>\n<CALL:5>G4ABC <NOTES:7>x<EOR>y <MODE:2>CW <EOR>\n")
  assert.equal(trimmed, "<EOH>\n\n<CALL:5>G4ABC <MODE:2>CW <EOR>\n")
})

test("an operation title holding ADIF tags stays in the preamble and the header", () => {
  const trimmed = onlyWWFFFields("ADIF export for M0YMA/P — Trip <EOH> with <KD2ABC>\n<ADIF_VER:5>3.1.4 \n<EOH>\n\n<CALL:5>G4ABC <EOR>\n")
  assert.equal(trimmed, "ADIF export for M0YMA/P — Trip <EOH> with <KD2ABC>\n<ADIF_VER:5>3.1.4\n<EOH>\n\n<CALL:5>G4ABC <EOR>\n")
})

test("a last record the writer never closed is kept, and one with nothing WWFF reads is left out", () => {
  const trimmed = onlyWWFFFields("<EOH>\n<NAME:3>Bob <EOR>\n<CALL:5>G4ABC <EOR>\n<CALL:5>G4XYZ <QSO_DATE:8>20191209 ")
  assert.equal(trimmed, "<EOH>\n\n<CALL:5>G4ABC <EOR>\n<CALL:5>G4XYZ <QSO_DATE:8>20191209 <EOR>\n")
})

test("records it cannot read fail the export rather than write a log without contacts", () => {
  assert.throws(() => onlyWWFFFields("header\n<EOH>\n<CALL 5>G4ABC <EOR>\n"), /could not read the contacts/)
})

test("an operation without a station call is named by its reference", async () => {
  const type = await exportType()
  const bare = { ...operation, stationCall: "" }
  const option = { ...(await listed()), filename: undefined }
  const prepared = prepareExportOption({ ...option, exportSettings: resolveExportSettings(type) }, bare, qsos, false)
  assert.equal(prepared.filename, "GFF-0354 20191209.ADI")
  assert.equal(wwffFilename(bare, qsos, "GFF-0354"), "GFF-0354 20191209.ADI")
})
