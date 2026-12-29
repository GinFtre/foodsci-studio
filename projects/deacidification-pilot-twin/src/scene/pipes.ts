import * as THREE from 'three'
import type { ControlTagId, EquipmentId, PipeFlows, PlantSnapshot } from '@/core/tags'
import portsContractJson from '../../docs/prompts/contracts/ports.json'
import {
  createFlowTexture,
  createIdlePipeTexture,
  type SharedMaterials,
} from './materials'
import type { FlowHighlightMode, FlowKey, SceneNodeUserData, ThemeMode } from './types'

interface PortSpec {
  portId: string
  equipmentId: EquipmentId
  equipmentCode: string
  role: string
  medium: string
  from: string
  to: string
  xyz: [number, number, number]
  diameter: number
  normal: [number, number, number]
  flowKey: FlowKey | null
  description: string
}

interface TeeSpec {
  nodeId: string
  xyz: [number, number, number]
  flowKey: FlowKey
  connectedPorts: string[]
  description: string
}

interface InlineDeviceSpec {
  kind: 'pump' | 'control_valve' | 'switch_valve'
  id: string
  controlTag?: ControlTagId
  xyz: [number, number, number]
}

interface RackSupportSpec {
  x: number
  yTop: number
  z: number
}

interface RouteSpec {
  routeId: string
  flowKey: FlowKey
  medium: string
  palette: 'gold' | 'blue' | 'vacuum' | 'amber'
  diameter: number
  fromPort: string
  toPort: string
  waypoints: [number, number, number][]
  inlineDevices: InlineDeviceSpec[]
  rackSupports?: RackSupportSpec[]
  labelText: string
}

interface PortsContract {
  ports: PortSpec[]
  teesAndManifolds: TeeSpec[]
  routes: RouteSpec[]
}

const PORTS_CONTRACT = portsContractJson as unknown as PortsContract

interface PipePalette {
  base: string
  idle: string
  streak: string
  emissive: number
  pulseHex: number
}

const FLOW_PALETTES: Record<FlowKey, PipePalette> = {
  feedOil: { base: '#c88722', idle: '#9c681a', streak: '#fde68a', emissive: 0x92400e, pulseHex: 0xfbbf24 },
  vacuumExhaust: { base: '#64748b', idle: '#4c5b70', streak: '#e2e8f0', emissive: 0x334155, pulseHex: 0x94a3b8 },
  reactorOut: { base: '#1d6fa5', idle: '#1a5a85', streak: '#bae6fd', emissive: 0x0c4a6e, pulseHex: 0x38bdf8 },
  stage1Oil: { base: '#c88722', idle: '#9c681a', streak: '#fde68a', emissive: 0x92400e, pulseHex: 0xfbbf24 },
  stage2Oil: { base: '#d99326', idle: '#ad721b', streak: '#fef08a', emissive: 0x9a5b08, pulseHex: 0xfde047 },
  enzymeCollect: { base: '#155e75', idle: '#164d60', streak: '#a5f3fc', emissive: 0x0e4759, pulseHex: 0x22d3ee },
  enzymeRecycle: { base: '#1d6fa5', idle: '#1a5a85', streak: '#bae6fd', emissive: 0x0c4a6e, pulseHex: 0x38bdf8 },
  finishedFill: { base: '#d99326', idle: '#ad721b', streak: '#fef08a', emissive: 0x9a5b08, pulseHex: 0xfde047 },
  offspecReturn: { base: '#d97706', idle: '#525f70', streak: '#fed7aa', emissive: 0x9a3412, pulseHex: 0xf97316 },
}

const UP_VEC = new THREE.Vector3(0, 1, 0)
const _tmpPos = new THREE.Vector3()
const _tmpTan = new THREE.Vector3()
const _tmpQuat = new THREE.Quaternion()
const _tmpScale = new THREE.Vector3()
const _tmpMatrix = new THREE.Matrix4()
const _tmpColor = new THREE.Color()

interface PipeRouteRuntime {
  routeId: string
  flowKey: FlowKey
  labelText: string
  connectedEquipments: EquipmentId[]
  material: THREE.MeshStandardMaterial
  idleTexture: THREE.CanvasTexture
  activeTexture: THREE.CanvasTexture
  blockedTexture: THREE.CanvasTexture
  palette: PipePalette
  labelMaterial?: THREE.MeshBasicMaterial
  labelWorldPos?: THREE.Vector3
  // Pre-sampled uniform arc-length LUT for zero-allocation 3D luminous pulse capsules
  samples: THREE.Vector3[]
  tangents: THREE.Vector3[]
  length: number
  pipeRadius: number
  pulseStartIndex: number
  pulseCount: number
  pulsePhase: number
}

interface LinkedValveRuntime {
  id: string
  flowKey: FlowKey
  kind: 'control_valve' | 'switch_valve'
  controlTag: ControlTagId
  group: THREE.Group
  handwheel: THREE.Group
  indicatorMat: THREE.MeshStandardMaterial
  currentOpening: number
  baseDescription: string
}

interface LinkedPumpRuntime {
  id: string
  flowKey: FlowKey
  statusRingMat: THREE.MeshStandardMaterial
}

function assignUserData(obj: THREE.Object3D, data: SceneNodeUserData): void {
  obj.userData = { ...obj.userData, ...data }
  obj.traverse((child) => {
    child.userData = { ...child.userData, ...data }
  })
}

function isPlantSnapshot(value: PipeFlows | PlantSnapshot): value is PlantSnapshot {
  return 'tags' in value && 'flows' in value && 'controls' in value
}

/**
 * Builds a rounded-elbow CurvePath from orthogonal or polyline waypoints
 * while preserving exact port start/end coordinates and straight pipe runs.
 */
