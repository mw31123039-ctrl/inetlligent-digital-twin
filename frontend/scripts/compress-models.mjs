/**
 * Lossless size reduction for the bundled GLB models. Run from frontend/ after any prepare-*.mjs script that
 * rewrites a model (those write uncompressed GLBs and manifests):
 *
 *   npm install --no-save @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 meshoptimizer@1.3.0 sharp@0.35.6
 *   node scripts/compress-models.mjs
 *
 * The four packages are one-off tools (versions used for the committed files), so they are not project dependencies.
 *
 * Geometry: EXT_meshopt_compression with no quantization, no filters and no vertex or triangle reordering. Vertex
 * attribute types and values, triangle order and winding, node transforms, names, extras, materials and skins are
 * unchanged; nothing is decimated. (The Meshopt index codec may start a triangle at a different one of its three
 * corners; the triangle itself is the same.) The glTF Transform `meshopt` CLI command is not used because it always
 * quantizes positions into node transforms, which the runtime code resets and reads (anatomyOverview, dental scenes).
 * Textures (human-detailed.glb only): embedded PNGs become lossless WebP (EXT_texture_webp) with every RGBA value kept,
 * including colour under fully transparent texels; JPEGs are left as they are; images no material uses are dropped.
 *
 * Every output is decoded again with three's own GLTFLoader + MeshoptDecoder (what the app uses) and compared with the
 * input; WebP pixels are compared with the PNG pixels. Nothing is written if a check fails. Files that already use
 * EXT_meshopt_compression are skipped. Manifests receive the new bytes/sha256 and a `compression` record that keeps
 * the uncompressed file's bytes/sha256, linking the result to its prepare-script output.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { NodeIO, VertexLayout } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions'
import { MeshoptEncoder, MeshoptDecoder as ToolDecoder } from 'meshoptimizer'
import sharp from 'sharp'
import { Texture } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

const root = path.resolve(import.meta.dirname, '../public/models')
const versions = { gltfTransform: '4.5.1', meshoptimizer: '1.3.0', sharp: '0.35.6' }
const tool = `scripts/compress-models.mjs (glTF Transform ${versions.gltfTransform}, meshoptimizer ${versions.meshoptimizer})`
const geometryNote = 'EXT_meshopt_compression, lossless: no quantization, no filters, no vertex/triangle reordering, no decimation. Decoded vertex values and triangles (order and winding) are identical to the uncompressed file.'
const textureNote = `Embedded PNG textures re-encoded as lossless WebP (EXT_texture_webp; sharp ${versions.sharp}/libwebp, lossless + exact): every RGBA value, resolution and UV mapping unchanged. JPEG textures unchanged. One embedded 1024px JPEG that no material referenced (the original head colour superseded by the 2048px map) was removed.`
const sentence = 'Stored with lossless EXT_meshopt_compression (scripts/compress-models.mjs; no quantization, filters, reordering or decimation), so decoded vertices and triangles are identical to the uncompressed export.'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = async file => JSON.parse(await fs.readFile(path.join(root, file), 'utf8'))
const writeJson = (file, value) => fs.writeFile(path.join(root, file), JSON.stringify(value, null, 2))
const glbJson = bytes => JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString())

/** Everything the app can observe through three.js, in traversal order. */
async function threeSnapshot(bytes) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  // Node has no image decoder: texture pixels are compared separately, here only which slots hold a texture.
  loader.register(parser => { parser.loadTextureImage = () => Promise.resolve(new Texture()); return { name: 'node-placeholder-images' } })
  const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')
  const nodes = []
  gltf.scene.traverse(object => {
    const item = { type: object.type, name: object.name, transform: [...object.position.toArray(), ...object.quaternion.toArray(), ...object.scale.toArray()], userData: JSON.stringify(object.userData), visible: object.visible }
    if (object.isMesh) {
      const geometry = object.geometry
      item.attributes = Object.fromEntries(Object.entries(geometry.attributes).sort().map(([name, attribute]) => {
        const values = new Float64Array(attribute.count * attribute.itemSize), get = ['getX', 'getY', 'getZ', 'getW']
        for (let i = 0; i < attribute.count; i++) for (let c = 0; c < attribute.itemSize; c++) values[i * attribute.itemSize + c] = attribute[get[c]](i)
        return [name, { type: attribute.array.constructor.name, itemSize: attribute.itemSize, normalized: attribute.normalized, count: attribute.count, values }]
      }))
      item.index = geometry.index ? Array.from(geometry.index.array) : null
      item.indexType = geometry.index?.array.constructor.name
      item.groups = JSON.stringify(geometry.groups)
      item.morph = Object.keys(geometry.morphAttributes)
      item.materials = (Array.isArray(object.material) ? object.material : [object.material]).map(material => {
        const value = {}
        for (const key of ['type', 'name', 'roughness', 'metalness', 'opacity', 'transparent', 'side', 'vertexColors', 'alphaTest', 'depthWrite', 'flatShading', 'clearcoat', 'clearcoatRoughness', 'ior', 'transmission', 'sheen', 'specularIntensity', 'emissiveIntensity'])
          if (material[key] !== undefined) value[key] = material[key]
        for (const key of ['color', 'emissive']) if (material[key]) value[key] = material[key].getHex()
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'emissiveMap', 'aoMap']) value[key] = material[key] ? `texture ${material[key].colorSpace}` : null
        if (material.normalScale) value.normalScale = material.normalScale.toArray()
        value.userData = JSON.stringify(material.userData)
        return value
      })
      if (object.isSkinnedMesh) item.skin = { bones: object.skeleton.bones.map(bone => bone.name), inverses: object.skeleton.boneInverses.flatMap(matrix => matrix.elements) }
    }
    nodes.push(item)
  })
  return { nodes, animations: gltf.animations.map(clip => clip.name), scene: gltf.scene.name }
}

