// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The themes a dashboard panel offers in its settings. Automatic draws with the
// app's colors; Light and Dark are fixed schemes, so one placement can differ
// from the app's brightness; Teal is a muted teal of the app's own hue. One
// table, so every panel that offers Teal means the same teal.

import type { JSONValue, PanelEnvironment, SettingsField } from '@ham2k/extension-sdk'

export const PANEL_THEMES = ['auto', 'light', 'dark', 'teal'] as const
export type PanelTheme = typeof PANEL_THEMES[number]
export type PanelColors = PanelEnvironment['colors']

// Light and dark are Material 3 schemes from the app's teal (#006783). Teal is the app's teal,
// lightened and muted, with black ink, and a dark teal accent that is also its primary.
const palettes: Record<Exclude<PanelTheme, 'auto'>, PanelColors> = {
  light: { surface: '#f5fafc', surfaceContainer: '#e9eff1', onSurface: '#171c1f', onSurfaceVariant: '#40484c', accent: '#006783', primary: '#006783', onPrimary: '#ffffff',
    secondary: '#4c626a', outline: '#70787d', outlineVariant: '#c0c8cc', error: '#ba1a1a', onError: '#ffffff' },
  dark: { surface: '#0f1416', surfaceContainer: '#1b2023', onSurface: '#dee3e6', onSurfaceVariant: '#c0c8cc', accent: '#86d1ec', primary: '#86d1ec', onPrimary: '#003545',
    secondary: '#b3cad3', outline: '#8a9296', outlineVariant: '#40484c', error: '#ffb4ab', onError: '#690005' },
  teal: { surface: '#a9c4cb', surfaceContainer: '#8faeb7', onSurface: '#000000', onSurfaceVariant: '#1f1f1f', accent: '#00384a', primary: '#00384a', onPrimary: '#a9c4cb',
    secondary: '#000000', outline: '#40575e', outlineVariant: '#7f9ea7', error: '#9c0f05', onError: '#ffffff' },
}

const labels = {
  en: { theme: 'Theme', themes: { auto: 'Automatic', light: 'Light', dark: 'Dark', teal: 'Teal' } },
  es: { theme: 'Tema', themes: { auto: 'Automático', light: 'Claro', dark: 'Oscuro', teal: 'Verde azulado' } },
}

/** A placement's saved theme; unset or unknown, as in one saved before panels had themes, follows the app. */
export function panelTheme(config: Record<string, JSONValue> | undefined): PanelTheme {
  return PANEL_THEMES.includes(config?.theme as PanelTheme) ? config!.theme as PanelTheme : 'auto'
}

/** The colors to draw with: the app's own for Automatic. */
export function themeColors(theme: PanelTheme, app: PanelColors): PanelColors {
  return theme === 'auto' ? app : palettes[theme]
}

/** A fixed theme's colors, for a panel to draw with when the app gives none. */
export function themePalette(theme: Exclude<PanelTheme, 'auto'>): PanelColors {
  return palettes[theme]
}

/** Which kind of surface the panel draws on, for colors a panel picks per surface itself. */
export function themeSurface(theme: PanelTheme, brightness: PanelEnvironment['brightness']): 'light' | 'dark' | 'teal' {
  return theme === 'auto' ? brightness : theme
}

/** The settings field that picks a placement's theme, saved under `theme`. */
export function themeField(locale?: string): SettingsField {
  const t = locale?.startsWith('es') ? labels.es : labels.en
  return { type: 'field', fieldType: 'select', key: 'theme', label: t.theme, value: 'auto', options: PANEL_THEMES.map(theme => ({ value: theme, label: t.themes[theme] })) }
}

/** A fixed ground a panel draws on whatever the app's brightness: near black, or white. */
export type Ground = 'dark' | 'light'

// The ground's own colours: the surfaces, outlines and inks. The app's hues are fitted onto them.
const grounds: Record<Ground, Partial<PanelColors>> = {
  dark: { surface: '#000000', surfaceContainer: '#14191c', onSurface: '#e6eaec', onSurfaceVariant: '#a9b2b6', outline: '#6c7478', outlineVariant: '#2e3538' },
  light: { surface: '#ffffff', surfaceContainer: '#eef2f4', onSurface: '#111517', onSurfaceVariant: '#454d51', outline: '#7c8589', outlineVariant: '#cfd6da' },
}

/** The theme's hues a panel draws with on its surface, the ones moved to read on another ground. */
const hues = ['primary', 'secondary', 'tertiary', 'accent', 'important', 'self', 'worked', 'error']

const channels = (color: string) => [0, 2, 4].map(i => parseInt(color.slice(-6).slice(i, i + 2), 16) / 255)

/** A colour's relative luminance, as WCAG measures it. */
function luminance(color: string): number {
  const [r, g, b] = channels(color).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The WCAG contrast ratio between two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function toHsl(color: string): [number, number, number] {
  const [r, g, b] = channels(color)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (d === 0) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

function fromHsl(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return `#${[0, 8, 4].map(n => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('')}`
}

/**
 * [color] (`#RRGGBB` or `#AARRGGBB`) lightened on a dark ground, or darkened on a light one, just
 * until it reads against [ground] at [ratio]: its hue, saturation and alpha kept, so the theme's
 * colour stays recognisable. The contrast is the colour's at full strength: a translucent one, meant
 * to be faint, stays as faint. A colour in another form is left as it is.
 */
export function fitColor(color: string, ground: string, ratio = 4.5): string {
  if (!/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) || contrast(color, ground) >= ratio) return color
  const [h, s, l] = toHsl(color)
  const up = luminance(ground) < 0.5
  const withAlpha = (rgb: string) => (color.length === 9 ? `#${color.slice(1, 3)}${rgb.slice(1)}` : rgb)
  for (let step = 1; step <= 50; step++) {
    const fitted = fromHsl(h, s, up ? l + (1 - l) * step / 50 : l * (1 - step / 50))
    if (contrast(fitted, ground) >= ratio) return withAlpha(fitted)
  }
  return withAlpha(up ? '#ffffff' : '#000000')
}

/**
 * The app's colours moved onto a fixed [ground]: the ground's own surfaces, outlines and inks, and
 * the theme's hues fitted to read on it. Whatever else the theme names passes through as it is.
 */
export function overGround(app: PanelColors, ground: Ground): PanelColors {
  const colors: PanelColors = { ...app, ...grounds[ground] } as PanelColors
  for (const hue of hues) if (app[hue]) colors[hue] = fitColor(app[hue], colors.surface)
  return colors
}
