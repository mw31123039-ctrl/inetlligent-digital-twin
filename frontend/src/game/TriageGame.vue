<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { locale, t } from '../i18n'
import { checkPhrase, clearGaps, dangerousMiss, game, gapsExport, judge, LEVELS, loadBest, loadGaps, pickRounds, points, saveBest, saveGap, stumpTargets, summarise, type Gap, type Level, type PhraseResult, type Round, type ScoreLine, type StoryLang, type Verdict } from './triage'
import './game.css'

const props = defineProps<{ reducedMotion: boolean }>()
const ROUNDS = 10
const BONUS_WINDOW = 20
let storage: Storage | undefined
try { storage = window.localStorage } catch { /* blocked */ }

const LEVEL_INFO: Record<Level, { label: string; hint: string; key: string }> = {
  emergency: { label: 'Emergency now', hint: 'Call emergency services or go to the emergency department', key: '1' },
  same_day: { label: 'Doctor today', hint: 'An urgent appointment or urgent care today', key: '2' },
  soon: { label: 'Within a few days', hint: 'Book a doctor, dentist or optician soon', key: '3' },
  routine: { label: 'Routine care', hint: 'Self-care, a pharmacist or a routine appointment', key: '4' },
}
const buttons = [...LEVELS].reverse() as Level[]
const VERDICT: Record<Verdict, { title: string; text: string }> = {
  perfect: { title: 'Perfect call!', text: 'You chose exactly the level the knowledge base recommends.' },
  safe: { title: 'Safe call', text: 'Not the best answer, but still safe.' },
  over: { title: 'Over-cautious', text: 'Safe for you, but more urgent than needed. Emergency services are busy.' },
  missed: { title: 'Missed', text: 'This story needed quicker care than you chose.' },
}

const mode = ref<'triage' | 'stump'>('triage')
const uiLang = computed<StoryLang>(() => locale.value as StoryLang)
const local = (value: Partial<Record<StoryLang, string>> | null | undefined) => value ? value[uiLang.value] ?? value.en ?? '' : ''

// ------------------------------------------------------------------ triage challenge
const phase = ref<'intro' | 'playing' | 'revealed' | 'finished'>('intro')
const rounds = ref<Round[]>([])
const index = ref(0)
const lines = ref<ScoreLine[]>([])
const aiLines = ref<ScoreLine[]>([])
const chosen = ref<Level | null>(null)
const streak = ref(0)
const best = ref(loadBest(storage))
const newBest = ref(false)
const elapsed = ref(0)
let startedAt = 0, timer: ReturnType<typeof setInterval> | undefined

const round = computed(() => rounds.value[index.value])
const total = computed(() => summarise(lines.value))
const aiTotal = computed(() => summarise(aiLines.value))
const last = computed(() => lines.value[lines.value.length - 1])
const bonusLeft = computed(() => Math.max(0, 1 - Math.max(0, elapsed.value - 5) / (BONUS_WINDOW - 5)))

function tick() { elapsed.value = (performance.now() - startedAt) / 1000 }
function startClock() { startedAt = performance.now(); elapsed.value = 0; clearInterval(timer); timer = setInterval(tick, 200) }
function stopClock() { tick(); clearInterval(timer); timer = undefined }

function start() {
  rounds.value = pickRounds(uiLang.value, ROUNDS)
  index.value = 0; lines.value = []; aiLines.value = []; streak.value = 0; chosen.value = null; newBest.value = false
  phase.value = 'playing'
  startClock()
}
function answer(level: Level) {
  if (phase.value !== 'playing' || !round.value) return
  stopClock()
  const { item, story } = round.value
  const verdict = judge(item.answer, level)
  streak.value = verdict === 'perfect' || verdict === 'safe' ? streak.value + 1 : 0
  chosen.value = level
  lines.value = [...lines.value, { verdict, points: points(verdict, elapsed.value, verdict === 'perfect' ? streak.value : 0), dangerous: dangerousMiss(item.answer, level) }]
  const aiVerdict = judge(item.answer, story.ai.level)
  aiLines.value = [...aiLines.value, { verdict: aiVerdict, points: points(aiVerdict, BONUS_WINDOW), dangerous: dangerousMiss(item.answer, story.ai.level) }]
  phase.value = 'revealed'
}
function next() {
  if (phase.value !== 'revealed') return
  if (index.value + 1 >= rounds.value.length) {
    phase.value = 'finished'
    if (total.value.points > best.value) { best.value = total.value.points; newBest.value = true; saveBest(storage, best.value) }
    return
  }
  index.value++; chosen.value = null; phase.value = 'playing'; startClock()
}

