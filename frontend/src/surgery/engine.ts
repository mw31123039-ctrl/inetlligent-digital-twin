/**
 * Rules engine for the "Operating theatre" game: a pure state machine (no timers, no randomness, no DOM).
 * The "AI theatre assistant" is rule-based: it reads the procedure's prerequisites, safety flags and risks to
 * block unsafe actions (guided mode), point to the next step when the player forgets, answer simple questions
 * by matching words against the steps, and write the debrief. Every visible text is English and is translated
 * by the screen through src/i18n.
 */
import { COMPLICATIONS, TOOLS, procedureById, type Choice, type ComplicationId, type Procedure, type Scene, type Step, type ToolId, type Zone } from './procedures'

export type Mode = 'guided' | 'exam'
export type Outcome = 'done' | 'wrong' | 'missed'
export type Tone = 'stop' | 'warn' | 'hint' | 'good' | 'info' | 'alarm'
/** English text with {placeholders}; each parameter value is English too and is translated separately. */
export interface Line { text: string; params?: Record<string, string> }
export interface Message { id: number; at: number; tone: Tone; stepId?: string; lines: Line[] }
export type ScoreKind = 'stopped' | 'order' | 'missed_critical' | 'missed' | 'wrong_choice' | 'wrong_site' | 'wrong_tool' | 'hint' | 'complication' | 'time_bonus'
export interface ScoreEvent { kind: ScoreKind; points: number; at: number; stepId?: string; complication?: ComplicationId }
export interface LogEntry { stepId: string; outcome: Outcome; at: number; because?: string; choice?: string }

export interface GameState {
  procedure: Procedure['id']
  mode: Mode
  startedAt: number
  finishedAt: number | null
  outcomes: Record<string, Outcome>
  log: LogEntry[]
  events: ScoreEvent[]
  /** `step` is the number of log entries when it happened (vital signs recover a few steps later). */
  complications: { id: ComplicationId; at: number; step: number; by: string }[]
  messages: Message[]
  tool: ToolId | null
  pendingChoice: string | null
  /** One-time notices already shown (phase reminders, tool warnings, penalised blocks). */
  shown: string[]
  nudgedAt: number
  lastActionAt: number
  nextId: number
}

export type Action =
  | { type: 'check'; stepId: string; now: number }
  | { type: 'open'; stepId: string; now: number }
  | { type: 'choose'; stepId: string; choiceId: string; now: number }
  | { type: 'cancel'; now: number }
  | { type: 'tool'; tool: ToolId | null; now: number }
  | { type: 'use'; zone: string; now: number }
  | { type: 'hint'; now: number }
  | { type: 'nudge'; now: number }
  | { type: 'ask'; text: string; now: number }
  | { type: 'finish'; now: number }

export const POINTS = {
  start: 1000,
  stopped: 50, order: 10,
  missedCritical: 100, missed: 40,
  wrongChoiceGuided: 30, wrongChoiceCritical: 100, wrongChoice: 40,
  wrongSiteGuided: 50, wrongSite: 100,
  wrongTool: 10,
  hintGuided: 15, hintExam: 40,
  timeBonus: 200,
} as const

export const NUDGE_AFTER_MS = 25_000

const toolLabel = (id: ToolId) => TOOLS.find(tool => tool.id === id)!.label
export const stepOf = (proc: Procedure, id: string) => proc.steps.find(step => step.id === id)!
export const phaseOf = (proc: Procedure, id: string) => proc.phases.find(phase => phase.id === id)!
export const isDone = (state: GameState, id: string) => state.outcomes[id] === 'done' || state.outcomes[id] === 'wrong'
export const isClosed = (state: GameState, id: string) => id in state.outcomes
const zoneOf = (proc: Procedure, id: string) => proc.zones.find(zone => zone.id === id)

export function start(procedure: Procedure['id'], mode: Mode, now: number): GameState {
  const state: GameState = { procedure, mode, startedAt: now, finishedAt: null, outcomes: {}, log: [], events: [], complications: [], messages: [], tool: null, pendingChoice: null, shown: [], nudgedAt: 0, lastActionAt: now, nextId: 1 }
  say(state, now, 'info', mode === 'guided'
    ? [{ text: 'I am your theatre assistant.' }, { text: 'I watch every step. If something is unsafe I will stop you and explain why. If you forget what comes next, press Hint or ask me.' }, { text: 'Read the patient record first.' }]
    : [{ text: 'Exam mode.' }, { text: 'I will stay quiet unless something goes wrong, and explain everything at the end. Hints cost more.' }, { text: 'Read the patient record first.' }])
  return state
}

