// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Writes src/islands.json: every USI island's type letter and position, which
// the extension carries in its bundle.
//
//   node scripts/update-islands.mjs [flat-list.txt] [islands.kmz]
//
// With no arguments it downloads both from usislands.org; `unzip` must be on
// PATH to read the KMZ.
//
// The app downloads USI's flat list itself, as a data file, for the islands'
// names, and keeps it current. What the list lacks is where each island is,
// which only the program's Google Earth file says, and a zip is nothing a data
// file can read. So the positions come from here, and so do the type letters:
// a chasing program has to tell lake from shore with no lookup to ask.
//
// Re-run it when USI publishes a new list, then raise the program `version`
// in src/chasing.ts, so every checklist is rebuilt with the new letters.

import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const FLAT_LIST_URL = "https://usislands.org/files/USI%20Flat%20List.txt"
const KMZ_URL = "https://usislands.org/files/KMZ-files/USI_Combined.kmz"

const OUT = join(import.meta.dirname, "..", "src", "islands.json")

async function download(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

const [flatPath, kmzPath] = process.argv.slice(2)
const flatBytes = flatPath ? readFileSync(flatPath) : await download(FLAT_LIST_URL)
const kmzBytes = kmzPath ? readFileSync(kmzPath) : await download(KMZ_URL)

// The list is Windows-1252, whatever its server says; only the ASCII part of
// each line matters here.
const flat = flatBytes.toString("latin1")

/// `AK001=Prince of Wales (AK001S)`: the number, then the name, then the
/// designation, whose letter says the island is qualified and what kind it
/// is. Read as src/islands.ts's `parseListLine` reads it, since the list is
/// written by hand: a lowercase state (`Fl569`), a space or tab inside the
/// parentheses, a `}` or nothing closing them, a lowercase letter, a
/// mistyped number (`KY029=… (KT029 )`). The island is the line's own
/// number; only the letter comes from the parentheses.
const LINE = /^([A-Za-z]{2}\d{3})=(.*)$/
const TRAILING_DESIGNATION = /\(\s*([A-Za-z0-9]{2}\d{3,4})\s*([LSRlsr]?)\s*([)}]?)\s*$/
const islands = {}
const warnings = []
let listDate
for (const raw of flat.split(/\r?\n/)) {
  const line = raw.trim()
  const date = /last updated .* on (\d{4})\/(\d{2})\/(\d{2})/i.exec(line)
  if (date) listDate = `${date[1]}-${date[2]}-${date[3]}`
  if (!line || line.startsWith(";")) continue
  const match = LINE.exec(line)
  if (!match) {
    warnings.push(`list: not an island line: ${line}`)
    continue
  }
  const number = match[1].toUpperCase()
  const trailing = TRAILING_DESIGNATION.exec(match[2])
  if (!trailing || !(trailing[2] || trailing[3])) {
    warnings.push(`list: no letter given, the map's if any: ${line}`)
  } else if (trailing[1].toUpperCase() !== number) {
    warnings.push(`list: ${number} says ${trailing[1].toUpperCase()}${trailing[2].toUpperCase()}, kept as ${number}: ${line}`)
  }
  if (number in islands) warnings.push(`list: ${number} listed twice: ${line}`)
  // A parenthesis left open may have lost its letter with its close.
  islands[number] = trailing && (trailing[2] || trailing[3]) ? [trailing[2].toUpperCase()] : undefined
}

const dir = mkdtempSync(join(tmpdir(), "usi-"))
const kmzFile = join(dir, "islands.kmz")
writeFileSync(kmzFile, kmzBytes)
const kml = execFileSync("unzip", ["-p", kmzFile, "doc.kml"], { maxBuffer: 64 * 1024 * 1024 }).toString("utf8")

/// Four decimals is about ten meters, closer than any island needs.
const round = (value) => Math.round(value * 10000) / 10000

let placed = 0
for (const placemark of kml.split("<Placemark>").slice(1)) {
  const name = /<name>\s*([A-Za-z]{2}\d{3})\s*([LSR]?)\s*<\/name>/.exec(placemark)
  const lat = /<latitude>([-\d.]+)<\/latitude>/.exec(placemark)
  const lon = /<longitude>([-\d.]+)<\/longitude>/.exec(placemark)
  if (!name || !lat || !lon) continue
  const base = name[1].toUpperCase()
  const mapLetter = name[2].toUpperCase()
  // The list is the program's own record of what is qualified; the map only
  // fills in what the list leaves out.
  if (!(base in islands)) warnings.push(`map: ${base}${mapLetter} is not on the list`)
  else if (islands[base] && islands[base][0] !== mapLetter) {
    warnings.push(`map: ${base}${mapLetter}, the list says ${base}${islands[base][0]}`)
  }
  const entry = islands[base] ?? (islands[base] = [mapLetter])
  if (entry.length === 1) placed++
  entry[1] = round(Number(lat[1]))
  entry[2] = round(Number(lon[1]))
}

// A line whose letter neither the list nor the map gives is an island not
// yet qualified.
for (const [number, entry] of Object.entries(islands)) if (!entry) islands[number] = [""]

if (!listDate) throw new Error("The list says nothing of when it was updated: has its format changed?")

const sorted = Object.fromEntries(Object.keys(islands).sort().map((key) => [key, islands[key]]))
// One island per line: a refresh then reads as a diff of the islands it changed.
const body = Object.entries(sorted).map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")
writeFileSync(OUT, `{\n  "source": "usislands.org",\n  "listDate": ${JSON.stringify(listDate)},\n  "islands": {\n${body}\n  }\n}\n`)

for (const warning of warnings) console.warn(warning)
console.log(`${warnings.length} warnings above`)
console.log(`${Object.keys(sorted).length} islands, ${placed} placed, list of ${listDate} -> ${OUT}`)
