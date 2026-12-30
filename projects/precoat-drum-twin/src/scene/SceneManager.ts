import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { TelemetryFrame } from '@/core/dataSource/DataSource'
import { CameraRig, CAMERA_PRESETS, CAMERA_PRESET_IDS } from './CameraRig'
import { DrumAssemblyController } from './DrumAssemblyController'
import { PipingAndFlow, MATERIAL_STREAM_COLORS } from './PipingAndFlow'
import {
  cloneLayerVisibility,
  createDefaultLayerVisibility,
  type CameraPose,
  type CameraPresetId,
  type LayerVisibilityState,
  type PickedPartInfo,
  type SceneCallbacks,
  type SceneManagerOptions,
  type SceneNodeUserData,
  type SceneTelemetrySnapshot,
  type ThemeMode,
  type ViewMode,
} from './types'

export { CAMERA_PRESETS, CAMERA_PRESET_IDS, MATERIAL_STREAM_COLORS }
export * from './types'

interface StudioEnvHandle {
  envMap: THREE.Texture
  dispose: () => void
}

function buildDarkStudioSoftboxScene(): { scene: THREE.Scene; dispose: () => void } {
  const studio = new THREE.Scene()
  studio.background = new THREE.Color(0x090f1a)
  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.Material[] = []

  const addSoftbox = (
    w: number,
    h: number,
    pos: [number, number, number],
    lookAt: [number, number, number],
    hex: number,
    intensity: number,
  ): void => {
    const geo = new THREE.PlaneGeometry(w, h)
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(...pos)
    mesh.lookAt(...lookAt)
    studio.add(mesh)
    geos.push(geo)
    mats.push(mat)
  }

  // Soft museum-grade overhead & rim studio panels for stainless steel + bronze specular highlights
  addSoftbox(14, 3.2, [0, 9.5, 2.0], [0, 1.4, 0], 0xf1f5f9, 2.6)
  addSoftbox(12, 2.4, [3.0, 6.0, 9.5], [0, 1.4, 0], 0xe0f2fe, 1.9)
  addSoftbox(10, 5.5, [-10.0, 4.8, -6.5], [-1.0, 1.5, 0], 0x38bdf8, 2.15)
  addSoftbox(9, 4.5, [9.5, 4.2, 5.5], [0.5, 1.4, 0], 0xfde68a, 1.35)
  addSoftbox(18, 18, [0, -6.5, 0], [0, 0, 0], 0x1e293b, 0.75)

  return {
    scene: studio,
    dispose: () => {
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
    },
  }
}

function buildLightStudioSoftboxScene(): { scene: THREE.Scene; dispose: () => void } {
  const studio = new THREE.Scene()
  studio.background = new THREE.Color(0xdbe3ec)
  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.Material[] = []

  const addPanel = (
    w: number,
    h: number,
    pos: [number, number, number],
    lookAt: [number, number, number],
    hex: number,
    intensity: number,
  ): void => {
    const geo = new THREE.PlaneGeometry(w, h)
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(...pos)
    mesh.lookAt(...lookAt)
    studio.add(mesh)
    geos.push(geo)
    mats.push(mat)
  }

  // High-contrast photographic product studio (bright overhead softboxes + dark negative fill cards)
  // so brushed 316L stainless steel & bronze develop dramatic museum specular bands instead of flat gray!
  addPanel(14, 3.0, [0, 9.5, 2.5], [0, 1.4, 0], 0xffffff, 2.8)
  addPanel(11, 2.6, [5.5, 6.2, 8.5], [0, 1.4, 0], 0xfff8ee, 2.1)
  addPanel(10, 4.5, [-9.0, 5.2, -5.5], [-0.5, 1.5, 0], 0xbae6fd, 2.4)
  // Dark negative-fill flags on left/right low horizons give crisp dark reflection contrast on cylinders
  addPanel(14, 4.2, [-10.5, 1.8, 3.5], [0, 1.4, 0], 0x263244, 0.45)
  addPanel(14, 4.2, [10.5, 1.8, -3.5], [0, 1.4, 0], 0x263244, 0.45)
  addPanel(20, 20, [0, -6.5, 0], [0, 0, 0], 0x94a3b8, 0.55)

  return {
    scene: studio,
    dispose: () => {
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
    },
  }
}

