<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, triggerRef } from 'vue'
import { ArrowLeft, Check, ChevronsRight, CircleHelp, Crosshair, Gamepad2, Heart, ListOrdered, LockKeyhole, Maximize, Minimize, Pause, Play, RotateCcw, Shield, Star, Trophy, Volume2, VolumeX, X, Zap } from '@lucide/vue'
import { t } from '../i18n'
import { DASH_TIME, GUNS, HEIGHT, readProgress, SAVE_ID, Strike, type Point, ZONES } from './strike'
import { cellArt, drawGun, render } from './strikeArt'
import { StrikeAudio } from './strikeAudio'
import './strike.css'

const props = defineProps<{ reducedMotion: boolean }>()
type Scene = 'title' | 'levels' | 'help' | 'playing' | 'pause' | 'clear' | 'lost'
const scene = ref<Scene>('title')
const game = shallowRef<Strike>()
const screen = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const overlay = ref<HTMLElement>()
const sound = new StrikeAudio()
const audible = ref(true), auto = ref(false), full = ref(false), touch = ref(false)
const selected = ref(0)
const storageIssue = ref(false)
function load() {
  try { return readProgress(localStorage.getItem(SAVE_ID)) }
  catch { storageIssue.value = true; return readProgress(null) }
}
const progress = ref(load())
const unlocked = computed(() => {
  const first = progress.value.stars.findIndex(n => n === 0)
  return first === -1 ? ZONES.length - 1 : first
})
const level = ref(unlocked.value)
const best = computed(() => progress.value.scores.reduce((a, b) => a + b, 0))
const onTitle = computed(() => !game.value)
const number = (n: number) => String(n + 1).padStart(2, '0')
const scoreText = (n: number) => n.toLocaleString('en-US')
const last = computed(() => level.value === ZONES.length - 1)
const aim = shallowRef<Point>()
const keys = new Set<string>()
let drag: { id: number; touch: boolean; start: Point; current: Point } | undefined
let tap: { aim?: Point } | undefined
let dash = false
let raf = 0, then = 0, elapsed = 0, hudTime = 0
let observer: ResizeObserver
let landscape: MediaQueryList
let fitPhone = false
let previous: Scene = 'title'
let width = 1200
const step = 1 / 120

function gunIcon(el: unknown, index: number) {
  if (!(el instanceof HTMLCanvasElement) || el.dataset.drawn) return
  const c = el.getContext('2d')!
  el.dataset.drawn = '1'
  c.translate(10, 50); c.scale(2.15, 2.15)
  drawGun(c, index)
}
function portrait(el: unknown, i: number) {
  if (!(el instanceof HTMLCanvasElement) || el.dataset.drawn) return
  el.dataset.drawn = '1'
  el.getContext('2d')!.drawImage(cellArt('boss', ZONES[i]), 0, 0, 144, 144)
}
function paint() {
  const c = canvas.value?.getContext('2d')
  if (game.value && c) render(c, game.value, aim.value, props.reducedMotion)
}
function size() {
  const el = canvas.value
  if (!el || !el.clientWidth || !el.clientHeight) return
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  width = HEIGHT * el.clientWidth / el.clientHeight
  el.width = Math.round(el.clientWidth * ratio)
  el.height = Math.round(el.clientHeight * ratio)
  el.getContext('2d')?.setTransform(el.width / width, 0, 0, el.height / HEIGHT, 0, 0)
  game.value?.resize(width)
  paint()
}
function resetControls() {
  keys.clear()
  drag = undefined
  tap = undefined
  aim.value = undefined
  dash = false
}
function finish(run: Strike) {
  scene.value = run.phase === 'clear' ? 'clear' : 'lost'
  const saved = progress.value
  saved.scores[run.level] = Math.max(saved.scores[run.level], run.score)
  saved.stars[run.level] = Math.max(saved.stars[run.level], run.stars)
  try { localStorage.setItem(SAVE_ID, JSON.stringify(saved)) }
  catch { storageIssue.value = true }
  resetControls()
  focusPanel()
}
const axis = (neg: string, pos: string, left: string, right: string) =>
  Number(keys.has(pos) || keys.has(right)) - Number(keys.has(neg) || keys.has(left))