function say(state: GameState, now: number, tone: Tone, lines: Line[], stepId?: string) {
  state.messages.push({ id: state.nextId++, at: now, tone, stepId, lines })
  if (state.messages.length > 60) state.messages.splice(0, state.messages.length - 60)
}
function charge(state: GameState, kind: ScoreKind, points: number, now: number, extra: Partial<ScoreEvent> = {}) {
  state.events.push({ kind, points, at: now, ...extra })
}
function once(state: GameState, key: string) {
  if (state.shown.includes(key)) return false
  state.shown.push(key)
  return true
}

/** Unfinished prerequisites of a step, including their own prerequisites, in procedure order. */
export function missingFor(proc: Procedure, state: GameState, step: Step): Step[] {
  const found = new Set<string>()
  const visit = (id: string) => {
    for (const need of stepOf(proc, id).after ?? []) {
      if (isClosed(state, need) || found.has(need)) continue
      found.add(need)
      visit(need)
    }
  }
  visit(step.id)
  return proc.steps.filter(candidate => found.has(candidate.id))
}
const ready = (state: GameState, step: Step) => !isClosed(state, step.id) && (step.after ?? []).every(id => isClosed(state, id))
/** The step the assistant recommends next: the first unfinished step whose prerequisites are complete. */
export const nextStep = (proc: Procedure, state: GameState) => proc.steps.find(step => ready(state, step)) ?? proc.steps.find(step => !isClosed(state, step.id))
const firstReady = (state: GameState, steps: Step[]) => steps.find(step => ready(state, step)) ?? steps[0]

export function sceneOf(proc: Procedure, state: GameState): Scene {
  return proc.inside && isDone(state, proc.inside.from) && !isDone(state, proc.inside.until) ? 'inside' : proc.scene
}
export function visibleZones(proc: Procedure, state: GameState): Zone[] {
  const scene = sceneOf(proc, state)
  return proc.zones.filter(zone => zone.scene === scene && (!zone.after || isDone(state, zone.after)) && (!zone.until || !isDone(state, zone.until)))
}
function zoneChain(proc: Procedure, id: string) {
  const chain: string[] = []
  for (let zone = zoneOf(proc, id); zone && !chain.includes(zone.id); zone = zone.parent ? zoneOf(proc, zone.parent) : undefined) chain.push(zone.id)
  return chain
}

export function howTo(proc: Procedure, step: Step): Line {
  const phase = phaseOf(proc, step.phase).label
  if (step.action.type === 'tool') return { text: 'Pick the {tool} and use it on the {zone}.', params: { tool: toolLabel(step.action.tool), zone: zoneOf(proc, step.action.zone)!.label } }
  if (step.action.type === 'choice') return { text: 'Open it on the {phase} checklist and choose an answer.', params: { phase } }
  return { text: 'Tick it on the {phase} checklist.', params: { phase } }
}

function complicate(state: GameState, id: ComplicationId, by: string, now: number) {
  if (state.complications.some(item => item.id === id)) return
  state.complications.push({ id, at: now, step: state.log.length, by })
  charge(state, 'complication', -COMPLICATIONS[id].points, now, { complication: id, stepId: by })
  say(state, now, 'alarm', [{ text: 'Complication: {name}', params: { name: COMPLICATIONS[id].label } }, { text: COMPLICATIONS[id].text }], by)
}

/** Guided mode stops a step whose prerequisites are missing. Returns true when the step was blocked. */
function guard(proc: Procedure, state: GameState, step: Step, now: number): boolean {
  const missing = missingFor(proc, state, step)
  if (!missing.length || state.mode !== 'guided') return false
  const target = firstReady(state, missing)
  const critical = missing.some(item => item.critical)
  if (once(state, `block:${step.id}>${target.id}`)) charge(state, critical ? 'stopped' : 'order', -(critical ? POINTS.stopped : POINTS.order), now, { stepId: step.id })
  say(state, now, critical ? 'stop' : 'warn', [
    { text: critical ? 'Stop. First: {step}' : 'Not yet. First: {step}', params: { step: target.label } },
    { text: target.why },
    howTo(proc, target),
  ], target.id)
  return true
}