function compareSnapshots(before, after, label) {
  assert.equal(after.scene, before.scene, label)
  assert.deepEqual(after.animations, before.animations, label)
  assert.equal(after.nodes.length, before.nodes.length, `${label}: node count`)
  let triangles = 0, rotated = 0
  for (let n = 0; n < before.nodes.length; n++) {
    const a = before.nodes[n], b = after.nodes[n], where = `${label}: ${a.type} "${a.name}"`
    const { attributes: aa, index: ai, ...aRest } = a, { attributes: ba, index: bi, ...bRest } = b
    assert.deepEqual(bRest, aRest, where)
    if (!aa) continue
    assert.deepEqual(Object.keys(ba), Object.keys(aa), where)
    for (const [name, attribute] of Object.entries(aa)) {
      const other = ba[name], { values, ...meta } = attribute, { values: otherValues, ...otherMeta } = other
      assert.deepEqual(otherMeta, meta, `${where} ${name}`)
      assert.ok(Buffer.from(otherValues.buffer).equals(Buffer.from(values.buffer)), `${where} ${name} values differ`)
    }
    assert.equal(bi === null, ai === null, where)
    if (!ai) continue
    assert.equal(bi.length, ai.length, `${where} index count`)
    // Same triangle in the same place with the same winding; only the starting corner may differ.
    for (let i = 0; i < ai.length; i += 3) {
      const [x, y, z] = ai.slice(i, i + 3), [p, q, r] = bi.slice(i, i + 3)
      const same = (x === p && y === q && z === r) || (x === q && y === r && z === p) || (x === r && y === p && z === q)
      assert.ok(same, `${where} triangle ${i / 3} differs`)
      triangles++; if (x !== p) rotated++
    }
  }
  return { triangles, rotated }
}

async function pixels(image) {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/** glTF Transform stores node matrices as translation/rotation/scale; write the source matrices back unchanged. */
function keepNodeMatrices(output, input) {
  const json = glbJson(output), source = glbJson(input).nodes ?? []
  assert.deepEqual((json.nodes ?? []).map(node => node.name), source.map(node => node.name), 'node order')
  source.forEach((node, index) => {
    if (!node.matrix) return
    const target = json.nodes[index]
    delete target.translation; delete target.rotation; delete target.scale
    target.matrix = node.matrix
  })
  let text = Buffer.from(JSON.stringify(json))
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)])
  const binary = output.subarray(20 + output.readUInt32LE(12)), header = Buffer.alloc(20)
  header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(20 + text.length + binary.length, 8)
  header.writeUInt32LE(text.length, 12); header.writeUInt32LE(0x4e4f534a, 16)
  return Buffer.concat([header, text, binary])
}

