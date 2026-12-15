import { DASH_TIME, GUNS, HEIGHT, type Enemy, type Point, type Strike } from './strike'

type Ctx = CanvasRenderingContext2D
const tau = Math.PI * 2
const ink = '#0a1328'
const snow = '#fff8e6'
const paths = new Map<string, Path2D>()
function paint(c: Ctx, d: string, fill: string, stroke = '', width = 2) {
  let path = paths.get(d)
  if (!path) { path = new Path2D(d); paths.set(d, path) }
  c.fillStyle = fill
  c.fill(path)
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(path) }
}
function disk(c: Ctx, x: number, y: number, r: number, fill: string | CanvasGradient, stroke = '', width = 1) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fillStyle = fill
  c.fill()
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke() }
}
function glow(c: Ctx, x: number, y: number, radius: number, color: string, alpha = '99') {
  const light = c.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, color + alpha)
  light.addColorStop(1, color + '00')
  disk(c, x, y, radius, light)
}
function line(c: Ctx, x: number, y: number, x2: number, y2: number, color: string, w: number) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(x2, y2)
  c.lineWidth = w
  c.strokeStyle = color
  c.stroke()
}

/** The miniature in the selection rail is drawn from the very same art as Roj's equipped gun. */
export function drawGun(c: Ctx, index: number) {
  c.save()
  c.lineJoin = 'round'
  const color = GUNS[index].color
  const gold = '#ffb531'
  const steel = '#63799b'
  const body = ['#eaf9ff', '#ffc574', '#a5d6ff', '#fd799c', '#bfaaff', '#fff3ab'][index]
  const shell = (d: string, fill = body) => paint(c, d, fill, ink, 2.2)
  shell('M10 -8L26 -10 34 7 26 10 21 21 11 19 14 8 5 6Z', '#26395a')
  shell('M2 -6L24 -7 19 6 3 10 0 7Z', steel)
  line(c, 4, -4, 4, 7, color, 2)
  if (index === 1) {
    for (const y of [-7, 6]) {
      c.save(); c.translate(0, y)
      shell('M32 -4H81L89 -6H95V6H89L81 4H32Z', steel)
      line(c, 56, -2, 91, -2, snow, 2)
      line(c, 89, -5, 89, 5, gold, 3)
      c.restore()
    }
    shell('M16 -11H56L64 0 51 10H14L8 0Z')
    shell('M51 1L61 -3H80L77 12H54Z','#c7532c')
  } else if (index === 2) {
    shell('M10 -7L22 -13 44 -10 55 -5H98L95 1 65 6 48 10H18Z')
    shell('M43 -7L56 -17 63 -15 59 -7M57 5L68 17 75 16 69 5','#5188d4')
    for (let i = 0; i < 3; i++) line(c, 56 + i * 9, 1, 64 + i * 9, -7, snow, 2)
  } else if (index === 3) {
    shell('M13 -7L39 -16H76L89 -9V10L78 15H35L12 7Z')
    shell('M75 -13L92 -18 96 -12V12L92 17 75 13Z', '#753358')
    line(c, 89, -13, 89, 13, color, 3)
    disk(c, 52, 0, 17, '#4f243e', ink, 3)
    disk(c, 52, 0, 12, color, '#ffe0a9', 2)
    disk(c, 52, 0, 7, '#ffffd6')
  } else if (index === 4) {
    shell('M11 -9L47 -12 67 0 51 11H16Z')
    for (const flip of [1, -1]) {
      c.save(); c.scale(1, flip)
      shell('M43 -1L62 -16 82 -16 97 -9 81 -10 65 -8 58 -2Z')
      line(c, 64, -12, 81, -12, '#724aca', 3)
      c.restore()
    }
    glow(c, 75, 0, 22, color)
    disk(c, 75, 0, 6, snow, color, 3)
  } else if (index === 5) {
    shell('M8 -5L22 -10 54 -9 70 -4H99V3L72 6 44 9H13Z')
    shell('M25 -10L23 -17H47L53 -13 47 -10Z', steel)
    shell('M48 -9L85 -13 92 -8 58 -4M40 9L73 13 86 7 56 5', gold)
    line(c, 42, 0, 98, 0, snow, 3)
  } else {
    shell('M9 -6L22 -11 53 -10 61 -14H77L84 -9H95V8H83L77 12H50L43 8H16Z')
    shell('M44 -6H77L80 0 75 8H43Z', '#1a4666')
    line(c, 50, -1, 74, -1, color, 6)
    line(c, 53, -2, 72, -2, 'white', 2)
    for (const x of [45, 76, 88]) line(c, x, -10, x, 9, gold, 3)
    line(c, 94, -7, 94, 7, color, 3)
  }
  shell('M15 -6H34L42 0 35 6H14L19 0Z','#253459')
  for (let i = 0; i < 3; i++) line(c, 20 + i * 5, -3, 23 + i * 5, 3, color, 2.6)
  line(c, 16, -8, 31, -9, snow, 1.7)
  c.restore()
}

