// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Every colour the scope draws. It stands on a ground of its own, whatever the app's brightness:
// black for the standard colours, or dark or light with one of the theme's hues for the spectrum and
// the waterfall. The theme's hues — that one, the tuned frequency's primary, the Spots panel's
// attention tokens — are fitted to read on that ground, and the band plan keeps its warning colours.

import type { ThemeColors } from "@ham2k/extension-sdk"
import { overGround, type Ground } from "@ham2k/lib-panel-themes"

/** One of the theme's hues. */
export type ScopeHue = "primary" | "secondary" | "tertiary"
/** The scope's colours: the classic purple to red over black, or a theme's hue over dark or light. */
export type ScopeColors = "standard" | `${ScopeHue}-${Ground}`
export const SCOPE_COLORS: ScopeColors[] = ["standard", "primary-dark", "primary-light", "secondary-dark", "secondary-light", "tertiary-dark", "tertiary-light"]

/** The standard colours' trace and tuned frequency: a cyan, as most radios' screens draw them. */
const standardTrace = "#2EC5F0"

export interface ScopePalette {
  background: string
  grid: string
  scale: { background: string; border: string; ink: string }
  trace: { line: string; fill: string; fillBottom: string }
  /** The tuned frequency and the radio's passband; `xit`, where it transmits away from the dial. */
  tuned: { line: string; passband: string; passbandEdge: string; xit: string }
  waterfall: string[]
  spots: { important: string; self: string; worked: string; plain: string; box: string; leader: string }
  plan: {
    ink: string
    /** The band's edges and its modes' boundaries: a construction barrier's two colours. */
    boundary: string
    stripe: string
    modeTag: string
    modeInk: string
    /** The veil over a window's or a marker's stretch, and over what lies out of band. */
    place: string
    outside: string
    labelBox: string
    labelInk: string
    /** A label's ink on a box in the colour its annotation names, which the theme does not choose. */
    labelInkOnColor: string
  }
}

/** `#RRGGBB` (or `#AARRGGBB`) at [opacity] of its own alpha, as the scene's `#AARRGGBB`. */
export const alpha = (color: string, opacity: number) => {
  const own = color.length === 9 ? parseInt(color.slice(1, 3), 16) / 255 : 1
  return `#${Math.round(Math.min(1, Math.max(0, opacity * own)) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase()}${color.slice(-6).toUpperCase()}`
}

/** [a] moved [at] of the way to [b], as `#RRGGBB`; an alpha either carries is left out. */
export const mix = (a: string, b: string, at: number) => {
  const channel = (color: string, i: number) => parseInt(color.slice(-6).slice(i, i + 2), 16)
  return `#${[0, 2, 4]
    .map((i) =>
      Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * at)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`
}

/**
 * The classic waterfall, quietest first: purple through blue, cyan, green and yellow to red, so a
 * signal's strength reads as it does on most radios' screens.
 */
const standard = ["#4B0082", "#0000FF", "#00C8FF", "#00FF60", "#FFFF00", "#FF2000"]

/**
 * The waterfall's stops for [style], from the pane's surface up. The lowest two stay close to the
 * surface: the noise sits there, and a colour it reached would speckle the whole picture.
 */
export function waterfallColors(c: ThemeColors, style: "standard" | ScopeHue): string[] {
  if (style === "standard") return [c.surface, mix(c.surface, standard[0], 0.3), ...standard]
  // One hue: the surface deepening into it, and the strongest signals past it toward the ink.
  const hue = c[style] ?? c.primary
  return [c.surface, mix(c.surface, hue, 0.12), mix(c.surface, hue, 0.4), mix(c.surface, hue, 0.75), hue, mix(hue, c.onSurface, 0.5)]
}

/**
 * The colours the scope draws in where the host tells none (a scene built without a render
 * environment): a dark instrument, named as the theme names its colours.
 */
export const instrumentColors: ThemeColors = {
  surface: "#0B0E17",
  surfaceContainer: "#151B26",
  outlineVariant: "#2A3446",
  onSurface: "#E8EEF4",
  onSurfaceVariant: "#8FA3B8",
  primary: "#2EC5F0",
  secondary: "#3FD0F0",
  tertiary: "#8EE3A1",
  important: "#FF8A4C",
  self: "#8EE3A1",
  worked: "#7F8EA0",
  warningBright: "#FFD400",
  warningLight: "#F2DC8C",
  warningDarker: "#2B2410",
  accent: "#2EC5F0",
  onPrimary: "#00131A",
  outline: "#4A5A70",
  error: "#FF6B6B",
  onError: "#1A0000",
}

export function scopePalette(app: ThemeColors, colors: ScopeColors = "standard"): ScopePalette {
  const [hue, ground] = colors === "standard" ? (["standard", "dark"] as const) : (colors.split("-") as [ScopeHue, Ground])
  const c = overGround(app, ground)
  const trace = hue === "standard" ? standardTrace : (c[hue] ?? c.primary)
  const tuned = hue === "standard" ? standardTrace : c.primary
  return {
    background: c.surface,
    grid: c.outlineVariant,
    scale: { background: c.surfaceContainer, border: c.outlineVariant, ink: c.onSurfaceVariant },
    trace: { line: trace, fill: alpha(trace, 0.55), fillBottom: alpha(trace, 0.12) },
    tuned: { line: tuned, passband: alpha(tuned, 0.28), passbandEdge: alpha(tuned, 0.85), xit: c.error },
    waterfall: waterfallColors(c, hue),
    spots: { important: c.important, self: c.self, worked: c.worked, plain: c.onSurface, box: alpha(c.surface, 0.7), leader: c.onSurfaceVariant },
    plan: {
      ink: c.onSurfaceVariant,
      boundary: c.warningBright,
      stripe: c.warningDarker,
      modeTag: c.warningLight,
      modeInk: c.warningDarker,
      place: c.onSurface,
      outside: c.onSurface,
      labelBox: c.surfaceContainer,
      labelInk: c.onSurface,
      labelInkOnColor: "#FFFFFF",
    },
  }
}
