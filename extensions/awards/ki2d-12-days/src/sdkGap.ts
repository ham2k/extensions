// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What the published SDK does not export yet (README, The SDK gap): copies,
// deleted the day it publishes them.

import type { ClaimSlot, PanelTrigger } from "@ham2k/extension-sdk"

/// A copy of the SDK's `ChecklistSlot` (Extension API 35).
export type ChecklistSlot = ClaimSlot & { holder: string }

/// A copy of the SDK's `HookContext.getChecklist` (Extension API 35), absent
/// on hosts older than it.
export interface ChecklistCtx {
  getChecklist?(options: { program: string; holder?: string; edition?: string }): Promise<ChecklistSlot[] | null>
}

/// The SDK's `checklist` panel trigger (Extension API 35): the app's checklist
/// took in a contact, a moment after `qsoLogged`. An older host drops it from
/// `on` with a line in its console.
export const CHECKLIST_TRIGGER = "checklist" as PanelTrigger