function hero(c: Ctx, game: Strike, time: number) {
  const p = game.player
  const flip = Math.cos(p.angle) < 0 ? -1 : 1
  const tilt = Math.atan2(Math.sin(p.angle), Math.abs(Math.cos(p.angle)))
  const fabric = '#a99d5f', fold = '#504f37', scarf = '#ce253c', skin = '#e69558'
  const shape = (d: string, color: string) => paint(c, d, color, ink, 2.6)
  const bob = Math.sin(time * 4)
  c.save()
  c.translate(p.x, p.y + bob * 2)
  c.scale(flip, 1)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (p.hurt > 0 && Math.floor(p.hurt * 12) % 2) c.globalAlpha = .63
  glow(c, 0, 0, 105, '#00cbff', '51')
  if (p.power > 0) glow(c, 0, 0, 107, '#ffbe19')
  // Bent legs, wide trousers with gathered cuffs, and thruster boots.
  for (const side of [-1, 1]) {
    c.save()
    c.translate(2 * side, 15)
    c.rotate(-side * .32 + p.vx * flip * .0011 + side * bob * .13)
    c.scale(side, 1)
    glow(c, 4, 48, 27, '#00cdff')
    c.save()
    c.translate(5, 44)
    c.scale(1, .8 + .2 * Math.sin(time * 26) + Math.hypot(p.vx, p.vy) / 350)
    paint(c, 'M-6 -1Q-8 10 0 24Q9 8 6 -1Z', '#18ccff')
    paint(c, 'M-3 0L0 15 4 0Z', '#eaffff')
    c.restore()
    shape('M-4 29L10 28 11 35 19 39 18 44H-5Z', '#393040')
    line(c, -3, 43, 13, 43, '#8ef8ff', 3)
    shape('M-9 -5Q10 -14 17 0C27 11 17 23 12 28L12 33 0 34 -5 26Q-16 22 -9 -5Z', side === 1 ? fabric : '#797142')
    paint(c, 'M-6 -4Q-7 14 1 19L9 29 1 26 2 32 -3 30 -5 24Q-14 20 -6 -4M15 1Q15 17 8 23L17 15Z', fold)
    paint(c, 'M1 -2L10 1 14 11 8 9Z', '#d3bc78')
    c.restore()
  }
  // Sash tails trail behind the movement of the hips.
  c.save()
  c.translate(-9, 11)
  c.rotate(.14 * bob - p.vy * .0016)
  shape('M0 0C-31 -9 -32 18 -67 8Q-52 32 -32 19L-46 31Q-30 31 -15 15L1 10Z', scarf)
  paint(c, 'M-3 4Q-37 15 -50 14Q-37 22 -10 9Z','#fc7060')
  c.restore()
  shape('M-16 11L-25 -10Q-26 -23 -12 -26L4 -27Q20 -23 21 -8L17 13Z', fabric)
  paint(c, 'M-18 7L-24 -15 -11 -21 -7 0 10 10Z', fold)
  paint(c, 'M-9 -26L6 -28 12 -14 6 -5Z', snow)
  shape('M-18 6Q-2 11 17 6L18 18Q1 24 -19 17Z', '#9e1b2d')
  for (let i = 0; i < 5; i++) {
    const x = i * 7 - 15
    c.save(); c.translate(x, 12 + Math.sin(i * .8) * 2); c.rotate(.77)
    c.fillStyle = snow; c.fillRect(-2.5, -2.5, 5, 5)
    c.fillStyle = '#512139'; c.fillRect(-1.4, -1.4, 2.8, 2.8); c.restore()
  }
  c.save()
  c.translate(0, -39); c.rotate(tilt * .23)
  shape('M-18 3L-21 -11Q-15 -28 4 -22Q20 -20 17 -3L17 12 0 21 -13 13Z', '#232034')
  shape('M-8 -9Q5 -18 17 -8L18 -1 22 5 17 6 17 12Q7 20 -4 12L-9 6Q-18 6 -15 -2Q-13 -5 -9 -2Z', skin)
  paint(c, 'M-10 1L-5 -8 5 -9 1 1 9 9 17 7 15 16 -4 12Z', '#b55436')
  paint(c, 'M-12 -9L-5 -8 -4 4Q2 10 10 5L18 7 17 16Q10 23 -4 17L-9 7Z', '#261c27')
  paint(c, 'M-4 0Q4 2 9 3L11 9 1 6Z', skin)
  paint(c, 'M5 -3L15 -1 12 3 6 2Z', '#fffbed')
  disk(c, 12, .2, 2, ink)
  line(c, 5, -5, 15, -2, ink, 3.4)
  line(c, 10, 10, 16, 10, snow, 1.4)
  line(c, -4, 12, 3, 16, '#584041', 1.8)
  shape('M-15 -9Q-26 -1 -41 -2L-36 -7 -47 -11Q-33 -11 -18 -18Z', scarf)
  line(c, -38, -9, -22, -11, snow, 2.4)
  shape('M-21 -3C-25 -18 -14 -28 2 -25Q20 -24 21 -11L17 -7Q-5 -14 -18 1Z', snow)
  paint(c, 'M-21 -11Q-9 -24 19 -15L20 -10Q-8 -16 -20 -6Z', scarf)
  line(c, -18, -4, -1, -13, scarf, 3)
  for (let i = 0; i < 6; i++) {
    const x = -15 + i * 5
    const y = -20 + x * x / 40
    line(c, x, y - 2, x + 3, y + 1, '#a81f35', 2.6)
  }
  c.restore()
  // The shoulder, hands and gun all pivot together. Recoil is coupled to the firing clock.
  c.rotate(tilt)
  c.translate(-p.flash * 45, 0)
  c.save(); c.translate(-2, 0); c.scale(.81, .81); drawGun(c, game.gun); c.restore()
  shape('M-17 -18Q-35 -13 -22 5L-10 10 7 7 5 -3 -11 -4Z', fabric)
  paint(c, 'M-25 -7Q-23 4 -10 4L-13 8 -20 5Z', fold)
  shape('M-9 1L6 -1 11 7 -6 11Z','#d8ba83')
  shape('M5 0Q17 -4 19 1L21 8 14 11 5 8Z', skin)
  shape('M39 6L52 5Q55 10 48 14L39 12Z', skin)
  if (p.flash > 0) {
    glow(c, 78, 0, 42 * p.flash / .09, GUNS[game.gun].color)
    paint(c, 'M76 -5L85 -4 92 -9 90 -3 107 0 90 3 95 8 82 4 76 5Z', '#ffffde')
  }
  c.restore()
  if (p.shield > 0) {
    disk(c, p.x, p.y, 75, '#58f9ee24', '#90fff5', 2.6)
    disk(c, p.x, p.y, 70, '#58f9ee10', '#bffffd88', 1)
  }
}

