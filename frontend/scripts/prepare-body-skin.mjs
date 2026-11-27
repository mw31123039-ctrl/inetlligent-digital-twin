/**
 * Export the BodyParts3D whole-body skin surface (FMA7163 "skin", element FJ2810) as a GLB that shares the
 * regional anatomy models' source frame, so it wraps the reference organs and bones exactly.
 * Downloads only this one ZIP entry from the official DBCLS archive (HTTP range requests).
 * Output: public/models/anatomy/skin.glb and skin.manifest.json. License: CC BY 4.0 (see ATTRIBUTION.txt).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { inflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import * as T from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

const archive = 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip'
const element = 'FJ2810'
const output = path.resolve('public/models/anatomy')
const cache = path.join(os.tmpdir(), 'humantwin-body-skin')
await fs.mkdir(cache, { recursive: true })
const sha = data => createHash('sha256').update(data).digest('hex')

async function range(start, end) {
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(archive, { headers: { Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(120000) })
      if (response.status !== 206) throw new Error(`ZIP range request: HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) { last = error }
  }
  throw last
}

// Locate the entry through the ZIP central directory.
const tailResponse = await fetch(archive, { headers: { Range: 'bytes=-65557' }, signal: AbortSignal.timeout(60000) })
if (tailResponse.status !== 206) throw new Error('The archive server must support range requests')
const end = Buffer.from(await tailResponse.arrayBuffer())
let eocd = end.length - 22
while (eocd >= 0 && end.readUInt32LE(eocd) !== 0x06054b50) eocd--
if (eocd < 0) throw new Error('ZIP end directory not found')
const dirSize = end.readUInt32LE(eocd + 12), dirOffset = end.readUInt32LE(eocd + 16)
const directory = await range(dirOffset, dirOffset + dirSize - 1)
let entry
for (let p = 0; p + 46 <= directory.length && directory.readUInt32LE(p) === 0x02014b50;) {
  const n = directory.readUInt16LE(p + 28), extra = directory.readUInt16LE(p + 30), comment = directory.readUInt16LE(p + 32)
  const name = directory.subarray(p + 46, p + 46 + n).toString()
  if (path.basename(name, '.obj') === element) {
    entry = { name, method: directory.readUInt16LE(p + 10), compressed: directory.readUInt32LE(p + 20), uncompressed: directory.readUInt32LE(p + 24), offset: directory.readUInt32LE(p + 42), crc: directory.readUInt32LE(p + 16) }
    break
  }
  p += 46 + n + extra + comment
}
if (!entry) throw new Error(`${element} not found in the archive`)

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let j = 0; j < 8; j++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0 })
const crc32 = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ c >>> 8; return (c ^ 0xFFFFFFFF) >>> 0 }
const cached = path.join(cache, `${element}.obj`)
let object
try { object = await fs.readFile(cached); if (object.length !== entry.uncompressed || crc32(object) !== entry.crc) throw new Error('stale') }
catch {
  const bytes = await range(entry.offset, entry.offset + entry.compressed + Buffer.byteLength(entry.name) + 2048)
  if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid local ZIP header')
  const start = 30 + bytes.readUInt16LE(26) + bytes.readUInt16LE(28)
  const compressed = bytes.subarray(start, start + entry.compressed)
  object = entry.method === 8 ? inflateRawSync(compressed) : compressed
  if (object.length !== entry.uncompressed || crc32(object) !== entry.crc) throw new Error('ZIP integrity mismatch')
  await fs.writeFile(cached, object)
}
console.log(`${element}: ${object.length} bytes verified`)

globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() }, error => this.onerror?.(error)) }
}
const root = new T.Group(); root.name = 'BodyParts3D-skin'
const mesh = new OBJLoader().parse(object.toString('utf8'))
mesh.name = `skin / ${element}`; mesh.userData = { fma: 'FMA7163', source_element: element, source_sha256: sha(object) }
let triangles = 0
mesh.traverse(child => {
  if (!(child instanceof T.Mesh)) return
  child.geometry.deleteAttribute('normal'); child.geometry.deleteAttribute('uv')
  const welded = mergeVertices(child.geometry, .00001); child.geometry.dispose(); child.geometry = welded
  child.geometry.computeVertexNormals()
  child.material = new T.MeshPhysicalMaterial({ color: '#bfe3f2', roughness: .3, metalness: 0, transparent: true, opacity: .18, depthWrite: false })
  triangles += (child.geometry.index?.count ?? child.geometry.getAttribute('position').count) / 3
})
root.add(mesh)
// Same convention as prepare-reference-anatomy.mjs: Z-up source to Y-up; display centering/scale are undone at load time.
root.rotation.x = -Math.PI / 2; root.updateMatrixWorld(true)
const original = new T.Box3().setFromObject(root), size = original.getSize(new T.Vector3())
root.scale.setScalar(2.8 / Math.max(size.x, size.y, size.z)); root.updateMatrixWorld(true)
root.position.sub(new T.Box3().setFromObject(root).getCenter(new T.Vector3())); root.updateMatrixWorld(true)
const bytes = Buffer.from(await new GLTFExporter().parseAsync(root, { binary: true }))
await fs.writeFile(path.join(output, 'skin.glb'), bytes)
await fs.writeFile(path.join(output, 'skin.manifest.json'), JSON.stringify({
  dataset: 'BodyParts3D 4.0 / IS-A 99% polygon-reduced meshes', archive, element, fma: 'FMA7163', name: 'skin',
  attribution: 'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  license_url: 'https://creativecommons.org/licenses/by/4.0/',
  modifications: 'Original whole-body skin mesh; welded duplicate vertices, recomputed smooth normals; Z-up to Y-up; display centering/scale; exported as GLB. Rendered translucent at runtime.',
  source_sha256: sha(object), source_bounds: { min: original.min.toArray(), max: original.max.toArray() }, triangles, bytes: bytes.length, sha256: sha(bytes),
}, null, 2))
console.log(`skin.glb: ${triangles} triangles, ${bytes.length} bytes`)
