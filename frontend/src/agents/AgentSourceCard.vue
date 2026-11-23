<script setup lang="ts">
import { computed } from 'vue'
import { translate, type StringKey } from './i18n'
import { safeSourceUrl } from './state'
import type { AgentLocale, Citation } from './types'

const props = defineProps<{ citation: Citation; locale: AgentLocale; number?: number }>()
const t = (key: StringKey) => translate(props.locale, key)
const url = computed(() => safeSourceUrl(props.citation.url))
</script>

<template>
  <article class="ct-source ag-source" :aria-label="citation.title" dir="ltr">
    <header>
      <span class="ct-cite-id ag-source-number">{{ number ?? citation.id }}</span>
      <strong>{{ citation.title }}</strong>
      <span class="ct-muted">{{ citation.publisher }}</span>
      <span v-if="citation.review_overdue" class="ct-badge warn">{{ t('overdue') }}</span>
    </header>
    <p class="ct-muted ct-small">{{ t('exact_text') }}</p>
    <blockquote>{{ citation.quote }}</blockquote>
    <a v-if="url" :href="url" target="_blank" rel="noopener noreferrer">{{ t('open_source') }}</a>
  </article>
</template>
