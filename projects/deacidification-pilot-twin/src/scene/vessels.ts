import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { EquipmentId } from '@/core/tags'
import {
  createAlarmRingMaterial,
  createCutawayMaterial,
  type SharedMaterials,
} from './materials'
import {
  SEMANTIC_LAYER_KEYS,
  type ModelLoadState,
  type SceneNodeUserData,
  type SemanticLayerKey,
} from './types'

export interface MaterialBaseVisual {
  transparent: boolean
  opacity: number
  depthWrite: boolean
}

export interface AnimatedCutawayPart {
  nodeName: string
  layer: 'shell' | 'jacket'
  node: THREE.Object3D
  basePos: THREE.Vector3
  meshes: THREE.Mesh[]
  materials: THREE.MeshStandardMaterial[]
  baseVisuals: Map<THREE.MeshStandardMaterial, MaterialBaseVisual>
  /** Current normalized cutaway fade-out progress: 0 = closed/solid, 1 = fully slid +Z & hidden */
  progress: number
}

export interface EquipmentHandle {
  id: EquipmentId
  code: string
  group: THREE.Object3D
  selectionRing: THREE.Mesh
  selectionRingMat: THREE.MeshBasicMaterial
  /** Front 120° cutaway shell nodes hidden in cutaway120 mode */
  cut120ShellNodes: THREE.Object3D[]
  /** Front 120° cutaway jacket nodes hidden in cutaway120 mode */
  cut120JacketNodes: THREE.Object3D[]
  /** Cloned animated cutaway handles for smooth +Z slide + fade-out choreography */
  cut120AnimatedParts: AnimatedCutawayPart[]
  /** Pre-indexed leaf meshes grouped by semantic layer (never contains neutral containers) */
  leafMeshesByLayer: Record<SemanticLayerKey, THREE.Mesh[]>
  /** Neutral transform containers (e.g. EXPLODE_TOP_R201) that must never be hidden by layer toggles */
  neutralContainers: THREE.Object3D[]
  /** Materials on liquid leaf meshes (for solid / translucent / hidden mode switching) */
  liquidMaterials: THREE.MeshStandardMaterial[]
  /** Base visual state snapshot of liquid materials */
  liquidBaseVisuals: Map<THREE.MeshStandardMaterial, MaterialBaseVisual>
  /** Cloned jacket materials for thermal emissive tinting */
  jacketMaterials: THREE.MeshStandardMaterial[]
}

export interface ExplodePartHandle {
  nodeName: string
  node: THREE.Object3D
  basePos: THREE.Vector3
  offset: THREE.Vector3
  /** Staggered animation window [start, end] inside global explodeAmount [0..1] */
  windowStart: number
  windowEnd: number
}

export interface PlantRigHandles {
  source: 'glb' | 'procedural-fallback'
  rootGroup: THREE.Group
  skidRoot: THREE.Object3D | null
  equipments: Record<EquipmentId, EquipmentHandle>
  // Dynamic animated nodes (THREE.Object3D works for both single-mesh and multi-primitive GLB nodes)
  rawOilLiquid: THREE.Object3D
  premixLiquid: THREE.Object3D
  premixShaft: THREE.Object3D
  condenserLiquid: THREE.Object3D
  reactorLiquid: THREE.Object3D
  reactorLiquidMat: THREE.MeshStandardMaterial
  reactorCenterShaft: THREE.Object3D
  reactorLeftHomog: THREE.Object3D
  reactorRightHomog: THREE.Object3D
  reactorJacketMats: THREE.MeshStandardMaterial[]
  psvDisc: THREE.Object3D | null
  psvDiscBaseY: number
  psvParticles: THREE.Points
  psvParticleBasePositions: Float32Array
  settler1Oil: THREE.Object3D
  settler1Enzyme: THREE.Object3D
  settler1Interface: THREE.Object3D | null
  settler2Oil: THREE.Object3D
  settler2Enzyme: THREE.Object3D
  settler2Interface: THREE.Object3D | null
  recoveryLiquid: THREE.Object3D
  recoveryShaft: THREE.Object3D
  finishedLiquid: THREE.Object3D
  explodeParts: ExplodePartHandle[]
  explodeGuides: THREE.LineSegments
  explodeGuidesMat: THREE.LineDashedMaterial
  dispose: () => void
}

export interface LoadPilotPlantOptions {
  /** Local offline GLB URL (default '/models/reactor_pilot_100l.glb') */
  glbUrl?: string
  /** Local offline Draco decoder directory (default '/draco/') */
  dracoPath?: string
  /** Force procedural geometry fallback (useful for diagnostics or headless tests) */
  forceProceduralFallback?: boolean
  /** Callback invoked on loading / glb / procedural-fallback transitions */
  onLoadState?: (state: ModelLoadState) => void
}

interface UnitContractBinding {
  id: EquipmentId
  code: string
  rootNode: string
  ringRadius: number
  ringYOffset?: number
}

const UNIT_BINDINGS: readonly UnitContractBinding[] = [
  { id: 'RAW_OIL_TANK', code: 'V-101', rootNode: 'UNIT_V101__RAW_OIL_TANK', ringRadius: 1.0 },
  { id: 'PREMIX_TANK', code: 'V-102', rootNode: 'UNIT_V102__PREMIX_TANK', ringRadius: 0.92 },
  {
    id: 'VACUUM_CONDENSER',
    code: 'VC-101',
    rootNode: 'UNIT_VC101__VACUUM_CONDENSER',
    ringRadius: 1.85,
    ringYOffset: 0.06,
  },
  { id: 'REACTOR_100L', code: 'R-201', rootNode: 'UNIT_R201__REACTOR_100L', ringRadius: 1.6 },
  { id: 'SETTLER_1', code: 'S-301', rootNode: 'UNIT_S301__SETTLER_1', ringRadius: 1.15 },
  { id: 'SETTLER_2', code: 'S-302', rootNode: 'UNIT_S302__SETTLER_2', ringRadius: 1.15 },
  { id: 'RECOVERY_TANK', code: 'V-401', rootNode: 'UNIT_V401__RECOVERY_TANK', ringRadius: 0.96 },
  { id: 'FINISHED_TANK', code: 'V-501', rootNode: 'UNIT_V501__FINISHED_TANK', ringRadius: 1.2 },
] as const

/** Known P&ID tag bindings for R-201/S-301/S-302 subparts if omitted in glTF extras */
const NODE_TAG_FALLBACKS: Record<string, string> = {
  MOV_R201_CENTER_AGITATOR: 'SI-01A',
  MOTOR_R201_CENTER: 'SI-01A',
  MOV_R201_HOMOG_L: 'SI-01',
  MOV_R201_HOMOG_R: 'SI-01',
  MOTOR_R201_HOMOG_L: 'SI-01',
  MOTOR_R201_HOMOG_R: 'SI-01',
  VALVE_R201_PSV01: 'PSV-01',
  MOV_R201_PSV01_DISC: 'PSV-01',
  PROBE_R201_AI01: 'AI-01',
  PROBE_R201_AI02: 'AI-02',
  PROBE_R201_AI03: 'AI-03',
  PROBE_R201_MI01: 'MI-01',
  PROBE_R201_VI01: 'VI-01',
  JACKET_BACK_R201: 'TIC-01',
  JACKET_CUT120_R201: 'TIC-01',
  JACKET_COIL_R201: 'TIC-01',
  LIQ_R201_EMULSION: 'LI-03',
  LIQ_V101_RAW_OIL: 'LI-01',
  SIGHT_V101_LI01: 'LI-01',
  LIQ_V102_PREMIX: 'LI-02',
  LIQ_VC101_CONDENSATE: 'LI-04',
  SIGHT_FRAME_S301_LG01: 'LG-01',
  SIGHT_GLASS_S301_LG01: 'LG-01',
  LIQ_S301_OIL: 'LG-01',
  LIQ_S301_ENZYME: 'LI-05',
  SIGHT_FRAME_S302_LG02: 'LG-02',
  SIGHT_GLASS_S302_LG02: 'LG-02',
  LIQ_S302_OIL: 'LG-02',
  LIQ_S302_ENZYME: 'LI-06',
  LIQ_V401_ENZYME: 'LI-07',
  LIQ_V501_FINISHED_OIL: 'LI-08',
}

function createEmptyLayerIndex(): Record<SemanticLayerKey, THREE.Mesh[]> {
  return {
    shell: [],
    jacket: [],
    liquid: [],
    internals: [],
    instruments: [],
    pipes: [],
  }
}

