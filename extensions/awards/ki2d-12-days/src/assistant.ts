// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The assistant for the operator of one of the event's stations: an
// operation whose station call is one of the twelve or a bonus station,
// while the event is on. It says on the FYI line when the station's call is
// spotted elsewhere in the mode being worked (./elsewhere.ts), and reminds
// the operator every ten minutes to identify with their own call
// (./identify.ts).

import type { AssistantHook, FyiMessageParams } from "@ham2k/extension-sdk"

import { eventStationOf } from "./activator.ts"
import { elsewhereWatch } from "./elsewhere.ts"
import { identifyWatch } from "./identify.ts"
import { tFor } from "./i18n.ts"

/// The operator's switch and settings are kept under this key.
export const ASSISTANT_KEY = "eventStation"

export interface FyiHost {
  fyi: { post(params: FyiMessageParams): Promise<void>; clear(key: string): Promise<void> }
}

export function eventStationAssistant(host: FyiHost): AssistantHook {
  const elsewhere = elsewhereWatch(host)
  const identify = identifyWatch(host)
  return {
    async getAssistants(_args, ctx) {
      const t = tFor(ctx)
      return [
        {
          key: ASSISTANT_KEY,
          title: t("assistantTitle"),
          description: t("assistantDescription"),
          icon: "radio-tower",
          // `qso` for the frequency being logged; a tick for the reminders.
          on: ["spots", "qso", "qsoLogged", "operation", "tick:60"],
          // Off until an event station's operator turns it on: `qso` has the
          // app build the draft on every pause in typing, which every chaser
          // with the extension would pay for nothing.
          enabledByDefault: false,
        },
      ]
    },
    async observe(args, ctx) {
      const station = eventStationOf(args.operation)
      await elsewhere(args, ctx, station)
      await identify(args, ctx, station)
    },
  }
}
