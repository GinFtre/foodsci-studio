import * as THREE from 'three'
import type { TelemetryFrame } from '@/core/dataSource/DataSource'
import { TECH_BARRIER_MAP } from '@/core/tags'
import equipmentTreeJson from '../../docs/contracts/equipment-tree.json'
import type {
  CameraPresetId,
  EquipmentPartContract,
  EquipmentTreeContract,
  LayerVisibilityState,
  MaterialVisualSnapshot,
  SceneNodeUserData,
  SceneTelemetrySnapshot,
  ThemeMode,
  ViewMode,
} from './types'

const EQUIPMENT_TREE = equipmentTreeJson as unknown as EquipmentTreeContract

const DRUM_AXIS_Y = 1.65
const DRUM_AXIS_Z = 0.0
const VALVE_ROTOR_PIVOT = new THREE.Vector3(-1.09, 1.65, 0.0)
const SCREW_PIVOT = new THREE.Vector3(0.0, 1.02, 0.96)
const VAC_ROTOR_PIVOT = new THREE.Vector3(-2.95, 0.58, -0.15)
const DRUM_ROTATION_PIVOT = new THREE.Vector3(0.0, DRUM_AXIS_Y, DRUM_AXIS_Z)

const CUT_SHELL_NODES = new Set([
  'DRUM_TROUGH_CUT_FRONT',
  'SCREW_CONVEYOR_CUT_COVER',
  'SEP_TANK_CUT_SHELL',
])

const FULL_ONLY_NODES = new Set([
  'DRUM_FILTER_CLOTH_FULL',
  'DRUM_PRECOAT_FULL',
  'DRUM_CAKE_FULL',
])

const CUT_ONLY_NODES = new Set([
  'DRUM_FILTER_CLOTH_CUT',
  'DRUM_PRECOAT_CUT',
  'DRUM_CAKE_CUT',
])

const DRUM_ROTATING_NODES = new Set([
  'DRUM_ROTOR_SKELETON',
  'DRUM_FILTER_CLOTH_FULL',
  'DRUM_FILTER_CLOTH_CUT',
  'DRUM_PRECOAT_FULL',
  'DRUM_PRECOAT_CUT',
  'DRUM_CAKE_FULL',
  'DRUM_CAKE_CUT',
])

const PRECOAT_NODES = new Set(['DRUM_PRECOAT_FULL', 'DRUM_PRECOAT_CUT'])
const CAKE_NODES = new Set(['DRUM_CAKE_FULL', 'DRUM_CAKE_CUT'])
const CLOTH_NODES = new Set(['DRUM_FILTER_CLOTH_FULL', 'DRUM_FILTER_CLOTH_CUT'])

const CLIPPABLE_CORE_NODES = new Set([
  'DRUM_TROUGH_SHELL',
  'DRUM_TROUGH_CUT_FRONT',
  'DRUM_FILTER_CLOTH_FULL',
  'DRUM_FILTER_CLOTH_CUT',
  'DRUM_PRECOAT_FULL',
  'DRUM_PRECOAT_CUT',
  'DRUM_CAKE_FULL',
  'DRUM_CAKE_CUT',
  'DRUM_ROTOR_SKELETON',
  'VALVE_HEAD_STATOR',
  'VALVE_HEAD_COVER',
  'SCREW_CONVEYOR_SHELL',
  'SCREW_CONVEYOR_CUT_COVER',
])

/**
 * Refined explode offsets for portfolio composition (prevents top filter cake/cloth clipping
 * and keeps all core + vacuum units harmoniously framed inside the exploded overview shot).
 */
const ART_DIRECTED_EXPLODE_OVERRIDES: Record<string, [number, number, number]> = {
  DRUM_ROTOR_SKELETON: [0.0, 0.72, 0.0],
  DRUM_FILTER_CLOTH_CUT: [0.0, 1.48, -0.78],
  DRUM_FILTER_CLOTH_FULL: [0.0, 1.48, -0.78],
  DRUM_PRECOAT_CUT: [0.0, 1.56, 0.72],
  DRUM_PRECOAT_FULL: [0.0, 1.56, 0.72],
  DRUM_CAKE_CUT: [0.0, 1.32, 1.85],
  DRUM_CAKE_FULL: [0.0, 1.32, 1.85],
  WASH_SPRAY_HEADER: [0.0, 1.25, -1.25],
  VALVE_HEAD_ROTOR: [-0.22, 0.72, 0.0],
  VALVE_HEAD_WEARPLATE: [-0.46, 0.72, 0.0],
  VALVE_HEAD_STATOR: [-0.72, 0.72, 0.0],
  VALVE_HEAD_COVER: [-1.02, 0.72, 0.0],
  DRUM_DRIVE_MOTOR: [0.55, 0.72, 0.0],
  SEP_TANK_BODY: [-0.55, 0.0, 0.0],
  SEP_TANK_CUT_SHELL: [-0.55, 0.0, 0.45],
  SEP_INTERNALS: [-0.55, 0.95, 0.0],
  VAC_PUMP_BODY: [-0.58, 0.0, 0.0],
  VAC_PUMP_ROTOR: [-0.58, 0.0, 0.4],
  VAC_SILENCER: [-0.58, 0.42, 0.0],
  WATER_TANK_SIMPLE: [-0.62, 0.0, 0.0],
}

/**
 * Staggered solid slide offsets in `full-cut` for valve head (no muddy overlapping transparency).
 */
const FULL_CUT_SLIDE_OVERRIDES: Record<string, [number, number, number]> = {
  VALVE_HEAD_STATOR: [-0.15, 0.0, 0.0],
  VALVE_HEAD_COVER: [-0.34, 0.0, 0.0],
}

interface BoundNodeRecord {
  name: string
  node: THREE.Object3D
  part: EquipmentPartContract
  animPivot: THREE.Group | null
  basePosition: THREE.Vector3
  baseScale: THREE.Vector3
  explodeOffset: THREE.Vector3
  fullCutSlideOffset: THREE.Vector3
  currentSlide: THREE.Vector3
  meshes: THREE.Mesh[]
  materials: THREE.MeshStandardMaterial[]
  snapshots: Map<THREE.MeshStandardMaterial, MaterialVisualSnapshot>
  cutOutlines: THREE.LineSegments[]
}

interface FallingScrapParticle {
  x: number
  y: number
  z: number
  vy: number
  vz: number
  phase: number
}

interface ProceduralTextures {
  cakeBump: THREE.CanvasTexture
  diatomiteBump: THREE.CanvasTexture
  steelRoughness: THREE.CanvasTexture
  clothBump: THREE.CanvasTexture
  dispose: () => void
}