function isValidSemanticLayer(value: unknown): value is SemanticLayerKey {
  return typeof value === 'string' && (SEMANTIC_LAYER_KEYS as readonly string[]).includes(value)
}

function addSelectionRing(
  parent: THREE.Object3D,
  radius: number,
  yOffset = 0.04,
): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
  const mat = createAlarmRingMaterial()
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 0.14, 48), mat)
  mesh.name = `${parent.name}_SELECTION_RING`
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = yOffset
  mesh.userData = { nonPickable: true } satisfies SceneNodeUserData
  parent.add(mesh)
  return { mesh, mat }
}

function createPsvParticleCloud(parent: THREE.Object3D): {
  points: THREE.Points
  basePositions: Float32Array
} {
  const pCount = 54
  const pPositions = new Float32Array(pCount * 3)
  const pBase = new Float32Array(pCount * 3)
  for (let i = 0; i < pCount; i++) {
    const rx = (Math.random() - 0.5) * 0.28
    const ry = Math.random() * 1.65
    const rz = (Math.random() - 0.5) * 0.28
    pPositions[i * 3] = rx
    pPositions[i * 3 + 1] = ry
    pPositions[i * 3 + 2] = rz
    pBase[i * 3] = rx
    pBase[i * 3 + 1] = ry
    pBase[i * 3 + 2] = rz
  }
  const pGeo = new THREE.BufferGeometry()
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3))
  const points = new THREE.Points(
    pGeo,
    new THREE.PointsMaterial({
      color: 0xef4444,
      size: 0.16,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }),
  )
  points.name = 'PSV01_RELIEF_PARTICLES'
  points.position.set(1.02, 3.65, 0.25)
  points.visible = false // Replaced visually by FluidEffects volumetric steam plume
  points.userData = { nonPickable: true } satisfies SceneNodeUserData
  parent.add(points)
  return { points, basePositions: pBase }
}

/**
 * Luminous ice-blue dashed engineering assembly guide lines shown during R-201 exploded disassembly:
 * - Vertical axis for EXPLODE_TOP_R201 (+Y 0.80 m)
 * - Forward axes for SHELL_CUT120_R201 (+Z 0.90 m) and JACKET_CUT120_R201 (+Z 1.15 m)
 */
function createExplodeGuideLines(reactorRoot: THREE.Object3D): {
  lines: THREE.LineSegments
  mat: THREE.LineDashedMaterial
} {
  const pts: number[] = [
    // Center shaft vertical lift guide
    0, 3.05, 0, 0, 4.68, 0,
    // Left & right homogenizer motor vertical lift guides
    -0.64, 3.05, 0, -0.64, 4.38, 0,
    0.64, 3.05, 0, 0.64, 4.38, 0,
    // Front 120° inner shell pull-out guide (+Z 0.90 m)
    0, 1.9, 1.05, 0, 1.9, 2.08,
    // Front 120° outer jacket pull-out guide (+Z 1.15 m)
    0, 1.55, 1.25, 0, 1.55, 2.58,
  ]
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  const mat = new THREE.LineDashedMaterial({
    color: new THREE.Color(0.35, 1.05, 1.45),
    dashSize: 0.11,
    gapSize: 0.06,
    transparent: true,
    opacity: 0.9,
    toneMapped: false,
  })
  const lines = new THREE.LineSegments(geo, mat)
  lines.computeLineDistances()
  lines.name = 'R201_EXPLODE_GUIDES'
  lines.visible = false
  lines.userData = { nonPickable: true } satisfies SceneNodeUserData
  reactorRoot.add(lines)
  return { lines, mat }
}

function buildProceduralSkidAndMezzanine(parent: THREE.Group, mats: SharedMaterials): THREE.Group {
  const skidRoot = new THREE.Group()
  skidRoot.name = 'SKID_PLATFORM_ROOT'
  skidRoot.userData = { nonPickable: true, layer: null } satisfies SceneNodeUserData

  const darkSkidMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.7,
    roughness: 0.45,
  })
  const skid = new THREE.Mesh(new THREE.BoxGeometry(23.0, 0.14, 5.2), darkSkidMat)
  skid.position.set(0.2, 0.07, -0.5)
  skid.receiveShadow = true
  skidRoot.add(skid)

  const platform = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.12, 2.2), darkSkidMat)
  platform.position.set(-3.1, 3.25, -2.1)
  platform.castShadow = true
  platform.receiveShadow = true
  skidRoot.add(platform)

  const postGeo = new THREE.BoxGeometry(0.1, 3.25, 0.1)
  const postCoords: [number, number][] = [
    [-5.4, -3.1],
    [-0.8, -3.1],
    [-5.4, -1.1],
    [-0.8, -1.1],
  ]
  for (const [px, pz] of postCoords) {
    const post = new THREE.Mesh(postGeo, mats.skidFrame)
    post.position.set(px, 1.625, pz)
    post.castShadow = true
    skidRoot.add(post)
  }

  skidRoot.traverse((child) => {
    child.userData = { ...child.userData, nonPickable: true, layer: null }
  })
  parent.add(skidRoot)
  return skidRoot
}

function getFirstStandardMaterial(obj: THREE.Object3D): THREE.MeshStandardMaterial | null {
  let found: THREE.MeshStandardMaterial | null = null
  obj.traverse((child) => {
    if (found || !(child instanceof THREE.Mesh)) return
    const mats = Array.isArray(child.material) ? child.material : [child.material]
    for (const m of mats) {
      if (m instanceof THREE.MeshStandardMaterial) {
        found = m
        return
      }
    }
  })
  return found
}

function cloneNodeMaterials(obj: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const clonedList: THREE.MeshStandardMaterial[] = []
  obj.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    if (Array.isArray(child.material)) {
      child.material = child.material.map((m) => {
        if (m instanceof THREE.MeshStandardMaterial) {
          const c = m.clone()
          clonedList.push(c)
          return c
        }
        return m
      })
    } else if (child.material instanceof THREE.MeshStandardMaterial) {
      const c = child.material.clone()
      child.material = c
      clonedList.push(c)
    }
  })
  return clonedList
}

function buildAnimatedCutawayPart(
  node: THREE.Object3D,
  layer: 'shell' | 'jacket',
): AnimatedCutawayPart {
  const meshes: THREE.Mesh[] = []
  const clonedMats = cloneNodeMaterials(node)
  const baseVisuals = new Map<THREE.MeshStandardMaterial, MaterialBaseVisual>()
  for (const mat of clonedMats) {
    baseVisuals.set(mat, {
      transparent: mat.transparent,
      opacity: mat.opacity,
      depthWrite: mat.depthWrite,
    })
  }
  node.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshes.push(child)
    }
  })
  return {
    nodeName: node.name,
    layer,
    node,
    basePos: node.position.clone(),
    meshes,
    materials: clonedMats,
    baseVisuals,
    progress: 0,
  }
}

function inferLayerFromNodeName(name: string): SemanticLayerKey | null {
  if (!name || name.startsWith('UNIT_') || name.startsWith('EXPLODE_') || name.startsWith('PORT_')) {
    return null
  }
  if (name.startsWith('LIQ_')) return 'liquid'
  if (name.startsWith('JACKET_')) return 'jacket'
  if (
    name.startsWith('SHELL_') ||
    name.startsWith('HEAD_') ||
    name.startsWith('CONE_') ||
    name.startsWith('FLANGE_') ||
    name.startsWith('LEGS_') ||
    name.startsWith('CAP_') ||
    name.startsWith('CABINET_')
  ) {
    return 'shell'
  }
  if (
    name.startsWith('MOV_R201_PSV') ||
    name.startsWith('VALVE_') ||
    name.startsWith('PROBE_') ||
    name.startsWith('MOTOR_') ||
    name.startsWith('SIGHT_') ||
    name.startsWith('METER_') ||
    name.startsWith('NAMEPLATE_') ||
    name.startsWith('STATUS_LAMP_') ||
    name.startsWith('SAMPLE_PORT_')
  ) {
    return 'instruments'
  }
  if (
    name.startsWith('MOV_') ||
    name.startsWith('BAFFLE') ||
    name.startsWith('DIP_PIPE_') ||
    name.startsWith('COIL_')
  ) {
    return 'internals'
  }
  return null
}

