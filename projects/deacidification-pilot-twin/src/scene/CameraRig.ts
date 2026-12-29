import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { CameraPose, CameraPresetKey } from './types'

export type { CameraPose, CameraPresetKey } from './types'

export interface CameraPreset {
  position: THREE.Vector3
  target: THREE.Vector3
}

export interface FocusObjectOptions {
  /** Margin multiplier around bounding sphere radius (default 1.38) */
  padding?: number
  /** Horizontal offset angle from +Z front in degrees (default 16) */
  azimuthDeg?: number
  /** Vertical elevation angle in degrees (default 18) */
  elevationDeg?: number
  /** Jump immediately without easing (e.g. prefers-reduced-motion) */
  instant?: boolean
}

export interface TourChoreographyState {
  /** Current tour clock in [0, 24) seconds */
  timeSec: number
  /** Whether R-201 cutaway120 should be active during this tour segment */
  reactorCutaway: boolean
  /** Continuous R-201 staggered explode factor [0..1] */
  reactorExplode: number
  /** Active highlight focus cue */
  focusCue: 'overview' | 'reactor' | 'settlers' | 'recycle'
}

export const CAMERA_PRESETS: Record<CameraPresetKey, CameraPreset> = {
  overview: {
    position: new THREE.Vector3(0.4, 7.2, 18.4),
    target: new THREE.Vector3(0.2, 2.25, 0),
  },
  feed: {
    position: new THREE.Vector3(-8.4, 4.0, 7.8),
    target: new THREE.Vector3(-8.3, 1.9, 0.2),
  },
  reactor: {
    position: new THREE.Vector3(-2.6, 3.6, 6.2),
    target: new THREE.Vector3(-3.4, 2.25, 0.05),
  },
  settlers: {
    position: new THREE.Vector3(2.2, 3.1, 6.8),
    target: new THREE.Vector3(2.2, 2.05, 0.2),
  },
  recovery: {
    position: new THREE.Vector3(6.8, 3.8, 7.4),
    target: new THREE.Vector3(6.8, 1.8, 0.2),
  },
  finished: {
    position: new THREE.Vector3(9.8, 4.0, 7.6),
    target: new THREE.Vector3(9.8, 2.0, 0.2),
  },
}

const TOUR_DURATION_SEC = 24

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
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

export class CameraRig {
  private goalPos: THREE.Vector3 | null = null
  private goalTarget: THREE.Vector3 | null = null

  // 24-second seamless cinematic loop curves
  private readonly tourPosCurve: THREE.CatmullRomCurve3
  private readonly tourTargetCurve: THREE.CatmullRomCurve3
  private readonly tmpPos = new THREE.Vector3()
  private readonly tmpTarget = new THREE.Vector3()

