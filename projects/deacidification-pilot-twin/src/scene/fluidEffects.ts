import * as THREE from 'three'
import type { EquipmentId, PlantSnapshot } from '@/core/tags'
import type { LayerVisibilityState, SceneNodeUserData, ThemeMode } from './types'

export interface FluidEffectsLiquidAnchors {
  reactorLiquid?: THREE.Object3D | null
  settler1Oil?: THREE.Object3D | null
  settler1Enzyme?: THREE.Object3D | null
  settler2Oil?: THREE.Object3D | null
  settler2Enzyme?: THREE.Object3D | null
}

export interface FluidEffectsUpdateContext {
  soloTarget?: EquipmentId | null
  theme?: ThemeMode
  simPaused?: boolean
  reducedMotion?: boolean
}

function tagNonPickable(obj: THREE.Object3D, layer: 'liquid' | 'instruments', equipmentId: EquipmentId): void {
  const ud: SceneNodeUserData = { equipmentId, layer, nonPickable: true }
  obj.userData = { ...obj.userData, ...ud }
  obj.traverse((child) => {
    child.userData = { ...child.userData, ...ud }
  })
}

/**
 * Generates a soft radial glowing Gaussian circle texture for micro-bubbles & droplets.
 */
function createSoftGlowParticleTexture(): THREE.CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to create 2D canvas context for fluid particle texture')

  const half = size / 2
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half)
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)')
  grad.addColorStop(0.32, 'rgba(255, 252, 240, 0.82)')
  grad.addColorStop(0.68, 'rgba(255, 240, 200, 0.25)')
  grad.addColorStop(1.0, 'rgba(255, 240, 200, 0.0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Generates a soft layered volumetric steam cloud texture for PSV-01 relief plume.
 */
function createSteamPuffTexture(): THREE.CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to create 2D canvas context for steam puff texture')

  ctx.clearRect(0, 0, size, size)
  const blobs: [number, number, number, number][] = [
    [64, 64, 54, 0.72],
    [48, 56, 36, 0.45],
    [80, 60, 34, 0.42],
    [62, 48, 32, 0.38],
    [68, 76, 34, 0.35],
  ]

  for (const [cx, cy, r, a] of blobs) {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    grad.addColorStop(0.0, `rgba(255, 248, 246, ${a})`)
    grad.addColorStop(0.45, `rgba(248, 215, 215, ${a * 0.55})`)
    grad.addColorStop(0.8, `rgba(239, 140, 140, ${a * 0.18})`)
    grad.addColorStop(1.0, 'rgba(239, 68, 68, 0.0)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Creates a multi-ring polar disc geometry in the XZ plane (radius R)
 * so the vertex shader can displace a smooth parabolic vortex funnel & spiral ripples.
 */
function createPolarDiscGeometry(radius: number, radialSegs = 26, angularSegs = 64): THREE.BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  // Center vertex (index 0)
  positions.push(0, 0, 0)
  normals.push(0, 1, 0)
  uvs.push(0.5, 0.5)

  for (let ir = 1; ir <= radialSegs; ir++) {
    const rFrac = ir / radialSegs
    const r = radius * rFrac
    for (let ia = 0; ia <= angularSegs; ia++) {
      const theta = (ia / angularSegs) * Math.PI * 2
      const x = Math.cos(theta) * r
      const z = Math.sin(theta) * r
      positions.push(x, 0, z)
      normals.push(0, 1, 0)
      uvs.push(0.5 + (x / (2 * radius)), 0.5 + (z / (2 * radius)))
    }
  }

  const ringStride = angularSegs + 1
  // Inner fan connecting center vertex 0 to ring 1
  for (let ia = 0; ia < angularSegs; ia++) {
    indices.push(0, 1 + ia + 1, 1 + ia)
  }
  // Outer concentric rings
  for (let ir = 1; ir < radialSegs; ir++) {
    const rowA = 1 + (ir - 1) * ringStride
    const rowB = 1 + ir * ringStride
    for (let ia = 0; ia < angularSegs; ia++) {
      const a = rowA + ia
      const b = rowA + ia + 1
      const c = rowB + ia
      const d = rowB + ia + 1
      indices.push(a, b, d, a, d, c)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  return geo
}

const VORTEX_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAgitatorNorm;
  uniform float uHomogNorm;
  uniform float uRadius;

  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying float vRadialNorm;
  varying float vRipple;
  varying float vAngle;

  float sampleHeight(vec2 p) {
    float r = length(p) / max(uRadius, 0.001);
    float theta = atan(p.y, p.x);

    // Parabolic central vortex funnel driven by central agitator + homogenizer swirl
    float swirlEnergy = clamp(uAgitatorNorm * 0.72 + uHomogNorm * 0.45, 0.0, 1.35);
    float funnel = -0.15 * swirlEnergy * exp(-r * r * 5.8);

    // Spiral rotating wave arms radiating from impeller blades
    float spiralPhase = theta * 3.0 - r * 11.5 + uTime * (1.8 + uAgitatorNorm * 4.4);
    float spiral = 0.022 * swirlEnergy * sin(spiralPhase) * smoothstep(0.05, 0.35, r) * (1.0 - smoothstep(0.75, 1.0, r));

    // Dual lateral high-shear micro-disturbance zones around homogenizer heads (x = +/-0.64)
    float dL = length(p - vec2(-0.64, 0.0));
    float dR = length(p - vec2(0.64, 0.0));
    float shearL = sin(dL * 26.0 - uTime * (5.0 + uHomogNorm * 10.0)) * exp(-dL * 4.5);
    float shearR = sin(dR * 26.0 - uTime * (5.0 + uHomogNorm * 10.0)) * exp(-dR * 4.5);
    float shearRipple = 0.016 * uHomogNorm * (shearL + shearR);

    // Subtle capillary surface micro-shimmer
    float capillary = 0.004 * (0.25 + swirlEnergy) * sin(p.x * 12.0 + uTime * 2.1) * cos(p.y * 12.0 - uTime * 1.8);

    return funnel + spiral + shearRipple + capillary;
  }

  void main() {
    vec2 p = position.xz;
    float h = sampleHeight(p);
    float eps = 0.02;
    float hx = sampleHeight(p + vec2(eps, 0.0));
    float hz = sampleHeight(p + vec2(0.0, eps));

    vec3 displaced = vec3(position.x, position.y + h, position.z);
    vec3 localNormal = normalize(vec3(h - hx, eps, h - hz));

    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * localNormal);
    vRadialNorm = clamp(length(p) / max(uRadius, 0.001), 0.0, 1.0);
    vRipple = h;
    vAngle = atan(p.y, p.x);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

const VORTEX_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPurity;
  uniform float uTempNorm;
  uniform float uHomogNorm;
  uniform float uOpacity;
  uniform float uDarkMode;

  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying float vRadialNorm;
  varying float vRipple;
  varying float vAngle;

  void main() {
    vec3 N = normalize(vNormalDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L1 = normalize(vec3(0.45, 0.82, 0.35));
    vec3 L2 = normalize(vec3(-0.6, 0.45, -0.5));

    // Rich, saturated amber-gold oil color (deep enough to avoid Bloom whiteout while keeping internal impellers legible)
    vec3 rawAmber = vec3(0.46, 0.21, 0.04);
    vec3 pureGold = vec3(0.76, 0.46, 0.09);
    vec3 baseCol = mix(rawAmber, pureGold, clamp(uPurity, 0.0, 1.0));

    // Subtle warm thermal glow from jacket temperature TIC-01
    vec3 thermalWarm = vec3(0.86, 0.28, 0.06);
    baseCol = mix(baseCol, thermalWarm, clamp((uTempNorm - 0.55) * 0.52, 0.0, 0.34));

    // Stronger central funnel shading + trough/crest contrast for crisp spiral ripple readability
    float centerDepth = mix(0.42, 0.98, smoothstep(0.0, 0.78, vRadialNorm));
    float rippleShade = 1.0 + clamp(vRipple * 11.5, -0.34, 0.42);
    vec3 col = baseCol * centerDepth * rippleShade;

    // Fine golden-amber emulsification vortex streaks driven by high-shear homogenizers
    float swirlArm = sin(vAngle * 3.0 - vRadialNorm * 13.5 + uTime * 3.4);
    float crestMask = smoothstep(0.62, 0.97, swirlArm) * (0.24 + 0.76 * uHomogNorm) * smoothstep(0.08, 0.44, vRadialNorm);
    float troughMask = smoothstep(0.62, 0.97, -swirlArm) * smoothstep(0.08, 0.5, vRadialNorm);
    col = mix(col, vec3(0.95, 0.72, 0.26), crestMask * 0.42);
    col *= (1.0 - troughMask * 0.22);

    // Tight specular & rich amber Fresnel rim (only sharp wave crests gently cross Bloom threshold 0.94)
    float diff = max(dot(N, L1), 0.0) * 0.62 + 0.26;
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float spec1 = pow(max(dot(N, H1), 0.0), 68.0);
    float spec2 = pow(max(dot(N, H2), 0.0), 42.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);

    float darkLift = mix(0.45, 0.92, uDarkMode);
    vec3 lit = col * diff
      + vec3(1.0, 0.84, 0.46) * (spec1 * 0.82 * darkLift)
      + vec3(0.42, 0.76, 0.98) * (spec2 * 0.24 * darkLift)
      + vec3(0.96, 0.62, 0.14) * (fresnel * (0.36 + 0.28 * uDarkMode));

    // Crisp amber outer meniscus contacting reactor wall (subtle selective glow without washing out wall)
    float wallRim = smoothstep(0.87, 0.995, vRadialNorm);
    lit += vec3(0.98, 0.68, 0.18) * wallRim * (0.18 + 0.3 * uDarkMode);

    // Selective micro-shimmer strictly on steep vortex wave ridges
    lit += vec3(1.0, 0.86, 0.48) * smoothstep(0.012, 0.036, vRipple) * (0.28 + 0.22 * uDarkMode);

    gl_FragColor = vec4(lit, uOpacity);
  }
`

interface BubbleParticle {
  side: -1 | 1
  angle: number
  radius: number
  yNorm: number
  speed: number
  radialSpeed: number
}

interface SettlerDroplet {
  kind: 'oil' | 'enzyme'
  angle: number
  radius: number
  y: number
  speed: number
  driftPhase: number
}

interface SettlerPhaseVisual {
  equipmentId: 'SETTLER_1' | 'SETTLER_2'
  centerX: number
  centerZ: number
  levelTag: 'LI-05' | 'LI-06'
  oilRatioTag: 'LG-01' | 'LG-02'
  group: THREE.Group
  droplets: SettlerDroplet[]
  pointsGeo: THREE.BufferGeometry
  pointsMat: THREE.PointsMaterial
  meniscusRing: THREE.Mesh
  meniscusRingMat: THREE.MeshStandardMaterial
  meniscusDisc: THREE.Mesh
  meniscusDiscMat: THREE.MeshBasicMaterial
}

interface SteamPuff {
  sprite: THREE.Sprite
  mat: THREE.SpriteMaterial
  age: number
  life: number
  driftX: number
  driftZ: number
  spinSpeed: number
}

/**
 * Micro-physics fluid visual effects suite for the 100 L deacidification pilot plant:
 * 1) R-201 GLSL parabolic vortex liquid surface shader (SI-01A / SI-01 / AI-01 / TIC-01 driven)
 * 2) R-201 high-shear emulsification micro-bubble cloud (dissipates cleanly on LI-03 dry-run trip)
 * 3) S-301 & S-302 dual-phase oil-rising / enzyme-settling micro-droplets + luminous meniscus ring
 * 4) PSV-01 soft volumetric rising & expanding relief steam plume
 */
export class FluidEffects {
  readonly group = new THREE.Group()

  private readonly reactorGroup = new THREE.Group()
  private readonly psvGroup = new THREE.Group()
  private readonly settlerVisuals: SettlerPhaseVisual[] = []

  private readonly vortexMesh: THREE.Mesh
  private readonly vortexUniforms: {
    uTime: { value: number }
    uAgitatorNorm: { value: number }
    uHomogNorm: { value: number }
    uRadius: { value: number }
    uPurity: { value: number }
    uTempNorm: { value: number }
    uOpacity: { value: number }
    uDarkMode: { value: number }
  }

  private readonly bubbleParticles: BubbleParticle[] = []
  private readonly bubbleGeo: THREE.BufferGeometry
  private readonly bubbleMat: THREE.PointsMaterial
  private bubbleIntensity = 0

  private readonly steamPuffs: SteamPuff[] = []
  private readonly steamTex: THREE.CanvasTexture
  private readonly glowParticleTex: THREE.CanvasTexture

  private readonly disposableGeometries: THREE.BufferGeometry[] = []
  private readonly disposableMaterials: THREE.Material[] = []

  private theme: ThemeMode = 'dark'
  private simTime = 0

  // Reactor world coordinates (matching equipment-tree.json origin [-3.4, 0.14, 0.2])
  private readonly reactorX = -3.4
  private readonly reactorZ = 0.2
  private readonly reactorLiquidBottomWorldY = 0.14 + 0.82
  private readonly reactorLiquidMaxH = 2.05

  // Settler liquid vertical bounds in world Y (skid 0.14 + local 0.92 = 1.06)
  private readonly settlerBaseBottomY = 1.06
  private readonly settlerMaxH = 2.05

  // PSV-01 relief nozzle world coordinates (ports.json P-R201-PSV [-2.38, 3.56, 0.45])
  private readonly psvOrigin = new THREE.Vector3(-2.38, 3.74, 0.45)

  constructor(scene?: THREE.Scene) {
    this.group.name = 'FLUID_EFFECTS_ROOT'
    this.reactorGroup.name = 'FLUID_FX_R201'
    this.psvGroup.name = 'FLUID_FX_PSV01'
    this.group.add(this.reactorGroup, this.psvGroup)

    this.glowParticleTex = createSoftGlowParticleTexture()
    this.steamTex = createSteamPuffTexture()

    // 1. R-201 GLSL Vortex Surface
    this.vortexUniforms = {
      uTime: { value: 0 },
      uAgitatorNorm: { value: 0.6 },
      uHomogNorm: { value: 0.65 },
      uRadius: { value: 1.05 },
      uPurity: { value: 0.7 },
      uTempNorm: { value: 0.25 },
      uOpacity: { value: 0.95 },
      uDarkMode: { value: 1.0 },
    }
    const vortexGeo = this.trackGeo(createPolarDiscGeometry(1.05, 26, 64))
    const vortexMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: this.vortexUniforms,
        vertexShader: VORTEX_VERTEX_SHADER,
        fragmentShader: VORTEX_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    this.vortexMesh = new THREE.Mesh(vortexGeo, vortexMat)
    this.vortexMesh.name = 'R201_VORTEX_SURFACE'
    this.vortexMesh.position.set(this.reactorX, this.reactorLiquidBottomWorldY + 1.4, this.reactorZ)
    this.vortexMesh.renderOrder = 3
    this.reactorGroup.add(this.vortexMesh)

    // 2. R-201 High-Shear Emulsification Micro-Bubble Cloud
    const bubbleCount = 180
    const bPos = new Float32Array(bubbleCount * 3)
    const bCol = new Float32Array(bubbleCount * 3)
    const goldA = new THREE.Color(0xfef08a)
    const goldB = new THREE.Color(0xf59e0b)
    const tmpCol = new THREE.Color()

    for (let i = 0; i < bubbleCount; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1
      this.bubbleParticles.push({
        side,
        angle: Math.random() * Math.PI * 2,
        radius: 0.08 + Math.random() * 0.34,
        yNorm: Math.random(),
        speed: 0.35 + Math.random() * 0.55,
        radialSpeed: 0.14 + Math.random() * 0.24,
      })
      tmpCol.copy(goldA).lerp(goldB, Math.random() * 0.65)
      bCol[i * 3] = tmpCol.r
      bCol[i * 3 + 1] = tmpCol.g
      bCol[i * 3 + 2] = tmpCol.b
    }

    this.bubbleGeo = this.trackGeo(new THREE.BufferGeometry())
    this.bubbleGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3))
    this.bubbleGeo.setAttribute('color', new THREE.BufferAttribute(bCol, 3))

    this.bubbleMat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.072,
        map: this.glowParticleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.64,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    )
    const bubblePoints = new THREE.Points(this.bubbleGeo, this.bubbleMat)
    bubblePoints.name = 'R201_SHEAR_BUBBLES'
    bubblePoints.renderOrder = 4
    this.reactorGroup.add(bubblePoints)

    tagNonPickable(this.reactorGroup, 'liquid', 'REACTOR_100L')

    // 3. S-301 & S-302 Dual-Phase Sight-Window Droplets + Luminous Meniscus Halo
    this.buildSettlerEffect('SETTLER_1', 0.6, 0.2, 'LI-05', 'LG-01')
    this.buildSettlerEffect('SETTLER_2', 3.8, 0.2, 'LI-06', 'LG-02')

    // 4. PSV-01 Soft Volumetric Relief Steam Plume
    this.buildPsvSteamPlume()

    if (scene) {
      scene.add(this.group)
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo)
    return geo
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMaterials.push(mat)
    return mat
  }

  private buildSettlerEffect(
    equipmentId: 'SETTLER_1' | 'SETTLER_2',
    centerX: number,
    centerZ: number,
    levelTag: 'LI-05' | 'LI-06',
    oilRatioTag: 'LG-01' | 'LG-02',
  ): void {
    const sGroup = new THREE.Group()
    sGroup.name = `FLUID_FX_${equipmentId}`

    const count = 96 // 48 rising oil droplets + 48 settling enzyme particles
    const droplets: SettlerDroplet[] = []
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)

    const oilColor = new THREE.Color(0xfde047)
    const enzColor = new THREE.Color(0xd97706)

    for (let i = 0; i < count; i++) {
      const kind: 'oil' | 'enzyme' = i < 48 ? 'oil' : 'enzyme'
      // Bias slightly toward +Z front sight-glass hemisphere for crisp macro clarity
      const frontBias = Math.random() < 0.68
      const angle = frontBias
        ? (Math.random() - 0.5) * Math.PI * 0.72 + Math.PI / 2
        : Math.random() * Math.PI * 2
      const radius = frontBias ? 0.36 + Math.random() * 0.34 : 0.1 + Math.random() * 0.58

      droplets.push({
        kind,
        angle,
        radius,
        y: Math.random(),
        speed: kind === 'oil' ? 0.14 + Math.random() * 0.16 : 0.11 + Math.random() * 0.14,
        driftPhase: Math.random() * Math.PI * 2,
      })

      const c = kind === 'oil' ? oilColor : enzColor
      colors[i * 3] = c.r
      colors[i * 3 + 1] = c.g
      colors[i * 3 + 2] = c.b
    }

    const pointsGeo = this.trackGeo(new THREE.BufferGeometry())
    pointsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    pointsGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3))

    const pointsMat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.068,
        map: this.glowParticleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    )

    const points = new THREE.Points(pointsGeo, pointsMat)
    points.name = `${equipmentId}_PHASE_DROPLETS`
    points.renderOrder = 4
    sGroup.add(points)

    // Luminous oil/enzyme phase separation meniscus ring (calibrated for Bloom threshold=0.94)
    const meniscusRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.25,
        roughness: 0.2,
        metalness: 0.05,
        transparent: true,
        opacity: 0.92,
      }),
    )
    const meniscusRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.755, 0.015, 10, 48)),
      meniscusRingMat,
    )
    meniscusRing.rotation.x = Math.PI / 2
    meniscusRing.position.set(centerX, this.settlerBaseBottomY + 0.5, centerZ)
    sGroup.add(meniscusRing)

    const meniscusDiscMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    )
    const meniscusDisc = new THREE.Mesh(
      this.trackGeo(new THREE.CircleGeometry(0.745, 36)),
      meniscusDiscMat,
    )
    meniscusDisc.rotation.x = -Math.PI / 2
    meniscusDisc.position.set(centerX, this.settlerBaseBottomY + 0.5, centerZ)
    sGroup.add(meniscusDisc)

    tagNonPickable(sGroup, 'liquid', equipmentId)
    this.group.add(sGroup)

    this.settlerVisuals.push({
      equipmentId,
      centerX,
      centerZ,
      levelTag,
      oilRatioTag,
      group: sGroup,
      droplets,
      pointsGeo,
      pointsMat,
      meniscusRing,
      meniscusRingMat,
      meniscusDisc,
      meniscusDiscMat,
    })
  }

  private buildPsvSteamPlume(): void {
    const puffCount = 28
    for (let i = 0; i < puffCount; i++) {
      const mat = this.trackMat(
        new THREE.SpriteMaterial({
          map: this.steamTex,
          color: 0xffe4e6,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.NormalBlending,
        }),
      )
      const sprite = new THREE.Sprite(mat)
      sprite.position.copy(this.psvOrigin)
      sprite.scale.setScalar(0.16)
      sprite.renderOrder = 5
      this.psvGroup.add(sprite)

      const life = 1.45 + Math.random() * 0.65
      this.steamPuffs.push({
        sprite,
        mat,
        age: (i / puffCount) * life,
        life,
        driftX: (Math.random() - 0.5) * 0.42,
        driftZ: (Math.random() - 0.5) * 0.42,
        spinSpeed: (Math.random() - 0.5) * 1.4,
      })
    }
    tagNonPickable(this.psvGroup, 'instruments', 'REACTOR_100L')
  }

  setTheme(theme: ThemeMode): void {
    this.theme = theme
    const isDark = theme === 'dark'
    this.vortexUniforms.uDarkMode.value = isDark ? 1.0 : 0.0
    this.bubbleMat.blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending
    this.bubbleMat.needsUpdate = true

    for (const s of this.settlerVisuals) {
      s.pointsMat.blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending
      s.pointsMat.needsUpdate = true
      s.meniscusRingMat.emissiveIntensity = isDark ? 1.25 : 0.42
    }
  }

  update(
    dt: number,
    snapshot: PlantSnapshot | null,
    layers: LayerVisibilityState,
    liquidMeshes?: FluidEffectsLiquidAnchors,
    context?: FluidEffectsUpdateContext,
  ): void {
    if (context?.theme && context.theme !== this.theme) {
      this.setTheme(context.theme)
    }

    const soloTarget = context?.soloTarget ?? null
    const motionScale = context?.reducedMotion ? 0.2 : 1
    const stepDt = context?.simPaused ? 0 : Math.min(0.05, dt) * motionScale
    this.simTime += stepDt

    const liqMode = layers.liquid
    const liquidVisible = liqMode !== 'hidden'
    const isTranslucent = liqMode === 'translucent'

    const showReactor = liquidVisible && (soloTarget === null || soloTarget === 'REACTOR_100L')
    this.reactorGroup.visible = showReactor

    const showPsv = layers.instruments && (soloTarget === null || soloTarget === 'REACTOR_100L')
    this.psvGroup.visible = showPsv

    if (!snapshot) return
    const t = snapshot.tags

    // 1. Update R-201 GLSL Vortex Surface & High-Shear Micro-Bubbles
    if (showReactor) {
      const li03Ratio = Math.max(0.05, Math.min(1, (t['LI-03'] ?? 60) / 100))
      const liquidHeight = this.reactorLiquidMaxH * li03Ratio
      let topWorldY = this.reactorLiquidBottomWorldY + liquidHeight

      // Prefer live world top of reactorLiquid anchor when available
      if (liquidMeshes?.reactorLiquid && liquidMeshes.reactorLiquid.visible) {
        const anchor = liquidMeshes.reactorLiquid
        anchor.updateWorldMatrix(true, false)
        const baseY = anchor.parent ? anchor.parent.position.y : 0.14
        topWorldY = baseY + anchor.position.y + (this.reactorLiquidMaxH * anchor.scale.y) / 2
      }

      const agitatorNorm = Math.max(0, Math.min(1.2, (t['SI-01A'] ?? 0) / 200))
      const homogNorm = snapshot.interlocks.dryRunTripped
        ? 0
        : Math.max(0, Math.min(1.2, (t['SI-01'] ?? 0) / 2400))
      const purity = Math.max(0, Math.min(1, 1 - ((t['AI-01'] ?? 1.2) - 0.6) / 4.0))
      const tempNorm = Math.max(0, Math.min(1, ((t['TIC-01'] ?? 62) - 55) / 38))

      this.vortexMesh.position.y = topWorldY + 0.015
      this.vortexUniforms.uTime.value = this.simTime
      this.vortexUniforms.uAgitatorNorm.value = agitatorNorm
      this.vortexUniforms.uHomogNorm.value = homogNorm
      this.vortexUniforms.uPurity.value = purity
      this.vortexUniforms.uTempNorm.value = tempNorm
      this.vortexUniforms.uOpacity.value = isTranslucent ? 0.52 : 0.94

      // Smoothly ramp bubble intensity down to 0 on dry-run interlock trip or motor stop
      const targetBubbles = homogNorm > 0.02 ? Math.min(1, 0.22 + homogNorm * 0.7) : 0
      const rampRate = targetBubbles === 0 ? 3.5 : 2.2
      this.bubbleIntensity += (targetBubbles - this.bubbleIntensity) * Math.min(1, Math.max(dt, 0.016) * rampRate)
      this.bubbleMat.opacity = this.bubbleIntensity * (isTranslucent ? 0.56 : 0.72)

      const bAttr = this.bubbleGeo.getAttribute('position') as THREE.BufferAttribute
      const bArr = bAttr.array as Float32Array
      const shearHeadY = this.reactorLiquidBottomWorldY + 0.28
      const usableH = Math.max(0.22, topWorldY - shearHeadY - 0.04)
      const swirlOmega = 2.4 + homogNorm * 6.5

      for (let i = 0; i < this.bubbleParticles.length; i++) {
        const p = this.bubbleParticles[i]
        if (stepDt > 0 && this.bubbleIntensity > 0.01) {
          p.yNorm += p.speed * (0.4 + homogNorm * 0.9) * stepDt
          p.angle += p.side * swirlOmega * stepDt
          p.radius += p.radialSpeed * stepDt

          if (p.yNorm > 1.0 || p.radius > 0.44) {
            p.yNorm = Math.random() * 0.08
            p.radius = 0.08 + Math.random() * 0.14
            p.angle = Math.random() * Math.PI * 2
          }
        }

        // Clamp inside reactor inner cylinder radius (1.02 m)
        const headCenterX = this.reactorX + p.side * 0.56
        let px = headCenterX + Math.cos(p.angle) * p.radius
        let pz = this.reactorZ + Math.sin(p.angle) * p.radius
        const dx = px - this.reactorX
        const dz = pz - this.reactorZ
        const dist = Math.hypot(dx, dz)
        if (dist > 0.98) {
          px = this.reactorX + (dx / dist) * 0.98
          pz = this.reactorZ + (dz / dist) * 0.98
        }
        const py = shearHeadY + p.yNorm * usableH

        bArr[i * 3] = px
        bArr[i * 3 + 1] = py
        bArr[i * 3 + 2] = pz
      }
      bAttr.needsUpdate = true
    }

    // 2. Update S-301 & S-302 Dual-Phase Rising Oil Droplets & Settling Enzyme Particles
    for (const s of this.settlerVisuals) {
      const showSettler = liquidVisible && (soloTarget === null || soloTarget === s.equipmentId)
      s.group.visible = showSettler
      if (!showSettler) continue

      const totalPct = t[s.levelTag] ?? 65
      const oilRatioPct = t[s.oilRatioTag] ?? 75
      const totalH = Math.max(0.25, (totalPct / 100) * this.settlerMaxH)
      const oilFrac = Math.max(0.2, Math.min(0.92, oilRatioPct / 100))
      const enzymeH = totalH * (1 - oilFrac)
      const oilH = totalH * oilFrac
      const ifaceY = this.settlerBaseBottomY + enzymeH
      const topY = this.settlerBaseBottomY + totalH

      s.meniscusRing.position.y = ifaceY
      s.meniscusDisc.position.y = ifaceY
      s.meniscusRingMat.opacity = isTranslucent ? 0.65 : 0.94
      s.meniscusDiscMat.opacity = isTranslucent ? 0.14 : 0.26
      s.pointsMat.opacity = isTranslucent ? 0.72 : 0.88

      const attr = s.pointsGeo.getAttribute('position') as THREE.BufferAttribute
      const arr = attr.array as Float32Array

      for (let i = 0; i < s.droplets.length; i++) {
        const d = s.droplets[i]
        if (stepDt > 0) {
          if (d.kind === 'oil') {
            d.y += d.speed * stepDt
            if (d.y > 1) d.y -= 1
          } else {
            d.y -= d.speed * stepDt
            if (d.y < 0) d.y += 1
          }
        }

        const wobble = Math.sin(this.simTime * 1.4 + d.driftPhase) * 0.025
        const r = Math.max(0.08, Math.min(0.71, d.radius + wobble))
        const px = s.centerX + Math.cos(d.angle) * r
        const pz = s.centerZ + Math.sin(d.angle) * r

        let py: number
        if (d.kind === 'oil') {
          // Rise gently across the interface into the golden upper oil phase
          const startY = Math.max(this.settlerBaseBottomY + 0.05, ifaceY - enzymeH * 0.25)
          py = startY + d.y * Math.max(0.12, topY - startY - 0.04)
        } else {
          // Settle gently from interface down into the dark enzyme phase
          const startY = Math.min(topY - 0.05, ifaceY + oilH * 0.18)
          py = this.settlerBaseBottomY + 0.04 + d.y * Math.max(0.12, startY - this.settlerBaseBottomY - 0.04)
        }

        arr[i * 3] = px
        arr[i * 3 + 1] = py
        arr[i * 3 + 2] = pz
      }
      attr.needsUpdate = true
    }

    // 3. Update PSV-01 Volumetric Relief Steam Plume
    if (showPsv) {
      const relieving = snapshot.interlocks.psvRelieving
      for (const puff of this.steamPuffs) {
        if (!relieving) {
          puff.mat.opacity = Math.max(0, puff.mat.opacity - Math.max(dt, 0.016) * 2.2)
          puff.sprite.visible = puff.mat.opacity > 0.01
          continue
        }

        puff.sprite.visible = true
        if (stepDt > 0) {
          puff.age += stepDt
          if (puff.age >= puff.life) {
            puff.age -= puff.life
          }
        }
        const frac = puff.age / puff.life
        const rise = frac * 1.85 + frac * frac * 0.45
        const spread = frac * frac * 0.55

        puff.sprite.position.set(
          this.psvOrigin.x + puff.driftX * spread,
          this.psvOrigin.y + rise,
          this.psvOrigin.z + puff.driftZ * spread,
        )
        const scale = 0.16 + frac * 0.56
        puff.sprite.scale.set(scale, scale, 1)
        puff.mat.rotation += puff.spinSpeed * stepDt

        // Smooth fade-in then volumetric dissipation
        const fadeIn = Math.min(1, frac / 0.18)
        const fadeOut = 1 - Math.max(0, (frac - 0.35) / 0.65)
        puff.mat.opacity = fadeIn * fadeOut * (this.theme === 'dark' ? 0.72 : 0.62)
      }
    }
  }

  dispose(): void {
    for (const geo of this.disposableGeometries) geo.dispose()
    for (const mat of this.disposableMaterials) mat.dispose()
    this.glowParticleTex.dispose()
    this.steamTex.dispose()
  }
}
