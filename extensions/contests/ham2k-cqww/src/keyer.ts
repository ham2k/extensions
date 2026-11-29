// SPDX-License-Identifier: MIT

import type { KeyerSet, KeyerSetsHook } from "@ham2k/extension-sdk"

// The host finds ESM messages by position. F2 sends the exchange alone so
// Run ESM can prepend F5 and S&P ESM can send F2 on its own.
const cwMessages: KeyerSet = {
  kind: 'cw',
  id: 'cqww-cw',
  name: 'CQ WW CW',
  messages: [
    "{% assign call = keyer.msg4 %}{% if call != blank %}CQ TEST {{ call }}{% endif %}",
    `{% assign contest = op.refs | where: 'type', 'cqww' | where: 'mode', 'CW' | first -%}
     {% assign zone_text = contest.zone | strip -%}
     {% assign zone = zone_text | plus: 0 | floor -%}
     {% assign zone_digits = zone | append: '' | remove: '0' -%}
     {% assign entered_digits = zone_text | remove: '0' -%}
     {% if zone >= 1 and zone <= 40 and zone_digits == entered_digits -%}
     {{ qso.rst | default: '599' | cut: '09' }} {{ zone | cut: '09' }}
     {%- endif %}`,
    "{% assign call = keyer.msg4 %}TU{% if keyer.opStyle == 'run' and call != blank %} {{ call }} TEST{% endif %}",
    "{% assign station = op.stations | first %}{{ qso.our.call | default: station | strip | upcase }}",
    "{{ qso.call }}{% if qso.partial != blank %}{% unless qso.call contains '?' %}?{% endunless %}{% endif %}",
    `{% assign exchange = keyer.msg2 -%}
     {% if keyer.opStyle == 'run' -%}
       {% if qso.partial != blank %}{{ keyer.msg5 }}
       {%- elsif qso.fullCall != blank and exchange != blank %}{{ keyer.msg5 }} {{ exchange }}
       {%- endif -%}
     {% else %}{{ exchange }}{% endif %}`,
    'ZONE?',
    'AGN?',
  ],
  labels: [
    'CQ TEST',
    "{{ keyer.msg2 | default: 'Set CQ zone' }}",
    "{% if keyer.opStyle == 'run' %}{{ 'TU / next' }}{% else %}{{ 'TU' }}{% endif %}",
    'My call',
    'Their call',
    "{% if keyer.opStyle == 'run' %}{{ 'Answer' }}{% else %}{{ 'Repeat exch' }}{% endif %}",
    'Zone?',
    'Again?',
  ],
}

export const keyerSets: KeyerSetsHook = {
  async getSets() {
    return [cwMessages]
  },
}
