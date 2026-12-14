// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The CW keyer messages, after `arrl-160`'s.

import type { HookContext, KeyerSet, KeyerSetsHook } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { TYPE } from "./type.ts"

/// [text] as a Liquid string literal, in whichever quotes it does not hold.
function literal(text: string): string {
  return text.includes("'") ? `"${text}"` : `'${text}'`
}

// F2 sends the exchange alone. Enter Sends Messages prepends F5 in Run and
// sends F2 on its own in S&P. F6 serves the same exchange on a manual press.
//
// What follows the report is our county as a 9A station, our ITU zone
// otherwise, read from the ref exactly as `ourExchange` reads it for the log.
// A ref with no side set is one saved before our call was known, and holds
// at most one of the two.
const messages = [
  "{% assign call = keyer.msg4 %}{% if call != blank %}CQ TEST {{ call }}{% endif %}",
  `{% assign contest = op.refs | where: 'type', '${TYPE}' | first -%}
   {% assign county = contest.county | alnum | upcase -%}
   {% assign zone = contest.zone | alnum -%}
   {% assign lead = zone | slice: 0 -%}
   {% if zone.size > 1 and lead == '0' %}{% assign zone = zone | slice: 1, 2 %}{% endif -%}
   {% if contest.stationType == '9a' -%}
     {% assign sent = county -%}
   {% elsif contest.stationType == 'dx' -%}
     {% assign sent = zone -%}
   {% else -%}
     {% assign sent = county | default: zone -%}
   {% endif -%}
   {% assign report = qso.rst | strip | default: '599' | cut: '09' -%}
   {% if sent != blank %}{{ report }} {{ sent }}{% endif %}`,
  // Running, the thanks hands over to a stacked caller, or asks a partial
  // back, before it invites new callers.
  `{% assign call = keyer.msg4 %}TU
   {%- if keyer.opStyle == 'run' -%}
     {%- if next.fullCall != blank %} {{ next.call }} {{ keyer.msg2 }}
     {%- elsif next.partial != blank %} {{ next.partial }}?
     {%- elsif call != blank %} {{ call }} TEST
     {%- endif -%}
   {%- endif %}`,
  "{% assign station = op.stations | first %}{{ qso.our.call | default: station | strip | upcase }}",
  "{{ qso.call }}{% if qso.partial != blank %}{% unless qso.call contains '?' %}?{% endunless %}{% endif %}",
  `{% assign exchange = keyer.msg2 -%}
   {% if keyer.opStyle == 'run' -%}
     {% if qso.partial != blank %}{{ keyer.msg5 }}
     {%- elsif qso.fullCall != blank and exchange != blank %}{{ keyer.msg5 }} {{ exchange }}
     {%- endif -%}
   {% else %}{{ exchange }}{% endif %}`,
  'NR?',
  'AGN?',
]

/// The set, its labels in the operator's language. A label is rendered as a
/// template only when it holds an output expression, so the ones that change
/// with the style or the exchange are written as one.
function cwMessages(ctx: HookContext): KeyerSet {
  const t = tFor(ctx)
  const byStyle = (run: string, normal: string) =>
    `{% if keyer.opStyle == 'run' %}{{ ${literal(t(run))} }}{% else %}{{ ${literal(t(normal))} }}{% endif %}`
  return {
    kind: 'cw',
    id: `${TYPE}-cw`,
    name: '9A DX CW',
    messages,
    labels: [
      'CQ TEST',
      `{{ keyer.msg2 | default: ${literal(t('keyerSetExchange'))} }}`,
      byStyle('keyerTuNext', 'keyerTu'),
      t('keyerMyCall'),
      t('keyerTheirCall'),
      byStyle('keyerAnswer', 'keyerRepeatExchange'),
      t('keyerExchange'),
      t('keyerAgain'),
    ],
  }
}

export const keyerSets: KeyerSetsHook = {
  async getSets(_args, ctx) {
    return [cwMessages(ctx)]
  },
}
