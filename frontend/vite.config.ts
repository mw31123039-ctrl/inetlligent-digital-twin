import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import readableText from './postcss-readable-text'
import { serviceWorker } from './pwa/plugin'

const apiTarget = process.env.HUMANTWIN_API_URL || 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [vue(), tailwindcss(), serviceWorker()],
  // Larger, higher-contrast text across the whole app (see postcss-readable-text.ts).
  css: { postcss: { plugins: [readableText()] } },
  server: { proxy: { '/api': apiTarget, '/sanctum': apiTarget } },
  build: {
    rollupOptions: { output: { manualChunks: { three: ['three', 'three/addons/controls/OrbitControls.js'] } } },
  },
})
