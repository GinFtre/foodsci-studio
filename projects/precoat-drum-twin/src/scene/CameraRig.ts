import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import equipmentTreeJson from '../../docs/contracts/equipment-tree.json'
import type {
  CameraPose,
  CameraPresetConfig,
  CameraPresetId,
  EquipmentTreeContract,
  ViewMode,
} from './types'

const EQUIPMENT_TREE = equipmentTreeJson as unknown as EquipmentTreeContract

export const CAMERA_PRESET_IDS: readonly CameraPresetId[] = [
  'overview',
  'drum-core',
  'valve-head',
  'drum-cutaway',
  'scraper-cut',
  'trough-rake',
  'vacuum-sep',
] as const

/**
 * Art-directed portfolio camera presets refined from contract coordinates:
 * - `overview`: slightly pulled back so left separator & core drum never crowd open panels
 * - `valve-head`: angled from front-left/inward so the separator does not photobomb the left edge,
 *   showing bronze 4-channel wearplate, 16-hole rotor & staggered solid cover/stator cleanly
 * - `drum-cutaway`: pulled back slightly to frame all 4 stepped cutaway layers + 16-sector tube bundle + bottom rake cleanly
 */
export const CAMERA_PRESETS: Record<CameraPresetId, CameraPresetConfig> = {
  ...EQUIPMENT_TREE.cameraPresets,
  overview: {
    ...EQUIPMENT_TREE.cameraPresets.overview,
    position: [0.35, 3.25, 7.1],
    target: [-0.2, 1.38, 0.05],
    fov: 38,
  },
  'valve-head': {
    ...EQUIPMENT_TREE.cameraPresets['valve-head'],
    position: [-1.92, 2.02, 1.36],
    target: [-1.24, 1.65, 0.0],
    fov: 33,
  },
  'drum-cutaway': {
    ...EQUIPMENT_TREE.cameraPresets['drum-cutaway'],
    position: [-0.78, 2.86, 2.78],
    target: [-0.04, 1.64, 0.04],
    fov: 36,
  },
  'scraper-cut': {
    ...EQUIPMENT_TREE.cameraPresets['scraper-cut'],
    position: [1.18, 1.94, 2.52],
    target: [0.02, 1.36, 0.92],
    fov: 34,
  },
}

/** Dedicated wide framing for exploded overview so top cake/cloth & left vac pump are never clipped */
const EXPLODED_OVERVIEW_POSE: CameraPose = {
  position: [0.25, 4.15, 9.8],
  target: [-0.25, 1.98, 0.15],
  fov: 40,
}

interface TransitionState {
  startPos: THREE.Vector3
  endPos: THREE.Vector3
  startTarget: THREE.Vector3
  endTarget: THREE.Vector3
  startFov: number
  endFov: number
  elapsedSec: number
  durationSec: number
}

function cubicEaseOut(t: number): number {
  const k = 1 - THREE.MathUtils.clamp(t, 0, 1)
  return 1 - k * k * k
}

function isObjectChainVisible(obj: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj
  while (curr) {
    if (!curr.visible) return false
    curr = curr.parent
  }
  return true
}

function computeVisibleBoundingBox(root: THREE.Object3D): THREE.Box3 {
  root.updateWorldMatrix(true, true)
  const box = new THREE.Box3()
  const meshBox = new THREE.Box3()

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    if (obj.userData?.nonPickable) return
    if (!isObjectChainVisible(obj)) return
    const geo = obj.geometry
    if (!geo) return
    if (!geo.boundingBox) geo.computeBoundingBox()
    if (!geo.boundingBox) return
    meshBox.copy(geo.boundingBox).applyMatrix4(obj.matrixWorld)
    box.union(meshBox)
  })

  if (box.isEmpty()) {
    box.setFromObject(root)
  }
  return box
}

/**
 * Portfolio-grade smooth camera controller with 7 art-directed presets,
 * exploded auto-framing, safe-area view offset support, and <= 650ms cubic ease-out transitions.
 */
