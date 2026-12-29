import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { EQUIPMENT_LIST, TAG_MAP, type EquipmentId, type PlantSnapshot } from '@/core/tags'
import { CameraRig, type TourChoreographyState } from './CameraRig'
import { FieldMeters } from './fieldMeters'
import { FluidEffects } from './fluidEffects'
import {
  createSharedMaterials,
  createStudioEnvironment,
  type SharedMaterials,
  type StudioEnvironmentHandle,
} from './materials'
import { PipeNetwork } from './pipes'
import {
  cloneLayerVisibility,
  createDefaultLayerVisibility,
  type CameraPose,
  type CameraPresetKey,
  type FlowHighlightMode,
  type FlowKey,
  type LayerVisibilityState,
  type ModelLoadState,
  type PickedSubpart,
  type SceneNodeUserData,
  type ScenePerfStats,
  type SemanticLayerKey,
  type ThemeMode,
  type ViewMode,
  type WebGLContextState,
} from './types'
import {
  loadPilotPlantVessels,
  type AnimatedCutawayPart,
  type EquipmentHandle,
  type PlantRigHandles,
} from './vessels'

export interface SceneCallbacks {
  onSelectEquipment: (id: EquipmentId | null) => void
  onSelectPart?: (part: PickedSubpart | null) => void
  onHoverEquipment: (id: EquipmentId | null) => void
  onModelLoadState?: (state: ModelLoadState) => void
  onTourStoppedByUser?: () => void
  onContextState?: (state: WebGLContextState) => void
}

export interface SceneManagerOptions {
  glbUrl?: string
  dracoPath?: string
  forceProceduralFallback?: boolean
  initialTheme?: ThemeMode
}

const LAYER_DEFAULT_LABEL: Record<SemanticLayerKey, string> = {
  shell: '设备壳体构件',
  jacket: '加热保温夹套',
  liquid: '工艺液相介质',
  internals: '内部旋转/工艺内件',
  instruments: '在线仪表/传感探头',
  pipes: '工艺管段/阀门',
}

const CUTAWAY_SLIDE_Z = 0.45
const CUTAWAY_HIDE_THRESHOLD = 0.96
const CUTAWAY_ANIM_DURATION_SEC = 0.42

function cubicOut(t: number): number {
  const k = 1 - THREE.MathUtils.clamp(t, 0, 1)
  return 1 - k * k * k
}

function easeOutBackSubtle(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1)
  const c1 = 0.85
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2)
}

function isEffectivelyVisible(obj: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj
  while (curr) {
    if (!curr.visible) return false
    curr = curr.parent
  }
  return true
}

function isNonPickable(obj: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj
  while (curr) {
    const ud = curr.userData as SceneNodeUserData | undefined
    if (ud?.nonPickable) return true
    curr = curr.parent
  }
  return false
}

function isDescendantOfAny(obj: THREE.Object3D, ancestors: THREE.Object3D[]): boolean {
  if (ancestors.length === 0) return false
  let curr: THREE.Object3D | null = obj
  while (curr) {
    if (ancestors.includes(curr)) return true
    curr = curr.parent
  }
  return false
}

function extractUserDataChain(
  obj: THREE.Object3D,
): SceneNodeUserData & { semanticNodeName?: string } {
  const merged: SceneNodeUserData & { semanticNodeName?: string } = {}
  let curr: THREE.Object3D | null = obj
  while (curr) {
    const ud = curr.userData as (SceneNodeUserData & { semanticNodeName?: string }) | undefined
    if (ud) {
      if (merged.equipmentId === undefined && ud.equipmentId !== undefined) {
        merged.equipmentId = ud.equipmentId
      }
      if (merged.layer === undefined && ud.layer !== undefined && ud.layer !== null) {
        merged.layer = ud.layer
      }
      if (merged.subpartLabel === undefined && ud.subpartLabel !== undefined) {
        merged.subpartLabel = ud.subpartLabel
      }
      if (merged.tagId === undefined && ud.tagId !== undefined) {
        merged.tagId = ud.tagId
      }
      if (merged.pipeId === undefined && ud.pipeId !== undefined) {
        merged.pipeId = ud.pipeId
      }
      if (merged.flowKey === undefined && ud.flowKey !== undefined) {
        merged.flowKey = ud.flowKey
      }
      if (merged.description === undefined && ud.description !== undefined) {
        merged.description = ud.description
      }
      if (merged.semanticNodeName === undefined && ud.semanticNodeName !== undefined) {
        merged.semanticNodeName = ud.semanticNodeName
      }
    }
    curr = curr.parent
  }
  return merged
}

/**
 * Creates a seamless radial showroom floor texture with subtle contact shadow under the skid
 * and ultra-fine technical concentric calibration rings (dark showroom & light studio variants).
 */
