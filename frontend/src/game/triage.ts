/**
 * "Beat the Triage": rounds, scoring and the local list of phrases that stumped the AI.
 * Content comes from contracts/game/triage-game.v1.json (built by ai-service/scripts/build-triage-game.py from the
 * real clinical engine). Nothing here trains a model or leaves the browser.
 */
import content from '../../../contracts/game/triage-game.v1.json'
import { recogniseSymptoms, symptomEntries, symptomsVersion, type Recognised } from './recognise'

export type Level = 'routine' | 'soon' | 'same_day' | 'emergency'
export type StoryLang = 'en' | 'ar' | 'ckb'
export type Verdict = 'perfect' | 'safe' | 'over' | 'missed'
export const LEVELS: Level[] = ['routine', 'soon', 'same_day', 'emergency']
type Localised = Record<StoryLang, string>

export interface GameStory {
  text: string
  found: Recognised[]
  ai: { level: Level; engine_level: string; rule_ids: string[]; reasons: string[]; pathway_label: string; explanations: string[]; questions: number; flagged_from_story: boolean }
}
export interface GameCase {
  id: string; anatomy: string; region: string; anatomy_label: Localised
  answer: { best: Level; min: Level; max: Level; basis: string; rule_ids: string[]; explanation: Localised | null; pathway: Localised | null }
  stories: Partial<Record<StoryLang, GameStory>>
}
export interface Round { item: GameCase; lang: StoryLang; story: GameStory }

export const game = content as unknown as { version: string; engine_version: string; knowledge_version: string; status: string; cases: GameCase[] }

const rank = (level: Level) => LEVELS.indexOf(level)

export function judge(answer: GameCase['answer'], level: Level): Verdict {
  if (level === answer.best) return 'perfect'
  if (rank(level) < rank(answer.min)) return 'missed'
  if (rank(level) > rank(answer.max)) return 'over'
  return 'safe'
}

/** A miss is dangerous when the story needed same-day or emergency care. */
export const dangerousMiss = (answer: GameCase['answer'], level: Level) => judge(answer, level) === 'missed' && rank(answer.min) >= rank('same_day')

/** Perfect 100 (+ up to 50 for speed, + 10 per streak step up to 50), safe 60, over-cautious 20, missed 0. */
export function points(verdict: Verdict, seconds: number, streak = 0) {
  if (verdict === 'perfect') return 100 + Math.round(Math.max(0, Math.min(50, (20 - seconds) * (50 / 15)))) + Math.min(5, Math.max(0, streak - 1)) * 10
  return verdict === 'safe' ? 60 : verdict === 'over' ? 20 : 0
}

function shuffle<T>(items: T[], random: () => number) {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]] }
  return out
}

/** Distinct cases with a mix of urgency levels; stories in the player's language first, then English. */
export function pickRounds(lang: StoryLang, count = 10, random: () => number = Math.random): Round[] {
  const rounds = (preferred: StoryLang) => game.cases.flatMap(item => item.stories[preferred] ? [{ item, lang: preferred, story: item.stories[preferred]! }] : [])
  const own = lang === 'en' ? [] : shuffle(rounds(lang), random)
  const taken = new Set(own.map(r => r.item.id))
  const pool = [...own, ...shuffle(rounds('en').filter(r => !taken.has(r.item.id)), random)]
  const buckets = LEVELS.map(level => pool.filter(r => r.item.answer.best === level))
  const picked: Round[] = []
  for (let pass = 0; picked.length < Math.min(count, pool.length); pass++) {
    for (const bucket of shuffle(buckets, random)) if (bucket[pass] && picked.length < count) picked.push(bucket[pass])
  }
  return shuffle(picked, random)
}

export interface ScoreLine { verdict: Verdict; points: number; dangerous: boolean }
export function summarise(lines: ScoreLine[]) {
  return {
    points: lines.reduce((sum, line) => sum + line.points, 0),
    correct: lines.filter(line => line.verdict === 'perfect' || line.verdict === 'safe').length,
    perfect: lines.filter(line => line.verdict === 'perfect').length,
    dangerous: lines.filter(line => line.dangerous).length,
    over: lines.filter(line => line.verdict === 'over').length,
  }
}

// ------------------------------------------------------------------ "Stump the AI"
export const stumpTargets = symptomEntries.filter(entry => entry.kind === 'symptom' && entry.id !== 'screen_use')

export type PhraseResult = { kind: 'understood'; matches: Recognised[]; others: Recognised[] } | { kind: 'negated'; matches: Recognised[] }
  | { kind: 'gap'; others: Recognised[] } | { kind: 'too-short' }

export function checkPhrase(text: string, target: string): PhraseResult {
  const trimmed = text.trim()
  if (trimmed.length < 6 || trimmed.split(/\s+/u).length < 2) return { kind: 'too-short' }
  const found = recogniseSymptoms(trimmed)
  const matches = found.filter(f => f.id === target)
  const others = found.filter(f => f.id !== target)
  if (matches.some(f => f.status !== 'absent')) return { kind: 'understood', matches: matches.filter(f => f.status !== 'absent'), others }
  if (matches.length) return { kind: 'negated', matches }
  return { kind: 'gap', others }
}

export interface Gap { text: string; target: string; at: string; symptoms_version: string }
const GAPS_KEY = 'humantwin.game.gaps.v1'
const MAX_GAPS = 200

export function loadGaps(storage: Storage | undefined): Gap[] {
  try { const value = JSON.parse(storage?.getItem(GAPS_KEY) ?? '[]'); return Array.isArray(value) ? value.filter(g => g && typeof g.text === 'string' && typeof g.target === 'string').slice(0, MAX_GAPS) : [] } catch { return [] }
}
export function saveGap(storage: Storage | undefined, gaps: Gap[], text: string, target: string, now = new Date()): Gap[] {
  const clean = text.trim().slice(0, 300)
  if (gaps.some(g => g.text === clean && g.target === target)) return gaps
  const next = [{ text: clean, target, at: now.toISOString(), symptoms_version: symptomsVersion }, ...gaps].slice(0, MAX_GAPS)
  try { storage?.setItem(GAPS_KEY, JSON.stringify(next)) } catch { /* storage full or blocked: keep for this session */ }
  return next
}
export function clearGaps(storage: Storage | undefined) { try { storage?.removeItem(GAPS_KEY) } catch { /* blocked */ } }

/** Export format for a developer: unreviewed phrases to triage before any become test cases or lexicon entries. */
export function gapsExport(gaps: Gap[]) {
  return {
    schema_version: 'humantwin-recognition-gaps-v1',
    review_status: 'unreviewed player phrases: a person must check each one before it is added to tests or the lexicon',
    symptoms_version: symptomsVersion,
    phrases: gaps.map(g => ({ text: g.text, expected_symptom: g.target, recorded_at: g.at, symptoms_version: g.symptoms_version })),
  }
}

const BEST_KEY = 'humantwin.game.best.v1'
export function loadBest(storage: Storage | undefined) { try { return Number(storage?.getItem(BEST_KEY)) || 0 } catch { return 0 } }
export function saveBest(storage: Storage | undefined, value: number) { try { storage?.setItem(BEST_KEY, String(value)) } catch { /* blocked */ } }
