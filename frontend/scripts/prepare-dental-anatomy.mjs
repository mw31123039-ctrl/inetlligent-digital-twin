/**
 * Export the permanent dentition plus maxilla and mandible from BodyParts3D 4.0 as public/models/dental/teeth.glb.
 * Same pipeline as prepare-extra-anatomy.mjs: concepts are looked up by exact name in isa_element_parts.txt /
 * partof_element_parts.txt and only those ZIP entries are downloaded from the official DBCLS archive (HTTP ranges).
 *
 * One node per tooth, named by FDI number (`tooth-11` … `tooth-47`), plus `maxilla-right`, `maxilla-left`, `mandible`.
 * FDI: patient right upper = 1x, left upper = 2x, left lower = 3x, right lower = 4x; 1 central incisor, 2 lateral,
 * 3 canine, 4/5 first/second premolar, 6/7 first/second molar. BodyParts3D 4.0 has no third-molar meshes (28 teeth).
 * The script checks each tooth's side against the source frame (source +X is the patient's left) and its jaw height.
 *
 * Output frame: Y up, anterior +Z, 1 unit = 10 mm, origin at the centre of the dentition. Geometry is baked into
 * that frame and re-centred per node (node.position = tooth centroid) so a tooth can be isolated around its pivot.
 * Output: teeth.glb and teeth.manifest.json. License: CC BY 4.0 (see public/models/anatomy/ATTRIBUTION.txt).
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
const output = path.resolve('public/models/dental')
const objects = path.join(cache, 'objects')
await fs.mkdir(objects, { recursive: true }); await fs.mkdir(output, { recursive: true })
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

const definitions = new Map()
for (const filename of ['isa_element_parts.txt', 'partof_element_parts.txt']) {
  for (const line of (await fs.readFile(path.join(cache, filename), 'utf8')).split(/\r?\n/).slice(1)) {
    const [fma, name, fj] = line.split('\t')
    if (!fj) continue
    if (!definitions.has(name)) definitions.set(name, { fma, name, elements: new Set() })
    definitions.get(name).elements.add(fj)
  }
}

/** BodyParts3D concept name for an FDI tooth (permanent = "secondary" dentition). Exported for the unit test mirror. */
export function conceptForFdi(fdi) {
  const quadrant = Math.floor(fdi / 10), position = fdi % 10
  const side = quadrant === 1 || quadrant === 4 ? 'right' : 'left', jaw = quadrant <= 2 ? 'upper' : 'lower'
  const kind = ['central secondary incisor', 'lateral secondary incisor', 'secondary canine', 'first secondary premolar',
    'second secondary premolar', 'first secondary molar', 'second secondary molar', 'third secondary molar'][position - 1]
  return `${side} ${jaw} ${kind} tooth`
}
const fdis = [1, 2, 3, 4].flatMap(q => [1, 2, 3, 4, 5, 6, 7, 8].map(p => q * 10 + p))
const items = []
for (const fdi of fdis) {
  const concept = conceptForFdi(fdi), definition = definitions.get(concept)
  if (!definition) { if (fdi % 10 === 8) continue; throw new Error(`Missing source concept: ${concept}`) }
  const elements = [...definition.elements].filter(id => entries.has(id))
  if (elements.length !== 1) throw new Error(`${concept}: expected one element, got ${elements.length}`)
  items.push({ name: `tooth-${fdi}`, fdi, concept, fma: definition.fma, element: elements[0] })
}
for (const [name, concept] of [['maxilla-right', 'right maxilla'], ['maxilla-left', 'left maxilla'], ['mandible', 'mandible']]) {
  const definition = definitions.get(concept)
  if (!definition) throw new Error(`Missing source concept: ${concept}`)
  const elements = [...definition.elements].filter(id => entries.has(id))
  if (elements.length !== 1) throw new Error(`${concept}: expected one element`)
  items.push({ name, concept, fma: definition.fma, element: elements[0] })
}
const thirdMolars = fdis.filter(f => f % 10 === 8 && definitions.has(conceptForFdi(f)))
console.log(`Preparing ${items.length} elements (${items.filter(i => i.fdi).length} teeth; third molars in source: ${thirdMolars.length}).`)

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let j = 0; j < 8; j++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0 })
const crc32 = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ c >>> 8; return (c ^ 0xFFFFFFFF) >>> 0 }
const fingerprints = new Map()
let cursor = 0
await Promise.all(Array.from({ length: 6 }, async () => {
  while (cursor < items.length) {
    const id = items[cursor++].element, entry = entries.get(id), filename = path.join(objects, `${id}.obj`)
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
  }
}))

globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() }, error => this.onerror?.(error)) }
}
// Source frame (mm, Z up, anterior -Y) -> display frame (Y up, anterior +Z, 1 unit = 10 mm).
const frame = new T.Matrix4().makeRotationX(-Math.PI / 2).premultiply(new T.Matrix4().makeScale(.1, .1, .1))
const geometries = new Map()
for (const item of items) {
  const object = new OBJLoader().parse(await fs.readFile(path.join(objects, `${item.element}.obj`), 'utf8'))
  const parts = []
  object.traverse(child => { if (child instanceof T.Mesh) parts.push(child.geometry) })
  if (parts.length !== 1) throw new Error(`${item.element}: expected one mesh`)
  let geometry = parts[0]
  geometry.deleteAttribute('normal'); geometry.deleteAttribute('uv')
  // Side check in the source frame before re-orientation: source +X is the patient's left.
  geometry.computeBoundingBox()
  item.sourceCenter = geometry.boundingBox.getCenter(new T.Vector3()).toArray()
  geometry.applyMatrix4(frame)
  geometry = mergeVertices(geometry, .0001)
  if (item.fdi) { const smooth = loopSubdivide(geometry); geometry.dispose(); geometry = smooth }
  geometries.set(item.name, geometry)
}
const teethItems = items.filter(i => i.fdi)
const dentition = new T.Box3()
for (const item of teethItems) { geometries.get(item.name).computeBoundingBox(); dentition.union(geometries.get(item.name).boundingBox) }
const center = dentition.getCenter(new T.Vector3())
// Upper/lower boundary: midpoint between the two arches' mean centroid heights.
const centroidOf = g => { const p = g.getAttribute('position'), c = new T.Vector3(); for (let i = 0; i < p.count; i++) c.x += p.getX(i), c.y += p.getY(i), c.z += p.getZ(i); return c.divideScalar(p.count) }
for (const item of items) item.centroid = centroidOf(geometries.get(item.name)).sub(center)
const meanY = jaw => { const list = teethItems.filter(i => (Math.floor(i.fdi / 10) <= 2) === (jaw === 'upper')); return list.reduce((s, i) => s + i.centroid.y, 0) / list.length }
const upperY = meanY('upper'), lowerY = meanY('lower')
if (!(upperY > lowerY)) throw new Error('Upper teeth should sit above lower teeth')
const problems = []
for (const item of teethItems) {
  const q = Math.floor(item.fdi / 10), patientRight = q === 1 || q === 4, upper = q <= 2
  if ((item.sourceCenter[0] < 0) !== patientRight) problems.push(`${item.name}: source X ${item.sourceCenter[0].toFixed(1)} is on the wrong side`)
  if ((item.centroid.y > (upperY + lowerY) / 2) !== upper) problems.push(`${item.name}: centroid height suggests the other jaw`)
}
if (problems.length) throw new Error(`FDI mapping check failed:\n${problems.join('\n')}`)

/** One level of Loop subdivision (closed or open indexed mesh): smooths the 99%-reduced tooth surfaces. */
function loopSubdivide(geometry) {
  const P = geometry.getAttribute('position').array, I = geometry.index.array, n = P.length / 3
  const edges = new Map(), neighbors = Array.from({ length: n }, () => new Set()), key = (a, b) => a < b ? a * n + b : b * n + a
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = I[t + k], b = I[t + (k + 1) % 3], c = I[t + (k + 2) % 3], id = key(a, b)
    let edge = edges.get(id); if (!edge) edges.set(id, edge = { a, b, opposite: [], index: 0 })
    edge.opposite.push(c); neighbors[a].add(b); neighbors[b].add(a)
  }
  const boundary = new Uint8Array(n)
  for (const e of edges.values()) if (e.opposite.length !== 2) boundary[e.a] = boundary[e.b] = 1
  const out = new Float32Array((n + edges.size) * 3)
  for (let v = 0; v < n; v++) {
    const list = [...neighbors[v]], count = list.length
    if (boundary[v] || count < 3) { out.set(P.subarray(v * 3, v * 3 + 3), v * 3); continue }
    const beta = count === 3 ? 3 / 16 : 3 / (8 * count)
    for (let c = 0; c < 3; c++) { let sum = 0; for (const u of list) sum += P[u * 3 + c]; out[v * 3 + c] = (1 - count * beta) * P[v * 3 + c] + beta * sum }
  }
  let next = n
  for (const e of edges.values()) {
    e.index = next++
    for (let c = 0; c < 3; c++) out[e.index * 3 + c] = e.opposite.length === 2
      ? .375 * (P[e.a * 3 + c] + P[e.b * 3 + c]) + .125 * (P[e.opposite[0] * 3 + c] + P[e.opposite[1] * 3 + c])
      : .5 * (P[e.a * 3 + c] + P[e.b * 3 + c])
  }
  const indices = new Uint32Array(I.length * 4)
  for (let t = 0, o = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2], ab = edges.get(key(a, b)).index, bc = edges.get(key(b, c)).index, ca = edges.get(key(c, a)).index
    indices.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o); o += 12
  }
  const result = new T.BufferGeometry(); result.setAttribute('position', new T.BufferAttribute(out, 3)); result.setIndex(new T.BufferAttribute(indices, 1))
  return result
}