/**
 * Propagates glTF node extras downward to split multi-primitive child THREE.Mesh objects
 * while strictly keeping neutral transform containers (UNIT_*, EXPLODE_TOP_R201) at layer: null.
 */
function normalizeAndIndexUnitTree(
  unitRoot: THREE.Object3D,
  equipmentId: EquipmentId,
  mats: SharedMaterials,
): {
  leafMeshesByLayer: Record<SemanticLayerKey, THREE.Mesh[]>
  cut120ShellNodes: THREE.Object3D[]
  cut120JacketNodes: THREE.Object3D[]
  cut120AnimatedParts: AnimatedCutawayPart[]
  neutralContainers: THREE.Object3D[]
  liquidMaterials: THREE.MeshStandardMaterial[]
  liquidBaseVisuals: Map<THREE.MeshStandardMaterial, MaterialBaseVisual>
} {
  const leafMeshesByLayer = createEmptyLayerIndex()
  const cut120ShellNodes: THREE.Object3D[] = []
  const cut120JacketNodes: THREE.Object3D[] = []
  const neutralContainers: THREE.Object3D[] = []
  const liquidMaterialsSet = new Set<THREE.MeshStandardMaterial>()
  const liquidBaseVisuals = new Map<THREE.MeshStandardMaterial, MaterialBaseVisual>()

  const enhancedMaterials = new WeakSet<THREE.Material>()

  const visit = (
    node: THREE.Object3D,
    inherited: {
      layer: SemanticLayerKey | null
      subpartLabel?: string
      tagId?: string
      nonPickable?: boolean
      semanticNodeName?: string
    },
  ): void => {
    const ud = (node.userData ?? {}) as SceneNodeUserData
    const isNeutral =
      node === unitRoot ||
      node.name.startsWith('EXPLODE_') ||
      node.name.startsWith('UNIT_') ||
      ud.layer === null

    if (isNeutral && node !== unitRoot) {
      ud.layer = null
      neutralContainers.push(node)
    }

    const explicitLayer: SemanticLayerKey | null = isNeutral
      ? null
      : isValidSemanticLayer(ud.layer)
        ? ud.layer
        : inferLayerFromNodeName(node.name)

    const resolvedLayer: SemanticLayerKey | null = isNeutral
      ? null
      : (explicitLayer ?? inherited.layer)

    const resolvedLabel = ud.subpartLabel ?? inherited.subpartLabel
    const resolvedTag = ud.tagId ?? NODE_TAG_FALLBACKS[node.name] ?? inherited.tagId
    const resolvedNonPickable = Boolean(ud.nonPickable || inherited.nonPickable)
    const semanticNodeName =
      ud.subpartLabel || explicitLayer ? node.name : (inherited.semanticNodeName ?? node.name)

    // Record cutaway120 target nodes
    if (node.name.startsWith('SHELL_CUT120_')) {
      cut120ShellNodes.push(node)
    } else if (node.name.startsWith('JACKET_CUT120_')) {
      cut120JacketNodes.push(node)
    }

    // Write normalized metadata onto this node
    ud.equipmentId = ud.equipmentId ?? equipmentId
    if (!isNeutral && resolvedLayer) {
      ud.layer = resolvedLayer
    } else if (isNeutral) {
      ud.layer = null
    }
    if (resolvedLabel) ud.subpartLabel = resolvedLabel
    if (resolvedTag) ud.tagId = resolvedTag
    if (resolvedNonPickable) ud.nonPickable = true
    if (semanticNodeName) {
      ;(ud as Record<string, unknown>).semanticNodeName = semanticNodeName
    }
    node.userData = ud

    if (node instanceof THREE.Mesh && !resolvedNonPickable) {
      const meshLayer: SemanticLayerKey = resolvedLayer ?? 'shell'
      ud.layer = meshLayer
      leafMeshesByLayer[meshLayer].push(node)

      const matList = Array.isArray(node.material) ? node.material : [node.material]
      const isGlass =
        node.name.includes('SIGHT_GLASS') ||
        matList.some((m) => m.name?.toUpperCase().includes('GLASS'))
      const isLiquid = meshLayer === 'liquid'

      node.castShadow = !isGlass && !isLiquid
      node.receiveShadow = !isGlass && !isLiquid

      if (isGlass) {
        node.renderOrder = 3
      } else if (isLiquid) {
        node.renderOrder = 1
      }

      for (const m of matList) {
        if (!m || enhancedMaterials.has(m)) continue
        enhancedMaterials.add(m)

        if (m instanceof THREE.MeshStandardMaterial) {
          const upperName = (m.name ?? '').toUpperCase()
          if (
            upperName.includes('SS_SHELL') ||
            upperName.includes('SS_HEAD') ||
            upperName.includes('SS_JACKET') ||
            upperName.includes('SS_INTERNALS')
          ) {
            m.roughnessMap = mats.steelBody.roughnessMap
            m.bumpMap = mats.steelBody.bumpMap
            m.bumpScale = 0.0024
            m.envMapIntensity = 1.28
            m.needsUpdate = true
          } else if (upperName.includes('COIL') || upperName.includes('COPPER')) {
            m.envMapIntensity = 1.38
            m.needsUpdate = true
          } else if (isGlass) {
            m.transparent = true
            m.opacity = Math.min(m.opacity, 0.24)
            m.roughness = 0.05
            m.metalness = 0.05
            m.depthWrite = false
            m.side = THREE.DoubleSide
            m.envMapIntensity = 1.4
            m.needsUpdate = true
          } else if (!isLiquid) {
            m.envMapIntensity = 1.12
          }
        }
      }

      if (isLiquid) {
        const cloned = cloneNodeMaterials(node)
        for (const cm of cloned) {
          const isInterface = node.name.includes('INTERFACE')
          const isCondensate = node.name.includes('CONDENSATE')
          const isEnzyme = node.name.includes('ENZYME')
          cm.transparent = true
          cm.opacity = isInterface ? 0.82 : isCondensate ? 0.72 : isEnzyme ? 0.94 : 0.88
          cm.depthWrite = !isInterface && !isCondensate
          cm.roughness = isEnzyme ? 0.34 : 0.16
          cm.metalness = 0.04
          cm.envMapIntensity = 0.95
          if (isInterface) {
            cm.emissive.setHex(0xd99b26)
            cm.emissiveIntensity = 0.32
          } else if (isCondensate) {
            cm.emissive.setHex(0x2563eb)
            cm.emissiveIntensity = 0.28
          } else if (isEnzyme) {
            cm.emissive.setHex(0x522508)
            cm.emissiveIntensity = 0.16
          } else {
            cm.emissive.setHex(0xa16207)
            cm.emissiveIntensity = 0.24
          }
          cm.needsUpdate = true
          liquidMaterialsSet.add(cm)
          liquidBaseVisuals.set(cm, {
            transparent: cm.transparent,
            opacity: cm.opacity,
            depthWrite: cm.depthWrite,
          })
        }
      }
    }

    const nextInherited = {
      layer: isNeutral ? null : resolvedLayer,
      subpartLabel: isNeutral ? undefined : resolvedLabel,
      tagId: isNeutral ? undefined : resolvedTag,
      nonPickable: resolvedNonPickable,
      semanticNodeName: isNeutral ? undefined : semanticNodeName,
    }
    for (const child of node.children) {
      visit(child, nextInherited)
    }
  }

  visit(unitRoot, { layer: null })

  // Build isolated animated cutaway handles so +Z slide & opacity fade never bleed onto back shells
  const cut120AnimatedParts: AnimatedCutawayPart[] = [
    ...cut120ShellNodes.map((n) => buildAnimatedCutawayPart(n, 'shell')),
    ...cut120JacketNodes.map((n) => buildAnimatedCutawayPart(n, 'jacket')),
  ]

  return {
    leafMeshesByLayer,
    cut120ShellNodes,
    cut120JacketNodes,
    cut120AnimatedParts,
    neutralContainers,
    liquidMaterials: Array.from(liquidMaterialsSet),
    liquidBaseVisuals,
  }
}

function disposeObjectSubtree(root: THREE.Object3D, skipMaterials?: Set<THREE.Material>): void {
  const geos = new Set<THREE.BufferGeometry>()
  const mats = new Set<THREE.Material>()

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      if (obj.geometry) geos.add(obj.geometry)
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of matList) {
        if (m && (!skipMaterials || !skipMaterials.has(m))) {
          mats.add(m)
        }
      }
    }
  })

  for (const g of geos) g.dispose()
  for (const m of mats) m.dispose()
}

