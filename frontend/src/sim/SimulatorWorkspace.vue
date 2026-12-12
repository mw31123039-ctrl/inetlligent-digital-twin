<script setup lang="ts">
/**
 * "Twin simulator": a living virtual patient. The player examines it, gives medicines and fluids, operates, and
 * watches what happens while a rule-based assistant explains every change (src/sim/engine.ts and assistant.ts).
 * Everything runs in the browser. A simplified teaching model: not a dosing guide and not medical advice.
 */
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, triggerRef } from 'vue'
import { ArrowDown, ArrowUp, Bookmark, Bot, CheckCircle2, ChevronRight, ClipboardList, Droplets, FastForward, FlaskConical, Flag, HeartPulse, Info, Lightbulb, Pause, Pill, Play, RotateCcw, Scissors, Siren, Stethoscope, Timer, TriangleAlert, Trophy, Undo2, UserRound, Watch } from '@lucide/vue'
import AppIcon from '../components/AppIcon.vue'
import { t } from '../i18n'
import { advise, avpu, why, type VitalId } from './assistant'
import { CASES, caseById } from './cases'
import { DRUGS, FLUIDS, OXYGEN, ROUTES, drugById, fluidById, oxygenById, type Drug } from './drugs'
import { act, advance, applyTheatre, clockParts, createSim, debrief, forecast, hint, loadBest, PROCEDURES, procedureById, saveBest, TESTS, TOGGLES, type Debrief, type Forecast, type Plan, type TheatreResult } from './engine'
import { smoother } from './heartRateSensor'
import { clamp, derive, DT } from './physiology'
import SimBody from './SimBody.vue'
import SimTrends from './SimTrends.vue'
import WatchPanel from './WatchPanel.vue'
import type { BodyView, CaseId, DrugId, FindingId, FluidId, Line, Mode, OxygenId, ProcedureId, Profile, RouteId, Sample, SimState, TestId, ToggleId, Tone, Vitals } from './types'
import './sim.css'

const props = defineProps<{ reducedMotion: boolean; active: boolean }>()
const SurgeryGame = defineAsyncComponent(() => import('../surgery/SurgeryGame.vue'))

type Choice = { kind: 'drug'; id: DrugId } | { kind: 'fluid'; id: FluidId } | { kind: 'oxygen'; id: OxygenId } | { kind: 'toggle'; id: ToggleId } | { kind: 'procedure'; id: ProcedureId } | { kind: 'test'; id: TestId }
type TabId = 'assess' | 'medicines' | 'support' | 'procedures'

const TABS: { id: TabId; label: string; icon: typeof Bot }[] = [
  { id: 'assess', label: 'Examine and test', icon: Stethoscope },
  { id: 'medicines', label: 'Medicines', icon: Pill },
  { id: 'support', label: 'Fluids and oxygen', icon: Droplets },
  { id: 'procedures', label: 'Procedures', icon: Scissors },
]
const GROUPS: Drug['group'][] = ['Emergency', 'Breathing', 'Pain and fever', 'Sugar', 'Infection', 'Heart and circulation']
const SPEEDS = [1, 5, 10, 60, 600]
const SKIPS = [{ minutes: 5, label: '+5 min' }, { minutes: 60, label: '+1 h' }, { minutes: 360, label: '+6 h' }]
const HORIZONS = [{ minutes: 10, label: '10 min' }, { minutes: 30, label: '30 min' }, { minutes: 120, label: '2 h' }, { minutes: 720, label: '12 h' }]
const TONE_ICONS: Record<Tone, typeof Bot> = { info: Bot, action: ChevronRight, result: ClipboardList, good: CheckCircle2, hint: Lightbulb, warn: TriangleAlert, alarm: Siren }
const FINDINGS: Record<FindingId, string> = {
  wound: 'A cut on the forearm', appendicitis: 'Inflamed appendix', peritonitis: 'Infection spread inside the tummy', internal_bleeding: 'Bleeding inside the tummy', pneumothorax: 'Collapsed lung',
  allergy: 'Severe allergic reaction', asthma: 'Asthma attack', opioid: 'Opioid poisoning', low_sugar: 'Low blood sugar', infection: 'Infection', shock: 'Shock: too little blood flow',
  fluid_overload: 'Too much fluid', liver: 'Liver damage',
}

const phase = ref<'intro' | 'playing' | 'theatre' | 'finished'>('intro')
const chosen = ref<CaseId>('healthy')
const mode = ref<Mode>('guided')
const who = ref<'case' | 'me'>('case')
const mine = shallowRef<Profile | null>(null)
const liveBpm = ref<number | null>(null)
const follow = ref(false)
const sim = shallowRef<SimState | null>(null)
const speed = ref(0)
const tab = ref<TabId>('assess')
const picked = ref<Choice | null>(null)
const dose = ref(0)
const route = ref<RouteId>('oral')
const feedback = shallowRef<{ ok: boolean; lines: Line[] } | null>(null)
const preview = shallowRef<{ title: string; plan: Plan; result: Forecast } | null>(null)
const horizon = ref(30)
const whyFor = ref<VitalId | null>(null)
const saved = shallowRef<{ t: number; json: string } | null>(null)
const ghost = shallowRef<Sample[]>([])
const skipNote = ref('')
const confirmEnd = ref(false)
const report = shallowRef<Debrief | null>(null)
const newBest = ref(false)
const best = ref(loadBest())
const theatre = ref<{ procedure: 'appendix' | 'laceration'; mode: Mode } | null>(null)

const def = computed(() => caseById(sim.value?.caseId ?? chosen.value))
const guided = computed(() => sim.value?.mode === 'guided')
const d = computed(() => (sim.value ? derive(sim.value) : null))
const sugarKnown = computed(() => !!sim.value && (sim.value.known.includes('low_sugar') || sim.value.actions.some(item => item.id === 'finger_prick' || item.id === 'blood_test')))

const num = (value: number, digits = 0) => value.toFixed(digits)
const line = (item: Line) => t(item.text, Object.fromEntries(Object.entries(item.params ?? {}).map(([key, value]) => [key, t(value)])))
const amount = (value: number, unit: string) => (unit === 'mg' && value >= 1000 ? `${value / 1000} g` : `${value} ${t(unit)}`)
const fine = (value: number) => (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2))
function clock(seconds: number) {
  const part = clockParts(seconds)
  if (part.days) return t('{days} d {hours} h', { days: part.days, hours: part.hours })
  if (part.hours) return t('{hours} h {minutes} min', { hours: part.hours, minutes: String(part.minutes).padStart(2, '0') })
  return t('{minutes} min', { minutes: part.minutes })
}
const bestFor = (id: CaseId) => Math.max(best.value[`${id}:guided`] ?? 0, best.value[`${id}:exam`] ?? 0)