const cellColors = { virus: '#ff4361', cancer: '#ca58ff', spore: '#9af447', dart: '#ff943e', bud: '#ff7fce' }

/** Paint the organic details once per cell type. Each instance moves and spins independently. */
const cells = new Map<string, HTMLCanvasElement>()
export function cellArt(kind: Enemy['kind'], zone: Strike['zone']) {
  const color = kind === 'boss' ? zone.palette : cellColors[kind]
  const key = kind + color
  const cached = cells.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 360
  const c = canvas.getContext('2d')!
  c.translate(180, 180)
  c.lineCap = 'round'
  const boss = kind === 'boss'
  const shape = boss ? zone.art : undefined
  const spiky = kind === 'virus' || boss || kind === 'dart'
  glow(c, 0, 0, 178, color, 'ad')
  const count = shape ? { bloodstream: 16, lungs: 9, nerves: 8, marrow: 8, lymph: 6, core: 12 }[shape] : kind === 'dart' ? 7 : 11
  for (let i = 0; i < count; i++) {
    c.rotate(tau / count)
    const r = 112 + 12 * Math.sin(i * 14)
    if (shape === 'lungs') {
      disk(c, 0, -101, 37, '#114653', color, 6)
      disk(c, 0, -108, 23, color)
      disk(c, -6, -117, 9, snow)
    } else if (shape === 'nerves') {
      paint(c, 'M-22 -77L21 -128 7 -124 31 -163 -28 -106 -9 -110Z', color, '#bffffc', 5)
      disk(c, 32, -155, 6, snow)
    } else if (shape === 'marrow') {
      paint(c, 'M-41 -85L-43 -107 -21 -129 24 -129 44 -105 37 -79Z', '#a4492d', color, 6)
      paint(c, 'M-37 -101L-17 -122 21 -122 36 -103Z', '#ffdda4')
    } else if (shape === 'lymph') {
      paint(c, 'M-10 -66Q-89 -161 26 -147Q-31 -130 35 -67Z', color, '#a2fff2', 5)
      disk(c, 44, -136, 13, color, snow, 3)
    } else if (shape === 'core' && i % 2 === 0) {
      disk(c, 0, -91, 39, '#9a2366', color, 6)
      disk(c, -4, -100, 17, '#ffb5ce', snow, 4)
    } else if (spiky) {
      if (boss && i % 2 === 1 || kind === 'dart') {
        paint(c, 'M-27 -70L0 -148 32 -66Z', color, '#ffdb95', 5)
        paint(c, 'M0 -138L15 -72 -3 -71Z', '#ffffff92')
      } else {
        line(c, 0, -82, 0, -r, '#521533', 21)
        line(c, 0, -82, 0, -r, color, 15)
        line(c, -3, -85, -3, -r, '#ffffff70', 4)
        disk(c, 0, -r, 16, color, '#ffe5de', 4)
        disk(c, -3, -r - 5, 6, '#fffade')
      }
    } else {
      disk(c, 0, -78, 24 + 11 * Math.sin(i * 17), color, '#fff4ffbb', 3)
    }
  }
  const membrane = c.createRadialGradient(-26, -35, 4, 0, 0, 98)
  membrane.addColorStop(0, '#ffecbf')
  membrane.addColorStop(.26, color)
  membrane.addColorStop(.77, '#350d45')
  membrane.addColorStop(1, color)
  disk(c, 0, 0, 96, membrane, '#ffffffaa', 4)
  for (let i = 0; i < 25; i++) {
    const r = 57 + (i * 29 % 35)
    disk(c, Math.cos(i * 2.4) * r, Math.sin(i * 2.4) * r, 3 + i % 9, color + 'bd', '#ffffff72', 2)
  }
  if (kind === 'cancer' || kind === 'bud' || shape === 'core') {
    for (let i = 0; i < 3; i++) {
      c.rotate(tau / 3)
      disk(c, 0, -31, 28, '#581151', '#ff9bd2', 5)
      disk(c, -6, -35, 15, boss ? ink : '#ff55ad')
      if (boss) paint(c, 'M-6 -50L0 -35 -6 -20 -12 -35Z', '#ffef89')
      else disk(c, -9, -39, 7, snow)
    }
  } else {
    disk(c, 0, 0, 52, '#4c1749', color, 7)
    disk(c, 0, 0, 44, color, '#fff5cb', 3)
    glow(c, 0, 0, 60, '#fffd83', 'ff')
    disk(c, 0, 0, 23, boss ? ink : snow)
    if (boss) paint(c, 'M0 -25L9 0 0 25 -9 0Z', '#ffef89')
  }
  cells.set(key, canvas)
  return canvas
}