/** Principal axis of a tooth (largest-variance direction), oriented from the root apex towards the crown. */
function longAxis(geometry, centroid, upper) {
  const p = geometry.getAttribute('position'), m = [0, 0, 0, 0, 0, 0], v = new T.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(centroid)
    m[0] += v.x * v.x; m[1] += v.x * v.y; m[2] += v.x * v.z; m[3] += v.y * v.y; m[4] += v.y * v.z; m[5] += v.z * v.z
  }
  let axis = new T.Vector3(0, 1, 0)
  for (let k = 0; k < 40; k++) axis = new T.Vector3(m[0] * axis.x + m[1] * axis.y + m[2] * axis.z, m[1] * axis.x + m[3] * axis.y + m[4] * axis.z, m[2] * axis.x + m[4] * axis.y + m[5] * axis.z).normalize()
  if ((axis.y < 0) !== upper) axis.negate()
  // Extent along the axis from the centroid: crown tip (max) and root apex (min).
  let min = Infinity, max = -Infinity
  for (let i = 0; i < p.count; i++) { const d = v.fromBufferAttribute(p, i).sub(centroid).dot(axis); min = Math.min(min, d); max = Math.max(max, d) }
  return { axis, crown: max, apex: min }
}

const root = new T.Group(); root.name = 'BodyParts3D-dentition'
const manifestTeeth = [], manifestJaws = []
let triangles = 0
for (const item of items) {
  const geometry = geometries.get(item.name), centroid = item.centroid.clone().add(center)
  if (item.fdi) item.axis = longAxis(geometry, centroid, Math.floor(item.fdi / 10) <= 2)
  geometry.translate(-centroid.x, -centroid.y, -centroid.z)
  geometry.computeVertexNormals(); geometry.computeBoundingBox()
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: item.fdi ? '#efe6d2' : '#ddd0b8', roughness: .4 }))
  mesh.name = item.name; mesh.position.copy(item.centroid)
  mesh.userData = { concept: item.concept, fma: item.fma, source_element: item.element, source_sha256: fingerprints.get(item.element), ...(item.fdi ? { fdi: item.fdi } : {}) }
  root.add(mesh)
  const count = geometry.index.count / 3; triangles += count
  const size = geometry.boundingBox.getSize(new T.Vector3())
  const record = { node: item.name, concept: item.concept, fma: item.fma, source_element: item.element, sha256: fingerprints.get(item.element),
    triangles: count, centroid: item.centroid.toArray().map(n => +n.toFixed(4)), size: size.toArray().map(n => +n.toFixed(4)) }
  if (item.fdi) manifestTeeth.push({ fdi: item.fdi, ...record, axis: item.axis.axis.toArray().map(n => +n.toFixed(4)), crown_extent: +item.axis.crown.toFixed(4), apex_extent: +item.axis.apex.toFixed(4) })
  else manifestJaws.push(record)
}
const bytes = Buffer.from(await new GLTFExporter().parseAsync(root, { binary: true }))
await fs.writeFile(path.join(output, 'teeth.glb'), bytes)
await fs.writeFile(path.join(output, 'teeth.manifest.json'), JSON.stringify({
  dataset: 'BodyParts3D 4.0 / IS-A 99% polygon-reduced meshes', archive, archive_etag: index.etag,
  attribution: 'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  license_url: 'https://creativecommons.org/licenses/by/4.0/',
  modifications: 'Selected original meshes (28 permanent teeth, right and left maxilla, mandible); welded duplicate vertices; one level of Loop subdivision on the teeth (smoother surfaces from the 99%-reduced source); recomputed smooth normals; source Z-up to Y-up with anterior -Y mapped to +Z; scaled to 1 unit = 10 mm and centred on the dentition; each node re-centred on its centroid; exported GLB.',
  notation: 'FDI two-digit; patient perspective. Quadrants 1 upper right, 2 upper left, 3 lower left, 4 lower right.',
  third_molars: thirdMolars.length ? 'present' : 'not present in BodyParts3D 4.0',
  frame: { up: '+Y', anterior: '+Z', patient_left: '+X', units: '1 unit = 10 mm', occlusal_plane_y: +((upperY + lowerY) / 2).toFixed(4) },
  triangles, bytes: bytes.length, sha256: sha(bytes), teeth: manifestTeeth, jaws: manifestJaws,
}, null, 2))
console.log(`teeth.glb: ${items.length} nodes, ${manifestTeeth.length} teeth, ${triangles} triangles, ${bytes.length} bytes`)
