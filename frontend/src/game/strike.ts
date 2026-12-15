/** Deterministic, screen-independent rules for Cell Strike. Coordinates are in arena units. */
export const HEIGHT = 680
export const DASH_TIME = 2.8
export const GUNS = [
  { name: 'Pulse', effect: 'Rapid fire', color: '#3feaff', delay: .122, damage: 15, speed: 990 },
  { name: 'Scatter', effect: 'Five-shot spread', color: '#ff9745', delay: .49, damage: 22, speed: 850 },
  { name: 'Frost', effect: 'Slow and pierce', color: '#79baff', delay: .27, damage: 31, speed: 1040 },
  { name: 'Nova', effect: 'Blast radius', color: '#ff538c', delay: .75, damage: 88, speed: 570 },
  { name: 'Arc', effect: 'Chain lightning', color: '#be91ff', delay: .32, damage: 32, speed: 1250 },
  { name: 'Solar', effect: 'Piercing beam', color: '#ffe369', delay: .82, damage: 109, speed: 0 },
] as const

export const ZONES = [
  { name: 'Bloodstream', boss: 'Spike King', count: 13, art: 'bloodstream', palette: '#ff5779' },
  { name: 'Lung caverns', boss: 'Spore Queen', count: 17, art: 'lungs', palette: '#79ff9c' },
  { name: 'Nerve tunnels', boss: 'Volt Swarm', count: 22, art: 'nerves', palette: '#cb72ff' },
  { name: 'Bone marrow', boss: 'Iron Shell', count: 26, art: 'marrow', palette: '#ff9f46' },
  { name: 'Lymph channels', boss: 'The Splitter', count: 30, art: 'lymph', palette: '#37ffcc' },
  { name: 'Tumor core', boss: 'Core Titan', count: 35, art: 'core', palette: '#ff4cbd' },
] as const

export interface Point { x: number; y: number }
export type Kind = 'virus' | 'dart' | 'spore' | 'cancer' | 'bud' | 'boss'
export type Bonus = 'heal' | 'shield' | 'power'
export type Sound = 'shot' | 'pop' | 'boom' | 'hit' | 'dash' | 'bonus' | 'boss' | 'clear' | 'lost' | 'swap' | 'warning'
export type Input = { move: Point; aim?: Point; fire: boolean; dash: boolean }
export interface Enemy extends Point {
  id: number; kind: Kind; hp: number; max: number; radius: number; speed: number
  age: number; cooldown: number; hit: number; frost: number; volley: number
}
interface Shot extends Point {
  angle: number; speed: number; life: number; gun: number; damage: number; hit: number[]
}
interface Drop extends Point { type: Bonus; life: number }
interface Hazard extends Point { radius: number; remaining: number; duration: number }
interface Effect extends Point {
  type: 'ring' | 'bolt' | 'beam' | 'points' | 'spark'
  color: string; radius: number; life: number; duration: number; dx: number; dy: number
}
const TAU = Math.PI * 2
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const angleTo = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x)
const polar = (from: Point, angle: number, length: number) =>
  ({ x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length })

export class Strike {
  level: number
  width: number
  phase: 'playing' | 'clear' | 'lost' = 'playing'
  player = { x: 260, y: HEIGHT / 2, hp: 100, angle: 0, vx: 0, vy: 0, hurt: 0, shield: 0, power: 0, dash: 0, flash: 0 }
  enemies: Enemy[] = []
  shots: Shot[] = []
  drops: Drop[] = []
  hazards: Hazard[] = []
  effects: Effect[] = []
  gun = 0
  clock = 0
  killed = 0
  score = 0
  combo = 0
  comboTime = 0
  bossEntered = false
  shake = 0
  private nextShot = 0
  private nextEnemy = 1.25
  private serial = 0
  private spawned = 0
  private dropCount = 0
  private nextHazard = 1
  private random: () => number
  sound: (event: Sound) => void = () => {}