function cell(c: Ctx, e: Enemy, zone: Strike['zone'], time: number) {
  const boss = e.kind === 'boss'
  const r = e.radius
  c.save()
  c.translate(e.x, e.y)
  if (e.frost > 0) disk(c, 0, 0, r * 1.37, '#5eefff54', '#97edff', 2.6)
  if ((boss || e.kind === 'spore') && e.cooldown < .65) {
    disk(c, 0, 0, r * (1.25 + Math.max(0, e.cooldown)), '#ff254122', '#ff9f84', 3)
  }
  c.rotate((e.id % 2 ? 1 : -1) * time * (boss ? .38 : .86) + e.id)
  const size = r * 1.68
  c.drawImage(cellArt(e.kind, zone), -size, -size, 2 * size, 2 * size)
  if (e.hit) disk(c, 0, 0, r, '#fffbd79c')
  c.restore()
  if (e.hp < e.max && e.kind !== 'boss') {
    const color = cellColors[e.kind]
    line(c, e.x - 22, e.y - r - 13, e.x + 22, e.y - r - 13, ink, 6)
    line(c, e.x - 22, e.y - r - 13, e.x - 22 + 44 * e.hp / e.max, e.y - r - 13, color, 4)
  }
}

function pickup(c: Ctx, d: Strike['drops'][number], time: number) {
  const color = { heal: '#51ff9b', power: '#ffe15f', shield: '#5cfaff' }[d.type]
  c.save()
  c.translate(d.x, d.y + Math.sin(time * 4) * 5)
  glow(c, 0, 0, 50, color)
  disk(c, 0, 0, 22, '#0a2037', color, 2.6)
  if (d.type === 'heal') { line(c, -10, 0, 10, 0, color, 7); line(c, 0, -10, 0, 10, color, 7) }
  else if (d.type === 'power') paint(c, 'M1 -14L-10 2H-2L-4 14 11 -4H2L6 -14Z', color)
  else paint(c, 'M0 -13L11 -8Q11 8 0 14Q-11 8 -11 -8Z', color)
  c.restore()
}

