<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Languages } from '@lucide/vue'
import { LOCALES, locale, setLocale, t, type Locale } from '../i18n'
// Narrow headers show the short language names (EN / کوردی / عربي) so the switcher never pushes the account menu off screen.
const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 860px)') : null
const narrow = ref(query?.matches ?? false)
const onChange = (event: MediaQueryListEvent) => { narrow.value = event.matches }
query?.addEventListener('change', onChange)
onBeforeUnmount(() => query?.removeEventListener('change', onChange))
</script>
<template>
  <label class="language-switcher" :title="t('Language')">
    <Languages :size="17" aria-hidden="true" />
    <span class="sr-only">{{ t('Language') }}</span>
    <select :value="locale" :aria-label="t('Language')" @change="setLocale(($event.target as HTMLSelectElement).value as Locale)">
      <option v-for="l in LOCALES" :key="l.id" :value="l.id" :lang="l.id" :dir="l.id === 'en' ? 'ltr' : 'rtl'">{{ narrow ? l.short : l.label }}</option>
    </select>
  </label>
</template>
<style scoped>
.language-switcher { position: relative; display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 10px 0 12px; border: 1px solid var(--ht-line); border-radius: var(--ht-radius); background: var(--ht-surface); color: var(--ht-ink); cursor: pointer; white-space: nowrap }
.language-switcher:hover { background: var(--ht-surface-2) }
.language-switcher:focus-within { outline: 3px solid var(--ht-focus); outline-offset: 2px }
.language-switcher select { appearance: none; -webkit-appearance: none; border: 0; background: transparent; color: inherit; font: inherit; font-size: var(--ht-fs-sm); font-weight: 600; padding: 6px 2px; cursor: pointer; outline: none }
.language-switcher select option { color: #142d46; background: #fff }
@media (max-width: 860px) { .language-switcher { padding-inline: 8px; gap: 4px; min-height: 36px } }
</style>
