import { onBeforeUnmount, onMounted, ref, watch, type App, type Directive, type Ref } from 'vue'

/** True when the OS asks for reduced motion or the in-app "Reduce motion" setting is on. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true
  try { if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true } catch {}
  return !!document.querySelector('.app-shell.reduced-motion')
}

/* ---------- v-reveal: fade/rise into view once (IntersectionObserver) ----------
 * Content is visible by default; the hidden state is only added by JS when it can be undone.
 * `v-reveal` animates the element, `v-reveal.stagger` animates its children one after another. */
type RevealEl = HTMLElement & { __revealObserver?: IntersectionObserver }
function show(el: RevealEl) { el.classList.remove('reveal-pending'); el.classList.add('revealed'); el.__revealObserver?.disconnect(); delete el.__revealObserver }
export const vReveal: Directive<RevealEl, number | undefined> = {
  mounted(el, binding) {
    el.dataset.reveal = binding.modifiers.stagger ? 'stagger' : ''
    if (binding.value) el.style.setProperty('--reveal-delay', `${binding.value}ms`)
    if (binding.modifiers.stagger) Array.from(el.children).forEach((child, index) => (child as HTMLElement).style.setProperty('--reveal-index', String(index)))
    if (typeof IntersectionObserver === 'undefined' || prefersReducedMotion()) { el.classList.add('revealed'); return }
    el.classList.add('reveal-pending')
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) show(el) }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 })
    el.__revealObserver = observer
    observer.observe(el)
  },
  unmounted(el) { el.__revealObserver?.disconnect(); delete el.__revealObserver },
}

/* ---------- v-page-motion: restart a short fade/rise on <main> when the bound page changes ----------
 * Uses a CSS animation (no fill) so no transform remains on the ancestor of fixed elements. */
export const vPageMotion: Directive<HTMLElement, unknown> = {
  updated(el, binding) {
    if (binding.value === binding.oldValue || prefersReducedMotion()) return
    el.classList.remove('page-enter')
    void el.offsetWidth
    el.classList.add('page-enter')
  },
  mounted(el) { el.addEventListener('animationend', event => { if (event.target === el) el.classList.remove('page-enter') }) },
}

/* ---------- useCountUp: animate a number towards its target; the target is always the end state ---------- */
export function useCountUp(source: () => number, duration = 700): Ref<number> {
  const shown = ref(0)
  let frame = 0
  function animate(to: number) {
    cancelAnimationFrame(frame)
    const from = shown.value
    if (from === to || prefersReducedMotion() || typeof requestAnimationFrame === 'undefined' || document.hidden) { shown.value = to; return }
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      shown.value = t >= 1 ? to : Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3)))
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }
  onMounted(() => animate(source()))
  watch(source, animate)
  onBeforeUnmount(() => { cancelAnimationFrame(frame); shown.value = source() })
  return shown
}

/* ---------- v-tooltip: accessible tooltip on hover and keyboard focus, dismissed with Esc ---------- */
type TipState = { node: HTMLDivElement; text: string; timer: number; cleanup: () => void; setText: () => void }
type TipEl = HTMLElement & { __tip?: TipState }
let tipCount = 0
export const vTooltip: Directive<TipEl, string> = {
  mounted(el, binding) {
    const node = document.createElement('div')
    node.className = 'ht-tooltip'
    node.setAttribute('role', 'tooltip')
    node.id = `ht-tooltip-${++tipCount}`
    node.hidden = true
    document.body.appendChild(node)
    const state: TipState = { node, text: binding.value, timer: 0, cleanup: () => {}, setText: () => {} }
    el.__tip = state
    const setText = state.setText = () => {
      node.textContent = state.text
      // Avoid announcing the same words twice: only describe the button when the tooltip adds something.
      if (state.text && state.text !== el.getAttribute('aria-label')) el.setAttribute('aria-describedby', node.id)
      else if (el.getAttribute('aria-describedby') === node.id) el.removeAttribute('aria-describedby')
    }
    setText()
    const place = () => {
      const rect = el.getBoundingClientRect(), tip = node.getBoundingClientRect()
      const left = Math.min(window.innerWidth - tip.width - 8, Math.max(8, rect.left + rect.width / 2 - tip.width / 2))
      const below = rect.bottom + 8 + tip.height < window.innerHeight
      node.style.left = `${left}px`
      node.style.top = `${below ? rect.bottom + 8 : rect.top - tip.height - 8}px`
    }
    const open = () => {
      if (!state.text || el.getAttribute('aria-expanded') === 'true') return
      node.hidden = false
      node.classList.toggle('no-motion', prefersReducedMotion())
      place()
      void node.offsetWidth
      node.classList.add('visible')
      document.addEventListener('keydown', onKey, true)
    }
    const close = () => { clearTimeout(state.timer); node.classList.remove('visible'); node.hidden = true; document.removeEventListener('keydown', onKey, true) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !node.hidden) close() }
    const enter = () => { clearTimeout(state.timer); state.timer = window.setTimeout(open, 350) }
    const focus = () => { let visible = true; try { visible = el.matches(':focus-visible') } catch {} if (visible) open() }
    el.addEventListener('mouseenter', enter); el.addEventListener('mouseleave', close)
    el.addEventListener('focus', focus); el.addEventListener('blur', close); el.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    state.cleanup = () => {
      close(); window.removeEventListener('scroll', close, true)
      el.removeEventListener('mouseenter', enter); el.removeEventListener('mouseleave', close)
      el.removeEventListener('focus', focus); el.removeEventListener('blur', close); el.removeEventListener('click', close)
      node.remove()
    }
  },
  updated(el, binding) {
    const state = el.__tip
    if (!state || binding.value === state.text) return
    state.text = binding.value
    state.setText()
  },
  unmounted(el) { el.__tip?.cleanup(); delete el.__tip },
}

export function installMotion(app: App) {
  app.directive('reveal', vReveal)
  app.directive('page-motion', vPageMotion)
  app.directive('tooltip', vTooltip)
}

declare module 'vue' {
  interface ComponentCustomProperties {
    vReveal: typeof vReveal
    vPageMotion: typeof vPageMotion
    vTooltip: typeof vTooltip
  }
}