  constructor(level: number, width = 1200, random = Math.random) {
    this.level = clamp(Math.trunc(level), 0, ZONES.length - 1)
    this.width = width
    this.random = random
    this.player.x = width * .25
    for (let i = 0; i < 3; i++) {
      this.spawn(i === 1 ? 'cancer' : 'virus', { x: width * [.64, .83, .73][i], y: [185, 338, 514][i] })
      this.spawned++
    }
  }

  get zone() { return ZONES[this.level] }
  get boss() { return this.enemies.find(e => e.kind === 'boss') }
  get stars() { return this.phase !== 'clear' ? 0 : this.player.hp >= 75 ? 3 : this.player.hp >= 40 ? 2 : 1 }
  get multiplier() { return 1 + Math.min(4, Math.floor(this.combo / 4)) }

  resize(width: number) {
    const ratio = width / this.width
    for (const entity of [this.player, ...this.enemies, ...this.shots, ...this.drops, ...this.hazards]) entity.x *= ratio
    this.width = width
    this.effects.length = 0
  }

  selectGun(index: number) {
    if (index < 0 || index >= GUNS.length || this.gun === index) return
    this.gun = index
    this.sound('swap')
  }

  private spawn(kind: Kind, position?: Point) {
    const level = this.level
    const boss = kind === 'boss'
    const [radius, health, speed] = {
      virus: [29, 37, 86], dart: [19, 22, 179], spore: [32, 64, 78],
      cancer: [41, 85, 59], bud: [16, 15, 123], boss: [79, 540 + level * 105, 54],
    }[kind]
    let point = position
    if (!point) {
      const fromLeft = this.player.x > this.width * .65 || (this.player.x > this.width * .29 && this.random() < .3)
      point = { x: fromLeft ? -radius : this.width + radius, y: 100 + this.random() * (HEIGHT - 195) }
    }
    const hp = Math.round(health * (1 + level * .08))
    this.enemies.push({ x: point.x, y: point.y, id: ++this.serial, kind, hp, max: hp, radius,
      speed: speed * (1 + level * .09), age: 0, cooldown: boss ? 1.75 : 1.5 + this.random(), hit: 0, frost: 0, volley: 0 })
  }

  private wave(dt: number) {
    if (this.bossEntered) return
    this.nextEnemy -= dt
    if (this.spawned >= this.zone.count) {
      if (!this.enemies.length) {
        this.bossEntered = true
        this.spawn('boss')
        this.sound('boss')
      }
      return
    }
    if (this.nextEnemy > 0 || this.enemies.length > 13) return
    const pool: Kind[] = ['virus', 'cancer', 'virus', 'dart']
    if (this.level >= 1) pool.push('spore')
    if (this.level >= 2) pool.push('dart', 'cancer')
    this.spawn(pool[Math.floor(this.random() * pool.length)])
    this.spawned++
    this.nextEnemy = (1.08 - this.level * .095) * (.78 + this.random() * .44)
  }

  private effect(type: Effect['type'], point: Point, color: string, radius: number, duration: number, dx = 0, dy = 0) {
    this.effects.push({ x: point.x, y: point.y, type, color, radius, duration, life: duration, dx, dy })
  }

  private burst(pos: Point, color: string, n: number) {
    for (let i = 0; i < n; i++) {
      const angle = (i + Math.random()) * TAU / n
      const speed = 65 + Math.random() * 230
      this.effect('spark', pos, color, 1 + Math.random() * 4, .16 + Math.random() * .33, speed * Math.cos(angle), speed * Math.sin(angle))
    }
  }

