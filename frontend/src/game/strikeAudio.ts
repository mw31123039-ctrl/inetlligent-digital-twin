import type { Sound } from './strike'

/** Short synthesized arcade effects and a bass sequence. All sound starts from user interaction. */
export class StrikeAudio {
  private context?: AudioContext
  private beat = 0
  private next = 0
  private lastPop = 0
  enabled = true

  activate() {
    if (!this.enabled || typeof AudioContext === 'undefined') return
    try {
      this.context ??= new AudioContext()
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
    } catch { this.enabled = false }
  }

  private tone(start: number, end: number, duration: number, volume: number, type: OscillatorType = 'sine', offset = 0) {
    const c = this.context
    if (!c || !this.enabled || c.state !== 'running') return
    const t = c.currentTime + offset
    const wave = c.createOscillator(), fade = c.createGain()
    wave.type = type
    wave.frequency.setValueAtTime(start, t)
    wave.frequency.exponentialRampToValueAtTime(end, t + duration)
    fade.gain.setValueAtTime(.0001, t)
    fade.gain.exponentialRampToValueAtTime(volume, t + .009)
    fade.gain.exponentialRampToValueAtTime(.0001, t + duration)
    wave.connect(fade).connect(c.destination)
    wave.start(t); wave.stop(t + duration)
  }

  music(boss: boolean) {
    const c = this.context
    if (!c || !this.enabled || c.currentTime < this.next) return
    this.next = c.currentTime + (boss ? .135 : .164)
    const i = this.beat++ % 32
    const bass = [82.41, 65.41, 98, 73.42][Math.floor(i / 8)]
    if (i % 4 === 0) this.tone(130, 34, .24, .105)
    if (i % 8 !== 6) this.tone(bass, bass * .97, .19, .043, 'triangle')
    if (i % 2) this.tone(bass * [4, 6, 8, 12][i % 5 % 4], bass * 4, .17, .019)
  }

  play(event: Sound, gun = 0) {
    if (!this.enabled || !this.context) return
    if (event === 'shot') {
      this.tone([740, 340, 1270, 185, 1740, 995][gun], gun === 5 ? 44 : 92, [.12, .25, .19, .45, .13, .54][gun], .094, 'triangle')
      if (gun === 1 || gun === 3) this.tone(113, 28, .27, .18)
    } else if (event === 'pop') {
      if (this.context.currentTime - this.lastPop < .035) return
      this.lastPop = this.context.currentTime
      this.tone(233, 54, .2, .13)
    } else if (event === 'hit' || event === 'boom') {
      this.tone(133, 25, .43, .23)
      this.tone(event === 'hit' ? 220 : 82, 36, .33, .047, 'sawtooth')
    } else if (event === 'warning') {
      this.tone(494, 494, .19, .09)
      this.tone(494, 494, .19, .09, 'sine', .22)
    } else if (event === 'dash') this.tone(120, 1380, .22, .088, 'triangle')
    else if (event === 'swap') this.tone(430, 960, .09, .05)
    else {
      const melody = { clear: [392, 494, 587, 784, 988], lost: [330, 294, 220, 165], bonus: [660, 880], boss: [146, 110, 146] }[event]
      melody.forEach((f, i) => this.tone(f, f * .98, .42, .095, 'triangle', .119 * i))
    }
  }

  dispose() {
    if (this.context) void this.context.close().catch(() => {})
  }
}