function buildFilletedPipePath(
  waypoints: [number, number, number][],
  pipeRadius: number,
): THREE.CurvePath<THREE.Vector3> {
  const pts = waypoints.map(([x, y, z]) => new THREE.Vector3(x, y, z))
  const path = new THREE.CurvePath<THREE.Vector3>()

  if (pts.length < 2) return path
  if (pts.length === 2) {
    path.add(new THREE.LineCurve3(pts[0], pts[1]))
    return path
  }

  let cursor = pts[0].clone()
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]
    const corner = pts[i]
    const next = pts[i + 1]

    const vIn = new THREE.Vector3().subVectors(corner, prev)
    const vOut = new THREE.Vector3().subVectors(next, corner)
    const lenIn = vIn.length()
    const lenOut = vOut.length()

    if (lenIn < 1e-4 || lenOut < 1e-4) continue

    const dirIn = vIn.clone().normalize()
    const dirOut = vOut.clone().normalize()
    const dot = dirIn.dot(dirOut)

    if (dot > 0.995) {
      path.add(new THREE.LineCurve3(cursor, corner.clone()))
      cursor = corner.clone()
      continue
    }

    const maxFillet = Math.min(pipeRadius * 2.5, 0.2, lenIn * 0.4, lenOut * 0.4)
    const elbowStart = corner.clone().addScaledVector(dirIn, -maxFillet)
    const elbowEnd = corner.clone().addScaledVector(dirOut, maxFillet)

    if (cursor.distanceTo(elbowStart) > 1e-4) {
      path.add(new THREE.LineCurve3(cursor, elbowStart))
    }
    path.add(new THREE.QuadraticBezierCurve3(elbowStart, corner.clone(), elbowEnd))
    cursor = elbowEnd
  }

  const last = pts[pts.length - 1]
  if (cursor.distanceTo(last) > 1e-4) {
    path.add(new THREE.LineCurve3(cursor, last))
  }

  return path
}

/**
 * Samples uniform-arc-length positions and smoothed unit tangents along a route curve.
 */
function sampleCurveLUT(
  curvePath: THREE.CurvePath<THREE.Vector3>,
  divisions: number,
): { samples: THREE.Vector3[]; tangents: THREE.Vector3[] } {
  const samples = curvePath.getSpacedPoints(divisions)
  const tangents: THREE.Vector3[] = []

  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)]
    const next = samples[Math.min(samples.length - 1, i + 1)]
    const tan = new THREE.Vector3().subVectors(next, prev)
    if (tan.lengthSq() < 1e-8) {
      tan.set(1, 0, 0)
    } else {
      tan.normalize()
    }
    tangents.push(tan)
  }

  return { samples, tangents }
}

/**
 * Evaluates position and tangent at normalized u in [0, 1] from pre-sampled LUT.
 */
function evaluateRouteLUT(
  route: PipeRouteRuntime,
  u: number,
  outPos: THREE.Vector3,
  outTan: THREE.Vector3,
): void {
  const count = route.samples.length - 1
  const scaled = Math.max(0, Math.min(1, u)) * count
  const idx = Math.min(count - 1, Math.floor(scaled))
  const frac = scaled - idx
  outPos.lerpVectors(route.samples[idx], route.samples[idx + 1], frac)
  outTan.lerpVectors(route.tangents[idx], route.tangents[idx + 1], frac).normalize()
}

/**
 * Finds the exact attachment point and unit tangent direction on the pipe centerline
 * closest to a target inline device coordinate so valves/pumps always sit coaxially on the pipe.
 */
function findSegmentAttachmentAt(
  waypoints: [number, number, number][],
  target: THREE.Vector3,
): { point: THREE.Vector3; tangent: THREE.Vector3 } {
  let bestDistSq = Infinity
  const bestPoint = target.clone()
  const bestDir = new THREE.Vector3(1, 0, 0)
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const closest = new THREE.Vector3()
  const line = new THREE.Line3()

  for (let i = 0; i < waypoints.length - 1; i++) {
    a.set(waypoints[i][0], waypoints[i][1], waypoints[i][2])
    b.set(waypoints[i + 1][0], waypoints[i + 1][1], waypoints[i + 1][2])
    if (a.distanceToSquared(b) < 1e-6) continue
    line.set(a, b)
    line.closestPointToPoint(target, true, closest)
    const dSq = closest.distanceToSquared(target)
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      bestPoint.copy(closest)
      bestDir.subVectors(b, a).normalize()
    }
  }
  return { point: bestPoint, tangent: bestDir }
}

function pickLabelPlacement(
  route: RouteSpec,
  pipeRadius: number,
): { center: THREE.Vector3; tangent: THREE.Vector3; length: number } | null {
  let bestScore = -1
  let best: { center: THREE.Vector3; tangent: THREE.Vector3; length: number } | null = null

  const clearance = Math.max(0.24, pipeRadius * 3.5)
  const devices = route.inlineDevices.map((d) => new THREE.Vector3(d.xyz[0], d.xyz[1], d.xyz[2]))

  for (let i = 0; i < route.waypoints.length - 1; i++) {
    const a = new THREE.Vector3(...route.waypoints[i])
    const b = new THREE.Vector3(...route.waypoints[i + 1])
    const segLen = a.distanceTo(b)
    if (segLen < 0.72) continue

    const tangent = new THREE.Vector3().subVectors(b, a).normalize()
    const horizontalBonus = 1.0 - Math.abs(tangent.y) * 0.45
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5)

    let devicePenalty = 0
    for (const devPos of devices) {
      if (devPos.distanceTo(mid) < 0.55) {
        devicePenalty += 0.45
      }
    }

    const usableLen = Math.min(1.08, Math.max(0.58, segLen - clearance * 2))
    const score = usableLen * horizontalBonus - devicePenalty

    if (score > bestScore) {
      bestScore = score
      const adjustedCenter = mid.clone()
      for (const devPos of devices) {
        if (devPos.distanceTo(adjustedCenter) < 0.5 && segLen > 1.35) {
          const shiftDir = adjustedCenter.clone().sub(devPos).dot(tangent) >= 0 ? 1 : -1
          adjustedCenter.addScaledVector(tangent, shiftDir * 0.36)
        }
      }
      best = { center: adjustedCenter, tangent, length: usableLen }
    }
  }

  return best
}