function requireNode(root: THREE.Object3D, name: string): THREE.Object3D {
  const found = root.getObjectByName(name)
  if (!found) {
    throw new Error(`GLB 契约缺失关键节点: ${name}`)
  }
  return found
}

function assembleRigFromGlb(
  scene: THREE.Scene,
  gltfScene: THREE.Object3D,
  mats: SharedMaterials,
): { rig: PlantRigHandles; nodeCount: number } {
  const rootGroup = new THREE.Group()
  rootGroup.name = 'PILOT_PLANT_GLB_ROOT'

  gltfScene.name = 'GLB_LOADED_SCENE'
  rootGroup.add(gltfScene)

  // Mark skid & platform non-pickable
  const skidRoot = gltfScene.getObjectByName('SKID_PLATFORM_ROOT') ?? null
  if (skidRoot) {
    skidRoot.traverse((child) => {
      child.userData = { ...child.userData, nonPickable: true, layer: null }
      if (child instanceof THREE.Mesh) {
        child.castShadow = true
        child.receiveShadow = true
      }
    })
  }

  const equipments = {} as Record<EquipmentId, EquipmentHandle>
  for (const binding of UNIT_BINDINGS) {
    const unitRoot = requireNode(gltfScene, binding.rootNode)
    const indexed = normalizeAndIndexUnitTree(unitRoot, binding.id, mats)
    const ring = addSelectionRing(unitRoot, binding.ringRadius, binding.ringYOffset ?? 0.04)

    equipments[binding.id] = {
      id: binding.id,
      code: binding.code,
      group: unitRoot,
      selectionRing: ring.mesh,
      selectionRingMat: ring.mat,
      cut120ShellNodes: indexed.cut120ShellNodes,
      cut120JacketNodes: indexed.cut120JacketNodes,
      cut120AnimatedParts: indexed.cut120AnimatedParts,
      leafMeshesByLayer: indexed.leafMeshesByLayer,
      neutralContainers: indexed.neutralContainers,
      liquidMaterials: indexed.liquidMaterials,
      liquidBaseVisuals: indexed.liquidBaseVisuals,
      jacketMaterials: [],
    }
  }

  // Gather R-201 outer jacket materials for thermal emissive glow (isolated from other units)
  const reactorRoot = equipments.REACTOR_100L.group
  const reactorJacketMats: THREE.MeshStandardMaterial[] = []
  const backJacketNode = reactorRoot.getObjectByName('JACKET_BACK_R201')
  if (backJacketNode) {
    const cloned = cloneNodeMaterials(backJacketNode)
    if (cloned[0]) reactorJacketMats.push(cloned[0])
  }
  // Cutaway front jacket already has cloned materials on cut120AnimatedParts
  const cutJacketPart = equipments.REACTOR_100L.cut120AnimatedParts.find(
    (p) => p.nodeName === 'JACKET_CUT120_R201',
  )
  if (cutJacketPart && cutJacketPart.materials[0]) {
    reactorJacketMats.push(cutJacketPart.materials[0])
  }
  equipments.REACTOR_100L.jacketMaterials = reactorJacketMats

  // Bind dynamic liquids across all 8 units
  const rawOilLiquid = requireNode(gltfScene, 'LIQ_V101_RAW_OIL')
  const premixLiquid = requireNode(gltfScene, 'LIQ_V102_PREMIX')
  const condenserLiquid = requireNode(gltfScene, 'LIQ_VC101_CONDENSATE')
  const reactorLiquid = requireNode(gltfScene, 'LIQ_R201_EMULSION')
  const settler1Oil = requireNode(gltfScene, 'LIQ_S301_OIL')
  const settler1Enzyme = requireNode(gltfScene, 'LIQ_S301_ENZYME')
  const settler1Interface = gltfScene.getObjectByName('LIQ_S301_INTERFACE') ?? null
  const settler2Oil = requireNode(gltfScene, 'LIQ_S302_OIL')
  const settler2Enzyme = requireNode(gltfScene, 'LIQ_S302_ENZYME')
  const settler2Interface = gltfScene.getObjectByName('LIQ_S302_INTERFACE') ?? null
  const recoveryLiquid = requireNode(gltfScene, 'LIQ_V401_ENZYME')
  const finishedLiquid = requireNode(gltfScene, 'LIQ_V501_FINISHED_OIL')

  const reactorLiquidMat =
    getFirstStandardMaterial(reactorLiquid) ?? mats.amberEmulsion.clone()

  // Bind dynamic rotating shafts
  const premixShaft = requireNode(gltfScene, 'MOV_V102_AGITATOR_SHAFT')
  const reactorCenterShaft = requireNode(gltfScene, 'MOV_R201_CENTER_AGITATOR')
  const reactorLeftHomog = requireNode(gltfScene, 'MOV_R201_HOMOG_L')
  const reactorRightHomog = requireNode(gltfScene, 'MOV_R201_HOMOG_R')
  const recoveryShaft = requireNode(gltfScene, 'MOV_V401_AGITATOR_SHAFT')

  // Bind PSV-01 liftable disc & relief steam particle cloud
  const psvDisc = reactorRoot.getObjectByName('MOV_R201_PSV01_DISC') ?? null
  const psvDiscBaseY = psvDisc ? psvDisc.position.y : 0
  const psvCloud = createPsvParticleCloud(reactorRoot)

  // Staggered R-201 exploded disassembly choreography:
  // 0%->45% JACKET_CUT120_R201 (+Z 1.15m), 18%->72% SHELL_CUT120_R201 (+Z 0.90m), 32%->100% EXPLODE_TOP_R201 (+Y 0.80m)
  const explodeSpecs: {
    name: string
    fallbackOffset: [number, number, number]
    windowStart: number
    windowEnd: number
  }[] = [
    { name: 'JACKET_CUT120_R201', fallbackOffset: [0, 0, 1.15], windowStart: 0.0, windowEnd: 0.45 },
    { name: 'SHELL_CUT120_R201', fallbackOffset: [0, 0, 0.9], windowStart: 0.18, windowEnd: 0.72 },
    { name: 'EXPLODE_TOP_R201', fallbackOffset: [0, 0.8, 0], windowStart: 0.32, windowEnd: 1.0 },
  ]
  const explodeParts: ExplodePartHandle[] = []
  for (const spec of explodeSpecs) {
    const node = reactorRoot.getObjectByName(spec.name)
    if (!node) continue
    const rawOffset = (node.userData as SceneNodeUserData)?.explodeOffset
    const offsetArr =
      Array.isArray(rawOffset) && rawOffset.length === 3 ? rawOffset : spec.fallbackOffset
    explodeParts.push({
      nodeName: spec.name,
      node,
      basePos: node.position.clone(),
      offset: new THREE.Vector3(offsetArr[0], offsetArr[1], offsetArr[2]),
      windowStart: spec.windowStart,
      windowEnd: spec.windowEnd,
    })
  }

  const explodeGuideBundle = createExplodeGuideLines(reactorRoot)

  let nodeCount = 0
  gltfScene.traverse(() => {
    nodeCount++
  })

  scene.add(rootGroup)

  return {
    nodeCount,
    rig: {
      source: 'glb',
      rootGroup,
      skidRoot,
      equipments,
      rawOilLiquid,
      premixLiquid,
      premixShaft,
      condenserLiquid,
      reactorLiquid,
      reactorLiquidMat,
      reactorCenterShaft,
      reactorLeftHomog,
      reactorRightHomog,
      reactorJacketMats,
      psvDisc,
      psvDiscBaseY,
      psvParticles: psvCloud.points,
      psvParticleBasePositions: psvCloud.basePositions,
      settler1Oil,
      settler1Enzyme,
      settler1Interface,
      settler2Oil,
      settler2Enzyme,
      settler2Interface,
      recoveryLiquid,
      recoveryShaft,
      finishedLiquid,
      explodeParts,
      explodeGuides: explodeGuideBundle.lines,
      explodeGuidesMat: explodeGuideBundle.mat,
      dispose: () => {
        scene.remove(rootGroup)
        disposeObjectSubtree(rootGroup)
      },
    },
  }
}

// =============================================================================
// Procedural Geometry Fallback (with full R01/R03 cutaway, explode & layer tags)
// =============================================================================