  private damage(enemy: Enemy, amount: number, color: string) {
    if (enemy.hp <= 0 || this.phase !== 'playing') return
    enemy.hp -= amount
    enemy.hit = .09
    this.burst(enemy, color, 3)
    if (enemy.hp > 0) return
    this.combo++
    this.comboTime = 2.4
    const big = enemy.kind === 'boss'
    const points = (big ? 750 : enemy.kind === 'cancer' ? 90 : enemy.kind === 'bud' ? 15 : 50) * this.multiplier
    this.score += points
    this.effect('points', enemy, '#ffeb94', points, .68)
    this.effect('ring', enemy, color, enemy.radius * 1.9, .36)
    this.burst(enemy, color, big ? 48 : 14)
    this.shake = big ? 11 : Math.max(this.shake, 2)
    this.sound(big ? 'boom' : 'pop')
    if (big) {
      this.phase = 'clear'
      this.score += this.player.hp * 5
      this.sound('clear')
      return
    }
    if (enemy.kind === 'cancer' && this.level >= 1) {
      for (const direction of [-1, 1]) this.spawn('bud', { x: enemy.x, y: enemy.y + direction * 28 })
    }
    if (enemy.kind === 'bud' || this.bossEntered) return
    this.killed++
    if (this.killed % 5 === 0) {
      const types: Bonus[] = ['power', 'shield', 'heal']
      const type = this.player.hp < 55 ? 'heal' : types[this.dropCount++ % 3]
      this.drops.push({ x: clamp(enemy.x, 70, this.width - 70), y: clamp(enemy.y, 105, HEIGHT - 70), type, life: 8 })
    }
  }

  private hurt(amount: number) {
    const p = this.player
    if (p.hurt > 0 || p.shield > 0 || this.phase !== 'playing') return
    p.hurt = 1.05
    p.hp = Math.max(0, p.hp - amount)
    this.combo = this.comboTime = 0
    this.shake = 9
    this.sound('hit')
    this.effect('ring', p, '#ff597d', 90, .35)
    if (!p.hp) { this.phase = 'lost'; this.sound('lost') }
  }

  private move(input: Input, dt: number) {
    const p = this.player
    for (const timer of ['shield', 'power', 'hurt', 'flash', 'dash'] as const) p[timer] = Math.max(0, p[timer] - dt)
    const n = Math.max(1, Math.hypot(input.move.x, input.move.y))
    const ease = 1 - Math.exp(-dt * 16)
    p.vx += (input.move.x / n * 325 - p.vx) * ease
    p.vy += (input.move.y / n * 325 - p.vy) * ease
    if (input.dash && !p.dash) {
      const angle = input.move.x || input.move.y ? Math.atan2(input.move.y, input.move.x) : p.angle
      const target = polar(p, angle, 173)
      this.effect('beam', p, '#61edff', 21, .24, target.x - p.x, target.y - p.y)
      p.x = target.x
      p.y = target.y
      p.dash = DASH_TIME
      p.shield = Math.max(p.shield, .42)
      this.sound('dash')
    }
    p.x = clamp(p.x + p.vx * dt, 45, this.width - 45)
    p.y = clamp(p.y + p.vy * dt, 117, HEIGHT - 78)
    for (const d of this.drops) {
      d.life -= dt
      const dist = distance(p, d)
      if (dist < 130) {
        d.x += (p.x - d.x) * dt * 7
        d.y += (p.y - d.y) * dt * 7
      }
      if (dist > 42) continue
      if (d.type === 'heal') p.hp = Math.min(p.hp + 30, 100)
      else p[d.type] = 5
      d.life = 0
      this.effect('ring', p, '#70ffd1', 117, .42)
      this.sound('bonus')
    }
    this.drops = this.drops.filter(d => d.life > 0)
  }

  private nearest(pos: Point, exclude: number[] = []) {
    let best: Enemy | undefined
    let gap = Infinity
    for (const e of this.enemies) {
      if (e.hp <= 0 || exclude.includes(e.id)) continue
      const d = distance(pos, e) - e.radius
      if (d < gap) { best = e; gap = d }
    }
    return best
  }

