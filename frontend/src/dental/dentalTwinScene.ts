/**
 * Realistic dental atlas scene: BodyParts3D 4.0 permanent teeth, maxilla and mandible (public/models/dental/teeth.glb)
 * with ivory enamel, a generated gingiva band, translucent jaw bone, per-tooth selection glow, smooth camera views,
 * an individual-tooth cutaway (clipping plane + procedural pulp, canals and neurovascular bundle), dental markers and
 * a visual scan sweep. Educational anatomy only — not a diagnosis. Per-frame work reuses preallocated objects.
 */
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { disposeScene } from '../three/disposeScene'
import { toothById, type Appliance } from './model'
import { dentalMarkers, type TwinView } from './dentalTwin'
import { bracket } from './anatomy'
import { caseToothOffset, jawOffset, type DentalSimulation } from './caseModel'

export type LayerId = 'enamel' | 'dentin' | 'pulp' | 'root'
export const layerIds: LayerId[] = ['enamel', 'dentin', 'pulp', 'root']
export interface SceneCallbacks {
  select(fdi: number): void
  hover(fdi: number | null): void
  marker(id: string): void
  scan(progress: number, done: boolean): void
  translate(text: string): string
}
interface ToothRecord {
  fdi: number; upper: boolean; mesh: T.Mesh; material: T.MeshPhysicalMaterial; axis: T.Vector3
  crown: number; apex: number; cej: number; labial: T.Vector3; neckB: number; glow: number; base: T.Vector3
}
interface InspectInfo { crown: number; cej: number; apex: number; rCrown: number; rRoot: number; rNeck: number; rBone: number; chamber: T.Vector3; canalMid: T.Vector3 }
interface Overlay { el: HTMLElement; anchor: T.Vector3; normal: T.Vector3 | null; kind: 'tooth' | 'gum' | 'jaw' | 'root' | 'label'; id: string; layer?: LayerId; jaw?: 'upper' | 'lower'; fdi?: number; shown: boolean; x: number; y: number; side?: 1 | -1 }

const UP = new T.Vector3(0, 1, 0)
const AXIS_X = new T.Vector3(1, 0, 0)
const HOVER_TINT = new T.Color('#3d8bff')
const cejFraction = { incisor: .43, canine: .38, premolar: .37, molar: .36 }
const ease = (t: number) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

export class DentalTwinScene {
  readonly renderer: T.WebGLRenderer
  readonly scene = new T.Scene()
  readonly camera = new T.PerspectiveCamera(32, 1, .05, 120)
  readonly controls: OrbitControls
  private environment: T.WebGLRenderTarget
  private dentition = new T.Group()
  private upperGroup = new T.Group()
  private lowerGroup = new T.Group()
  private teeth: ToothRecord[] = []
  private toothMeshes: T.Mesh[] = []
  private byFdi = new Map<number, ToothRecord>()
  private inspect = new T.Group()
  private layerMeshes: Record<LayerId, T.Mesh[]> = { enamel: [], dentin: [], pulp: [], root: [] }
  private layerValue: Record<LayerId, number> = { enamel: 1, dentin: 1, pulp: 1, root: 1 }
  private layerTarget: Record<LayerId, number> = { enamel: 1, dentin: 1, pulp: 1, root: 1 }
  private section = new T.Plane(new T.Vector3(0, 0, -1), 0)
  private sectionMaterials: T.Material[] = []
  private inspectMid = 0
  private inspectInfo: InspectInfo = { crown: 0, cej: 0, apex: 0, rCrown: .3, rRoot: .25, rNeck: .3, rBone: .5, chamber: new T.Vector3(), canalMid: new T.Vector3() }
  private uniforms = { uScanX: { value: -99 }, uScanOn: { value: 0 } }
  private scanBand: T.Mesh
  private scanState = { running: false, t: 0, fade: 0, reduced: false, start: 0 }
  private overlays: Overlay[] = []
  private overlayRoot: HTMLElement
  private ray = new T.Raycaster()
  private pointer = new T.Vector2()
  private hits: T.Intersection[] = []
  private pendingHover: { x: number; y: number } | null = null
  private hovered: number | null = null
  private selected = 11
  private view: TwinView = 'front'
  private reducedMotion = false
  private transition = { active: false, t: 0, start: 0, fromPos: new T.Vector3(), fromTarget: new T.Vector3(), toPos: new T.Vector3(), toTarget: new T.Vector3() }
  private tmp = new T.Vector3()
  private tmp2 = new T.Vector3()
  private jawAnchor = new T.Vector3()
  private jawNormal = new T.Vector3()
  private side = new T.Vector3()
  private clock = new T.Clock()
  private width = 1
  private height = 1
  private loaded = false
  private tmjAnchor = new T.Vector3(-4, 2, -3)

