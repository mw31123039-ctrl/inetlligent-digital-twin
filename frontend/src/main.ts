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
import { installI18n } from './i18n'
import './i18n/translations'
import '@fontsource-variable/noto-sans-arabic'
import './rtl.css'

try {
  const stored = localStorage.getItem('humantwin.theme')
  document.documentElement.dataset.theme = stored === 'dark' || stored === 'light' ? stored : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
} catch { document.documentElement.dataset.theme = 'light' }

const app = createApp(App)
installMotion(app)
installI18n(app)
app.mount('#app')