function createStudioEnvironment(
  renderer: THREE.WebGLRenderer,
  theme: ThemeMode,
): StudioEnvHandle {
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()

  let rt: THREE.WebGLRenderTarget
  if (theme === 'dark') {
    const darkStudio = buildDarkStudioSoftboxScene()
    rt = pmrem.fromScene(darkStudio.scene, 0.032)
    darkStudio.dispose()
  } else {
    const lightStudio = buildLightStudioSoftboxScene()
    rt = pmrem.fromScene(lightStudio.scene, 0.035)
    lightStudio.dispose()
  }

  pmrem.dispose()
  return {
    envMap: rt.texture,
    dispose: () => rt.dispose(),
  }
}

function createEngineeringFloorTexture(theme: ThemeMode): THREE.CanvasTexture {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const cx = size / 2
  const cy = size / 2

  if (theme === 'light') {
    const bgGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.5)
    bgGrad.addColorStop(0.0, '#F8FAFC')
    bgGrad.addColorStop(0.55, '#F4F7FA')
    bgGrad.addColorStop(1.0, '#EBF0F5')
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, size, size)

    // Ultra-clean restrained museum calibration rings & micro-grid (never cluttered)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'
    ctx.lineWidth = 1
    const step = 64
    for (let i = step; i < size; i += step) {
      ctx.beginPath()
      ctx.moveTo(i, 0)
      ctx.lineTo(i, size)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, i)
      ctx.lineTo(size, i)
      ctx.stroke()
    }

    ctx.strokeStyle = 'rgba(43, 130, 184, 0.16)'
    ctx.lineWidth = 1.4
    for (const r of [165, 290, 415]) {
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
    }

    // Subtle soft contact ambient shadow centered on core drum filter
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(1.2, 0.65)
    const sh = ctx.createRadialGradient(0, 0, 18, 0, 0, 210)
    sh.addColorStop(0, 'rgba(15, 23, 42, 0.11)')
    sh.addColorStop(0.6, 'rgba(15, 23, 42, 0.04)')
    sh.addColorStop(1, 'rgba(15, 23, 42, 0)')
    ctx.fillStyle = sh
    ctx.beginPath()
    ctx.arc(0, 0, 210, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  } else {
    const bgGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.52)
    bgGrad.addColorStop(0.0, '#142033')
    bgGrad.addColorStop(0.55, '#0D1524')
    bgGrad.addColorStop(1.0, '#080D17')
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, size, size)

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)'
    ctx.lineWidth = 1
    const step = 64
    for (let i = step; i < size; i += step) {
      ctx.beginPath()
      ctx.moveTo(i, 0)
      ctx.lineTo(i, size)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, i)
      ctx.lineTo(size, i)
      ctx.stroke()
    }

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.15)'
    ctx.lineWidth = 1.4
    for (const r of [165, 290, 415]) {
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

function extractUserDataChain(obj: THREE.Object3D): SceneNodeUserData {
  const merged: SceneNodeUserData = {}
  let curr: THREE.Object3D | null = obj
  while (curr) {
    const ud = curr.userData as SceneNodeUserData | undefined
    if (ud) {
      if (merged.partId === undefined && ud.partId !== undefined) merged.partId = ud.partId
      if (merged.partName === undefined && ud.partName !== undefined) merged.partName = ud.partName
      if (merged.unit === undefined && ud.unit !== undefined) merged.unit = ud.unit
      if (merged.role === undefined && ud.role !== undefined) merged.role = ud.role
      if (merged.layer === undefined && ud.layer !== undefined) merged.layer = ud.layer
      if (merged.cameraPreset === undefined && ud.cameraPreset !== undefined)
        merged.cameraPreset = ud.cameraPreset
      if (merged.barrierIds === undefined && ud.barrierIds !== undefined)
        merged.barrierIds = ud.barrierIds
      if (merged.pipeId === undefined && ud.pipeId !== undefined) merged.pipeId = ud.pipeId
      if (merged.materialStream === undefined && ud.materialStream !== undefined)
        merged.materialStream = ud.materialStream
      if (merged.semanticNodeName === undefined && ud.semanticNodeName !== undefined)
        merged.semanticNodeName = ud.semanticNodeName
    }
    curr = curr.parent
  }
  return merged
}

function isNonPickable(obj: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj
  while (curr) {
    if ((curr.userData as SceneNodeUserData | undefined)?.nonPickable) return true
    curr = curr.parent
  }
  return false
}

/**
 * Portfolio-grade 3D rendering, studio lighting, GLB/Draco loader,
 * intelligent penetrating Raycaster, and screenshot exporter for the
 * Precoat Drum Vacuum Filter Digital Twin.
 */
export class SceneManager {
  readonly renderer: THREE.WebGLRenderer
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly cameraRig: CameraRig
  readonly assembly: DrumAssemblyController
  readonly piping: PipingAndFlow

  private studioEnv: StudioEnvHandle
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()
  private readonly resizeObserver: ResizeObserver

  // Studio stage elements
  private readonly floorMesh: THREE.Mesh
  private readonly floorMat: THREE.MeshStandardMaterial
  private readonly shadowCatcherMesh: THREE.Mesh
  private readonly shadowCatcherMat: THREE.ShadowMaterial
  private readonly plinthMesh: THREE.Mesh
  private readonly plinthMat: THREE.MeshStandardMaterial
  private readonly lightFloorTex: THREE.CanvasTexture
  private readonly darkFloorTex: THREE.CanvasTexture

  private readonly hemiLight: THREE.HemisphereLight
  private readonly keyLight: THREE.DirectionalLight
  private readonly fillLight: THREE.DirectionalLight
  private readonly rimLight: THREE.DirectionalLight

  private theme: ThemeMode
  private layers: LayerVisibilityState = createDefaultLayerVisibility()
  private paused = false
  private disposed = false
  private animFrameId = 0
  private lastTime = performance.now()
  private pointerDownPos = { x: 0, y: 0 }
  private lastHoveredPartId: string | null = null

  private readonly glbUrl: string
  private readonly dracoPath: string

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: SceneCallbacks = {},
    options: SceneManagerOptions = {},
  ) {
    this.theme = options.initialTheme ?? 'light'
    this.glbUrl = options.glbUrl ?? './models/precoat_drum_filter.glb'
    this.dracoPath = options.dracoPath ?? './draco/gltf/'

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(this.theme === 'light' ? 0xf4f7fa : 0x0b1220)
    this.scene.fog = new THREE.FogExp2(
      this.theme === 'light' ? 0xf4f7fa : 0x0b1220,
      this.theme === 'light' ? 0.022 : 0.032,
    )

    const width = Math.max(container.clientWidth, 1)
    const height = Math.max(container.clientHeight, 1)
    const initialPreset = options.initialCamera ?? 'overview'
    const presetCfg = CAMERA_PRESETS[initialPreset] ?? CAMERA_PRESETS.overview

    this.camera = new THREE.PerspectiveCamera(presetCfg.fov, width / height, 0.05, 80)

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    })
    this.renderer.setSize(width, height)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.86
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.localClippingEnabled = true
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    container.appendChild(this.renderer.domElement)

    // Procedural Studio PMREM Environment (zero external HDRI dependency)
    this.studioEnv = createStudioEnvironment(this.renderer, this.theme)
    this.scene.environment = this.studioEnv.envMap
    this.scene.environmentIntensity = this.theme === 'light' ? 0.96 : 1.15

    // CameraRig with 7 portfolio presets & safe-area view offset support
    this.cameraRig = new CameraRig(this.camera, this.renderer.domElement, initialPreset)
    this.cameraRig.setViewportSize(width, height)

    // Minimalist museum-grade floor & subtle shadow-receiving plinth
    this.lightFloorTex = createEngineeringFloorTexture('light')
    this.darkFloorTex = createEngineeringFloorTexture('dark')

    this.floorMat = new THREE.MeshStandardMaterial({
      map: this.theme === 'light' ? this.lightFloorTex : this.darkFloorTex,
      roughness: this.theme === 'light' ? 0.86 : 0.62,
      metalness: this.theme === 'light' ? 0.03 : 0.18,
      envMapIntensity: this.theme === 'light' ? 0.3 : 0.65,
    })
    this.floorMesh = new THREE.Mesh(new THREE.CircleGeometry(22, 96), this.floorMat)
    this.floorMesh.name = 'STUDIO_FLOOR'
    this.floorMesh.rotation.x = -Math.PI / 2
    this.floorMesh.position.y = -0.004
    this.floorMesh.receiveShadow = true
    this.floorMesh.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.scene.add(this.floorMesh)

    // Dedicated ShadowMaterial contact shadow catcher for crisp museum-grade grounding
    this.shadowCatcherMat = new THREE.ShadowMaterial({
      color: 0x0f172a,
      opacity: this.theme === 'light' ? 0.24 : 0.42,
    })
    this.shadowCatcherMesh = new THREE.Mesh(new THREE.PlaneGeometry(18, 12), this.shadowCatcherMat)
    this.shadowCatcherMesh.name = 'STUDIO_SHADOW_CATCHER'
    this.shadowCatcherMesh.rotation.x = -Math.PI / 2
    this.shadowCatcherMesh.position.y = 0.002
    this.shadowCatcherMesh.receiveShadow = true
    this.shadowCatcherMesh.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.scene.add(this.shadowCatcherMesh)

    // Very subtle low-profile precision engineering stage pad beneath equipment footprint
    this.plinthMat = new THREE.MeshStandardMaterial({
      color: this.theme === 'light' ? 0xe7edf3 : 0x162235,
      roughness: 0.78,
      metalness: 0.08,
    })
    this.plinthMesh = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.014, 4.2), this.plinthMat)
    this.plinthMesh.name = 'ENGINEERING_PLINTH'
    this.plinthMesh.position.set(0.15, -0.007, -0.15)
    this.plinthMesh.receiveShadow = true
    this.plinthMesh.userData = { nonPickable: true } satisfies SceneNodeUserData
    this.scene.add(this.plinthMesh)

    // Studio 3-point + hemisphere light rig calibrated for dramatic 316L metallic contour & contact shadow
    this.hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x94a3b8, 0.56)
    this.hemiLight.position.set(0, 14, 0)
    this.scene.add(this.hemiLight)

    this.keyLight = new THREE.DirectionalLight(0xfff9f0, 2.35)
    this.keyLight.position.set(4.5, 8.2, 5.4)
    this.keyLight.castShadow = true
    this.keyLight.shadow.mapSize.set(2048, 2048)
    this.keyLight.shadow.camera.near = 1.0
    this.keyLight.shadow.camera.far = 22
    this.keyLight.shadow.camera.left = -4.2
    this.keyLight.shadow.camera.right = 4.2
    this.keyLight.shadow.camera.top = 4.2
    this.keyLight.shadow.camera.bottom = -3.4
    this.keyLight.shadow.bias = -0.0003
    this.keyLight.shadow.normalBias = 0.016
    this.keyLight.shadow.radius = 2.6
    this.scene.add(this.keyLight)

    // Soft cool fill from front-left to articulate valve head & trough internals without flattening shadows
    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.52)
    this.fillLight.position.set(-6.0, 3.6, 4.8)
    this.scene.add(this.fillLight)

    // Crisp cool-blue rim light from rear-left to carve sharp silhouette highlights along the drum & piping
    this.rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.45)
    this.rimLight.position.set(-3.8, 6.2, -6.5)
    this.scene.add(this.rimLight)

    // Core subsystems
    this.assembly = new DrumAssemblyController()
    this.scene.add(this.assembly.rootGroup)

    this.piping = new PipingAndFlow()
    this.scene.add(this.piping.group)

    if (options.initialViewMode) {
      this.assembly.setViewMode(options.initialViewMode)
      this.piping.setViewMode(options.initialViewMode)
      this.cameraRig.setViewModeContext(options.initialViewMode, true)
    }

    this.applyThemeLighting(this.theme)
    this.bindEvents()

    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    void this.loadModel()
    this.animate()
  }

  private async loadModel(): Promise<void> {
    this.callbacks.onModelLoadState?.({ status: 'loading', progress: 0 })

    const dracoLoader = new DRACOLoader()
    dracoLoader.setDecoderPath(this.dracoPath)
    dracoLoader.setDecoderConfig({ type: 'wasm' })

    const gltfLoader = new GLTFLoader()
    gltfLoader.setDRACOLoader(dracoLoader)

    try {
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        gltfLoader.load(
          this.glbUrl,
          (result) => resolve(result),
          (xhr) => {
            if (!this.disposed && xhr.total > 0) {
              const progress = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100))
              this.callbacks.onModelLoadState?.({ status: 'loading', progress })
            }
          },
          (err) => reject(err),
        )
      })

      if (this.disposed) {
        dracoLoader.dispose()
        return
      }

      const { boundCount, missingNodes } = this.assembly.bindModel(gltf.scene)
      if (missingNodes.length > 0) {
        console.warn('[SceneManager] Missing locked GLB nodes:', missingNodes)
      }

      this.assembly.setTheme(this.theme)
      this.assembly.setLayers(this.layers)

      this.callbacks.onModelLoadState?.({
        status: 'ready',
        progress: 100,
        nodeCount: boundCount,
        missingNodes,
      })
    } catch (err) {
      if (!this.disposed) {
        const message = err instanceof Error ? err.message : String(err)
        console.error('[SceneManager] Failed to load GLB model:', message)
        this.callbacks.onModelLoadState?.({
          status: 'error',
          progress: 0,
          errorMessage: message,
        })
      }
    } finally {
      dracoLoader.dispose()
    }
  }

  private applyThemeLighting(mode: ThemeMode): void {
    const isLight = mode === 'light'

    this.scene.background = new THREE.Color(isLight ? 0xf4f7fa : 0x0b1220)
    this.scene.fog = new THREE.FogExp2(isLight ? 0xf4f7fa : 0x0b1220, isLight ? 0.022 : 0.032)

    this.floorMat.map = isLight ? this.lightFloorTex : this.darkFloorTex
    this.floorMat.roughness = isLight ? 0.86 : 0.62
    this.floorMat.metalness = isLight ? 0.03 : 0.18
    this.floorMat.envMapIntensity = isLight ? 0.3 : 0.65
    this.floorMat.needsUpdate = true

    this.plinthMat.color.setHex(isLight ? 0xe7edf3 : 0x162235)
    this.plinthMat.needsUpdate = true

    this.shadowCatcherMat.opacity = isLight ? 0.24 : 0.42
    this.shadowCatcherMat.needsUpdate = true

    this.renderer.toneMappingExposure = isLight ? 0.86 : 0.98
    this.scene.environmentIntensity = isLight ? 0.96 : 1.15

    this.hemiLight.color.setHex(isLight ? 0xf8fafc : 0xdbeafe)
    this.hemiLight.groundColor.setHex(isLight ? 0x94a3b8 : 0x0f172a)
    this.hemiLight.intensity = isLight ? 0.54 : 0.46

    this.keyLight.color.setHex(isLight ? 0xfff9f0 : 0xfff5e6)
    this.keyLight.intensity = isLight ? 2.35 : 2.25

    this.fillLight.color.setHex(isLight ? 0xdbeafe : 0x93c5fd)
    this.fillLight.intensity = isLight ? 0.52 : 0.72

    this.rimLight.color.setHex(isLight ? 0x7dd3fc : 0x38bdf8)
    this.rimLight.intensity = isLight ? 1.45 : 1.65

    this.assembly.setTheme(mode)
    this.piping.setTheme(mode)
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement
    dom.addEventListener('pointerdown', this.onPointerDown)
    dom.addEventListener('pointerup', this.onPointerUp)
    dom.addEventListener('pointermove', this.onPointerMove)
    dom.addEventListener('pointerleave', this.onPointerLeave)
  }

  private pickAtClient(clientX: number, clientY: number): PickedPartInfo | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null

    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)

    // Collect ONLY visible, non-hidden cutaway meshes + optional visible pipes
    const candidates: THREE.Object3D[] = [
      ...this.assembly.collectPickableMeshes(),
      ...this.piping.getPickableObjects(),
    ]
    if (candidates.length === 0) return null

    const hits = this.raycaster.intersectObjects(candidates, false)
    if (hits.length === 0) return null

    let translucentFallback: PickedPartInfo | null = null

    for (const hit of hits) {
      const obj = hit.object
      if (isNonPickable(obj)) continue

      // Respect active real-time clipping plane so clipped-away geometry cannot block picking
      if (this.assembly.getClipRatio() > 0.01) {
        if (this.assembly.clippingPlane.distanceToPoint(hit.point) < -0.002) {
          continue
        }
      }

      const ud = extractUserDataChain(obj)
      if (!ud.partId) continue

      const info: PickedPartInfo = {
        partId: ud.partId,
        partName: ud.partName ?? ud.partId,
        meshName: ud.semanticNodeName ?? obj.name,
        unit: ud.unit ?? 'CORE_DRUM_FILTER',
        role: ud.role ?? 'core',
        layer: ud.layer ?? 'mechanical',
        cameraPreset: ud.cameraPreset ?? 'overview',
        barrierIds: ud.barrierIds ?? [],
        ...(ud.pipeId ? { pipeId: ud.pipeId } : {}),
        ...(ud.materialStream ? { materialStream: ud.materialStream } : {}),
      }

      // Skip translucent / softened layers if a solid internal core component sits behind them
      let isTranslucent = false
      if (obj instanceof THREE.Mesh) {
        const m = Array.isArray(obj.material) ? obj.material[0] : obj.material
        if (m && m.transparent && m.opacity < 0.6) {
          isTranslucent = true
        }
      }

      if (!isTranslucent) {
        return info
      }
      if (!translucentFallback) {
        translucentFallback = info
      }
    }

    return translucentFallback
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY }
  }

  private onPointerUp = (e: PointerEvent): void => {
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y)
    if (dist > 6) return // Ignore orbit drag

    const picked = this.pickAtClient(e.clientX, e.clientY)
    if (picked) {
      this.assembly.setSelectedPart(picked.partId)
      this.callbacks.onSelectPart?.(picked.partId, picked)
    } else {
      this.assembly.setSelectedPart(null)
      this.callbacks.onSelectPart?.(null, null)
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    const picked = this.pickAtClient(e.clientX, e.clientY)
    const nextId = picked?.partId ?? null
    this.renderer.domElement.style.cursor = picked ? 'pointer' : 'grab'
    if (nextId !== this.lastHoveredPartId) {
      this.lastHoveredPartId = nextId
      this.assembly.setHoveredPart(nextId)
      this.callbacks.onHoverPart?.(nextId, picked)
    }
  }

  private onPointerLeave = (): void => {
    if (this.lastHoveredPartId !== null) {
      this.lastHoveredPartId = null
      this.assembly.setHoveredPart(null)
      this.callbacks.onHoverPart?.(null, null)
    }
  }

  private handleResize(): void {
    if (this.disposed) return
    const width = Math.max(this.container.clientWidth, 1)
    const height = Math.max(this.container.clientHeight, 1)
    this.camera.aspect = width / height
    this.cameraRig.setViewportSize(width, height)
    this.renderer.setSize(width, height)
  }

  private animate = (): void => {
    if (this.disposed) return
    this.animFrameId = requestAnimationFrame(this.animate)

    const now = performance.now()
    const dt = Math.min((now - this.lastTime) / 1000, 0.05)
    this.lastTime = now

    this.cameraRig.update(dt)
    this.assembly.update(dt, this.paused)
    this.piping.update(dt, this.paused)

    this.renderer.render(this.scene, this.camera)
  }

  // ==================== Public API for Vue UI & Store ====================

  setTheme(mode: ThemeMode): void {
    if (this.theme === mode) return
    this.theme = mode
    const nextEnv = createStudioEnvironment(this.renderer, mode)
    const prevEnv = this.studioEnv
    this.studioEnv = nextEnv
    this.scene.environment = nextEnv.envMap
    prevEnv.dispose()
    this.applyThemeLighting(mode)
  }

  getTheme(): ThemeMode {
    return this.theme
  }

  setViewMode(mode: ViewMode, instant = false): void {
    this.assembly.setViewMode(mode)
    this.piping.setViewMode(mode)
    this.cameraRig.setViewModeContext(mode, instant)
  }

  /**
   * Updates camera view offset so the core drum filter always centers cleanly
   * in the unobstructed space between open left/right drawers & bottom dock.
   */
  setSafeAreaInsets(insets: { left?: number; right?: number; top?: number; bottom?: number }): void {
    this.cameraRig.setSafeAreaInsets(insets)
  }

  /** Alias matching App.vue's viewport safe-area inset sync */
  setViewportInsets(insets: { left?: number; right?: number; top?: number; bottom?: number }): void {
    this.cameraRig.setSafeAreaInsets(insets)
  }

  getViewMode(): ViewMode {
    return this.assembly.getViewMode()
  }

  setExplodeAmount(amount: number, immediate = false): void {
    this.assembly.setExplodeAmount(amount, immediate)
  }

  getExplodeAmount(): number {
    return this.assembly.getExplodeAmount()
  }

  setClipRatio(ratio: number): void {
    this.assembly.setClipRatio(ratio)
  }

  getClipRatio(): number {
    return this.assembly.getClipRatio()
  }

  setLayers(layers: Partial<LayerVisibilityState>): void {
    this.layers = { ...this.layers, ...layers }
    this.assembly.setLayers(this.layers)
    this.piping.setVisible(this.layers.piping, this.layers.auxiliary, this.layers.flowParticles)
  }

  getLayers(): LayerVisibilityState {
    return cloneLayerVisibility(this.layers)
  }

  goToCamera(presetId: CameraPresetId, instant = false): void {
    this.cameraRig.goToPreset(presetId, instant)
  }

  setCameraPose(pose: CameraPose, instant = false): void {
    this.cameraRig.goToPose(pose, instant)
  }

  getCameraPose(): CameraPose {
    return this.cameraRig.getPose()
  }

  selectPart(partId: string | null, focusCamera = false, instant = false): void {
    this.assembly.setSelectedPart(partId)
    if (partId && focusCamera) {
      const preset = this.assembly.getPartCameraPreset(partId)
      if (preset) {
        this.cameraRig.goToPreset(preset, instant)
      } else {
        const objs = this.assembly.getPartObjects(partId)
        if (objs.length > 0) this.cameraRig.focusObjects(objs, { instant })
      }
    }
  }

  focusBarrier(
    barrierId: string | null,
    options?: { viewMode?: ViewMode; cameraPreset?: CameraPresetId; instant?: boolean },
  ): void {
    this.assembly.setActiveBarrier(barrierId)
    if (!barrierId) return

    if (options?.viewMode) {
      this.assembly.setViewMode(options.viewMode)
      this.piping.setViewMode(options.viewMode)
      this.cameraRig.setViewModeContext(options.viewMode, options.instant ?? false)
    }

    // Art-director P1: for B-01 precoat barrier, frame shifted +X so the 50mm warm-sand precoat cut face
    // sits cleanly left-of-center with full clearance from the right telemetry drawer
    const isB01 =
      barrierId === 'B-01' ||
      barrierId.toLowerCase() === 'b-01' ||
      barrierId === 'barrier-precoat-collapse'
    if (isB01) {
      this.cameraRig.goToPose(
        {
          position: [0.05, 2.75, 2.95],
          target: [0.52, 1.66, 0.04],
          fov: 36,
        },
        options?.instant ?? false,
      )
      return
    }

    if (options?.cameraPreset) {
      this.cameraRig.goToPreset(options.cameraPreset, options.instant ?? false)
    }
  }

  setHighlightedParts(partIds: readonly string[]): void {
    this.assembly.setHighlightedParts(partIds)
  }

  updateTelemetry(snapshot: SceneTelemetrySnapshot | TelemetryFrame): void {
    this.assembly.applyTelemetry(snapshot)
    this.piping.applyTelemetry(snapshot)
  }

  setPaused(paused: boolean): void {
    this.paused = paused
  }

  /**
   * Renders a clean high-resolution PNG data URL at the requested dimensions
   * without permanently disturbing the live viewport size.
   */
  captureScreenshot(width = 1600, height = 960): string {
    const prevSize = new THREE.Vector2()
    this.renderer.getSize(prevSize)
    const prevPixelRatio = this.renderer.getPixelRatio()
    const prevAspect = this.camera.aspect

    try {
      this.renderer.setPixelRatio(1)
      this.renderer.setSize(width, height, false)
      this.camera.aspect = width / height
      this.camera.updateProjectionMatrix()
      this.renderer.render(this.scene, this.camera)
      return this.renderer.domElement.toDataURL('image/png')
    } finally {
      this.renderer.setPixelRatio(prevPixelRatio)
      this.renderer.setSize(prevSize.x, prevSize.y, false)
      this.camera.aspect = prevAspect
      this.camera.updateProjectionMatrix()
      this.renderer.render(this.scene, this.camera)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.animFrameId)
    this.resizeObserver.disconnect()

    const dom = this.renderer.domElement
    dom.removeEventListener('pointerdown', this.onPointerDown)
    dom.removeEventListener('pointerup', this.onPointerUp)
    dom.removeEventListener('pointermove', this.onPointerMove)
    dom.removeEventListener('pointerleave', this.onPointerLeave)

    this.cameraRig.dispose()
    this.assembly.dispose()
    this.piping.dispose()
    this.studioEnv.dispose()

    this.floorMesh.geometry.dispose()
    this.floorMat.dispose()
    this.shadowCatcherMesh.geometry.dispose()
    this.shadowCatcherMat.dispose()
    this.plinthMesh.geometry.dispose()
    this.plinthMat.dispose()
    this.lightFloorTex.dispose()
    this.darkFloorTex.dispose()

    this.renderer.dispose()
    if (dom.parentElement) {
      dom.parentElement.removeChild(dom)
    }
  }
}
