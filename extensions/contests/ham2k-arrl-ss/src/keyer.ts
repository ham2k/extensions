// SPDX-License-Identifier: MIT

import type { KeyerSet, KeyerSetsHook } from "@ham2k/extension-sdk"

import { ENTRY_CLASSES, ourPrecedence } from "./entry.ts"
import { TYPE } from "./type.ts"

const precedenceCases = ENTRY_CLASSES.map((entry) =>
  `{%- when '${entry}' -%}${ourPrecedence({ entry })}`
).join('')

// Run ESM sends F5 followed by F2. S&P ESM sends F2 by itself.
const cwMessages: KeyerSet = {
  kind: 'cw',
  id: 'sweepstakes-cw',
  name: 'Sweepstakes CW',
  messages: [
    "{% assign call = keyer.msg4 %}{% if call != blank %}CQ SS {{ call }}{% endif %}",
    `{%- assign ss = op.refs | where: 'type', '${TYPE}' | first -%}
     {%- assign contact = qso.refs | where: 'type', '${TYPE}' | first -%}
     {%- assign serial = contact.ourSerial | strip -%}
     {%- assign entry = ss.entry | strip | upcase -%}
     {%- assign call = keyer.msg4 -%}
     {%- assign check = ss.check | strip -%}
     {%- assign section = ss.section | strip | upcase -%}
     {%- capture precedence -%}
       {%- case entry -%}${precedenceCases}{%- endcase -%}
     {%- endcapture -%}
     {%- if ss.mode == 'CW' and serial != blank and precedence != blank and call != blank and check != blank and section != blank -%}
       {{ serial }} {{ precedence }} {{ call }} {{ check }} {{ section }}
     {%- endif -%}`,
    "{% assign call = keyer.msg4 %}TU{% if keyer.opStyle == 'run' and call != blank %} {{ call }} SS{% endif %}",
    "{% assign station = op.stations | first %}{{ qso.our.call | strip | default: station | upcase }}",
    "{{ qso.call }}{% if qso.partial != blank %}{% unless qso.call contains '?' %}?{% endunless %}{% endif %}",
    `{% assign exchange = keyer.msg2 -%}
     {% if keyer.opStyle == 'run' -%}
       {% if qso.partial != blank %}{{ keyer.msg5 }}
       {%- elsif qso.fullCall != blank and exchange != blank %}{{ keyer.msg5 }} {{ exchange }}
       {%- endif -%}
     {% else %}{{ exchange }}{% endif %}`,
    'NR?',
    'AGN?',
  ],
  labels: [
    'CQ SS',
    'Exchange',
    "{% if keyer.opStyle == 'run' %}{{ 'TU / next' }}{% else %}{{ 'TU' }}{% endif %}",
    'My call',
    'Their call',
    "{% if keyer.opStyle == 'run' %}{{ 'Answer' }}{% else %}{{ 'Repeat exch' }}{% endif %}",
    'Serial?',
    'Again?',
  ],
}

export const keyerSets: KeyerSetsHook = {
  async getSets() {
    return [cwMessages]
  },
}
