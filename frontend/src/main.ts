import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import './body-parts.css'
import './eye/eye.css'
import './eye/chat.css'
import './eye/care.css'
import './twin/twin.css'
import './readability.css'
import './theme.css'
import './motion.css'
import './explorer-theme.css'
import { installMotion } from './motion'
import { installI18n, locale } from './i18n'
import { loadTranslations } from './i18n/translations'
import '@fontsource-variable/noto-sans-arabic'
import './rtl.css'
import { registerServiceWorker } from './pwa'

try {
  const stored = localStorage.getItem('humantwin.theme')
  document.documentElement.dataset.theme = stored === 'dark' || stored === 'light' ? stored : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
} catch { document.documentElement.dataset.theme = 'light' }

const app = createApp(App)
installMotion(app)
installI18n(app)
// Kurdish/Arabic visitors wait for their tables so the first paint is already translated.
;(locale.value === 'en' ? Promise.resolve() : loadTranslations().catch(() => undefined)).then(() => app.mount('#app'))
registerServiceWorker()
