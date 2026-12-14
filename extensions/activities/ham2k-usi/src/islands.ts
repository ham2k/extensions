// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// USI designations: two letters for the state or territory, three digits,
// and a letter once the island is qualified, saying what water it is in:
// `MI062L` (lake), `VA001S` (shore, salt water), `NY011R` (river). An island
// not yet qualified goes by its number alone (`AK002`), and keeps that number
// when it gets its letter.
//
// So the number is the island, and the letter is a fact about it that can
// arrive later. Everything here keys on the number and asks the island table
// (./islands.json, written by scripts/update-islands.mjs) for the letter.

import type { LookupEntry } from "@ham2k/extension-sdk"
import { locationToGrid6 } from "@ham2k/lib-geo-tools"

import data from "./islands.json" with { type: "json" }

type IslandRow = [string] | [string, number, number]

const ISLANDS = data.islands as unknown as Record<string, IslandRow>

/// The date of the USI list the table was written from.
export const LIST_DATE: string | null = data.listDate

/// A designation as anyone types it: any case, a dash or space after the
/// state, a number short of its zeros. The letter is optional.
const LOOSE = /^([A-Z]{2})[\s-]*(\d{1,3})\s*([LSR]?)$/

/// What a stored designation looks like.
export const REFERENCE_REGEX = /^[A-Z]{2}\d{3}[LSR]?$/

export type IslandType = "L" | "S" | "R"

export interface Designation {
  /// `NY011`: the island, whatever its letter.
  number: string
  /// `NY`
  state: string
  /// The letter the island table gives it, else the one typed, else none.
  type?: IslandType
  /// `NY011R`, or `AK002` for an island not qualified yet.
  ref: string
}

/// Reads a designation, putting the island table's letter on it: the letter
/// typed loses to the table's, which is USI's record, and stands only for an
/// island the table has no letter for (one qualified since it was written).
export function parseDesignation(text: string | undefined | null): Designation | undefined {
  const match = LOOSE.exec(String(text ?? "").trim().toUpperCase())
  if (!match) return undefined
  const state = match[1]
  const number = `${state}${match[2].padStart(3, "0")}`
  const known = ISLANDS[number]?.[0]
  const type = (known || match[3] || undefined) as IslandType | undefined
  return { number, state, type, ref: `${number}${type ?? ""}` }
}

/// The island's designation by the island table alone, whatever letter was
/// typed. The checklist keys on it, so one island is one line however its
/// contacts spelled it, including ones logged before the island qualified;
/// a new table, and the program version raised with it, moves every line to
/// the new letter at once.
export function tableDesignation(number: string): string {
  return `${number}${ISLANDS[number]?.[0] ?? ""}`
}

/// Where the island is, when USI's map says.
export function islandPosition(number: string): { lat: number; lon: number } | undefined {
  const row = ISLANDS[number]
  return row && row.length === 3 ? { lat: row[1], lon: row[2] } : undefined
}

/// Fresh water (lakes and rivers) or salt (the shore), as the Honor Roll
/// asks for both.
export function waterOf(type: IslandType | undefined): "fresh" | "salt" | undefined {
  if (type === "L" || type === "R") return "fresh"
  if (type === "S") return "salt"
  return undefined
}

/// The fifty states, for Worked All States Islands.
export const STATES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
  "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
  "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
])

/// Qualifying an island takes 15 contacts; an island already qualified is
/// activated by one. A designation without its letter is one not qualified.
export const QSOS_TO_QUALIFY = 15

export function qsosToActivate(activatedRefs: string[]): number {
  return activatedRefs.some((ref) => !parseDesignation(ref)?.type) ? QSOS_TO_QUALIFY : 1
}

/// USI's typography arrives through a Latin-1 decode as C1 control
/// characters: the list is Windows-1252, and its server says UTF-8.
const WINDOWS_1252: Record<string, string> = { "\u0091": "‘", "\u0092": "’", "\u0093": "“", "\u0094": "”", "\u0096": "–", "\u0097": "—" }

/// A line's trailing `(designation)`, read as loosely as the list writes it:
/// the parenthesis may close with `}` or not at all (and then may have lost
/// its letter too), the letter may be
/// lowercase, the number mistyped (`KY029=… (KT029 )`, `MO106=… (MO016R)`).
/// So only the letter is taken from it; the island is the line's own number.
/// A parenthesis holding words (`(see PR046S)`) is part of the name.
const TRAILING_DESIGNATION = /\(\s*([A-Za-z0-9]{2}\d{3,4})\s*([LSRlsr]?)\s*([)}]?)\s*$/

export interface ListLine {
  island: Designation
  /// The letter the list gives the island, `""` for one not qualified, or
  /// undefined when the line does not say.
  letter?: string
  name: string
}

/// One line of USI's flat list, split at its `=`: `AK001`, then
/// `Prince of Wales (AK001S)`. Comment lines start with `;`.
export function parseListLine(number: string, rest: string): ListLine | undefined {
  // The number as the list writes it, read as strictly as the generator
  // reads it, so the app and the bundled table agree on every line.
  const listed = /^\s*([A-Za-z]{2}\d{3})\s*$/.exec(number)
  if (!listed) return undefined
  const island = parseDesignation(listed[1])
  if (!island) return undefined
  const trailing = TRAILING_DESIGNATION.exec(rest)
  const name = (trailing ? rest.slice(0, trailing.index) : rest)
    .replace(/[\u0091-\u0097]/g, (c) => WINDOWS_1252[c] ?? "")
    .replace(/\s+/g, " ")
    .trim()
  // A parenthesis left open may have lost its letter with its close.
  const letter = trailing && (trailing[2] || trailing[3]) ? trailing[2].toUpperCase() : undefined
  return { island, letter, name }
}

/// A line of the flat list as the app's lookup table keeps it. The app's CSV
/// reader drops the double quotes some names hold (`Prettyboy "A"`).
export function flatListEntry(row: string[] | Record<string, string>): LookupEntry | null {
  const fields = Array.isArray(row) ? row : Object.values(row)
  if (fields.length < 2) return null
  const line = parseListLine(fields[0] ?? "", fields.slice(1).join("="))
  if (!line) return null
  const { island, name } = line
  // The list's own letter, which is newer than the bundled table's.
  const ref = line.letter !== undefined ? `${island.number}${line.letter}` : island.ref
  const position = islandPosition(island.number)
  return {
    subCategory: island.state,
    key: ref,
    name: name || ref,
    lat: position?.lat,
    lon: position?.lon,
    flags: 1,
    data: {
      ref,
      name: name || ref,
      location: island.state,
      ...(position ? { grid: locationToGrid6(position.lat, position.lon), lat: position.lat, lon: position.lon } : {}),
    },
  }
}
