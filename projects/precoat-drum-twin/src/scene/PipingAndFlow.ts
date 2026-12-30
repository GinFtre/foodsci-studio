import * as THREE from 'three'
import type { TelemetryFrame } from '@/core/dataSource/DataSource'
import portsContractJson from '../../docs/contracts/ports.json'
import type {
  MaterialStreamId,
  PartRole,
  PipeTelemetryState,
  PortsContract,
  RouteSpecContract,
  RouteValveContract,
  SceneNodeUserData,
  SceneTelemetrySnapshot,
  StageId,
  ThemeMode,
} from './types'

const PORTS_CONTRACT = portsContractJson as unknown as PortsContract

const UP_VEC = new THREE.Vector3(0, 1, 0)
const _tmpPos = new THREE.Vector3()
const _tmpTan = new THREE.Vector3()
const _tmpQuat = new THREE.Quaternion()
const _tmpScale = new THREE.Vector3()
const _tmpMatrix = new THREE.Matrix4()
const _tmpColor = new THREE.Color()

/** 6 scientific process-fluid colors from contract */
export const MATERIAL_STREAM_COLORS: Record<
  MaterialStreamId,
  { color: string; emissive: string; pulseHex: number; name: string }
> = {
  water: { color: '#2B82B8', emissive: '#1B5A84', pulseHex: 0x38bdf8, name: '清水/密封水' },
  diatomite: { color: '#B97822', emissive: '#8A5614', pulseHex: 0xf59e0b, name: '硅藻土悬浮液' },
  slurry: { color: '#7E4BA8', emissive: '#5A337A', pulseHex: 0xc084fc, name: '待滤原浆液' },
  filtrate: { color: '#1B8A6B', emissive: '#12614B', pulseHex: 0x34d399, name: '合格滤液（清液）' },
  vacuum: { color: '#5A6B7C', emissive: '#3C4956', pulseHex: 0x94a3b8, name: '负压气液流' },
  waste: { color: '#C53A3A', emissive: '#8E2626', pulseHex: 0xf87171, name: '槽底排污/残渣' },
}

/** Fallback stage-to-active-pipes mapping when telemetry only supplies `stage` */
const STAGE_DEFAULT_PIPES: Record<
  string,
  Record<string, { material: MaterialStreamId; speed: number }>
> = {
  'stage-1': {
    'pipe-1A-p1': { material: 'water', speed: 0.9 },
    'pipe-p1-agitator': { material: 'water', speed: 0.9 },
  },
  'stage-2a': {
    'pipe-agitator-p2': { material: 'diatomite', speed: 1.0 },
    'pipe-p2-drum': { material: 'diatomite', speed: 1.0 },
    'pipe-p2-bypass': { material: 'diatomite', speed: 0.55 },
    'pipe-drum-sep': { material: 'vacuum', speed: 1.15 },
    'pipe-sep-p6': { material: 'vacuum', speed: 1.25 },
    'pipe-wt-p6': { material: 'water', speed: 0.65 },
    'pipe-sep-p5': { material: 'water', speed: 0.95 },
    'pipe-p5-agitator': { material: 'water', speed: 0.95 },
  },
  'stage-2b': {
    'pipe-drum-p3': { material: 'diatomite', speed: 0.95 },
    'pipe-p3-agitator': { material: 'diatomite', speed: 0.95 },
    'pipe-drum-sep': { material: 'vacuum', speed: 1.05 },
    'pipe-sep-p6': { material: 'vacuum', speed: 1.15 },
    'pipe-wt-p6': { material: 'water', speed: 0.65 },
    'pipe-sep-p5': { material: 'water', speed: 0.7 },
    'pipe-p5-agitator': { material: 'water', speed: 0.7 },
  },
  'stage-3': {
    'pipe-3A-drum': { material: 'slurry', speed: 1.05 },
    'pipe-drum-sep': { material: 'vacuum', speed: 1.25 },
    'pipe-sep-p6': { material: 'vacuum', speed: 1.35 },
    'pipe-wt-p6': { material: 'water', speed: 0.7 },
    'pipe-sep-p5': { material: 'filtrate', speed: 1.05 },
    'pipe-p5-6A': { material: 'filtrate', speed: 1.1 },
  },
  'stage-4a': {
    'pipe-drum-p3': { material: 'slurry', speed: 0.95 },
    'pipe-p3-2A': { material: 'slurry', speed: 0.95 },
    'pipe-drum-sep': { material: 'vacuum', speed: 0.9 },
    'pipe-sep-p6': { material: 'vacuum', speed: 1.0 },
    'pipe-wt-p6': { material: 'water', speed: 0.6 },
    'pipe-sep-p5': { material: 'filtrate', speed: 0.75 },
    'pipe-p5-6A': { material: 'filtrate', speed: 0.75 },
  },
  'stage-4b': {
    'pipe-1A-p1': { material: 'water', speed: 0.75 },
    'pipe-p1-wash': { material: 'water', speed: 0.95 },
    'pipe-drain-drum': { material: 'waste', speed: 0.95 },
    'pipe-drain-agitator': { material: 'waste', speed: 0.55 },
    'pipe-drain-wt': { material: 'waste', speed: 0.5 },
  },
}