function createShowroomFloorTexture(theme: ThemeMode): THREE.CanvasTexture {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to create 2D canvas context for showroom floor')

  const cx = size / 2
  const cy = size / 2

  if (theme === 'dark') {
    const bgGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.52)
    bgGrad.addColorStop(0.0, '#13213b')
    bgGrad.addColorStop(0.32, '#0b1426')
    bgGrad.addColorStop(0.68, '#070d1a')
    bgGrad.addColorStop(1.0, '#050914')
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, size, size)

    // Soft elongated contact ambient shadow beneath the 23m pilot skid
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(1.0, 0.32)
    const contactGrad = ctx.createRadialGradient(0, 0, 30, 0, 0, 320)
    contactGrad.addColorStop(0.0, 'rgba(2, 6, 16, 0.72)')
    contactGrad.addColorStop(0.65, 'rgba(2, 6, 16, 0.36)')
    contactGrad.addColorStop(1.0, 'rgba(2, 6, 16, 0.0)')
    ctx.fillStyle = contactGrad
    ctx.beginPath()
    ctx.arc(0, 0, 320, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // Subtle concentric calibration rings & fine hairline crosshairs
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.085)'
    ctx.lineWidth = 1.2
    for (const r of [140, 230, 325, 425]) {
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)'
    ctx.lineWidth = 1
    ctx.setLineDash([6, 10])
    for (const r of [185, 278, 375]) {
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.setLineDash([])

    // Fine radial tick marks along outer showroom ring
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.11)'
    for (let deg = 0; deg < 360; deg += 15) {
      const rad = (deg * Math.PI) / 180
      const len = deg % 45 === 0 ? 14 : 7
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(rad) * 418, cy + Math.sin(rad) * 418)
      ctx.lineTo(cx + Math.cos(rad) * (418 + len), cy + Math.sin(rad) * (418 + len))
      ctx.stroke()
    }
  } else {
    const bgGrad = ctx.createRadialGradient(cx, cy, 30, cx, cy, size * 0.52)
    bgGrad.addColorStop(0.0, '#f8fafc')
    bgGrad.addColorStop(0.45, '#f1f5f9')
    bgGrad.addColorStop(1.0, '#e2e8f0')
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, size, size)

    ctx.strokeStyle = 'rgba(100, 116, 139, 0.12)'
    ctx.lineWidth = 1.2
    for (const r of [150, 260, 380]) {
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

/**
 * Creates a seamless sky-dome shader material (#060b16 zenith -> #0d182d horizon in dark mode,
 * clean studio alabaster gradient in light mode).
 */
function createGradientDome(theme: ThemeMode): {
  mesh: THREE.Mesh
  uniforms: {
    uTopColor: { value: THREE.Color }
    uMidColor: { value: THREE.Color }
    uBottomColor: { value: THREE.Color }
  }
} {
  const isDark = theme === 'dark'
  const uniforms = {
    uTopColor: { value: new THREE.Color(isDark ? 0x050914 : 0xe2e8f0) },
    uMidColor: { value: new THREE.Color(isDark ? 0x0d182d : 0xf1f5f9) },
    uBottomColor: { value: new THREE.Color(isDark ? 0x060b16 : 0xf8fafc) },
  }

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uBottomColor;
      varying vec3 vWorldPosition;
      void main() {
        vec3 dir = normalize(vWorldPosition);
        float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = h < 0.52
          ? mix(uBottomColor, uMidColor, smoothstep(0.28, 0.52, h))
          : mix(uMidColor, uTopColor, smoothstep(0.52, 0.88, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(78, 32, 20), mat)
  mesh.name = 'SHOWROOM_GRADIENT_DOME'
  mesh.userData = { nonPickable: true } satisfies SceneNodeUserData
  return { mesh, uniforms }
}

export class SceneManager {
  private readonly renderer: THREE.WebGLRenderer
  private readonly composer: EffectComposer
  private readonly bloomPass: UnrealBloomPass
  private studioEnv: StudioEnvironmentHandle
  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly cameraRig: CameraRig
  private readonly mats: SharedMaterials
  private readonly pipes: PipeNetwork
  private readonly fieldMeters: FieldMeters
  private readonly fluidEffects: FluidEffects
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()
  private readonly resizeObserver: ResizeObserver

  // Stage environment objects (dome, radial floor, 3-point cinema lights)
  private readonly stageGroup = new THREE.Group()
  private readonly domeMesh: THREE.Mesh
  private readonly domeUniforms: {
    uTopColor: { value: THREE.Color }
    uMidColor: { value: THREE.Color }
    uBottomColor: { value: THREE.Color }
  }
  private readonly floorMesh: THREE.Mesh
  private readonly floorMat: THREE.MeshStandardMaterial
  private readonly darkFloorTex: THREE.CanvasTexture
  private readonly lightFloorTex: THREE.CanvasTexture
  private readonly stageRimRingMat: THREE.MeshBasicMaterial
  private readonly hemiLight: THREE.HemisphereLight
  private readonly keyLight: THREE.DirectionalLight
  private readonly rimLight: THREE.DirectionalLight
  private readonly warmBounceLight: THREE.DirectionalLight
  private readonly reactorAccentLight: THREE.PointLight

  private rig: PlantRigHandles | null = null
  private disposed = false
  private animFrameId = 0
  private lastTime = performance.now()
  private elapsed = 0
  private snapshot: PlantSnapshot | null = null
  private connected = true
  private simPaused = false
  private themeMode: ThemeMode = 'dark'

  private selectedId: EquipmentId | null = null
  private viewMode: ViewMode = 'overview'
  private targetExplodeAmount = 0
  private currentExplodeAmount = 0
  private layers: LayerVisibilityState = createDefaultLayerVisibility()
  private flowHighlightMode: FlowHighlightMode = 'selected'
  private selectedFlowKey: FlowKey | null = null

  private reducedMotion = false
  private pointerDownPos = { x: 0, y: 0 }
  private psvDiscLiftRatio = 0

  // R06: Dirty-flag snapshot visual sync, performance stats, low-FPS graceful degradation & WebGL context recovery
  private lastVisualSnapshotRef: PlantSnapshot | null = null
  private lastVisualSelectedId: EquipmentId | null = null
  private lastVisualThemeMode: ThemeMode = 'dark'
  private smoothedFrameMs = 16.67
  private fpsLowAccumSec = 0
  private fpsHighAccumSec = 0
  private degradeLevel: 0 | 1 | 2 = 0
  private basePixelRatio = 1
  private contextLost = false
  private meterFrameTick = 0

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: SceneCallbacks,
    options: SceneManagerOptions = {},
  ) {
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.themeMode = options.initialTheme ?? 'dark'

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(this.themeMode === 'dark' ? 0x060b16 : 0xf1f5f9)
    this.scene.fog = new THREE.FogExp2(
      this.themeMode === 'dark' ? 0x070d1b : 0xf1f5f9,
      this.themeMode === 'dark' ? 0.0155 : 0.0085,
    )

    const width = Math.max(container.clientWidth, 1)
    const height = Math.max(container.clientHeight, 1)

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 140)
    this.camera.position.set(0.4, 7.2, 18.4)

    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setSize(width, height)
    this.renderer.setPixelRatio(this.basePixelRatio)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = this.themeMode === 'dark' ? 1.08 : 1.04
    container.appendChild(this.renderer.domElement)

    // Selective Bloom postprocessing pipeline (dark refined: threshold 0.94, strength 0.28, radius 0.42)
    this.composer = new EffectComposer(this.renderer)
    const renderPass = new RenderPass(this.scene, this.camera)
    this.composer.addPass(renderPass)

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      this.themeMode === 'dark' ? 0.28 : 0.08,
      0.42,
      this.themeMode === 'dark' ? 0.94 : 0.96,
    )
    this.composer.addPass(this.bloomPass)
    this.composer.addPass(new OutputPass())

    // IBL Environment (dark showroom softbox studio vs. clean light RoomEnvironment)
    this.studioEnv = createStudioEnvironment(this.renderer, this.themeMode)
    this.scene.environment = this.studioEnv.envMap
    this.scene.environmentIntensity = this.themeMode === 'dark' ? 1.15 : 0.85

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.075
    this.controls.target.set(0.2, 2.25, 0)
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03
    this.controls.minDistance = 2.2
    this.controls.maxDistance = 32
    this.controls.addEventListener('start', () => {
      this.cameraRig.notifyUserInteraction()
    })

    this.cameraRig = new CameraRig(this.camera, this.controls)

    // Build showroom dome, radial studio floor, and 3-point cinema lighting
    this.stageGroup.name = 'SHOWROOM_STAGE_ROOT'
    const dome = createGradientDome(this.themeMode)
    this.domeMesh = dome.mesh
    this.domeUniforms = dome.uniforms
    this.stageGroup.add(this.domeMesh)

    this.darkFloorTex = createShowroomFloorTexture('dark')
    this.lightFloorTex = createShowroomFloorTexture('light')
    this.floorMat = new THREE.MeshStandardMaterial({
      map: this.themeMode === 'dark' ? this.darkFloorTex : this.lightFloorTex,
      roughness: this.themeMode === 'dark' ? 0.56 : 0.84,
      metalness: this.themeMode === 'dark' ? 0.24 : 0.04,
      envMapIntensity: this.themeMode === 'dark' ? 0.72 : 0.35,
    })
    this.floorMesh = new THREE.Mesh(new THREE.CircleGeometry(38, 96), this.floorMat)
    this.floorMesh.name = 'SHOWROOM_RADIAL_FLOOR'
    this.floorMesh.rotation.x = -Math.PI / 2
    this.floorMesh.position.y = -0.002
    this.floorMesh.receiveShadow = true
    this.floorMesh.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.stageGroup.add(this.floorMesh)

    // Delicate glowing perimeter showroom ring around the pilot plant skid
    this.stageRimRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.22, 0.76, 1.05),
      transparent: true,
      opacity: this.themeMode === 'dark' ? 0.28 : 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    })
    const rimRing = new THREE.Mesh(new THREE.RingGeometry(15.4, 15.46, 128), this.stageRimRingMat)
    rimRing.name = 'SHOWROOM_PERIMETER_RING'
    rimRing.rotation.x = -Math.PI / 2
    rimRing.position.set(0.2, 0.004, -0.3)
    rimRing.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.stageGroup.add(rimRing)

    // Three-point high-contrast cinematic lighting rig
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0b1220, 0.48)
    this.hemiLight.position.set(0, 22, 0)
    this.stageGroup.add(this.hemiLight)

    this.keyLight = new THREE.DirectionalLight(0xfff5e6, 2.05)
    this.keyLight.position.set(9.5, 16.5, 13.5)
    this.keyLight.castShadow = true
    this.keyLight.shadow.mapSize.set(2048, 2048)
    this.keyLight.shadow.camera.left = -16
    this.keyLight.shadow.camera.right = 16
    this.keyLight.shadow.camera.top = 12
    this.keyLight.shadow.camera.bottom = -12
    this.keyLight.shadow.bias = -0.0004
    this.keyLight.shadow.normalBias = 0.02
    this.stageGroup.add(this.keyLight)

    // Cool ice-blue back rim light for crisp 316L metallic silhouette separation
    this.rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35)
    this.rimLight.position.set(-13, 10, -12)
    this.stageGroup.add(this.rimLight)

    // Warm amber low bounce light lifting golden oil & copper jacket coils
    this.warmBounceLight = new THREE.DirectionalLight(0xf59e0b, 0.62)
    this.warmBounceLight.position.set(11, 2.6, 8)
    this.stageGroup.add(this.warmBounceLight)

    // Subtle localized key accent around R-201 hero reactor
    this.reactorAccentLight = new THREE.PointLight(0x7dd3fc, 2.2, 11, 1.8)
    this.reactorAccentLight.position.set(-3.4, 5.2, 2.8)
    this.stageGroup.add(this.reactorAccentLight)

    this.scene.add(this.stageGroup)

    // Subsystems: Shared Materials, PipeNetwork (glowing pulse capsules), FieldMeters (dark HUD), FluidEffects (GLSL vortex + bubbles + droplets + steam)
    this.mats = createSharedMaterials()
    this.pipes = new PipeNetwork(this.mats)
    this.pipes.setTheme(this.themeMode)
    this.scene.add(this.pipes.group)

    this.fieldMeters = new FieldMeters(this.mats)
    this.fieldMeters.setTheme(this.themeMode)
    this.scene.add(this.fieldMeters.group)

    this.fluidEffects = new FluidEffects(this.scene)
    this.fluidEffects.setTheme(this.themeMode)

    this.applyThemeLighting(this.themeMode)
    this.bindEvents()

    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    void this.initRig(options)
    this.animate()
  }

  private async initRig(options: SceneManagerOptions): Promise<void> {
    const loadedRig = await loadPilotPlantVessels(this.scene, this.mats, {
      glbUrl: options.glbUrl,
      dracoPath: options.dracoPath,
      forceProceduralFallback: options.forceProceduralFallback,
      onLoadState: (state) => {
        if (!this.disposed) {
          this.callbacks.onModelLoadState?.(state)
        }
      },
    })

    if (this.disposed) {
      loadedRig.dispose()
      return
    }

    this.rig = loadedRig
    this.applyVisibilityAndLayers()
    this.applyExplodeChoreography(this.currentExplodeAmount)
    this.syncPipeHighlight()
    if (this.snapshot) {
      this.applyPlantVisuals(0)
    }
  }

  private applyThemeLighting(mode: ThemeMode): void {
    const isDark = mode === 'dark'

    this.scene.background = new THREE.Color(isDark ? 0x060b16 : 0xf1f5f9)
    this.scene.fog = new THREE.FogExp2(isDark ? 0x070d1b : 0xf1f5f9, isDark ? 0.0155 : 0.0085)

    this.domeUniforms.uTopColor.value.setHex(isDark ? 0x050914 : 0xe2e8f0)
    this.domeUniforms.uMidColor.value.setHex(isDark ? 0x0d182d : 0xf1f5f9)
    this.domeUniforms.uBottomColor.value.setHex(isDark ? 0x060b16 : 0xf8fafc)

    this.floorMat.map = isDark ? this.darkFloorTex : this.lightFloorTex
    this.floorMat.roughness = isDark ? 0.56 : 0.84
    this.floorMat.metalness = isDark ? 0.24 : 0.04
    this.floorMat.envMapIntensity = isDark ? 0.72 : 0.35
    this.floorMat.needsUpdate = true
    this.stageRimRingMat.opacity = isDark ? 0.28 : 0.0

    this.renderer.toneMappingExposure = isDark ? 1.08 : 1.04
    this.scene.environmentIntensity = isDark ? 1.06 : 0.85

    // Selective Bloom tuning: crisp movie glow only on HDR pulse beads, meniscus & micro-screens (zero white-out on heads/emulsion)
    this.bloomPass.threshold = isDark ? 0.94 : 0.96
    this.bloomPass.strength = isDark ? 0.28 : 0.08
    this.bloomPass.radius = isDark ? 0.42 : 0.3

    // 3-point lighting balance
    this.hemiLight.color.setHex(isDark ? 0xdbeafe : 0xffffff)
    this.hemiLight.groundColor.setHex(isDark ? 0x0b1220 : 0xcbd5e1)
    this.hemiLight.intensity = isDark ? 0.46 : 1.08

    this.keyLight.color.setHex(isDark ? 0xfff5e6 : 0xffffff)
    this.keyLight.intensity = isDark ? 1.88 : 1.32

    this.rimLight.color.setHex(isDark ? 0x38bdf8 : 0x93c5fd)
    this.rimLight.intensity = isDark ? 1.35 : 0.5

    this.warmBounceLight.intensity = isDark ? 0.62 : 0.14
    this.reactorAccentLight.intensity = isDark ? 2.2 : 0.0

    if (this.rig) {
      this.rig.explodeGuidesMat.color.setRGB(
        isDark ? 0.35 : 0.15,
        isDark ? 1.05 : 0.39,
        isDark ? 1.45 : 0.92,
      )
    }
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement
    dom.addEventListener('pointerdown', this.onPointerDown)
    dom.addEventListener('pointerup', this.onPointerUp)
    dom.addEventListener('pointermove', this.onPointerMove)
    dom.addEventListener('webglcontextlost', this.onWebGLContextLost, false)
    dom.addEventListener('webglcontextrestored', this.onWebGLContextRestored, false)
  }

  private onWebGLContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
    this.callbacks.onContextState?.({
      lost: true,
      reason: 'WebGL 渲染上下文暂时丢失，正在等待浏览器自动恢复...',
    })
  }

  private onWebGLContextRestored = (): void => {
    this.contextLost = false
    // Re-bake PMREM studio environment after GPU context recovery
    const nextEnv = createStudioEnvironment(this.renderer, this.themeMode)
    const prevEnv = this.studioEnv
    this.studioEnv = nextEnv
    this.scene.environment = nextEnv.envMap
    prevEnv.dispose()
    this.applyThemeLighting(this.themeMode)
    this.handleResize()
    this.lastVisualSnapshotRef = null
    this.callbacks.onContextState?.({
      lost: false,
      recoveredAt: Date.now(),
    })
  }

  /**
   * Collects ONLY effectively visible, pickable leaf meshes.
   * Hidden layers, cutaway120 slid-out shells (progress > threshold or visible=false),
   * and nonPickable showroom/fluid meshes are 100% excluded from Raycaster candidates.
   */
  private collectPickableMeshes(): THREE.Mesh[] {
    const candidates: THREE.Mesh[] = []

    const addFromRoot = (root: THREE.Object3D): void => {
      if (!isEffectivelyVisible(root)) return
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return
        if (!obj.visible) return
        if (!isEffectivelyVisible(obj)) return
        if (isNonPickable(obj)) return
        candidates.push(obj)
      })
    }

    if (this.rig) {
      for (const eq of Object.values(this.rig.equipments)) {
        addFromRoot(eq.group)
      }
    }

    if (this.fieldMeters.group.visible) {
      for (const obj of this.fieldMeters.getPickableObjects()) {
        addFromRoot(obj)
      }
    }

    if (this.pipes.group.visible) {
      for (const obj of this.pipes.getPickableObjects()) {
        addFromRoot(obj)
      }
    }

    return candidates
  }

  private buildPickedSubpart(mesh: THREE.Mesh): PickedSubpart | null {
    const ud = extractUserDataChain(mesh)
    if (!ud.equipmentId && !ud.pipeId && !ud.flowKey) return null

    const layer: SemanticLayerKey = ud.layer ?? (ud.pipeId || ud.flowKey ? 'pipes' : 'shell')
    const nodeName = ud.semanticNodeName || mesh.name || ud.pipeId || ud.equipmentId || 'UNKNOWN'
    const eqMeta = ud.equipmentId
      ? EQUIPMENT_LIST.find((e) => e.id === ud.equipmentId)
      : undefined
    const label =
      ud.subpartLabel ||
      (eqMeta ? `${eqMeta.code} ${LAYER_DEFAULT_LABEL[layer]}` : LAYER_DEFAULT_LABEL[layer])
    const tagDef = ud.tagId ? TAG_MAP[ud.tagId] : undefined
    const description = ud.description ?? tagDef?.description

    return {
      nodeName,
      label,
      equipmentId: ud.equipmentId ?? null,
      layer,
      ...(ud.tagId ? { tagId: ud.tagId } : {}),
      ...(ud.pipeId ? { pipeId: ud.pipeId } : {}),
      ...(ud.flowKey ? { flowKey: ud.flowKey } : {}),
      ...(description ? { description } : {}),
    }
  }

  private pickTarget(clientX: number, clientY: number): PickedSubpart | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)

    const candidates = this.collectPickableMeshes()
    if (candidates.length === 0) return null

    // recursive=false guarantees zero hidden descendants can ever enter raycast testing
    const hits = this.raycaster.intersectObjects(candidates, false)
    if (hits.length === 0) return null

    let fallbackPart: PickedSubpart | null = null
    for (const hit of hits) {
      if (!(hit.object instanceof THREE.Mesh)) continue
      const part = this.buildPickedSubpart(hit.object)
      if (!part) continue

      const isSeeThrough =
        part.nodeName.includes('SIGHT_GLASS') ||
        (part.layer === 'liquid' && this.layers.liquid === 'translucent')

      if (!isSeeThrough) {
        if (fallbackPart && fallbackPart.equipmentId === part.equipmentId) {
          if (part.layer === 'internals' || part.layer === 'instruments') {
            return part
          }
          return fallbackPart
        }
        return part
      }

      if (!fallbackPart) {
        fallbackPart = part
      }
    }

    return fallbackPart
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY }
  }

  private onPointerUp = (e: PointerEvent): void => {
    const dx = e.clientX - this.pointerDownPos.x
    const dy = e.clientY - this.pointerDownPos.y
    if (Math.hypot(dx, dy) > 6) return // Ignore orbit drags

    const picked = this.pickTarget(e.clientX, e.clientY)
    if (picked) {
      if (picked.equipmentId) {
        this.selectedId = picked.equipmentId
      }
      if (picked.flowKey) {
        this.selectedFlowKey = picked.flowKey
      } else {
        this.selectedFlowKey = null
      }
      this.syncPipeHighlight()
      if (this.viewMode === 'cutaway120' || this.viewMode === 'solo') {
        this.applyVisibilityAndLayers()
      }
      if (this.callbacks.onSelectPart) {
        this.callbacks.onSelectPart(picked)
      } else {
        this.callbacks.onSelectEquipment(picked.equipmentId)
      }
    } else {
      this.selectedId = null
      this.selectedFlowKey = null
      this.syncPipeHighlight()
      if (this.callbacks.onSelectPart) {
        this.callbacks.onSelectPart(null)
      }
      this.callbacks.onSelectEquipment(null)
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    const picked = this.pickTarget(e.clientX, e.clientY)
    this.renderer.domElement.style.cursor = picked ? 'pointer' : 'grab'
    this.callbacks.onHoverEquipment(picked?.equipmentId ?? null)
  }

  private syncPipeHighlight(): void {
    this.pipes.setHighlight(this.flowHighlightMode, this.selectedId, this.selectedFlowKey)
  }

  private isUnitCutawayActive(eqId: EquipmentId, tourCue?: TourChoreographyState | null): boolean {
    if (tourCue) {
      return eqId === 'REACTOR_100L' && tourCue.reactorCutaway
    }
    if (this.viewMode !== 'cutaway120') return false
    const cutawayTarget = this.selectedId ?? 'REACTOR_100L'
    return eqId === cutawayTarget
  }

  /**
   * Applies four-state viewMode (overview / solo / cutaway120 / explode) and 6 semantic layers.
   * Strictly enforces:
   * - Neutral containers (e.g. EXPLODE_TOP_R201) NEVER have visible set to false by layer toggles.
   * - Layer visibility operates strictly on leaf meshes.
   * - Animated cutaway120 parts smoothly slide +Z and fade out; once >= threshold, visible=false
   *   and nonPickable=true immediately excludes them from Raycaster.
   */
  private applyVisibilityAndLayers(tourCue?: TourChoreographyState | null): void {
    const rig = this.rig
    const soloTarget: EquipmentId | null =
      !tourCue && this.viewMode === 'solo' ? (this.selectedId ?? 'REACTOR_100L') : null

    // 1. Pipes semantic layer
    this.pipes.setVisible(this.layers.pipes)

    // 2. Field meters semantic layer + solo equipment filtering
    this.fieldMeters.setVisible(this.layers.instruments)
    for (const child of this.fieldMeters.group.children) {
      if (soloTarget) {
        const eqId = (child.userData as SceneNodeUserData | undefined)?.equipmentId
        child.visible = eqId === soloTarget
      } else {
        child.visible = true
      }
    }

    if (!rig) return

    // 3. Equipment units & leaf mesh layer visibility
    for (const eq of Object.values(rig.equipments)) {
      const unitVisible = soloTarget === null || eq.id === soloTarget
      eq.group.visible = unitVisible
      if (!unitVisible) continue

      // Always keep neutral transform containers visible (EXPLODE_TOP_R201 protection!)
      for (const container of eq.neutralContainers) {
        container.visible = true
      }

      const cutActive = this.isUnitCutawayActive(eq.id, tourCue)
      const explodeOwned =
        eq.id === 'REACTOR_100L' &&
        (this.currentExplodeAmount > 0.005 || (tourCue ? tourCue.reactorExplode > 0.005 : this.viewMode === 'explode'))
      this.applyEquipmentLeafLayers(eq, cutActive, explodeOwned)
    }
  }

  private applyEquipmentLeafLayers(
    eq: EquipmentHandle,
    cutThisUnit: boolean,
    explodeActiveForUnit: boolean,
  ): void {
    // Non-cutaway shell leaf meshes
    for (const mesh of eq.leafMeshesByLayer.shell) {
      if (isDescendantOfAny(mesh, eq.cut120ShellNodes)) continue
      mesh.visible = this.layers.shell
    }

    // Non-cutaway jacket leaf meshes
    for (const mesh of eq.leafMeshesByLayer.jacket) {
      if (isDescendantOfAny(mesh, eq.cut120JacketNodes)) continue
      mesh.visible = this.layers.jacket
    }

    // Animated cutaway120 front shell & jacket parts
    for (const part of eq.cut120AnimatedParts) {
      const layerEnabled = part.layer === 'shell' ? this.layers.shell : this.layers.jacket
      this.applyCutawayPartState(part, layerEnabled, cutThisUnit, explodeActiveForUnit)
    }

    // Liquid leaf meshes (3 modes: solid / translucent / hidden)
    const liqMode = this.layers.liquid
    for (const mesh of eq.leafMeshesByLayer.liquid) {
      mesh.visible = liqMode !== 'hidden'
    }
    for (const mat of eq.liquidMaterials) {
      const base = eq.liquidBaseVisuals.get(mat)
      if (liqMode === 'translucent') {
        mat.transparent = true
        mat.opacity = 0.35
        mat.depthWrite = false
        mat.needsUpdate = true
      } else if (base) {
        mat.transparent = base.transparent
        mat.opacity = base.opacity
        mat.depthWrite = base.depthWrite
        mat.needsUpdate = true
      }
    }

    // Internals leaf meshes
    for (const mesh of eq.leafMeshesByLayer.internals) {
      mesh.visible = this.layers.internals
    }

    // Instruments leaf meshes (including R-201 three motors under neutral EXPLODE_TOP_R201)
    for (const mesh of eq.leafMeshesByLayer.instruments) {
      mesh.visible = this.layers.instruments
    }

    // Pipes leaf meshes (if any)
    for (const mesh of eq.leafMeshesByLayer.pipes) {
      mesh.visible = this.layers.pipes
    }
  }

  private applyCutawayPartState(
    part: AnimatedCutawayPart,
    layerEnabled: boolean,
    cutTargetActive: boolean,
    ownedByExplode: boolean,
  ): void {
    const p = ownedByExplode ? 0 : part.progress
    const fullyHidden = !layerEnabled || p >= CUTAWAY_HIDE_THRESHOLD

    // Immediately strip raycast eligibility once cutaway is engaged or layer is off
    const excludeFromRaycast = fullyHidden || cutTargetActive || p > 0.05

    for (const mesh of part.meshes) {
      mesh.visible = !fullyHidden
      const ud = (mesh.userData ?? {}) as SceneNodeUserData
      ud.nonPickable = excludeFromRaycast
      mesh.userData = ud
    }

    // Apply smooth +Z slide offset only when not controlled by R-201 explode choreography
    if (!ownedByExplode) {
      const easedSlide = cubicOut(p)
      part.node.position.set(
        part.basePos.x,
        part.basePos.y,
        part.basePos.z + CUTAWAY_SLIDE_Z * easedSlide,
      )
    }

    // Apply smooth alpha fade on isolated cloned materials
    const alphaScale = 1 - cubicOut(p)
    for (const mat of part.materials) {
      const base = part.baseVisuals.get(mat)
      if (!base) continue
      if (p > 0.005 && !fullyHidden) {
        mat.transparent = true
        mat.opacity = base.opacity * alphaScale
        mat.depthWrite = false
      } else {
        mat.transparent = base.transparent
        mat.opacity = base.opacity
        mat.depthWrite = base.depthWrite
      }
      mat.needsUpdate = true
    }
  }

  /**
   * Advances smooth ~420ms cubicOut +Z slide & fade choreography for all SHELL_CUT120_* / JACKET_CUT120_* parts.
   */
  private updateCutawayAnimations(dt: number, tourCue: TourChoreographyState | null): void {
    const rig = this.rig
    if (!rig) return

    const step = this.reducedMotion || dt === 0 ? 1 : dt / CUTAWAY_ANIM_DURATION_SEC
    for (const eq of Object.values(rig.equipments)) {
      if (!eq.group.visible) continue
      const cutActive = this.isUnitCutawayActive(eq.id, tourCue)
      const ownedByExplode =
        eq.id === 'REACTOR_100L' &&
        (this.currentExplodeAmount > 0.005 || (tourCue ? tourCue.reactorExplode > 0.005 : this.viewMode === 'explode'))

      for (const part of eq.cut120AnimatedParts) {
        const target = ownedByExplode ? 0 : cutActive ? 1 : 0
        if (Math.abs(part.progress - target) > 0.0005) {
          if (part.progress < target) {
            part.progress = Math.min(target, part.progress + step)
          } else {
            part.progress = Math.max(target, part.progress - step)
          }
          const layerEnabled = part.layer === 'shell' ? this.layers.shell : this.layers.jacket
          this.applyCutawayPartState(part, layerEnabled, cutActive, ownedByExplode)
        }
      }
    }
  }

  /**
   * Applies staggered spring choreography for R-201 exploded disassembly:
   * - 0% -> 45%:  JACKET_CUT120_R201 slides +Z 1.15 m
   * - 18% -> 72%: SHELL_CUT120_R201 slides +Z 0.90 m
   * - 32% -> 100%: EXPLODE_TOP_R201 (neutral container: top head + 3 motors) lifts +Y 0.80 m
   * Also offsets NAMEPLATE_R201 cleanly via fieldMeters.setReactorExplodeOffset().
   */
  private applyExplodeChoreography(amount: number): void {
    const rig = this.rig
    if (!rig) return

    const globalT = THREE.MathUtils.clamp(amount, 0, 1)
    for (const part of rig.explodeParts) {
      const span = Math.max(0.001, part.windowEnd - part.windowStart)
      const localLinear = THREE.MathUtils.clamp((globalT - part.windowStart) / span, 0, 1)
      const eased =
        globalT === 0 || globalT === 1
          ? localLinear
          : Math.min(1.03, easeOutBackSubtle(localLinear))

      part.node.position.set(
        part.basePos.x + part.offset.x * eased,
        part.basePos.y + part.offset.y * eased,
        part.basePos.z + part.offset.z * eased,
      )
    }

    const reactorEq = rig.equipments.REACTOR_100L
    rig.explodeGuides.visible = globalT > 0.015 && reactorEq.group.visible
    rig.explodeGuidesMat.opacity = Math.min(0.92, globalT * 1.45)

    // Keep R-201 nameplate well clear of the forward-sliding front shell/jacket
    this.fieldMeters.setReactorExplodeOffset(globalT)
  }

  // ===========================================================================
  // Public Control API (driven by App.vue & plantStore.ts)
  // ===========================================================================

  setThemeMode(mode: ThemeMode): void {
    if (this.themeMode === mode) return
    this.themeMode = mode

    // Swap baked PMREM studio environment without disturbing simulation state
    const nextEnv = createStudioEnvironment(this.renderer, mode)
    const prevEnv = this.studioEnv
    this.studioEnv = nextEnv
    this.scene.environment = nextEnv.envMap
    prevEnv.dispose()

    this.applyThemeLighting(mode)
    this.pipes.setTheme(mode)
    this.fieldMeters.setTheme(mode)
    this.fluidEffects.setTheme(mode)
  }

  setTourActive(active: boolean, onStopByUser?: () => void): void {
    const cb = onStopByUser ?? this.callbacks.onTourStoppedByUser
    this.cameraRig.setTourActive(active, () => {
      // Restore normal view visibility when user interrupts tour
      this.applyVisibilityAndLayers(null)
      cb?.()
    })
    if (!active) {
      this.applyVisibilityAndLayers(null)
    }
  }

  updateSnapshot(snapshot: PlantSnapshot): void {
    this.snapshot = snapshot
  }

  setConnectionState(connected: boolean): void {
    this.connected = connected
  }

  setSimPaused(paused: boolean): void {
    this.simPaused = paused
  }

  setSelectedEquipment(id: EquipmentId | null): void {
    this.selectedId = id
    this.syncPipeHighlight()
    if (this.viewMode === 'solo' || this.viewMode === 'cutaway120') {
      this.applyVisibilityAndLayers()
    }
  }

  setFlowHighlight(mode: FlowHighlightMode, selectedFlowKey: FlowKey | null = null): void {
    this.flowHighlightMode = mode
    this.selectedFlowKey = selectedFlowKey
    this.syncPipeHighlight()
  }

  setViewMode(mode: ViewMode, autoFocus = true): void {
    this.viewMode = mode
    if (mode !== 'explode') {
      this.targetExplodeAmount = 0
    } else if (this.targetExplodeAmount <= 0.01) {
      this.targetExplodeAmount = 1
    }

    this.applyVisibilityAndLayers()

    if (!autoFocus) return

    if (mode === 'solo' || mode === 'cutaway120') {
      const targetId = this.selectedId ?? 'REACTOR_100L'
      this.focusEquipment(targetId)
    } else if (mode === 'explode') {
      this.focusEquipment('REACTOR_100L', 'reactor', {
        padding: 1.56,
        azimuthDeg: 22,
        elevationDeg: 18,
      })
    } else if (mode === 'overview') {
      this.setCameraPreset('overview')
    }
  }

  setExplodeAmount(amount: number): void {
    this.targetExplodeAmount = THREE.MathUtils.clamp(amount, 0, 1)
    if (this.reducedMotion) {
      this.currentExplodeAmount = this.targetExplodeAmount
      this.applyExplodeChoreography(this.currentExplodeAmount)
    }
  }

  setLayers(nextLayers: LayerVisibilityState): void {
    this.layers = cloneLayerVisibility(nextLayers)
    this.applyVisibilityAndLayers()
  }

  setCutaway(enabled: boolean): void {
    this.setViewMode(enabled ? 'cutaway120' : 'overview', false)
  }

  setCameraPreset(preset: CameraPresetKey): void {
    this.cameraRig.goTo(preset, this.reducedMotion)
  }

  focusEquipment(
    id: EquipmentId,
    fallbackPreset?: CameraPresetKey,
    options?: { padding?: number; azimuthDeg?: number; elevationDeg?: number },
  ): void {
    const eq = this.rig?.equipments[id]
    if (eq) {
      this.cameraRig.focusObject(eq.group, {
        padding: options?.padding ?? 1.42,
        azimuthDeg: options?.azimuthDeg ?? 16,
        elevationDeg: options?.elevationDeg ?? 17,
        instant: this.reducedMotion,
      })
      return
    }
    const preset =
      fallbackPreset ?? EQUIPMENT_LIST.find((e) => e.id === id)?.cameraPreset ?? 'overview'
    this.cameraRig.goTo(preset, this.reducedMotion)
  }

  getCameraPose(): CameraPose {
    return this.cameraRig.getPose()
  }

  restoreCameraPose(pose: CameraPose | null, fallbackPreset?: CameraPresetKey): void {
    if (pose) {
      this.cameraRig.goToPose(pose, this.reducedMotion)
    } else if (fallbackPreset) {
      this.cameraRig.goTo(fallbackPreset, this.reducedMotion)
    }
  }

  getFieldMeterRedrawCount(): number {
    return this.fieldMeters.redrawCount
  }

  /** R06 performance diagnostics (FPS, frame time, draw calls, triangles, JS heap, degrade level) */
  getPerfStats(): ScenePerfStats {
    const info = this.renderer.info.render
    const perfMemory = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number }
      }
    ).memory
    const jsHeapMb = perfMemory
      ? Number((perfMemory.usedJSHeapSize / (1024 * 1024)).toFixed(1))
      : null
    const frameMs = Number(this.smoothedFrameMs.toFixed(1))
    const fps = Math.round(1000 / Math.max(this.smoothedFrameMs, 1))
    return {
      fps,
      frameMs,
      drawCalls: info.calls,
      triangles: info.triangles,
      jsHeapMb,
      degradeLevel: this.degradeLevel,
    }
  }

  /**
   * Low-FPS graceful degradation ladder (R06 H02):
   * - Level 0: Full pixel ratio (up to 2x) + soft shadows + full meter & fluid animation
   * - Level 1 (sustained FPS < 24 for 2.5s): Drop pixel ratio to 1.0 & disable directional shadows
   * - Level 2 (sustained FPS < 18 for 2.5s): Also throttle distant meter updates & particle stepping
   * Automatically steps back up when FPS recovers >= 42 for 3.5s.
   */
  private updatePerformanceDegradation(dt: number, frameMs: number): void {
    this.smoothedFrameMs = this.smoothedFrameMs * 0.9 + frameMs * 0.1
    const fps = 1000 / Math.max(this.smoothedFrameMs, 1)

    if (fps < 24) {
      this.fpsLowAccumSec += dt
      this.fpsHighAccumSec = 0
      if (this.fpsLowAccumSec >= 2.5) {
        this.fpsLowAccumSec = 0
        if (this.degradeLevel === 0) {
          this.applyDegradeLevel(1)
        } else if (this.degradeLevel === 1 && fps < 18) {
          this.applyDegradeLevel(2)
        }
      }
    } else if (fps >= 42 && this.degradeLevel > 0) {
      this.fpsHighAccumSec += dt
      this.fpsLowAccumSec = 0
      if (this.fpsHighAccumSec >= 3.5) {
        this.fpsHighAccumSec = 0
        this.applyDegradeLevel((this.degradeLevel - 1) as 0 | 1)
      }
    } else {
      this.fpsLowAccumSec = Math.max(0, this.fpsLowAccumSec - dt * 0.5)
      this.fpsHighAccumSec = Math.max(0, this.fpsHighAccumSec - dt * 0.5)
    }
  }

  private applyDegradeLevel(level: 0 | 1 | 2): void {
    if (this.degradeLevel === level) return
    this.degradeLevel = level
    const targetPr = level === 0 ? this.basePixelRatio : 1
    this.renderer.setPixelRatio(targetPr)
    this.keyLight.castShadow = level === 0
    this.renderer.shadowMap.enabled = level === 0
    const width = Math.max(this.container.clientWidth, 1)
    const height = Math.max(this.container.clientHeight, 1)
    this.composer.setSize(width, height)
    this.bloomPass.resolution.set(width, height)
  }

  // ===========================================================================
  // Frame Update & Dynamic Plant Visuals
  // ===========================================================================

  private setLiquidLevel(
    obj: THREE.Object3D,
    baseBottomY: number,
    maxHeight: number,
    percent: number,
  ): void {
    const ratio = Math.max(0.05, Math.min(1, percent / 100))
    obj.scale.y = ratio
    obj.position.y = baseBottomY + (maxHeight * ratio) / 2
  }

  private applyPlantVisuals(dt: number, tourCue: TourChoreographyState | null = null): void {
    // 1. Staggered Explode interpolation (active even when simulation is paused!)
    const explodeGoal = tourCue
      ? tourCue.reactorExplode
      : this.viewMode === 'explode'
        ? this.targetExplodeAmount
        : 0

    if (Math.abs(this.currentExplodeAmount - explodeGoal) > 0.0005) {
      const wasExploding = this.currentExplodeAmount > 0.005
      if (this.reducedMotion || dt === 0) {
        this.currentExplodeAmount = explodeGoal
      } else {
        const alpha = 1 - Math.exp(-7.5 * dt)
        this.currentExplodeAmount = THREE.MathUtils.lerp(
          this.currentExplodeAmount,
          explodeGoal,
          alpha,
        )
      }
      if (Math.abs(this.currentExplodeAmount - explodeGoal) <= 0.0005) {
        this.currentExplodeAmount = explodeGoal
      }
      const isExploding = this.currentExplodeAmount > 0.005
      if (wasExploding !== isExploding) {
        this.applyVisibilityAndLayers(tourCue)
      }
      this.applyExplodeChoreography(this.currentExplodeAmount)
    }

    // 2. Smooth 420ms cubicOut cutaway120 +Z slide & fade animations
    this.updateCutawayAnimations(dt, tourCue)

    const snap = this.snapshot
    // Always update field meters (throttled every 2nd frame only under severe Level-2 degradation)
    this.meterFrameTick = (this.meterFrameTick + 1) % 2
    const snapDirty =
      snap !== this.lastVisualSnapshotRef ||
      this.selectedId !== this.lastVisualSelectedId ||
      this.themeMode !== this.lastVisualThemeMode

    if (this.degradeLevel < 2 || snapDirty || this.meterFrameTick === 0) {
      this.fieldMeters.update(snap, this.camera, {
        connected: this.connected,
        elapsed: this.elapsed,
      })
    }

    const soloTarget: EquipmentId | null =
      !tourCue && this.viewMode === 'solo' ? (this.selectedId ?? 'REACTOR_100L') : null

    if (!snap) return

    const t = snap.tags
    const motionScale = this.reducedMotion ? 0.15 : 1
    const processDt = this.simPaused ? 0 : dt * motionScale

    // Update contract-driven PipeNetwork (glowing HDR pulse capsules, handwheels, interlock cutoff)
    this.pipes.update(processDt, snap, this.camera)

    const rig = this.rig
    if (rig) {
      // Dirty-flagged quasi-static snapshot bindings (levels, phase heights, jacket thermal tint, emulsion color)
      if (snapDirty) {
        // 3. Liquid levels across all vessels
        this.setLiquidLevel(rig.rawOilLiquid, 0.72, 1.75, t['LI-01'])
        this.setLiquidLevel(rig.premixLiquid, 0.75, 1.5, t['LI-02'])
        this.setLiquidLevel(rig.condenserLiquid, 0.3, 1.15, (t['LI-04'] / 22) * 100)
        this.setLiquidLevel(rig.reactorLiquid, 0.82, 2.05, t['LI-03'])
        this.setLiquidLevel(rig.recoveryLiquid, 0.8, 1.55, t['LI-07'])
        this.setLiquidLevel(rig.finishedLiquid, 0.96, 2.1, t['LI-08'])

        // 4. Dual-phase stratification in Stage 1 & Stage 2 Settlers (LG-01 / LG-02)
        const updateSettlerPhases = (
          oilObj: THREE.Object3D,
          enzymeObj: THREE.Object3D,
          ifaceObj: THREE.Object3D | null,
          totalPct: number,
          oilRatioPct: number,
        ) => {
          const totalH = Math.max(0.25, (totalPct / 100) * 2.05)
          const oilFrac = Math.max(0.2, Math.min(0.92, oilRatioPct / 100))
          const enzymeH = totalH * (1 - oilFrac)
          const oilH = totalH * oilFrac
          const baseBottom = 0.92
          enzymeObj.scale.y = enzymeH
          enzymeObj.position.y = baseBottom + enzymeH / 2
          oilObj.scale.y = oilH
          oilObj.position.y = baseBottom + enzymeH + oilH / 2
          if (ifaceObj) {
            ifaceObj.position.y = baseBottom + enzymeH
          }
        }
        updateSettlerPhases(
          rig.settler1Oil,
          rig.settler1Enzyme,
          rig.settler1Interface,
          t['LI-05'],
          t['LG-01'],
        )
        updateSettlerPhases(
          rig.settler2Oil,
          rig.settler2Enzyme,
          rig.settler2Interface,
          t['LI-06'],
          t['LG-02'],
        )

        // 5. Reactor color & jacket thermal emissive glow (rich amber oil, zero white-out under Bloom threshold 0.94)
        const tempNorm = Math.max(0, Math.min(1, (t['TIC-01'] - 55) / 38))
        for (const jMat of rig.reactorJacketMats) {
          if (tempNorm > 0.55) {
            jMat.emissive.setHex(0xef4444)
            jMat.emissiveIntensity =
              this.themeMode === 'dark' ? 0.22 + tempNorm * 0.62 : 0.14 + tempNorm * 0.36
          } else {
            jMat.emissive.setHex(0x1d4ed8)
            jMat.emissiveIntensity = this.themeMode === 'dark' ? 0.06 : 0.03
          }
        }

        const purity = Math.max(0, Math.min(1, 1 - (t['AI-01'] - 0.6) / 4.0))
        rig.reactorLiquidMat.color.setRGB(
          0.72 + purity * 0.12,
          0.42 + purity * 0.18,
          0.08 + purity * 0.06,
        )
        rig.reactorLiquidMat.emissive.setHex(0x6b3a04)
        rig.reactorLiquidMat.emissiveIntensity = this.themeMode === 'dark' ? 0.08 : 0.04

        this.lastVisualSnapshotRef = snap
        this.lastVisualSelectedId = this.selectedId
        this.lastVisualThemeMode = this.themeMode
      }

      // 6. Rotating shafts (paused cleanly when simPaused=true)
      const centerRad = (t['SI-01A'] / 60) * 0.7 * processDt
      const homogRad = (t['SI-01'] / 240) * 1.4 * processDt
      rig.reactorCenterShaft.rotation.y += centerRad
      rig.reactorLeftHomog.rotation.y += homogRad
      rig.reactorRightHomog.rotation.y -= homogRad
      rig.premixShaft.rotation.y += 1.6 * processDt
      if (snap.controls.SP_RECYCLE_ENZYME > 0.5 || snap.flows.enzymeRecycle > 0.02) {
        rig.recoveryShaft.rotation.y += 1.4 * processDt
      }

      // 7. PSV-01 Valve Disc Axial Lift (+0.08 m); volumetric steam plume handled by FluidEffects
      const psvTarget = snap.interlocks.psvRelieving ? 1 : 0
      this.psvDiscLiftRatio += (psvTarget - this.psvDiscLiftRatio) * Math.min(1, dt * 10)
      if (rig.psvDisc) {
        rig.psvDisc.position.y = rig.psvDiscBaseY + this.psvDiscLiftRatio * 0.08
      }

      // 8. Selection & Alarm Halo Rings
      const alarmEquipments = new Map<EquipmentId, 'warning' | 'critical'>()
      for (const a of snap.alarms) {
        const prev = alarmEquipments.get(a.equipmentId)
        if (!prev || a.severity === 'critical') {
          alarmEquipments.set(a.equipmentId, a.severity)
        }
      }

      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.2)
      for (const eq of Object.values(rig.equipments)) {
        const alarm = alarmEquipments.get(eq.id)
        const isSelected = this.selectedId === eq.id
        if (alarm) {
          eq.selectionRingMat.color.setHex(alarm === 'critical' ? 0xef4444 : 0xf59e0b)
          eq.selectionRingMat.opacity = 0.42 + pulse * 0.52
          eq.selectionRing.scale.setScalar(1 + pulse * 0.08)
        } else if (isSelected) {
          eq.selectionRingMat.color.setHex(this.themeMode === 'dark' ? 0x38bdf8 : 0x2563eb)
          eq.selectionRingMat.opacity = 0.82
          eq.selectionRing.scale.setScalar(1.03)
        } else {
          eq.selectionRingMat.opacity = 0
          eq.selectionRing.scale.setScalar(1)
        }
      }
    }

    // 9. Micro-physics FluidEffects (GLSL vortex, shear micro-bubbles, settler droplets & meniscus, PSV volumetric plume)
    this.fluidEffects.update(
      this.degradeLevel >= 2 ? dt * 0.5 : dt,
      snap,
      this.layers,
      rig
        ? {
            reactorLiquid: rig.reactorLiquid,
            settler1Oil: rig.settler1Oil,
            settler1Enzyme: rig.settler1Enzyme,
            settler2Oil: rig.settler2Oil,
            settler2Enzyme: rig.settler2Enzyme,
          }
        : undefined,
      {
        soloTarget,
        theme: this.themeMode,
        simPaused: this.simPaused || this.degradeLevel >= 2,
        reducedMotion: this.reducedMotion,
      },
    )
  }

  private handleResize(): void {
    const width = Math.max(this.container.clientWidth, 1)
    const height = Math.max(this.container.clientHeight, 1)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
    this.composer.setSize(width, height)
    this.bloomPass.resolution.set(width, height)
  }

  private animate = (): void => {
    this.animFrameId = requestAnimationFrame(this.animate)
    const now = performance.now()
    const rawFrameMs = Math.max(1, now - this.lastTime)
    const dt = Math.min(0.05, rawFrameMs / 1000)
    this.lastTime = now
    this.elapsed += dt

    if (this.contextLost) return

    this.updatePerformanceDegradation(dt, Math.min(rawFrameMs, 250))

    // Camera, orbit controls, cutaway/explode & postprocessing render remain smooth even when simulation is paused
    const tourCue = this.cameraRig.update(dt, this.reducedMotion)
    this.controls.update()
    this.applyPlantVisuals(dt, tourCue)
    this.composer.render()
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.animFrameId)
    this.resizeObserver.disconnect()
    const dom = this.renderer.domElement
    dom.removeEventListener('pointerdown', this.onPointerDown)
    dom.removeEventListener('pointerup', this.onPointerUp)
    dom.removeEventListener('pointermove', this.onPointerMove)
    dom.removeEventListener('webglcontextlost', this.onWebGLContextLost)
    dom.removeEventListener('webglcontextrestored', this.onWebGLContextRestored)
    this.controls.dispose()
    this.rig?.dispose()
    this.rig = null
    this.pipes.dispose()
    this.fieldMeters.dispose()
    this.fluidEffects.dispose()
    this.mats.dispose()
    this.studioEnv.dispose()
    this.darkFloorTex.dispose()
    this.lightFloorTex.dispose()
    this.floorMesh.geometry.dispose()
    this.floorMat.dispose()
    this.domeMesh.geometry.dispose()
    ;(this.domeMesh.material as THREE.Material).dispose()
    this.stageRimRingMat.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    dom.remove()
  }
}