  private tourActive = false
  private tourTime = 0
  private onTourStoppedByUser: (() => void) | null = null

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly controls: OrbitControls,
  ) {
    // 24s Cinematic Showroom Loop:
    // 0-5s:  Low-angle sweeping wide arc gliding past glowing pulse pipework
    // 5-13s: Push-in hero shot on R-201 (120° cutaway -> staggered explode -> close orbit)
    // 13-19s: Smooth lateral glide to S-301/S-302 borosilicate dual-phase sight windows
    // 19-24s: Crane rise past overhead enzyme recycle gallery back to wide overview
    this.tourPosCurve = new THREE.CatmullRomCurve3(
      [
        // t ~ 0s: Wide hero establishing angle
        new THREE.Vector3(-12.2, 4.3, 14.8),
        // t ~ 3s: Low dramatic glide across feed & main skid
        new THREE.Vector3(-6.4, 2.9, 10.6),
        // t ~ 6s: Push-in to R-201 front-right for 120° cutaway & vortex reveal
        new THREE.Vector3(-1.4, 3.25, 5.2),
        // t ~ 9.5s: Elevated 3/4 orbit as R-201 explodes (jacket -> shell -> top 3 motors)
        new THREE.Vector3(-4.95, 4.15, 5.85),
        // t ~ 13s: Pull back slightly and glide east toward settlers
        new THREE.Vector3(-0.3, 2.9, 6.2),
        // t ~ 16s: Macro close-up of S-301 / S-302 sight glass dual-phase stratification
        new THREE.Vector3(2.2, 2.45, 4.55),
        // t ~ 19.5s: Rise over recovery tank & glowing overhead enzyme recycle gallery
        new THREE.Vector3(8.6, 6.2, 9.8),
        // t ~ 22.5s: Sweeping crane arc back toward wide front overview
        new THREE.Vector3(2.4, 7.6, 17.6),
      ],
      true,
      'centripetal',
      0.5,
    )

    this.tourTargetCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-1.2, 2.0, 0.1),
        new THREE.Vector3(-3.4, 2.0, 0.2),
        new THREE.Vector3(-3.4, 2.15, 0.15),
        new THREE.Vector3(-3.4, 2.55, 0.15),
        new THREE.Vector3(-0.6, 2.1, 0.2),
        new THREE.Vector3(2.15, 2.02, 0.2),
        new THREE.Vector3(4.2, 3.05, -0.45),
        new THREE.Vector3(0.2, 2.25, 0.0),
      ],
      true,
      'centripetal',
      0.5,
    )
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
    }
  }

  setTourActive(active: boolean, onStopByUser?: () => void): void {
    if (active) {
      this.tourActive = true
      this.tourTime = 0
      this.goalPos = null
      this.goalTarget = null
      this.onTourStoppedByUser = onStopByUser ?? null
    } else {
      this.tourActive = false
      this.onTourStoppedByUser = null
    }
  }

  get isTourActive(): boolean {
    return this.tourActive
  }

  /** Called immediately when the user drags, wheels, or triggers manual camera control. */
  notifyUserInteraction(): void {
    this.cancelTransition()
    if (this.tourActive) {
      const cb = this.onTourStoppedByUser
      this.tourActive = false
      this.onTourStoppedByUser = null
      cb?.()
    }
  }

  goTo(presetKey: CameraPresetKey, instant = false): void {
    this.tourActive = false
    this.onTourStoppedByUser = null
    const preset = CAMERA_PRESETS[presetKey]
    if (instant) {
      this.camera.position.copy(preset.position)
      this.controls.target.copy(preset.target)
      this.controls.update()
      this.cancelTransition()
      return
    }
    this.goalPos = preset.position.clone()
    this.goalTarget = preset.target.clone()
  }

  goToPose(pose: CameraPose, instant = false): void {
    this.tourActive = false
    this.onTourStoppedByUser = null
    const pos = new THREE.Vector3(...pose.position)
    const target = new THREE.Vector3(...pose.target)
    if (instant) {
      this.camera.position.copy(pos)
      this.controls.target.copy(target)
      this.controls.update()
      this.cancelTransition()
      return
    }
    this.goalPos = pos
    this.goalTarget = target
  }

  /**
   * Computes a bounding-box-adaptive front-3/4 vantage point for any equipment unit
   * so solo isolation, 120° cutaway, and exploded inspection always frame cleanly.
   */
  focusObject(targetObj: THREE.Object3D, options: FocusObjectOptions = {}): void {
    this.tourActive = false
    this.onTourStoppedByUser = null

    const padding = options.padding ?? 1.42
    const azimuthDeg = options.azimuthDeg ?? 16
    const elevationDeg = options.elevationDeg ?? 17
    const instant = options.instant ?? false

    const box = computeVisibleBoundingBox(targetObj)
    if (box.isEmpty()) return

    const sphere = new THREE.Sphere()
    box.getBoundingSphere(sphere)
    const center = sphere.center
    const radius = Math.max(sphere.radius, 0.95)

    const vFov = THREE.MathUtils.degToRad(this.camera.fov)
    const aspect = Math.max(this.camera.aspect, 0.5)
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)
    const halfFov = Math.min(vFov, hFov) / 2

    const rawDist = (radius * padding) / Math.max(Math.sin(halfFov), 0.12)
    const minSafe = Math.max(this.controls.minDistance + 0.35, 2.8)
    const maxSafe = Math.min(this.controls.maxDistance - 1.0, 22)
    const dist = THREE.MathUtils.clamp(rawDist, minSafe, maxSafe)

    const az = THREE.MathUtils.degToRad(azimuthDeg)
    const el = THREE.MathUtils.degToRad(elevationDeg)
    const goalPos = new THREE.Vector3(
      center.x + Math.sin(az) * Math.cos(el) * dist,
      Math.max(1.25, center.y + Math.sin(el) * dist),
      center.z + Math.cos(az) * Math.cos(el) * dist,
    )
    const goalTarget = center.clone()

    if (instant) {
      this.camera.position.copy(goalPos)
      this.controls.target.copy(goalTarget)
      this.controls.update()
      this.cancelTransition()
      return
    }

    this.goalPos = goalPos
    this.goalTarget = goalTarget
  }

  cancelTransition(): void {
    this.goalPos = null
    this.goalTarget = null
  }

  get isTransitioning(): boolean {
    return this.goalPos !== null && this.goalTarget !== null
  }

  /**
   * Advances camera transitions or the 24-second seamless cinematic tour.
   * Returns tour choreography cues when tourActive is true.
   */
  update(dt: number, reducedMotion = false): TourChoreographyState | null {
    if (this.tourActive) {
      const speed = reducedMotion ? 0.35 : 1
      this.tourTime = (this.tourTime + dt * speed) % TOUR_DURATION_SEC
      const u = this.tourTime / TOUR_DURATION_SEC

      this.tourPosCurve.getPointAt(u, this.tmpPos)
      this.tourTargetCurve.getPointAt(u, this.tmpTarget)

      // Smooth cinematic damping into the spline (avoids any hard jump when tour starts)
      const followAlpha = 1 - Math.exp(-3.8 * dt)
      this.camera.position.lerp(this.tmpPos, followAlpha)
      this.controls.target.lerp(this.tmpTarget, followAlpha)

      const t = this.tourTime
      // (5-8.2s) R-201 120° cutaway reveal, (8.2-12.5s) smooth staggered explode & retract
      const reactorCutaway = t >= 4.8 && t < 8.4
      let reactorExplode = 0
      if (t >= 7.8 && t < 13.6) {
        const rampUp = smoothstep(7.8, 10.2, t)
        const rampDown = 1 - smoothstep(11.6, 13.4, t)
        reactorExplode = Math.min(rampUp, rampDown)
      }

      const focusCue: TourChoreographyState['focusCue'] =
        t < 4.8 ? 'overview' : t < 13.6 ? 'reactor' : t < 19.2 ? 'settlers' : 'recycle'

      return {
        timeSec: t,
        reactorCutaway,
        reactorExplode,
        focusCue,
      }
    }

    if (!this.goalPos || !this.goalTarget) return null
    const alpha = 1 - Math.exp(-7.5 * dt)
    this.camera.position.lerp(this.goalPos, alpha)
    this.controls.target.lerp(this.goalTarget, alpha)

    if (
      this.camera.position.distanceTo(this.goalPos) < 0.025 &&
      this.controls.target.distanceTo(this.goalTarget) < 0.025
    ) {
      this.camera.position.copy(this.goalPos)
      this.controls.target.copy(this.goalTarget)
      this.goalPos = null
      this.goalTarget = null
    }
    return null
  }
}
