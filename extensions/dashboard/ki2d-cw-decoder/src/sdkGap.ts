// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MPL-2.0

import type { PanelSceneTextRun as PublishedTextRun } from "@ham2k/extension-sdk"

/**
 * A copy of the SDK's `PanelSceneTextRun` (`src/panelScene.ts`, API 35) with the two fields the
 * published SDK does not carry yet. Delete it the day the SDK publishes them.
 */
export type PanelSceneTextRun = PublishedTextRun & {
  /** The typography role the run is drawn in, in place of the control's. */
  style?: "body" | "label" | "title" | "display" | "mono"
  /** Draws the run as a box this many logical pixels wide, on one line: its background a pill filling it, its text centred and cut short past it. */
  width?: number
}