interface RouteRuntime {
  spec: RouteSpecContract
  group: THREE.Group
  mesh: THREE.Mesh
  material: THREE.MeshPhysicalMaterial
  samples: THREE.Vector3[]
  tangents: THREE.Vector3[]
  length: number
  pipeRadius: number
  pulseStartIndex: number
  pulseCount: number
  pulsePhase: number
  active: boolean
  activeMaterial: MaterialStreamId
  speed: number
  reverse: boolean
}

interface ValveRuntime {
  spec: RouteValveContract
  pipeId: string
  role: PartRole
  group: THREE.Group
  indicatorMat: THREE.MeshStandardMaterial
  handwheelOrActuator: THREE.Object3D
  isOpen: boolean
}

interface LiquidPoolRuntime {
  mesh: THREE.Mesh
  surfaceMesh: THREE.Mesh
  surfaceUniforms: {
    uTime: { value: number }
    uColor: { value: THREE.Color }
    uCrestColor: { value: THREE.Color }
    uOpacity: { value: number }
  }
  bodyMat: THREE.MeshPhysicalMaterial
}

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
    if (dirIn.dot(dirOut) > 0.996) {
      path.add(new THREE.LineCurve3(cursor, corner.clone()))
      cursor = corner.clone()
      continue
    }

    const fillet = Math.min(pipeRadius * 2.4, 0.14, lenIn * 0.42, lenOut * 0.42)
    const elbowStart = corner.clone().addScaledVector(dirIn, -fillet)
    const elbowEnd = corner.clone().addScaledVector(dirOut, fillet)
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
    if (tan.lengthSq() < 1e-8) tan.set(1, 0, 0)
    else tan.normalize()
    tangents.push(tan)
  }
  return { samples, tangents }
}

function evaluateRouteLUT(
  route: RouteRuntime,
  u: number,
  outPos: THREE.Vector3,
  outTan: THREE.Vector3,
): void {
  const count = route.samples.length - 1
  const scaled = THREE.MathUtils.clamp(u, 0, 1) * count
  const idx = Math.min(count - 1, Math.floor(scaled))
  const frac = scaled - idx
  outPos.lerpVectors(route.samples[idx], route.samples[idx + 1], frac)
  outTan.lerpVectors(route.tangents[idx], route.tangents[idx + 1], frac).normalize()
}

function findSegmentAttachment(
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
    a.set(...waypoints[i])
    b.set(...waypoints[i + 1])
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

const LIQUID_SURFACE_VERTEX = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying float vWave;
  void main() {
    vUv = uv;
    vec3 p = position;
    float w1 = sin(p.x * 7.5 + uTime * 2.1) * cos(p.z * 6.5 - uTime * 1.7);
    float w2 = sin((p.x - p.z) * 11.0 + uTime * 3.1) * 0.45;
    float disp = (w1 + w2) * 0.0085;
    p.y += disp;
    vWave = disp;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`

const LIQUID_SURFACE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uCrestColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vWave;
  void main() {
    float crest = smoothstep(-0.005, 0.011, vWave);
    vec3 col = mix(uColor, uCrestColor, crest * 0.42);
    float edge = smoothstep(0.0, 0.14, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
    col = mix(uCrestColor, col, 0.45 + 0.55 * edge);
    gl_FragColor = vec4(col, uOpacity);
  }
`

function createUShapedTroughLiquidGeometry(
  lengthX: number,
  radius: number,
  fillFraction: number,
): THREE.BufferGeometry {
  // Trough center axis is at y = 1.65, bottom at y = 1.65 - radius = 0.81
  // Build extruded cross section in YZ plane (rotated onto X) for a smooth U-bottom liquid fill
  const maxHeight = radius * 0.88
  const fillH = Math.max(0.06, maxHeight * THREE.MathUtils.clamp(fillFraction, 0.08, 1.0))
  const yBottom = -radius
  const yTop = yBottom + fillH
  const clampedY = Math.min(yTop, -0.04)
  const halfWidth = Math.sqrt(Math.max(0.01, radius * radius - clampedY * clampedY))

  const shape = new THREE.Shape()
  const segs = 28
  const startAngle = Math.atan2(clampedY, -halfWidth)
  const endAngle = Math.atan2(clampedY, halfWidth)

  shape.moveTo(-halfWidth, clampedY)
  for (let i = 0; i <= segs; i++) {
    // Ensure arc goes along the bottom (-PI/2)
    const angleBottom =
      startAngle < endAngle
        ? THREE.MathUtils.lerp(startAngle, endAngle, i / segs)
        : THREE.MathUtils.lerp(startAngle, endAngle + Math.PI * 2, i / segs)
    const px = Math.cos(angleBottom) * radius
    const py = Math.sin(angleBottom) * radius
    if (i === 0) shape.moveTo(px, py)
    else shape.lineTo(px, py)
  }
  shape.closePath()

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: lengthX,
    bevelEnabled: false,
    curveSegments: 24,
  })
  // Extrude is along +Z in shape space (X=Z_world, Y=Y_world, Z=X_world).
  // Rotate so length is along X centered at 0, and Y stays Y.
  geo.translate(0, 0, -lengthX / 2)
  geo.rotateY(Math.PI / 2)
  return geo
}

/**
 * Contract-driven 6-color process piping network, animated flow pulses,
 * flanges/valves, and dynamic translucent liquid levels in trough, separator, and water tank.
 */
