/**
 * Browser port of the clinical engine's symptom recognition (ai-service/app/clinical/text.py and extract.py, symptom
 * part only), driven by the same contract: contracts/clinical/symptoms.v1.json. Used by the "Stump the AI" game mode,
 * so a player can see at once whether the knowledge base understands their wording. Parity with Python is checked
 * against the spans the real engine recorded in contracts/game/triage-game.v1.json (tests/game.test.ts).
 */
import contract from '../../../contracts/clinical/symptoms.v1.json'

export interface Recognised { id: string; status: 'present' | 'absent' | 'uncertain'; temporal: 'current' | 'past'; start: number; end: number }
type Lang = 'en' | 'ar' | 'ckb'
interface SymptomEntry { id: string; label: Record<Lang, string>; kind: string; group: string; terms: Partial<Record<Lang, string[]>> }

// ه also stands for Arabic ة typed without its dots and for Sorani ە typed on an Arabic keyboard (as in text.py).
const MAP: Record<string, string> = {
  'ي': 'ی', 'ى': 'ی', 'ك': 'ک', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ة': 'ه', 'ە': 'ه', 'ۀ': 'ه', 'ھ': 'ه',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '’': "'", '‘': "'", '`': "'", '“': '"', '”': '"', '–': '-', '—': '-',
}
const isDropped = (ch: string) => /[ـ‌‍‎‏ً-ْٰ]/u.test(ch)
const isSpace = (ch: string) => /[ \t  ]/u.test(ch)  // a run of these becomes one space
const mapChar = (ch: string) => MAP[ch] ?? ch
const WORD = String.raw`[\p{L}\p{N}_]`
// Python's \b is Unicode-aware; JavaScript's is ASCII-only even with the u flag, so it is spelled out.
const BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`

function normalisePattern(pattern: string) {
  return [...pattern.normalize('NFC')].filter(ch => !isDropped(ch)).map(mapChar).join('')
}

export function compilePattern(pattern: string, flags = 'iu') {
  return new RegExp(pattern.replace(/\\b/g, BOUNDARY), flags)
}

function compileTerm(pattern: string, lang: Lang) {
  let normalised = normalisePattern(pattern)
  if (lang !== 'en' && /^[؀-ۿ ]+$/u.test(normalised) && normalised.replace(/ /g, '').length <= 3) normalised = '(?<![؀-ۿ])' + normalised
  return compilePattern(normalised, 'giu')
}

class Normalised {
  readonly text: string
  private readonly index: number[]
  constructor(original: string) {
    const chars: string[] = [], index: number[] = []
    let position = 0
    for (const ch of original) {
      if (isSpace(ch)) {
        if (!chars.length || chars[chars.length - 1] !== ' ') { chars.push(' '); index.push(position) }
      } else if (!isDropped(ch)) {
        for (const out of ch.normalize('NFC')) {
          const mapped = mapChar(out), lowered = mapped.toLowerCase()
          const value = [...lowered].length === 1 ? lowered : mapped
          for (let unit = 0; unit < value.length; unit++) { chars.push(value[unit]); index.push(position) }
        }
      }
      position += ch.length
    }
    this.text = chars.join('')
    this.index = index
  }
  span(start: number, end: number): [number, number] {
    if (!this.index.length) return [0, 0]
    const a = Math.min(Math.max(start, 0), this.index.length - 1), b = Math.min(Math.max(end - 1, 0), this.index.length - 1)
    return [this.index[a], this.index[b] + 1]
  }
}

function languagesFor(text: string): Lang[] {
  const langs: Lang[] = []
  if (/[A-Za-z]/.test(text)) langs.push('en')
  if (/[؀-ۿ]/u.test(text)) langs.push(...(/[ەێۆڵڕڤ]/u.test(text) ? ['ckb', 'ar'] as Lang[] : ['ar', 'ckb'] as Lang[]))
  return langs.length ? langs : ['en']
}

const CLAUSE_SPLIT = compilePattern(normalisePattern(String.raw`[.!?;\n،؛؟]|\bbut\b|\bhowever\b|\bلكن\b|\bبس\b|بەڵام`), 'giu')  // matched on normalised text
function clauseBounds(text: string, position: number): [number, number] {
  let start = 0, end = text.length
  for (const match of text.matchAll(CLAUSE_SPLIT)) {
    const matchEnd = match.index! + match[0].length
    if (matchEnd <= position) start = matchEnd
    else if (match.index! >= position) { end = match.index!; break }
  }
  return [start, end]
}

const GENERIC = new Set(['pain', 'swelling', 'redness', 'lump', 'weakness', 'discharge', 'eye_dryness_grit', 'injury', 'stiffness', 'screen_use'])
const SPECIFIC_PAIN = new Set(['headache', 'chest_pain', 'toothache', 'ear_pain', 'sore_throat'])
/** A symptom word inside a longer phrase that means something else ("I feel like vomiting" is nausea). */
const SWALLOWS: Record<string, string[]> = { nausea: ['vomiting'] }

const doc = contract as unknown as {
  version: string; symptoms: SymptomEntry[]
  negation: Record<Lang, { before: string; after: string }>; uncertain: Record<Lang, string>; historical: Record<Lang, string>
}
export const symptomsVersion = doc.version
export const symptomEntries: readonly SymptomEntry[] = doc.symptoms
let compiled: { terms: [string, Lang, RegExp][]; negation: Record<Lang, { before: RegExp; after: RegExp }>; uncertain: Record<Lang, RegExp>; historical: Record<Lang, RegExp> } | null = null

function patterns() {
  if (compiled) return compiled
  const langs: Lang[] = ['en', 'ar', 'ckb']
  const per = <T>(make: (lang: Lang) => T) => Object.fromEntries(langs.map(lang => [lang, make(lang)])) as Record<Lang, T>
  compiled = {
    terms: doc.symptoms.flatMap(item => langs.flatMap(lang => (item.terms[lang] ?? []).map(term => [item.id, lang, compileTerm(term, lang)] as [string, Lang, RegExp]))),
    negation: per(lang => ({ before: compilePattern(normalisePattern(doc.negation[lang].before)), after: compilePattern(normalisePattern(doc.negation[lang].after)) })),
    uncertain: per(lang => compilePattern(normalisePattern(doc.uncertain[lang]))),
    historical: per(lang => compilePattern(normalisePattern(doc.historical[lang]))),
  }
  return compiled
}

/** Symptoms the knowledge base recognises in one message, with negation, hedging and past-tense context. */
export function recogniseSymptoms(text: string): Recognised[] {
  const kb = patterns(), norm = new Normalised(text), langs = languagesFor(text)
  let findings: Recognised[] = []
  for (const [id, lang, pattern] of kb.terms) {
    if (!langs.includes(lang)) continue
    pattern.lastIndex = 0
    for (const match of norm.text.matchAll(pattern)) {
      if (!match[0].length) continue
      const start = match.index!, end = start + match[0].length
      const [clauseStart, clauseEnd] = clauseBounds(norm.text, start)
      const before = norm.text.slice(clauseStart, start), after = norm.text.slice(end, clauseEnd), clause = norm.text.slice(clauseStart, clauseEnd)
      const negated = langs.some(l => kb.negation[l].before.test(before) || kb.negation[l].after.test(after))
      const uncertain = langs.some(l => kb.uncertain[l].test(clause)), historical = langs.some(l => kb.historical[l].test(clause))
      const [a, b] = norm.span(start, end)
      findings.push({ id, status: negated ? 'absent' : uncertain ? 'uncertain' : 'present', temporal: historical ? 'past' : 'current', start: a, end: b })
    }
  }
  const overlaps = (x: Recognised, y: Recognised) => x.start < y.end && y.start < x.end
  const specific = findings.filter(f => !GENERIC.has(f.id) && f.id !== 'radiating_pain')
  findings = findings.filter(f => !(GENERIC.has(f.id) && specific.some(s => overlaps(f, s) && s.id !== f.id && s.end - s.start >= f.end - f.start)))
  findings = findings.filter(f => !findings.some(s => (SWALLOWS[s.id] ?? []).includes(f.id) && s.start <= f.start && f.end <= s.end))
  for (const item of [...findings]) if (SPECIFIC_PAIN.has(item.id)) findings.push({ ...item, id: 'pain' })
  const seen = new Set<string>()
  return findings.filter(f => { const key = `${f.id}|${f.status}|${f.temporal}|${f.start}|${f.end}`; if (seen.has(key)) return false; seen.add(key); return true })
    .sort((x, y) => x.start - y.start || x.end - y.end || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
}
