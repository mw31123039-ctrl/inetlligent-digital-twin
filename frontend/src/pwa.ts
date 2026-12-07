/**
 * Lets the built app be installed and opened without a connection (see pwa/service-worker.js).
 * Only in a production build, and only where browsers allow it (https or this computer):
 * during development the service worker would keep serving old files.
 */
export function registerServiceWorker(env = { prod: import.meta.env.PROD }, place: Pick<Location, 'protocol' | 'hostname'> = window.location) {
  if (!env.prod || !('serviceWorker' in navigator)) return false
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(place.hostname)
  if (place.protocol !== 'https:' && !(place.protocol === 'http:' && local)) return false
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined) }, { once: true })
  return true
}