function perform(proc: Procedure, state: GameState, step: Step, now: number, choice?: Choice) {
  if (guard(proc, state, step, now)) return
  if (choice && !choice.correct && state.mode === 'guided') {
    charge(state, 'wrong_choice', -POINTS.wrongChoiceGuided, now, { stepId: step.id })
    say(state, now, 'warn', [{ text: choice.feedback }, { text: 'Try again.' }], step.id)
    return
  }
  // Exam mode: the moment for any unfinished prerequisite has passed.
  for (const missed of missingFor(proc, state, step)) {
    state.outcomes[missed.id] = 'missed'
    state.log.push({ stepId: missed.id, outcome: 'missed', at: now, because: step.id })
    charge(state, missed.critical ? 'missed_critical' : 'missed', -(missed.critical ? POINTS.missedCritical : POINTS.missed), now, { stepId: missed.id })
  }
  const wrong = !!choice && !choice.correct
  state.outcomes[step.id] = wrong ? 'wrong' : 'done'
  state.log.push({ stepId: step.id, outcome: state.outcomes[step.id], at: now, choice: choice?.id })
  state.pendingChoice = null
  if (wrong) {
    charge(state, 'wrong_choice', -(step.critical ? POINTS.wrongChoiceCritical : POINTS.wrongChoice), now, { stepId: step.id })
    if (choice!.complication) complicate(state, choice!.complication, step.id, now)
  } else if (choice && state.mode === 'guided') say(state, now, 'good', [{ text: choice.feedback }], step.id)
  for (const risk of step.risks ?? []) if (!isDone(state, risk.missing)) complicate(state, risk.complication, step.id, now)
  if (state.mode === 'guided') {
    const phase = phaseOf(proc, step.phase)
    if (proc.steps.filter(item => item.phase === phase.id).every(item => isClosed(state, item.id)) && once(state, `phase:${phase.id}`)) {
      const following = proc.phases[proc.phases.indexOf(phase) + 1]
      say(state, now, 'good', [{ text: '{phase} complete.', params: { phase: phase.label } }, ...(following && proc.steps.some(item => item.phase === following.id && !isClosed(state, item.id)) ? [{ text: 'Next: {phase} ({when}).', params: { phase: following.label, when: following.when } }] : [])])
    }
    for (const earlier of proc.phases.slice(0, proc.phases.indexOf(phase))) {
      const left = proc.steps.filter(item => item.phase === earlier.id && !isClosed(state, item.id))
      const example = left.find(item => ready(state, item))
      if (example && once(state, `remind:${earlier.id}`)) {
        say(state, now, 'hint', [{ text: 'Don’t forget: {phase} still has {count} steps to do, such as: {step}', params: { phase: earlier.label, count: String(left.length), step: example.label } }, { text: example.why }], example.id)
      }
    }
  }
  if (proc.steps.every(item => isClosed(state, item.id))) finish(proc, state, now)
}

function finish(proc: Procedure, state: GameState, now: number) {
  if (state.finishedAt !== null) return
  const left = proc.steps.filter(step => !isClosed(state, step.id))
  if (left.length && state.mode === 'guided') {
    const target = firstReady(state, left)
    say(state, now, 'warn', [{ text: 'You haven’t finished: {step}', params: { step: target.label } }, { text: target.why }, howTo(proc, target)], target.id)
    return
  }
  for (const step of left) {
    state.outcomes[step.id] = 'missed'
    state.log.push({ stepId: step.id, outcome: 'missed', at: now, because: 'finish' })
    charge(state, step.critical ? 'missed_critical' : 'missed', -(step.critical ? POINTS.missedCritical : POINTS.missed), now, { stepId: step.id })
  }
  state.finishedAt = now
  state.tool = null
  state.pendingChoice = null
  const bonus = timeBonus(proc, state)
  if (bonus > 0) charge(state, 'time_bonus', bonus, now)
  say(state, now, 'good', [{ text: 'Operation finished. Here is my debrief.' }])
}

/** Up to 200 points for a complete operation (nothing missed) within the par time, falling to 0 at three times par. */
export function timeBonus(proc: Procedure, state: GameState) {
  if (state.finishedAt === null || Object.values(state.outcomes).includes('missed')) return 0
  const seconds = (state.finishedAt - state.startedAt) / 1000
  if (seconds <= proc.parSeconds) return POINTS.timeBonus
  return Math.max(0, Math.round(POINTS.timeBonus * (1 - (seconds - proc.parSeconds) / (2 * proc.parSeconds))))
}