function tagProceduralPart(
  obj: THREE.Object3D,
  equipmentId: EquipmentId,
  layer: SemanticLayerKey | null,
  subpartLabel: string,
  tagId?: string,
): void {
  const data: SceneNodeUserData = {
    equipmentId,
    layer,
    subpartLabel,
    ...(tagId ? { tagId } : {}),
  }
  obj.userData = { ...obj.userData, ...data }
  if (layer !== null) {
    obj.traverse((child) => {
      if (child === obj) return
      child.userData = { ...child.userData, ...data }
    })
  }
}

function addProceduralLegs(
  parent: THREE.Group,
  radius: number,
  height: number,
  mat: THREE.Material,
  equipmentId: EquipmentId,
  code: string,
  count = 4,
): void {
  const legsGroup = new THREE.Group()
  legsGroup.name = `LEGS_${code.replace('-', '')}`
  const legGeo = new THREE.CylinderGeometry(0.055, 0.055, height, 10)
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + Math.PI / 4
    const leg = new THREE.Mesh(legGeo, mat)
    leg.position.set(Math.cos(angle) * radius, height / 2, Math.sin(angle) * radius)
    leg.castShadow = true
    legsGroup.add(leg)
  }
  tagProceduralPart(legsGroup, equipmentId, 'shell', `${code} 落地支腿`)
  parent.add(legsGroup)
}

function addProceduralTopMotor(
  parent: THREE.Group,
  name: string,
  x: number,
  y: number,
  z: number,
  scale: number,
  mats: SharedMaterials,
  equipmentId: EquipmentId,
  label: string,
  isHighShear = false,
  tagId?: string,
): THREE.Group {
  const motorGroup = new THREE.Group()
  motorGroup.name = name
  motorGroup.position.set(x, y, z)

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14 * scale, 0.17 * scale, 0.16 * scale, 16),
    mats.steelDark,
  )
  base.position.y = 0.08 * scale
  motorGroup.add(base)

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16 * scale, 0.16 * scale, 0.44 * scale, 18),
    isHighShear ? mats.motorBlue : mats.motorHousing,
  )
  body.position.y = 0.38 * scale
  body.castShadow = true
  motorGroup.add(body)

  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(0.16 * scale, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    isHighShear ? mats.motorBlue : mats.motorHousing,
  )
  cap.position.y = 0.6 * scale
  motorGroup.add(cap)

  tagProceduralPart(motorGroup, equipmentId, 'instruments', label, tagId)
  parent.add(motorGroup)
  return motorGroup
}

function addSplitShell(
  parent: THREE.Group,
  slug: string,
  prefix: 'SHELL' | 'JACKET',
  radius: number,
  height: number,
  centerY: number,
  mat: THREE.Material,
  equipmentId: EquipmentId,
  code: string,
  layer: 'shell' | 'jacket',
  tagId?: string,
): { back: THREE.Mesh; cut120: THREE.Mesh } {
  const cutAngle = (2 * Math.PI) / 3
  const cut120 = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, height, 20, 1, true, -cutAngle / 2, cutAngle),
    mat,
  )
  cut120.name = `${prefix}_CUT120_${slug}`
  cut120.position.y = centerY
  cut120.castShadow = true
  tagProceduralPart(
    cut120,
    equipmentId,
    layer,
    `${code} 前120°可拆${layer === 'jacket' ? '夹套' : '半壳'}`,
    tagId,
  )
  parent.add(cut120)

  const back = new THREE.Mesh(
    new THREE.CylinderGeometry(
      radius,
      radius,
      height,
      32,
      1,
      true,
      cutAngle / 2,
      Math.PI * 2 - cutAngle,
    ),
    mat,
  )
  back.name = `${prefix}_BACK_${slug}`
  back.position.y = centerY
  back.castShadow = true
  tagProceduralPart(
    back,
    equipmentId,
    layer,
    `${code} 后240°固定${layer === 'jacket' ? '夹套' : '筒体'}`,
    tagId,
  )
  parent.add(back)
  return { back, cut120 }
}

/**
 * Procedural geometry fallback builder preserving identical 4-mode disassembly,
 * 6 semantic layers, neutral EXPLODE_TOP_R201 protection, and dynamic bindings.
 */