/** Story text split into plain and highlighted pieces, from the spans the engine recorded. */
const pieces = computed(() => {
  const story = round.value?.story
  if (!story) return []
  const marks = story.found.filter(f => f.id !== 'pain' || !story.found.some(o => o !== f && o.start === f.start && o.end === f.end))
  const cuts = [...new Set([0, story.text.length, ...marks.flatMap(m => [m.start, m.end])])].sort((a, b) => a - b)
  const out: { text: string; mark: 'present' | 'absent' | null }[] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]]
    const covering = marks.filter(m => m.start <= a && m.end >= b)
    out.push({ text: story.text.slice(a, b), mark: covering.length ? covering.some(m => m.status !== 'absent' && m.temporal === 'current') ? 'present' : 'absent' : null })
  }
  return out
})
const storyDir = computed(() => round.value?.lang === 'en' ? 'ltr' : 'rtl')

// ------------------------------------------------------------------ stump the AI
const target = ref(stumpTargets[Math.floor(Math.random() * stumpTargets.length)])
const phrase = ref('')
const result = ref<PhraseResult | null>(null)
const stumpScore = ref(0)
const gaps = ref<Gap[]>(loadGaps(storage))
const labelFor = (id: string) => { const entry = stumpTargets.find(s => s.id === id); return entry ? entry.label[uiLang.value] ?? entry.label.en : id }