// ---- Running the twin ------------------------------------------------------------------------------------------

/** Redraw after the engine changed the twin, and slow the clock when a new alarm has sounded. */
function settle(s: SimState, from: number) {
  if (s.log.some(event => event.id >= from && event.tone === 'alarm')) speed.value = Math.min(speed.value, s.arrest ? 5 : 10)
  if (s.dead) speed.value = 0
  triggerRef(sim)
}

let timer = 0, carry = 0, last = 0
const smooth = smoother(20)
function tick() {
  const now = performance.now()
  const elapsed = Math.min(0.5, (now - last) / 1000)
  last = now
  const s = sim.value
  if (!s || !props.active || phase.value !== 'playing' || !speed.value || s.dead) return   // time stands still while another page is open
  carry += elapsed * speed.value
  const whole = Math.floor(carry / DT) * DT
  if (whole <= 0) return
  carry -= whole
  const from = s.nextId
  advance(s, whole)
  settle(s, from)
}
onMounted(() => { last = performance.now(); timer = window.setInterval(tick, 100) })
onBeforeUnmount(() => window.clearInterval(timer))

function begin() {
  const profile = who.value === 'me' && mine.value ? mine.value : undefined
  sim.value = createSim(chosen.value, mode.value, profile)
  speed.value = caseById(chosen.value).speed
  carry = 0
  tab.value = 'assess'
  picked.value = null
  feedback.value = null
  preview.value = null
  whyFor.value = null
  ghost.value = []
  skipNote.value = ''
  report.value = null
  newBest.value = false
  confirmEnd.value = false
  saved.value = mode.value === 'guided' ? { t: 0, json: JSON.stringify(sim.value) } : null
  phase.value = 'playing'
  window.scrollTo({ top: 0, behavior: props.reducedMotion ? 'auto' : 'smooth' })
}
function leave() { sim.value = null; report.value = null; speed.value = 0; phase.value = 'intro'; best.value = loadBest() }

function skip(minutes: number) {
  const s = sim.value
  if (!s || s.dead) return
  const from = s.nextId
  let passed = 0
  skipNote.value = ''
  for (; passed < minutes * 60 && !s.dead; passed += 30) {
    advance(s, 30)
    if (s.log.some(event => event.id >= from && (event.tone === 'alarm' || event.tone === 'warn'))) { passed += 30; break }
  }
  if (passed < minutes * 60) skipNote.value = t('Stopped after {time}: something changed. Read the log.', { time: clock(passed) })
  settle(s, from)
}
function saveMoment() { if (sim.value) saved.value = { t: sim.value.t, json: JSON.stringify(sim.value) } }
function rewind() {
  if (!sim.value || !saved.value) return
  ghost.value = sim.value.history.slice()
  sim.value = JSON.parse(saved.value.json) as SimState
  speed.value = 0
  picked.value = null
  feedback.value = null
  preview.value = null
  skipNote.value = ''
}
function askHint() {
  const s = sim.value
  if (!s) return
  const from = s.nextId
  hint(s)
  settle(s, from)
}
function endCase() {
  const s = sim.value
  if (!s) return
  if (!s.dead && !s.outcome && s.caseId !== 'healthy' && !confirmEnd.value) { confirmEnd.value = true; window.setTimeout(() => { confirmEnd.value = false }, 4000); return }
  speed.value = 0
  report.value = debrief(s)
  newBest.value = saveBest(`${s.caseId}:${s.mode}`, report.value.score)
  best.value = loadBest()
  phase.value = 'finished'
  window.scrollTo({ top: 0, behavior: props.reducedMotion ? 'auto' : 'smooth' })
}

// ---- Apple Watch -------------------------------------------------------------------------------------------------

function setMine(value: Profile | null) { mine.value = value; if (!value) who.value = 'case' }
function setLive(bpm: number | null) {
  liveBpm.value = bpm
  const s = sim.value
  if (bpm === null) { follow.value = false; return }
  const steady = smooth(bpm, Date.now())
  if (s && follow.value && phase.value === 'playing') s.profile.restingHr = Math.round(clamp(steady, 38, 105))
}

// ---- Choosing and doing something --------------------------------------------------------------------------------

const menu = computed(() => {
  const s = sim.value
  if (!s) return []
  type Item = { choice: Choice; label: string; note: string; active: boolean }
  const item = (choice: Choice, label: string, note = '', active = false): Item => ({ choice, label, note, active })
  const minutes = (value: number) => (value ? t('{minutes} min', { minutes: value }) : '')
  if (tab.value === 'assess') return [{ title: '', items: (Object.keys(TESTS) as TestId[]).map(id => item({ kind: 'test', id }, TESTS[id].label, minutes(TESTS[id].minutes), s.pending.some(test => test.id === id))) }]
  if (tab.value === 'medicines') return GROUPS.map(group => ({ title: group as string, items: DRUGS.filter(drug => drug.group === group && !drug.hidden).map(drug => item({ kind: 'drug', id: drug.id }, drug.label)) }))
  if (tab.value === 'support') return [
    { title: 'Fluids', items: FLUIDS.map(fluid => item({ kind: 'fluid', id: fluid.id }, fluid.label, '', s.care.infusions.some(drip => drip.kind === fluid.id))) },
    { title: 'Oxygen', items: OXYGEN.map(device => item({ kind: 'oxygen', id: device.id }, device.label, '', s.care.oxygen === device.id)) },
  ]
  return [
    { title: 'Hands-on care', items: (Object.keys(TOGGLES) as ToggleId[]).map(id => item({ kind: 'toggle', id }, s.care[id] ? TOGGLES[id].off : TOGGLES[id].on, '', s.care[id])) },
    { title: 'Operations', items: PROCEDURES.map(proc => item({ kind: 'procedure', id: proc.id }, proc.label, minutes(proc.minutes), s.operation?.id === proc.id)) },
  ]
})
const isPicked = (choice: Choice) => picked.value?.kind === choice.kind && picked.value.id === choice.id

function choose(choice: Choice) {
  picked.value = choice
  feedback.value = null
  preview.value = null
  if (choice.kind === 'drug') { const drug = drugById(choice.id); dose.value = drug.usual; route.value = Object.keys(drug.routes)[0] as RouteId; horizon.value = drug.reportMin >= 200 ? 720 : drug.reportMin >= 45 ? 120 : 30 }
  else if (choice.kind === 'fluid') { dose.value = fluidById(choice.id).usual; horizon.value = 30 }
  else horizon.value = choice.kind === 'procedure' ? 120 : 30
}