function hint(proc: Procedure, state: GameState, now: number, free = false) {
  const next = nextStep(proc, state)
  if (!next) return
  if (!free) charge(state, 'hint', -(state.mode === 'guided' ? POINTS.hintGuided : POINTS.hintExam), now, { stepId: next.id })
  say(state, now, 'hint', [{ text: 'Next: {step}', params: { step: next.label } }, howTo(proc, next), { text: next.why }], next.id)
}

const STOP = new Set(['the', 'and', 'for', 'what', 'why', 'how', 'should', 'does', 'this', 'that', 'with', 'when', 'from', 'have', 'are', 'you', 'can', 'need', 'about', 'there', 'which', 'who', 'its', 'into', 'use', 'used', 'did', 'was', 'were', 'his', 'her', 'patient', 'step', 'لماذا', 'ماذا', 'كيف', 'هل', 'هذا', 'هذه', 'على', 'إلى', 'الى', 'التي', 'الذي', 'بۆچی', 'چۆن', 'چی', 'ئایا', 'ئەم', 'ئەو', 'بۆ', 'لە'])
const NEXT = /\b(next|now what|what now|forgot|forget|stuck|help me|what do i do)\b|التالي|الخطوة القادمة|نسيت|ساعدني|ماذا أفعل|ماذا افعل|دواتر|هەنگاوی داهاتوو|بیرم چوو|یارمەتیم بدە|چی بکەم/i
const ALLERGY = /allerg|حساسي|ئەلێرژی|هەستیاری/i
function words(text: string) {
  return text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .map(word => word.replace(/^(وال|بال|فال|كال|ال)(?=\p{L}{3})/u, ''))
    .filter(word => word.length >= 3 && !STOP.has(word))
}
const stem = (a: string, b: string) => { const n = Math.min(5, a.length, b.length); return n >= 3 && a.slice(0, n) === b.slice(0, n) && Math.abs(a.length - b.length) <= 4 }

/** Rule-based answer: "what next" asks for a hint; otherwise the step whose words best match the question. */
function ask(proc: Procedure, state: GameState, question: string, now: number, translate: (english: string) => string) {
  say(state, now, 'info', [{ text: '“{question}”', params: { question: question.trim().slice(0, 140) } }])
  if (NEXT.test(question)) return hint(proc, state, now)
  if (ALLERGY.test(question)) {
    const lines = proc.record.filter(line => ALLERGY.test(line))
    say(state, now, 'info', lines.length ? [{ text: 'The record says:' }, ...lines.map(text => ({ text }))] : [{ text: 'No allergy is recorded.' }])
    return
  }
  const asked = words(question)
  let best: { step: Step; score: number } | null = null
  for (const step of proc.steps) {
    const label = [step.label, translate(step.label)]
    const extra = [step.why, translate(step.why)]
    if (step.action.type === 'tool') { const tool = toolLabel(step.action.tool); label.push(tool, translate(tool)) }
    const labelWords = words(label.join(' '))
    const extraWords = words(extra.join(' '))
    let score = 0
    for (const word of new Set(asked)) score += labelWords.some(other => stem(word, other)) ? 2 : extraWords.some(other => stem(word, other)) ? 1 : 0
    if (score > (best?.score ?? 0)) best = { step, score }
  }
  if (!best || best.score < 2) {
    say(state, now, 'info', [{ text: 'I can answer questions about this operation’s steps, tools and the patient record.' }, { text: 'Try “what is next?” or “why count the swabs?”' }])
    return
  }
  const { step } = best
  const status = state.outcomes[step.id]
  say(state, now, 'info', [
    { text: step.label },
    { text: step.why },
    { text: status === 'done' ? 'Status: done.' : status === 'wrong' ? 'Status: done, but with the wrong choice.' : status === 'missed' ? 'Status: missed.' : 'Status: not done yet.' },
    ...(status ? [] : [howTo(proc, step)]),
  ], step.id)
}