export function render(c: Ctx, game: Strike, aim: Point | undefined, still: boolean) {
  const time = still ? 0 : game.clock
  c.clearRect(0, 0, game.width, HEIGHT)
  c.save()
  c.lineCap = 'round'
  if (!still && game.shake > 0) c.translate((Math.random() - .5) * game.shake, (Math.random() - .5) * game.shake)
  for (let i = 1; i <= 62; i++) {
    const x = (i * 227.39 + time * (7 + i % 23)) % game.width
    const y = (i * 151.24 + time * 4) % HEIGHT
    disk(c, x, y, i % 5 === 0 ? 4 : 1.6, '#a4f4ff52', '#f0fffd55')
  }
  for (const h of game.hazards) {
    const t = 1 - h.remaining / h.duration
    disk(c, h.x, h.y, h.radius, 'rgba(239,33,64,' + (.12 + .35 * t) + ')', '#ff574d', 4)
    c.setLineDash([12, 10])
    disk(c, h.x, h.y, h.radius - 7, 'transparent', '#ffdda0', 3)
    c.setLineDash([])
    disk(c, h.x, h.y, h.radius * t, '#ff922229', '#ffb341', 5)
  }
  for (const d of game.drops) pickup(c, d, time)
  for (const e of game.enemies) cell(c, e, game.zone, time)
  for (const s of game.shots) {
    const bad = s.gun < 0
    const color = bad ? '#ff344e' : GUNS[s.gun].color
    const r = bad ? 10 : s.gun === 3 ? 13 : 5
    const tail = polarTail(s, s.angle, bad ? 19 : 37)
    line(c, s.x, s.y, tail.x, tail.y, color + '77', r * 1.4)
    if (!bad) line(c, s.x, s.y, tail.x, tail.y, color, r * .72)
    glow(c, s.x, s.y, r * 3.3, color)
    disk(c, s.x, s.y, r, bad ? '#ff3059' : snow, bad ? '#fff197' : color, 2)
  }
  for (const f of game.effects) {
    if (still && (f.type === 'spark' || f.type === 'points')) continue
    const age = f.duration - f.life
    const t = age / f.duration
    c.globalAlpha = 1 - t
    if (f.type === 'spark') {
      const fade = (1 - Math.exp(-age * 5)) / 5
      line(c, f.x + f.dx * fade, f.y + f.dy * fade, f.x + f.dx * (fade + .025), f.y + f.dy * (fade + .025), f.color, f.radius)
    } else if (f.type === 'points') {
      c.font = 'italic 900 23px Arial'
      c.textAlign = 'center'
      c.lineWidth = 4; c.strokeStyle = ink
      c.strokeText('+' + f.radius, f.x, f.y - t * 72)
      c.fillStyle = f.color
      c.fillText('+' + f.radius, f.x, f.y - t * 72)
    } else if (f.type === 'ring') {
      disk(c, f.x, f.y, f.radius * (1 - (1 - t) ** 3), f.color + '22', f.color, 6 * (1 - t))
    } else {
      c.beginPath(); c.moveTo(f.x, f.y)
      if (f.type === 'bolt') {
        for (let i = 1; i < 10; i++) c.lineTo(f.x + f.dx * i / 10 + Math.sin(i * 11) * 10, f.y + f.dy * i / 10 + Math.cos(i * 7) * 10)
      }
      c.lineTo(f.x + f.dx, f.y + f.dy)
      for (const [width, color] of [[3, f.color + '66'], [1.6, f.color], [.6, snow]] as const) {
        c.strokeStyle = color; c.lineWidth = width * f.radius * (1 - t); c.stroke()
      }
    }
    c.globalAlpha = 1
  }
  hero(c, game, time)
  const p = game.player
  if (p.dash > 0) {
    c.beginPath(); c.arc(p.x, p.y + 37, 42, .25 * Math.PI, (.25 + .5 * (1 - p.dash / DASH_TIME)) * Math.PI)
    c.lineWidth = 4; c.strokeStyle = '#65f5ff'; c.stroke()
  }
  if (aim) {
    disk(c, aim.x, aim.y, 16, '#00000040', '#fff5c0', 2)
    disk(c, aim.x, aim.y, 3, '#fff5c0')
    for (let i = 0; i < 4; i++) {
      const from = polarTail(aim, i * tau / 4, 12), to = polarTail(aim, i * tau / 4, 23)
      line(c, from.x, from.y, to.x, to.y, snow, 2)
    }
  }
  c.restore()
}

function polarTail(point: Point, angle: number, length: number) {
  return { x: point.x - Math.cos(angle) * length, y: point.y - Math.sin(angle) * length }
}