const order = computed(() => {
  const choice = picked.value, s = sim.value
  if (!choice || !s) return null
  const base = { what: '', caution: '', facts: [] as string[], doses: [] as { value: number; text: string; usual: boolean }[], routes: [] as RouteId[], theatre: null as null | 'appendix' | 'laceration', testable: true }
  switch (choice.kind) {
    case 'drug': { const drug = drugById(choice.id); return { ...base, title: drug.label, what: drug.what, caution: drug.caution, doses: drug.doses.map(value => ({ value, text: amount(value, drug.unit), usual: value === drug.usual })), routes: Object.keys(drug.routes) as RouteId[] } }
    case 'fluid': { const fluid = fluidById(choice.id); return { ...base, title: fluid.label, what: fluid.what, caution: fluid.caution, doses: fluid.doses.map(value => ({ value, text: amount(value, fluid.unit), usual: value === fluid.usual })), facts: [t('It runs in over {minutes} minutes.', { minutes: fluid.minutes })] } }
    case 'oxygen': { const device = oxygenById(choice.id); return { ...base, title: device.label, what: device.id === 'air' ? 'Takes the oxygen off. Ordinary air is 21% oxygen.' : 'Gives the patient air that is richer in oxygen.', facts: [t('About {percent}% oxygen in each breath.', { percent: Math.round(device.fio2 * 100) })] } }
    case 'toggle': { const item = TOGGLES[choice.id]; return { ...base, title: s.care[choice.id] ? item.off : item.on, what: item.what } }
    case 'procedure': {
      const proc = procedureById(choice.id)
      const possible = proc.theatre === 'appendix' ? !s.operated.includes('appendicectomy') : proc.theatre === 'laceration' ? s.body.woundOpen : false
      return { ...base, title: proc.label, what: proc.what, caution: proc.caution, theatre: possible && !s.operation && !s.arrest ? proc.theatre! : null,
        facts: [t('It takes {minutes} minutes.', { minutes: proc.minutes }), ...(proc.needs === 'general' ? [t('It needs a general anaesthetic first.')] : proc.needs === 'local' ? [t('It needs the wound numbed first.')] : [])] }
    }
    case 'test': { const test = TESTS[choice.id]; return { ...base, title: test.label, what: test.what, testable: false } }
  }
})
const plan = computed<Plan | null>(() => {
  const choice = picked.value
  if (!choice) return null
  return choice.kind === 'drug' ? { ...choice, dose: dose.value, route: route.value } : choice.kind === 'fluid' ? { ...choice, dose: dose.value } : choice
})

function doNow() {
  const s = sim.value, todo = plan.value
  if (!s || !todo || s.dead) return
  const from = s.nextId
  const ok = act(s, todo)
  const lines = s.log.filter(event => event.id >= from).flatMap(event => event.lines).slice(0, 12)
  feedback.value = { ok, lines: lines.length ? lines : [{ text: ok ? 'Done.' : 'Nothing changed: it is already like that.' }] }
  preview.value = null
  settle(s, from)
}
function tryFirst() {
  const s = sim.value, todo = plan.value
  if (!s || !todo || !order.value) return
  preview.value = { title: order.value.title, plan: todo, result: forecast(s, todo, horizon.value) }
}
function setHorizon(minutes: number) { horizon.value = minutes; if (preview.value && sim.value) preview.value = { ...preview.value, result: forecast(sim.value, preview.value.plan, minutes) } }

const previewRows = computed(() => {
  const result = preview.value?.result
  if (!result) return []
  const cell = (pick: (v: Vitals) => string) => ({ now: pick(result.now), without: pick(result.without.v), with: pick(result.with.v) })
  const rows = [
    { label: 'Heart rate', ...cell(v => `${num(v.hr)} /min`) },
    { label: 'Blood pressure', ...cell(v => `${num(v.sys)}/${num(v.dia)}`) },
    { label: 'Oxygen', ...cell(v => `${num(v.spo2)}%`) },
    { label: 'Breathing rate', ...cell(v => `${num(v.rr)} /min`) },
    { label: 'Temperature', ...cell(v => `${num(v.temp, 1)} °C`) },
    { label: 'Pain', ...cell(v => `${num(v.pain)}/10`) },
    { label: 'Consciousness', ...cell(v => t(avpu(v.awake))) },
    ...(sugarKnown.value ? [{ label: 'Blood sugar', ...cell(v => `${num(v.glucose, 1)} mmol/L`) }] : []),
    { label: 'Lowest oxygen on the way', now: '', without: `${num(result.without.lowestSpo2)}%`, with: `${num(result.with.lowestSpo2)}%` },
  ]
  return rows.map(row => ({ ...row, differs: row.with !== row.without }))
})
const verdict = (side: Forecast['with']) => (side.dead ? 'The patient dies within this time.' : side.arrest ? 'The heart stops within this time.' : '')

function openTheatre(procedure: 'appendix' | 'laceration') {
  if (!sim.value) return
  speed.value = 0
  theatre.value = { procedure, mode: sim.value.mode }
  phase.value = 'theatre'
  window.scrollTo(0, 0)
}
function theatreDone(result: TheatreResult) {
  const s = sim.value
  if (!s) return
  const from = s.nextId
  applyTheatre(s, result)
  theatre.value = null
  picked.value = null
  feedback.value = null
  phase.value = 'playing'
  speed.value = Math.min(def.value.speed, 10)
  settle(s, from)
  window.scrollTo(0, 0)
}
function theatreCancelled() { theatre.value = null; phase.value = 'playing' }

// ---- What the screen shows ---------------------------------------------------------------------------------------

