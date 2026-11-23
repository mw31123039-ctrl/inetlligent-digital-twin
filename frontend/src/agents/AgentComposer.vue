<script setup lang="ts">
import { computed, ref } from 'vue'
import { ACCEPTED_TYPES } from '../cancer/model'
import { nodeLabel, regionOf, sideChoices } from '../clinical/anatomy'
import type { AnatomyNode } from '../clinical/types'
import AppIcon from '../components/AppIcon.vue'
import { translate, type StringKey } from './i18n'
import { imageKindLabel } from './state'
import type { AgentLocale, AgentSide, ConsentScope } from './types'
import type { AttachedImage } from './useAgentSession'

const props = defineProps<{
  goal: string; locale: AgentLocale; pending: boolean; enabled: boolean; nodes: Map<string, AnatomyNode>; anatomyFailed: boolean; anatomyId: string; side: AgentSide
  image: AttachedImage | null; imagePreparing: boolean; imageError: string; confirmedModality: string; missing: ConsentScope[]; showStarters: boolean; hasTwin: boolean
}>()
const emit = defineEmits<{ 'update:goal': [value: string]; send: []; anatomy: [id: string]; side: [side: AgentSide]; attach: [file: File]; 'remove-image': []; allow: [scope: ConsentScope] }>()
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(props.locale, key, values)
const query = ref('')

const label = (id: string) => nodeLabel(props.nodes, id, props.locale)
const areas = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase()
  const all = [...props.nodes.values()]
  const matches = needle.length >= 2
    ? all.filter(node => Object.values(node.label).some(text => text.toLocaleLowerCase().includes(needle))).slice(0, 60)
    : all.filter(node => node.kind !== 'tooth')
  const selected = props.nodes.get(props.anatomyId)
  const list = selected && !matches.includes(selected) ? [selected, ...matches] : matches
  return list.map(node => { const region = regionOf(props.nodes, node.id); return { id: node.id, text: region !== node.id ? `${label(node.id)} · ${label(region)}` : label(node.id) } })
})
const sides = computed(() => (props.anatomyId ? sideChoices(props.nodes.get(props.anatomyId)) : []))
const starters = computed<StringKey[]>(() => ['starter_symptom', 'starter_evidence', 'starter_dental', ...(props.image ? ['starter_image' as const] : []), ...(props.hasTwin ? ['starter_twin' as const] : [])])
const blocked = computed(() => !props.enabled || props.pending)
const canSend = computed(() => !blocked.value && !!props.goal.trim() && props.goal.length <= 2000 && !props.missing.length && !props.imagePreparing)
const gateText = computed(() => {
  const first = props.missing[0]
  return first === 'image_processing' || first === 'external_ai' ? t(`gate_${first}`) : first ? t('gate_processing') : ''
})

function pick(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('attach', file)
}
function submit() { if (canSend.value) emit('send') }
function submitOnShortcut(event: KeyboardEvent) { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); submit() } }
</script>

<template>
  <section class="ct-panel ag-composer" :aria-label="t('composer_title')">
    <div class="ct-panel-head"><h3><AppIcon name="chat" :size="20" />{{ t('composer_title') }}</h3></div>
    <form @submit.prevent="submit">
      <div class="ag-field">
        <label for="ag-goal">{{ t('goal_label') }}</label>
        <textarea id="ag-goal" :value="goal" maxlength="2000" rows="3" autocomplete="off" :placeholder="t('goal_placeholder')" :disabled="blocked" aria-describedby="ag-goal-count"
          @input="emit('update:goal', ($event.target as HTMLTextAreaElement).value)" @keydown="submitOnShortcut"></textarea>
        <span id="ag-goal-count" class="ct-note">{{ t('goal_count', { n: goal.length }) }}</span>
      </div>
      <div v-if="showStarters" class="ag-field">
        <span>{{ t('starters') }}</span>
        <div class="ag-starters">
          <button v-for="key in starters" :key="key" type="button" class="ct-chip small" :disabled="blocked" @click="emit('update:goal', t(key))">{{ t(key) }}</button>
        </div>
      </div>

      <div v-if="nodes.size" class="ag-area">
        <label class="ag-field"><span>{{ t('area_search') }}</span><input v-model="query" type="search" autocomplete="off" :placeholder="t('area_search')" :disabled="blocked" /></label>
        <label class="ag-field"><span>{{ t('area_label') }}</span>
          <select :value="anatomyId" :disabled="blocked" @change="emit('anatomy', ($event.target as HTMLSelectElement).value)">
            <option value="">{{ t('area_none') }}</option>
            <option v-for="area in areas" :key="area.id" :value="area.id">{{ area.text }}</option>
          </select>
        </label>
        <label v-if="sides.length > 1" class="ag-field"><span>{{ t('side_label') }}</span>
          <select :value="side" :disabled="blocked" @change="emit('side', ($event.target as HTMLSelectElement).value as AgentSide)">
            <option v-for="value in sides" :key="value" :value="value">{{ t(`side_${value}` as StringKey) }}</option>
          </select>
        </label>
      </div>
      <p v-else-if="anatomyFailed" class="ct-note">{{ t('area_unavailable') }}</p>

      <div class="ag-attach">
        <label class="button-secondary ag-file"><AppIcon name="plus" :size="16" />{{ image ? t('attach_replace') : t('attach') }}
          <input type="file" :accept="ACCEPTED_TYPES.join(',')" :aria-label="image ? t('attach_replace') : t('attach')" :disabled="blocked || imagePreparing" @change="pick" />
        </label>
        <div v-if="image" class="ag-preview">
          <img :src="image.dataUrl" :alt="t('image_alt')" width="96" height="96" />
          <div class="ag-preview-meta">
            <strong v-if="image.name" dir="auto">{{ image.name }}</strong>
            <span class="ct-small ct-muted">{{ t('image_size', { width: image.width, height: image.height }) }}</span>
            <span v-if="confirmedModality" class="ct-small">{{ t('image_kind_confirmed', { kind: imageKindLabel(confirmedModality) }) }}</span>
            <span class="ct-note">{{ t('image_held') }}</span>
            <button type="button" class="ct-link danger" :disabled="pending" @click="emit('remove-image')">{{ t('image_remove') }}</button>
          </div>
        </div>
      </div>
      <p v-if="imagePreparing" class="ct-note" role="status">{{ t('attach_preparing') }}</p>
      <p v-else-if="imageError" class="ct-error" role="alert">{{ t('attach_failed') }} <span dir="auto">{{ imageError }}</span></p>
      <p v-else-if="!image" class="ct-note">{{ t('attach_note') }}</p>

      <div v-if="enabled && gateText && (goal.trim() || image)" class="ct-warn" role="status">
        {{ gateText }}
        <button v-if="missing[0] === 'image_processing'" type="button" class="ct-link" @click="emit('allow', 'image_processing')">{{ t('allow_images') }}</button>
      </div>
      <div class="ag-send-row">
        <button type="submit" class="button-primary" :disabled="!canSend"><AppIcon name="send" :size="16" />{{ pending ? t('sending') : t('send') }}</button>
      </div>
    </form>
  </section>
</template>
