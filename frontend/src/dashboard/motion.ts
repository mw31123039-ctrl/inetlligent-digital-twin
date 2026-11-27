import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'

/**
 * Resolves whether motion should be reduced: the `reducedMotion` prop, the OS
 * `prefers-reduced-motion` setting, or a `.reduced-motion` class on an ancestor.
 */
export function useReducedMotion(prop: () => boolean, root: Ref<HTMLElement | null>) {
  const canMatch = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  const mediaReduce = ref(canMatch && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const ancestorReduce = ref(false)
  let mql: MediaQueryList | null = null
  let observer: MutationObserver | null = null
  const onMedia = () => { mediaReduce.value = !!mql?.matches }
  const checkAncestors = () => { ancestorReduce.value = !!root.value?.parentElement?.closest('.reduced-motion') }

  onMounted(() => {
    if (canMatch) {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)')
      onMedia()
      mql.addEventListener('change', onMedia)
    }
    checkAncestors()
    if (typeof MutationObserver !== 'undefined' && root.value) {
      observer = new MutationObserver(checkAncestors)
      for (let el = root.value.parentElement; el; el = el.parentElement) observer.observe(el, { attributes: true, attributeFilter: ['class'] })
    }
  })
  onBeforeUnmount(() => { mql?.removeEventListener('change', onMedia); observer?.disconnect() })

  return computed(() => prop() || mediaReduce.value || ancestorReduce.value)
}

/** Tracks `document.visibilityState` so timers can pause while the tab is hidden. */
export function usePageVisible() {
  const visible = ref(typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
  const update = () => { visible.value = document.visibilityState !== 'hidden' }
  onMounted(() => document.addEventListener('visibilitychange', update))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', update))
  return visible
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/** Animated count-up toward `target`. Shows the final value directly when motion is reduced. */
export function useCountUp(target: () => number, reduce: Ref<boolean>, duration = 900) {
  const shown = ref(reduce.value ? target() : 0)
  let raf = 0
  const run = (to: number) => {
    cancelAnimationFrame(raf)
    if (reduce.value || typeof requestAnimationFrame === 'undefined') { shown.value = to; return }
    const from = shown.value
    if (from === to) return
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      shown.value = from + (to - from) * easeOutCubic(t)
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }
  onMounted(() => run(target()))
  watch(target, to => run(to))
  watch(reduce, r => { if (r) { cancelAnimationFrame(raf); shown.value = target() } })
  onBeforeUnmount(() => cancelAnimationFrame(raf))
  return shown
}
