// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PanelColors } from './index.ts'
import { contrast, fitColor, overGround, panelTheme, themeColors, themeField, themePalette, themeSurface } from './index.ts'

const app = { surface: '#123456' } as PanelColors

test('a placement saved without a theme, or with one this version does not know, follows the app', () => {
  assert.equal(panelTheme({}), 'auto')
  assert.equal(panelTheme(undefined), 'auto')
  assert.equal(panelTheme({ theme: 'pink' }), 'auto')
  assert.equal(panelTheme({ theme: 'teal' }), 'teal')
  assert.equal(themeColors('auto', app), app)
  assert.equal(themeSurface('auto', 'dark'), 'dark')
})

test('Light, Dark and Teal draw their own colors whatever the app shows', () => {
  assert.equal(themeColors('teal', app).surface, '#a9c4cb')
  assert.equal(themeColors('light', { ...app }).surface, '#f5fafc')
  assert.equal(themeColors('dark', app).surface, '#0f1416')
  assert.equal(themeSurface('teal', 'light'), 'teal')
  assert.deepEqual(themePalette('light'), themeColors('light', app))
})

test('the settings field offers every theme, in the operator\'s language', () => {
  const field = themeField('es')
  assert.equal(field.type === 'field' && field.key, 'theme')
  assert.deepEqual(field.type === 'field' && (field.options as { value: string }[]).map(o => o.value), ['auto', 'light', 'dark', 'teal'])
  assert.equal(field.type === 'field' && field.label, 'Tema')
})

test('a theme moved onto a fixed ground keeps its hues where they read, and fits them where they do not', () => {
  const light = { ...themePalette('light'), primary: '#006783', important: '#ffb000', tertiary: '#86d1ec' }
  const dark = overGround(light, 'dark')
  assert.equal(dark.surface, '#000000')
  assert.ok(contrast(dark.primary, dark.surface) >= 4.5, 'a deep teal lightened to read on black')
  assert.equal(dark.important, '#ffb000', 'an amber that already reads on black stays as it is')
  const onLight = overGround(themePalette('dark'), 'light')
  assert.equal(onLight.surface, '#ffffff')
  assert.ok(contrast(onLight.primary, '#ffffff') >= 4.5, 'a pale blue darkened to read on white')
  assert.equal(fitColor('#ff0000', '#000000'), '#ff0000')
  assert.ok(contrast(fitColor('#ffff00', '#ffffff'), '#ffffff') >= 4.5)
  assert.equal(fitColor('#99123456', '#000000').slice(0, 3), '#99', 'a translucent token stays as translucent')
  assert.equal(fitColor('orange', '#ffffff'), 'orange', 'a colour it cannot read is left alone, not turned black')
})