  private shoot(input: Input, dt: number) {
    const p = this.player
    const gun = GUNS[this.gun]
    const target = input.aim ?? this.nearest(p)
    if (target) p.angle = angleTo(p, target)
    this.nextShot -= dt
    if (!input.fire || !target || this.nextShot > 0) return
    this.nextShot = gun.delay * (p.power > 0 ? .58 : 1)
    p.flash = .09
    this.sound('shot')
    if (this.gun === 5) {
      const dx = Math.cos(p.angle), dy = Math.sin(p.angle)
      this.effect('beam', p, gun.color, 13, .24, dx * 1800, dy * 1800)
      for (const e of this.enemies.slice()) {
        const x = e.x - p.x, y = e.y - p.y
        if (x * dx + y * dy >= 0 && Math.abs(y * dx - x * dy) < e.radius + 11) this.damage(e, gun.damage, gun.color)
      }
      this.shake = 4
      return
    }
    const spread = this.gun === 1 ? [-.26, -.13, 0, .13, .26] : [0]
    for (const offset of spread) {
      const angle = p.angle + offset
      this.shots.push({ ...polar(p, angle, 27), angle, speed: gun.speed, life: this.gun === 1 ? .62 : 2.5, gun: this.gun, damage: gun.damage, hit: [] })
    }
  }

  private enemyFire(e: Enemy, angle: number) {
    const boss = e.kind === 'boss'
    const ring = boss && e.volley % 2 === 1
    const count = ring ? 9 + this.level * 2 : boss ? 3 + 2 * Math.floor(this.level / 2) : 1
    for (let i = 0; i < count; i++) {
      const a = angle + (ring ? TAU * (i + .5) / count : (i - (count - 1) / 2) * .28)
      this.shots.push({ ...polar(e, a, e.radius * .8), angle: a, speed: 168 + 18 * this.level, damage: boss ? 15 : 11, life: 7, gun: -1, hit: [] })
    }
    if (boss && this.level >= 2 && e.volley % 3 === 2) {
      this.spawn(this.level >= 4 ? 'cancer' : 'virus', { x: e.x, y: e.y })
    }
    e.volley++
    e.cooldown = boss ? 2.05 - this.level * .18 : 2.9
    this.effect('ring', e, '#ff5270', e.radius * 1.45, .32)
  }

  /** A boss marks the player's current position, leaving time to fly or dash out. */
  private bossAttack(dt: number) {
    this.nextHazard -= dt
    if (this.nextHazard <= 0) {
      const duration = 1.24 - this.level * .065
      const radius = 92 + this.level * 3
      const mark = (angle: number, gap: number) => {
        const center = polar(this.player, angle, gap)
        this.hazards.push({ ...center, radius, duration, remaining: duration })
      }
      mark(0, 0)
      const count = [0, 1, 2, 2, 3, 4][this.level]
      const rotation = this.level === 2 ? Math.PI / 2 : this.level === 3 ? 0 : this.clock
      for (let i = 0; i < count; i++) mark(rotation + i * TAU / count, radius * 1.9)
      this.nextHazard = 3.05 - this.level * .21
      this.sound('warning')
    }
    for (const h of this.hazards) {
      h.remaining -= dt
      if (h.remaining > 0) continue
      this.effect('ring', h, '#ff5863', h.radius, .32)
      this.burst(h, '#ff9a54', 20)
      if (distance(this.player, h) < h.radius) this.hurt(26)
    }
    this.hazards = this.hazards.filter(h => h.remaining > 0)
  }