/** Apply one player action. Returns a new state; the old one is not changed. */
export function act(input: GameState, action: Action, translate: (english: string) => string = text => text): GameState {
  // A JSON copy (the state is plain data) also works when the caller passes a reactive proxy.
  const state: GameState = JSON.parse(JSON.stringify(input))
  const proc = procedureById(state.procedure)
  const now = action.now
  if (state.finishedAt !== null) return state
  if (action.type !== 'nudge') state.lastActionAt = now
  switch (action.type) {
    case 'check': {
      const step = stepOf(proc, action.stepId)
      if (!step || step.action.type !== 'check') break
      if (isClosed(state, step.id)) { say(state, now, 'info', [{ text: state.outcomes[step.id] === 'missed' ? 'Too late: the moment for this step has passed.' : 'Already done.' }], step.id); break }
      perform(proc, state, step, now)
      break
    }
    case 'open': {
      const step = stepOf(proc, action.stepId)
      if (!step || step.action.type !== 'choice' || isClosed(state, step.id)) break
      if (!guard(proc, state, step, now)) state.pendingChoice = step.id
      break
    }
    case 'choose': {
      const step = stepOf(proc, action.stepId)
      if (!step || step.action.type !== 'choice' || isClosed(state, step.id) || state.pendingChoice !== step.id) break
      const choice = step.action.choices.find(item => item.id === action.choiceId)
      if (choice) perform(proc, state, step, now, choice)
      break
    }
    case 'cancel': state.pendingChoice = null; break
    case 'tool': {
      state.tool = action.tool
      if (!action.tool || state.mode !== 'guided') break
      const uses = proc.steps.filter(step => step.action.type === 'tool' && step.action.tool === action.tool && !isClosed(state, step.id))
      if (!uses.length) {
        if (once(state, `unused:${action.tool}`)) say(state, now, 'info', [{ text: 'The {tool} is not needed for the rest of this operation.', params: { tool: toolLabel(action.tool) } }])
      } else if (!uses.some(step => ready(state, step))) {
        const missing = missingFor(proc, state, uses[0])
        const target = firstReady(state, missing)
        if (missing.some(item => item.critical) && once(state, `tool:${action.tool}>${target.id}`)) {
          say(state, now, 'hint', [{ text: 'Before you use the {tool}: {step}', params: { tool: toolLabel(action.tool), step: target.label } }, { text: target.why }], target.id)
        }
      }
      break
    }
    case 'use': {
      if (!visibleZones(proc, state).some(zone => zone.id === action.zone)) break
      if (!state.tool) { say(state, now, 'info', [{ text: 'Pick a tool from the tray first.' }]); break }
      if (proc.wrongSite && action.zone === proc.wrongSite.zone && (state.tool === 'marker' || state.tool === 'scalpel')) {
        const points = state.mode === 'guided' ? POINTS.wrongSiteGuided : POINTS.wrongSite
        charge(state, 'wrong_site', -points, now)
        say(state, now, 'stop', [{ text: proc.wrongSite.message }, { text: 'Check the site mark and the consent form before every cut.' }])
        break
      }
      const chain = zoneChain(proc, action.zone)
      const matches = proc.steps.filter(step => step.action.type === 'tool' && step.action.tool === state.tool && chain.includes(step.action.zone))
      const step = matches.find(item => !isClosed(state, item.id))
      if (step) { perform(proc, state, step, now); break }
      if (matches.length) { say(state, now, 'info', [{ text: matches.some(item => state.outcomes[item.id] === 'missed') ? 'Too late: the moment for this step has passed.' : 'Already done.' }]); break }
      charge(state, 'wrong_tool', -POINTS.wrongTool, now)
      say(state, now, 'warn', [{ text: 'The {tool} is not needed on the {zone}.', params: { tool: toolLabel(state.tool), zone: zoneOf(proc, action.zone)!.label } }, ...(state.mode === 'guided' ? [{ text: 'Press Hint if you are not sure what comes next.' }] : [])])
      break
    }
    case 'hint': hint(proc, state, now); break
    case 'nudge': {
      if (state.mode !== 'guided' || state.nudgedAt === state.log.length + 1 || now - state.lastActionAt < NUDGE_AFTER_MS) break
      state.nudgedAt = state.log.length + 1
      const next = nextStep(proc, state)
      if (!next) break
      const phase = phaseOf(proc, next.phase)
      const left = proc.steps.filter(step => step.phase === phase.id && !isClosed(state, step.id)).length
      say(state, now, 'hint', [{ text: 'Still on {phase}: {count} steps left.', params: { phase: phase.label, count: String(left) } }, { text: 'Press Hint if you are stuck.' }])
      break
    }
    case 'ask': if (action.text.trim()) ask(proc, state, action.text, now, translate); break
    case 'finish': finish(proc, state, now); break
  }
  return state
}