const body = computed<BodyView | null>(() => {
  const s = sim.value, now = d.value
  if (!s || !now) return null
  const v = s.v, b = s.body, care = s.care
  const known = (id: FindingId) => s.known.includes(id)
  const gone = !!s.dead || !!s.arrest
  return {
    hr: gone ? 0 : v.hr,
    rr: s.dead ? 0 : care.bag || care.depth > 0.5 ? 12 : s.arrest ? 0 : v.rr,
    skin: gone ? 'grey' : v.spo2 < 85 ? 'blue' : b.mast > 0.15 || v.temp >= 38.5 ? 'flushed' : v.map < 70 || (v.volume / s.vol0 < 0.85 && s.symp > 0.3) ? 'pale' : 'normal',
    eyes: gone || care.depth > 0.5 || v.awake < 0.25 ? 'closed' : v.awake < 0.85 ? 'drowsy' : 'open',
    grimace: v.pain >= 5 && v.awake > 0.5 && !gone,
    swollen: b.mast > 0.15,
    rash: b.mast > 0.15,
    sweat: !gone && (v.glucose < 3.6 || s.symp > 0.55),
    wound: b.woundOpen ? (b.bleedExternal > 1 ? 'bleeding' : 'open') : s.operated.includes('stitch') ? 'closed' : 'none',
    pressing: care.pressure,
    oxygen: care.oxygen,
    bag: care.bag,
    tube: care.depth > 0.5 || care.anaesthesia,
    cpr: care.cpr,
    drip: care.infusions.length ? (care.infusions.some(drip => drip.kind === 'blood') ? 'blood' : 'saline') : 'none',
    drain: care.chestDrain,
    lung: known('pneumothorax') ? b.collapse : 0,
    airway: now.bronch > 0.25 && (known('asthma') || known('allergy')),
    appendix: b.focus === 'appendix' && known('appendicitis') ? 'inflamed' : b.focus === 'peritoneum' && known('peritonitis') ? 'burst' : 'none',
    bleedInside: b.bleedInternal > 0 && known('internal_bleeding'),
    heartStopped: gone,
    operating: !!s.operation && procedureById(s.operation.id).needs === 'general',
  }
})
const signs = computed(() => {
  const s = sim.value, view = body.value
  if (!s || !view) return []
  if (s.dead) return [t('No signs of life')]
  const list: string[] = []
  if (s.arrest) list.push(t('No pulse'))
  if (view.skin !== 'normal') list.push(t({ pale: 'Pale, cold skin', blue: 'Blue lips', flushed: 'Flushed skin', grey: 'Grey skin' }[view.skin]))
  if (view.tube) list.push(t('Asleep, on the breathing machine'))
  else if (view.eyes !== 'open' && !s.arrest) list.push(t(view.eyes === 'closed' ? 'Eyes closed, not responding' : 'Drowsy'))
  if (view.grimace) list.push(t('In pain'))
  if (view.rash) list.push(t('Rash and swollen lips'))
  if (view.sweat) list.push(t('Sweating'))
  if (view.wound !== 'none') list.push(t({ bleeding: 'The wound is bleeding', open: 'The wound is open', closed: 'The wound is closed and dressed' }[view.wound]))
  if (view.pressing) list.push(t('Pressure on the wound'))
  if (view.oxygen !== 'air' && !view.tube) list.push(t('Oxygen: {device}', { device: t(oxygenById(view.oxygen).label) }))
  if (view.bag) list.push(t('Bag and mask'))
  if (view.cpr) list.push(t('Chest compressions'))
  if (view.drip !== 'none') list.push(t(view.drip === 'blood' ? 'Blood running in' : 'Drip running'))
  if (view.drain) list.push(t('Chest drain in place'))
  if (view.operating) list.push(t('Operation in progress'))
  return list.length ? list : [t('Looks well')]
})

const inside = computed(() => {
  const s = sim.value
  if (!s) return []
  const list: string[] = []
  const gave = (id: string) => s.actions.some(item => item.id === id)
  for (const [id, level] of Object.entries(s.drugs) as [DrugId, { depot: number; body: number }][]) {
    const drug = drugById(id)
    if (level.depot + level.body < drug.usual * 0.02) continue
    if (!gave(id) && !(guided.value && (id === 'opioid_sr' ? s.known.includes('opioid') : id === 'insulin' ? s.known.includes('low_sugar') : false))) continue
    const unit = t(drug.unit)
    list.push(level.depot > drug.usual * 0.02
      ? t('{drug}: {blood} {unit} in the blood, {waiting} {unit} still to be absorbed', { drug: t(drug.label), blood: fine(level.body), waiting: fine(level.depot), unit })
      : t('{drug}: {blood} {unit} in the blood', { drug: t(drug.label), blood: fine(level.body), unit }))
  }
  const sugar = s.body.sugar.reduce((total, item) => total + item.grams, 0)
  if (sugar > 0.5 && (guided.value || gave('glucose_oral') || gave('meal') || gave('dextrose') || gave('glucagon'))) list.push(t('Sugar still being absorbed: {grams} g', { grams: num(sugar) }))
  for (const drip of s.care.infusions) list.push(t('{fluid}: {left} mL still to run', { fluid: t(fluidById(drip.kind).label), left: num(drip.left) }))
  if (s.care.anaesthesia) list.push(t('The general anaesthetic is running'))
  if (s.operation) list.push(t('{procedure}: {minutes} minutes left', { procedure: t(procedureById(s.operation.id).label), minutes: Math.max(1, Math.ceil((s.operation.endsAt - s.t) / 60)) }))
  for (const test of s.pending) list.push(t('{test}: result in {minutes} minutes', { test: t(TESTS[test.id].label), minutes: Math.max(1, Math.ceil((test.at - s.t) / 60)) }))
  return list
})

const tiles = computed(() => {
  const s = sim.value
  if (!s) return []
  const v = s.v, on = s.alarms
  return [
    { id: 'hr' as VitalId, label: 'Heart rate', value: num(v.hr), unit: '/min', alarm: !!s.arrest || !!on.hr_high || !!on.hr_low, note: '' },
    { id: 'bp' as VitalId, label: 'Blood pressure', value: `${num(v.sys)}/${num(v.dia)}`, unit: 'mmHg', alarm: !!s.arrest || !!on.bp || !!on.bp_high, note: '' },
    { id: 'spo2' as VitalId, label: 'Oxygen', value: num(v.spo2), unit: '%', alarm: !!on.spo2, note: '' },
    { id: 'rr' as VitalId, label: 'Breathing rate', value: num(v.rr), unit: '/min', alarm: !!on.rr_low || !!on.rr_high, note: '' },
    { id: 'temp' as VitalId, label: 'Temperature', value: num(v.temp, 1), unit: '°C', alarm: !!on.temp, note: '' },
    { id: 'pain' as VitalId, label: 'Pain', value: num(v.pain), unit: '/10', alarm: !!on.pain, note: '' },
    { id: 'awake' as VitalId, label: 'Consciousness', value: t(avpu(v.awake)), unit: '', alarm: !!on.awake, note: '' },
    { id: 'glucose' as VitalId, label: 'Blood sugar', value: sugarKnown.value ? num(v.glucose, 1) : '—', unit: sugarKnown.value ? 'mmol/L' : '', alarm: !!on.glucose, note: sugarKnown.value ? '' : 'Not measured yet: do a finger-prick test.' },
  ]
})
const reason = computed(() => (sim.value && d.value && whyFor.value ? why(sim.value, whyFor.value, d.value) : null))
const steps = computed(() => (sim.value && d.value && guided.value ? advise(sim.value, d.value) : []))
const history = computed<Sample[]>(() => {
  const s = sim.value
  if (!s) return []
  const v = s.v, end = s.history[s.history.length - 1]
  return end && end.t >= s.t ? s.history.slice() : [...s.history, { t: s.t, hr: v.hr, sys: v.sys, dia: v.dia, spo2: v.spo2, rr: v.rr, temp: v.temp, glucose: v.glucose, pain: v.pain, awake: v.awake }]
})
const marks = computed(() => (sim.value ? sim.value.actions.filter(item => item.kind !== 'test').map(item => ({ t: item.t, label: line(item.label) })) : []))
const log = computed(() => (sim.value ? sim.value.log.slice(-60).reverse() : []))
const banner = computed(() => {
  const s = sim.value
  if (!s) return null
  if (s.dead) return { tone: 'dead', title: 'The patient has died.', text: line(s.dead.cause) }
  if (s.arrest) return { tone: 'arrest', title: 'The heart has stopped.', text: line(s.arrest.cause) }
  if (s.outcome) return { tone: 'safe', title: 'The patient is out of danger.', text: t(def.value.goal) }
  return null
})
const person = computed(() => {
  const s = sim.value
  if (!s) return ''
  const p = s.profile
  return t('{age} years · {sex} · {weight} kg · resting heart rate {hr}', { age: p.age, sex: t(p.sex === 'male' ? 'Male' : 'Female'), weight: num(p.weightKg), hr: p.restingHr })
})
const afterText = computed(() => {
  const next = report.value?.after
  if (!next) return ''
  return next.died ? 'The patient died later.' : next.arrest ? 'The heart stopped later.' : next.events.length ? 'More happened after you left:' : 'Nothing new went wrong: the recovery held.'
})
</script>

