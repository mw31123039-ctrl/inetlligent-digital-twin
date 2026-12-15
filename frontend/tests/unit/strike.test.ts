import { describe, expect, it } from 'vitest'
import { DASH_TIME, GUNS, readProgress, Strike, ZONES } from '../../src/game/strike'

const dt = 1 / 120
const idle = { move: { x: 0, y: 0 }, fire: false, dash: false }
function arena(level = 0, width = 1200) {
  let seed = 49
  return new Strike(level, width, () => (seed = seed * 16807 % 2147483647) / 2147483647)
}

describe('Cell Strike', () => {
  it('moves, dashes, and respects the dash cooldown and playfield bounds', () => {
    const run = arena()
    const left = { ...idle, move: { x: -1, y: 0 }, dash: true }
    run.step(left, dt)
    expect(run.player.dash).toBe(DASH_TIME)
    expect(run.player.shield).toBeGreaterThan(0)
    const x = run.player.x
    expect(x).toBeLessThan(150)
    run.step(left, dt)
    expect(x - run.player.x).toBeLessThan(5)
    for (let i = 0; i < 120; i++) run.step(left, dt)
    expect(run.player.x).toBe(45)
    expect(run.player.shield).toBe(0)
  })

  it('applies each pickup once, caps healing and preserves positions across resizes', () => {
    const run = arena()
    run.player.hp = 88
    for (const type of ['heal', 'shield', 'power'] as const) {
      run.drops.push({ type, x: run.player.x, y: run.player.y, life: 8 })
    }
    run.resize(600)
    expect(run.player.x).toBe(150)
    run.step(idle, dt)
    expect(run.drops).toHaveLength(0)
    expect(run.player).toMatchObject({ hp: 100, shield: 5, power: 5 })
  })

  it.each(GUNS.map((gun, i) => [gun.name, i] as const))('%s has its own firing effect', (_, index) => {
    const run = arena()
    run.selectGun(index)
    const [first, second, third] = run.enemies
    for (const [i, e] of run.enemies.entries()) {
      Object.assign(e, { speed: 0, x: 480 + i * 73, y: 340, hp: 200 })
    }
    run.step({ ...idle, fire: true }, dt)
    expect(run.shots).toHaveLength(index === 1 ? 5 : index === 5 ? 0 : 1)
    for (let i = 0; i < 50; i++) run.step(idle, dt)
    expect(first.hp).toBeLessThan(200)
    switch (index) {
      case 0: expect(second.hp).toBe(200); break
      case 1: expect(first.hp).toBeLessThan(200 - GUNS[1].damage); break
      case 2: expect(third.frost).toBeGreaterThan(0); break
      case 3: expect(second.hp).toBeGreaterThan(first.hp); expect(second.hp).toBeLessThan(200); break
      case 4: expect(third.hp).toBe(200 - GUNS[4].damage); break
      case 5: expect(third.hp).toBe(200 - GUNS[5].damage); break
    }
  })

  it('splits a cancer cell into buds without advancing the wave twice', () => {
    const run = arena(1)
    run.selectGun(5)
    run.step({ ...idle, fire: true, aim: run.enemies[1] }, dt)
    expect(run.enemies.filter(e => e.kind === 'bud')).toHaveLength(2)
    expect(run.killed).toBe(1)
  })

  it('ends an undefended run without unlocking the next level', () => {
    const run = arena()
    for (let i = 0; i < 3600; i++) run.step(idle, dt)
    expect(run.phase).toBe('lost')
    expect(run.player.hp).toBe(0)
    expect(run.stars).toBe(0)
  })

  it.each(ZONES.map((zone, i) => [zone.boss, i] as const))('can defeat %s in a complete run', (_, level) => {
    const run = arena(level, 640)
    run.selectGun(1)
    let sawWarning = false
    while (run.phase === 'playing' && run.clock < 60) {
      const move = { x: .6 * Math.cos(run.clock * 1.7), y: Math.sin(run.clock * 2.2) }
      run.step({ move, dash: false, fire: true }, dt)
      if (run.hazards.length) sawWarning = true
    }
    expect(run.killed).toBe(run.zone.count)
    expect(run.bossEntered).toBe(true)
    expect(sawWarning).toBe(true)
    expect(run.phase).toBe('clear')
    expect(run.stars).toBeGreaterThan(0)
    const score = run.score
    run.step(idle, dt)
    expect(run.score).toBe(score)
  })

  it('guards saved progress against missing or corrupt data', () => {
    expect(readProgress('broken')).toEqual(readProgress(null))
    const saved = readProgress(JSON.stringify({ scores: [88, -2, '3'], stars: [6, 1.2, null] }))
    expect(saved.scores).toEqual([88, 0, 0, 0, 0, 0])
    expect(saved.stars).toEqual([3, 0, 0, 0, 0, 0])
  })
})