function newTarget() {
  let next = target.value
  while (stumpTargets.length > 1 && next.id === target.value.id) next = stumpTargets[Math.floor(Math.random() * stumpTargets.length)]
  target.value = next; phrase.value = ''; result.value = null
}
function check() {
  result.value = checkPhrase(phrase.value, target.value.id)
  if (result.value.kind === 'understood') stumpScore.value += 10
  if (result.value.kind === 'gap') {
    const before = gaps.value.length
    gaps.value = saveGap(storage, gaps.value, phrase.value, target.value.id)
    if (gaps.value.length > before) stumpScore.value += 50
  }
}
const phraseLang = computed(() => /[؀-ۿ]/u.test(phrase.value) ? 'rtl' : 'auto')
function download() {
  const blob = new Blob([JSON.stringify(gapsExport(gaps.value), null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `humantwin-recognition-gaps-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
function forget() { clearGaps(storage); gaps.value = [] }

// ------------------------------------------------------------------ keyboard
function onKey(event: KeyboardEvent) {
  if (mode.value !== 'triage' || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey) return
  if (phase.value === 'playing') {
    const level = buttons.find(l => LEVEL_INFO[l].key === event.key)
    if (level) { event.preventDefault(); answer(level) }
  } else if (phase.value === 'revealed' && event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); next() }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); clearInterval(timer) })
watch(mode, () => { if (mode.value !== 'triage' && phase.value === 'playing') stopClock(); else if (mode.value === 'triage' && phase.value === 'playing') { startedAt = performance.now() - elapsed.value * 1000; timer = setInterval(tick, 200) } })
</script>

<template>
  <section class="triage-game" :class="{ 'tg-still': props.reducedMotion }" :aria-label="$t('Beat the Triage')">
    <p class="tg-disclaimer"><AppIcon name="info" :size="18" />{{ $t('Educational game with made-up stories. Not medical advice. In a real emergency, call your local emergency number.') }}</p>

    <div class="tg-modes segmented" role="tablist" :aria-label="$t('Game mode')">
      <button role="tab" :aria-selected="mode === 'triage'" :class="{ chosen: mode === 'triage' }" @click="mode = 'triage'">{{ $t('Triage challenge') }}</button>
      <button role="tab" :aria-selected="mode === 'stump'" :class="{ chosen: mode === 'stump' }" @click="mode = 'stump'">{{ $t('Stump the AI') }}</button>
    </div>

    <!-- ============================================================ TRIAGE CHALLENGE -->
    <template v-if="mode === 'triage'">
      <div v-if="phase === 'intro'" class="tg-card tg-intro">
        <h2>{{ $t('Can you triage faster than the AI?') }}</h2>
        <p>{{ $t('Read {count} short patient stories. For each one, choose how urgently the person needs care. Then see the right answer, the warning signs, and what HumanTwin AI decided.', { count: ROUNDS }) }}</p>
        <ul class="tg-levels-list">
          <li v-for="level in buttons" :key="level" :class="`tg-tone-${level}`"><strong>{{ $t(LEVEL_INFO[level].label) }}</strong><span>{{ $t(LEVEL_INFO[level].hint) }}</span></li>
        </ul>
        <p class="tg-muted">{{ $t('Perfect answers earn the most points, with bonuses for speed and streaks. Missing an emergency scores nothing.') }}</p>
        <div class="tg-actions"><button class="button-primary" @click="start"><AppIcon name="arrowRight" :size="17" />{{ $t('Start the challenge') }}</button><span v-if="best" class="tg-best">{{ $t('Your best: {points} points', { points: best }) }}</span></div>
      </div>

      <template v-else-if="(phase === 'playing' || phase === 'revealed') && round">
        <div class="tg-status" role="status">
          <span>{{ $t('Round {n} of {total}', { n: index + 1, total: rounds.length }) }}</span>
          <span class="tg-points"><AppIcon name="sparkles" :size="16" />{{ $t('{points} points', { points: total.points }) }}</span>
          <span v-if="streak > 1" class="tg-streak">{{ $t('Streak ×{count}', { count: streak }) }}</span>
        </div>
        <div class="tg-progress" aria-hidden="true"><i :style="{ inlineSize: `${((index + (phase === 'revealed' ? 1 : 0)) / rounds.length) * 100}%` }"></i></div>

        <article class="tg-card tg-story">
          <header><span class="tg-region"><AppIcon :name="round.item.region" :size="20" />{{ local(round.item.anatomy_label) }}</span><span v-if="round.lang !== uiLang" class="tg-muted tg-small">{{ $t('Story in English') }}</span></header>
          <blockquote :dir="storyDir" :lang="round.lang">
            <template v-if="phase === 'revealed'"><template v-for="(piece, i) in pieces" :key="i"><mark v-if="piece.mark" :class="`tg-mark-${piece.mark}`">{{ piece.text }}</mark><template v-else>{{ piece.text }}</template></template></template>
            <template v-else>{{ round.story.text }}</template>
          </blockquote>
          <div v-if="phase === 'playing'" class="tg-clock" :aria-label="$t('Speed bonus remaining')"><i :style="{ inlineSize: `${bonusLeft * 100}%` }"></i></div>
        </article>

        <div v-if="phase === 'playing'" class="tg-choices" :aria-label="$t('How urgently does this person need care?')">
          <button v-for="level in buttons" :key="level" class="tg-choice" :class="`tg-tone-${level}`" @click="answer(level)">
            <kbd>{{ LEVEL_INFO[level].key }}</kbd><strong>{{ $t(LEVEL_INFO[level].label) }}</strong><span>{{ $t(LEVEL_INFO[level].hint) }}</span>
          </button>
        </div>

        <div v-else class="tg-reveal">
          <div class="tg-verdict" :class="`tg-verdict-${last.verdict}`" role="alert">
            <strong>{{ $t(VERDICT[last.verdict].title) }} <span class="tg-gain">+{{ last.points }}</span></strong>
            <span>{{ last.dangerous ? $t('This story had warning signs: it needed {level}.', { level: $t(LEVEL_INFO[round.item.answer.best].label).toLowerCase() }) : $t(VERDICT[last.verdict].text) }}</span>
          </div>
          <div class="tg-grid">
            <section class="tg-card">
              <h3>{{ $t('Right answer') }}</h3>
              <p class="tg-answer" :class="`tg-tone-${round.item.answer.best}`">{{ $t(LEVEL_INFO[round.item.answer.best].label) }}</p>
              <p v-if="chosen && chosen !== round.item.answer.best" class="tg-muted">{{ $t('You chose: {level}', { level: $t(LEVEL_INFO[chosen].label) }) }}</p>
              <p v-if="round.item.answer.explanation">{{ local(round.item.answer.explanation) }}</p>
              <p class="tg-muted tg-small">{{ $t(round.item.answer.basis === 'condition_pathway' ? 'From the most likely condition and its care pathway in the knowledge base.' : 'From the warning-sign rules in the knowledge base (NHS sources).') }}</p>
            </section>
            <section class="tg-card tg-ai">
              <h3><AppIcon name="bot" :size="18" />{{ $t('HumanTwin AI said') }}</h3>
              <p class="tg-answer" :class="`tg-tone-${round.story.ai.level}`">{{ $t(LEVEL_INFO[round.story.ai.level].label) }}</p>
              <ul v-if="round.story.ai.reasons.length" :dir="storyDir" :lang="round.lang"><li v-for="reason in round.story.ai.reasons" :key="reason">{{ reason }}</li></ul>
              <p v-if="round.story.ai.explanations.length">{{ $t('Most likely: {names}', { names: round.story.ai.explanations.join(' · ') }) }}</p>
              <p class="tg-muted tg-small">{{ round.story.ai.flagged_from_story ? $t('Flagged from the first message.') : $t('Decided after asking {count} questions.', { count: round.story.ai.questions }) }}</p>
            </section>
          </div>
          <p v-if="pieces.some(p => p.mark)" class="tg-legend tg-small"><mark v-if="pieces.some(p => p.mark === 'present')" class="tg-mark-present">{{ $t('words the AI noticed') }}</mark> <mark v-if="pieces.some(p => p.mark === 'absent')" class="tg-mark-absent">{{ $t('noticed as absent or past') }}</mark></p>
          <div class="tg-actions"><button class="button-primary" @click="next">{{ index + 1 >= rounds.length ? $t('See results') : $t('Next story') }}<AppIcon name="arrowRight" :size="17" /></button><span class="tg-muted tg-small">{{ $t('Tip: keys 1–4 answer, Enter continues.') }}</span></div>
        </div>
      </template>

      <div v-else-if="phase === 'finished'" class="tg-card tg-results">
        <h2>{{ newBest ? $t('New best score!') : $t('Challenge complete') }}</h2>
        <p class="tg-big">{{ $t('{points} points', { points: total.points }) }}</p>
        <dl class="tg-stats">
          <div><dt>{{ $t('Safe answers') }}</dt><dd>{{ total.correct }} / {{ rounds.length }}</dd></div>
          <div><dt>{{ $t('Perfect calls') }}</dt><dd>{{ total.perfect }}</dd></div>
          <div :class="{ 'tg-bad': total.dangerous }"><dt>{{ $t('Dangerous misses') }}</dt><dd>{{ total.dangerous }}</dd></div>
          <div><dt>{{ $t('Over-cautious') }}</dt><dd>{{ total.over }}</dd></div>
        </dl>
        <p><AppIcon name="bot" :size="17" /> {{ $t('HumanTwin AI on the same stories: {correct} of {total} safe, {perfect} perfect.', { correct: aiTotal.correct, total: rounds.length, perfect: aiTotal.perfect }) }}</p>
        <p class="tg-muted tg-small">{{ $t('The AI was developed with these practice stories, so its result here is not a fair test of real-world accuracy.') }}</p>
        <div class="tg-actions"><button class="button-primary" @click="start"><AppIcon name="reset" :size="17" />{{ $t('Play again') }}</button><button class="button-secondary" @click="mode = 'stump'">{{ $t('Try Stump the AI') }}</button></div>
      </div>
    </template>

    <!-- ============================================================ STUMP THE AI -->
    <template v-else>
      <div class="tg-card">
        <h2>{{ $t('Stump the AI') }}</h2>
        <p>{{ $t('Describe the symptom below the way a real person would say it, in English, Arabic or Kurdish. If the AI does not understand you, you found a gap: +50 points.') }}</p>
        <div class="tg-target"><span class="tg-muted tg-small">{{ $t('Your symptom') }}</span><strong>{{ labelFor(target.id) }}</strong><span v-if="uiLang !== 'en'" class="tg-muted tg-small" lang="en" dir="ltr">{{ target.label.en }}</span></div>
        <form class="tg-form" @submit.prevent="check">
          <label for="tg-phrase">{{ $t('How would a patient say it?') }}</label>
          <textarea id="tg-phrase" v-model="phrase" rows="3" maxlength="300" :dir="phraseLang" :placeholder="$t('Write one or two sentences…')" @input="result = null"></textarea>
          <div class="tg-actions"><button class="button-primary" type="submit" :disabled="!phrase.trim()">{{ $t('Check with the AI') }}</button><button class="button-secondary" type="button" @click="newTarget">{{ $t('Another symptom') }}</button><span class="tg-points"><AppIcon name="sparkles" :size="16" />{{ $t('{points} points', { points: stumpScore }) }}</span></div>
        </form>
        <div v-if="result" class="tg-verdict" :class="result.kind === 'understood' ? 'tg-verdict-perfect' : result.kind === 'gap' ? 'tg-verdict-gap' : 'tg-verdict-over'" role="status">
          <template v-if="result.kind === 'understood'"><strong>{{ $t('The AI understood you') }} <span class="tg-gain">+10</span></strong><span>{{ $t('It recognised: {words}', { words: result.matches.map(m => `“${phrase.slice(m.start, m.end)}”`).join(', ') }) }}</span></template>
          <template v-else-if="result.kind === 'gap'"><strong>{{ $t('You found a gap!') }} <span class="tg-gain">+50</span></strong><span>{{ $t('The AI did not recognise this symptom. Your sentence was saved on this device for a person to review.') }}</span><span v-if="result.others.length" class="tg-small">{{ $t('It noticed something else: {labels}', { labels: [...new Set(result.others.map(o => labelFor(o.id)))].join(', ') }) }}</span></template>
          <template v-else-if="result.kind === 'negated'"><strong>{{ $t('That sounds like you do not have it') }}</strong><span>{{ $t('Describe it as a symptom you have right now.') }}</span></template>
          <template v-else><strong>{{ $t('Write a little more') }}</strong><span>{{ $t('Use at least two words.') }}</span></template>
        </div>
      </div>
      <div class="tg-card tg-gaps">
        <h3>{{ $t('Gaps found on this device: {count}', { count: gaps.length }) }}</h3>
        <p class="tg-muted tg-small">{{ $t('Nothing is sent anywhere and nothing trains the AI automatically. Download the list to share it with the developer, who reviews each sentence before it becomes a test.') }}</p>
        <ul v-if="gaps.length"><li v-for="gap in gaps.slice(0, 5)" :key="gap.at + gap.text"><span dir="auto">“{{ gap.text }}”</span> <span class="tg-muted tg-small">→ {{ labelFor(gap.target) }}</span></li></ul>
        <div v-if="gaps.length" class="tg-actions"><button class="button-secondary" @click="download"><AppIcon name="download" :size="16" />{{ $t('Download for review') }}</button><button class="tg-link" @click="forget">{{ $t('Clear list') }}</button></div>
      </div>
    </template>
    <p class="tg-muted tg-small tg-version">{{ $t('Stories: synthetic practice cases. Answer key: draft knowledge base, not clinician-reviewed.') }} {{ game.version }} · {{ game.engine_version }}</p>
  </section>
</template>
