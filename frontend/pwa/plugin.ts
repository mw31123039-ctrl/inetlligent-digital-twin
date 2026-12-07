import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

/** Writes dist/sw.js from pwa/service-worker.js, stamped with this build's files so old code is dropped. */
export function serviceWorker(): Plugin {
  return {
    name: 'humantwin-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle).filter(name => name.startsWith('assets/')).sort().map(name => `/${name}`)
      const build = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12)
      const template = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8')
      const source = template.replace("'__BUILD__'", JSON.stringify(build)).replace('__ASSETS__', JSON.stringify(assets))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}