function frame(now: number) {
  const run = game.value
  if (!run || scene.value !== 'playing') return
  elapsed += Math.min(.09, Math.max(0, (now - then) / 1000))
  then = now
  let move = { x: axis('KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'), y: axis('KeyW', 'KeyS', 'ArrowUp', 'ArrowDown') }
  if (drag?.touch) {
    move = { x: (drag.current.x - drag.start.x) / 55, y: (drag.current.y - drag.start.y) / 55 }
  }
  while (elapsed >= step) {
    const manual = drag && !drag.touch ? drag.current : (!auto.value && !keys.has('Space') ? aim.value : undefined)
    run.step({ move, aim: tap ? tap.aim : manual, fire: auto.value || keys.has('Space') || !!drag || !!tap, dash }, step)
    tap = undefined
    dash = false
    elapsed -= step
  }
  sound.music(run.bossEntered)
  paint()
  if (now - hudTime > 65 || run.phase !== 'playing') { triggerRef(game); hudTime = now }
  if (run.phase !== 'playing') { finish(run); return }
  raf = requestAnimationFrame(frame)
}
function resume() {
  if (!game.value || game.value.phase !== 'playing') return
  sound.activate()
  resetControls()
  scene.value = 'playing'
  canvas.value?.focus({ preventScroll: true })
  then = performance.now()
  elapsed = 0
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(frame)
}
async function start(index: number) {
  if (index > unlocked.value || index < 0) return
  level.value = index
  const run = new Strike(index, width)
  run.gun = selected.value
  run.sound = event => sound.play(event, run.gun)
  game.value = run
  scene.value = 'playing'
  fitLandscape()
  sound.activate()
  await nextTick()
  if (game.value !== run || scene.value !== 'playing') return
  size()
  run.player.x = width * .25
  if (!full.value) screen.value?.querySelector('.cs-machine')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  resume()
}
function focusPanel() {
  void nextTick(() => {
    const button = overlay.value?.querySelector<HTMLButtonElement>('.cs-primary, .cs-close')
    button?.focus({ preventScroll: true })
  })
}
function pause() {
  if (scene.value !== 'playing') return
  cancelAnimationFrame(raf)
  scene.value = 'pause'
  resetControls()
  focusPanel()
}
function title() {
  cancelAnimationFrame(raf)
  game.value = undefined
  fitLandscape()
  scene.value = 'title'
  resetControls()
  void nextTick(() => screen.value?.querySelector<HTMLButtonElement>('.cs-start')?.focus({ preventScroll: true }))
}
function more(view: 'help' | 'levels') {
  previous = scene.value
  scene.value = view
  focusPanel()
}
function back() {
  scene.value = previous
  if (previous === 'title') title()
  else focusPanel()
}
function select(i: number) {
  selected.value = i
  if (game.value) game.value.selectGun(i)
  if (game.value && scene.value === 'playing') canvas.value?.focus({ preventScroll: true })
}
function toggleSound() {
  audible.value = !audible.value
  sound.enabled = audible.value
  if (audible.value) { sound.activate(); sound.play('swap') }
}
// Fit the whole arena when a phone rotates and the workspace header would obscure controls.
function fitLandscape() {
  if (document.fullscreenElement || (full.value && !fitPhone)) return
  fitPhone = !!game.value && landscape.matches
  full.value = fitPhone
}
async function toggleFull() {
  if (!screen.value) return
  fitPhone = false
  if (document.fullscreenElement === screen.value) { await document.exitFullscreen(); return }
  if (full.value) { full.value = false; return }
  try { await screen.value.requestFullscreen() }
  catch { full.value = true }
}
function fullChange() { full.value = document.fullscreenElement === screen.value }
function visibility() { if (document.hidden) pause() }
function keyDown(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open], [aria-modal="true"]:not(.cs-modal)')) return
  if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')) return
  if (e.code === 'Escape' && full.value && !document.fullscreenElement) { full.value = false; return }
  if (!e.repeat && (e.code === 'Escape' || e.code === 'KeyP')) {
    if (scene.value === 'playing') pause()
    else if (scene.value === 'pause') resume()
    else if (scene.value === 'help' || scene.value === 'levels') back()
    return
  }
  if ((scene.value === 'title' || scene.value === 'playing') && /^Digit[1-6]$/.test(e.code)) select(Number(e.code.slice(-1)) - 1)
  if (scene.value !== 'playing') return
  if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
  if (['Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyA','KeyD','KeyS','KeyW','ShiftLeft','ShiftRight'].includes(e.code)) {
    e.preventDefault()
    keys.add(e.code)
    if (!e.repeat && e.code.startsWith('Shift')) dash = true
  }
}
function keyUp(e: KeyboardEvent) { keys.delete(e.code) }
function pointer(e: PointerEvent) {
  const rect = canvas.value!.getBoundingClientRect()
  return { x: (e.clientX - rect.left) / rect.width * width, y: (e.clientY - rect.top) / rect.height * HEIGHT }
}
function down(e: PointerEvent) {
  if (scene.value !== 'playing' || drag || e.button !== 0) return
  const el = canvas.value!
  el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId)
  const start = pointer(e)
  const handheld = e.pointerType !== 'mouse'
  if (handheld) { touch.value = true; aim.value = undefined }
  else aim.value = start
  // A quick click may begin and end between frames.
  tap = { aim: aim.value }
  drag = { id: e.pointerId, touch: handheld, start, current: start }
}
function motion(e: PointerEvent) {
  if (scene.value !== 'playing') return
  if (e.pointerType === 'mouse') aim.value = pointer(e)
  if (drag?.id === e.pointerId) drag.current = pointer(e)
}
function release(e: PointerEvent) { if (drag?.id === e.pointerId) drag = undefined }
onMounted(() => {
  touch.value = matchMedia('(pointer:coarse)').matches
  auto.value = touch.value
  landscape = matchMedia('(pointer:coarse) and (max-height:540px) and (orientation:landscape)')
  landscape.addEventListener('change', fitLandscape)
  observer = new ResizeObserver(size)
  observer.observe(canvas.value!)
  window.addEventListener('keydown', keyDown)
  window.addEventListener('keyup', keyUp)
  window.addEventListener('blur', pause)
  document.addEventListener('visibilitychange', visibility)
  document.addEventListener('fullscreenchange', fullChange)
})
onBeforeUnmount(() => {
  observer.disconnect()
  landscape.removeEventListener('change', fitLandscape)
  cancelAnimationFrame(raf)
  window.removeEventListener('keydown', keyDown)
  window.removeEventListener('keyup', keyUp)
  window.removeEventListener('blur', pause)
  document.removeEventListener('visibilitychange', visibility)
  document.removeEventListener('fullscreenchange', fullChange)
  sound.dispose()
})
</script>