  private advanceEnemies(dt: number) {
    for (const e of this.enemies) {
      if (e.hp <= 0) continue
      e.age += dt
      e.hit = Math.max(0, e.hit - dt)
      e.frost = Math.max(0, e.frost - dt)
      const step = e.frost > 0 ? dt * .42 : dt
      const angle = angleTo(e, this.player)
      const gap = distance(e, this.player)
      const ranged = e.kind === 'spore' || e.kind === 'boss'
      const hover = ranged && gap < Math.min(this.width * .47, 420)
      const course = angle + (hover ? Math.PI / 2 + .55 * Math.sin(e.age * 1.7) : e.kind === 'dart' ? .52 * Math.sin(7 * e.age) : .19 * Math.sin(3 * e.age + e.id))
      const speed = e.speed * (e.kind === 'boss' && e.age < 1.45 ? 3 : 1)
      e.x += Math.cos(course) * speed * step
      e.y = clamp(e.y + Math.sin(course) * speed * step, 82 + e.radius, HEIGHT - e.radius - 18)
      if (e.x > e.radius && e.x < this.width - e.radius) e.cooldown -= e.kind === 'boss' ? dt : step
      if (ranged && e.cooldown <= 0) this.enemyFire(e, angle)
      if (gap < e.radius + 24) {
        this.hurt(e.kind === 'boss' ? 24 : 16)
        e.x -= Math.cos(angle) * 100
        e.y -= Math.sin(angle) * 100
      }
    }
  }

  private collisions(dt: number) {
    for (const s of this.shots) {
      s.x += Math.cos(s.angle) * s.speed * dt
      s.y += Math.sin(s.angle) * s.speed * dt
      s.life -= dt
      if (s.gun < 0) {
        if (distance(this.player, s) < 32) { s.life = 0; this.hurt(s.damage) }
        continue
      }
      const color = GUNS[s.gun].color
      for (const e of this.enemies) {
        if (e.hp <= 0 || s.hit.includes(e.id) || distance(s, e) > e.radius + (s.gun === 3 ? 14 : 6)) continue
        s.hit.push(e.id)
        this.damage(e, s.damage, color)
        if (s.gun === 2) { e.frost = 1.4; continue }
        if (s.gun === 3) {
          this.effect('ring', s, color, 144, .38)
          this.sound('boom')
          this.shake = 5
          for (const near of this.enemies.slice()) {
            if (near !== e && distance(near, s) < 144) this.damage(near, s.damage * .8, color)
          }
        }
        if (s.gun === 4) {
          let last = e
          for (let i = 0; i < 3; i++) {
            const next = this.nearest(last, s.hit)
            if (!next || distance(last, next) > 305) break
            s.hit.push(next.id)
            this.effect('bolt', last, color, 5, .2, next.x - last.x, next.y - last.y)
            this.damage(next, s.damage, color)
            last = next
          }
        }
        s.life = 0
        break
      }
    }
    this.shots = this.shots.filter(s => s.life > 0 && s.x > -110 && s.x < this.width + 110 && s.y > -80 && s.y < HEIGHT + 80)
    this.enemies = this.enemies.filter(e => e.hp > 0)
  }

  step(input: Input, dt: number) {
    if (this.phase !== 'playing') return
    this.clock += dt
    this.comboTime = Math.max(0, this.comboTime - dt)
    if (!this.comboTime) this.combo = 0
    this.shake = Math.max(0, this.shake - 32 * dt)
    this.effects = this.effects.filter(f => (f.life -= dt) > 0)
    this.wave(dt)
    this.move(input, dt)
    if (this.bossEntered) this.bossAttack(dt)
    if (this.player.hp <= 0) return
    this.shoot(input, dt)
    this.advanceEnemies(dt)
    if (this.player.hp > 0) this.collisions(dt)
  }
}

export interface Progress { scores: number[]; stars: number[] }
export const SAVE_ID = 'humantwin.cell-strike.v1'
export function readProgress(raw: string | null): Progress {
  let saved
  try { saved = JSON.parse(raw ?? '{}') } catch { saved = {} }
  const read = (key: string, max: number) => ZONES.map((_, i) => {
    const n = saved?.[key]?.[i]
    return Number.isSafeInteger(n) ? clamp(n, 0, max) : 0
  })
  return { scores: read('scores', 99999999), stars: read('stars', 3) }
}
