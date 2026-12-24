// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The CW keyer messages, after `9a-dx`'s.

import type { HookContext, KeyerSet, KeyerSetsHook } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { TYPE } from "./type.ts"

/// [text] as a Liquid string literal, in whichever quotes it does not hold.
function literal(text: string): string {
  return text.includes("'") ? `"${text}"` : `'${text}'`
}

/// The exchange for the contact [contact] holds, `qso` or `next`, left in
/// `exchange`: the report and our province from Canada, the report and that
/// contact's serial from anywhere else. Blank while there is no province or no
/// serial to send: a bare report is not the exchange.
///
/// A ref with no station type is one saved before our call was known: with a
/// province it is taken as Canadian, as only a Canadian station is asked for
/// one.
const exchangeFor = (contact: 'qso' | 'next') => `
  {%- assign contest = op.refs | where: 'type', '${TYPE}' | first -%}
  {%- assign sent = contest.location | alnum | upcase -%}
  {%- if contest.stationType == 'dx' or sent == blank and contest.stationType != 'canada' -%}
    {%- assign sent = ${contact}.serialSent -%}
  {%- endif -%}
  {%- assign report = ${contact}.rst | strip | default: '599' | cut: '09' -%}
  {%- assign exchange = '' -%}
  {%- if sent != blank -%}{%- assign exchange = report | append: ' ' | append: sent -%}{%- endif -%}`

// F2 sends the exchange alone. Enter Sends Messages prepends F5 in Run and
// sends F2 on its own in S&P. F6 serves the same exchange on a manual press.
const messages = [
  "{% assign call = keyer.msg4 %}{% if call != blank %}CQ TEST {{ call }}{% endif %}",
  `${exchangeFor('qso')}{{ exchange }}`,
  // Running, the thanks hands over to a stacked caller, or asks a partial
  // back, before it invites new callers. The next caller's exchange is made
  // here rather than taken from F2: F2 would send the serial of the contact
  // just logged.
  `{%- assign call = keyer.msg4 -%}${exchangeFor('next')}TU
   {%- if keyer.opStyle == 'run' -%}
     {%- if next.fullCall != blank %} {{ next.call }}{% if exchange != blank %} {{ exchange }}{% endif %}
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
    name: 'RAC Winter CW',
    messages,
    labels: [
      'CQ TEST',
      `{{ keyer.msg2 | default: ${literal(t('keyerExchange'))} }}`,
      byStyle('keyerTuNext', 'keyerTu'),
      t('keyerMyCall'),
      t('keyerTheirCall'),
      byStyle('keyerAnswer', 'keyerRepeatExchange'),
      t('keyerNumber'),
      t('keyerAgain'),
    ],
  }
}

export const keyerSets: KeyerSetsHook = {
  async getSets(_args, ctx) {
    return [cwMessages(ctx)]
  },
}