function cubicEaseOut(t: number): number {
  const k = 1 - THREE.MathUtils.clamp(t, 0, 1)
  return 1 - k * k * k
}

function createProceduralSurfaceTextures(): ProceduralTextures {
  const makeNoiseCanvas = (
    size: number,
    seedInit: number,
    mode: 'granular' | 'mud' | 'brushed' | 'weave',
  ): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    const img = ctx.createImageData(size, size)
    const data = img.data

    let seed = seedInit
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 4294967296
    }

    if (mode === 'brushed') {
      for (let y = 0; y < size; y++) {
        const lineTone = 118 + (rand() - 0.5) * 44
        for (let x = 0; x < size; x++) {
          const micro = (rand() - 0.5) * 20
          const v = Math.max(55, Math.min(205, Math.round(lineTone + micro)))
          const idx = (y * size + x) * 4
          data[idx] = v
          data[idx + 1] = v
          data[idx + 2] = v
          data[idx + 3] = 255
        }
      }
    } else if (mode === 'weave') {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const gx = Math.sin((x / size) * Math.PI * 36)
          const gy = Math.sin((y / size) * Math.PI * 36)
          const check = ((x >> 2) + (y >> 2)) & 1 ? gx : gy
          const v = Math.max(40, Math.min(220, Math.round(128 + check * 58 + (rand() - 0.5) * 14)))
          const idx = (y * size + x) * 4
          data[idx] = v
          data[idx + 1] = v
          data[idx + 2] = v
          data[idx + 3] = 255
        }
      }
    } else {
      // Granular porous diatomite or wet matte filter cake
      const contrast = mode === 'granular' ? 76 : 52
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const coarse =
            Math.sin(x * 0.12 + y * 0.09) * 14 + Math.cos(x * 0.07 - y * 0.15) * 12
          const fine = (rand() - 0.5) * contrast
          const v = Math.max(30, Math.min(230, Math.round(128 + coarse + fine)))
          const idx = (y * size + x) * 4
          data[idx] = v
          data[idx + 1] = v
          data[idx + 2] = v
          data[idx + 3] = 255
        }
      }
    }

    ctx.putImageData(img, 0, 0)
    const tex = new THREE.CanvasTexture(canvas)
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(mode === 'weave' ? 10 : 6, mode === 'brushed' ? 3 : 5)
    return tex
  }

  const cakeBump = makeNoiseCanvas(256, 4091, 'mud')
  const diatomiteBump = makeNoiseCanvas(256, 8821, 'granular')
  const steelRoughness = makeNoiseCanvas(256, 1337, 'brushed')
  const clothBump = makeNoiseCanvas(256, 7711, 'weave')

  return {
    cakeBump,
    diatomiteBump,
    steelRoughness,
    clothBump,
    dispose: () => {
      cakeBump.dispose()
      diatomiteBump.dispose()
      steelRoughness.dispose()
      clothBump.dispose()
    },
  }
}

function isBlueFrameColor(col: THREE.Color): boolean {
  const hsl = { h: 0, s: 0, l: 0 }
  col.getHSL(hsl)
  return hsl.h >= 0.52 && hsl.h <= 0.68 && hsl.s >= 0.25 && hsl.l >= 0.18 && hsl.l <= 0.65
}

function isBronzeOrBrassColor(col: THREE.Color): boolean {
  const hsl = { h: 0, s: 0, l: 0 }
  col.getHSL(hsl)
  return hsl.h >= 0.05 && hsl.h <= 0.15 && hsl.s >= 0.35
}

function cloneAndArtDirectMaterials(
  mesh: THREE.Mesh,
  nodeName: string,
  textures: ProceduralTextures,
  outMats: THREE.MeshStandardMaterial[],
  outSnapshots: Map<THREE.MeshStandardMaterial, MaterialVisualSnapshot>,
): void {
  const process = (mat: THREE.Material): THREE.Material => {
    const cloned = mat.clone()
    if (cloned instanceof THREE.MeshStandardMaterial) {
      const matName = (cloned.name || '').toLowerCase()

      // Art-director P0 PBR upgrades (preserving Blender's distinct section cap & trim materials on *_CUT nodes):
      if (CAKE_NODES.has(nodeName)) {
        // Keep dark edge/trim outlines intact; apply wet-mud bump to main & cut-cap cake surfaces
        if (cloned.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.16) {
          const isCap = matName.includes('cap') || matName.includes('cut')
          cloned.color.set(isCap ? '#472757' : '#5E3A6E')
          cloned.roughness = 0.9
          cloned.metalness = 0.0
          cloned.bumpMap = textures.cakeBump
          cloned.bumpScale = 0.012
        }
      } else if (PRECOAT_NODES.has(nodeName)) {
        if (cloned.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.16) {
          const isCap = matName.includes('cap') || matName.includes('cut')
          cloned.color.set(isCap ? '#B89B68' : '#D9C49A')
          cloned.roughness = 0.86
          cloned.metalness = 0.0
          cloned.bumpMap = textures.diatomiteBump
          cloned.bumpScale = 0.015
        }
      } else if (CLOTH_NODES.has(nodeName)) {
        if (cloned.metalness < 0.45 && cloned.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.16) {
          cloned.color.set('#C6CFD8')
          cloned.roughness = 0.82
          cloned.metalness = 0.04
          cloned.bumpMap = textures.clothBump
          cloned.bumpScale = 0.008
        } else if (cloned.metalness >= 0.45) {
          cloned.metalness = 0.88
          cloned.roughness = 0.3
        }
      } else if (isBronzeOrBrassColor(cloned.color) || matName.includes('bronze') || matName.includes('brass')) {
        // Rich brushed phosphor bronze for valve wearplate & bushings
        cloned.metalness = 0.88
        cloned.roughness = 0.28
        cloned.roughnessMap = textures.steelRoughness
      } else if (isBlueFrameColor(cloned.color)) {
        // Desaturated matte industrial powder-coat steel blue (roughness 0.6)
        const hsl = { h: 0, s: 0, l: 0 }
        cloned.color.getHSL(hsl)
        cloned.color.setHSL(hsl.h, Math.min(hsl.s, 0.32), Math.min(hsl.l, 0.38))
        cloned.roughness = 0.62
        cloned.metalness = 0.22
      } else if (cloned.metalness >= 0.55) {
        // High-grade brushed 316L stainless steel with realistic studio reflection depth
        cloned.metalness = 0.9
        cloned.roughness = THREE.MathUtils.clamp(cloned.roughness, 0.28, 0.36)
        cloned.roughnessMap = textures.steelRoughness
      }

      cloned.needsUpdate = true

      outMats.push(cloned)
      outSnapshots.set(cloned, {
        transparent: cloned.transparent,
        opacity: cloned.opacity,
        depthWrite: cloned.depthWrite,
        emissiveHex: cloned.emissive.getHex(),
        emissiveIntensity: cloned.emissiveIntensity,
        colorHex: cloned.color.getHex(),
        roughness: cloned.roughness,
        metalness: cloned.metalness,
        side: cloned.side,
      })
    }
    return cloned
  }

  if (Array.isArray(mesh.material)) {
    mesh.material = mesh.material.map(process)
  } else if (mesh.material) {
    mesh.material = process(mesh.material)
  }
}