export class PipingAndFlow {
  readonly group = new THREE.Group()
  readonly pipesGroup = new THREE.Group()
  readonly liquidsGroup = new THREE.Group()

  private readonly routes: RouteRuntime[] = []
  private readonly valves: ValveRuntime[] = []
  private readonly auxObjects: THREE.Object3D[] = []
  private readonly pickableObjects: THREE.Object3D[] = []

  private readonly disposableGeometries: THREE.BufferGeometry[] = []
  private readonly disposableMaterials: THREE.Material[] = []

  private readonly flangeMat: THREE.MeshStandardMaterial
  private readonly flangeDarkMat: THREE.MeshStandardMaterial
  private readonly valveBodyMat: THREE.MeshStandardMaterial
  private readonly manualWheelMat: THREE.MeshStandardMaterial
  private readonly autoActuatorMat: THREE.MeshStandardMaterial
  private readonly throttleWheelMat: THREE.MeshStandardMaterial
  private readonly batteryCapMat: THREE.MeshStandardMaterial

  private pulseMesh: THREE.InstancedMesh | null = null
  private totalPulses = 0

  // Dynamic liquid pools
  private troughLiquidGroup = new THREE.Group()
  private troughLiquidMesh: THREE.Mesh
  private troughSurfaceMesh: THREE.Mesh
  private troughLiquidMat: THREE.MeshPhysicalMaterial
  private troughSurfaceUniforms: LiquidPoolRuntime['surfaceUniforms']
  private lastTroughLevelQuantized = -1

  private separatorPool!: LiquidPoolRuntime
  private waterTankPool!: LiquidPoolRuntime

  private theme: ThemeMode = 'light'
  private pipesVisible = true
  private flowParticlesVisible = true
  private auxiliaryVisible = true
  private elapsed = 0