export function buildPilotPlantVessels(
  scene: THREE.Scene,
  mats: SharedMaterials,
): PlantRigHandles {
  const rootGroup = new THREE.Group()
  rootGroup.name = 'PILOT_PLANT_PROCEDURAL_ROOT'
  const skidRoot = buildProceduralSkidAndMezzanine(rootGroup, mats)

  const sharedMatSet = new Set<THREE.Material>([
    mats.steelBody,
    mats.steelDark,
    mats.steelFlange,
    mats.galvanizedSteel,
    mats.valveBody,
    mats.handwheelRed,
    mats.handwheelBlue,
    mats.motorBlue,
    mats.motorHousing,
    mats.glassSight,
    mats.meterHousing,
    mats.meterGlass,
    mats.goldOil,
    mats.amberEmulsion,
    mats.emulsionInterface,
    mats.enzymePhase,
    mats.waterCondensate,
    mats.valveAccent,
    mats.probeRed,
    mats.skidFrame,
  ])

  const unitGroups = {} as Record<EquipmentId, THREE.Group>

  // 1. V-101 RAW_OIL_TANK
  const rawGroup = new THREE.Group()
  rawGroup.name = 'UNIT_V101__RAW_OIL_TANK'
  rawGroup.position.set(-9.5, 0.14, 0.2)
  const rawShellMat = createCutawayMaterial(0xe5eaf2)
  addSplitShell(rawGroup, 'V101', 'SHELL', 0.75, 1.9, 1.65, rawShellMat, 'RAW_OIL_TANK', 'V-101', 'shell')
  const rawTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.75, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2),
    mats.steelFlange,
  )
  rawTop.name = 'HEAD_TOP_V101'
  rawTop.scale.y = 0.35
  rawTop.position.y = 2.6
  tagProceduralPart(rawTop, 'RAW_OIL_TANK', 'shell', 'V-101 椭圆顶封头')
  rawGroup.add(rawTop)
  const rawCone = new THREE.Mesh(new THREE.ConeGeometry(0.75, 0.45, 28), mats.steelFlange)
  rawCone.name = 'CONE_BOTTOM_V101'
  rawCone.rotation.x = Math.PI
  rawCone.position.y = 0.48
  tagProceduralPart(rawCone, 'RAW_OIL_TANK', 'shell', 'V-101 锥底')
  rawGroup.add(rawCone)
  const rawOilLiquid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.68, 1.75, 28),
    mats.goldOil.clone(),
  )
  rawOilLiquid.name = 'LIQ_V101_RAW_OIL'
  rawOilLiquid.position.y = 1.595
  tagProceduralPart(rawOilLiquid, 'RAW_OIL_TANK', 'liquid', 'V-101 原料油液柱', 'LI-01')
  rawGroup.add(rawOilLiquid)
  const rawSight = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.5, 0.08), mats.glassSight)
  rawSight.name = 'SIGHT_V101_LI01'
  rawSight.position.set(0, 1.65, 0.75)
  tagProceduralPart(rawSight, 'RAW_OIL_TANK', 'instruments', 'V-101 磁翻板液位视镜', 'LI-01')
  rawGroup.add(rawSight)
  addProceduralLegs(rawGroup, 0.65, 0.9, mats.steelDark, 'RAW_OIL_TANK', 'V-101')
  rootGroup.add(rawGroup)
  unitGroups.RAW_OIL_TANK = rawGroup

  // 2. V-102 PREMIX_TANK
  const premixGroup = new THREE.Group()
  premixGroup.name = 'UNIT_V102__PREMIX_TANK'
  premixGroup.position.set(-7.2, 0.14, 0.2)
  const premixShellMat = createCutawayMaterial(0xe5eaf2)
  addSplitShell(premixGroup, 'V102', 'SHELL', 0.66, 1.65, 1.55, premixShellMat, 'PREMIX_TANK', 'V-102', 'shell')
  const premixTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.66, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    mats.steelFlange,
  )
  premixTop.name = 'HEAD_TOP_V102'
  premixTop.scale.y = 0.35
  premixTop.position.y = 2.37
  tagProceduralPart(premixTop, 'PREMIX_TANK', 'shell', 'V-102 椭圆顶封头')
  premixGroup.add(premixTop)
  const premixCone = new THREE.Mesh(new THREE.ConeGeometry(0.66, 0.4, 24), mats.steelFlange)
  premixCone.name = 'CONE_BOTTOM_V102'
  premixCone.rotation.x = Math.PI
  premixCone.position.y = 0.53
  tagProceduralPart(premixCone, 'PREMIX_TANK', 'shell', 'V-102 锥底')
  premixGroup.add(premixCone)
  const premixLiquid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.59, 0.59, 1.5, 24),
    mats.amberEmulsion.clone(),
  )
  premixLiquid.name = 'LIQ_V102_PREMIX'
  premixLiquid.position.y = 1.5
  tagProceduralPart(premixLiquid, 'PREMIX_TANK', 'liquid', 'V-102 甘油-酶预混液', 'LI-02')
  premixGroup.add(premixLiquid)
  const premixShaft = new THREE.Group()
  premixShaft.name = 'MOV_V102_AGITATOR_SHAFT'
  premixShaft.position.set(0, 1.55, 0)
  premixShaft.add(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.55, 12), mats.steelDark))
  const pmBlade = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.04), mats.steelFlange)
  pmBlade.position.y = -0.55
  premixShaft.add(pmBlade)
  tagProceduralPart(premixShaft, 'PREMIX_TANK', 'internals', 'V-102 顶置搅拌轴系')
  premixGroup.add(premixShaft)
  addProceduralTopMotor(premixGroup, 'MOTOR_V102_TOP', 0, 2.55, 0, 0.9, mats, 'PREMIX_TANK', 'V-102 搅拌电机')
  addProceduralLegs(premixGroup, 0.56, 0.85, mats.steelDark, 'PREMIX_TANK', 'V-102')
  rootGroup.add(premixGroup)
  unitGroups.PREMIX_TANK = premixGroup

  // 3. VC-101 VACUUM_CONDENSER
  const vacGroup = new THREE.Group()
  vacGroup.name = 'UNIT_VC101__VACUUM_CONDENSER'
  vacGroup.position.set(-3.1, 3.31, -2.1)
  const vacShellMat = createCutawayMaterial(0xdbeafe)
  const condHolder = new THREE.Group()
  condHolder.position.set(-1.1, 0, 0)
  addSplitShell(
    condHolder,
    'VC101_COND',
    'SHELL',
    0.45,
    1.35,
    0.95,
    vacShellMat,
    'VACUUM_CONDENSER',
    'VC-101',
    'shell',
  )
  vacGroup.add(condHolder)
  const condCap = new THREE.Mesh(new THREE.CylinderGeometry(0.49, 0.49, 0.1, 24), mats.steelDark)
  condCap.name = 'CAP_VC101_COND'
  condCap.position.set(-1.1, 1.65, 0)
  tagProceduralPart(condCap, 'VACUUM_CONDENSER', 'shell', 'VC-101 冷凝罐顶盖')
  vacGroup.add(condCap)
  const condenserLiquid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.39, 0.39, 1.15, 24),
    mats.waterCondensate.clone(),
  )
  condenserLiquid.name = 'LIQ_VC101_CONDENSATE'
  condenserLiquid.position.set(-1.1, 0.875, 0)
  tagProceduralPart(condenserLiquid, 'VACUUM_CONDENSER', 'liquid', 'VC-101 冷凝捕集水柱', 'LI-04')
  vacGroup.add(condenserLiquid)
  const pumpCabinet = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.95, 0.95), mats.steelBody)
  pumpCabinet.name = 'CABINET_VC101_PUMP'
  pumpCabinet.position.set(1.0, 0.52, 0)
  pumpCabinet.castShadow = true
  tagProceduralPart(pumpCabinet, 'VACUUM_CONDENSER', 'shell', 'VC-101 真空泵组机柜')
  vacGroup.add(pumpCabinet)
  const pumpMotor = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.72, 20), mats.motorBlue)
  pumpMotor.name = 'MOTOR_VC101_PUMP'
  pumpMotor.rotation.z = Math.PI / 2
  pumpMotor.position.set(1.0, 1.22, 0)
  pumpMotor.castShadow = true
  tagProceduralPart(pumpMotor, 'VACUUM_CONDENSER', 'shell', 'VC-101 真空泵电机', 'PIC-01')
  vacGroup.add(pumpMotor)
  rootGroup.add(vacGroup)
  unitGroups.VACUUM_CONDENSER = vacGroup

  // 4. R-201 REACTOR_100L (Three-Motor Reactor with neutral EXPLODE_TOP_R201)
  const reactorGroup = new THREE.Group()
  reactorGroup.name = 'UNIT_R201__REACTOR_100L'
  reactorGroup.position.set(-3.4, 0.14, 0.2)

  const reactorShellMat = createCutawayMaterial(0xe8eef5)
  const reactorJacketMat = createCutawayMaterial(0xcbd5e1)
  const { cut120: rShellCut120 } = addSplitShell(
    reactorGroup,
    'R201',
    'SHELL',
    1.18,
    2.3,
    1.9,
    reactorShellMat,
    'REACTOR_100L',
    'R-201',
    'shell',
  )
  const { cut120: rJacketCut120 } = addSplitShell(
    reactorGroup,
    'R201',
    'JACKET',
    1.3,
    1.65,
    1.62,
    reactorJacketMat,
    'REACTOR_100L',
    'R-201',
    'jacket',
    'TIC-01',
  )

  const rBottomDish = new THREE.Mesh(
    new THREE.SphereGeometry(1.22, 36, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    mats.steelFlange,
  )
  rBottomDish.name = 'HEAD_BOTTOM_R201'
  rBottomDish.scale.y = 0.32
  rBottomDish.position.y = 0.78
  tagProceduralPart(rBottomDish, 'REACTOR_100L', 'shell', 'R-201 椭圆底封头')
  reactorGroup.add(rBottomDish)

  // Neutral container EXPLODE_TOP_R201 (layer = null!)
  const explodeTop = new THREE.Group()
  explodeTop.name = 'EXPLODE_TOP_R201'
  explodeTop.userData = {
    equipmentId: 'REACTOR_100L',
    layer: null,
    explodeOffset: [0, 0.8, 0],
    subpartLabel: 'R-201 顶盖与三电机爆炸上提组',
  } satisfies SceneNodeUserData
  const rFlange = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.36, 0.14, 40), mats.steelDark)
  rFlange.name = 'FLANGE_TOP_R201'
  rFlange.position.y = 3.06
  tagProceduralPart(rFlange, 'REACTOR_100L', 'shell', 'R-201 顶盖主螺栓法兰')
  explodeTop.add(rFlange)
  const rTopDome = new THREE.Mesh(
    new THREE.SphereGeometry(1.22, 36, 16, 0, Math.PI * 2, 0, Math.PI / 2),
    mats.steelFlange,
  )
  rTopDome.name = 'HEAD_TOP_R201'
  rTopDome.scale.y = 0.3
  rTopDome.position.y = 3.12
  tagProceduralPart(rTopDome, 'REACTOR_100L', 'shell', 'R-201 椭圆顶盖封头')
  explodeTop.add(rTopDome)
  addProceduralTopMotor(
    explodeTop,
    'MOTOR_R201_CENTER',
    0,
    3.45,
    0,
    1.32,
    mats,
    'REACTOR_100L',
    'R-201 中轴低速减速电机',
    false,
    'SI-01A',
  )
  addProceduralTopMotor(
    explodeTop,
    'MOTOR_R201_HOMOG_L',
    -0.64,
    3.35,
    0,
    0.96,
    mats,
    'REACTOR_100L',
    'R-201 左侧高速剪切均质电机',
    true,
    'SI-01',
  )
  addProceduralTopMotor(
    explodeTop,
    'MOTOR_R201_HOMOG_R',
    0.64,
    3.35,
    0,
    0.96,
    mats,
    'REACTOR_100L',
    'R-201 右侧高速剪切均质电机',
    true,
    'SI-01',
  )
  reactorGroup.add(explodeTop)

  const reactorLiquidMat = mats.amberEmulsion.clone()
  const reactorLiquid = new THREE.Mesh(
    new THREE.CylinderGeometry(1.06, 1.06, 2.05, 36),
    reactorLiquidMat,
  )
  reactorLiquid.name = 'LIQ_R201_EMULSION'
  reactorLiquid.position.y = 1.845
  tagProceduralPart(reactorLiquid, 'REACTOR_100L', 'liquid', 'R-201 釜内乳化反应液', 'LI-03')
  reactorGroup.add(reactorLiquid)

  const reactorCenterShaft = new THREE.Group()
  reactorCenterShaft.name = 'MOV_R201_CENTER_AGITATOR'
  reactorCenterShaft.position.set(0, 1.9, 0)
  reactorCenterShaft.add(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.25, 16), mats.steelDark))
  const cPaddle1 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.22, 0.05), mats.steelFlange)
  cPaddle1.position.y = -0.68
  reactorCenterShaft.add(cPaddle1)
  const cPaddle2 = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.16, 0.05), mats.steelFlange)
  cPaddle2.position.y = -0.1
  cPaddle2.rotation.y = Math.PI / 2
  reactorCenterShaft.add(cPaddle2)
  tagProceduralPart(reactorCenterShaft, 'REACTOR_100L', 'internals', 'R-201 中轴机械搅拌桨', 'SI-01A')
  reactorGroup.add(reactorCenterShaft)

  const buildHomogenizer = (name: string, xOffset: number, label: string): THREE.Group => {
    const hGroup = new THREE.Group()
    hGroup.name = name
    hGroup.position.set(xOffset, 1.9, 0)
    hGroup.add(new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 2.0, 12), mats.steelDark))
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.34, 12), mats.motorBlue)
    head.position.y = -0.78
    hGroup.add(head)
    const fin1 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.03), mats.steelFlange)
    fin1.position.y = -0.78
    hGroup.add(fin1)
    const fin2 = fin1.clone()
    fin2.rotation.y = Math.PI / 2
    hGroup.add(fin2)
    tagProceduralPart(hGroup, 'REACTOR_100L', 'internals', label, 'SI-01')
    return hGroup
  }
  const reactorLeftHomog = buildHomogenizer('MOV_R201_HOMOG_L', -0.64, 'R-201 左侧高剪切定转子')
  const reactorRightHomog = buildHomogenizer('MOV_R201_HOMOG_R', 0.64, 'R-201 右侧高剪切定转子')
  reactorGroup.add(reactorLeftHomog, reactorRightHomog)

  const probeSpecs: [string, [number, number, number], string, string][] = [
    ['PROBE_R201_AI01', [1.34, 1.9, 0.25], '在线酸价探头 AI-01', 'AI-01'],
    ['PROBE_R201_AI02', [1.34, 1.45, 0.25], '过氧化值探头 AI-02', 'AI-02'],
    ['PROBE_R201_AI03', [-1.34, 1.5, 0.25], '在线 pH 探头 AI-03', 'AI-03'],
  ]
  for (const [name, pos, label, tagId] of probeSpecs) {
    const probe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.34, 12), mats.probeRed)
    probe.name = name
    probe.rotation.z = Math.PI / 2
    probe.position.set(pos[0], pos[1], pos[2])
    tagProceduralPart(probe, 'REACTOR_100L', 'instruments', label, tagId)
    reactorGroup.add(probe)
  }

  const psvNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.42, 12), mats.probeRed)
  psvNozzle.name = 'VALVE_R201_PSV01'
  psvNozzle.position.set(1.02, 3.42, 0.25)
  tagProceduralPart(psvNozzle, 'REACTOR_100L', 'instruments', 'PSV-01 弹簧安全阀', 'PSV-01')
  reactorGroup.add(psvNozzle)

  const psvDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 12), mats.steelFlange)
  psvDisc.name = 'MOV_R201_PSV01_DISC'
  psvDisc.position.set(1.02, 3.54, 0.25)
  tagProceduralPart(psvDisc, 'REACTOR_100L', 'instruments', 'PSV-01 可抬升泄压阀芯', 'PSV-01')
  reactorGroup.add(psvDisc)

  const psvCloud = createPsvParticleCloud(reactorGroup)
  const explodeGuideBundle = createExplodeGuideLines(reactorGroup)
  addProceduralLegs(reactorGroup, 1.05, 0.9, mats.steelDark, 'REACTOR_100L', 'R-201')
  rootGroup.add(reactorGroup)
  unitGroups.REACTOR_100L = reactorGroup

  // 5 & 6. S-301 & S-302 SETTLERS
  const buildSettler = (
    id: 'SETTLER_1' | 'SETTLER_2',
    code: string,
    slug: string,
    lgTag: string,
    xPos: number,
  ) => {
    const group = new THREE.Group()
    group.name = `UNIT_${slug}__${id}`
    group.position.set(xPos, 0.14, 0.2)
    const shellMat = createCutawayMaterial(0xe6ebf2)
    addSplitShell(group, slug, 'SHELL', 0.84, 2.25, 2.02, shellMat, id, code, 'shell')
    const topDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.84, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      mats.steelFlange,
    )
    topDome.name = `HEAD_TOP_${slug}`
    topDome.scale.y = 0.32
    topDome.position.y = 3.14
    tagProceduralPart(topDome, id, 'shell', `${code} 椭圆顶封头`)
    group.add(topDome)
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.84, 0.82, 32), mats.steelFlange)
    cone.name = `CONE_BOTTOM_${slug}`
    cone.rotation.x = Math.PI
    cone.position.y = 0.49
    tagProceduralPart(cone, id, 'shell', `${code} 锥底排酶封头`)
    group.add(cone)
    const sightGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.85, 2.1, 16, 1, true, -0.33, 0.66),
      mats.glassSight,
    )
    sightGlass.name = `SIGHT_GLASS_${slug}_${lgTag.replace('-', '')}`
    sightGlass.position.y = 2.02
    tagProceduralPart(sightGlass, id, 'instruments', `${code} 硼硅观察视镜 ${lgTag}`, lgTag)
    group.add(sightGlass)
    const enzyme = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75, 0.75, 1.0, 28),
      mats.enzymePhase.clone(),
    )
    enzyme.name = `LIQ_${slug}_ENZYME`
    enzyme.position.y = 1.42
    tagProceduralPart(enzyme, id, 'liquid', `${code} 下层甘油-酶相`, id === 'SETTLER_1' ? 'LI-05' : 'LI-06')
    group.add(enzyme)
    const oil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75, 0.75, 1.0, 28),
      mats.goldOil.clone(),
    )
    oil.name = `LIQ_${slug}_OIL`
    oil.position.y = 2.42
    tagProceduralPart(oil, id, 'liquid', `${code} 上层脱酸油相`, lgTag)
    group.add(oil)
    const iface = new THREE.Mesh(
      new THREE.CylinderGeometry(0.755, 0.755, 0.025, 28),
      mats.emulsionInterface.clone(),
    )
    iface.name = `LIQ_${slug}_INTERFACE`
    iface.position.y = 1.92
    tagProceduralPart(iface, id, 'liquid', `${code} 油-酶分相界面层`, lgTag)
    group.add(iface)
    addProceduralLegs(group, 0.74, 0.95, mats.steelDark, id, code)
    rootGroup.add(group)
    unitGroups[id] = group
    return { oil, enzyme, iface }
  }

  const s1 = buildSettler('SETTLER_1', 'S-301', 'S301', 'LG-01', 0.6)
  const s2 = buildSettler('SETTLER_2', 'S-302', 'S302', 'LG-02', 3.8)

  // 7. V-401 RECOVERY_TANK
  const recGroup = new THREE.Group()
  recGroup.name = 'UNIT_V401__RECOVERY_TANK'
  recGroup.position.set(6.8, 0.14, 0.2)
  const recShellMat = createCutawayMaterial(0xe6ebf2)
  addSplitShell(recGroup, 'V401', 'SHELL', 0.68, 1.75, 1.65, recShellMat, 'RECOVERY_TANK', 'V-401', 'shell')
  const recTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.68, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    mats.steelFlange,
  )
  recTop.name = 'HEAD_TOP_V401'
  recTop.scale.y = 0.34
  recTop.position.y = 2.52
  tagProceduralPart(recTop, 'RECOVERY_TANK', 'shell', 'V-401 椭圆顶封头')
  recGroup.add(recTop)
  const recBottom = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.38, 24), mats.steelFlange)
  recBottom.name = 'CONE_BOTTOM_V401'
  recBottom.rotation.x = Math.PI
  recBottom.position.y = 0.59
  tagProceduralPart(recBottom, 'RECOVERY_TANK', 'shell', 'V-401 锥底')
  recGroup.add(recBottom)
  const recoveryLiquid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.61, 0.61, 1.55, 24),
    mats.enzymePhase.clone(),
  )
  recoveryLiquid.name = 'LIQ_V401_ENZYME'
  recoveryLiquid.position.y = 1.575
  tagProceduralPart(recoveryLiquid, 'RECOVERY_TANK', 'liquid', 'V-401 回收甘油-酶液', 'LI-07')
  recGroup.add(recoveryLiquid)
  const recoveryShaft = new THREE.Group()
  recoveryShaft.name = 'MOV_V401_AGITATOR_SHAFT'
  recoveryShaft.position.set(0, 1.65, 0)
  recoveryShaft.add(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 12), mats.steelDark))
  const recBlade = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.14, 0.04), mats.steelFlange)
  recBlade.position.y = -0.58
  recoveryShaft.add(recBlade)
  tagProceduralPart(recoveryShaft, 'RECOVERY_TANK', 'internals', 'V-401 回收搅拌轴系')
  recGroup.add(recoveryShaft)
  addProceduralTopMotor(recGroup, 'MOTOR_V401_TOP', 0, 2.7, 0, 0.92, mats, 'RECOVERY_TANK', 'V-401 搅拌电机', true)
  addProceduralLegs(recGroup, 0.6, 0.85, mats.steelDark, 'RECOVERY_TANK', 'V-401')
  rootGroup.add(recGroup)
  unitGroups.RECOVERY_TANK = recGroup

  // 8. V-501 FINISHED_TANK
  const finGroup = new THREE.Group()
  finGroup.name = 'UNIT_V501__FINISHED_TANK'
  finGroup.position.set(9.8, 0.14, 0.2)
  const finShellMat = createCutawayMaterial(0xe6ebf2)
  addSplitShell(finGroup, 'V501', 'SHELL', 0.88, 2.35, 2.1, finShellMat, 'FINISHED_TANK', 'V-501', 'shell')
  const finTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.88, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    mats.steelFlange,
  )
  finTop.name = 'HEAD_TOP_V501'
  finTop.scale.y = 0.3
  finTop.position.y = 3.27
  tagProceduralPart(finTop, 'FINISHED_TANK', 'shell', 'V-501 椭圆顶封头')
  finGroup.add(finTop)
  const finCone = new THREE.Mesh(new THREE.ConeGeometry(0.88, 0.82, 32), mats.steelFlange)
  finCone.name = 'CONE_BOTTOM_V501'
  finCone.rotation.x = Math.PI
  finCone.position.y = 0.52
  tagProceduralPart(finCone, 'FINISHED_TANK', 'shell', 'V-501 锥底')
  finGroup.add(finCone)
  const finishedLiquid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.8, 0.8, 2.1, 32),
    mats.goldOil.clone(),
  )
  finishedLiquid.name = 'LIQ_V501_FINISHED_OIL'
  finishedLiquid.position.y = 2.01
  tagProceduralPart(finishedLiquid, 'FINISHED_TANK', 'liquid', 'V-501 成品油液柱', 'LI-08')
  finGroup.add(finishedLiquid)
  const samplePort = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 12), mats.probeRed)
  samplePort.name = 'SAMPLE_PORT_V501_S02'
  samplePort.rotation.z = Math.PI / 2
  samplePort.position.set(0.95, 1.4, 0.15)
  tagProceduralPart(samplePort, 'FINISHED_TANK', 'instruments', 'V-501 终检取样口 S-02', 'S-02')
  finGroup.add(samplePort)
  addProceduralLegs(finGroup, 0.78, 0.95, mats.steelDark, 'FINISHED_TANK', 'V-501')
  rootGroup.add(finGroup)
  unitGroups.FINISHED_TANK = finGroup

  const equipments = {} as Record<EquipmentId, EquipmentHandle>
  for (const binding of UNIT_BINDINGS) {
    const unitRoot = unitGroups[binding.id]
    const indexed = normalizeAndIndexUnitTree(unitRoot, binding.id, mats)
    const ring = addSelectionRing(unitRoot, binding.ringRadius, binding.ringYOffset ?? 0.04)
    equipments[binding.id] = {
      id: binding.id,
      code: binding.code,
      group: unitRoot,
      selectionRing: ring.mesh,
      selectionRingMat: ring.mat,
      cut120ShellNodes: indexed.cut120ShellNodes,
      cut120JacketNodes: indexed.cut120JacketNodes,
      cut120AnimatedParts: indexed.cut120AnimatedParts,
      leafMeshesByLayer: indexed.leafMeshesByLayer,
      neutralContainers: indexed.neutralContainers,
      liquidMaterials: indexed.liquidMaterials,
      liquidBaseVisuals: indexed.liquidBaseVisuals,
      jacketMaterials: binding.id === 'REACTOR_100L' ? [reactorJacketMat] : [],
    }
  }

  scene.add(rootGroup)

  return {
    source: 'procedural-fallback',
    rootGroup,
    skidRoot,
    equipments,
    rawOilLiquid,
    premixLiquid,
    premixShaft,
    condenserLiquid,
    reactorLiquid,
    reactorLiquidMat,
    reactorCenterShaft,
    reactorLeftHomog,
    reactorRightHomog,
    reactorJacketMats: [reactorJacketMat],
    psvDisc,
    psvDiscBaseY: psvDisc.position.y,
    psvParticles: psvCloud.points,
    psvParticleBasePositions: psvCloud.basePositions,
    settler1Oil: s1.oil,
    settler1Enzyme: s1.enzyme,
    settler1Interface: s1.iface,
    settler2Oil: s2.oil,
    settler2Enzyme: s2.enzyme,
    settler2Interface: s2.iface,
    recoveryLiquid,
    recoveryShaft,
    finishedLiquid,
    explodeParts: [
      {
        nodeName: 'JACKET_CUT120_R201',
        node: rJacketCut120,
        basePos: rJacketCut120.position.clone(),
        offset: new THREE.Vector3(0, 0, 1.15),
        windowStart: 0.0,
        windowEnd: 0.45,
      },
      {
        nodeName: 'SHELL_CUT120_R201',
        node: rShellCut120,
        basePos: rShellCut120.position.clone(),
        offset: new THREE.Vector3(0, 0, 0.9),
        windowStart: 0.18,
        windowEnd: 0.72,
      },
      {
        nodeName: 'EXPLODE_TOP_R201',
        node: explodeTop,
        basePos: explodeTop.position.clone(),
        offset: new THREE.Vector3(0, 0.8, 0),
        windowStart: 0.32,
        windowEnd: 1.0,
      },
    ],
    explodeGuides: explodeGuideBundle.lines,
    explodeGuidesMat: explodeGuideBundle.mat,
    dispose: () => {
      scene.remove(rootGroup)
      disposeObjectSubtree(rootGroup, sharedMatSet)
    },
  }
}

