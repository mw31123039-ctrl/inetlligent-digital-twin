/**
 * Export additional BodyParts3D structures (pancreas, spleen, urinary bladder, laryngeal cartilages beside the thyroid,
 * mandible, skull, cervical vertebral column, both eyeballs, hand and foot bones) as public/models/anatomy/extras.glb.
 * Same source frame and convention as prepare-reference-anatomy.mjs / prepare-body-skin.mjs: root rotation.x = -PI/2
 * (source Z-up to Y-up, anterior -Y to +Z) plus a display centering/scale that the app undoes at load time.
 * Concepts are looked up by exact name in isa_element_parts.txt / partof_element_parts.txt, and only those ZIP
 * entries are downloaded from the official DBCLS archive (HTTP range requests).
 * BodyParts3D 4.0 has no thyroid-gland mesh; the thyroid and cricoid cartilages it wraps around are included instead.
 * Output: extras.glb and extras.manifest.json. License: CC BY 4.0 (see ATTRIBUTION.txt).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import * as T from 'three'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { cache, fetchSources } from './fetch-reference-sources.mjs'

await fetchSources()
const archive = 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip'
const output = path.resolve('public/models/anatomy')
const objects = path.join(cache, 'objects')
await fs.mkdir(objects, { recursive: true })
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

// ZIP central directory (cached alongside the reference-anatomy index when present).
let index
try { index = JSON.parse(await fs.readFile(path.join(cache, 'zip-index.json'), 'utf8')) }
catch {
  const response = await fetch(archive, { headers: { Range: 'bytes=-65557' }, signal: AbortSignal.timeout(60000) })
  if (response.status !== 206) throw new Error('The archive server must support range requests')
  const tail = Buffer.from(await response.arrayBuffer())
  let end = tail.length - 22
  while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('ZIP end directory not found')
  const size = tail.readUInt32LE(end + 12), offset = tail.readUInt32LE(end + 16)
  const directory = await range(offset, offset + size - 1)
  const entries = []
  for (let p = 0; p + 46 <= directory.length && directory.readUInt32LE(p) === 0x02014b50;) {
    const n = directory.readUInt16LE(p + 28), extra = directory.readUInt16LE(p + 30), comment = directory.readUInt16LE(p + 32)
    entries.push({ name: directory.subarray(p + 46, p + 46 + n).toString(), method: directory.readUInt16LE(p + 10),
      compressed: directory.readUInt32LE(p + 20), uncompressed: directory.readUInt32LE(p + 24),
      offset: directory.readUInt32LE(p + 42), crc: directory.readUInt32LE(p + 16) })
    p += 46 + n + extra + comment
  }
  index = { url: archive, etag: response.headers.get('etag'), entries }
  await fs.writeFile(path.join(cache, 'zip-index.json'), JSON.stringify(index))
}
if (index.url !== archive) throw new Error('Archive index source mismatch')
const entries = new Map(index.entries.map(entry => [path.basename(entry.name, '.obj'), entry]))

// Concept name -> FMA id and element files; element -> most specific concept name (for manifest readability).
const definitions = new Map(), elementNames = new Map()
for (const filename of ['isa_element_parts.txt', 'partof_element_parts.txt']) {
  for (const line of (await fs.readFile(path.join(cache, filename), 'utf8')).split(/\r?\n/).slice(1)) {
    const [fma, name, fj] = line.split('\t')
    if (!fj) continue
    if (!definitions.has(name)) definitions.set(name, { fma, name, elements: new Set() })
    definitions.get(name).elements.add(fj)
  }
}
for (const definition of definitions.values()) for (const id of definition.elements) {
  const current = elementNames.get(id)
  if (!current || definitions.get(current).elements.size > definition.elements.size) elementNames.set(id, definition.name)
}

const BONE = '#ddd0b8', CARTILAGE = '#cdd3cc', EYE_INNER = /choroid|vitreous|suspensory|chamber/
/** Colour per element: eyeball layers get their own tissue colours; everything else uses the structure colour. */
function tint(item, specific) {
  if (/sclera/.test(specific)) return '#ece7de'
  if (/cornea|lens|vitreous|chamber/.test(specific)) return '#d9e6ea'
  if (/iris/.test(specific)) return '#6b5240'
  if (/choroid|suspensory/.test(specific)) return '#8a4f4a'
  if (/intervertebral disk/.test(specific)) return CARTILAGE
  return item.color
}
/** Skull bones stay translucent so the brain remains visible inside them (like the ribs in chest.glb). */
const items = [
  { concept: 'pancreas', color: '#d8b07c' },
  { concept: 'spleen', color: '#7e3d48' },
  { concept: 'urinary bladder', color: '#d4a394' },
  { concept: 'thyroid cartilage', color: CARTILAGE },
  { concept: 'cricoid cartilage', color: CARTILAGE },
  { concept: 'mandible', color: BONE },
  // Internal skull bones (ethmoid, conchae, lacrimal, palatine, vomer) are hidden inside the face and left out.
  { concept: 'skull', color: BONE, translucent: true, exclude: /eyeball|choroid|cornea|iris|lens|sclera|vitreous|lacrimal|mandible|hyoid|ethmoid|concha|palatine|vomer/ },
  { concept: 'cervical vertebral column', color: '#dccfb5' },
  // Visible eyeball layers only (sclera, cornea, iris, lens); the inner layers would add ~150k hidden triangles.
  { concept: 'left eyeball', color: '#ece7de', exclude: EYE_INNER },
  { concept: 'right eyeball', color: '#ece7de', exclude: EYE_INNER },
  { concept: 'left hand', color: BONE },
  { concept: 'right hand', color: BONE },
  { concept: 'left foot', color: BONE },
  { concept: 'right foot', color: BONE },
]
const prepared = items.map(item => {
  const definition = definitions.get(item.concept)
  if (!definition) throw new Error(`Missing source concept: ${item.concept}`)
  const elements = [...definition.elements].filter(id => entries.has(id) && !(item.exclude?.test(elementNames.get(id) ?? '')))
  if (!elements.length) throw new Error(`${item.concept}: no source geometry in the archive`)
  return { ...item, fma: definition.fma, elements }
})
const wanted = [...new Set(prepared.flatMap(item => item.elements))]
console.log(`Preparing ${wanted.length} source elements for ${prepared.length} structures; downloading ZIP subsets only.`)

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let j = 0; j < 8; j++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0 })
const crc32 = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ c >>> 8; return (c ^ 0xFFFFFFFF) >>> 0 }
const fingerprints = new Map()
let cursor = 0, complete = 0
await Promise.all(Array.from({ length: 6 }, async () => {
  while (cursor < wanted.length) {
    const id = wanted[cursor++], entry = entries.get(id), filename = path.join(objects, `${id}.obj`)
    let object
    try { object = await fs.readFile(filename); if (object.length !== entry.uncompressed || crc32(object) !== entry.crc) throw new Error('stale') }
    catch {
      const bytes = await range(entry.offset, entry.offset + entry.compressed + Buffer.byteLength(entry.name) + 2048)
      if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error(`${id}: invalid local ZIP header`)
      const start = 30 + bytes.readUInt16LE(26) + bytes.readUInt16LE(28)
      const compressed = bytes.subarray(start, start + entry.compressed)
      object = entry.method === 8 ? inflateRawSync(compressed) : compressed
      if (object.length !== entry.uncompressed || crc32(object) !== entry.crc) throw new Error(`${id}: ZIP integrity mismatch`)
      await fs.writeFile(filename, object)
    }
    fingerprints.set(id, sha(object))
    if (++complete % 20 === 0 || complete === wanted.length) console.log(`Verified ${complete}/${wanted.length} elements`)
  }
}))

globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() }, error => this.onerror?.(error)) }
}
const root = new T.Group(); root.name = 'BodyParts3D-extras'
const used = new Set(), included = []
let triangles = 0
for (const item of prepared) for (const id of item.elements) {
  if (used.has(id)) continue
  used.add(id)
  const specific = elementNames.get(id) ?? item.concept
  const object = new OBJLoader().parse(await fs.readFile(path.join(objects, `${id}.obj`), 'utf8'))
  object.name = `${item.concept} / ${id}`
  object.userData = { fma: item.fma, source_element: id, element_name: specific, source_sha256: fingerprints.get(id) }
  object.traverse(child => {
    if (!(child instanceof T.Mesh)) return
    child.geometry.deleteAttribute('normal'); child.geometry.deleteAttribute('uv')
    // A few BodyParts3D element files for one side (e.g. "right sclera") also contain the other side's copy.
    // Keep only triangles on the concept's own side of the midline (source +X is the patient's left).
    const sideSign = /^left /.test(item.concept) ? 1 : /^right /.test(item.concept) ? -1 : 0
    if (sideSign) {
      const source = child.geometry.getAttribute('position').array, kept = []
      for (let i = 0; i < source.length; i += 9) {
        if ((source[i] + source[i + 3] + source[i + 6]) * sideSign > 0) for (let k = 0; k < 9; k++) kept.push(source[i + k])
      }
      if (kept.length < source.length) {
        if (!kept.length) throw new Error(`${item.concept} / ${id}: no geometry on the expected side`)
        console.log(`${item.concept} / ${id} (${specific}): removed ${(source.length - kept.length) / 9} mirrored triangles`)
        child.geometry.setAttribute('position', new T.Float32BufferAttribute(kept, 3))
      }
    }
    const welded = mergeVertices(child.geometry, .00001); child.geometry.dispose(); child.geometry = welded
    child.geometry.computeVertexNormals()
    const position = child.geometry.getAttribute('position'), colors = new Uint8Array(position.count * 3)
    const color = new T.Color(tint(item, specific))
    for (let i = 0; i < position.count; i++) {
      const variation = 1 + Math.sin(position.getX(i) * .037 + position.getY(i) * .051 + position.getZ(i) * .019) * .035
      colors[i * 3] = Math.round(Math.min(1, color.r * variation) * 255)
      colors[i * 3 + 1] = Math.round(Math.min(1, color.g * variation) * 255)
      colors[i * 3 + 2] = Math.round(Math.min(1, color.b * variation) * 255)
    }
    child.geometry.setAttribute('color', new T.Uint8BufferAttribute(colors, 3, true))
    const clear = !!item.translucent
    child.material = new T.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: .49, metalness: 0, clearcoat: .15, clearcoatRoughness: .4,
      transparent: clear, opacity: clear ? .28 : 1, depthWrite: !clear })
    triangles += (child.geometry.index?.count ?? position.count) / 3
  })
  root.add(object)
  included.push({ id, fma: item.fma, concept: item.concept, element_name: specific, sha256: fingerprints.get(id) })
}
root.rotation.x = -Math.PI / 2; root.updateMatrixWorld(true)
const original = new T.Box3().setFromObject(root), dimensions = original.getSize(new T.Vector3())
root.scale.setScalar(2.8 / Math.max(dimensions.x, dimensions.y, dimensions.z)); root.updateMatrixWorld(true)
root.position.sub(new T.Box3().setFromObject(root).getCenter(new T.Vector3())); root.updateMatrixWorld(true)
const bytes = Buffer.from(await new GLTFExporter().parseAsync(root, { binary: true }))
await fs.writeFile(path.join(output, 'extras.glb'), bytes)
await fs.writeFile(path.join(output, 'extras.manifest.json'), JSON.stringify({
  dataset: 'BodyParts3D 4.0 / IS-A 99% polygon-reduced meshes', archive, archive_etag: index.etag,
  attribution: 'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  license_url: 'https://creativecommons.org/licenses/by/4.0/',
  modifications: 'Selected original meshes; welded duplicate vertices and recomputed smooth normals; source Z-up to Y-up with anterior -Y mapped to +Z; display centering/scale (undone at load time); illustrative vertex colours; exported GLB. BodyParts3D 4.0 has no thyroid-gland mesh, so the thyroid and cricoid cartilages are included as the neighbouring landmarks.',
  structures: prepared.map(item => ({ concept: item.concept, fma: item.fma, elements: item.elements })),
  source_bounds: { min: original.min.toArray(), max: original.max.toArray() }, triangles, bytes: bytes.length, sha256: sha(bytes), elements: included,
}, null, 2))
console.log(`extras.glb: ${used.size} source meshes, ${triangles} triangles, ${bytes.length} bytes`)