function createConformalPipeLabel(
  text: string,
  accentHex: string,
  center: THREE.Vector3,
  flowTangent: THREE.Vector3,
  pipeRadius: number,
  labelLen: number,
): { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; texture: THREE.CanvasTexture } {
  let reverseArrow = false
  const R = flowTangent.clone().normalize()
  if (Math.abs(R.y) < 0.75) {
    if (R.x < -0.15) {
      R.negate()
      reverseArrow = true
    }
  } else if (R.y < 0) {
    R.negate()
    reverseArrow = true
  }

  const viewHint = Math.abs(R.y) > 0.75 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 0.38, 0.925)
  const N = viewHint.clone().addScaledVector(R, -viewHint.dot(R))
  if (N.lengthSq() < 1e-4) {
    N.set(0, 1, 0)
  } else {
    N.normalize()
  }
  const Uup = new THREE.Vector3().crossVectors(N, R).normalize()

  const displayText = reverseArrow ? `← ${text}` : `${text} →`

  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context for conformal pipe label')
  }

  ctx.clearRect(0, 0, 512, 128)
  ctx.fillStyle = 'rgba(6, 13, 26, 0.94)'
  ctx.fillRect(4, 14, 504, 100)

  ctx.fillStyle = accentHex
  ctx.fillRect(4, 14, 504, 12)
  ctx.fillRect(4, 102, 504, 12)

  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 44px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(displayText, 256, 65, 476)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4

  const segU = 4
  const segV = 12
  const arcSpan = Math.PI * 0.68
  const r = pipeRadius + 0.0055

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const p = new THREE.Vector3()
  const rad = new THREE.Vector3()

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV
    const angle = (v - 0.5) * arcSpan
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    rad.set(0, 0, 0).addScaledVector(N, c).addScaledVector(Uup, s).normalize()

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU
      const along = (u - 0.5) * labelLen
      p.copy(center).addScaledVector(R, along).addScaledVector(rad, r)

      positions.push(p.x, p.y, p.z)
      normals.push(rad.x, rad.y, rad.z)
      uvs.push(u, v)
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu
      const b = a + 1
      const c = (iv + 1) * (segU + 1) + iu
      const d = c + 1
      indices.push(a, b, d, a, d, c)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.96,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })

  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = 2
  return { mesh, material, texture }
}

export class PipeNetwork {
  readonly group = new THREE.Group()

  private readonly portMap = new Map<string, PortSpec>()
  private readonly routes: PipeRouteRuntime[] = []
  private readonly valves: LinkedValveRuntime[] = []
  private readonly pumps: LinkedPumpRuntime[] = []
  private readonly pickableObjects: THREE.Object3D[] = []
  private readonly disposableGeometries: THREE.BufferGeometry[] = []
  private readonly disposableMaterials: THREE.Material[] = []
  private readonly disposableTextures: THREE.Texture[] = []

  private pulseInstancedMesh: THREE.InstancedMesh | null = null
  private totalPulseInstances = 0

  private theme: ThemeMode = 'dark'
  private highlightMode: FlowHighlightMode = 'selected'
  private selectedEquipmentId: EquipmentId | null = null
  private selectedFlowKey: FlowKey | null = null
  private elapsed = 0