<template>
  <section class="sim-game" :class="{ 'sm-still': props.reducedMotion }" :aria-label="$t('Twin simulator')">
    <p v-if="phase !== 'theatre'" class="sm-disclaimer"><AppIcon name="info" :size="18" />{{ $t('A simplified teaching model of the body. The numbers are illustrative: not a dosing guide and not medical advice.') }}</p>

    <!-- ============================================================ INTRO -->
    <div v-if="phase === 'intro'" class="sm-intro">
      <div class="sm-card sm-hero">
        <h2>{{ $t('Treat the twin and watch what happens') }}</h2>
        <p>{{ $t('This is a living model of a patient. Its heart, lungs, blood and sugar react to everything you do, minute by minute. Give a medicine, start a drip or operate, and the assistant explains why each number moved.') }}</p>
        <ol class="sm-how">
          <li>{{ $t('Pick a patient. Each one has something wrong that you have to find.') }}</li>
          <li>{{ $t('Examine and test, then treat: medicines, fluids, oxygen and operations.') }}</li>
          <li>{{ $t('Watch the body react. Time runs fast, and you can pause it.') }}</li>
          <li>{{ $t('Not sure? Try the treatment on a copy of the twin first and compare.') }}</li>
          <li>{{ $t('End the case to see your score and what happens to the patient afterwards.') }}</li>
        </ol>
      </div>

      <div class="sm-cases" role="radiogroup" :aria-label="$t('Choose a patient')">
        <button v-for="item in CASES" :key="item.id" type="button" role="radio" :aria-checked="chosen === item.id" class="sm-card sm-case" :class="{ chosen: chosen === item.id }" @click="chosen = item.id">
          <span class="sm-level">{{ $t('Level {n}', { n: item.level }) }}</span>
          <strong>{{ $t(item.title) }}</strong>
          <span>{{ $t(item.summary) }}</span>
          <span v-if="bestFor(item.id)" class="sm-best"><Trophy :size="15" />{{ $t('Your best: {points} points', { points: bestFor(item.id) }) }}</span>
        </button>
      </div>

      <div class="sm-card sm-setup">
        <h3>{{ $t('How should the assistant help?') }}</h3>
        <div class="segmented sm-segmented" role="radiogroup" :aria-label="$t('Assistant mode')">
          <button type="button" role="radio" :aria-checked="mode === 'guided'" :class="{ chosen: mode === 'guided' }" @click="mode = 'guided'">{{ $t('Guided') }}</button>
          <button type="button" role="radio" :aria-checked="mode === 'exam'" :class="{ chosen: mode === 'exam' }" @click="mode = 'exam'">{{ $t('Exam') }}</button>
        </div>
        <p class="sm-muted">{{ $t(mode === 'guided' ? 'The assistant explains every change, warns you before a dangerous step and suggests what to do next. You can try a treatment on a copy of the twin first.' : 'No advice and no safety net: mistakes harm the patient as they would in real life. Everything is explained in the debrief.') }}</p>

        <h3>{{ $t('Who is the patient?') }}</h3>
        <div class="segmented sm-segmented" role="radiogroup" :aria-label="$t('Who is the patient?')">
          <button type="button" role="radio" :aria-checked="who === 'case'" :class="{ chosen: who === 'case' }" @click="who = 'case'">{{ $t('The patient of the case') }}</button>
          <button type="button" role="radio" :aria-checked="who === 'me'" :class="{ chosen: who === 'me' }" :disabled="!mine" @click="who = 'me'"><Watch :size="15" />{{ $t('My own twin') }}</button>
        </div>
        <p class="sm-muted">{{ $t(who === 'me' ? 'The illness of the case is given to a twin built from your own Apple Health numbers.' : mine ? 'The made-up patient of the case, with average adult numbers.' : 'To use your own twin, connect your Apple Watch below.') }}</p>
        <div class="sm-actions"><button type="button" class="button-primary" @click="begin"><Play :size="17" />{{ $t('Start the case') }}</button></div>
      </div>
    </div>

    <!-- ============================================================ PLAYING -->
    <template v-else-if="phase === 'playing' && sim && body">
      <div class="sm-bar">
        <strong class="sm-title">{{ $t(def.title) }}</strong>
        <span class="sm-chip" :class="`sm-mode-${sim.mode}`">{{ $t(sim.mode === 'guided' ? 'Guided' : 'Exam') }}</span>
        <span class="sm-stat" role="timer" :aria-label="$t('Time since the case started')"><Timer :size="16" />{{ clock(sim.t) }}</span>
        <span class="sm-speed" role="radiogroup" :aria-label="$t('Speed of time')">
          <button type="button" role="radio" :aria-checked="speed === 0" :class="{ chosen: speed === 0 }" :aria-label="$t('Pause')" :title="$t('Pause')" @click="speed = 0"><Pause :size="15" /></button>
          <button v-for="value in SPEEDS" :key="value" type="button" role="radio" :aria-checked="speed === value" :class="{ chosen: speed === value }" :disabled="!!sim.dead" :title="$t('{seconds} seconds of the twin’s time pass every second', { seconds: value })" @click="speed = value">×{{ value }}</button>
        </span>
        <span class="sm-skips">
          <button v-for="item in SKIPS" :key="item.minutes" type="button" class="button-secondary" :disabled="!!sim.dead" :title="$t('Jump ahead. It stops early if something changes.')" @click="skip(item.minutes)"><FastForward :size="14" />{{ $t(item.label) }}</button>
        </span>
        <span class="sm-bar-actions">
          <template v-if="guided">
            <button type="button" class="button-secondary" :title="$t('Remember this moment so you can come back to it')" @click="saveMoment"><Bookmark :size="15" />{{ $t('Save this moment') }}</button>
            <button v-if="saved" type="button" class="button-secondary" :disabled="saved.t === sim.t && !ghost.length" @click="rewind"><Undo2 :size="15" />{{ $t('Go back to {time}', { time: clock(saved.t) }) }}</button>
          </template>
          <button v-else type="button" class="button-secondary" :disabled="!!sim.dead" @click="askHint"><Lightbulb :size="15" />{{ $t('Hint (−{points})', { points: 40 }) }}</button>
          <button type="button" class="button-secondary" :class="{ 'sm-confirm': confirmEnd }" @click="endCase"><Flag :size="15" />{{ $t(confirmEnd ? 'Click again to end the case' : 'End the case') }}</button>
          <button type="button" class="button-secondary" @click="leave"><RotateCcw :size="15" />{{ $t('Leave') }}</button>
        </span>
      </div>
      <p v-if="skipNote" class="sm-note" role="status"><Info :size="15" />{{ skipNote }}</p>
      <div v-if="banner" class="sm-banner" :class="banner.tone" :role="banner.tone === 'safe' ? 'status' : 'alert'">
        <component :is="banner.tone === 'safe' ? CheckCircle2 : Siren" :size="22" />
        <div><strong>{{ $t(banner.title) }}</strong><span>{{ banner.text }}</span></div>
        <button v-if="banner.tone !== 'arrest'" type="button" class="button-primary" @click="endCase">{{ $t('See the debrief') }}</button>
      </div>

      <div class="sm-grid">
        <!-- The patient -->
        <aside class="sm-col sm-left">
          <section class="sm-card sm-patient" :aria-label="$t('Patient record')">
            <h3><UserRound :size="18" />{{ $t(sim.profile.source === 'apple-health' ? 'Your twin' : sim.profile.name) }}</h3>
            <p class="sm-small sm-muted">{{ person }}</p>
            <p v-if="sim.profile.source === 'apple-health'" class="sm-small"><Watch :size="14" /> {{ $t('Built from your Apple Health numbers. The story below is the case you chose.') }}</p>
            <p>{{ $t(def.patient) }}</p>
            <ul><li v-for="entry in def.record" :key="entry" :class="{ 'sm-allergy': entry.startsWith('Allergy') }">{{ $t(entry) }}</li></ul>
            <p class="sm-goal"><strong>{{ $t('Goal') }}:</strong> {{ $t(def.goal) }}</p>
          </section>

          <section class="sm-card sm-bodycard" :aria-label="$t('What you can see')">
            <h3><HeartPulse :size="18" />{{ $t('What you can see') }}</h3>
            <SimBody :view="body" :still="props.reducedMotion || speed === 0" :label="signs.join('. ')" />
            <ul class="sm-chips"><li v-for="sign in signs" :key="sign">{{ sign }}</li></ul>
            <template v-if="sim.known.length">
              <h4>{{ $t('What you have found') }}</h4>
              <ul class="sm-chips sm-found"><li v-for="id in sim.known" :key="id"><CheckCircle2 :size="13" />{{ $t(FINDINGS[id]) }}</li></ul>
            </template>
          </section>

          <section class="sm-card sm-inside" :aria-label="$t('In the body now')">
            <h3><FlaskConical :size="18" />{{ $t('In the body now') }}</h3>
            <ul v-if="inside.length"><li v-for="entry in inside" :key="entry">{{ entry }}</li></ul>
            <p v-else class="sm-muted">{{ $t('Nothing is running or wearing off right now.') }}</p>
          </section>
        </aside>

        <!-- Monitor, trends and actions -->
        <div class="sm-col sm-mid">
          <section class="sm-card sm-monitor" :aria-label="$t('Patient monitor')">
            <dl class="sm-tiles">
              <div v-for="tile in tiles" :key="tile.id" class="sm-tile" :class="{ alarm: tile.alarm, open: whyFor === tile.id }">
                <dt>{{ $t(tile.label) }}<span v-if="tile.alarm" class="sm-alarm-label"><Siren :size="13" />{{ $t('Alarm') }}</span></dt>
                <dd>
                  <span class="sm-value"><strong>{{ tile.value }}</strong><small v-if="tile.unit">{{ tile.unit }}</small></span>
                  <span v-if="tile.note" class="sm-small sm-muted">{{ $t(tile.note) }}</span>
                  <button v-if="guided" type="button" class="sm-link" :aria-expanded="whyFor === tile.id" :aria-label="$t('Why? {vital}', { vital: $t(tile.label) })" @click="whyFor = whyFor === tile.id ? null : tile.id">{{ $t('Why?') }}</button>
                </dd>
              </div>
            </dl>
            <div v-if="liveBpm !== null" class="sm-mine-live">
              <Watch :size="18" /><span>{{ $t('Your own heart right now: {bpm} a minute', { bpm: liveBpm }) }}</span>
              <label class="sm-check"><input v-model="follow" type="checkbox"><span>{{ $t('Let the twin’s resting heart rate follow mine') }}</span></label>
            </div>
            <div v-if="reason" class="sm-why" role="region" :aria-label="$t('Why?')">
              <p><Bot :size="16" /><strong>{{ line(reason.summary) }}</strong></p>
              <ul v-if="reason.rows.length">
                <li v-for="row in reason.rows" :key="row.cause" :class="row.tone"><component :is="row.tone === 'up' ? ArrowUp : ArrowDown" :size="15" /><span>{{ $t(row.cause) }}</span><strong>{{ row.effect }}</strong></li>
              </ul>
              <p v-else class="sm-muted">{{ $t('Nothing is pushing it away from its resting value right now.') }}</p>
              <p class="sm-small sm-muted">{{ $t('These numbers come straight from the body model: each cause and how much it moves this sign.') }}</p>
            </div>
          </section>

          <SimTrends :history="history" :ghost="ghost" :marks="marks" :show-glucose="sugarKnown" :clock="clock" />

          <section class="sm-card sm-do" :aria-label="$t('What do you want to do?')">
            <h3>{{ $t('What do you want to do?') }}</h3>
            <div class="sm-tabs" role="tablist">
              <button v-for="item in TABS" :key="item.id" type="button" role="tab" :aria-selected="tab === item.id" :class="{ chosen: tab === item.id }" @click="tab = item.id; picked = null; feedback = null; preview = null"><component :is="item.icon" :size="16" />{{ $t(item.label) }}</button>
            </div>
            <div class="sm-menu">
              <div v-for="group in menu" :key="group.title" class="sm-menu-group">
                <h4 v-if="group.title">{{ $t(group.title) }}</h4>
                <div class="sm-options">
                  <button v-for="item in group.items" :key="item.choice.id" type="button" class="sm-option" :class="{ chosen: isPicked(item.choice), active: item.active }" :aria-pressed="isPicked(item.choice)" @click="choose(item.choice)">
                    <span>{{ $t(item.label) }}</span><small v-if="item.note">{{ item.note }}</small><small v-if="item.active" class="sm-on">{{ $t('now') }}</small>
                  </button>
                </div>
              </div>
            </div>

            <div v-if="order" class="sm-order">
              <h4>{{ $t(order.title) }}</h4>
              <p>{{ $t(order.what) }}</p>
              <p v-if="order.caution" class="sm-caution"><TriangleAlert :size="15" />{{ $t(order.caution) }}</p>
              <p v-for="fact in order.facts" :key="fact" class="sm-small sm-muted">{{ fact }}</p>
              <div v-if="order.doses.length" class="sm-pick" role="radiogroup" :aria-label="$t('Dose')">
                <span class="sm-pick-label">{{ $t('Dose') }}</span>
                <button v-for="item in order.doses" :key="item.value" type="button" role="radio" :aria-checked="dose === item.value" class="sm-dose" :class="{ chosen: dose === item.value }" @click="dose = item.value; preview = null">{{ item.text }}<small v-if="item.usual">{{ $t('usual') }}</small></button>
              </div>
              <div v-if="order.routes.length > 1" class="sm-pick" role="radiogroup" :aria-label="$t('How it is given')">
                <span class="sm-pick-label">{{ $t('How it is given') }}</span>
                <button v-for="id in order.routes" :key="id" type="button" role="radio" :aria-checked="route === id" class="sm-dose" :class="{ chosen: route === id }" @click="route = id; preview = null">{{ $t(ROUTES[id]) }}</button>
              </div>
              <p v-else-if="order.routes.length === 1" class="sm-small sm-muted">{{ $t('How it is given') }}: {{ $t(ROUTES[order.routes[0]]) }}</p>
              <div class="sm-actions">
                <button type="button" class="button-primary" :disabled="!!sim.dead" @click="doNow"><Play :size="16" />{{ $t('Do it now') }}</button>
                <button v-if="guided && order.testable" type="button" class="button-secondary" :disabled="!!sim.dead" @click="tryFirst"><FlaskConical :size="16" />{{ $t('Try it on the twin first') }}</button>
                <button v-if="order.theatre" type="button" class="button-secondary" @click="openTheatre(order.theatre)"><Scissors :size="16" />{{ $t('Do it by hand in the Operating theatre') }}</button>
              </div>
              <div v-if="feedback" class="sm-feedback" :class="{ refused: !feedback.ok }" role="status">
                <p v-for="(item, i) in feedback.lines" :key="i" :class="{ lead: i === 0 }">{{ line(item) }}</p>
              </div>

              <div v-if="preview" class="sm-preview" role="region" :aria-label="$t('Try it on the twin first')">
                <h4><FlaskConical :size="16" />{{ $t('Tried on a copy: {what}', { what: $t(preview.title) }) }}</h4>
                <p class="sm-small sm-muted">{{ $t('Two copies of the twin were run forward: one with this and one without. Nothing has been done to the patient yet.') }}</p>
                <div class="sm-pick" role="radiogroup" :aria-label="$t('How far ahead')">
                  <span class="sm-pick-label">{{ $t('How far ahead') }}</span>
                  <button v-for="item in HORIZONS" :key="item.minutes" type="button" role="radio" :aria-checked="horizon === item.minutes" class="sm-dose" :class="{ chosen: horizon === item.minutes }" @click="setHorizon(item.minutes)">{{ $t(item.label) }}</button>
                </div>
                <template v-if="preview.result.with.refused">
                  <p class="sm-caution"><TriangleAlert :size="15" />{{ $t('This cannot be done right now:') }}</p>
                  <p v-for="(item, i) in preview.result.with.refused" :key="i">{{ line(item) }}</p>
                </template>
                <template v-else>
                  <div class="sm-table-wrap">
                    <table class="sm-table sm-compare">
                      <thead><tr><th scope="col">{{ $t('Sign') }}</th><th scope="col">{{ $t('Now') }}</th><th scope="col">{{ $t('Without it') }}</th><th scope="col">{{ $t('With it') }}</th></tr></thead>
                      <tbody>
                        <tr v-for="row in previewRows" :key="row.label" :class="{ differs: row.differs }"><th scope="row">{{ $t(row.label) }}</th><td>{{ row.now }}</td><td>{{ row.without }}</td><td>{{ row.with }}<span v-if="row.differs" class="sm-sr"> ({{ $t('different') }})</span></td></tr>
                      </tbody>
                    </table>
                  </div>
                  <p v-if="verdict(preview.result.with)" class="sm-verdict bad"><Siren :size="16" /><strong>{{ $t('With it') }}:</strong> {{ $t(verdict(preview.result.with)) }}</p>
                  <p v-if="verdict(preview.result.without)" class="sm-verdict bad"><Siren :size="16" /><strong>{{ $t('Without it') }}:</strong> {{ $t(verdict(preview.result.without)) }}</p>
                  <div v-if="preview.result.with.events.length" class="sm-events"><strong>{{ $t('What happens with it') }}</strong><ul><li v-for="(item, i) in preview.result.with.events" :key="i">{{ line(item) }}</li></ul></div>
                  <div v-if="preview.result.without.events.length" class="sm-events"><strong>{{ $t('What happens without it') }}</strong><ul><li v-for="(item, i) in preview.result.without.events" :key="i">{{ line(item) }}</li></ul></div>
                </template>
              </div>
            </div>
            <p v-else class="sm-muted">{{ $t('Choose something above to read what it does before you use it.') }}</p>
          </section>
        </div>

        <!-- The assistant -->
        <aside class="sm-col sm-right">
          <section v-if="guided && steps.length" class="sm-card sm-next" :aria-label="$t('Next step')">
            <h3><Lightbulb :size="18" />{{ $t('Next step') }}</h3>
            <p class="lead">{{ line(steps[0].line) }}</p>
            <p>{{ line(steps[0].reason) }}</p>
            <template v-if="steps.length > 1">
              <h4>{{ $t('After that') }}</h4>
              <ul><li v-for="item in steps.slice(1, 4)" :key="item.key">{{ line(item.line) }}</li></ul>
            </template>
          </section>
          <section class="sm-card sm-assistant" :aria-label="$t('Twin assistant')">
            <header><span class="sm-bot"><Bot :size="19" /></span><div><strong>{{ $t('Twin assistant') }}</strong><span class="sm-muted sm-small">{{ $t('Rule-based AI that reads the body model') }}</span></div></header>
            <ol class="sm-log" aria-live="polite">
              <li v-for="event in log" :key="event.id" class="sm-msg" :class="`sm-${event.tone}`">
                <component :is="TONE_ICONS[event.tone]" :size="16" class="sm-msg-icon" aria-hidden="true" />
                <div><span class="sm-msg-time">{{ clock(event.t) }}</span><p v-for="(item, i) in event.lines" :key="i" :class="{ lead: i === 0 }">{{ line(item) }}</p></div>
              </li>
            </ol>
          </section>
        </aside>
      </div>
    </template>

    <!-- ============================================================ OPERATING THEATRE -->
    <template v-else-if="phase === 'theatre' && theatre">
      <p class="sm-note"><Scissors :size="15" />{{ $t('You are operating on the twin by hand. Time is paused. What you do here, and what you forget, will happen to the twin.') }}</p>
      <SurgeryGame :reduced-motion="props.reducedMotion" :linked="theatre" @result="theatreDone" @cancel="theatreCancelled" />
    </template>

    <!-- ============================================================ DEBRIEF -->
    <template v-else-if="phase === 'finished' && sim && report">
      <div class="sm-card sm-debrief">
        <header class="sm-debrief-head">
          <span class="sm-grade" :class="`grade-${report.grade}`" :aria-label="$t('Grade {grade}', { grade: report.grade })">{{ report.grade }}</span>
          <div>
            <h2>{{ $t(report.headline) }}</h2>
            <p class="sm-muted">{{ $t(def.title) }} · {{ $t(sim.mode === 'guided' ? 'Guided' : 'Exam') }}</p>
          </div>
          <div class="sm-final"><strong>{{ $t('{points} points', { points: report.score }) }}</strong><span v-if="newBest" class="sm-best"><Trophy :size="15" />{{ $t('New best!') }}</span></div>
        </header>

        <dl class="sm-stats">
          <div><dt>{{ $t('Time on the case') }}</dt><dd>{{ clock(sim.t) }}</dd></div>
          <div><dt>{{ $t('Minutes in danger') }}</dt><dd>{{ report.dangerMinutes }}</dd></div>
          <div><dt>{{ $t('Minutes in severe pain') }}</dt><dd>{{ report.painMinutes }}</dd></div>
          <div><dt>{{ $t('Hints used') }}</dt><dd>{{ report.hints }}</dd></div>
        </dl>

        <section v-if="sim.dead" class="sm-section sm-bad"><h3><Siren :size="18" />{{ $t('Cause of death') }}</h3><p>{{ line(sim.dead.cause) }}</p></section>

        <section v-if="report.harms.length" class="sm-section sm-bad">
          <h3><TriangleAlert :size="18" />{{ $t('What harmed the patient') }}</h3>
          <ul><li v-for="item in report.harms" :key="item.key"><strong>{{ line(item.text) }}</strong><span class="sm-small sm-muted">{{ $t('At {time}', { time: clock(item.t) }) }}</span></li></ul>
        </section>
        <section v-else-if="report.outcome === 'out_of_danger'" class="sm-section sm-goodbox">
          <h3><CheckCircle2 :size="18" />{{ $t('What went well') }}</h3>
          <p>{{ $t('Nothing you did harmed the patient.') }}</p>
        </section>

        <section v-if="report.damage.length" class="sm-section sm-warnbox">
          <h3>{{ $t('Lasting organ damage') }}</h3>
          <ul><li v-for="item in report.damage" :key="item.organ">{{ $t('{organ}: {percent}% damaged', { organ: $t(item.organ), percent: item.percent }) }}</li></ul>
        </section>

        <section class="sm-section">
          <h3><FastForward :size="18" />{{ $t('What happens next') }}</h3>
          <p>{{ $t('The twin was run forward {hours} hours with nobody treating it.', { hours: report.after.hours }) }}</p>
          <p><strong>{{ $t(afterText) }}</strong></p>
          <ol v-if="report.after.events.length" class="sm-timeline"><li v-for="(item, i) in report.after.events" :key="i"><span class="sm-msg-time">{{ clock(item.t) }}</span>{{ line(item.line) }}</li></ol>
          <p v-if="!report.after.died && !sim.dead" class="sm-small sm-muted">{{ $t('At the end: heart rate {hr}, blood pressure {sys}/{dia}, oxygen {spo2}%, temperature {temp} °C.', { hr: num(report.after.v.hr), sys: num(report.after.v.sys), dia: num(report.after.v.dia), spo2: num(report.after.v.spo2), temp: num(report.after.v.temp, 1) }) }}</p>
        </section>

        <section v-if="report.actions.length" class="sm-section">
          <h3>{{ $t('What you did, and what changed') }}</h3>
          <ol class="sm-timeline">
            <li v-for="(item, i) in report.actions" :key="i"><span class="sm-msg-time">{{ clock(item.t) }}</span><strong>{{ line(item.label) }}</strong>
              <span v-if="item.changes.length" class="sm-small">{{ item.changes.map(line).join(' · ') }}</span>
              <span v-else class="sm-small sm-muted">{{ $t('No clear change in the vital signs yet.') }}</span>
            </li>
          </ol>
        </section>

        <SimTrends :history="history" :ghost="[]" :marks="marks" :show-glucose="sugarKnown" :clock="clock" />

        <section class="sm-section">
          <h3>{{ $t('Score breakdown') }}</h3>
          <table class="sm-table-score">
            <tbody>
              <tr><th scope="row">{{ $t('Starting points') }}</th><td>1000</td></tr>
              <tr v-for="row in report.rows" :key="row.label"><th scope="row">{{ $t(row.label) }}</th><td :class="row.points < 0 ? 'neg' : 'pos'">{{ row.points > 0 ? '+' : '' }}{{ row.points }}</td></tr>
              <tr class="total"><th scope="row">{{ $t('Total') }}</th><td>{{ report.score }}</td></tr>
            </tbody>
          </table>
          <p v-if="sim.dead" class="sm-small sm-muted">{{ $t('When the patient dies, the score cannot be more than 200.') }}</p>
        </section>

        <div class="sm-actions">
          <button type="button" class="button-primary" @click="begin"><RotateCcw :size="17" />{{ $t('Play again') }}</button>
          <button type="button" class="button-secondary" @click="leave">{{ $t('Choose another patient') }}</button>
        </div>
        <p class="sm-muted sm-small">{{ $t('The body model is simplified for learning. Real patients differ, and real doses are decided by a clinician.') }}</p>
      </div>
    </template>

    <WatchPanel v-show="phase === 'intro'" :base="caseById('healthy').profile" :still="props.reducedMotion" @profile="setMine" @live="setLive" />
  </section>
</template>