/**
 * Adds a subtle Fresnel rim highlight overlay around the focused target mesh (used for B-01 precoat focus)
 * without turning the entire drum skeleton solid red.
 */
function createFresnelHighlightMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uPower: { value: 1.85 },
      uIntensity: { value: 1.45 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uIntensity;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), uPower);
        float alpha = clamp(fresnel * uIntensity + 0.12, 0.0, 0.92);
        vec3 col = uColor * (1.1 + fresnel * 0.85);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
}

/**
 * Controls the 34-node Precoat Drum Vacuum Filter GLB assembly with art-directed PBR textures,
 * crisp stepped cutaway section outlines, solid staggered valve head slide, Fresnel barrier highlight,
 * tight falling-cake particles, and synchronized mechanical kinematics.
 */
export class DrumAssemblyController {
  readonly rootGroup = new THREE.Group()
  readonly clippingPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 10)

  private readonly nodeByName = new Map<string, BoundNodeRecord>()
  private readonly partsById = new Map<string, EquipmentPartContract>()
  private readonly nodesByPartId = new Map<string, BoundNodeRecord[]>()
  private readonly textures: ProceduralTextures

  private explodeGuideLines: THREE.LineSegments | null = null
  private explodeGuideMat: THREE.LineDashedMaterial | null = null
  private valvePortOverlayGroup: THREE.Group | null = null
  private fresnelOverlayGroup = new THREE.Group()
  private fresnelOverlayMat: THREE.ShaderMaterial
  private activeFresnelNodeName: string | null = null

  // Tightly constrained falling filter-cake micro-particles directly between blade & screw trough
  private readonly scrapParticles: FallingScrapParticle[] = []
  private readonly scrapGeo: THREE.BufferGeometry
  private readonly scrapMat: THREE.PointsMaterial
  private readonly scrapPoints: THREE.Points
  private readonly scrapTexture: THREE.CanvasTexture

  private readonly disposableGeometries: THREE.BufferGeometry[] = []
  private readonly disposableMaterials: THREE.Material[] = []

  private viewMode: ViewMode = 'assembled'
  private targetExplodeAmount = 0
  private currentExplodeAmount = 0
  private clipRatio = 0
  private theme: ThemeMode = 'light'
  private layers: LayerVisibilityState = {
    shell: true,
    precoat: true,
    cake: true,
    piping: true,
    flowParticles: true,
    auxiliary: true,
  }

  private selectedPartId: string | null = null
  private hoveredPartId: string | null = null
  private activeBarrierId: string | null = null
  private highlightedPartIds = new Set<string>()
  private explicitScraperOffsetZ: number | null = null

  // Mechanical telemetry states
  private drumRpm = 1.8
  private precoatThicknessMm = 42
  private cakeThicknessMm = 14
  private agitatorActive = true
  private scraperActive = true
  private vacuumPumpRunning = true
  private vacuumFault = false

  private drumAngleRad = 0
  private rakeClock = 0
  private augerAngleRad = 0
  private vacRotorAngleRad = 0
  private elapsed = 0
  private faultPulseClock = 0

  constructor() {
    this.rootGroup.name = 'DRUM_ASSEMBLY_CONTROLLER_ROOT'
    this.textures = createProceduralSurfaceTextures()
    this.fresnelOverlayMat = createFresnelHighlightMaterial(0xf59e0b)
    this.fresnelOverlayGroup.name = 'FRESNEL_HIGHLIGHT_OVERLAY'
    this.fresnelOverlayGroup.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.rootGroup.add(this.fresnelOverlayGroup)

    for (const part of EQUIPMENT_TREE.parts) {
      this.partsById.set(part.id, part)
    }

    // Build tightly constrained scraped cake crumbs falling from blade edge (y=1.60, z=0.80) straight into screw trough (y=1.10, z=0.92)
    this.scrapTexture = this.createScrapParticleTexture()
    const count = 95
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const cakeCol = new THREE.Color('#5E3A6E')
    const diatomCol = new THREE.Color('#D9C49A')
    const tmpCol = new THREE.Color()

    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * 1.62
      const frac = Math.random()
      const y = THREE.MathUtils.lerp(1.56, 1.09, frac)
      const z = THREE.MathUtils.lerp(0.81, 0.91, frac) + (Math.random() - 0.5) * 0.025
      this.scrapParticles.push({
        x,
        y,
        z,
        vy: 0.44 + Math.random() * 0.28,
        vz: 0.09 + Math.random() * 0.05,
        phase: Math.random() * Math.PI * 2,
      })
      positions[i * 3] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z

      tmpCol.copy(cakeCol).lerp(diatomCol, Math.random() * 0.42)
      colors[i * 3] = tmpCol.r
      colors[i * 3 + 1] = tmpCol.g
      colors[i * 3 + 2] = tmpCol.b
    }

    this.scrapGeo = new THREE.BufferGeometry()
    this.scrapGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.scrapGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3))

    this.scrapMat = new THREE.PointsMaterial({
      size: 0.02,
      map: this.scrapTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      sizeAttenuation: true,
    })

    this.scrapPoints = new THREE.Points(this.scrapGeo, this.scrapMat)
    this.scrapPoints.name = 'SCRAPER_FALLING_CAKE_PARTICLES'
    this.scrapPoints.renderOrder = 4
    this.scrapPoints.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.rootGroup.add(this.scrapPoints)
  }

  private createScrapParticleTexture(): THREE.CanvasTexture {
    const size = 32
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    const grad = ctx.createRadialGradient(16, 16, 2, 16, 16, 14)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.7, 'rgba(255,255,255,0.85)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, size, size)
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    return tex
  }

  bindModel(modelRoot: THREE.Object3D): { boundCount: number; missingNodes: string[] } {
    this.rootGroup.add(modelRoot)

    const rawNodeMap = new Map<string, THREE.Object3D>()
    modelRoot.traverse((obj) => {
      if (obj.name) {
        rawNodeMap.set(obj.name, obj)
      }
    })

    const missingNodes: string[] = []
    for (const locked of EQUIPMENT_TREE.lockedMeshNodes) {
      if (!rawNodeMap.has(locked)) {
        missingNodes.push(locked)
      }
    }

    for (const part of EQUIPMENT_TREE.parts) {
      const boundList: BoundNodeRecord[] = []
      const isHero = part.role === 'core'

      for (const nodeName of part.meshes.all) {
        const node = rawNodeMap.get(nodeName)
        if (!node) continue

        const pivotWorld = this.resolvePivotForNode(nodeName)
        let animPivot: THREE.Group | null = null
        let basePosition = node.position.clone()

        if (pivotWorld && node.parent) {
          const parent = node.parent
          parent.updateWorldMatrix(true, false)
          node.updateWorldMatrix(true, false)

          const localPivot = parent.worldToLocal(pivotWorld.clone())
          animPivot = new THREE.Group()
          animPivot.name = `PIVOT_${nodeName}`
          animPivot.position.copy(localPivot)
          parent.add(animPivot)

          animPivot.updateWorldMatrix(true, false)
          animPivot.attach(node)
          basePosition = animPivot.position.clone()
        }

        const meshes: THREE.Mesh[] = []
        const materials: THREE.MeshStandardMaterial[] = []
        const snapshots = new Map<THREE.MeshStandardMaterial, MaterialVisualSnapshot>()
        const cutOutlines: THREE.LineSegments[] = []

        const userData: SceneNodeUserData = {
          partId: part.id,
          partName: part.name,
          unit: part.unit,
          role: part.role,
          layer: part.layer,
          cameraPreset: part.cameraPreset,
          barrierIds: part.barrierIds,
          semanticNodeName: nodeName,
        }

        node.userData = { ...node.userData, ...userData }
        node.traverse((child) => {
          child.userData = { ...child.userData, ...userData }
          if (child instanceof THREE.Mesh) {
            // Art-director P0: cast clean crisp shadows from core drum filter & primary separator
            child.castShadow = isHero || part.id === 'part-separator'
            child.receiveShadow = true
            cloneAndArtDirectMaterials(child, nodeName, this.textures, materials, snapshots)
            meshes.push(child)

            // Art-director P0: add crisp ultra-fine dark section outline edges on *_CUT stepped layers
            if (CUT_ONLY_NODES.has(nodeName)) {
              const edgeGeo = new THREE.EdgesGeometry(child.geometry, 32)
              const edgeColor =
                nodeName === 'DRUM_CAKE_CUT'
                  ? 0x3b1f47
                  : nodeName === 'DRUM_PRECOAT_CUT'
                    ? 0x7a5c30
                    : 0x334155
              const edgeMat = new THREE.LineBasicMaterial({
                color: edgeColor,
                transparent: true,
                opacity: 0.72,
              })
              const edges = new THREE.LineSegments(edgeGeo, edgeMat)
              edges.name = `${nodeName}_SECTION_EDGE`
              edges.userData = { nonPickable: true } satisfies SceneNodeUserData
              child.add(edges)
              this.disposableGeometries.push(edgeGeo)
              this.disposableMaterials.push(edgeMat)
              cutOutlines.push(edges)
            }
          }
        })

        if (
          CUT_SHELL_NODES.has(nodeName) ||
          CUT_ONLY_NODES.has(nodeName) ||
          CLIPPABLE_CORE_NODES.has(nodeName) ||
          nodeName === 'DRUM_TROUGH_SHELL' ||
          nodeName === 'SEP_TANK_BODY'
        ) {
          for (const m of materials) {
            m.side = THREE.DoubleSide
          }
        }

        const expArr =
          ART_DIRECTED_EXPLODE_OVERRIDES[nodeName] ??
          part.nodeExplodeOffsets[nodeName] ??
          part.explodeOffset ??
          [0, 0, 0]
        const slideArr =
          FULL_CUT_SLIDE_OVERRIDES[nodeName] ?? part.fullCutSlideOffsets?.[nodeName] ?? [0, 0, 0]

        const record: BoundNodeRecord = {
          name: nodeName,
          node,
          part,
          animPivot,
          basePosition,
          baseScale: (animPivot ?? node).scale.clone(),
          explodeOffset: new THREE.Vector3(...expArr),
          fullCutSlideOffset: new THREE.Vector3(...slideArr),
          currentSlide: new THREE.Vector3(),
          meshes,
          materials,
          snapshots,
          cutOutlines,
        }

        this.nodeByName.set(nodeName, record)
        boundList.push(record)
      }
      this.nodesByPartId.set(part.id, boundList)
    }

    this.buildValveWearplateZoneInlays()
    this.buildExplodeGuideLines()
    this.refreshVisibilityAndMaterials()

    return {
      boundCount: this.nodeByName.size,
      missingNodes,
    }
  }

  /**
   * Art-director P1: Subtle low-saturation color inlays inside the 4 kidney-shaped zones
   * of `VALVE_HEAD_WEARPLATE` (filtration vacuum / drying suction / cake-hold / dead bridge)
   * using the 6-color scientific palette so the functional zones are legible at a glance.
   */
  private buildValveWearplateZoneInlays(): void {
    const wearRec = this.nodeByName.get('VALVE_HEAD_WEARPLATE')
    if (!wearRec) return

    const g = new THREE.Group()
    g.name = 'VALVE_WEARPLATE_ZONE_INLAYS'
    g.userData = { nonPickable: true } satisfies SceneNodeUserData

    const zones: Array<{ startDeg: number; spanDeg: number; color: string }> = [
      // Bottom submerged filtration suction zone (teal filtrate/vacuum)
      { startDeg: -145, spanDeg: 112, color: '#1B8A6B' },
      // Rear-upper drying vacuum zone (slate vacuum blue)
      { startDeg: 65, spanDeg: 105, color: '#2B82B8' },
      // Front scraper hold zone (warm muted amber)
      { startDeg: -18, spanDeg: 68, color: '#B97822' },
      // Upper-front dead/purge zone (muted slate gray)
      { startDeg: 185, spanDeg: 28, color: '#5A6B7C' },
    ]

    for (const z of zones) {
      const startRad = THREE.MathUtils.degToRad(z.startDeg)
      const spanRad = THREE.MathUtils.degToRad(z.spanDeg)
      const geo = new THREE.RingGeometry(0.148, 0.228, 28, 1, startRad, spanRad)
      // Orient ring onto YZ plane facing -X (outward face of wearplate at local x = -0.025)
      geo.rotateY(-Math.PI / 2)
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(z.color),
        roughness: 0.55,
        metalness: 0.15,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(-0.026, 0, 0)
      mesh.userData = { nonPickable: true } satisfies SceneNodeUserData
      g.add(mesh)
      this.disposableGeometries.push(geo)
      this.disposableMaterials.push(mat)
    }

    wearRec.node.add(g)
    this.valvePortOverlayGroup = g
  }

  private resolvePivotForNode(nodeName: string): THREE.Vector3 | null {
    if (DRUM_ROTATING_NODES.has(nodeName) || nodeName === 'DRUM_AGITATOR_RAKE') {
      return DRUM_ROTATION_PIVOT
    }
    if (nodeName === 'VALVE_HEAD_ROTOR') return VALVE_ROTOR_PIVOT
    if (nodeName === 'SCREW_CONVEYOR_AUGER') return SCREW_PIVOT
    if (nodeName === 'VAC_PUMP_ROTOR') return VAC_ROTOR_PIVOT
    return null
  }

  private buildExplodeGuideLines(): void {
    const pts: number[] = []
    for (const part of EQUIPMENT_TREE.parts) {
      if (part.role === 'auxiliary') continue
      for (const nodeName of part.meshes.all) {
        if (FULL_ONLY_NODES.has(nodeName)) continue
        const exp =
          ART_DIRECTED_EXPLODE_OVERRIDES[nodeName] ??
          part.nodeExplodeOffsets[nodeName] ??
          part.explodeOffset
        if (!exp || (exp[0] === 0 && exp[1] === 0 && exp[2] === 0)) continue

        const bounds = part.nodeBoundsThree?.[nodeName] ?? part.boundsThree
        const cx = (bounds.min[0] + bounds.max[0]) * 0.5
        const cy = (bounds.min[1] + bounds.max[1]) * 0.5
        const cz = (bounds.min[2] + bounds.max[2]) * 0.5

        pts.push(cx, cy, cz, cx + exp[0], cy + exp[1], cz + exp[2])
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))

    this.explodeGuideMat = new THREE.LineDashedMaterial({
      color: 0x2b82b8,
      dashSize: 0.08,
      gapSize: 0.055,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    })

    this.explodeGuideLines = new THREE.LineSegments(geo, this.explodeGuideMat)
    this.explodeGuideLines.name = 'EXPLODE_ENGINEERING_GUIDES'
    this.explodeGuideLines.computeLineDistances()
    this.explodeGuideLines.visible = false
    this.explodeGuideLines.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.rootGroup.add(this.explodeGuideLines)
  }

  private rebuildFresnelOverlay(targetNodeName: string | null, colorHex: number): void {
    this.fresnelOverlayMat.uniforms.uColor.value.setHex(colorHex)
    if (this.activeFresnelNodeName === targetNodeName) return
    this.activeFresnelNodeName = targetNodeName

    // Clear previous overlay clones
    while (this.fresnelOverlayGroup.children.length > 0) {
      const child = this.fresnelOverlayGroup.children[0]
      this.fresnelOverlayGroup.remove(child)
    }
    if (!targetNodeName) return

    const rec = this.nodeByName.get(targetNodeName)
    if (!rec) return

    for (const srcMesh of rec.meshes) {
      const clone = new THREE.Mesh(srcMesh.geometry, this.fresnelOverlayMat)
      clone.scale.setScalar(1.004)
      clone.renderOrder = 5
      clone.userData = { nonPickable: true, sourceMesh: srcMesh }
      this.fresnelOverlayGroup.add(clone)
    }
  }

  private syncFresnelOverlayTransforms(): void {
    if (this.fresnelOverlayGroup.children.length === 0) return
    for (const child of this.fresnelOverlayGroup.children) {
      const src = child.userData.sourceMesh as THREE.Mesh | undefined
      if (!src) continue
      child.visible = src.visible && Boolean(src.parent?.visible)
      if (!child.visible) continue
      src.updateWorldMatrix(true, false)
      child.matrixAutoUpdate = false
      child.matrix.copy(src.matrixWorld)
      child.matrixWorld.copy(src.matrixWorld)
    }
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode
    if (mode === 'exploded' && this.targetExplodeAmount < 0.05) {
      this.targetExplodeAmount = 0.85
    } else if (mode !== 'exploded') {
      this.targetExplodeAmount = 0
    }
    this.refreshVisibilityAndMaterials()
  }

  getViewMode(): ViewMode {
    return this.viewMode
  }

  setExplodeAmount(amount: number, immediate = false): void {
    this.targetExplodeAmount = THREE.MathUtils.clamp(amount, 0, 1)
    if (this.targetExplodeAmount > 0.01 && this.viewMode !== 'exploded') {
      this.viewMode = 'exploded'
    }
    if (immediate) {
      this.currentExplodeAmount = this.targetExplodeAmount
      this.applyExplodeAndSlideTransforms(1)
    }
    this.refreshVisibilityAndMaterials()
  }

  getExplodeAmount(): number {
    return this.targetExplodeAmount
  }

  setClipRatio(ratio: number): void {
    this.clipRatio = THREE.MathUtils.clamp(ratio, 0, 1)
    const zCut = THREE.MathUtils.lerp(1.15, -0.75, this.clipRatio)
    this.clippingPlane.normal.set(0, 0, -1)
    this.clippingPlane.constant = zCut
    this.applyClippingPlanes()
  }

  getClipRatio(): number {
    return this.clipRatio
  }

  setLayers(layers: LayerVisibilityState): void {
    this.layers = { ...layers }
    this.refreshVisibilityAndMaterials()
  }

  setTheme(theme: ThemeMode): void {
    this.theme = theme
    if (this.explodeGuideMat) {
      this.explodeGuideMat.color.setHex(theme === 'dark' ? 0x38bdf8 : 0x2b82b8)
      this.explodeGuideMat.opacity = theme === 'dark' ? 0.72 : 0.56
    }
    this.refreshVisibilityAndMaterials()
  }

  setSelectedPart(partId: string | null): void {
    this.selectedPartId = partId
    this.refreshVisibilityAndMaterials()
  }

  setHoveredPart(partId: string | null): void {
    if (this.hoveredPartId === partId) return
    this.hoveredPartId = partId
    this.refreshVisibilityAndMaterials()
  }

  setActiveBarrier(barrierId: string | null): void {
    this.activeBarrierId = barrierId
    this.refreshVisibilityAndMaterials()
  }

  setHighlightedParts(partIds: readonly string[]): void {
    this.highlightedPartIds = new Set(partIds)
    this.refreshVisibilityAndMaterials()
  }

  getPartCameraPreset(partId: string): CameraPresetId | null {
    return this.partsById.get(partId)?.cameraPreset ?? null
  }

  getPartObjects(partId: string): THREE.Object3D[] {
    const recs = this.nodesByPartId.get(partId) ?? []
    return recs.filter((r) => r.node.visible).map((r) => r.animPivot ?? r.node)
  }

  getPartContract(partId: string): EquipmentPartContract | null {
    return this.partsById.get(partId) ?? null
  }

  applyTelemetry(input: SceneTelemetrySnapshot | TelemetryFrame): void {
    if ('stageId' in input && 'mechanical' in input && 'interlocks' in input) {
      const frame = input as TelemetryFrame
      const m = frame.mechanical
      this.drumRpm = m.drumRotating ? m.drumRpm : 0
      this.precoatThicknessMm = THREE.MathUtils.clamp(m.precoatThicknessMm, 0, 55)
      this.cakeThicknessMm = THREE.MathUtils.clamp(m.cakeThicknessRatio * 20, 0, 22)
      this.agitatorActive = m.troughAgitatorOn
      this.scraperActive = m.scraperActive
      this.explicitScraperOffsetZ = m.scraperRadialOffsetM
      this.vacuumPumpRunning = m.vacPumpActive
      this.vacuumFault = Boolean(frame.faults.vacuumDrop || frame.interlocks.precoatCollapseRisk)
      this.applyPrecoatAndCakeThickness()
      return
    }

    const snapshot = input as SceneTelemetrySnapshot
    this.explicitScraperOffsetZ = null
    const tags = snapshot.tags ?? {}

    if (typeof snapshot.drumRpm === 'number') {
      this.drumRpm = snapshot.drumRpm
    } else if (typeof tags['SI-01'] === 'number') {
      this.drumRpm = tags['SI-01'] as number
    }

    if (typeof snapshot.precoatThicknessMm === 'number') {
      this.precoatThicknessMm = THREE.MathUtils.clamp(snapshot.precoatThicknessMm, 0, 55)
    } else if (typeof tags['TI-PRECOAT'] === 'number') {
      this.precoatThicknessMm = THREE.MathUtils.clamp(tags['TI-PRECOAT'] as number, 0, 55)
    }

    if (typeof snapshot.cakeThicknessMm === 'number') {
      this.cakeThicknessMm = THREE.MathUtils.clamp(snapshot.cakeThicknessMm, 0, 22)
    } else if (snapshot.stage) {
      const s = snapshot.stage.toLowerCase()
      this.cakeThicknessMm = s.includes('3') || s.includes('4a') ? 15 : 0
    }

    if (typeof snapshot.agitatorActive === 'boolean') {
      this.agitatorActive = snapshot.agitatorActive
    } else if (typeof tags['TROUGH_AGITATOR_ON'] === 'boolean') {
      this.agitatorActive = tags['TROUGH_AGITATOR_ON'] as boolean
    } else if (snapshot.stage) {
      const s = snapshot.stage.toLowerCase()
      this.agitatorActive = s.includes('2') || s.includes('3')
    }

    if (typeof snapshot.scraperActive === 'boolean') {
      this.scraperActive = snapshot.scraperActive
    } else if (typeof tags['SCRAPER_ACTIVE'] === 'boolean') {
      this.scraperActive = tags['SCRAPER_ACTIVE'] as boolean
    } else if (snapshot.stage) {
      this.scraperActive = snapshot.stage.toLowerCase().includes('3')
    }

    if (typeof snapshot.vacuumPumpRunning === 'boolean') {
      this.vacuumPumpRunning = snapshot.vacuumPumpRunning
    } else if (typeof snapshot.pumps?.['6#'] === 'boolean') {
      this.vacuumPumpRunning = snapshot.pumps['6#']
    } else if (typeof tags['PUMP_6_RUN'] === 'boolean') {
      this.vacuumPumpRunning = tags['PUMP_6_RUN'] as boolean
    } else if (snapshot.stage) {
      const s = snapshot.stage.toLowerCase()
      this.vacuumPumpRunning = s.includes('2') || s.includes('3') || s.includes('4a')
    }

    if (typeof snapshot.vacuumFault === 'boolean') {
      this.vacuumFault = snapshot.vacuumFault
    } else if (typeof snapshot.vacuumMpa === 'number') {
      this.vacuumFault = this.vacuumPumpRunning && snapshot.vacuumMpa > -0.03
    } else if (typeof tags['PI-01'] === 'number') {
      const pi01 = tags['PI-01'] as number
      this.vacuumFault = this.vacuumPumpRunning && (Math.abs(pi01) > 1 ? pi01 > -35 : pi01 > -0.03)
    }

    this.applyPrecoatAndCakeThickness()
  }

  private applyClippingPlanes(): void {
    const activePlanes = this.clipRatio > 0.01 ? [this.clippingPlane] : []
    for (const rec of this.nodeByName.values()) {
      const shouldClip = CLIPPABLE_CORE_NODES.has(rec.name)
      for (const mat of rec.materials) {
        mat.clippingPlanes = shouldClip ? activePlanes : []
        mat.clipShadows = shouldClip && activePlanes.length > 0
      }
    }
  }

  private applyPrecoatAndCakeThickness(): void {
    const precoatFrac = THREE.MathUtils.clamp(this.precoatThicknessMm / 50, 0, 1.08)
    const precoatRadialScale = THREE.MathUtils.lerp(0.945, 1.0, precoatFrac)

    for (const name of PRECOAT_NODES) {
      const rec = this.nodeByName.get(name)
      if (!rec) continue
      const target = rec.animPivot ?? rec.node
      target.scale.set(
        rec.baseScale.x,
        rec.baseScale.y * precoatRadialScale,
        rec.baseScale.z * precoatRadialScale,
      )
    }

    const cakeFrac = THREE.MathUtils.clamp(this.cakeThicknessMm / 20, 0, 1.05)
    const cakeRadialScale = THREE.MathUtils.lerp(0.978, 1.0, cakeFrac)
    for (const name of CAKE_NODES) {
      const rec = this.nodeByName.get(name)
      if (!rec) continue
      const target = rec.animPivot ?? rec.node
      target.scale.set(
        rec.baseScale.x,
        rec.baseScale.y * cakeRadialScale,
        rec.baseScale.z * cakeRadialScale,
      )
    }

    this.refreshVisibilityAndMaterials()
  }

  private isNodeVisibleInCurrentState(rec: BoundNodeRecord): boolean {
    const name = rec.name
    const part = rec.part

    if (part.role === 'auxiliary' && !this.layers.auxiliary) return false

    if (PRECOAT_NODES.has(name)) {
      if (!this.layers.precoat || this.precoatThicknessMm < 1.0) return false
    }
    if (CAKE_NODES.has(name)) {
      if (!this.layers.cake || this.cakeThicknessMm < 0.5) return false
    }

    if (!this.layers.shell && CUT_SHELL_NODES.has(name)) return false

    if (this.viewMode === 'assembled') {
      if (CUT_ONLY_NODES.has(name)) return false
      return true
    }

    if (this.viewMode === 'half-cut' || this.viewMode === 'full-cut') {
      if (CUT_SHELL_NODES.has(name)) return false
      if (FULL_ONLY_NODES.has(name)) return false
      return true
    }

    if (this.viewMode === 'exploded') {
      if (FULL_ONLY_NODES.has(name)) return false
      return true
    }

    return true
  }

  private resolveActiveBarrierCode(): string | null {
    if (!this.activeBarrierId) return null
    if (/^B-0[1-6]$/i.test(this.activeBarrierId)) return this.activeBarrierId.toUpperCase()
    const spec = TECH_BARRIER_MAP[this.activeBarrierId]
    return spec?.code ?? null
  }

  /**
   * Art-director P0: Pinpoint primary hero part for each barrier so we never paint the entire drum red.
   * For B-01 (precoat formation & collapse), exclusively focus the 50mm precoat layer with Fresnel contour + warm glow!
   */
  private resolveBarrierPrimaryPartId(): string | null {
    const code = this.resolveActiveBarrierCode()
    if (!code) return null
    switch (code) {
      case 'B-01':
        return 'part-precoat-layer'
      case 'B-02':
        return 'part-scraper'
      case 'B-03':
        return 'part-trough'
      case 'B-04':
        return 'part-separator'
      case 'B-05':
        return 'part-agitator-rake'
      case 'B-06':
        return 'part-wash-header'
      default:
        return TECH_BARRIER_MAP[this.activeBarrierId ?? '']?.focusParts[0] ?? null
    }
  }

  refreshVisibilityAndMaterials(): void {
    const barrierPrimaryPartId = this.resolveBarrierPrimaryPartId()
    const isBarrierMode = Boolean(barrierPrimaryPartId)
    const hasSelectionFocus = Boolean(
      !isBarrierMode && (this.selectedPartId || this.highlightedPartIds.size > 0),
    )
    const isDark = this.theme === 'dark'

    // Update Fresnel contour overlay for barrier focus (e.g. DRUM_PRECOAT_CUT in B-01)
    if (isBarrierMode && barrierPrimaryPartId === 'part-precoat-layer') {
      const targetNode =
        this.viewMode === 'assembled' ? 'DRUM_PRECOAT_FULL' : 'DRUM_PRECOAT_CUT'
      this.fresnelOverlayMat.uniforms.uIntensity.value = isDark ? 1.55 : 0.95
      this.rebuildFresnelOverlay(targetNode, 0xffb020)
    } else if (isBarrierMode && barrierPrimaryPartId) {
      const recs = this.nodesByPartId.get(barrierPrimaryPartId) ?? []
      const visibleRec = recs.find((r) => this.isNodeVisibleInCurrentState(r))
      this.fresnelOverlayMat.uniforms.uIntensity.value = isDark ? 1.35 : 0.85
      this.rebuildFresnelOverlay(visibleRec?.name ?? null, 0x38bdf8)
    } else {
      this.rebuildFresnelOverlay(null, 0x38bdf8)
    }

    for (const rec of this.nodeByName.values()) {
      const visible = this.isNodeVisibleInCurrentState(rec)
      rec.node.visible = visible
      if (rec.animPivot) rec.animPivot.visible = visible
      if (!visible) continue

      const isPrimaryBarrierTarget = isBarrierMode && rec.part.id === barrierPrimaryPartId
      const isSelectedTarget =
        hasSelectionFocus &&
        (rec.part.id === this.selectedPartId || this.highlightedPartIds.has(rec.part.id))
      const hovered = this.hoveredPartId === rec.part.id
      const isAuxiliary = rec.part.role === 'auxiliary'

      for (const mat of rec.materials) {
        const snap = rec.snapshots.get(mat)
        if (!snap) continue

        // Restore calibrated baseline PBR appearance
        mat.color.setHex(snap.colorHex)
        mat.transparent = snap.transparent
        mat.opacity = snap.opacity
        mat.depthWrite = snap.depthWrite
        mat.emissive.setHex(snap.emissiveHex)
        mat.emissiveIntensity = snap.emissiveIntensity

        if (isBarrierMode) {
          if (isPrimaryBarrierTarget) {
            // Luminous warm-gold accent on B-01 precoat layer so it clearly stands out in dark inspection mode
            mat.emissive.setHex(barrierPrimaryPartId === 'part-precoat-layer' ? 0xd97706 : 0x2b82b8)
            mat.emissiveIntensity = isDark ? 0.36 : 0.18
          } else {
            // Art-director P0: dim non-target parts cleanly to ~35% luminance without flat red tinting
            mat.color.multiplyScalar(isDark ? 0.36 : 0.55)
            mat.envMapIntensity = isDark ? 0.35 : 0.55
            continue
          }
        } else if (hasSelectionFocus) {
          if (isSelectedTarget) {
            mat.emissive.setHex(0x2b82b8)
            mat.emissiveIntensity = isDark ? 0.36 : 0.18
          } else if (rec.part.role !== 'core') {
            mat.color.multiplyScalar(isDark ? 0.55 : 0.82)
          }
        } else if (isAuxiliary && !hovered) {
          mat.transparent = true
          mat.opacity = Math.min(snap.opacity, 0.78)
          mat.depthWrite = true
        }

        if (hovered && !isPrimaryBarrierTarget && !isSelectedTarget) {
          mat.emissive.setHex(0x38bdf8)
          mat.emissiveIntensity = isDark ? 0.22 : 0.12
        }

        mat.envMapIntensity = isDark ? 1.12 : 0.95
      }
    }

    if (this.valvePortOverlayGroup) {
      this.valvePortOverlayGroup.visible =
        this.viewMode === 'full-cut' || this.viewMode === 'exploded'
    }

    if (this.explodeGuideLines) {
      this.explodeGuideLines.visible = this.currentExplodeAmount > 0.04
    }
  }

  private applyExplodeAndSlideTransforms(dt: number): void {
    const smoothK = 1 - Math.exp(-9.5 * Math.min(dt, 0.05))
    this.currentExplodeAmount = THREE.MathUtils.lerp(
      this.currentExplodeAmount,
      this.targetExplodeAmount,
      smoothK,
    )
    if (Math.abs(this.currentExplodeAmount - this.targetExplodeAmount) < 0.001) {
      this.currentExplodeAmount = this.targetExplodeAmount
    }

    const easedExplode = cubicEaseOut(this.currentExplodeAmount)
    const isFullCut = this.viewMode === 'full-cut'

    const precoatFrac = THREE.MathUtils.clamp(this.precoatThicknessMm / 50, 0, 1)
    const scraperFeedOffsetZ =
      this.explicitScraperOffsetZ !== null ? this.explicitScraperOffsetZ : -(1 - precoatFrac) * 0.045

    for (const rec of this.nodeByName.values()) {
      const targetSlideX = isFullCut ? rec.fullCutSlideOffset.x : 0
      const targetSlideY = isFullCut ? rec.fullCutSlideOffset.y : 0
      const targetSlideZ = isFullCut ? rec.fullCutSlideOffset.z : 0

      rec.currentSlide.x = THREE.MathUtils.lerp(rec.currentSlide.x, targetSlideX, smoothK)
      rec.currentSlide.y = THREE.MathUtils.lerp(rec.currentSlide.y, targetSlideY, smoothK)
      rec.currentSlide.z = THREE.MathUtils.lerp(rec.currentSlide.z, targetSlideZ, smoothK)

      const extraScraperZ = rec.name === 'SCRAPER_ASSEMBLY' ? scraperFeedOffsetZ : 0

      const targetObj = rec.animPivot ?? rec.node
      targetObj.position.set(
        rec.basePosition.x + rec.explodeOffset.x * easedExplode + rec.currentSlide.x,
        rec.basePosition.y + rec.explodeOffset.y * easedExplode + rec.currentSlide.y,
        rec.basePosition.z + rec.explodeOffset.z * easedExplode + rec.currentSlide.z + extraScraperZ,
      )
    }

    if (this.explodeGuideLines && this.explodeGuideMat) {
      this.explodeGuideLines.visible = this.currentExplodeAmount > 0.04
      this.explodeGuideMat.opacity =
        (this.theme === 'dark' ? 0.72 : 0.56) *
        THREE.MathUtils.clamp(this.currentExplodeAmount * 1.4, 0, 1)
    }
  }

  private updateKinematics(dt: number, paused: boolean): void {
    const stepDt = paused ? 0 : Math.min(dt, 0.05)
    this.elapsed += stepDt

    const omegaDrum = (this.drumRpm * Math.PI * 2) / 60
    this.drumAngleRad = (this.drumAngleRad + omegaDrum * stepDt) % (Math.PI * 2)

    for (const name of DRUM_ROTATING_NODES) {
      const rec = this.nodeByName.get(name)
      if (!rec?.animPivot) continue
      const keepFixedPhase = CUT_ONLY_NODES.has(name) || name === 'DRUM_CAKE_FULL'
      rec.animPivot.rotation.x = keepFixedPhase ? 0 : this.drumAngleRad
    }
    const valveRotor = this.nodeByName.get('VALVE_HEAD_ROTOR')
    if (valveRotor?.animPivot) {
      valveRotor.animPivot.rotation.x = this.drumAngleRad
    }

    if (this.agitatorActive && stepDt > 0) {
      this.rakeClock += stepDt
    }
    const rakeRec = this.nodeByName.get('DRUM_AGITATOR_RAKE')
    if (rakeRec?.animPivot) {
      const ampRad = THREE.MathUtils.degToRad(28)
      rakeRec.animPivot.rotation.x = Math.sin(this.rakeClock * Math.PI * 2 * 0.45) * ampRad
    }

    if (this.scraperActive && stepDt > 0) {
      this.augerAngleRad = (this.augerAngleRad + 3.2 * stepDt) % (Math.PI * 2)
    }
    const augerRec = this.nodeByName.get('SCREW_CONVEYOR_AUGER')
    if (augerRec?.animPivot) {
      augerRec.animPivot.rotation.x = this.augerAngleRad
    }

    if (this.vacuumPumpRunning && stepDt > 0) {
      this.vacRotorAngleRad = (this.vacRotorAngleRad - 9.5 * stepDt) % (Math.PI * 2)
    }
    const vacRec = this.nodeByName.get('VAC_PUMP_ROTOR')
    if (vacRec?.animPivot) {
      vacRec.animPivot.rotation.z = this.vacRotorAngleRad
    }

    // Tightly constrained falling filter-cake crumbs directly inside the gap between blade edge (y=1.56, z=0.81) & screw trough opening (y=1.10, z=0.91)
    const showScrap =
      this.scraperActive &&
      this.viewMode !== 'exploded' &&
      this.precoatThicknessMm > 1 &&
      this.cakeThicknessMm > 0.5 &&
      this.layers.cake
    this.scrapPoints.visible = showScrap

    if (showScrap) {
      const attr = this.scrapGeo.getAttribute('position') as THREE.BufferAttribute
      const arr = attr.array as Float32Array
      for (let i = 0; i < this.scrapParticles.length; i++) {
        const p = this.scrapParticles[i]
        if (stepDt > 0) {
          p.y -= p.vy * stepDt
          p.z = Math.min(0.935, p.z + p.vz * stepDt)
          p.x += Math.sin(this.elapsed * 3.2 + p.phase) * 0.015 * stepDt
          if (p.y < 1.09) {
            p.y = 1.56 + (Math.random() - 0.5) * 0.02
            p.z = 0.805 + Math.random() * 0.02
            p.x = (Math.random() - 0.5) * 1.62
          }
        }
        arr[i * 3] = p.x
        arr[i * 3 + 1] = p.y
        arr[i * 3 + 2] = p.z
      }
      attr.needsUpdate = true
    }

    if (this.vacuumFault) {
      this.faultPulseClock += Math.min(dt, 0.05)
      const pulse = 0.5 + 0.5 * Math.sin(this.faultPulseClock * 6.5)
      for (const name of PRECOAT_NODES) {
        const rec = this.nodeByName.get(name)
        if (!rec || !rec.node.visible) continue
        for (const mat of rec.materials) {
          mat.emissive.setHex(0xc53a3a)
          mat.emissiveIntensity = 0.16 + pulse * 0.34
        }
      }
    }

    this.syncFresnelOverlayTransforms()
  }

  collectPickableMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = []
    for (const rec of this.nodeByName.values()) {
      if (!rec.node.visible) continue
      if (rec.animPivot && !rec.animPivot.visible) continue
      for (const mesh of rec.meshes) {
        if (!mesh.visible) continue
        out.push(mesh)
      }
    }
    return out
  }

  update(dt: number, paused = false): void {
    this.applyExplodeAndSlideTransforms(dt)
    this.updateKinematics(dt, paused)
  }

  dispose(): void {
    for (const rec of this.nodeByName.values()) {
      for (const mat of rec.materials) mat.dispose()
    }
    for (const g of this.disposableGeometries) g.dispose()
    for (const m of this.disposableMaterials) m.dispose()
    this.textures.dispose()
    this.fresnelOverlayMat.dispose()
    if (this.explodeGuideLines) {
      this.explodeGuideLines.geometry.dispose()
    }
    this.explodeGuideMat?.dispose()
    this.scrapGeo.dispose()
    this.scrapMat.dispose()
    this.scrapTexture.dispose()
  }
}