<template>
  <section ref="screen" class="cell-strike" :class="{ 'cs-full': full, 'cs-active': !!game, 'cs-still': reducedMotion }" :aria-label="t('Cell Strike')">
    <div class="cs-machine">
      <div class="cs-stage" :class="{ 'cs-cover': onTitle }">
        <div v-if="game" class="cs-vessel" :class="'cs-' + game.zone.art"></div>
        <canvas ref="canvas" v-show="game" class="cs-arena" tabindex="0" :aria-label="t('Move with WASD or the arrow keys. Hold Space to fire.')"
          @pointerdown="down" @pointermove="motion" @pointerup="release" @lostpointercapture="release" @pointercancel="release" @pointerleave="aim = undefined" @contextmenu.prevent />
        <div v-if="scene === 'title'" class="cs-hero">
          <div class="cs-tag"><i></i>{{ t('Arcade shooter') }}</div>
          <h1 aria-label="Cell Strike" dir="ltr"><span>CELL</span><span>STRIKE</span></h1>
          <p>{{ t('Join Roj to blast viruses and cancer cells inside the human body.') }}</p>
          <div class="cs-cta">
            <button class="cs-primary cs-start" @click="start(level)"><Play :size="22" fill="currentColor" />{{ t('Play level {n}', { n: number(level) }) }}</button>
            <button class="cs-secondary" @click="more('levels')"><ListOrdered :size="21" />{{ t('Levels') }}</button>
          </div>
        </div>
        <div v-if="scene === 'title' || scene === 'playing'" class="cs-top">
          <div v-if="!game" class="cs-record"><Trophy :size="18" /><span>{{ t('Best score') }}</span><b>{{ scoreText(best) }}</b></div>
          <template v-else>
            <div class="cs-vitals">
              <div><Heart :size="17" fill="currentColor" /><b>{{ game.player.hp }}</b><span>/ 100</span></div>
              <div class="cs-bar"><i :style="{ width: game.player.hp + '%' }"></i></div>
            </div>
            <div class="cs-mission">
              <b>{{ t('Level {n}', { n: number(level) }) }} · {{ t(game.bossEntered ? game.zone.boss : game.zone.name) }}</b>
              <div v-if="game.boss" class="cs-bar cs-boss"><i :style="{ width: 100 * game.boss.hp / game.boss.max + '%' }"></i></div>
              <div v-else class="cs-bar cs-level"><i :style="{ width: 100 * game.killed / game.zone.count + '%' }"></i></div>
            </div>
            <div class="cs-points"><Trophy :size="17" />{{ scoreText(game.score) }}<b v-if="game.multiplier > 1">×{{ game.multiplier }}</b></div>
          </template>
          <div class="cs-tools">
            <button v-if="!game" :title="t('How to play')" :aria-label="t('How to play')" @click="more('help')"><CircleHelp /></button>
            <button class="cs-sound" :title="t(audible ? 'Mute' : 'Enable sound')" :aria-label="t(audible ? 'Mute' : 'Enable sound')" @click="toggleSound"><Volume2 v-if="audible" /><VolumeX v-else /></button>
            <button :aria-label="t(full ? 'Exit fullscreen' : 'Fullscreen')" :title="t(full ? 'Exit fullscreen' : 'Fullscreen')" @click="toggleFull"><Minimize v-if="full" /><Maximize v-else /></button>
            <button v-if="game" :aria-label="t('Pause')" :title="t('Pause')" @click="pause"><Pause fill="currentColor" /></button>
          </div>
        </div>
        <div v-if="game && scene === 'playing'" class="cs-bottom">
          <button :aria-pressed="auto" @click="auto = !auto; canvas?.focus({preventScroll:true})"><Crosshair />{{ t(auto ? 'Auto fire on' : 'Auto fire off') }}</button>
          <div v-if="game.clock < 4 && !auto && !game.shots.length && !game.killed" class="cs-tutorial">{{ t('Hold click to shoot or Space to auto-aim.') }}</div>
          <div v-else class="cs-bonuses">
            <b v-if="game.player.power"><Zap />{{ Math.ceil(game.player.power) }}</b>
            <b v-if="game.player.shield > .42"><Shield />{{ Math.ceil(game.player.shield) }}</b>
          </div>
          <button :disabled="!!game.player.dash" class="cs-dash" @click="dash = true; canvas?.focus({preventScroll:true})">
            <ChevronsRight />{{ game.player.dash ? game.player.dash.toFixed(1) + 's' : t('Dash') }}
            <i :style="{width: 100 * (1 - game.player.dash / DASH_TIME) + '%'}"></i>
          </button>
        </div>
        <div v-if="scene !== 'title' && scene !== 'playing'" ref="overlay" class="cs-overlay">
          <div v-if="scene === 'levels'" class="cs-panel cs-list">
            <header><h2>{{ t('Select level') }}</h2><button class="cs-close" :aria-label="t('Back')" @click="back"><X /></button></header>
            <div class="cs-zones">
              <button v-for="(zone, i) in ZONES" :key="zone.name" :disabled="i > unlocked" :class="{ 'cs-current': i === level }" @click="start(i)">
                <canvas :ref="el => portrait(el, i)" width="144" height="144" aria-hidden="true"></canvas>
                <span><small>{{ t('Level {n}', {n:number(i)}) }}</small><strong>{{ t(zone.name) }}</strong>
                  <span v-if="progress.stars[i]" class="cs-stars"><Star v-for="n in 3" :key="n" :fill="n <= progress.stars[i] ? 'currentColor' : 'none'" /></span>
                  <small v-else>{{ t(zone.boss) }}</small></span>
                <LockKeyhole v-if="i > unlocked" :size="17" /><Play v-else :size="16" fill="currentColor" />
              </button>
            </div>
          </div>
          <div v-else-if="scene === 'help'" class="cs-panel cs-help">
            <header><h2>{{ t('How to play') }}</h2><button class="cs-close" :aria-label="t('Back')" @click="back"><X /></button></header>
            <p>{{ t('Clear each wave and defeat the boss to unlock the next level. Finish with more health to earn more stars.') }}</p>
            <p><Gamepad2 /> {{ t('Move with WASD or the arrow keys. Hold Space to fire.') }}</p>
            <p><Crosshair /> {{ t('Hold the mouse button to aim. On touchscreens, drag to fly and fire at the nearest enemy.') }}</p>
            <p><ChevronsRight /> {{ t('Shift to dash through danger. Press 1–6 to switch guns and P to pause.') }}</p>
            <p><Zap /> {{ t('Collect green crosses for health, shields for protection and lightning for rapid fire.') }}</p>
            <p><Shield /> {{ t('Dodge the glowing rings before they explode.') }}</p>
          </div>
          <div v-else-if="game" class="cs-panel cs-result" role="status">
            <div class="cs-tag">{{ t('Level {n}', {n:number(level)}) }} · {{ t(game.zone.name) }}</div>
            <h2>{{ t(scene === 'pause' ? 'Paused' : scene === 'lost' ? 'Try again' : last ? 'Mission complete' : 'Level clear') }}</h2>
            <div v-if="scene === 'clear'" class="cs-stars"><Star v-for="n in 3" :key="n" :fill="n <= game.stars ? 'currentColor' : 'none'" /></div>
            <p class="cs-finalscore"><Trophy :size="20" />{{ scoreText(game.score) }}</p>
            <button v-if="scene === 'pause'" class="cs-home" @click="toggleSound"><Volume2 v-if="audible" /><VolumeX v-else />{{ t(audible ? 'Mute' : 'Enable sound') }}</button>
            <div class="cs-cta">
              <button v-if="scene === 'pause'" class="cs-primary" @click="resume"><Play fill="currentColor" />{{ t('Resume') }}</button>
              <button v-else-if="scene === 'clear' && !last" class="cs-primary" @click="start(level + 1)">{{ t('Next level') }}<ChevronsRight /></button>
              <button v-else class="cs-primary" @click="start(level)"><RotateCcw />{{ t('Replay level') }}</button>
              <button v-if="scene === 'pause'" class="cs-secondary" @click="more('help')"><CircleHelp />{{ t('How to play') }}</button>
              <button v-else class="cs-secondary" @click="more('levels')"><ListOrdered />{{ t('Levels') }}</button>
            </div>
            <button class="cs-home" @click="title"><ArrowLeft :size="16" />{{ t('Main menu') }}</button>
          </div>
        </div>
      </div>
      <div class="cs-loadout">
        <div class="cs-info"><strong>{{ t('Arsenal') }}</strong><i></i><span :style="{color:GUNS[selected].color}">{{ t(GUNS[selected].name) }}</span><span>· {{ t(GUNS[selected].effect) }}</span></div>
        <div class="cs-guns" :aria-label="t('Arsenal')" role="group" dir="ltr">
          <button v-for="(gun,i) in GUNS" :key="gun.name" :style="{ '--accent': gun.color }" :aria-pressed="i === selected"
            :aria-description="t(gun.effect)" :title="t(gun.effect)" @click="select(i)">
            <kbd>{{ i+1 }}</kbd><Check v-if="selected === i" :size="16" />
            <canvas :ref="el=>gunIcon(el,i)" width="236" height="100" aria-hidden="true"></canvas>
            <span>{{ t(gun.name) }}</span>
          </button>
        </div>
      </div>
    </div>
    <div class="cs-hints">
      <span v-if="storageIssue">{{ t('Scores will only last for this session.') }}</span>
      <span v-else-if="touch">{{ t('Drag to move and fire. Tap a gun to switch.') }}</span>
      <template v-else>
        <span><kbd>WASD</kbd>{{ t('Move') }}</span><span><kbd>{{ t('Mouse') }}</kbd>{{ t('Aim and fire') }}</span>
        <span><kbd>1–6</kbd>{{ t('Switch guns') }}</span><span><kbd>Shift</kbd>{{ t('Dash') }}</span><span><kbd>P</kbd>{{ t('Pause') }}</span>
      </template>
    </div>
  </section>
</template>
