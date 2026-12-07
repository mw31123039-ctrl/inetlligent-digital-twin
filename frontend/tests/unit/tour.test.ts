import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { tourSteps } from '../../src/components/tour'
import shell from '../../src/i18n/locales/shell'

const sidebar = readFileSync(new URL('../../src/components/AppSidebar.vue', import.meta.url), 'utf8')
const gui = readFileSync(new URL('../../src/components/GuidedTour.vue', import.meta.url), 'utf8')

describe('guided tour', () => {
  it('opens only pages that exist in the menu, starting and ending on the overview', () => {
    for (const step of tourSteps) expect(sidebar).toContain(`label: '${step.page}'`)
    expect(tourSteps[0].page).toBe('Overview')
    expect(tourSteps.at(-1)?.page).toBe('Overview')
  })

  it('has Sorani and Arabic text for every title, sentence and button', () => {
    const buttons = [...gui.matchAll(/\$t\('([^']+)'/g)].map(match => match[1])
    const keys = [...tourSteps.flatMap(step => [step.title, step.text]), ...buttons, 'Take the guided tour', 'Take a 1-minute tour']
    const missing = keys.filter(key => !['Back', 'Finish'].includes(key) && !(key in shell))
    expect(missing).toEqual([])
    for (const key of keys) {
      const entry = (shell as Record<string, { ckb: string; ar: string }>)[key]
      if (entry) { expect(entry.ckb.trim()).not.toBe(''); expect(entry.ar.trim()).not.toBe('') }
    }
  })

  it('keeps every step honest about made-up data and no diagnosis', () => {
    const text = tourSteps.map(step => step.text).join(' ')
    expect(text).toMatch(/does not diagnose/)
    expect(text).toMatch(/never gives a diagnosis/)
    expect(text).not.toMatch(/\bwill diagnose\b|\baccurate diagnosis\b/i)
  })
})