export interface Vitals { connected: boolean; hr: number; sys: number; dia: number; spo2: number; alarm: boolean }
/** Vital signs follow the story: fever before anaesthesia, calm after, and complications make them worse. */
export function vitals(proc: Procedure, state: GameState): Vitals | null {
  if (!proc.monitor) return null
  let v = isDone(state, 'a-induce') ? { hr: 82, sys: 114, dia: 70, spo2: 99 } : { hr: 98, sys: 126, dia: 80, spo2: 98 }
  const worse = (next: Partial<typeof v>) => { v = { hr: Math.max(v.hr, next.hr ?? 0), sys: Math.min(v.sys, next.sys ?? 999), dia: Math.min(v.dia, next.dia ?? 999), spo2: Math.min(v.spo2, next.spo2 ?? 100) } }
  if (isDone(state, 'a-incision') && !isDone(state, 'a-induce')) v = { hr: 146, sys: 168, dia: 102, spo2: 96 }
  for (const item of state.complications) {
    const since = state.log.length - item.step
    if (item.id === 'bleeding') worse(isDone(state, 'a-haemostasis') ? { hr: 104, sys: 102, dia: 62 } : { hr: 128, sys: 84, dia: 50 })
    if (item.id === 'allergy_reaction') worse(since < 3 ? { hr: 136, sys: 76, dia: 42, spo2: 90 } : { hr: 108, sys: 98, dia: 58, spo2: 96 })
    if (item.id === 'late_bleeding') worse({ hr: 118, sys: 92, dia: 56 })
  }
  return { connected: isDone(state, proc.monitor), ...v, alarm: v.hr > 120 || v.sys < 90 || v.spo2 < 94 }
}

export const score = (state: GameState) => Math.max(0, POINTS.start + state.events.reduce((sum, event) => sum + event.points, 0))

export type Grade = 'A' | 'B' | 'C' | 'D'
/** A needs 1000+ points with no complication and no safety step missed; a complication caps the grade at C, a missed safety step at B. */
export function grade(proc: Procedure, state: GameState): Grade {
  const points = score(state)
  const cap: Grade = state.complications.length ? 'C' : proc.steps.some(step => step.critical && state.outcomes[step.id] !== 'done') ? 'B' : 'A'
  const raw: Grade = points >= 1000 ? 'A' : points >= 800 ? 'B' : points >= 550 ? 'C' : 'D'
  return raw > cap ? raw : cap
}

export interface Debrief {
  score: number
  grade: Grade
  seconds: number
  timeBonus: number
  safety: { done: number; total: number }
  done: number
  missed: { step: Step; because?: string }[]
  wrong: Step[]
  complications: { id: ComplicationId; by: Step }[]
  hints: number
  stops: number
  totals: Partial<Record<ScoreKind, number>>
}
export function debrief(proc: Procedure, state: GameState): Debrief {
  const totals: Partial<Record<ScoreKind, number>> = {}
  for (const event of state.events) totals[event.kind] = (totals[event.kind] ?? 0) + event.points
  const critical = proc.steps.filter(step => step.critical)
  return {
    score: score(state),
    grade: grade(proc, state),
    seconds: Math.round(((state.finishedAt ?? state.lastActionAt) - state.startedAt) / 1000),
    timeBonus: totals.time_bonus ?? 0,
    safety: { done: critical.filter(step => state.outcomes[step.id] === 'done').length, total: critical.length },
    done: proc.steps.filter(step => state.outcomes[step.id] === 'done').length,
    missed: state.log.filter(entry => entry.outcome === 'missed').map(entry => ({ step: stepOf(proc, entry.stepId), because: entry.because })),
    wrong: proc.steps.filter(step => state.outcomes[step.id] === 'wrong'),
    complications: state.complications.map(item => ({ id: item.id, by: stepOf(proc, item.by) })),
    hints: state.events.filter(event => event.kind === 'hint').length,
    stops: state.events.filter(event => event.kind === 'stopped' || event.kind === 'order' || event.kind === 'wrong_site').length,
    totals,
  }
}

const BEST_KEY = 'humantwin.surgery.best.v1'
export function loadBest(): Record<string, number> {
  try { const value = JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}'); return value && typeof value === 'object' ? value : {} } catch { return {} }
}
export function saveBest(key: string, points: number) {
  const best = loadBest()
  if (points <= (best[key] ?? -1)) return false
  best[key] = points
  try { localStorage.setItem(BEST_KEY, JSON.stringify(best)) } catch { /* storage blocked */ }
  return true
}
