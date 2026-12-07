import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createGltfLoader } from '../../src/three/gltfLoader'

const models = path.resolve(__dirname, '../../public/models')
const read = (file: string) => { const bytes = fs.readFileSync(path.join(models, file)); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }
const extensions = (file: string) => { const bytes = fs.readFileSync(path.join(models, file)); return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()).extensionsRequired ?? [] }

describe('shared GLTF loader', () => {
  it('decodes the Meshopt-compressed bundled models', async () => {
    expect(extensions('dental/teeth.glb')).toContain('EXT_meshopt_compression')
    const gltf = await createGltfLoader().parseAsync(read('dental/teeth.glb'), '')
    expect(gltf.scene.getObjectByName('tooth-11')).toBeTruthy()
  })

  it('registers no compression decoder for files the user supplies', async () => {
    await expect(createGltfLoader(undefined, { userFile: true }).parseAsync(read('dental/teeth.glb'), '')).rejects.toThrow(/setMeshoptDecoder/)
  })

  it('leaves the uncompressed source avatar that personal-model tests attach unchanged', () => {
    expect(extensions('human.glb')).toEqual([])
  })
})
