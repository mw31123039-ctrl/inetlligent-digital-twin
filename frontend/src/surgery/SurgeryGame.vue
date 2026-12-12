<script setup lang="ts">
/**
 * "Operating theatre" learning game. The player works through a simplified operation while a rule-based AI theatre
 * assistant (src/surgery/engine.ts) watches every step, stops unsafe ones in guided mode, reminds the player about
 * forgotten steps and answers questions. Original illustrations; runs entirely in the browser.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Bandage, Bot, CheckCircle2, ClipboardCheck, Droplets, Grab, HeartPulse, Highlighter, Info, Layers, Lightbulb, Link, ListChecks, Minus, Play, RotateCcw, Scissors, Send, ShieldAlert, Siren, Slice, Spool, SprayCan, Syringe, Timer, TriangleAlert, Trophy, UnfoldHorizontal, Wind, X } from '@lucide/vue'
import AppIcon from '../components/AppIcon.vue'
import { t } from '../i18n'
import { act, debrief, isClosed, isDone, loadBest, NUDGE_AFTER_MS, POINTS, saveBest, sceneOf, score, start, stepOf, visibleZones, vitals, type Action, type GameState, type Line, type Mode, type ScoreKind, type Tone } from './engine'
import { COMPLICATIONS, PROCEDURES, SOURCES, TOOLS, procedureById, type ComplicationId, type Procedure, type Scene, type Step, type ToolId, type Zone } from './procedures'
import './surgery.css'

/** `linked`: opened from the Twin simulator to do one operation by hand; the result goes back to the twin. */
const props = defineProps<{ reducedMotion: boolean; linked?: { procedure: Procedure['id']; mode: Mode } }>()
const emit = defineEmits<{ result: [value: { procedure: Procedure['id']; complications: string[]; done: string[] }]; cancel: [] }>()

const TOOL_ICONS: Record<ToolId, typeof Bot> = { marker: Highlighter, antiseptic: SprayCan, drape: Layers, syringe: Syringe, saline: Droplets, scalpel: Slice, retractor: UnfoldHorizontal, forceps: Grab, tie: Link, scissors: Scissors, suction: Wind, suture: Spool, dressing: Bandage }
const TONE_ICONS: Record<Tone, typeof Bot> = { stop: ShieldAlert, warn: TriangleAlert, hint: Lightbulb, good: CheckCircle2, info: Bot, alarm: Siren }
const VIEWBOX: Record<Scene, string> = { body: '0 0 400 500', inside: '0 0 400 300', arm: '0 0 460 264' }
const SCENE_LABEL: Record<Scene, string> = { body: 'The patient on the operating table', inside: 'Inside the wound', arm: 'The cut on the forearm' }
const CHIPS: Record<string, string> = { 'l-hands': 'Gloves on', 'l-tetanus': 'Tetanus checked', 'l-anaesthetic': 'Wound numbed', 'a-oximeter': 'Monitor on', 'a-induce': 'Patient asleep', 'a-antibiotic': 'Antibiotic given', 'a-count': 'Count correct' }
const KIND_LABEL: Record<ScoreKind, string> = { stopped: 'Stopped by the assistant (safety)', order: 'Out of order', missed_critical: 'Safety steps missed', missed: 'Other steps missed', wrong_choice: 'Wrong answers', wrong_site: 'Wrong side', wrong_tool: 'Wrong instrument or place', hint: 'Hints', complication: 'Complications', time_bonus: 'Time bonus' }
const STATUS_LABEL = { done: 'Done', wrong: 'Done with the wrong answer', missed: 'Missed step', todo: 'To do' } as const
const ANAESTHETIC_DOTS = Array.from({ length: 12 }, (_, i) => ({ x: 230 + Math.cos((i / 12) * Math.PI * 2) * 74, y: 132 + Math.sin((i / 12) * Math.PI * 2) * 26 }))
const ECG = Array.from({ length: 4 }, (_, beat) => [[0, 24], [30, 24], [36, 20], [42, 24], [50, 24], [54, 28], [58, 6], [62, 34], [66, 24], [78, 24], [86, 18], [94, 24]].map(([x, y]) => `${x + beat * 100},${y}`).join(' ')).join(' ') + ' 400,24'

const chosen = ref<Procedure['id']>('laceration')
const mode = ref<Mode>('guided')
const state = shallowRef<GameState | null>(null)
const now = ref(Date.now())
const best = ref(loadBest())
const newBest = ref(false)
const question = ref('')
const confirmFinish = ref(false)
const effect = ref<{ x: number; y: number; ok: boolean; key: number; scene: Scene } | null>(null)
const logBox = ref<HTMLElement | null>(null)
const choiceBox = ref<HTMLElement | null>(null)

