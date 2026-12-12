import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AVPU, CAUSES, VITALS } from '../../src/sim/assistant'
import { CASES } from '../../src/sim/cases'
import { DRUGS, FLUIDS, OXYGEN, ROUTES } from '../../src/sim/drugs'
import { PROCEDURES, TESTS, TOGGLES } from '../../src/sim/engine'

type Table = Record<string, { ar: string; ckb: string }>
const table: Table = Object.assign({}, ...Object.values(import.meta.glob<{ default: Table }>('../../src/i18n/locales/*.ts', { eager: true })).map(module => module.default))
const source = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')

/** Every English text the Twin simulator can show: its data tables, and the text literals in its source files. */
export function simulatorTexts(): string[] {
  const texts = new Set<string>()
  const add = (...values: (string | undefined)[]) => { for (const value of values) if (value) texts.add(value) }
  for (const item of CASES) add(item.title, item.summary, item.patient, item.goal, ...item.record)
  for (const drug of DRUGS) add(drug.label, drug.group, drug.unit, drug.what, drug.caution)
  for (const fluid of FLUIDS) add(fluid.label, fluid.unit, fluid.what, fluid.caution)
  for (const device of OXYGEN) add(device.label)
  for (const proc of PROCEDURES) add(proc.label, proc.what, proc.caution)
  for (const item of Object.values(TOGGLES)) add(item.on, item.off, item.what)
  for (const item of Object.values(TESTS)) add(item.label, item.what)
  add(...Object.values(ROUTES), ...Object.values(CAUSES), ...Object.values(VITALS), ...AVPU)

  const files = ['sim/engine.ts', 'sim/assistant.ts', 'sim/cases.ts', 'sim/drugs.ts', 'sim/SimulatorWorkspace.vue', 'sim/WatchPanel.vue', 'sim/SimTrends.vue']
  // Not shown to anyone: key names, and the drawing commands of an icon.
  const skip = (text: string) => /^[A-Z]\d/.test(text) || !/[a-z]/.test(text) || /^(Arrow(Left|Right)|Escape|NotFoundError|Allergy)$/.test(text)
  for (const file of files) {
    const code = source(file)
    // Text literals that start with a capital letter (or a placeholder), and literal arguments of t() and $t().
    for (const match of code.matchAll(/'((?:[A-Z]|\{[a-z]+\} )[^'\n]*)'/g)) if (!skip(match[1])) add(match[1])
    for (const match of code.matchAll(/\bt\(\s*'([^'\n]+)'/g)) add(match[1])
    for (const match of code.matchAll(/\blabel: '([^'\n]+)'/g)) add(match[1])
  }
  for (const match of source('sim/assistant.ts').matchAll(/cause: '([^'\n]+)'/g)) add(match[1])
  // The page shell and the Operating theatre's link back to the twin.
  add('Twin simulator', 'A living twin. Treat it and see.', 'Give medicines, fluids and operations to a simulated patient and watch the body react. An AI assistant explains every change.',
    'Learning game · Simplified body model', 'Back to the twin without operating', 'Go back to the twin and see what happens')
  return [...texts]
}

describe('twin simulator translations', () => {
  const texts = simulatorTexts()
  const missing = texts.filter(text => !table[text]?.ckb || !table[text]?.ar)
  // SIM_I18N_DUMP=<file> writes the texts that still need a translation, for the translator.
  if (process.env.SIM_I18N_DUMP) writeFileSync(process.env.SIM_I18N_DUMP, JSON.stringify(missing, null, 1))

  it('finds the simulator texts', () => {
    expect(texts.length).toBeGreaterThan(400)
    expect(texts).toContain('Treat the twin and watch what happens')
    expect(texts).toContain('The heart has stopped.')
    expect(texts).toContain('the allergic reaction')
    expect(texts).toContain('usual')
  })
  it('has Sorani Kurdish and Arabic for every text', () => {
    expect(missing).toEqual([])
  })
  it('keeps every {placeholder} in both translations', () => {
    const broken: string[] = []
    for (const text of texts) {
      const names = [...text.matchAll(/\{(\w+)\}/g)].map(match => match[0]).sort().join()
      for (const language of ['ckb', 'ar'] as const) {
        const translated = table[text]?.[language]
        if (translated && [...translated.matchAll(/\{(\w+)\}/g)].map(match => match[0]).sort().join() !== names) broken.push(`${language}: ${text}`)
      }
    }
    expect(broken).toEqual([])
  })
})
