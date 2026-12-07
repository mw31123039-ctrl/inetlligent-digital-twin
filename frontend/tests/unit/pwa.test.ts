import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { serviceWorker } from '../../pwa/plugin'
import { registerServiceWorker } from '../../src/pwa'

const publicDir = new URL('../../public/', import.meta.url)

function pngSize(path: string) {
  const bytes = readFileSync(new URL(path.replace(/^\//, ''), publicDir))
  expect(bytes.subarray(1, 4).toString()).toBe('PNG')
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`
}

function builtWorker(files: string[]) {
  let source = ''
  const plugin = serviceWorker() as unknown as { generateBundle: (this: unknown, options: unknown, bundle: Record<string, unknown>) => void }
  plugin.generateBundle.call({ emitFile: (file: { fileName: string; source: string }) => { expect(file.fileName).toBe('sw.js'); source = file.source } }, {}, Object.fromEntries(files.map(name => [name, {}])))
  return source
}

describe('installable app', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('lists icons that exist at the sizes it claims', () => {
    const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', publicDir), 'utf8'))
    expect(manifest.start_url).toBe('/')
    expect(manifest.display).toBe('standalone')
    const pngs = manifest.icons.filter((icon: { type: string }) => icon.type === 'image/png')
    for (const icon of pngs) expect(pngSize(icon.src)).toBe(icon.sizes)
    expect(pngs.some((icon: { purpose: string; sizes: string }) => icon.purpose === 'maskable' && icon.sizes === '512x512')).toBe(true)
    expect(pngSize('/brand/apple-touch-icon.png')).toBe('180x180')
    expect(readFileSync(new URL('../index.html', publicDir), 'utf8')).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
  })

  it('registers the service worker only in a built app on https or this computer', () => {
    const register = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { serviceWorker: { register } })
    vi.stubGlobal('window', { addEventListener: (_type: string, run: () => void) => run() })
    expect(registerServiceWorker({ prod: false }, { protocol: 'https:', hostname: 'example.org' })).toBe(false)
    expect(registerServiceWorker({ prod: true }, { protocol: 'http:', hostname: 'example.org' })).toBe(false)
    expect(registerServiceWorker({ prod: true }, { protocol: 'file:', hostname: '' })).toBe(false)
    expect(register).not.toHaveBeenCalled()
    expect(registerServiceWorker({ prod: true }, { protocol: 'http:', hostname: '127.0.0.1' })).toBe(true)
    expect(registerServiceWorker({ prod: true }, { protocol: 'https:', hostname: 'example.org' })).toBe(true)
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
  })

  it('stamps each build and never stores server answers', () => {
    const first = builtWorker(['assets/index-a1.js', 'assets/index-b2.css', 'index.html'])
    const second = builtWorker(['assets/index-c3.js', 'assets/index-b2.css', 'index.html'])
    expect(first).toContain('const ASSETS = new Set(["/assets/index-a1.js","/assets/index-b2.css"])')
    expect(first).not.toContain('__BUILD__')
    expect(first.match(/const BUILD = "(\w+)"/)?.[1]).not.toBe(second.match(/const BUILD = "(\w+)"/)?.[1])
    const server = new RegExp(first.match(/const SERVER = \/(.+)\/\r?\n/)![1])
    for (const path of ['/api/v1/cancer/analyze', '/api', '/sanctum/csrf-cookie', '/storage/x.png']) expect(server.test(path)).toBe(true)
    for (const path of ['/', '/assets/index-a1.js', '/models/body.glb', '/apiary.png']) expect(server.test(path)).toBe(false)
    expect(first).not.toMatch(/\.put\([^)]*\/api/)
  })
})