const proc = computed(() => procedureById(state.value?.procedure ?? chosen.value))
const phase = computed(() => (!state.value ? 'intro' : state.value.finishedAt !== null ? 'finished' : 'playing'))
const scene = computed<Scene>(() => (state.value ? sceneOf(proc.value, state.value) : proc.value.scene))
const zones = computed(() => (state.value ? [...visibleZones(proc.value, state.value)].sort((a, b) => b.rx * b.ry - a.rx * a.ry) : []))
const done = (id: string) => !!state.value && isDone(state.value, id)
const outcome = (id: string) => state.value?.outcomes[id]
const has = (id: ComplicationId) => !!state.value?.complications.some(item => item.id === id)
const bleeding = computed(() => has('bleeding') && !done('a-haemostasis'))
const chips = computed(() => Object.entries(CHIPS).filter(([id]) => proc.value.steps.some(item => item.id === id) && done(id)).map(([, label]) => label))
const closedCount = computed(() => proc.value.steps.filter(item => state.value && isClosed(state.value, item.id)).length)
const points = computed(() => (state.value ? score(state.value) : 0))
const hintCost = computed(() => (state.value?.mode === 'exam' ? POINTS.hintExam : POINTS.hintGuided))
const elapsed = computed(() => (state.value ? Math.max(0, Math.floor(((state.value.finishedAt ?? now.value) - state.value.startedAt) / 1000)) : 0))
const report = computed(() => (state.value && phase.value === 'finished' ? debrief(proc.value, state.value) : null))
const pending = computed(() => (state.value?.pendingChoice ? stepOf(proc.value, state.value.pendingChoice) : null))
const pendingAction = computed(() => (pending.value?.action.type === 'choice' ? pending.value.action : null))
const choiceFeedback = computed(() => { const last = state.value?.messages.at(-1); return last && pending.value && last.stepId === pending.value.id && last.tone === 'warn' ? last : null })
const holding = computed(() => (state.value?.tool ? TOOLS.find(tool => tool.id === state.value!.tool)! : null))
const monitor = computed(() => {
  const value = state.value ? vitals(proc.value, state.value) : null
  if (!value) return null
  const wobble = props.reducedMotion ? 0 : Math.round(Math.sin(now.value / 1700) * 2)
  return { ...value, hr: value.hr + wobble }
})
const board = computed(() => proc.value.phases.map(group => {
  const steps = proc.value.steps.filter(item => item.phase === group.id)
  const closed = (item: Step) => !!state.value && isClosed(state.value, item.id)
  return { ...group, steps: steps.filter(item => item.action.type !== 'tool' || closed(item)), total: steps.length, closed: steps.filter(closed).length, hidden: steps.filter(item => item.action.type === 'tool' && !closed(item)).length }
}))
const breakdown = computed(() => {
  if (!report.value) return []
  return (Object.keys(KIND_LABEL) as ScoreKind[]).filter(kind => report.value!.totals[kind]).map(kind => ({ kind, label: KIND_LABEL[kind], points: report.value!.totals[kind]! }))
})
const headline = computed(() => !report.value ? '' : report.value.complications.length ? 'Operation finished, with complications' : report.value.missed.length || report.value.wrong.length ? 'Operation finished, but steps were missed' : 'Safe operation. Well done!')

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
const bestFor = (id: Procedure['id']) => Math.max(best.value[`${id}:guided`] ?? 0, best.value[`${id}:exam`] ?? 0)
const line = (item: Line) => t(item.text, Object.fromEntries(Object.entries(item.params ?? {}).map(([key, value]) => [key, t(value)])))
const statusOf = (id: string) => STATUS_LABEL[outcome(id) ?? 'todo']
const rightAnswer = (item: Step) => (item.action.type === 'choice' ? item.action.choices.find(choice => choice.correct)?.label ?? '' : '')