async function compress(file) {
  const input = await fs.readFile(path.join(root, file))
  if ((glbJson(input).extensionsUsed ?? []).includes('EXT_meshopt_compression')) return null
  await MeshoptEncoder.ready; await ToolDecoder.ready
  const io = new NodeIO().setVertexLayout(VertexLayout.SEPARATE).registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': ToolDecoder })
  const document = await io.readBinary(input)
  const original = await io.readBinary(input)
  const textures = { webp: 0, removed: 0 }
  for (const texture of document.getRoot().listTextures()) {
    if (!texture.listParents().some(parent => parent.propertyType !== 'Root')) { texture.dispose(); textures.removed++; continue }
    if (texture.getMimeType() !== 'image/png') continue
    const png = Buffer.from(texture.getImage()), webp = await sharp(png).webp({ lossless: true, exact: true, effort: 6 }).toBuffer()
    const a = await pixels(png), b = await pixels(webp)
    assert.ok(a.width === b.width && a.height === b.height && a.data.equals(b.data), `${file}: WebP pixels differ for ${texture.getName()}`)
    texture.setImage(new Uint8Array(webp)).setMimeType('image/webp')
    if (texture.getURI()) texture.setURI(texture.getURI().replace(/\.png$/i, '.webp'))
    textures.webp++
  }
  if (textures.webp) document.createExtension(EXTTextureWebP).setRequired(true)
  document.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  const output = keepNodeMatrices(Buffer.from(await io.writeBinary(document)), input)
  if (output.length > input.length * .9) return { skipped: `saves only ${input.length - output.length} bytes` }
  // Material texture slots still point at identical pixels.
  const reread = await io.readBinary(output), materials = [original, reread].map(doc => doc.getRoot().listMaterials())
  assert.equal(materials[1].length, materials[0].length)
  assert.equal(reread.getRoot().listTextures().length, original.getRoot().listTextures().length - textures.removed)
  for (let m = 0; m < materials[0].length; m++) {
    for (const slot of ['getBaseColorTexture', 'getNormalTexture', 'getEmissiveTexture', 'getOcclusionTexture', 'getMetallicRoughnessTexture']) {
      const a = materials[0][m][slot](), b = materials[1][m][slot]()
      assert.equal(!!b, !!a, `${file}: ${slot}`)
      if (!a) continue
      const pa = await pixels(Buffer.from(a.getImage())), pb = await pixels(Buffer.from(b.getImage()))
      assert.ok(pa.data.equals(pb.data) && pa.width === pb.width, `${file}: ${slot} pixels differ`)
      const sampler = info => [info.getTexCoord(), info.getMagFilter(), info.getMinFilter(), info.getWrapS(), info.getWrapT()]
      assert.deepEqual(sampler(materials[1][m][slot + 'Info']()), sampler(materials[0][m][slot + 'Info']()), `${file}: ${slot} sampler`)
    }
  }
  const check = compareSnapshots(await threeSnapshot(input), await threeSnapshot(output), file)
  const inputJson = glbJson(input), outputJson = glbJson(output)
  assert.deepEqual(outputJson.asset.extras, inputJson.asset.extras, `${file}: asset extras`)
  assert.ok(outputJson.buffers.every(buffer => buffer.uri === undefined), `${file}: external buffer`)
  return { input, output, textures, check }
}

const sentenceFor = text => text.includes('EXT_meshopt_compression') ? text : `${text} ${sentence}`
const record = (result, extra = {}) => ({ tool, geometry: geometryNote, ...extra, uncompressed_bytes: result.input.length, uncompressed_sha256: sha(result.input) })
const jobs = [
  ...['head', 'chest', 'abdomen', 'arms-left', 'arms-right', 'legs-left', 'legs-right'].map(name => ({ file: `anatomy/${name}.glb`, manifest: 'anatomy/manifest.json', name })),
  { file: 'anatomy/extras.glb', manifest: 'anatomy/extras.manifest.json' },
  { file: 'anatomy/skin.glb', manifest: 'anatomy/skin.manifest.json' },
  { file: 'anatomy/chest-surface.glb', manifest: 'anatomy/chest-surface.manifest.json', hashKey: 'output_sha256' },
  { file: 'dental/teeth.glb', manifest: 'dental/teeth.manifest.json' },
  { file: 'human-detailed.glb', manifest: 'human-detailed.manifest.json', hashKey: 'output_sha256' },
]
const results = [], manifests = new Map() // one shared object per manifest file (anatomy/manifest.json lists seven models)
for (const job of jobs) {
  if (!manifests.has(job.manifest)) manifests.set(job.manifest, await readJson(job.manifest))
  const manifest = manifests.get(job.manifest), entry = job.name ? manifest.models[job.name] : manifest, hashKey = job.hashKey ?? 'sha256'
  const current = await fs.readFile(path.join(root, job.file))
  assert.equal(sha(current), entry[hashKey], `${job.file} does not match ${job.manifest}; run its prepare script first`)
  const result = await compress(job.file)
  if (!result || result.skipped) { console.log(`${job.file}: ${result?.skipped ?? 'already compressed'}, left unchanged`); continue }
  results.push({ job, result, manifest, entry, hashKey })
}
// All checks passed: write files and manifests.
for (const { job, result, entry, hashKey } of results) {
  await fs.writeFile(path.join(root, job.file), result.output)
  entry.bytes = result.output.length
  entry[hashKey] = sha(result.output)
  if (job.name) entry.compression = { uncompressed_bytes: result.input.length, uncompressed_sha256: sha(result.input) }
  else entry.compression = record(result, result.textures.webp ? { textures: textureNote } : {})
  const { input, output, check, textures } = result
  console.log(`${job.file}: ${input.length} -> ${output.length} bytes (${(100 - output.length / input.length * 100).toFixed(1)}% smaller); ${check.triangles} triangles identical (${check.rotated} start at another corner); ${textures.webp} PNG -> WebP, ${textures.removed} unused image(s) removed`)
}
const written = new Map(results.map(item => [item.job.manifest, item.manifest]))
for (const [file, manifest] of written) {
  if (file === 'anatomy/manifest.json') manifest.compression = { tool, geometry: geometryNote }
  if (typeof manifest.modifications === 'string') manifest.modifications = sentenceFor(manifest.modifications)
  await writeJson(file, manifest)
}
