<script setup lang="ts">
/**
 * The twin's body: a simple figure whose heart beats at the twin's heart rate and whose chest moves at its
 * breathing rate. Skin colour, eyes, the wound and the equipment follow the simulation. What is hidden inside
 * (a collapsed lung, an inflamed appendix, blood in the tummy) is drawn only once the player has found it.
 * The picture carries no text: the parent lists the same signs in words beside it.
 */
import { computed } from 'vue'
import type { BodyView } from './types'

const props = defineProps<{ view: BodyView; still: boolean; label: string }>()

const beat = computed(() => (props.view.hr > 5 ? `${(60 / props.view.hr).toFixed(2)}s` : '0s'))
const breath = computed(() => (props.view.rr > 1 ? `${(60 / props.view.rr).toFixed(2)}s` : '0s'))
const RASH = [[96, 118], [112, 132], [150, 124], [166, 140], [104, 176], [140, 190], [160, 206], [120, 214], [58, 150], [50, 196], [204, 156], [210, 204], [118, 96], [146, 100]]
</script>

<template>
  <svg class="sm-figure" :class="[`skin-${view.skin}`, { still, stopped: view.heartStopped, 'no-breath': view.rr < 1 }]" :style="{ '--sm-beat': beat, '--sm-breath': breath }" viewBox="0 0 260 420" role="img" :aria-label="label">
    <!-- Drip stand and line -->
    <g v-if="view.drip !== 'none'" class="sm-drip" :class="view.drip">
      <path class="sm-stand" d="M240 30 V250 M226 30 H248"/>
      <rect class="sm-bagfluid" x="228" y="38" width="18" height="30" rx="5"/>
      <path class="sm-line" d="M237 68 V96 Q237 190 214 204"/>
      <circle class="sm-drop" cx="237" cy="78" r="2.4"/>
    </g>

    <!-- Legs, arms, torso, head -->
    <path class="sm-limb sm-leg" d="M106 250 L100 330 L98 398 M154 250 L160 330 L162 398"/>
    <path class="sm-limb sm-arm" d="M76 106 L54 170 L46 234 M184 106 L206 170 L214 234"/>
    <path class="sm-skin" d="M80 92 Q130 80 180 92 Q192 96 190 150 Q186 212 178 254 L82 254 Q74 212 70 150 Q68 96 80 92 Z"/>
    <rect class="sm-skin" x="120" y="70" width="20" height="20" rx="6"/>
    <circle class="sm-skin" cx="130" cy="46" r="30"/>

    <!-- Rash and sweat -->
    <g v-if="view.rash" class="sm-rash"><circle v-for="(dot, i) in RASH" :key="i" :cx="dot[0]" :cy="dot[1]" :r="i % 3 === 0 ? 4 : 3"/></g>
    <g v-if="view.sweat" class="sm-sweat"><path d="M104 30 q-3 6 0 8 q3 -2 0 -8 Z M158 34 q-3 6 0 8 q3 -2 0 -8 Z M150 16 q-3 6 0 8 q3 -2 0 -8 Z"/></g>

    <!-- Face -->
    <g class="sm-face">
      <template v-if="view.eyes === 'open'"><circle cx="119" cy="42" r="3.2"/><circle cx="141" cy="42" r="3.2"/></template>
      <template v-else-if="view.eyes === 'drowsy'"><ellipse cx="119" cy="43" rx="3.6" ry="1.5"/><ellipse cx="141" cy="43" rx="3.6" ry="1.5"/></template>
      <path v-else class="sm-shut" d="M114 43 q5 3 10 0 M136 43 q5 3 10 0"/>
      <path v-if="view.grimace && view.eyes !== 'closed'" class="sm-brow" d="M112 35 l10 3 M148 35 l-10 3"/>
      <path class="sm-mouth" :class="{ swollen: view.swollen }" :d="view.grimace ? 'M121 61 q9 -6 18 0' : 'M122 59 q8 3 16 0'"/>
    </g>

    <!-- Inside the chest -->
    <path class="sm-airway" :class="{ narrow: view.airway }" d="M130 84 V112 M130 112 L112 126 M130 112 L148 126"/>
    <g class="sm-lungs">
      <ellipse class="sm-lung" cx="108" cy="144" rx="20" ry="34"/>
      <ellipse v-if="view.lung > 0.05" class="sm-air" cx="152" cy="144" rx="21" ry="35"/>
      <ellipse class="sm-lung" :class="{ down: view.lung > 0.05 }" cx="152" cy="144" rx="20" ry="34" :style="{ transform: `scale(${(1 - 0.62 * view.lung).toFixed(2)})`, transformOrigin: '140px 150px' }"/>
    </g>
    <path class="sm-heart" d="M133 166 C116 152 121 137 133 145 C145 137 150 152 133 166 Z"/>

    <!-- Inside the tummy -->
    <ellipse v-if="view.appendix === 'burst'" class="sm-pus" cx="130" cy="218" rx="40" ry="26"/>
    <ellipse v-if="view.bleedInside" class="sm-bloodpool" cx="152" cy="202" rx="24" ry="17"/>
    <path v-if="view.appendix !== 'none'" class="sm-appendix" d="M108 226 q-8 4 -5 14" />

    <!-- The operation: a drape over the field -->
    <g v-if="view.operating" class="sm-drape"><rect x="84" y="180" width="92" height="64" rx="8"/><rect class="sm-window" x="112" y="198" width="36" height="28" rx="5"/></g>

    <!-- Forearm wound (the patient's right arm) -->
    <g v-if="view.wound !== 'none'" class="sm-wound" :class="view.wound">
      <rect v-if="view.wound === 'closed'" class="sm-bandage" x="38" y="190" width="24" height="26" rx="5"/>
      <template v-else>
        <path class="sm-cut" d="M44 196 l10 14"/>
        <template v-if="view.wound === 'bleeding' && !view.pressing"><circle class="sm-blooddrop" cx="47" cy="222" r="2.6"/><circle class="sm-blooddrop late" cx="52" cy="226" r="2.2"/></template>
        <rect v-if="view.pressing" class="sm-pad" x="36" y="192" width="28" height="22" rx="6"/>
      </template>
    </g>

    <!-- Chest drain -->
    <g v-if="view.drain" class="sm-drain"><path d="M170 168 Q214 196 226 290"/><rect x="216" y="290" width="22" height="34" rx="4"/></g>

    <!-- Breathing help -->
    <g v-if="view.tube" class="sm-tube"><path d="M130 60 Q168 70 196 44 H214"/><rect x="214" y="34" width="20" height="20" rx="4"/></g>
    <g v-else-if="view.bag" class="sm-bagmask"><path class="sm-mask" d="M116 50 Q130 40 144 50 L140 68 Q130 74 120 68 Z"/><ellipse class="sm-squeeze" cx="170" cy="58" rx="20" ry="12"/></g>
    <g v-else-if="view.oxygen !== 'air'" class="sm-oxygen">
      <path v-if="view.oxygen === 'nasal'" d="M112 54 Q130 50 148 54 M112 54 Q100 60 96 78 M148 54 Q160 60 164 78"/>
      <template v-else><path class="sm-mask" d="M116 50 Q130 40 144 50 L140 68 Q130 74 120 68 Z"/><ellipse v-if="view.oxygen === 'reservoir'" class="sm-reservoir" cx="130" cy="84" rx="9" ry="13"/></template>
    </g>

    <!-- Chest compressions -->
    <g v-if="view.cpr" class="sm-cpr"><rect x="112" y="128" width="36" height="20" rx="8"/><path d="M130 96 V128"/></g>
  </svg>
</template>