function dispatch(action: Action) {
  if (!state.value) return
  const before = state.value
  state.value = act(before, action, english => t(english))
  if (before.finishedAt === null && state.value.finishedAt !== null) {
    newBest.value = saveBest(`${state.value.procedure}:${state.value.mode}`, score(state.value))
    best.value = loadBest()
    window.scrollTo({ top: 0, behavior: props.reducedMotion ? 'auto' : 'smooth' })
  }
}
const stamp = () => Date.now()
function begin() {
  state.value = start(chosen.value, mode.value, stamp())
  newBest.value = false
  question.value = ''
  confirmFinish.value = false
  effect.value = null
}
function quit() { state.value = null; confirmFinish.value = false }
function backToTwin() {
  if (!state.value || !report.value) return
  emit('result', { procedure: state.value.procedure, complications: report.value.complications.map(item => item.id), done: proc.value.steps.filter(item => isDone(state.value!, item.id)).map(item => item.id) })
}
function tick(item: Step) { dispatch(item.action.type === 'choice' ? { type: 'open', stepId: item.id, now: stamp() } : { type: 'check', stepId: item.id, now: stamp() }) }
function pickTool(id: ToolId) { dispatch({ type: 'tool', tool: state.value?.tool === id ? null : id, now: stamp() }) }
function useZone(zone: Zone) {
  if (!state.value) return
  const steps = state.value.log.length
  const events = state.value.events.length
  const where = scene.value
  dispatch({ type: 'use', zone: zone.id, now: stamp() })
  const progressed = state.value.log.length > steps
  const penalised = state.value.events.slice(events).some(event => event.points < 0)
  if (progressed || penalised) effect.value = { x: zone.cx, y: zone.cy, ok: progressed && !penalised, key: stamp(), scene: where }
}
function askNow() {
  if (!question.value.trim()) return
  dispatch({ type: 'ask', text: question.value, now: stamp() })
  question.value = ''
}
function finishNow() {
  if (!confirmFinish.value) { confirmFinish.value = true; window.setTimeout(() => { confirmFinish.value = false }, 4000); return }
  dispatch({ type: 'finish', now: stamp() })
}