  constructor(private host: HTMLElement, overlayRoot: HTMLElement, private callbacks: SceneCallbacks) {
    this.overlayRoot = overlayRoot
    const renderer = this.renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); renderer.outputColorSpace = T.SRGBColorSpace
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = .92
    renderer.localClippingEnabled = true; renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap
    host.appendChild(renderer.domElement)
    const pmrem = new T.PMREMGenerator(renderer), room = new RoomEnvironment()
    this.environment = pmrem.fromScene(room, .04); this.scene.environment = this.environment.texture; this.scene.environmentIntensity = .42
    room.dispose(); pmrem.dispose()
    this.scene.add(new T.HemisphereLight('#fff8ef', '#8a7a78', 1.25))
    const key = new T.DirectionalLight('#fff3e2', 2.6); key.position.set(-3.5, 5, 7); key.castShadow = true
    key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = key.shadow.camera.bottom = -5; key.shadow.camera.right = key.shadow.camera.top = 5
    key.shadow.camera.near = 1; key.shadow.camera.far = 22; key.shadow.bias = -.0004; key.shadow.normalBias = .02; key.shadow.radius = 4
    this.scene.add(key)
    const fill = new T.DirectionalLight('#e6f0ff', .9); fill.position.set(5, -1, 4); this.scene.add(fill)
    const rim = new T.DirectionalLight('#ffffff', .8); rim.position.set(0, 3, -6); this.scene.add(rim)
    this.controls = new OrbitControls(this.camera, renderer.domElement)
    this.controls.enableDamping = true; this.controls.dampingFactor = .09; this.controls.minDistance = 2.2; this.controls.maxDistance = 22
    this.controls.rotateSpeed = .8; this.controls.zoomSpeed = .9
    this.dentition.add(this.upperGroup, this.lowerGroup); this.scene.add(this.dentition, this.inspect)
    this.scanBand = new T.Mesh(new T.PlaneGeometry(.9, 9), new T.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: T.AdditiveBlending,
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform float uOpacity; varying vec2 vUv; void main(){ float d=(vUv.x-0.5)/0.5; float core=exp(-d*d*180.0); float glow=exp(-d*d*9.0)*0.35; float v=smoothstep(0.0,0.22,vUv.y)*smoothstep(1.0,0.78,vUv.y); gl_FragColor=vec4(vec3(0.3,0.68,1.0)*(core+glow)*v*uOpacity, 1.0); }',
    }))
    this.scanBand.visible = false; this.scanBand.renderOrder = 10; this.scanBand.frustumCulled = false; this.scene.add(this.scanBand)
  }

  /** Load teeth.glb lazily and build the dentition (teeth, gingiva, bone, markers). */
  async load(url: string) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    const gltf = await new GLTFLoader().loadAsync(url)
    const meshes = new Map<string, T.Mesh>()
    gltf.scene.traverse(o => { if (o instanceof T.Mesh) meshes.set(o.name, o) })
    for (const [name, mesh] of meshes) {
      const fdi = /^tooth-(\d\d)$/.exec(name)?.[1]
      if (fdi) this.addTooth(Number(fdi), mesh)
      else if (name === 'mandible' || name.startsWith('maxilla')) this.addBone(name, mesh)
      else (mesh.material as T.Material).dispose()
    }
    if (this.teeth.length < 28) throw new Error('The dental model is incomplete.')
    for (const jaw of ['upper', 'lower'] as const) this.buildGingiva(jaw)
    this.buildMarkers()
    // Teaching-atlas offsets are in atlas units (arch half-width ≈ 1.52); convert to this model's units.
    this.atlasScale = Math.max(...this.teeth.map(t => Math.abs(t.base.x))) / 1.52
    this.loaded = true
    this.applyOrtho()
    this.setView(this.view, true)
    this.rebuildInspect()
  }

  private addTooth(fdi: number, source: T.Mesh) {
    const tooth = toothById(fdi)!, upper = fdi < 30, geometry = source.geometry
    ;(source.material as T.Material).dispose()
    const p = geometry.getAttribute('position') as T.BufferAttribute
    // Long axis by power iteration (geometry is centred on the tooth centroid), oriented apex -> crown.
    const m = [0, 0, 0, 0, 0, 0], v = new T.Vector3()
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); m[0] += v.x * v.x; m[1] += v.x * v.y; m[2] += v.x * v.z; m[3] += v.y * v.y; m[4] += v.y * v.z; m[5] += v.z * v.z }
    const axis = new T.Vector3(0, 1, 0)
    for (let k = 0; k < 40; k++) axis.set(m[0]! * axis.x + m[1]! * axis.y + m[2]! * axis.z, m[1]! * axis.x + m[3]! * axis.y + m[4]! * axis.z, m[2]! * axis.x + m[4]! * axis.y + m[5]! * axis.z).normalize()
    if ((axis.y < 0) !== upper) axis.negate()
    let crown = -Infinity, apex = Infinity
    for (let i = 0; i < p.count; i++) { const h = v.fromBufferAttribute(p, i).dot(axis); crown = Math.max(crown, h); apex = Math.min(apex, h) }
    const cej = crown - cejFraction[tooth.kind] * (crown - apex)
    // Natural colour: ivory crown (warmer at the neck, faint grey-blue translucency at the edge), yellower root.
    const colors = new Float32Array(p.count * 3), c = new T.Color()
    const edge = new T.Color('#dcdcd2'), body = new T.Color('#eadbbb'), neck = new T.Color('#dcc08c'), root = new T.Color('#d2b47a'), apexColor = new T.Color('#c09c62')
    for (let i = 0; i < p.count; i++) {
      const h = v.fromBufferAttribute(p, i).dot(axis)
      if (h >= cej) {
        const t = (h - cej) / (crown - cej)
        c.copy(neck).lerp(body, smooth(0, .45, t)).lerp(edge, smooth(.82, 1, t) * (tooth.kind === 'molar' || tooth.kind === 'premolar' ? .35 : .7))
        c.lerp(root, smooth(.08, -.02, t) * .6)
      } else c.copy(root).lerp(apexColor, smooth(cej, apex, h))
      const n = 1 + Math.sin(v.x * 9.1 + v.y * 7.3 + v.z * 5.7) * .012
      colors[i * 3] = c.r * n; colors[i * 3 + 1] = c.g * n; colors[i * 3 + 2] = c.b * n
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    const material = this.toothMaterial()
    const mesh = new T.Mesh(geometry, material)
    mesh.name = `tooth-${fdi}`; mesh.position.copy(source.position); mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.toothFdi = fdi
    const record: ToothRecord = { fdi, upper, mesh, material, axis, crown, apex, cej, labial: new T.Vector3(), neckB: .3, glow: 0, base: source.position.clone() }
    this.teeth.push(record); this.toothMeshes.push(mesh); this.byFdi.set(fdi, record)
    ;(upper ? this.upperGroup : this.lowerGroup).add(mesh)
  }

  private toothMaterial() {
    const material = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .3, metalness: 0, clearcoat: .5, clearcoatRoughness: .22,
      sheen: .4, sheenRoughness: .55, sheenColor: new T.Color('#fff1dc'), specularIntensity: .6, ior: 1.62,
      emissive: new T.Color('#1f8fff'), emissiveIntensity: 0, side: T.FrontSide })
    material.onBeforeCompile = shader => {
      shader.uniforms.uScanX = this.uniforms.uScanX; shader.uniforms.uScanOn = this.uniforms.uScanOn
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDentalWorld;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvDentalWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vDentalWorld;\nuniform float uScanX;\nuniform float uScanOn;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float dentalRim = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.0);
          totalEmissiveRadiance *= 0.55 + dentalRim * 2.4;
          float dentalD = (vDentalWorld.x - uScanX) / 0.24;
          totalEmissiveRadiance += vec3(0.22, 0.56, 1.0) * uScanOn * (exp(-dentalD * dentalD) * 0.55 + step(vDentalWorld.x, uScanX) * 0.12);`)
    }
    material.customProgramCacheKey = () => 'dental-tooth-v1'
    return material
  }

  private addBone(name: string, source: T.Mesh) {
    ;(source.material as T.Material).dispose()
    const material = new T.MeshPhysicalMaterial({ color: '#eadfc6', roughness: .72, metalness: 0, transparent: true, opacity: .26, depthWrite: false, sheen: .2, sheenColor: new T.Color('#fff6e6') })
    const mesh = new T.Mesh(source.geometry, material)
    mesh.name = name; mesh.position.copy(source.position); mesh.renderOrder = 2
    ;(name === 'mandible' ? this.lowerGroup : this.upperGroup).add(mesh)
    if (name === 'mandible') {
      // Right condyle (patient's right is -X): highest vertex on that side.
      const p = source.geometry.getAttribute('position') as T.BufferAttribute
      let best = -Infinity
      for (let i = 0; i < p.count; i++) if (p.getX(i) + source.position.x < -2.5 && p.getY(i) > best) { best = p.getY(i); this.tmjAnchor.set(p.getX(i), p.getY(i), p.getZ(i)).add(source.position) }
    }
  }

  private cejPoint(t: ToothRecord, target: T.Vector3) { return target.copy(t.axis).multiplyScalar(t.cej).add(t.mesh.position) }

  /** Smooth pink gingiva band lofted along the arch at the tooth necks, with papillae between the teeth. */
  private buildGingiva(jaw: 'upper' | 'lower') {
    const quads = jaw === 'upper' ? [1, 2] : [4, 3]
    const order = [...[7, 6, 5, 4, 3, 2, 1].map(p => quads[0]! * 10 + p), ...[1, 2, 3, 4, 5, 6, 7].map(p => quads[1]! * 10 + p)].map(f => this.byFdi.get(f)!)
    const points = order.map(t => this.cejPoint(t, new T.Vector3()))
    const centre = points.reduce((s, p) => s.add(p), new T.Vector3()).divideScalar(points.length)
    // Labial direction and neck half-width per tooth.
    order.forEach((t, i) => {
      const tangent = points[Math.min(i + 1, points.length - 1)]!.clone().sub(points[Math.max(i - 1, 0)]!).normalize()
      const labial = new T.Vector3().crossVectors(tangent, UP).setY(0).normalize()
      if (labial.dot(this.tmp.copy(points[i]!).sub(centre).setY(0)) < 0) labial.negate()
      t.labial.copy(labial)
      const p = t.mesh.geometry.getAttribute('position') as T.BufferAttribute, v = new T.Vector3()
      let half = 0
      for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k); if (Math.abs(v.dot(t.axis) - t.cej) < .1) half = Math.max(half, Math.abs(v.dot(labial))) }
      t.neckB = half || .3
    })
    const first = points[0]!, last = points[points.length - 1]!
    const ext = [first.clone().add(first.clone().sub(points[1]!).normalize().multiplyScalar(.45)), ...points, last.clone().add(last.clone().sub(points[points.length - 2]!).normalize().multiplyScalar(.45))]
    const curve = new T.CatmullRomCurve3(ext, false, 'centripetal')
    const S = 300, K = 28, N = order.length, positions: number[] = [], colors: number[] = [], indices: number[] = []
    const C = new T.Vector3(), tg = new T.Vector3(), r = new T.Vector3(), n = new T.Vector3(), axis = new T.Vector3(), color = new T.Color()
    const margin = new T.Color('#d4818a'), attached = new T.Color('#e8a7a8'), mucosa = new T.Color('#d98d93')
    for (let s = 0; s <= S; s++) {
      const u = s / S; curve.getPoint(u, C); curve.getTangent(u, tg)
      const f = u * (N + 1) - 1, fc = Math.min(N - 1, Math.max(0, f)), i0 = Math.floor(Math.min(fc, N - 1.0001)), a = fc - i0
      const t0 = order[i0]!, t1 = order[Math.min(i0 + 1, N - 1)]!
      axis.copy(t0.axis).lerp(t1.axis, a).normalize()
      r.copy(axis).negate(); r.addScaledVector(tg, -r.dot(tg)).normalize()
      n.crossVectors(tg, r).normalize(); if (n.dot(this.tmp.copy(C).sub(centre).setY(0)) < 0) n.negate()
      const g = f - Math.floor(f), papilla = f >= 0 && f <= N - 1 ? Math.sin(Math.PI * g) ** 4 : 0
      const taper = smooth(-1, -.25, f) * smooth(N, N - .75, f)
      const W = (T.MathUtils.lerp(t0.neckB, t1.neckB, a) + .04) * (.3 + .7 * taper)
      const bMin = -.03 - .2 * papilla * taper, bMax = .2 + .62 * (.4 + .6 * taper)
      const mid = (bMin + bMax) / 2, half = (bMax - bMin) / 2
      for (let k = 0; k < K; k++) {
        const th = k / K * Math.PI * 2, ca = Math.cos(th), sa = Math.sin(th)
        const la = W * Math.sign(ca) * Math.abs(ca) ** .35, lb = mid + half * Math.sign(sa) * Math.abs(sa) ** .7
        positions.push(C.x + n.x * la + r.x * lb, C.y + n.y * la + r.y * lb, C.z + n.z * la + r.z * lb)
        const depth = (lb - bMin) / (bMax - bMin)
        color.copy(margin).lerp(attached, smooth(0, .35, depth)).lerp(mucosa, smooth(.7, 1, depth))
        colors.push(color.r, color.g, color.b)
      }
    }
    for (let s = 0; s < S; s++) for (let k = 0; k < K; k++) {
      const a = s * K + k, b = s * K + (k + 1) % K, c = a + K, d = b + K
      indices.push(a, c, b, b, c, d)
    }
    for (const [ring, flip] of [[0, true], [S, false]] as const) {
      const centreIndex = positions.length / 3, cc = new T.Vector3()
      for (let k = 0; k < K; k++) cc.add(this.tmp.fromArray(positions, (ring * K + k) * 3))
      cc.divideScalar(K); positions.push(cc.x, cc.y, cc.z); colors.push(margin.r, margin.g, margin.b)
      for (let k = 0; k < K; k++) { const a = ring * K + k, b = ring * K + (k + 1) % K; if (flip) indices.push(centreIndex, a, b); else indices.push(centreIndex, b, a) }
    }
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3)); geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geometry.setIndex(indices); geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const gum = new T.Mesh(geometry, new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .46, metalness: 0, clearcoat: .35, clearcoatRoughness: .3,
      sheen: .7, sheenRoughness: .5, sheenColor: new T.Color('#ffd3d3'), side: T.DoubleSide }))
    gum.name = `gingiva-${jaw}`; gum.castShadow = gum.receiveShadow = true; gum.renderOrder = 1
    ;(jaw === 'upper' ? this.upperGroup : this.lowerGroup).add(gum)
  }

  // ---------- Markers and labels (HTML overlay positioned by projection) ----------
  private addOverlay(o: Omit<Overlay, 'el' | 'shown' | 'x' | 'y'>, text: string, title: string) {
    const el = document.createElement(o.kind === 'label' ? 'div' : 'button')
    el.className = `dtw-overlay dtw-${o.kind}`
    if (o.kind === 'label') { el.innerHTML = '<i></i><b></b><span></span>'; if (o.side === -1) el.classList.add('is-left') }
    else { (el as HTMLButtonElement).type = 'button'; el.innerHTML = o.kind === 'tooth' ? '<span></span>' : '<i></i><span></span>' }
    el.querySelector('span')!.textContent = text
    el.setAttribute(o.kind === 'label' ? 'data-label' : 'aria-label', title)
    if (o.kind !== 'label') { el.title = title; el.addEventListener('click', event => { event.stopPropagation(); if (o.kind === 'tooth') this.callbacks.select(o.fdi!); else this.callbacks.marker(o.id) }) }
    el.style.display = 'none'
    this.overlayRoot.appendChild(el)
    const overlay: Overlay = { ...o, el, shown: false, x: -1, y: -1 }
    this.overlays.push(overlay)
    return overlay
  }

  private buildMarkers() {
    const tr = this.callbacks.translate
    const t = (f: number) => this.byFdi.get(f)!
    const gumPoint = (a: ToothRecord, b: ToothRecord | null) => {
      const p = this.cejPoint(a, new T.Vector3()); if (b) p.add(this.cejPoint(b, this.tmp)).multiplyScalar(.5)
      const labial = b ? a.labial.clone().add(b.labial).normalize() : a.labial.clone()
      return { anchor: p.addScaledVector(labial, a.neckB + .1).addScaledVector(a.axis, -.22), normal: labial }
    }
    const gum: [string, ToothRecord, ToothRecord | null, 'upper' | 'lower'][] = [['gum-upper-front', t(11), t(21), 'upper'], ['gum-upper-back', t(16), null, 'upper'], ['gum-lower-front', t(41), t(31), 'lower'], ['gum-lower-back', t(36), null, 'lower']]
    for (const [id, a, b, jaw] of gum) {
      const def = dentalMarkers.find(m => m.id === id)!, { anchor, normal } = gumPoint(a, b)
      this.addOverlay({ kind: 'gum', id, anchor, normal, jaw }, tr(def.label), tr(def.label))
    }
    const t13 = t(13), t43 = t(43)
    const maxilla = t13.mesh.position.clone().addScaledVector(t13.axis, t13.apex - .15).addScaledVector(t13.labial, .45)
    const mid = this.cejPoint(t(41), new T.Vector3()).add(this.cejPoint(t(31), this.tmp)).multiplyScalar(.5)
    const mandible = mid.addScaledVector(t43.axis, -1.95).addScaledVector(t(41).labial, .55)
    for (const [id, anchor, normal, jaw] of [['maxilla', maxilla, t13.labial.clone(), 'upper'], ['mandible', mandible, t(41).labial.clone(), 'lower'], ['tmj', this.tmjAnchor.clone(), new T.Vector3(-1, 0, 0), 'lower']] as const) {
      const def = dentalMarkers.find(m => m.id === id)!
      this.addOverlay({ kind: 'jaw', id, anchor, normal, jaw }, tr(def.label), tr(def.label))
    }
    for (const tooth of this.teeth) {
      const anchor = tooth.mesh.position.clone().addScaledVector(tooth.axis, tooth.cej + (tooth.crown - tooth.cej) * .55).addScaledVector(tooth.labial, tooth.neckB + .55)
      this.addOverlay({ kind: 'tooth', id: `tooth-${tooth.fdi}`, fdi: tooth.fdi, anchor, normal: null, jaw: tooth.upper ? 'upper' : 'lower' }, String(tooth.fdi), `FDI ${tooth.fdi} · ${tr(toothById(tooth.fdi)!.name)}`)
    }
    // Labels and root markers of the cutaway; anchors are updated every frame from the camera side.
    const labels: [string, string, LayerId, 1 | -1][] = [['enamel', 'Enamel', 'enamel', 1], ['dentin', 'Dentin', 'dentin', -1], ['chamber', 'Pulp chamber', 'pulp', 1], ['canal', 'Root canal', 'pulp', -1], ['nerve', 'Nerve & blood vessels', 'pulp', 1], ['root', 'Root (cementum)', 'root', 1], ['pdl', 'Periodontal ligament', 'root', -1], ['bone', 'Alveolar bone', 'root', -1], ['gum', 'Gum (gingiva)', 'root', 1]]
    for (const [id, text, layer, side] of labels) this.addOverlay({ kind: 'label', id, layer, side, anchor: new T.Vector3(), normal: null }, tr(text), tr(text))
    for (const id of ['root-apex']) { const def = dentalMarkers.find(m => m.id === id)!; this.addOverlay({ kind: 'root', id, anchor: new T.Vector3(), normal: null, layer: 'root' }, tr(def.label), tr(def.label)) }
  }

  // ---------- Individual tooth and cutaway ----------
  private rebuildInspect() {
    for (const child of [...this.inspect.children]) { this.inspect.remove(child); disposeInspect(child) }
    for (const key of layerIds) this.layerMeshes[key] = []
    this.sectionMaterials = []
    const record = this.byFdi.get(this.selected)
    if (!record || !this.loaded) return
    const tooth = toothById(record.fdi)!, geometry = record.mesh.geometry, { axis, crown, apex, cej } = record
    const frame = new T.Group(); frame.quaternion.setFromUnitVectors(axis, UP)
    const mid = (crown + apex) / 2; this.inspectMid = mid
    frame.position.set(0, -mid, 0); this.inspect.add(frame)
    const wy = (h: number) => h - mid
    const keepCrown = new T.Plane(new T.Vector3(0, 1, 0), -wy(cej)), keepRoot = new T.Plane(new T.Vector3(0, -1, 0), wy(cej))
    const clipped = (planes: T.Plane[], m: T.Material) => { m.clippingPlanes = planes; m.userData.basePlanes = planes; this.sectionMaterials.push(m); return m }
    const add = (layer: LayerId, mesh: T.Mesh, order = 0, context = false) => { mesh.userData.context = context; mesh.renderOrder = order; frame.add(mesh); this.layerMeshes[layer].push(mesh); return mesh }
    const cap = (color: string) => new T.MeshBasicMaterial({ color, side: T.BackSide })
    // Outer surface: enamel crown + root (cementum), with flat cut-face "caps" (back faces) in tissue colours.
    const enamel = this.toothMaterial(); enamel.emissiveIntensity = 0
    add('enamel', new T.Mesh(geometry, clipped([keepCrown], enamel)))
    add('enamel', new T.Mesh(geometry, clipped([keepCrown], cap('#f4eedf'))))
    const rootMat = this.toothMaterial()
    add('root', new T.Mesh(geometry, clipped([keepRoot], rootMat)))
    add('root', new T.Mesh(geometry, clipped([keepRoot], cap('#d9bc85'))))
    // Dentin: the surface offset inwards by the enamel (crown) or cementum (root) thickness.
    const p = geometry.getAttribute('position') as T.BufferAttribute, nrm = geometry.getAttribute('normal') as T.BufferAttribute
    const inner = new Float32Array(p.count * 3), outer = new Float32Array(p.count * 3), v = new T.Vector3(), nv = new T.Vector3()
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); nv.fromBufferAttribute(nrm, i)
      const h = v.dot(axis), thickness = h > cej ? .025 + .11 * smooth(cej, cej + .55 * (crown - cej), h) : .022
      inner[i * 3] = v.x - nv.x * thickness; inner[i * 3 + 1] = v.y - nv.y * thickness; inner[i * 3 + 2] = v.z - nv.z * thickness
      outer[i * 3] = v.x + nv.x * .03; outer[i * 3 + 1] = v.y + nv.y * .03; outer[i * 3 + 2] = v.z + nv.z * .03
    }
    const dentinGeometry = new T.BufferGeometry(); dentinGeometry.setAttribute('position', new T.BufferAttribute(inner, 3)); dentinGeometry.setIndex(geometry.index!.clone()); dentinGeometry.computeVertexNormals()
    add('dentin', new T.Mesh(dentinGeometry, clipped([], new T.MeshStandardMaterial({ color: '#e2c58f', roughness: .62 }))))
    add('dentin', new T.Mesh(dentinGeometry, clipped([], cap('#dcb978'))), 1)
    // Periodontal ligament (thin shell around the root) and the alveolar bone block.
    const pdlGeometry = new T.BufferGeometry(); pdlGeometry.setAttribute('position', new T.BufferAttribute(outer, 3)); pdlGeometry.setIndex(geometry.index!.clone()); pdlGeometry.computeVertexNormals()
    const pdlPlane = new T.Plane(new T.Vector3(0, -1, 0), wy(cej - .14))
    add('root', new T.Mesh(pdlGeometry, clipped([pdlPlane], new T.MeshStandardMaterial({ color: '#d98f8a', roughness: .7, transparent: true, opacity: .5, depthWrite: false }))), 3, true)
    add('root', new T.Mesh(pdlGeometry, clipped([pdlPlane], cap('#c97a74'))), -1, true)
    // Cross-section radii and k-means root-canal paths.
    const u = new T.Vector3(1, 0, 0); if (Math.abs(u.dot(axis)) > .9) u.set(0, 0, 1)
    u.addScaledVector(axis, -u.dot(axis)).normalize(); const w = new T.Vector3().crossVectors(u, axis).normalize()
    const radiusAt = (h: number) => { let r = 0; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const d = v.dot(axis); if (Math.abs(d - h) < .07) r = Math.max(r, Math.hypot(v.dot(u), v.dot(w))) } return r || .25 }
    const rNeck = radiusAt(cej), rCrown = radiusAt(cej + .6 * (crown - cej)), rRoot = radiusAt((cej + apex) / 2)
    const roots = Math.max(1, Math.min(3, tooth.roots)), levels = 7, centres: { a: number; b: number }[][] = []
    let previous: { a: number; b: number }[] = []
    for (let k = 0; k < levels; k++) {
      const h = T.MathUtils.lerp(cej - .04, apex + .12, k / (levels - 1)), pts: number[] = []
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (Math.abs(v.dot(axis) - h) < .07) pts.push(v.dot(u), v.dot(w)) }
      const count = pts.length / 2
      if (!count) { centres.push(previous.map(c => ({ ...c }))); continue }
      let current: { a: number; b: number }[]
      if (!previous.length) {
        let ma = 0, mb = 0; for (let i = 0; i < count; i++) { ma += pts[i * 2]!; mb += pts[i * 2 + 1]! } ma /= count; mb /= count
        let caa = 0, cab = 0, cbb = 0; for (let i = 0; i < count; i++) { const da = pts[i * 2]! - ma, db = pts[i * 2 + 1]! - mb; caa += da * da; cab += da * db; cbb += db * db }
        const angle = .5 * Math.atan2(2 * cab, caa - cbb), spread = Math.sqrt((caa + cbb) / count) * .55
        current = Array.from({ length: roots }, (_, r) => roots === 1 ? { a: ma, b: mb } : { a: ma + Math.cos(angle + r * Math.PI * 2 / roots) * spread, b: mb + Math.sin(angle + r * Math.PI * 2 / roots) * spread })
      } else current = previous.map(c => ({ ...c }))
      for (let iteration = 0; iteration < 8 && roots > 1; iteration++) {
        const sums = current.map(() => ({ a: 0, b: 0, n: 0 }))
        for (let i = 0; i < count; i++) {
          const a = pts[i * 2]!, b = pts[i * 2 + 1]!; let best = 0, bestD = Infinity
          current.forEach((c, r) => { const d = (c.a - a) ** 2 + (c.b - b) ** 2; if (d < bestD) { bestD = d; best = r } })
          const s = sums[best]!; s.a += a; s.b += b; s.n++
        }
        current = current.map((c, r) => sums[r]!.n ? { a: sums[r]!.a / sums[r]!.n, b: sums[r]!.b / sums[r]!.n } : c)
      }
      if (roots === 1) { let ma = 0, mb = 0; for (let i = 0; i < count; i++) { ma += pts[i * 2]!; mb += pts[i * 2 + 1]! } current = [{ a: ma / count, b: mb / count }] }
      centres.push(current); previous = current
    }
    const at = (h: number, c: { a: number; b: number }) => new T.Vector3().addScaledVector(axis, h).addScaledVector(u, c.a).addScaledVector(w, c.b)
    const top = centres[0]!.reduce((s, c) => ({ a: s.a + c.a / centres[0]!.length, b: s.b + c.b / centres[0]!.length }), { a: 0, b: 0 })
    const chamberH = cej + .2 * (crown - cej), chamber = at(chamberH, top)
    const pulpMaterial = new T.MeshStandardMaterial({ color: '#cf5361', roughness: .45, emissive: new T.Color('#5a0d16'), emissiveIntensity: .25 })
    const chamberMesh = new T.Mesh(new T.SphereGeometry(1, 28, 18), pulpMaterial)
    chamberMesh.position.copy(chamber); chamberMesh.quaternion.setFromUnitVectors(UP, axis)
    chamberMesh.scale.set(rNeck * .3, (crown - cej) * .22, rNeck * .27); add('pulp', chamberMesh, 4)
    const nerveColors = ['#f2cd52', '#df4050', '#4a6fd8']
    const levelH = (k: number) => T.MathUtils.lerp(cej - .04, apex + .12, k / (levels - 1))
    for (let r = 0; r < roots; r++) {
      const path = [chamber.clone(), ...centres.map((c, k) => at(levelH(k), c[r] ?? c[0]!))]
      const end = path[path.length - 1]!
      add('pulp', new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(path), 48, Math.min(.034, rRoot * .16), 10), pulpMaterial), 4)
      nerveColors.forEach((color, i) => {
        const offset = new T.Vector3().addScaledVector(u, Math.cos(i * 2.1) * .012).addScaledVector(w, Math.sin(i * 2.1) * .012)
        const nervePath = [...path.map(q => q.clone().add(offset)), end.clone().addScaledVector(axis, -.22).add(offset.clone().multiplyScalar(3)), end.clone().addScaledVector(axis, -.5).add(offset.clone().multiplyScalar(9))]
        add('pulp', new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(nervePath), 56, .0085, 6), new T.MeshStandardMaterial({ color, roughness: .5, emissive: new T.Color(color), emissiveIntensity: .12 })), 5)
      })
    }
    // Bone block and gum cuff (context, belong to the root layer).
    const rBone = Math.max(rNeck, rRoot) * 1.9, boneTop = cej - .16, boneBottom = apex - .42
    const boneGeometry = new T.CylinderGeometry(rBone, rBone * .92, boneTop - boneBottom, 48, 1)
    const boneFront = new T.Mesh(boneGeometry, clipped([], new T.MeshPhysicalMaterial({ color: '#eadcc0', roughness: .8, transparent: true, opacity: .4, depthWrite: false })))
    const boneBack = new T.Mesh(boneGeometry, clipped([], new T.MeshStandardMaterial({ color: '#e3d2b0', roughness: 1, side: T.BackSide })))
    for (const bone of [boneFront, boneBack]) { bone.position.copy(axis).multiplyScalar((boneTop + boneBottom) / 2); bone.quaternion.setFromUnitVectors(UP, axis) }
    add('root', boneBack, -2, true); add('root', boneFront, 6, true)
    const gumGeometry = new T.TorusGeometry(rNeck * 1.12, .07, 14, 48)
    const gumMat = clipped([], new T.MeshPhysicalMaterial({ color: '#db8b92', roughness: .45, sheen: .6, sheenColor: new T.Color('#ffd3d3'), clearcoat: .3 }))
    const gumCut = clipped([], cap('#c46d76'))
    for (const material of [gumMat, gumCut]) {
      const ring = new T.Mesh(gumGeometry, material)
      ring.position.copy(axis).multiplyScalar(cej - .1); ring.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis); ring.scale.set(1, 1, 1.35)
      add('root', ring, 1, true)
    }
    this.inspectInfo = { crown: wy(crown), cej: wy(cej), apex: wy(apex), rCrown, rRoot, rNeck, rBone, chamber: new T.Vector3(0, wy(chamberH), 0), canalMid: new T.Vector3(0, wy(cej - .22 * (cej - apex)), 0) }
    frame.updateMatrixWorld(true)
    this.applySection()
    this.inspect.visible = this.view === 'tooth' || this.view === 'internal'
  }

  private applySection() {
    const cut = this.view === 'internal'
    for (const material of this.sectionMaterials) {
      const base = (material.userData.basePlanes ?? []) as T.Plane[]
      material.clippingPlanes = cut ? [...base, this.section] : base
      material.needsUpdate = true
    }
  }

  // ---------- Public API ----------
  setSelected(fdi: number) {
    if (fdi === this.selected) return
    this.selected = fdi
    this.rebuildInspect()
    if (this.view === 'closeup' || this.view === 'tooth' || this.view === 'internal') this.setView(this.view)
  }

  setLayers(layers: Record<LayerId, boolean>) { for (const key of layerIds) this.layerTarget[key] = layers[key] ? 1 : 0; if (this.reducedMotion) for (const key of layerIds) this.layerValue[key] = this.layerTarget[key] }

  setReducedMotion(value: boolean) { this.reducedMotion = value; this.controls.enableDamping = !value }

  setView(view: TwinView, instant = false) {
    const changed = view !== this.view
    this.view = view
    const isolated = view === 'tooth' || view === 'internal'
    this.dentition.visible = !isolated
    this.upperGroup.visible = view !== 'lower'
    this.lowerGroup.visible = view !== 'upper'
    this.inspect.visible = isolated && this.byFdi.has(this.selected)
    if (isolated && !this.byFdi.has(this.selected)) this.dentition.visible = true
    if (changed || instant) this.applySection()
    const pos = this.transition.toPos, target = this.transition.toTarget
    const record = this.byFdi.get(this.selected)
    switch (view) {
      case 'front': target.set(0, .05, .4); pos.set(0, .3, 13.2); break
      case 'left': target.set(.6, .05, .1); pos.set(12, .4, 2.6); break
      case 'right': target.set(-.6, .05, .1); pos.set(-12, .4, 2.6); break
      case 'upper': target.set(0, .9, .2); pos.set(0, -10.5, 1.1); break
      case 'lower': target.set(0, -.6, .2); pos.set(0, 10.5, 1.1); break
      case 'closeup':
        if (record) { this.tmp.copy(record.axis).multiplyScalar(record.cej + (record.crown - record.cej) * .3).add(record.mesh.position); target.copy(this.tmp); pos.copy(target).addScaledVector(record.labial, 5.2).addScaledVector(UP, record.upper ? -.6 : .6) }
        else { target.set(0, 0, 1.5); pos.set(0, .2, 7) }
        break
      default:
        target.set(0, 0, 0)
        if (this.byFdi.has(this.selected)) { target.set(0, -.12, 0); pos.set(1.6, .45, 6.4) }
        else { target.set(0, .05, .4); pos.set(0, .3, 13.2) }
    }
    if (instant || this.reducedMotion) { this.camera.position.copy(pos); this.controls.target.copy(target); this.transition.active = false; this.controls.update() }
    else { this.transition.fromPos.copy(this.camera.position); this.transition.fromTarget.copy(this.controls.target); this.transition.t = 0; this.transition.start = performance.now(); this.transition.active = true }
  }

  reset() { this.setView(this.view) }
  zoom(delta: number) { this.transition.active = false; this.camera.position.sub(this.controls.target).multiplyScalar(delta > 0 ? .82 : 1.22).clampLength(this.controls.minDistance, this.controls.maxDistance).add(this.controls.target); this.controls.update() }
  rotate(delta: number) { this.transition.active = false; const s = new T.Spherical().setFromVector3(this.tmp.copy(this.camera.position).sub(this.controls.target)); s.theta += delta; this.camera.position.copy(this.controls.target).add(this.tmp.setFromSpherical(s)); this.controls.update() }

  startScan() {
    this.scanState.running = true; this.scanState.t = 0; this.scanState.start = performance.now(); this.scanState.fade = 0; this.scanState.reduced = this.reducedMotion
    this.uniforms.uScanOn.value = 1; this.uniforms.uScanX.value = this.reducedMotion ? 99 : -4
    this.callbacks.scan(0, false)
  }
  cancelScan() { this.scanState.running = false; this.scanState.fade = 0; this.uniforms.uScanOn.value = 0; this.scanBand.visible = false }

  resize(width: number, height: number) {
    if (!width || !height) return
    this.width = width; this.height = height
    this.camera.aspect = width / height
    // Keep the whole arch in frame on narrow screens.
    this.camera.fov = width / height < .8 ? 46 : 32
    this.camera.updateProjectionMatrix(); this.renderer.setSize(width, height)
  }

  hoverAt(x: number, y: number) { this.pendingHover = { x, y } }
  clearHover() { this.pendingHover = null; if (this.hovered !== null) { this.hovered = null; this.callbacks.hover(null) } }

  /** Ray-pick a tooth at client coordinates (dentition views only). */
  pick(clientX: number, clientY: number): number | null {
    if (!this.loaded || !this.dentition.visible) return null
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1)
    this.ray.setFromCamera(this.pointer, this.camera); this.hits.length = 0
    this.ray.intersectObjects(this.toothMeshes, false, this.hits)
    for (const hit of this.hits) if (hit.object.visible && hit.object.parent?.visible) return hit.object.userData.toothFdi as number
    return null
  }

  snapshot() { return { moving: this.transition.active, loaded: this.loaded, view: this.view, selected: this.selected, teeth: this.teeth.length, hovered: this.hovered, camera: this.camera.position.toArray().map(n => +n.toFixed(2)) } }

  /** Screen position of a tooth crown (client coordinates relative to the canvas), for tests and tooltips. */
  toothScreen(fdi: number) {
    const t = this.byFdi.get(fdi); if (!t) return null
    this.tmp.copy(t.axis).multiplyScalar(t.cej + (t.crown - t.cej) * .55).add(t.mesh.position).project(this.camera)
    return { x: (this.tmp.x + 1) / 2 * this.width, y: (1 - this.tmp.y) / 2 * this.height }
  }

  frame() {
    const dt = Math.min(.12, this.clock.getDelta())
    if (this.transition.active) {
      this.transition.t = Math.min(1, (performance.now() - this.transition.start) / 850)
      const k = ease(this.transition.t)
      this.camera.position.lerpVectors(this.transition.fromPos, this.transition.toPos, k)
      this.controls.target.lerpVectors(this.transition.fromTarget, this.transition.toTarget, k)
      if (this.transition.t >= 1) this.transition.active = false
    }
    this.controls.update()
    if (this.pendingHover && this.loaded) {
      const { x, y } = this.pendingHover; this.pendingHover = null
      const fdi = this.pick(x, y)
      if (fdi !== this.hovered) { this.hovered = fdi; this.callbacks.hover(fdi) }
    }
    const step = this.reducedMotion ? 1 : Math.min(1, dt * 7)
    for (const t of this.teeth) {
      const goal = t.fdi === this.selected ? .62 : t.fdi === this.hovered ? .5 : 0
      if (Math.abs(t.glow - goal) > .002) {
        t.glow += (goal - t.glow) * step; t.material.emissiveIntensity = t.glow
        t.material.color.setRGB(1, 1, 1).lerp(HOVER_TINT, Math.min(1, t.glow * 1.25))
      }
    }
    for (const key of layerIds) {
      const goal = this.layerTarget[key]
      if (Math.abs(this.layerValue[key] - goal) > .002) this.layerValue[key] += (goal - this.layerValue[key]) * (this.reducedMotion ? 1 : Math.min(1, dt * 8))
      else this.layerValue[key] = goal
      const value = this.layerValue[key]
      for (const mesh of this.layerMeshes[key]) {
        mesh.visible = value > .01 && (!mesh.userData.context || this.view === 'internal')
        const material = mesh.material as T.Material
        const base = (material.userData.baseOpacity ??= material.opacity) as number
        const transparent = (material.userData.baseTransparent ??= material.transparent) as boolean
        material.opacity = base * value; material.transparent = transparent || value < .999
      }
    }
    if (this.view === 'internal') {
      // Section plane through the tooth axis, removing the half that faces the camera.
      this.tmp.set(this.camera.position.x, 0, this.camera.position.z)
      if (this.tmp.lengthSq() > 1e-4) { this.tmp.normalize(); this.section.normal.copy(this.tmp).negate(); this.section.constant = 0 }
    }
    this.updateJaw(dt)
    this.updateScan(dt)
    this.renderer.render(this.scene, this.camera)
    this.updateOverlays()
  }

  /* ---- Jaw opening: the lower jaw (mandible, lower teeth and gum) swings down on the temporomandibular hinge ---- */
  private jawValue = 0
  private jawTarget = 0
  private readonly jawPivot = new T.Vector3()
  private readonly jawQuat = new T.Quaternion()
  private static readonly JAW_MAX = T.MathUtils.degToRad(22) // a comfortable, natural mouth opening
  private static readonly JAW_GLIDE = 1.1 // the condyles also slide forward as the mouth opens (hinge + glide)

  /** Open or close the mouth smoothly; the camera tilts to look inside when opening from a front-facing view. */
  setJawOpen(open: boolean) {
    this.jawTarget = open ? 1 : 0
    if (this.reducedMotion) { this.jawValue = this.jawTarget; this.applyJaw() }
    if (!['front', 'closeup', 'left', 'right'].includes(this.view)) return
    const toPos = this.transition.toPos, toTarget = this.transition.toTarget
    if (this.view === 'front' || this.view === 'closeup') {
      if (open) { toTarget.set(0, -.35, .6); toPos.set(0, 3.4, 12.4) } else { toTarget.set(0, .05, .4); toPos.set(0, .3, 13.2) }
    } else {
      const sign = this.view === 'left' ? 1 : -1
      if (open) { toTarget.set(.6 * sign, -.7, .4); toPos.set(12.4 * sign, -.2, 2.2) } else { toTarget.set(.6 * sign, .05, .1); toPos.set(12 * sign, .4, 2.6) }
    }
    if (this.reducedMotion) { this.camera.position.copy(toPos); this.controls.target.copy(toTarget); this.transition.active = false; this.controls.update() }
    else { this.transition.fromPos.copy(this.camera.position); this.transition.fromTarget.copy(this.controls.target); this.transition.t = 0; this.transition.start = performance.now(); this.transition.active = true }
  }

  get jawOpen() { return this.jawTarget > .5 }

  private updateJaw(dt: number) {
    if (Math.abs(this.jawValue - this.jawTarget) < .001) return
    this.jawValue += (this.jawTarget - this.jawValue) * Math.min(1, dt * 4.5)
    if (Math.abs(this.jawValue - this.jawTarget) < .002) this.jawValue = this.jawTarget
    this.applyJaw()
  }

  private hingeFound = false

  /**
   * Temporomandibular hinge: the condyles are the most POSTERIOR points of the top of each mandibular ramus
   * (the coronoid process in front of them is about as high, so "highest point" alone would pick the wrong one).
   */
  private findHinge() {
    this.hingeFound = true
    const mandible = this.lowerGroup.children.find(child => child.name === 'mandible') as T.Mesh | undefined
    if (!mandible) { this.jawPivot.set(0, this.tmjAnchor.y, this.tmjAnchor.z); return }
    const position = mandible.geometry.getAttribute('position') as T.BufferAttribute, p = new T.Vector3()
    const box = new T.Box3().setFromBufferAttribute(position)
    const top = box.max.y - (box.max.y - box.min.y) * .12, halfWidth = (box.max.x - box.min.x) / 2, mid = (box.max.x + box.min.x) / 2
    let count = 0, sumY = 0, sumZ = 0
    for (const sign of [-1, 1]) {
      let best: T.Vector3 | null = null
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i)
        if (p.y < top || (p.x - mid) * sign < halfWidth * .55) continue
        if (!best || p.z < best.z) best = p.clone()
      }
      if (best) { best.add(mandible.position); sumY += best.y; sumZ += best.z; count++ }
    }
    if (count) this.jawPivot.set(0, sumY / count, sumZ / count)
    else this.jawPivot.set(0, this.tmjAnchor.y, this.tmjAnchor.z)
  }

  private applyJaw() {
    // Hinge axis: left-right (X) through the condyles. Rotation about a pivot: position = p - R·p, plus a forward glide.
    if (!this.hingeFound) this.findHinge()
    this.jawQuat.setFromAxisAngle(AXIS_X, this.jawValue * DentalTwinScene.JAW_MAX)
    this.lowerGroup.quaternion.copy(this.jawQuat)
    this.lowerGroup.position.copy(this.jawPivot).sub(this.tmp2.copy(this.jawPivot).applyQuaternion(this.jawQuat))
    this.lowerGroup.position.z += this.jawValue * DentalTwinScene.JAW_GLIDE
    this.lowerGroup.position.add(this.jawShift)
    this.lowerGroup.updateMatrixWorld(true)
  }

  /* ---- Orthodontic teaching: brackets + archwire, exaggerated case poses and a partial jaw opening ---- */
  private appliance: Appliance = 'none'
  private elasticColor = '#399d91'
  private simulation: DentalSimulation | undefined
  private orthoParts: T.Object3D[] = []
  private jawShift = new T.Vector3()
  private atlasScale = 1
  private markersOn = true

  /** Show or hide the clickable dental points (the cutaway labels of the internal view always stay). */
  setMarkersVisible(on: boolean) { this.markersOn = on }

  /** Open the mouth by a fraction (0–1) without moving the camera; used by the jaw separation slider. */
  setOpening(amount: number) {
    this.jawTarget = Math.min(1, Math.max(0, amount))
    if (this.reducedMotion) { this.jawValue = this.jawTarget; this.applyJaw() }
  }

  setOrthodontics(appliance: Appliance, elastic: string, simulation?: DentalSimulation) {
    this.appliance = appliance; this.elasticColor = elastic
    this.simulation = simulation ? { ...simulation, edits: { ...simulation.edits } } : undefined
    if (this.loaded) this.applyOrtho()
  }

  private applyOrtho() {
    const F = this.atlasScale, sim = this.simulation
    for (const t of this.teeth) {
      const tooth = toothById(t.fdi)!, delta = caseToothOffset(tooth, sim)
      t.mesh.position.set(t.base.x + delta.x * F, t.base.y + delta.y * F, t.base.z + delta.z * F)
      t.mesh.quaternion.setFromAxisAngle(UP, T.MathUtils.degToRad(delta.rotation))
      t.mesh.visible = !delta.hidden
      t.mesh.updateMatrix()
    }
    const jaw = jawOffset('lower', sim); this.jawShift.set(jaw.x * F, jaw.y * F, jaw.z * F)
    this.applyJaw()
    for (const part of this.orthoParts) { part.removeFromParent(); disposeScene(part) }
    this.orthoParts = []
    if (this.appliance === 'none') return
    const size = F * 1.15, local = new T.Vector3(), basis = new T.Matrix4(), x = new T.Vector3(), y = new T.Vector3(), z = new T.Vector3()
    for (const [jaw, group, quads] of [['upper', this.upperGroup, [1, 2]], ['lower', this.lowerGroup, [4, 3]]] as const) {
      const slots: T.Vector3[] = []
      for (const fdi of [...[6, 5, 4, 3, 2, 1].map(p => quads[0] * 10 + p), ...[1, 2, 3, 4, 5, 6].map(p => quads[1] * 10 + p)]) {
        const t = this.byFdi.get(fdi); if (!t || !t.mesh.visible) continue
        // Facial surface point at mid-crown height (geometry is centred on the tooth centroid).
        const p = t.mesh.geometry.getAttribute('position') as T.BufferAttribute
        const hMid = t.cej + (t.crown - t.cej) * .5, band = (t.crown - t.cej) * .12
        z.copy(t.labial).addScaledVector(t.axis, -t.labial.dot(t.axis)).normalize()
        let best = -Infinity
        for (let i = 0; i < p.count; i++) { this.tmp.fromBufferAttribute(p, i); if (Math.abs(this.tmp.dot(t.axis) - hMid) > band) continue; const d = this.tmp.dot(z); if (d > best) { best = d; local.copy(this.tmp) } }
        if (best === -Infinity) continue
        y.copy(t.axis).multiplyScalar(jaw === 'upper' ? -1 : 1); x.crossVectors(y, z).normalize()
        const piece = bracket(this.appliance, this.elasticColor)
        piece.name = 'bracket'; piece.scale.setScalar(size)
        basis.makeBasis(x, y, z); piece.quaternion.setFromRotationMatrix(basis)
        piece.position.copy(local).addScaledVector(z, .02 * size)
        piece.traverse(o => { if (o instanceof T.Mesh) o.castShadow = true })
        t.mesh.add(piece); this.orthoParts.push(piece)
        slots.push(local.clone().addScaledVector(z, .06 * size).applyMatrix4(t.mesh.matrix))
      }
      if (slots.length > 1) {
        const wire = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(slots, false, 'centripetal'), 140, .012 * size, 8, false),
          new T.MeshStandardMaterial({ color: '#b8c7d1', roughness: .2, metalness: .94 }))
        wire.name = `archwire-${jaw}`; wire.castShadow = true; group.add(wire); this.orthoParts.push(wire)
      }
    }
  }

  private updateScan(dt: number) {
    const s = this.scanState
    if (s.running) {
      s.t = Math.min(1, (performance.now() - s.start) / (s.reduced ? 900 : 3600))
      if (!s.reduced) {
        this.uniforms.uScanX.value = T.MathUtils.lerp(-3.9, 3.9, ease(s.t))
        this.scanBand.visible = true; this.scanBand.quaternion.copy(this.camera.quaternion)
        this.scanBand.position.set(this.uniforms.uScanX.value, this.controls.target.y, this.controls.target.z)
        ;(this.scanBand.material as T.ShaderMaterial).uniforms.uOpacity!.value = Math.min(1, s.t * 8, (1 - s.t) * 8)
      }
      this.callbacks.scan(s.reduced ? Math.floor(s.t * 4) / 4 : s.t, false)
      if (s.t >= 1) { s.running = false; s.fade = 1; this.scanBand.visible = false; this.callbacks.scan(1, true) }
    } else if (s.fade > 0) {
      s.fade = Math.max(0, s.fade - dt / 2.4)
      this.uniforms.uScanOn.value = s.fade
    }
  }

  private updateOverlays() {
    if (!this.loaded) return
    const v = this.view, cam = this.camera.position, info = this.inspectInfo, isolated = v === 'tooth' || v === 'internal'
    const selected = this.byFdi.get(this.selected)
    if (isolated) { this.side.set(cam.z, 0, -cam.x); if (this.side.lengthSq() < 1e-6) this.side.set(1, 0, 0); this.side.normalize() }
    let placed = 0
    const accepted = acceptedBuffer
    for (const o of this.overlays) {
      let want = false
      if (!this.markersOn && o.kind !== 'label' && o.kind !== 'root') want = false
      else if (o.kind === 'label') want = v === 'internal' && this.inspect.visible && this.layerTarget[o.layer!] > 0
      else if (o.kind === 'root') want = v === 'internal' && this.inspect.visible && this.layerTarget.root > 0
      else if (o.kind === 'tooth') want = (v === 'upper' && o.jaw === 'upper') || (v === 'lower' && o.jaw === 'lower')
      else want = ['front', 'left', 'right', 'closeup'].includes(v) || (v === 'upper' && o.jaw === 'upper') || (v === 'lower' && o.jaw === 'lower')
      if (want && (o.kind === 'label' || o.kind === 'root')) this.labelAnchor(o, info)
      // Lower-jaw markers follow the opening jaw (its hinge transform); everything else stays put.
      const moves = o.jaw === 'lower' && this.jawValue > 0 && o.kind !== 'label' && o.kind !== 'root'
      const anchor = moves ? this.jawAnchor.copy(o.anchor).applyMatrix4(this.lowerGroup.matrix) : o.anchor
      const normal = moves && o.normal ? this.jawNormal.copy(o.normal).applyQuaternion(this.jawQuat) : o.normal
      if (want && normal && this.tmp2.copy(cam).sub(anchor).dot(normal) < 0) want = false
      let x = 0, y = 0
      if (want) {
        this.tmp.copy(anchor).project(this.camera)
        x = (this.tmp.x + 1) / 2 * this.width; y = (1 - this.tmp.y) / 2 * this.height
        if (this.tmp.z > 1 || x < 8 || y < 8 || x > this.width - 8 || y > this.height - 8) want = false
      }
      if (want && o.kind !== 'label') {
        const gap = o.kind === 'tooth' ? 24 : 30
        for (let i = 0; i < placed; i++) if (Math.abs(accepted[i * 2]! - x) < gap && Math.abs(accepted[i * 2 + 1]! - y) < gap) { want = false; break }
        if (want && placed < 64) { accepted[placed * 2] = x; accepted[placed * 2 + 1] = y; placed++ }
      }
      if (want !== o.shown) { o.el.style.display = want ? '' : 'none'; o.shown = want }
      if (want && (Math.abs(x - o.x) > .4 || Math.abs(y - o.y) > .4)) { o.x = x; o.y = y; o.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)` }
      if (o.kind === 'tooth') o.el.classList.toggle('is-selected', o.fdi === this.selected)
    }
  }

  private labelAnchor(o: Overlay, info: InspectInfo) {
    const s = this.side, a = o.anchor, crownLen = info.crown - info.cej
    switch (o.id) {
      case 'enamel': a.set(0, info.crown - .18 * crownLen, 0).addScaledVector(s, info.rCrown * .82); break
      case 'dentin': a.set(0, info.cej + .45 * crownLen, 0).addScaledVector(s, -info.rCrown * .45); break
      case 'chamber': a.copy(info.chamber); break
      case 'canal': a.copy(info.canalMid); break
      case 'root-canal': a.set(0, info.apex + .3 * (info.cej - info.apex), 0); break
      case 'nerve': a.set(0, info.apex - .32, 0); break
      case 'root': a.set(0, info.cej - .3 * (info.cej - info.apex), 0).addScaledVector(s, info.rRoot * .85); break
      case 'pdl': a.set(0, info.apex + .55 * (info.cej - info.apex), 0).addScaledVector(s, -(info.rRoot + .04)); break
      case 'bone': a.set(0, info.apex + .25 * (info.cej - info.apex), 0).addScaledVector(s, -info.rBone * .8); break
      case 'gum': a.set(0, info.cej - .1, 0).addScaledVector(s, info.rNeck * 1.18 + .1); break
      case 'root-apex': a.set(0, info.apex + .05, 0); break
    }
  }

  refreshText() {
    const tr = this.callbacks.translate
    for (const o of this.overlays) {
      if (o.kind === 'tooth') { const title = `FDI ${o.fdi} · ${tr(toothById(o.fdi!)!.name)}`; o.el.title = title; o.el.setAttribute('aria-label', title); continue }
      const def = dentalMarkers.find(m => m.id === o.id)
      const text = def ? tr(def.label) : tr(labelText[o.id] ?? o.id)
      o.el.querySelector('span')!.textContent = text
      if (o.kind !== 'label') { o.el.title = text; o.el.setAttribute('aria-label', text) }
    }
  }

  dispose() {
    this.controls.dispose()
    for (const child of [...this.inspect.children]) { this.inspect.remove(child); disposeInspect(child) }
    disposeScene(this.scene); this.scene.clear()
    this.environment.dispose()
    for (const o of this.overlays) o.el.remove()
    this.overlays = []
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove()
  }
}

const acceptedBuffer = new Float32Array(128)
const labelText: Record<string, string> = { enamel: 'Enamel', dentin: 'Dentin', chamber: 'Pulp chamber', canal: 'Root canal', nerve: 'Nerve & blood vessels', root: 'Root (cementum)', pdl: 'Periodontal ligament', bone: 'Alveolar bone', gum: 'Gum (gingiva)' }

/** Dispose inspect-only resources; the tooth geometry itself is shared with the dentition and kept. */
function disposeInspect(root: T.Object3D) {
  const shared = new Set<T.BufferGeometry>()
  root.traverse(o => { if (o instanceof T.Mesh && o.geometry.getAttribute('color')) shared.add(o.geometry) })
  root.traverse(o => {
    if (!(o instanceof T.Mesh)) return
    if (!shared.has(o.geometry)) o.geometry.dispose()
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose()
  })
}