export class CameraRig {
  readonly controls: OrbitControls

  private transition: TransitionState | null = null
  private currentPreset: CameraPresetId = 'overview'
  private currentViewMode: ViewMode = 'assembled'
  private reducedMotion = false
  private readonly defaultDurationSec = 0.62

  // Safe-area insets (px) so hero equipment centers cleanly inside unobstructed viewport space
  private insetLeft = 0
  private insetRight = 0
  private insetTop = 52
  private insetBottom = 72
  private viewportW = 1
  private viewportH = 1

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    initialPreset: CameraPresetId = 'overview',
  ) {
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    this.controls = new OrbitControls(camera, domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.rotateSpeed = 0.78
    this.controls.zoomSpeed = 0.92
    this.controls.panSpeed = 0.75
    this.controls.minDistance = 0.9
    this.controls.maxDistance = 18.0
    this.controls.maxPolarAngle = Math.PI / 2 - 0.025
    this.controls.minPolarAngle = 0.08

    this.controls.addEventListener('start', () => {
      this.cancelTransition()
    })

    this.goToPreset(initialPreset, true)
  }

  get activePreset(): CameraPresetId {
    return this.currentPreset
  }

  get isTransitioning(): boolean {
    return this.transition !== null
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
  }

  setViewportSize(width: number, height: number): void {
    this.viewportW = Math.max(width, 1)
    this.viewportH = Math.max(height, 1)
    this.applyViewOffset()
  }

  setSafeAreaInsets(insets: { left?: number; right?: number; top?: number; bottom?: number }): void {
    if (insets.left !== undefined) this.insetLeft = Math.max(0, insets.left)
    if (insets.right !== undefined) this.insetRight = Math.max(0, insets.right)
    if (insets.top !== undefined) this.insetTop = Math.max(0, insets.top)
    if (insets.bottom !== undefined) this.insetBottom = Math.max(0, insets.bottom)
    this.applyViewOffset()
  }

  private applyViewOffset(): void {
    const w = this.viewportW
    const h = this.viewportH
    if (w <= 1 || h <= 1) return

    // Shift optical center toward the center of the unobstructed area between side drawers & top/bottom bars
    const shiftX = (this.insetRight - this.insetLeft) * 0.5
    const shiftY = (this.insetBottom - this.insetTop) * 0.45

    if (Math.abs(shiftX) < 1 && Math.abs(shiftY) < 1) {
      this.camera.clearViewOffset()
    } else {
      this.camera.setViewOffset(w, h, shiftX, shiftY, w, h)
    }
    this.camera.updateProjectionMatrix()
  }

  setViewModeContext(mode: ViewMode, instant = false): void {
    const prev = this.currentViewMode
    this.currentViewMode = mode
    if (this.currentPreset === 'overview') {
      if (mode === 'exploded' && prev !== 'exploded') {
        this.goToPose(EXPLODED_OVERVIEW_POSE, instant)
      } else if (mode !== 'exploded' && prev === 'exploded') {
        this.goToPreset('overview', instant)
      }
    }
  }

  getPose(): CameraPose {
    return {
      position: [
        Number(this.camera.position.x.toFixed(4)),
        Number(this.camera.position.y.toFixed(4)),
        Number(this.camera.position.z.toFixed(4)),
      ],
      target: [
        Number(this.controls.target.x.toFixed(4)),
        Number(this.controls.target.y.toFixed(4)),
        Number(this.controls.target.z.toFixed(4)),
      ],
      fov: Number(this.camera.fov.toFixed(2)),
    }
  }

  goToPreset(presetId: CameraPresetId, instant = false): void {
    const preset = CAMERA_PRESETS[presetId] ?? CAMERA_PRESETS.overview
    this.currentPreset = preset.id

    if (preset.id === 'overview' && this.currentViewMode === 'exploded') {
      this.goToPose(EXPLODED_OVERVIEW_POSE, instant)
      return
    }

    this.goToPose(
      {
        position: preset.position,
        target: preset.target,
        fov: preset.fov,
      },
      instant,
    )
  }

  goToPose(pose: CameraPose, instant = false): void {
    const targetPos = new THREE.Vector3(...pose.position)
    const targetLook = new THREE.Vector3(...pose.target)
    const targetFov = pose.fov ?? this.camera.fov

    if (instant || this.reducedMotion) {
      this.camera.position.copy(targetPos)
      this.controls.target.copy(targetLook)
      if (Math.abs(this.camera.fov - targetFov) > 0.01) {
        this.camera.fov = targetFov
        this.applyViewOffset()
      }
      this.controls.update()
      this.transition = null
      return
    }

    this.transition = {
      startPos: this.camera.position.clone(),
      endPos: targetPos,
      startTarget: this.controls.target.clone(),
      endTarget: targetLook,
      startFov: this.camera.fov,
      endFov: targetFov,
      elapsedSec: 0,
      durationSec: this.defaultDurationSec,
    }
  }

  focusObjects(
    objects: THREE.Object3D[],
    options: {
      padding?: number
      azimuthDeg?: number
      elevationDeg?: number
      instant?: boolean
      fov?: number
    } = {},
  ): void {
    const combined = new THREE.Box3()
    for (const obj of objects) {
      const box = computeVisibleBoundingBox(obj)
      if (!box.isEmpty()) combined.union(box)
    }
    if (combined.isEmpty()) return

    const sphere = new THREE.Sphere()
    combined.getBoundingSphere(sphere)
    const center = sphere.center
    const radius = Math.max(sphere.radius, 0.35)

    const fov = options.fov ?? 36
    const padding = options.padding ?? 1.55
    const vFov = THREE.MathUtils.degToRad(fov)
    const aspect = Math.max(this.camera.aspect, 0.6)
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)
    const halfFov = Math.min(vFov, hFov) / 2

    const dist = THREE.MathUtils.clamp(
      (radius * padding) / Math.max(Math.sin(halfFov), 0.14),
      1.25,
      9.2,
    )

    const az = THREE.MathUtils.degToRad(options.azimuthDeg ?? 20)
    const el = THREE.MathUtils.degToRad(options.elevationDeg ?? 22)

    const goalPos: [number, number, number] = [
      center.x + Math.sin(az) * Math.cos(el) * dist,
      Math.max(0.45, center.y + Math.sin(el) * dist),
      center.z + Math.cos(az) * Math.cos(el) * dist,
    ]

    this.goToPose(
      {
        position: goalPos,
        target: [center.x, center.y, center.z],
        fov,
      },
      options.instant ?? false,
    )
  }

  cancelTransition(): void {
    this.transition = null
  }

  update(dt: number): void {
    if (this.transition) {
      this.transition.elapsedSec += Math.min(dt, 0.06)
      const rawT = this.transition.elapsedSec / this.transition.durationSec
      const k = cubicEaseOut(rawT)

      this.camera.position.lerpVectors(this.transition.startPos, this.transition.endPos, k)
      this.controls.target.lerpVectors(
        this.transition.startTarget,
        this.transition.endTarget,
        k,
      )

      const nextFov = THREE.MathUtils.lerp(
        this.transition.startFov,
        this.transition.endFov,
        k,
      )
      if (Math.abs(nextFov - this.camera.fov) > 0.01) {
        this.camera.fov = nextFov
        this.applyViewOffset()
      }

      if (rawT >= 1) {
        this.camera.position.copy(this.transition.endPos)
        this.controls.target.copy(this.transition.endTarget)
        if (Math.abs(this.camera.fov - this.transition.endFov) > 0.01) {
          this.camera.fov = this.transition.endFov
          this.applyViewOffset()
        }
        this.transition = null
      }
    }

    this.controls.update()
  }

  dispose(): void {
    this.controls.dispose()
  }
}