let timer = 0
function onKey(event: KeyboardEvent) {
  if (phase.value !== 'playing' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
  if (event.key === 'Escape') dispatch(state.value?.pendingChoice ? { type: 'cancel', now: stamp() } : { type: 'tool', tool: null, now: stamp() })
  else if (event.key === 'h' || event.key === 'H') dispatch({ type: 'hint', now: stamp() })
}
onMounted(() => {
  if (props.linked) { chosen.value = props.linked.procedure; mode.value = props.linked.mode; begin() }
  timer = window.setInterval(() => {
    now.value = Date.now()
    const current = state.value
    if (current && current.finishedAt === null && current.mode === 'guided' && !current.pendingChoice && now.value - current.lastActionAt >= NUDGE_AFTER_MS) dispatch({ type: 'nudge', now: now.value })
  }, 1000)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => { window.clearInterval(timer); window.removeEventListener('keydown', onKey) })

watch(() => state.value?.messages.at(-1)?.id, async () => {
  await nextTick()
  if (logBox.value) logBox.value.scrollTo({ top: logBox.value.scrollHeight, behavior: props.reducedMotion ? 'auto' : 'smooth' })
})
watch(() => state.value?.pendingChoice, async value => {
  if (!value) return
  await nextTick()
  choiceBox.value?.querySelector<HTMLButtonElement>('button')?.focus()
})
</script>

<template>
  <section class="surgery-game" :class="{ 'sg-still': props.reducedMotion }" :aria-label="$t('Operating theatre')">
    <p class="sg-disclaimer"><AppIcon name="info" :size="18" />{{ $t('A simplified learning game based on the WHO Surgical Safety Checklist. Not surgical training and not medical advice.') }}</p>

    <!-- ============================================================ INTRO -->
    <div v-if="phase === 'intro'" class="sg-intro">
      <div class="sg-card sg-hero">
        <h2>{{ $t('Can you operate safely?') }}</h2>
        <p>{{ $t('Choose an operation and work through it step by step. The AI theatre assistant watches every move: it stops unsafe steps, reminds you when you forget something and explains why each step matters.') }}</p>
        <ol class="sg-how">
          <li>{{ $t('Read the patient record: allergies matter.') }}</li>
          <li>{{ $t('Tick the checklist items when it is time for them.') }}</li>
          <li>{{ $t('Pick an instrument from the tray, then click the right place on the patient.') }}</li>
          <li>{{ $t('Forgot what comes next? Press Hint or ask the assistant.') }}</li>
        </ol>
      </div>

      <div class="sg-procs" role="radiogroup" :aria-label="$t('Choose an operation')">
        <button v-for="item in PROCEDURES" :key="item.id" type="button" role="radio" :aria-checked="chosen === item.id" class="sg-card sg-proc" :class="{ chosen: chosen === item.id }" @click="chosen = item.id">
          <span class="sg-level">{{ $t('Level {n}', { n: item.level }) }}</span>
          <strong>{{ $t(item.title) }}</strong>
          <span>{{ $t(item.summary) }}</span>
          <span class="sg-muted sg-small">{{ $t('{count} steps · target time {time}', { count: item.steps.length, time: clock(item.parSeconds) }) }}</span>
          <span v-if="bestFor(item.id)" class="sg-best"><Trophy :size="15" />{{ $t('Your best: {points} points', { points: bestFor(item.id) }) }}</span>
        </button>
      </div>

      <div class="sg-card sg-mode">
        <h3>{{ $t('How should the assistant help?') }}</h3>
        <div class="segmented sg-segmented" role="radiogroup" :aria-label="$t('Assistant mode')">
          <button type="button" role="radio" :aria-checked="mode === 'guided'" :class="{ chosen: mode === 'guided' }" @click="mode = 'guided'">{{ $t('Guided') }}</button>
          <button type="button" role="radio" :aria-checked="mode === 'exam'" :class="{ chosen: mode === 'exam' }" @click="mode = 'exam'">{{ $t('Exam') }}</button>
        </div>
        <p class="sg-muted">{{ $t(mode === 'guided' ? 'The assistant stops unsafe steps before they happen, explains why, and reminds you when you forget something.' : 'Mistakes happen as they would in theatre, with complications. The assistant stays quiet and explains everything at the end.') }}</p>
        <div class="sg-actions"><button type="button" class="button-primary" @click="begin"><Play :size="17" />{{ $t('Start the operation') }}</button></div>
      </div>
    </div>

    <!-- ============================================================ PLAYING -->
    <template v-else-if="phase === 'playing' && state">
      <div class="sg-bar">
        <strong class="sg-title">{{ $t(proc.title) }}</strong>
        <span class="sg-chip" :class="`sg-mode-${state.mode}`">{{ $t(state.mode === 'guided' ? 'Guided' : 'Exam') }}</span>
        <span class="sg-stat" :title="$t('Time and target time')"><Timer :size="16" />{{ clock(elapsed) }}<span class="sg-muted">&nbsp;/ {{ clock(proc.parSeconds) }}</span></span>
        <span class="sg-stat sg-points" role="status">{{ $t('{points} points', { points }) }}</span>
        <span class="sg-stat"><ListChecks :size="16" />{{ $t('Steps {done} of {total}', { done: closedCount, total: proc.steps.length }) }}</span>
        <span class="sg-bar-actions">
          <button type="button" class="button-secondary" :title="$t('Shortcut: H')" @click="dispatch({ type: 'hint', now: stamp() })"><Lightbulb :size="16" />{{ $t('Hint (−{points})', { points: hintCost }) }}</button>
          <button v-if="state.mode === 'exam'" type="button" class="button-secondary" :class="{ 'sg-confirm': confirmFinish }" @click="finishNow">{{ $t(confirmFinish ? 'Click again to finish' : 'Finish') }}</button>
          <button v-if="props.linked" type="button" class="button-secondary" @click="emit('cancel')"><X :size="16" />{{ $t('Back to the twin without operating') }}</button>
          <button v-else type="button" class="button-secondary" @click="quit"><RotateCcw :size="16" />{{ $t('Restart') }}</button>
        </span>
      </div>

      <div class="sg-grid">
        <!-- Patient record and checklist -->
        <aside class="sg-side sg-left">
          <section class="sg-card sg-patient" :aria-label="$t('Patient record')">
            <h3><ClipboardCheck :size="18" />{{ $t('Patient record') }}</h3>
            <p>{{ $t(proc.patient) }}</p>
            <ul><li v-for="entry in proc.record" :key="entry" :class="{ 'sg-allergy': /allerg/i.test(entry) }">{{ $t(entry) }}</li></ul>
          </section>
          <section class="sg-card sg-board" :aria-label="$t('Checklist')">
            <h3><ListChecks :size="18" />{{ $t('Checklist') }}</h3>
            <div v-for="group in board" :key="group.id" class="sg-phase" :class="{ complete: group.closed === group.total }">
              <header><strong>{{ $t(group.label) }}</strong><span class="sg-count">{{ group.closed }}/{{ group.total }}</span><span class="sg-muted sg-small">{{ $t(group.when) }}</span></header>
              <ul>
                <li v-for="item in group.steps" :key="item.id">
                  <button v-if="item.action.type !== 'tool'" type="button" class="sg-item" :class="`is-${outcome(item.id) ?? 'todo'}`" :disabled="!!outcome(item.id)" @click="tick(item)">
                    <span class="sg-tick" aria-hidden="true"><CheckCircle2 v-if="outcome(item.id) === 'done'" :size="17" /><X v-else-if="outcome(item.id) === 'missed'" :size="17" /><TriangleAlert v-else-if="outcome(item.id) === 'wrong'" :size="17" /><i v-else></i></span>
                    <span class="sg-item-text">{{ $t(item.label) }}<span class="sg-sr"> ({{ $t(statusOf(item.id)) }})</span></span>
                    <ShieldAlert v-if="item.critical" class="sg-critical" :size="14" :aria-label="$t('Safety-critical')" />
                  </button>
                  <div v-else class="sg-item sg-tool-step" :class="`is-${outcome(item.id)}`">
                    <span class="sg-tick" aria-hidden="true"><component :is="outcome(item.id) === 'missed' ? X : TOOL_ICONS[item.action.tool]" :size="16" /></span>
                    <span class="sg-item-text">{{ $t(item.label) }}<span class="sg-sr"> ({{ $t(statusOf(item.id)) }})</span></span>
                  </div>
                </li>
                <li v-if="group.hidden" class="sg-hidden-steps"><Minus :size="14" />{{ $t('{count} more steps with instruments', { count: group.hidden }) }}</li>
              </ul>
            </div>
          </section>
        </aside>

        <!-- Operating table and instrument tray -->
        <div class="sg-stage">
          <div class="sg-scene" :class="[`sg-scene-${scene}`, { holding: !!holding }]">
            <svg :viewBox="VIEWBOX[scene]" class="sg-svg" role="group" :aria-label="$t(SCENE_LABEL[scene])">
              <!-- Patient on the table, seen from above (patient's right on the viewer's left) -->
              <g v-if="scene === 'body'">
                <rect x="40" y="6" width="320" height="488" rx="26" class="sg-table" />
                <path class="sg-skin" d="M104 52 Q72 58 66 112 Q56 250 60 380 Q62 414 76 416 Q90 414 90 380 Q92 250 98 132 Z M296 52 Q328 58 334 112 Q344 250 340 380 Q338 414 324 416 Q310 414 310 380 Q308 250 302 132 Z" />
                <path class="sg-skin" d="M176 0 L176 24 Q200 34 224 24 L224 0 Z" />
                <path class="sg-skin" d="M128 34 Q200 14 272 34 Q300 44 306 84 Q316 200 300 300 Q302 400 314 482 L86 482 Q98 400 100 300 Q84 200 94 84 Q100 44 128 34 Z" />
                <path class="sg-skin-line" d="M150 58 Q200 72 250 58 M200 96 L200 170 M128 178 Q200 222 272 178 M116 420 Q150 446 178 482 M284 420 Q250 446 222 482" />
                <circle cx="200" cy="282" r="5" class="sg-navel" />
                <ellipse v-if="done('a-prep')" cx="200" cy="300" rx="118" ry="132" class="sg-iodine" />
                <g v-if="done('a-mark')" class="sg-mark"><path d="M112 286 L142 316 M142 316 L128 314 M142 316 L140 302" /></g>
                <path v-if="done('a-drape')" class="sg-drape" fill-rule="evenodd" d="M40 6 H360 V494 H40 Z M94 322 A54 44 0 1 0 202 322 A54 44 0 1 0 94 322 Z" />
                <g v-if="done('a-close')" class="sg-stitches"><path d="M126 338 L170 306" /><path d="M131 326 L139 337 M140 320 L148 331 M149 313 L157 324 M158 307 L166 318" /></g>
                <rect v-if="done('a-dressing')" x="118" y="304" width="62" height="36" rx="6" class="sg-dressing" transform="rotate(-36 148 322)" />
                <ellipse v-if="has('late_bleeding') && done('a-close')" cx="150" cy="320" rx="11" ry="7" class="sg-blood-stain" />
                <text x="52" y="30" class="sg-side-label">{{ $t('Patient’s right') }}</text>
                <text x="348" y="30" text-anchor="end" class="sg-side-label">{{ $t('Patient’s left') }}</text>
              </g>

              <!-- Close-up of the wound -->
              <g v-else-if="scene === 'inside'">
                <rect width="400" height="300" class="sg-drape" />
                <ellipse cx="200" cy="150" rx="186" ry="132" class="sg-skin" />
                <ellipse cx="200" cy="150" rx="186" ry="132" class="sg-iodine" />
                <template v-if="!done('a-retract')">
                  <ellipse cx="200" cy="150" rx="128" ry="16" class="sg-fat" />
                  <ellipse cx="200" cy="150" rx="118" ry="8" class="sg-cut" />
                </template>
                <template v-else>
                  <ellipse cx="200" cy="150" rx="168" ry="112" class="sg-fat" />
                  <ellipse cx="200" cy="150" rx="152" ry="98" class="sg-cavity" />
                  <path class="sg-bowel" d="M60 120 Q70 70 130 72 Q180 76 186 120 Q192 170 170 196 Q140 226 96 214 Q58 200 60 160 Z" />
                  <path class="sg-bowel-line" d="M80 100 Q110 120 92 160 M120 84 Q150 110 136 150 M150 90 Q176 130 160 186" />
                  <template v-if="done('a-deliver')">
                    <path class="sg-meso" d="M170 150 Q210 96 262 112 Q290 150 282 176 Q230 168 176 172 Z" />
                    <path class="sg-artery" d="M200 98 Q218 118 222 132 Q236 150 264 170" />
                    <rect v-if="done('a-vessels')" x="213" y="120" width="18" height="7" rx="2" class="sg-tie" transform="rotate(30 222 124)" />
                  </template>
                  <path v-if="!done('a-remove')" class="sg-appendix" :class="{ lifted: done('a-deliver') }" :d="done('a-deliver') ? 'M168 168 Q220 176 284 182' : 'M168 172 Q200 196 232 214'" />
                  <path v-else class="sg-appendix sg-stump" d="M166 168 L182 171" />
                  <rect v-if="done('a-base')" x="176" y="162" width="7" height="18" rx="2" class="sg-tie" transform="rotate(10 180 170)" />
                  <ellipse v-if="bleeding" cx="230" cy="150" rx="46" ry="28" class="sg-blood" />
                  <ellipse v-if="has('stump_leak')" cx="170" cy="190" rx="22" ry="12" class="sg-leak" />
                  <path class="sg-metal" d="M120 44 H280 V58 Q200 70 120 58 Z M120 256 H280 V242 Q200 230 120 242 Z" />
                  <g v-if="done('a-haemostasis')" class="sg-swab"><rect x="300" y="186" width="38" height="30" rx="3" /><path d="M304 194 h30 M304 202 h30 M304 210 h30" /></g>
                  <g v-if="done('a-remove')"><ellipse cx="336" cy="262" rx="42" ry="17" class="sg-dish" /><path class="sg-appendix sg-specimen" d="M314 262 Q336 255 358 264" /></g>
                </template>
              </g>

              <!-- Forearm with the cut (elbow on the left, hand on the right) -->
              <g v-else>
                <rect width="460" height="264" class="sg-table" />
                <path class="sg-skin" d="M0 78 Q120 70 240 86 Q330 96 392 100 Q420 92 446 104 Q462 132 446 160 Q420 172 392 164 Q330 168 240 178 Q120 194 0 186 Z" />
                <path class="sg-skin-line" d="M392 106 Q400 132 392 158" />
                <g v-if="done('l-anaesthetic')" class="sg-dots"><circle v-for="(dot, i) in ANAESTHETIC_DOTS" :key="i" :cx="dot.x" :cy="dot.y" r="2.6" /></g>
                <template v-if="!done('l-suture')">
                  <path class="sg-cut" d="M178 130 Q230 114 282 134 Q230 148 178 130 Z" />
                  <g v-if="!done('l-irrigate')" class="sg-dirt"><circle cx="196" cy="121" r="3" /><circle cx="214" cy="141" r="2.4" /><circle cx="252" cy="118" r="2" /><circle cx="268" cy="145" r="3" /><circle cx="232" cy="123" r="1.8" /><path class="sg-drip" d="M212 141 q3 14 -1 24 M258 142 q2 10 0 18" /></g>
                  <path v-if="!done('l-explore')" class="sg-glass" d="M236 128 l11 -6 l4 10 Z" />
                </template>
                <g v-else class="sg-stitches"><path d="M180 131 Q230 124 280 134" /><path d="M194 120 L196 140 M211 119 L213 139 M228 118 L230 138 M245 119 L247 139 M262 121 L264 141" /></g>
                <rect v-if="done('l-dressing')" x="166" y="108" width="128" height="48" rx="8" class="sg-dressing" />
                <g v-if="done('l-explore')"><ellipse cx="404" cy="230" rx="40" ry="16" class="sg-dish" /><path class="sg-glass" d="M396 228 l11 -6 l4 10 Z" /></g>
                <text x="12" y="60" class="sg-side-label">{{ $t('Elbow') }}</text>
                <text x="448" y="60" text-anchor="end" class="sg-side-label">{{ $t('Hand') }}</text>
              </g>

              <g class="sg-zones">
                <ellipse v-for="zone in zones" :key="zone.id" class="sg-zone" :cx="zone.cx" :cy="zone.cy" :rx="zone.rx" :ry="zone.ry" role="button" tabindex="0" :aria-label="$t(zone.label)" @click="useZone(zone)" @keydown.enter.prevent="useZone(zone)" @keydown.space.prevent="useZone(zone)"><title>{{ $t(zone.label) }}</title></ellipse>
              </g>
              <circle v-if="effect && effect.scene === scene" :key="effect.key" class="sg-effect" :class="effect.ok ? 'ok' : 'bad'" :cx="effect.x" :cy="effect.y" r="20" />
            </svg>

            <ul v-if="chips.length" class="sg-chips"><li v-for="chip in chips" :key="chip"><CheckCircle2 :size="13" />{{ $t(chip) }}</li></ul>

            <div v-if="pending && pendingAction" ref="choiceBox" class="sg-choice" role="dialog" aria-modal="true" :aria-label="$t(pending.label)">
              <h3>{{ $t(pending.label) }}</h3>
              <p>{{ $t(pendingAction.prompt) }}</p>
              <button v-for="choice in pendingAction.choices" :key="choice.id" type="button" class="sg-choice-option" @click="dispatch({ type: 'choose', stepId: pending.id, choiceId: choice.id, now: stamp() })">{{ $t(choice.label) }}</button>
              <p v-if="choiceFeedback" class="sg-choice-feedback" role="alert"><TriangleAlert :size="16" />{{ line(choiceFeedback.lines[0]) }}</p>
              <button type="button" class="sg-link" @click="dispatch({ type: 'cancel', now: stamp() })">{{ $t('Cancel') }}</button>
            </div>
          </div>

          <div class="sg-tray" role="toolbar" :aria-label="$t('Instrument tray')">
            <button v-for="tool in TOOLS" :key="tool.id" type="button" class="sg-tool" :class="{ chosen: state.tool === tool.id }" :aria-pressed="state.tool === tool.id" @click="pickTool(tool.id)">
              <component :is="TOOL_ICONS[tool.id]" :size="20" /><span>{{ $t(tool.label) }}</span>
            </button>
          </div>
          <p class="sg-holding"><Info :size="15" />{{ holding ? $t('Holding: {tool}. Click the right place on the patient.', { tool: $t(holding.label) }) : $t('Pick an instrument, then click the patient. Tick checklist items in the checklist.') }}</p>
        </div>

        <!-- Monitor and AI assistant -->
        <aside class="sg-side sg-right">
          <section v-if="monitor" class="sg-monitor" :class="{ alarm: monitor.connected && monitor.alarm, off: !monitor.connected }" :aria-label="$t('Patient monitor')">
            <header><HeartPulse :size="16" />{{ $t('Patient monitor') }}<span v-if="monitor.connected && monitor.alarm" class="sg-alarm-label"><Siren :size="14" />{{ $t('Alarm') }}</span></header>
            <template v-if="monitor.connected">
              <svg class="sg-ecg" viewBox="0 0 200 40" aria-hidden="true" preserveAspectRatio="none"><polyline :points="ECG" :class="{ fast: monitor.hr > 110 }" /></svg>
              <dl>
                <div class="hr"><dt>{{ $t('Heart rate') }}</dt><dd>{{ monitor.hr }}<small>/min</small></dd></div>
                <div class="bp"><dt>{{ $t('Blood pressure') }}</dt><dd>{{ monitor.sys }}/{{ monitor.dia }}<small>mmHg</small></dd></div>
                <div class="spo2"><dt>{{ $t('Oxygen') }}</dt><dd>{{ monitor.spo2 }}<small>%</small></dd></div>
              </dl>
            </template>
            <p v-else>{{ $t('Not connected. Attach the pulse oximeter during Sign In.') }}</p>
          </section>

          <section class="sg-card sg-assistant" :aria-label="$t('Theatre assistant')">
            <header><span class="sg-bot"><Bot :size="19" /></span><div><strong>{{ $t('Theatre assistant') }}</strong><span class="sg-muted sg-small">{{ $t('Rule-based AI · WHO Surgical Safety Checklist') }}</span></div></header>
            <ol ref="logBox" class="sg-log" aria-live="polite">
              <li v-for="message in state.messages" :key="message.id" class="sg-msg" :class="`sg-${message.tone}`">
                <component :is="TONE_ICONS[message.tone]" :size="16" class="sg-msg-icon" aria-hidden="true" />
                <div><p v-for="(item, i) in message.lines" :key="i" :class="{ lead: i === 0 }">{{ line(item) }}</p></div>
              </li>
            </ol>
            <form class="sg-ask" @submit.prevent="askNow">
              <input v-model="question" :placeholder="$t('Ask, e.g. why count the swabs?')" :aria-label="$t('Ask the assistant')" maxlength="140" />
              <button type="submit" class="button-secondary" :aria-label="$t('Send')" :disabled="!question.trim()"><Send :size="16" /></button>
            </form>
          </section>
        </aside>
      </div>
    </template>

    <!-- ============================================================ DEBRIEF -->
    <template v-else-if="phase === 'finished' && state && report">
      <div class="sg-card sg-debrief">
        <header class="sg-debrief-head">
          <span class="sg-grade" :class="`grade-${report.grade}`" :aria-label="$t('Grade {grade}', { grade: report.grade })">{{ report.grade }}</span>
          <div>
            <h2>{{ $t(headline) }}</h2>
            <p class="sg-muted">{{ $t(proc.title) }} · {{ $t(state.mode === 'guided' ? 'Guided' : 'Exam') }}</p>
          </div>
          <div class="sg-final"><strong>{{ $t('{points} points', { points: report.score }) }}</strong><span v-if="newBest" class="sg-best"><Trophy :size="15" />{{ $t('New best!') }}</span></div>
        </header>

        <dl class="sg-stats">
          <div><dt>{{ $t('Time') }}</dt><dd>{{ clock(report.seconds) }}</dd></div>
          <div><dt>{{ $t('Safety checks done') }}</dt><dd>{{ report.safety.done }}/{{ report.safety.total }}</dd></div>
          <div><dt>{{ $t('Steps done correctly') }}</dt><dd>{{ report.done }}/{{ proc.steps.length }}</dd></div>
          <div><dt>{{ $t('Hints used') }}</dt><dd>{{ report.hints }}</dd></div>
          <div><dt>{{ $t('Times the assistant stopped you') }}</dt><dd>{{ report.stops }}</dd></div>
          <div><dt>{{ $t('Time bonus') }}</dt><dd>+{{ report.timeBonus }}</dd></div>
        </dl>

        <section v-if="report.complications.length" class="sg-section sg-bad">
          <h3><Siren :size="18" />{{ $t('Complications') }}</h3>
          <ul>
            <li v-for="item in report.complications" :key="item.id"><strong>{{ $t(COMPLICATIONS[item.id].label) }}</strong><span>{{ $t(COMPLICATIONS[item.id].text) }}</span><span class="sg-small sg-muted">{{ $t('Happened at: {step}', { step: $t(item.by.label) }) }}</span></li>
          </ul>
        </section>

        <section v-if="report.missed.length || report.wrong.length" class="sg-section sg-warnbox">
          <h3><ShieldAlert :size="18" />{{ $t('What was missed and why it matters') }}</h3>
          <ul>
            <li v-for="item in report.missed" :key="item.step.id">
              <strong>{{ $t(item.step.label) }}<span v-if="item.step.critical" class="sg-tag">{{ $t('Safety-critical') }}</span></strong>
              <span>{{ $t(item.step.why) }}</span>
              <span class="sg-small sg-muted">{{ !item.because || item.because === 'finish' ? $t('Not done before the end.') : $t('The moment passed at: {step}', { step: $t(stepOf(proc, item.because).label) }) }} · <a v-if="SOURCES[item.step.source].url" :href="SOURCES[item.step.source].url" target="_blank" rel="noopener noreferrer">{{ $t(SOURCES[item.step.source].label) }}</a><template v-else>{{ $t(SOURCES[item.step.source].label) }}</template></span>
            </li>
            <li v-for="item in report.wrong" :key="item.id">
              <strong>{{ $t(item.label) }}<span class="sg-tag">{{ $t('Wrong answer') }}</span></strong>
              <span>{{ $t('Right answer: {answer}', { answer: $t(rightAnswer(item)) }) }}</span>
              <span class="sg-small sg-muted">{{ $t(item.why) }}</span>
            </li>
          </ul>
        </section>

        <section v-if="!report.missed.length && !report.complications.length && !report.wrong.length" class="sg-section sg-goodbox">
          <h3><CheckCircle2 :size="18" />{{ $t('What went well') }}</h3>
          <p>{{ $t('Every safety check was done at the right moment. This is exactly what the WHO checklist is for.') }}</p>
        </section>

        <section class="sg-section">
          <h3>{{ $t('Score breakdown') }}</h3>
          <table class="sg-table-score">
            <tbody>
              <tr><th scope="row">{{ $t('Starting points') }}</th><td>{{ POINTS.start }}</td></tr>
              <tr v-for="row in breakdown" :key="row.kind"><th scope="row">{{ $t(row.label) }}</th><td :class="row.points < 0 ? 'neg' : 'pos'">{{ row.points > 0 ? '+' : '' }}{{ row.points }}</td></tr>
              <tr class="total"><th scope="row">{{ $t('Total') }}</th><td>{{ report.score }}</td></tr>
            </tbody>
          </table>
        </section>

        <div v-if="props.linked" class="sg-actions">
          <button type="button" class="button-primary" @click="backToTwin"><HeartPulse :size="17" />{{ $t('Go back to the twin and see what happens') }}</button>
        </div>
        <div v-else class="sg-actions">
          <button type="button" class="button-primary" @click="begin"><RotateCcw :size="17" />{{ $t('Play again') }}</button>
          <button type="button" class="button-secondary" @click="quit">{{ $t('Choose another operation') }}</button>
        </div>
        <p class="sg-muted sg-small">{{ $t('Sources: WHO Surgical Safety Checklist; NHS pages on appendicitis and on cuts. The steps are simplified for a game and are not a clinical protocol.') }}</p>
      </div>
    </template>
  </section>
</template>