  constructor() {
    this.group.name = 'PIPING_AND_FLOW_ROOT'
    this.pipesGroup.name = 'PROCESS_PIPING_GROUP'
    this.liquidsGroup.name = 'PROCESS_LIQUIDS_GROUP'
    this.group.add(this.pipesGroup, this.liquidsGroup)

    this.flangeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        metalness: 0.84,
        roughness: 0.28,
      }),
    )
    this.flangeDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        metalness: 0.72,
        roughness: 0.42,
      }),
    )
    this.valveBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x475569,
        metalness: 0.78,
        roughness: 0.32,
      }),
    )
    this.manualWheelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc53a3a,
        metalness: 0.25,
        roughness: 0.38,
      }),
    )
    this.autoActuatorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2b82b8,
        metalness: 0.42,
        roughness: 0.32,
      }),
    )
    this.throttleWheelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd97706,
        metalness: 0.32,
        roughness: 0.36,
      }),
    )
    this.batteryCapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x64748b,
        metalness: 0.65,
        roughness: 0.38,
      }),
    )

    // 1. Build battery limit stubs + compact pipe-side mating collars (host flanges are already modeled in GLB)
    this.buildPortFlanges()

    // 2. Build all 19 contract routes + valves
    this.buildAllRoutes()

    // 3. Build instanced flow pulse capsules inside pipes
    this.buildPulseInstancedMesh()

    // 4. Build dynamic liquid pools (Trough, Separator, Water Tank)
    this.troughSurfaceUniforms = {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#7E4BA8') },
      uCrestColor: { value: new THREE.Color('#C4B5FD') },
      uOpacity: { value: 0.68 },
    }
    this.troughLiquidMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#7E4BA8'),
        roughness: 0.18,
        metalness: 0.02,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    this.troughLiquidMesh = new THREE.Mesh(
      createUShapedTroughLiquidGeometry(1.88, 0.835, 0.55),
      this.troughLiquidMat,
    )
    this.troughLiquidMesh.position.set(0, 1.65, 0)
    this.troughLiquidMesh.renderOrder = 2

    const troughSurfGeo = this.trackGeo(new THREE.PlaneGeometry(1.86, 1.38, 20, 16))
    troughSurfGeo.rotateX(-Math.PI / 2)
    const troughSurfMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: this.troughSurfaceUniforms,
        vertexShader: LIQUID_SURFACE_VERTEX,
        fragmentShader: LIQUID_SURFACE_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    this.troughSurfaceMesh = new THREE.Mesh(troughSurfGeo, troughSurfMat)
    this.troughSurfaceMesh.position.set(0, 1.24, 0)
    this.troughSurfaceMesh.renderOrder = 3

    this.troughLiquidGroup.name = 'LIQUID_POOL_TROUGH'
    this.troughLiquidGroup.add(this.troughLiquidMesh, this.troughSurfaceMesh)
    this.tagNonPickable(this.troughLiquidGroup)
    this.liquidsGroup.add(this.troughLiquidGroup)

    this.separatorPool = this.createCylindricalLiquidPool(
      'LIQUID_POOL_SEPARATOR',
      -2.15,
      -0.15,
      0.305,
      0.64,
      0.62,
      '#1B8A6B',
      '#6EE7B7',
    )
    this.waterTankPool = this.createCylindricalLiquidPool(
      'LIQUID_POOL_WATER_TANK',
      -3.65,
      -0.15,
      0.22,
      0.42,
      0.95,
      '#2B82B8',
      '#7DD3FC',
    )

    // Initialize default stage-3 visuals so the first frame already looks alive
    this.applyTelemetry({ stage: 'stage-3', troughLevelPct: 62, separatorLevelPct: 45, waterTankLevelPct: 78 })
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo)
    return geo
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMaterials.push(mat)
    return mat
  }

  private tagNonPickable(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      child.userData = { ...(child.userData as SceneNodeUserData), nonPickable: true }
    })
  }

  private buildPortFlanges(): void {
    for (const port of PORTS_CONTRACT.ports) {
      const r = port.diameter / 2
      const g = new THREE.Group()
      g.name = `FLANGE_${port.portId}`
      g.position.set(...port.xyz)

      const normal = new THREE.Vector3(...port.normal).normalize()
      g.quaternion.setFromUnitVectors(UP_VEC, normal)

      // Pipe-side mating flange sits cleanly against the GLB host flange (offset slightly along +normal to avoid Z-fighting)
      const disc = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(r * 1.56, r * 1.56, 0.016, 18)),
        this.flangeMat,
      )
      disc.position.y = 0.01
      disc.castShadow = true
      g.add(disc)

      const collar = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(r * 1.16, r * 1.22, 0.028, 16)),
        this.flangeMat,
      )
      collar.position.y = 0.022
      g.add(collar)

      const gasket = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(r * 1.48, r * 1.48, 0.004, 18)),
        this.flangeDarkMat,
      )
      gasket.position.y = 0.001
      g.add(gasket)

      // Clean machined end-cap marker for battery limit ports (1-A, 2-A, 3-A, 5-A, 6-A)
      if (port.partId === 'battery-limit') {
        const stub = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(r * 1.05, r * 1.05, 0.055, 16)),
          this.batteryCapMat,
        )
        stub.position.y = -0.026
        g.add(stub)
      }

      const isAux =
        port.partId === 'part-aux-mix-tank' ||
        port.partId === 'part-pump-1' ||
        port.portId === 'PORT_1A'
      if (isAux) {
        this.auxObjects.push(g)
      }

      this.tagNonPickable(g)
      this.pipesGroup.add(g)
    }
  }

  private buildAllRoutes(): void {
    let pulseCursor = 0

    for (const route of PORTS_CONTRACT.routes) {
      const pipeRadius = route.diameter / 2
      const curvePath = buildFilletedPipePath(route.waypoints, pipeRadius)
      const length = Math.max(0.12, curvePath.getLength())
      const tubularSegs = Math.max(18, Math.min(120, Math.round(length * 24)))

      const tubeGeo = this.trackGeo(
        new THREE.TubeGeometry(curvePath, tubularSegs, pipeRadius, 14, false),
      )

      const mat = this.trackMat(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(MATERIAL_STREAM_COLORS[route.defaultMaterial].color),
          metalness: 0.22,
          roughness: 0.4,
          transparent: true,
          opacity: 0.56,
          clearcoat: 0.2,
          clearcoatRoughness: 0.25,
          depthWrite: false,
        }),
      )

      const routeGroup = new THREE.Group()
      routeGroup.name = `ROUTE_${route.pipeId}`

      const tubeMesh = new THREE.Mesh(tubeGeo, mat)
      tubeMesh.name = route.pipeId
      tubeMesh.castShadow = false
      tubeMesh.receiveShadow = true
      tubeMesh.renderOrder = 2

      const ud: SceneNodeUserData = {
        pipeId: route.pipeId,
        partId: route.pipeId,
        partName: route.name,
        role: route.role,
        layer: 'piping',
        materialStream: route.defaultMaterial,
        cameraPreset: route.role === 'core' ? 'drum-core' : 'overview',
      }
      tubeMesh.userData = ud
      routeGroup.add(tubeMesh)
      this.pickableObjects.push(tubeMesh)

      // Build inline valves along this route
      for (const v of route.valves) {
        this.buildInlineValve(v, route, routeGroup, pipeRadius)
      }

      if (route.role === 'auxiliary') {
        this.auxObjects.push(routeGroup)
      }

      this.pipesGroup.add(routeGroup)

      // Pre-sample uniform arc-length LUT for zero-allocation pulse streaming
      const lutDivisions = Math.max(16, Math.min(120, Math.round(length * 20)))
      const { samples, tangents } = sampleCurveLUT(curvePath, lutDivisions)
      const pulseCount = Math.max(3, Math.min(18, Math.round(length * 3.4)))

      this.routes.push({
        spec: route,
        group: routeGroup,
        mesh: tubeMesh,
        material: mat,
        samples,
        tangents,
        length,
        pipeRadius,
        pulseStartIndex: pulseCursor,
        pulseCount,
        pulsePhase: Math.random(),
        active: false,
        activeMaterial: route.defaultMaterial,
        speed: 1.0,
        reverse: false,
      })

      pulseCursor += pulseCount
    }

    this.totalPulses = pulseCursor
  }

  private buildInlineValve(
    v: RouteValveContract,
    route: RouteSpecContract,
    parentGroup: THREE.Group,
    pipeRadius: number,
  ): void {
    const target = new THREE.Vector3(...v.xyz)
    const { point, tangent } = findSegmentAttachment(route.waypoints, target)

    const vg = new THREE.Group()
    vg.name = `VALVE_${v.code}`
    vg.position.copy(point)
    vg.quaternion.setFromUnitVectors(UP_VEC, tangent)

    const body = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(pipeRadius * 1.48, pipeRadius * 1.48, 0.13, 16)),
      this.valveBodyMat,
    )
    body.castShadow = true
    vg.add(body)

    const flangeGeo = this.trackGeo(
      new THREE.CylinderGeometry(pipeRadius * 1.78, pipeRadius * 1.78, 0.018, 16),
    )
    for (const dy of [-0.068, 0.068]) {
      const fl = new THREE.Mesh(flangeGeo, this.flangeMat)
      fl.position.y = dy
      vg.add(fl)
    }

    // Orient bonnet roughly toward +Y / +Z for crisp legibility
    const bonnetHolder = new THREE.Group()
    const invQ = vg.quaternion.clone().invert()
    const desiredDir = new THREE.Vector3(0, 0.65, 0.75).normalize().applyQuaternion(invQ)
    desiredDir.y = 0
    if (desiredDir.lengthSq() < 1e-4) desiredDir.set(1, 0, 0)
    else desiredDir.normalize()
    bonnetHolder.quaternion.setFromUnitVectors(UP_VEC, desiredDir)

    const stem = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.016, 0.022, 0.085, 12)),
      this.flangeMat,
    )
    stem.position.y = 0.055
    bonnetHolder.add(stem)

    const indicatorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        emissive: 0x334155,
        emissiveIntensity: 0.2,
        roughness: 0.28,
        metalness: 0.2,
      }),
    )
    const statusRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.025, 0.006, 8, 18)),
      indicatorMat,
    )
    statusRing.rotation.x = Math.PI / 2
    statusRing.position.y = 0.075
    bonnetHolder.add(statusRing)

    let topObj: THREE.Object3D
    if (v.type === 'auto') {
      // Compact pneumatic/electric actuator box
      const actuator = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.068, 14)),
        this.autoActuatorMat,
      )
      actuator.position.y = 0.12
      actuator.castShadow = true
      bonnetHolder.add(actuator)
      topObj = actuator
    } else {
      // Classic industrial handwheel (red for manual, amber for throttle)
      const wheelGroup = new THREE.Group()
      wheelGroup.position.y = 0.105
      const wheelMat = v.type === 'throttle' ? this.throttleWheelMat : this.manualWheelMat
      const rim = new THREE.Mesh(
        this.trackGeo(new THREE.TorusGeometry(0.048, 0.0075, 8, 20)),
        wheelMat,
      )
      rim.rotation.x = Math.PI / 2
      wheelGroup.add(rim)
      const spoke = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.092, 0.008, 0.008)),
        wheelMat,
      )
      wheelGroup.add(spoke)
      const spoke2 = spoke.clone()
      spoke2.rotation.y = Math.PI / 2
      wheelGroup.add(spoke2)
      bonnetHolder.add(wheelGroup)
      topObj = wheelGroup
    }

    vg.add(bonnetHolder)
    this.tagNonPickable(vg)
    parentGroup.add(vg)

    this.valves.push({
      spec: v,
      pipeId: route.pipeId,
      role: route.role,
      group: vg,
      indicatorMat,
      handwheelOrActuator: topObj,
      isOpen: false,
    })
  }

  private buildPulseInstancedMesh(): void {
    if (this.totalPulses <= 0) return
    const capsuleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.5, 2.8, 4, 10))
    const pulseMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        toneMapped: false,
        depthWrite: false,
      }),
    )

    const inst = new THREE.InstancedMesh(capsuleGeo, pulseMat, this.totalPulses)
    inst.name = 'PIPE_FLOW_PULSES'
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    inst.frustumCulled = false
    inst.renderOrder = 4
    this.tagNonPickable(inst)

    // Initialize hidden zero-scale matrices
    _tmpScale.set(0, 0, 0)
    _tmpMatrix.compose(_tmpPos.set(0, -100, 0), _tmpQuat.identity(), _tmpScale)
    for (let i = 0; i < this.totalPulses; i++) {
      inst.setMatrixAt(i, _tmpMatrix)
      inst.setColorAt(i, _tmpColor.setHex(0x38bdf8))
    }
    inst.instanceMatrix.needsUpdate = true
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true

    this.pulseMesh = inst
    this.pipesGroup.add(inst)
  }

  private createCylindricalLiquidPool(
    name: string,
    cx: number,
    cz: number,
    radius: number,
    bottomY: number,
    maxHeight: number,
    baseHex: string,
    crestHex: string,
  ): LiquidPoolRuntime {
    const g = new THREE.Group()
    g.name = name

    const bodyGeo = this.trackGeo(new THREE.CylinderGeometry(radius, radius, 1, 28, 1, false))
    const bodyMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(baseHex),
        roughness: 0.16,
        metalness: 0.02,
        transparent: true,
        opacity: 0.54,
        depthWrite: false,
      }),
    )
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat)
    const initialH = maxHeight * 0.5
    bodyMesh.scale.set(1, initialH, 1)
    bodyMesh.position.set(cx, bottomY + initialH / 2, cz)
    bodyMesh.userData = { bottomY, maxHeight, nonPickable: true }
    bodyMesh.renderOrder = 2

    const surfaceUniforms = {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(baseHex) },
      uCrestColor: { value: new THREE.Color(crestHex) },
      uOpacity: { value: 0.72 },
    }
    const surfGeo = this.trackGeo(new THREE.CircleGeometry(radius * 0.99, 28))
    surfGeo.rotateX(-Math.PI / 2)
    const surfMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: surfaceUniforms,
        vertexShader: LIQUID_SURFACE_VERTEX,
        fragmentShader: LIQUID_SURFACE_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    const surfaceMesh = new THREE.Mesh(surfGeo, surfMat)
    surfaceMesh.position.set(cx, bottomY + initialH + 0.004, cz)
    surfaceMesh.renderOrder = 3

    g.add(bodyMesh, surfaceMesh)
    this.tagNonPickable(g)
    this.liquidsGroup.add(g)

    return {
      mesh: bodyMesh,
      surfaceMesh,
      surfaceUniforms,
      bodyMat,
    }
  }

  setTheme(theme: ThemeMode): void {
    this.theme = theme
    this.refreshRouteMaterials()
  }

  /**
   * Keeps procedural liquid pools & valve-head vacuum pipe cleanly synchronized with view modes:
   * - In `exploded` mode: hide procedural liquid pools so no floating green/purple liquid hangs in midair.
   * - In `full-cut` mode: hide `pipe-drum-sep` and its mating flange on `VALVE_HEAD_STATOR` so sliding
   *   the stator outward along -X never leaves a misaligned floating pipe stub behind.
   */
  setViewMode(mode: 'assembled' | 'half-cut' | 'full-cut' | 'exploded'): void {
    this.liquidsGroup.visible = mode !== 'exploded'
    const hideValvePipe = mode === 'full-cut' || mode === 'exploded'
    for (const route of this.routes) {
      if (route.spec.pipeId === 'pipe-drum-sep') {
        route.group.visible = !hideValvePipe
      }
    }
    const vacFlange = this.pipesGroup.getObjectByName('FLANGE_P-DRUM-VAC-OUT')
    if (vacFlange) vacFlange.visible = !hideValvePipe
    this.refreshRouteMaterials()
  }

  setVisible(pipesVisible: boolean, auxiliaryVisible: boolean, flowParticlesVisible = true): void {
    this.pipesVisible = pipesVisible
    this.auxiliaryVisible = auxiliaryVisible
    this.flowParticlesVisible = flowParticlesVisible
    this.pipesGroup.visible = pipesVisible
    if (this.pulseMesh) {
      this.pulseMesh.visible = pipesVisible && flowParticlesVisible
    }
    for (const obj of this.auxObjects) {
      obj.visible = auxiliaryVisible
    }
  }

  getPickableObjects(): THREE.Object3D[] {
    return this.pipesVisible ? this.pickableObjects : []
  }

  private normalizeTelemetry(input: SceneTelemetrySnapshot | TelemetryFrame): SceneTelemetrySnapshot {
    if ('stageId' in input && 'mechanical' in input && 'pipes' in input) {
      const frame = input as TelemetryFrame
      const activePipesMap: Record<string, PipeTelemetryState> = {}
      for (const [pipeId, state] of Object.entries(frame.pipes)) {
        activePipesMap[pipeId] = {
          active: state.active,
          material: state.material,
          speed: Math.max(0.45, Math.min(1.6, state.flowRate > 0 ? 0.5 + state.flowRate * 0.75 : 0.8)),
          reverse: state.direction === 'reverse',
        }
      }
      const valvesMap: Record<string, boolean | number> = {}
      for (const [vId, vState] of Object.entries(frame.valves)) {
        valvesMap[vId] = vState !== 'closed'
      }
      const m = frame.mechanical
      return {
        stage: frame.stageId,
        troughLevelPct: m.troughLevelPct,
        separatorLevelPct: m.separatorLevelNormalized * 100,
        waterTankLevelPct: m.waterTankLevelNormalized * 100,
        troughMaterial: m.troughMaterial === 'none' ? undefined : m.troughMaterial,
        separatorMaterial: m.separatorMaterial === 'none' ? undefined : m.separatorMaterial,
        activePipes: activePipesMap,
        valves: valvesMap,
        tags: frame.tags,
      }
    }
    return input as SceneTelemetrySnapshot
  }

  private resolveStageDefault(stage?: StageId): Record<string, { material: MaterialStreamId; speed: number }> {
    if (!stage) return STAGE_DEFAULT_PIPES['stage-3']
    const key = stage.toLowerCase()
    if (STAGE_DEFAULT_PIPES[key]) return STAGE_DEFAULT_PIPES[key]
    if (key.includes('1')) return STAGE_DEFAULT_PIPES['stage-1']
    if (key.includes('2b')) return STAGE_DEFAULT_PIPES['stage-2b']
    if (key.includes('2')) return STAGE_DEFAULT_PIPES['stage-2a']
    if (key.includes('4b')) return STAGE_DEFAULT_PIPES['stage-4b']
    if (key.includes('4')) return STAGE_DEFAULT_PIPES['stage-4a']
    return STAGE_DEFAULT_PIPES['stage-3']
  }

  applyTelemetry(input: SceneTelemetrySnapshot | TelemetryFrame): void {
    const snapshot = this.normalizeTelemetry(input)
    const stageMap = this.resolveStageDefault(snapshot.stage)
    const explicit = snapshot.activePipes

    for (const route of this.routes) {
      const id = route.spec.pipeId
      if (Array.isArray(explicit)) {
        const isActive = explicit.includes(id)
        route.active = isActive
        route.activeMaterial = stageMap[id]?.material ?? route.spec.defaultMaterial
        route.speed = stageMap[id]?.speed ?? 1.0
        route.reverse = false
      } else if (explicit && typeof explicit === 'object') {
        const entry = explicit[id]
        if (typeof entry === 'boolean') {
          route.active = entry
          route.activeMaterial = stageMap[id]?.material ?? route.spec.defaultMaterial
          route.speed = stageMap[id]?.speed ?? 1.0
          route.reverse = false
        } else if (entry && typeof entry === 'object') {
          const state = entry as PipeTelemetryState
          route.active = state.active
          route.activeMaterial = state.material ?? stageMap[id]?.material ?? route.spec.defaultMaterial
          route.speed = state.speed ?? 1.0
          route.reverse = Boolean(state.reverse)
        } else {
          route.active = false
          route.activeMaterial = route.spec.defaultMaterial
          route.speed = 1.0
          route.reverse = false
        }
      } else {
        const fallback = stageMap[id]
        route.active = Boolean(fallback)
        route.activeMaterial = fallback?.material ?? route.spec.defaultMaterial
        route.speed = fallback?.speed ?? 1.0
        route.reverse = false
      }
    }

    // Update valve visual indicators
    const valveMap = snapshot.valves
    for (const v of this.valves) {
      let open = false
      if (valveMap) {
        const val = valveMap[v.spec.valveId] ?? valveMap[v.spec.code]
        if (typeof val === 'boolean') open = val
        else if (typeof val === 'number') open = val > 0.02
      } else {
        const parentRoute = this.routes.find((r) => r.spec.pipeId === v.pipeId)
        open = Boolean(parentRoute?.active)
      }
      v.isOpen = open
      if (open) {
        v.indicatorMat.color.setHex(0x10b981)
        v.indicatorMat.emissive.setHex(0x059669)
        v.indicatorMat.emissiveIntensity = this.theme === 'dark' ? 1.15 : 0.65
      } else {
        v.indicatorMat.color.setHex(0x94a3b8)
        v.indicatorMat.emissive.setHex(0x1e293b)
        v.indicatorMat.emissiveIntensity = 0.12
      }
    }

    this.refreshRouteMaterials()
    this.updateLiquidPools(snapshot)
  }

  private refreshRouteMaterials(): void {
    const isDark = this.theme === 'dark'

    for (const route of this.routes) {
      const palette = MATERIAL_STREAM_COLORS[route.active ? route.activeMaterial : route.spec.defaultMaterial]
      if (route.active) {
        route.material.color.set(palette.color)
        route.material.emissive.set(palette.emissive)
        route.material.emissiveIntensity = isDark ? 0.45 : 0.12
        route.material.opacity = isDark ? 0.52 : 0.62
        route.material.metalness = 0.18
        route.material.roughness = 0.36
      } else {
        // Art-director P1: tint idle pipes subtly with their ports.json material color (roughness 0.4)
        // so white-on-white pipes never vanish on the bright studio canvas while still clearly secondary to active streams
        route.material.color
          .set(palette.color)
          .lerp(new THREE.Color(isDark ? 0x475569 : 0x94a3b8), 0.58)
        route.material.emissive.setHex(0x000000)
        route.material.emissiveIntensity = 0
        route.material.opacity = route.spec.role === 'auxiliary' ? 0.32 : 0.46
        route.material.metalness = 0.25
        route.material.roughness = 0.4
      }
    }
  }

  private updateLiquidPools(snapshot: SceneTelemetrySnapshot): void {
    const rawLevel =
      snapshot.troughLevelPct ??
      (typeof snapshot.tags?.['LI-01'] === 'number' ? (snapshot.tags['LI-01'] as number) : 60)
    const troughLevelNorm = THREE.MathUtils.clamp(rawLevel / 100, 0.0, 1.0)

    // Determine trough fluid color from stage or override
    let troughStream: MaterialStreamId = snapshot.troughMaterial ?? 'slurry'
    if (!snapshot.troughMaterial && snapshot.stage) {
      const s = snapshot.stage.toLowerCase()
      if (s.includes('2')) troughStream = 'diatomite'
      else if (s.includes('1')) troughStream = 'water'
      else if (s.includes('4b')) troughStream = 'waste'
      else troughStream = 'slurry'
    }

    const troughPalette = MATERIAL_STREAM_COLORS[troughStream]
    this.troughLiquidMat.color.set(troughPalette.color)
    this.troughSurfaceUniforms.uColor.value.set(troughPalette.color)
    this.troughSurfaceUniforms.uCrestColor.value
      .set(troughPalette.color)
      .lerp(new THREE.Color(0xffffff), 0.42)

    this.troughLiquidGroup.visible = troughLevelNorm > 0.03
    if (this.troughLiquidGroup.visible) {
      const quantized = Math.round(troughLevelNorm * 40)
      if (quantized !== this.lastTroughLevelQuantized) {
        this.lastTroughLevelQuantized = quantized
        const oldGeo = this.troughLiquidMesh.geometry
        this.troughLiquidMesh.geometry = createUShapedTroughLiquidGeometry(
          1.88,
          0.835,
          troughLevelNorm,
        )
        oldGeo.dispose()
      }
      const radius = 0.835
      const fillH = Math.max(0.06, radius * 0.88 * troughLevelNorm)
      const topLocalY = Math.min(-radius + fillH, -0.04)
      const halfW = Math.sqrt(Math.max(0.02, radius * radius - topLocalY * topLocalY))
      this.troughSurfaceMesh.position.y = 1.65 + topLocalY + 0.005
      this.troughSurfaceMesh.scale.set(1, 1, (halfW * 1.96) / 1.38)
    }

    // Separator liquid pool
    const sepPct =
      snapshot.separatorLevelPct ??
      (typeof snapshot.tags?.['LI-02'] === 'number' ? (snapshot.tags['LI-02'] as number) : 42)
    const sepNorm = THREE.MathUtils.clamp(sepPct / 100, 0.06, 0.92)
    const sepStream: MaterialStreamId =
      snapshot.separatorMaterial ??
      (snapshot.stage?.toLowerCase().includes('2') ? 'water' : 'filtrate')
    this.updateCylindricalPool(this.separatorPool, sepNorm, sepStream)

    // Seal water tank liquid pool
    const wtNorm = THREE.MathUtils.clamp((snapshot.waterTankLevelPct ?? 78) / 100, 0.1, 0.94)
    this.updateCylindricalPool(this.waterTankPool, wtNorm, 'water')
  }

  private updateCylindricalPool(
    pool: LiquidPoolRuntime,
    levelNorm: number,
    stream: MaterialStreamId,
  ): void {
    const bottomY = (pool.mesh.userData.bottomY as number) ?? 0.5
    const maxHeight = (pool.mesh.userData.maxHeight as number) ?? 0.8
    const h = Math.max(0.05, maxHeight * levelNorm)
    pool.mesh.scale.set(1, h, 1)
    pool.mesh.position.y = bottomY + h / 2
    pool.surfaceMesh.position.y = bottomY + h + 0.004

    const palette = MATERIAL_STREAM_COLORS[stream]
    pool.bodyMat.color.set(palette.color)
    pool.surfaceUniforms.uColor.value.set(palette.color)
    pool.surfaceUniforms.uCrestColor.value
      .set(palette.color)
      .lerp(new THREE.Color(0xffffff), 0.45)
  }

  update(dt: number, paused = false): void {
    const stepDt = paused ? 0 : Math.min(dt, 0.05)
    this.elapsed += stepDt

    this.troughSurfaceUniforms.uTime.value = this.elapsed
    this.separatorPool.surfaceUniforms.uTime.value = this.elapsed
    this.waterTankPool.surfaceUniforms.uTime.value = this.elapsed

    if (!this.pulseMesh) return
    const inst = this.pulseMesh
    let dirtyMatrix = false
    let dirtyColor = false

    for (const route of this.routes) {
      const visibleRoute =
        this.pipesVisible &&
        this.flowParticlesVisible &&
        route.group.visible &&
        (route.spec.role !== 'auxiliary' || this.auxiliaryVisible)
      const isStreaming = visibleRoute && route.active

      if (isStreaming) {
        const travelSpeedMps = 0.72 * route.speed
        const du = (travelSpeedMps / Math.max(route.length, 0.3)) * stepDt
        route.pulsePhase = (route.pulsePhase + (route.reverse ? -du : du) + 1) % 1
      }

      const palette = MATERIAL_STREAM_COLORS[route.activeMaterial]
      _tmpColor.setHex(palette.pulseHex)
      if (this.theme === 'light') {
        // Slightly deepen pulse color on bright studio background for crisp readability
        _tmpColor.lerp(new THREE.Color(palette.color), 0.45)
      }

      for (let i = 0; i < route.pulseCount; i++) {
        const idx = route.pulseStartIndex + i
        if (!isStreaming) {
          _tmpScale.set(0, 0, 0)
          _tmpMatrix.compose(_tmpPos.set(0, -100, 0), _tmpQuat.identity(), _tmpScale)
          inst.setMatrixAt(idx, _tmpMatrix)
          dirtyMatrix = true
          continue
        }

        const u = (route.pulsePhase + i / route.pulseCount) % 1
        evaluateRouteLUT(route, u, _tmpPos, _tmpTan)
        _tmpQuat.setFromUnitVectors(UP_VEC, _tmpTan)
        const r = route.pipeRadius * 0.62
        const lenScale = Math.min(route.length * 0.08, 0.055)
        _tmpScale.set(r, lenScale, r)
        _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale)
        inst.setMatrixAt(idx, _tmpMatrix)
        inst.setColorAt(idx, _tmpColor)
        dirtyMatrix = true
        dirtyColor = true
      }
    }

    if (dirtyMatrix) inst.instanceMatrix.needsUpdate = true
    if (dirtyColor && inst.instanceColor) inst.instanceColor.needsUpdate = true
  }

  dispose(): void {
    this.troughLiquidMesh.geometry.dispose()
    for (const geo of this.disposableGeometries) geo.dispose()
    for (const mat of this.disposableMaterials) mat.dispose()
  }
}