/**
 * Loads the Blender-authored offline Draco GLB (/models/reactor_pilot_100l.glb using /draco/),
 * binds all 8 units and dynamic handles, and falls back gracefully to procedural geometry
 * with an explicit diagnostic callback if the GLB or Draco decoder is unavailable.
 */
export async function loadPilotPlantVessels(
  scene: THREE.Scene,
  mats: SharedMaterials,
  options: LoadPilotPlantOptions = {},
): Promise<PlantRigHandles> {
  const glbUrl = options.glbUrl ?? './models/reactor_pilot_100l.glb'
  const dracoPath = options.dracoPath ?? './draco/'

  if (options.forceProceduralFallback) {
    options.onLoadState?.({
      source: 'procedural-fallback',
      url: glbUrl,
      error: '已启用程序化回退开关（forceProceduralFallback=true）',
    })
    return buildPilotPlantVessels(scene, mats)
  }

  options.onLoadState?.({
    source: 'loading',
    url: glbUrl,
  })

  const dracoLoader = new DRACOLoader()
  dracoLoader.setDecoderPath(dracoPath)
  const gltfLoader = new GLTFLoader()
  gltfLoader.setDRACOLoader(dracoLoader)

  try {
    const gltf = await gltfLoader.loadAsync(glbUrl)
    const { rig, nodeCount } = assembleRigFromGlb(scene, gltf.scene, mats)
    options.onLoadState?.({
      source: 'glb',
      url: glbUrl,
      nodeCount,
    })
    return rig
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    const detail = `GLB 模型加载或离线 Draco 解码失败 (${glbUrl}, decoder=${dracoPath}): ${rawMsg}`
    console.warn(`[vessels] ${detail}；已回退至基础程序化几何。`)
    options.onLoadState?.({
      source: 'procedural-fallback',
      url: glbUrl,
      error: detail,
    })
    return buildPilotPlantVessels(scene, mats)
  } finally {
    dracoLoader.dispose()
  }
}