  constructor(private readonly mats: SharedMaterials) {
    this.group.name = 'PIPE_NETWORK_ROOT'
    for (const port of PORTS_CONTRACT.ports) {
      this.portMap.set(port.portId, port)
    }
    this.buildAllFromContract()
    this.buildPulseInstancedMesh()
    this.setTheme('dark')
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo)
    return geo
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMaterials.push(mat)
    return mat
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.disposableTextures.push(tex)
    return tex
  }

  private resolveRouteEquipments(route: RouteSpec): EquipmentId[] {
    const set = new Set<EquipmentId>()
    const fromP = this.portMap.get(route.fromPort)
    const toP = this.portMap.get(route.toPort)
    if (fromP) set.add(fromP.equipmentId)
    if (toP) set.add(toP.equipmentId)

    for (const tee of PORTS_CONTRACT.teesAndManifolds) {
      if (tee.nodeId === route.fromPort || tee.nodeId === route.toPort) {
        for (const pId of tee.connectedPorts) {
          const p = this.portMap.get(pId)
          if (p) set.add(p.equipmentId)
        }
      }
    }
    return Array.from(set)
  }

  private buildFlangeAtPort(port: PortSpec, routeId: string): void {
    const radius = port.diameter / 2
    const flangeGroup = new THREE.Group()
    flangeGroup.name = `FLANGE_${port.portId}`
    flangeGroup.position.set(port.xyz[0], port.xyz[1], port.xyz[2])

    const normal = new THREE.Vector3(port.normal[0], port.normal[1], port.normal[2]).normalize()
    flangeGroup.quaternion.setFromUnitVectors(UP_VEC, normal)

    const collar = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(radius * 1.18, radius * 1.24, 0.045, 16)),
      this.mats.steelFlange,
    )
    collar.position.y = 0.022
    flangeGroup.add(collar)

    const discOuter = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(radius * 1.68, radius * 1.68, 0.032, 18)),
      this.mats.steelFlange,
    )
    discOuter.position.y = 0.014
    discOuter.castShadow = true
    flangeGroup.add(discOuter)

    const gasket = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(radius * 1.56, radius * 1.56, 0.008, 18)),
      this.mats.steelDark,
    )
    gasket.position.y = -0.004
    flangeGroup.add(gasket)

    const boltGeo = this.trackGeo(new THREE.CylinderGeometry(0.009, 0.009, 0.056, 6))
    const boltCircle = radius * 1.42
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const bolt = new THREE.Mesh(boltGeo, this.mats.steelDark)
      bolt.position.set(Math.cos(a) * boltCircle, 0.014, Math.sin(a) * boltCircle)
      flangeGroup.add(bolt)
    }

    const userData: SceneNodeUserData = {
      equipmentId: port.equipmentId,
      layer: 'pipes',
      portId: port.portId,
      pipeId: routeId,
      flowKey: port.flowKey ?? undefined,
      subpartLabel: `${port.equipmentCode} 配对管口法兰 (${port.portId})`,
      description: port.description,
    }
    assignUserData(flangeGroup, userData)
    this.group.add(flangeGroup)
    this.pickableObjects.push(flangeGroup)
  }

  private buildTeesAndManifolds(): void {
    for (const tee of PORTS_CONTRACT.teesAndManifolds) {
      const teeGroup = new THREE.Group()
      teeGroup.name = tee.nodeId
      teeGroup.position.set(tee.xyz[0], tee.xyz[1], tee.xyz[2])

      const hub = new THREE.Mesh(
        this.trackGeo(new THREE.SphereGeometry(0.105, 16, 12)),
        this.mats.valveBody,
      )
      hub.castShadow = true
      teeGroup.add(hub)

      const sleeveX = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.088, 0.088, 0.28, 16)),
        this.mats.steelFlange,
      )
      sleeveX.rotation.z = Math.PI / 2
      sleeveX.castShadow = true
      teeGroup.add(sleeveX)

      const sleeveZ = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.084, 0.084, 0.22, 16)),
        this.mats.steelFlange,
      )
      sleeveZ.rotation.x = Math.PI / 2
      sleeveZ.position.z = tee.nodeId === 'TEE-ENZ-01' ? 0.07 : -0.05
      teeGroup.add(sleeveZ)

      if (tee.nodeId === 'TEE-FIN-01') {
        const cap = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.068, 0.075, 0.14, 14)),
          this.mats.handwheelBlue,
        )
        cap.position.y = 0.12
        teeGroup.add(cap)
      }

      const legH = Math.max(0.04, tee.xyz[1] - 0.14)
      const pedestal = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.036, 0.052, legH, 10)),
        this.mats.galvanizedSteel,
      )
      pedestal.position.y = -legH / 2
      assignUserData(pedestal, { layer: 'pipes', nonPickable: true })
      teeGroup.add(pedestal)

      const firstPort = this.portMap.get(tee.connectedPorts[0])
      const userData: SceneNodeUserData = {
        equipmentId: firstPort?.equipmentId,
        layer: 'pipes',
        pipeId: tee.nodeId,
        flowKey: tee.flowKey,
        subpartLabel: `${tee.description} (${tee.nodeId})`,
        description: `汇流端口: ${tee.connectedPorts.join(' / ')}`,
      }
      for (const child of teeGroup.children) {
        if (child !== pedestal) {
          assignUserData(child, userData)
        }
      }
      this.group.add(teeGroup)
      this.pickableObjects.push(hub, sleeveX, sleeveZ)
    }
  }

  private buildPortalRackSupport(
    support: RackSupportSpec,
    pipeRadius: number,
    index: number,
    routeId: string,
  ): void {
    const rackGroup = new THREE.Group()
    rackGroup.name = `RACK_${routeId}_${index}`

    const baseY = 0.14
    const beamY = support.yTop - pipeRadius - 0.035
    const colHeight = Math.max(0.2, beamY - baseY)
    const halfSpanZ = 0.24

    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.068, colHeight, 0.068))
    const footGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 0.024, 0.16))

    for (const dz of [-halfSpanZ, halfSpanZ]) {
      const post = new THREE.Mesh(postGeo, this.mats.galvanizedSteel)
      post.position.set(support.x, baseY + colHeight / 2, support.z + dz)
      post.castShadow = true
      rackGroup.add(post)

      const foot = new THREE.Mesh(footGeo, this.mats.steelDark)
      foot.position.set(support.x, baseY + 0.012, support.z + dz)
      rackGroup.add(foot)
    }

    const beam = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.082, 0.064, halfSpanZ * 2 + 0.12)),
      this.mats.galvanizedSteel,
    )
    beam.position.set(support.x, beamY, support.z)
    beam.castShadow = true
    rackGroup.add(beam)

    if (colHeight > 2.4) {
      const brace = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.045, 0.045, halfSpanZ * 2)),
        this.mats.galvanizedSteel,
      )
      brace.position.set(support.x, baseY + colHeight * 0.52, support.z)
      rackGroup.add(brace)
    }

    const uClamp = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(pipeRadius + 0.016, 0.011, 8, 18, Math.PI)),
      this.mats.steelDark,
    )
    uClamp.position.set(support.x, support.yTop, support.z)
    uClamp.rotation.y = Math.PI / 2
    rackGroup.add(uClamp)

    assignUserData(rackGroup, {
      layer: 'pipes',
      nonPickable: true,
      subpartLabel: '高空门式管架与 U 型管卡',
    })
    this.group.add(rackGroup)
  }

  private buildInlinePump(
    dev: InlineDeviceSpec,
    route: RouteSpec,
    attachPoint: THREE.Vector3,
    tangent: THREE.Vector3,
    primaryEquipmentId: EquipmentId | undefined,
  ): void {
    const pumpGroup = new THREE.Group()
    pumpGroup.name = dev.id
    pumpGroup.position.copy(attachPoint)

    const alignQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), tangent)
    pumpGroup.quaternion.copy(alignQuat)

    const volute = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.16, 20)),
      this.mats.valveBody,
    )
    volute.rotation.x = Math.PI / 2
    volute.castShadow = true
    pumpGroup.add(volute)

    const motor = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.105, 0.105, 0.26, 16)),
      route.palette === 'blue' ? this.mats.motorBlue : this.mats.motorHousing,
    )
    motor.rotation.x = Math.PI / 2
    motor.position.z = 0.2
    motor.castShadow = true
    pumpGroup.add(motor)

    const statusRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x22c55e,
        emissiveIntensity: 1.25,
        roughness: 0.2,
        metalness: 0.15,
      }),
    )
    const statusRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.112, 0.017, 8, 22)),
      statusRingMat,
    )
    statusRing.position.z = 0.29
    pumpGroup.add(statusRing)

    const userData: SceneNodeUserData = {
      equipmentId: primaryEquipmentId,
      layer: 'pipes',
      pipeId: dev.id,
      flowKey: route.flowKey,
      subpartLabel: `在线计量/输送泵 (${dev.id})`,
      description: `所属管路: ${route.labelText} (${route.routeId})`,
    }
    assignUserData(pumpGroup, userData)
    this.group.add(pumpGroup)
    this.pickableObjects.push(pumpGroup)
    this.pumps.push({ id: dev.id, flowKey: route.flowKey, statusRingMat })
  }

  private buildInlineValve(
    dev: InlineDeviceSpec & { kind: 'control_valve' | 'switch_valve' },
    route: RouteSpec,
    attachPoint: THREE.Vector3,
    tangent: THREE.Vector3,
    pipeRadius: number,
    primaryEquipmentId: EquipmentId | undefined,
  ): void {
    const valveGroup = new THREE.Group()
    valveGroup.name = dev.id
    valveGroup.position.copy(attachPoint)
    valveGroup.quaternion.setFromUnitVectors(UP_VEC, tangent)

    const body = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(pipeRadius * 1.42, pipeRadius * 1.42, 0.24, 16)),
      this.mats.valveBody,
    )
    body.castShadow = true
    valveGroup.add(body)

    const flangeGeo = this.trackGeo(
      new THREE.CylinderGeometry(pipeRadius * 1.75, pipeRadius * 1.75, 0.028, 16),
    )
    for (const dy of [-0.12, 0.12]) {
      const fl = new THREE.Mesh(flangeGeo, this.mats.steelFlange)
      fl.position.y = dy
      valveGroup.add(fl)
    }

    const bonnetHolder = new THREE.Group()
    const worldFront = new THREE.Vector3(0, 0, 1)
    const invQuat = valveGroup.quaternion.clone().invert()
    const localFront = worldFront.applyQuaternion(invQuat)
    localFront.y = 0
    if (localFront.lengthSq() < 1e-4) {
      localFront.set(1, 0, 0)
    } else {
      localFront.normalize()
    }
    bonnetHolder.quaternion.setFromUnitVectors(UP_VEC, localFront)

    const bonnet = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.042, 0.056, 0.16, 12)),
      this.mats.steelFlange,
    )
    bonnet.position.y = 0.12
    bonnetHolder.add(bonnet)

    // Luminous dark-stage valve status collar ring (triggers subtle Bloom when open/tripped)
    const indicatorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x16a34a,
        emissiveIntensity: 1.35,
        roughness: 0.2,
        metalness: 0.12,
      }),
    )
    const indicator = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.062, 0.015, 10, 22)),
      indicatorMat,
    )
    indicator.rotation.x = Math.PI / 2
    indicator.position.y = 0.195
    bonnetHolder.add(indicator)

    const handwheel = new THREE.Group()
    handwheel.name = `MOV_${dev.id}_HANDWHEEL`
    handwheel.position.y = 0.245

    const wheelMat = dev.kind === 'control_valve' ? this.mats.handwheelRed : this.mats.handwheelBlue
    const rim = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.115, 0.016, 10, 22)),
      wheelMat,
    )
    rim.rotation.x = Math.PI / 2
    rim.castShadow = true
    handwheel.add(rim)

    const hub = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.034, 12)),
      this.mats.steelDark,
    )
    handwheel.add(hub)

    const spokeGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.014, 0.016))
    const spoke1 = new THREE.Mesh(spokeGeo, wheelMat)
    const spoke2 = new THREE.Mesh(spokeGeo, wheelMat)
    spoke2.rotation.y = Math.PI / 2
    handwheel.add(spoke1, spoke2)

    bonnetHolder.add(handwheel)
    valveGroup.add(bonnetHolder)

    const kindLabel = dev.kind === 'control_valve' ? '调节手轮阀' : '工艺切换阀'
    const baseDescription = dev.controlTag
      ? `关联控制位号 ${dev.controlTag} · ${route.labelText}`
      : route.labelText

    const userData: SceneNodeUserData = {
      equipmentId: primaryEquipmentId,
      layer: 'pipes',
      pipeId: dev.id,
      flowKey: route.flowKey,
      tagId: dev.controlTag,
      movableAxis: 'Y',
      subpartLabel: `${kindLabel} ${dev.id}`,
      description: baseDescription,
    }
    assignUserData(valveGroup, userData)
    this.group.add(valveGroup)
    this.pickableObjects.push(valveGroup)

    if (dev.controlTag) {
      this.valves.push({
        id: dev.id,
        flowKey: route.flowKey,
        kind: dev.kind,
        controlTag: dev.controlTag,
        group: valveGroup,
        handwheel,
        indicatorMat,
        currentOpening: 0.5,
        baseDescription,
      })
    }
  }

  private buildAllFromContract(): void {
    const placedFlangePorts = new Set<string>()
    let pulseCursor = 0

    for (const route of PORTS_CONTRACT.routes) {
      const pipeRadius = route.diameter / 2
      const palette = FLOW_PALETTES[route.flowKey]
      const connectedEquipments = this.resolveRouteEquipments(route)
      const primaryEquipmentId = connectedEquipments[0]

      const curvePath = buildFilletedPipePath(route.waypoints, pipeRadius)
      const length = Math.max(0.4, curvePath.getLength())
      const tubularSegments = Math.max(32, Math.round(length * 16))
      const tubeGeo = this.trackGeo(
        new THREE.TubeGeometry(curvePath, tubularSegments, pipeRadius, 14, false),
      )

      const lutDivisions = Math.max(24, Math.round(length * 12))
      const { samples, tangents } = sampleCurveLUT(curvePath, lutDivisions)
      const pulseCount = Math.max(3, Math.min(26, Math.round(length / 0.85)))
      const pulseStartIndex = pulseCursor
      pulseCursor += pulseCount

      const repeatU = Math.max(2, Math.round(length * 1.15))
      const idleTexture = this.trackTex(createIdlePipeTexture(palette.idle))
      idleTexture.repeat.set(repeatU, 1)

      const activeTexture = this.trackTex(createFlowTexture(palette.base, palette.streak))
      activeTexture.repeat.set(repeatU, 1)

      const blockedTexture = this.trackTex(createIdlePipeTexture('#475569'))
      blockedTexture.repeat.set(repeatU, 1)

      const material = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: idleTexture,
          roughness: 0.26,
          metalness: 0.36,
          emissive: palette.emissive,
          emissiveIntensity: 0.08,
          transparent: true,
          opacity: 0.8,
        }),
      )

      const pipeMesh = new THREE.Mesh(tubeGeo, material)
      pipeMesh.name = route.routeId
      pipeMesh.castShadow = true
      pipeMesh.receiveShadow = true

      const pipeUserData: SceneNodeUserData = {
        equipmentId: primaryEquipmentId,
        layer: 'pipes',
        pipeId: route.routeId,
        flowKey: route.flowKey,
        subpartLabel: `${route.labelText} (${route.routeId})`,
        description: `介质: ${route.medium} · 管径 DN${Math.round(route.diameter * 1000)}`,
      }
      assignUserData(pipeMesh, pipeUserData)
      this.group.add(pipeMesh)
      this.pickableObjects.push(pipeMesh)

      for (const portId of [route.fromPort, route.toPort]) {
        const port = this.portMap.get(portId)
        if (port && !placedFlangePorts.has(portId)) {
          placedFlangePorts.add(portId)
          this.buildFlangeAtPort(port, route.routeId)
        }
      }

      for (const dev of route.inlineDevices) {
        const devPos = new THREE.Vector3(dev.xyz[0], dev.xyz[1], dev.xyz[2])
        const { point, tangent } = findSegmentAttachmentAt(route.waypoints, devPos)
        if (dev.kind === 'pump') {
          this.buildInlinePump(dev, route, point, tangent, primaryEquipmentId)
        } else {
          this.buildInlineValve(
            dev as InlineDeviceSpec & { kind: 'control_valve' | 'switch_valve' },
            route,
            point,
            tangent,
            pipeRadius,
            primaryEquipmentId,
          )
        }
      }

      if (route.rackSupports) {
        route.rackSupports.forEach((sup, idx) => {
          this.buildPortalRackSupport(sup, pipeRadius, idx, route.routeId)
        })
      }

      let labelMaterial: THREE.MeshBasicMaterial | undefined
      let labelWorldPos: THREE.Vector3 | undefined
      const labelPlacement = pickLabelPlacement(route, pipeRadius)
      if (labelPlacement) {
        const { mesh: labelMesh, material: lMat, texture: lTex } = createConformalPipeLabel(
          route.labelText,
          palette.base,
          labelPlacement.center,
          labelPlacement.tangent,
          pipeRadius,
          labelPlacement.length,
        )
        this.trackGeo(labelMesh.geometry)
        this.trackMat(lMat)
        this.trackTex(lTex)
        labelMesh.name = `LABEL_${route.routeId}`
        assignUserData(labelMesh, pipeUserData)
        this.group.add(labelMesh)
        this.pickableObjects.push(labelMesh)
        labelMaterial = lMat
        labelWorldPos = labelPlacement.center.clone()
      }

      this.routes.push({
        routeId: route.routeId,
        flowKey: route.flowKey,
        labelText: route.labelText,
        connectedEquipments,
        material,
        idleTexture,
        activeTexture,
        blockedTexture,
        palette,
        labelMaterial,
        labelWorldPos,
        samples,
        tangents,
        length,
        pipeRadius,
        pulseStartIndex,
        pulseCount,
        pulsePhase: Math.random(),
      })
    }

    this.totalPulseInstances = pulseCursor
    this.buildTeesAndManifolds()
  }

  /**
   * Builds a single batched InstancedMesh of glowing 3D pulse capsules across all 12 routes
   * (1 draw call total, HDR un-tonemapped instance colors trigger crisp Selective Bloom).
   */
  private buildPulseInstancedMesh(): void {
    if (this.totalPulseInstances <= 0) return

    const capsuleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.036, 0.16, 6, 12))
    const pulseMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        toneMapped: false,
      }),
    )

    const inst = new THREE.InstancedMesh(capsuleGeo, pulseMat, this.totalPulseInstances)
    inst.name = 'PIPE_FLOW_PULSES_INSTANCED'
    inst.frustumCulled = false
    inst.renderOrder = 3

    // Initialize hidden (zero scale) until first update tick
    _tmpMatrix.makeScale(0, 0, 0)
    _tmpColor.setHex(0xffffff)
    for (let i = 0; i < this.totalPulseInstances; i++) {
      inst.setMatrixAt(i, _tmpMatrix)
      inst.setColorAt(i, _tmpColor)
    }
    inst.instanceMatrix.needsUpdate = true
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true

    assignUserData(inst, { layer: 'pipes', nonPickable: true })
    this.group.add(inst)
    this.pulseInstancedMesh = inst
  }

  setTheme(theme: ThemeMode): void {
    this.theme = theme
    const isDark = theme === 'dark'
    for (const route of this.routes) {
      route.material.opacity = isDark ? 0.78 : 0.94
      route.material.roughness = isDark ? 0.25 : 0.36
      route.material.needsUpdate = true
    }
  }

  /**
   * Controls on-demand pipe flow highlighting (C09).
   */
  setHighlight(
    mode: FlowHighlightMode,
    selectedEquipmentId: EquipmentId | null = null,
    selectedFlowKey: FlowKey | null = null,
  ): void {
    this.highlightMode = mode
    this.selectedEquipmentId = selectedEquipmentId
    this.selectedFlowKey = selectedFlowKey
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible
  }

  getPickableObjects(): THREE.Object3D[] {
    return this.pickableObjects
  }

  getFlowKeysForEquipment(equipmentId: EquipmentId): FlowKey[] {
    const keys = new Set<FlowKey>()
    for (const r of this.routes) {
      if (r.connectedEquipments.includes(equipmentId)) {
        keys.add(r.flowKey)
      }
    }
    return Array.from(keys)
  }

  private isRouteHighlighted(route: PipeRouteRuntime): boolean {
    if (this.highlightMode === 'off') return false
    if (this.highlightMode === 'all') return true
    if (this.selectedFlowKey && route.flowKey === this.selectedFlowKey) return true
    if (this.selectedEquipmentId && route.connectedEquipments.includes(this.selectedEquipmentId)) {
      return true
    }
    return false
  }

  private computeEffectiveValveState(
    valve: LinkedValveRuntime,
    snap: PlantSnapshot,
  ): { opening: number; interlockBlocked: boolean } {
    switch (valve.controlTag) {
      case 'SP_FEED_VALVE': {
        if (snap.interlocks.psvRelieving) {
          return { opening: 0, interlockBlocked: true }
        }
        return {
          opening: Math.max(0, Math.min(1, snap.controls.SP_FEED_VALVE / 100)),
          interlockBlocked: false,
        }
      }
      case 'SP_DISCHARGE_VALVE':
        return {
          opening: Math.max(0, Math.min(1, snap.controls.SP_DISCHARGE_VALVE / 100)),
          interlockBlocked: false,
        }
      case 'SP_RECYCLE_ENZYME': {
        const enabled = snap.controls.SP_RECYCLE_ENZYME > 0.5
        const hasLevel = (snap.tags['LI-07'] ?? 0) > 12
        return {
          opening: enabled && hasLevel ? 1 : 0,
          interlockBlocked: enabled && !hasLevel,
        }
      }
      case 'SP_OFFSPEC_RETURN':
        return {
          opening: snap.interlocks.offspecDiverted ? 1 : 0,
          interlockBlocked: false,
        }
      default:
        return { opening: 0, interlockBlocked: false }
    }
  }

  update(dt: number, flowsOrSnapshot: PipeFlows | PlantSnapshot, camera?: THREE.Camera): void {
    this.elapsed += dt
    const isSnap = isPlantSnapshot(flowsOrSnapshot)
    const snap = isSnap ? flowsOrSnapshot : null
    const flows: PipeFlows = isSnap ? flowsOrSnapshot.flows : flowsOrSnapshot

    const isDark = this.theme === 'dark'
    const inst = this.pulseInstancedMesh
    let pulsesDirty = false

    for (const route of this.routes) {
      const rate = flows[route.flowKey] ?? 0
      const activeFlow = rate > 0.02
      const highlighted = this.isRouteHighlighted(route)

      const isOffspecIdle =
        route.flowKey === 'offspecReturn' &&
        (snap ? !snap.interlocks.offspecDiverted : !activeFlow)
      const isFeedInterlockCut =
        route.flowKey === 'feedOil' && Boolean(snap?.interlocks.psvRelieving)
      const isFinishedCut =
        route.flowKey === 'finishedFill' && Boolean(snap?.interlocks.offspecDiverted)

      const canFlow = activeFlow && !isOffspecIdle && !isFeedInterlockCut && !isFinishedCut

      if (highlighted && canFlow) {
        if (route.material.map !== route.activeTexture) {
          route.material.map = route.activeTexture
          route.material.needsUpdate = true
        }
        route.activeTexture.offset.x -= dt * (0.6 + rate * 2.0)
        route.material.emissive.setHex(route.palette.emissive)
        route.material.emissiveIntensity = (isDark ? 0.34 : 0.16) + rate * (isDark ? 0.45 : 0.28)
      } else if (isOffspecIdle || isFeedInterlockCut || isFinishedCut || (highlighted && !canFlow)) {
        const targetMap = isOffspecIdle || isFeedInterlockCut || isFinishedCut
          ? route.blockedTexture
          : route.idleTexture
        if (route.material.map !== targetMap) {
          route.material.map = targetMap
          route.material.needsUpdate = true
        }
        if (isFeedInterlockCut) {
          route.material.emissive.setHex(0xdc2626)
          route.material.emissiveIntensity = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(this.elapsed * 6.5))
        } else {
          route.material.emissive.setHex(0x0f172a)
          route.material.emissiveIntensity = 0.02
        }
      } else {
        if (route.material.map !== route.idleTexture) {
          route.material.map = route.idleTexture
          route.material.needsUpdate = true
        }
        route.material.emissive.setHex(route.palette.emissive)
        route.material.emissiveIntensity = canFlow ? (isDark ? 0.14 : 0.05) : 0.02
      }

      // Update 3D glowing flow pulse capsules along route centerline
      if (inst) {
        const showPulses = canFlow && this.highlightMode !== 'off'
        if (showPulses) {
          const speedMps = (0.75 + rate * 1.95) * (highlighted ? 1.25 : 0.85)
          route.pulsePhase = (route.pulsePhase + (dt * speedMps) / route.length) % 1

          const radScale = (route.pipeRadius / 0.068) * (highlighted ? 1.15 : 0.84)
          const lenScale = highlighted ? 1.35 : 0.92
          // HDR boost > 1.0 triggers restrained Selective Bloom in dark mode
          const hdrBoost = isDark
            ? highlighted
              ? 2.25
              : 1.38
            : highlighted
              ? 1.18
              : 0.96

          _tmpColor.setHex(route.palette.pulseHex).multiplyScalar(hdrBoost)

          for (let k = 0; k < route.pulseCount; k++) {
            const idx = route.pulseStartIndex + k
            // In unselected ambient mode show every bead smoothly; when selected boost full density
            const u = (route.pulsePhase + k / route.pulseCount) % 1
            evaluateRouteLUT(route, u, _tmpPos, _tmpTan)
            _tmpQuat.setFromUnitVectors(UP_VEC, _tmpTan)
            _tmpScale.set(radScale, lenScale, radScale)
            _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale)
            inst.setMatrixAt(idx, _tmpMatrix)
            inst.setColorAt(idx, _tmpColor)
          }
          pulsesDirty = true
        } else {
          // Immediately extinguish & hide pulse beads when stopped or interlock-blocked
          _tmpMatrix.makeScale(0, 0, 0)
          for (let k = 0; k < route.pulseCount; k++) {
            inst.setMatrixAt(route.pulseStartIndex + k, _tmpMatrix)
          }
          pulsesDirty = true
        }
      }

      if (route.labelMaterial && route.labelWorldPos && camera) {
        const dist = camera.position.distanceTo(route.labelWorldPos)
        const fade = 1 - Math.max(0, Math.min(1, (dist - 19) / 11))
        route.labelMaterial.opacity = fade * (highlighted ? 1.0 : 0.86)
        route.labelMaterial.visible = fade > 0.03
      }
    }

    if (inst && pulsesDirty) {
      inst.instanceMatrix.needsUpdate = true
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true
    }

    if (snap) {
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 6.5)
      const glowMult = isDark ? 1.45 : 0.55

      for (const valve of this.valves) {
        const { opening, interlockBlocked } = this.computeEffectiveValveState(valve, snap)
        const lerpAlpha = 1 - Math.exp(-8 * Math.max(dt, 0.001))
        valve.currentOpening += (opening - valve.currentOpening) * lerpAlpha
        valve.handwheel.rotation.y = valve.currentOpening * Math.PI * 2.5

        if (interlockBlocked) {
          valve.indicatorMat.color.setHex(0xef4444)
          valve.indicatorMat.emissive.setHex(0xdc2626)
          valve.indicatorMat.emissiveIntensity = (0.55 + pulse * 1.1) * glowMult
          const blockedText = `${valve.baseDescription} · 状态：联锁关闭`
          if (valve.group.userData.description !== blockedText) {
            assignUserData(valve.group, { description: blockedText })
          }
        } else if (opening > 0.65) {
          valve.indicatorMat.color.setHex(0x22c55e)
          valve.indicatorMat.emissive.setHex(0x16a34a)
          valve.indicatorMat.emissiveIntensity = 0.95 * glowMult
          const openText = `${valve.baseDescription} · 实际开度 ${Math.round(opening * 100)}%`
          if (valve.group.userData.description !== openText) {
            assignUserData(valve.group, { description: openText })
          }
        } else if (opening > 0.02) {
          valve.indicatorMat.color.setHex(0xf59e0b)
          valve.indicatorMat.emissive.setHex(0xd97706)
          valve.indicatorMat.emissiveIntensity = 0.85 * glowMult
          const throttleText = `${valve.baseDescription} · 实际开度 ${Math.round(opening * 100)}%`
          if (valve.group.userData.description !== throttleText) {
            assignUserData(valve.group, { description: throttleText })
          }
        } else {
          valve.indicatorMat.color.setHex(0x64748b)
          valve.indicatorMat.emissive.setHex(0x334155)
          valve.indicatorMat.emissiveIntensity = 0.12
          const closedText = `${valve.baseDescription} · 状态：关闭`
          if (valve.group.userData.description !== closedText) {
            assignUserData(valve.group, { description: closedText })
          }
        }
      }
    }

    for (const pump of this.pumps) {
      const rate = flows[pump.flowKey] ?? 0
      const running = rate > 0.02
      if (running) {
        pump.statusRingMat.color.setHex(0x22c55e)
        pump.statusRingMat.emissive.setHex(0x16a34a)
        pump.statusRingMat.emissiveIntensity = isDark ? 1.35 : 0.45
      } else {
        pump.statusRingMat.color.setHex(0x64748b)
        pump.statusRingMat.emissive.setHex(0x334155)
        pump.statusRingMat.emissiveIntensity = 0.08
      }
    }
  }

  dispose(): void {
    for (const geo of this.disposableGeometries) geo.dispose()
    for (const mat of this.disposableMaterials) mat.dispose()
    for (const tex of this.disposableTextures) tex.dispose()
  }
}
