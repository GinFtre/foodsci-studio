import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { ThemeMode } from './types'

export interface StudioEnvironmentHandle {
  envMap: THREE.Texture
  dispose: () => void
}

export interface SharedMaterials {
  steelBody: THREE.MeshStandardMaterial
  steelDark: THREE.MeshStandardMaterial
  steelFlange: THREE.MeshStandardMaterial
  galvanizedSteel: THREE.MeshStandardMaterial
  valveBody: THREE.MeshStandardMaterial
  handwheelRed: THREE.MeshStandardMaterial
  handwheelBlue: THREE.MeshStandardMaterial
  motorBlue: THREE.MeshStandardMaterial
  motorHousing: THREE.MeshStandardMaterial
  glassSight: THREE.MeshPhysicalMaterial
  meterHousing: THREE.MeshStandardMaterial
  meterGlass: THREE.MeshPhysicalMaterial
  goldOil: THREE.MeshStandardMaterial
  amberEmulsion: THREE.MeshStandardMaterial
  emulsionInterface: THREE.MeshStandardMaterial
  enzymePhase: THREE.MeshStandardMaterial
  waterCondensate: THREE.MeshStandardMaterial
  valveAccent: THREE.MeshStandardMaterial
  probeRed: THREE.MeshStandardMaterial
  skidFrame: THREE.MeshStandardMaterial
  dispose: () => void
}

interface ProceduralSteelMaps {
  roughnessMap: THREE.CanvasTexture
  bumpMap: THREE.CanvasTexture
  dispose: () => void
}

/**
 * Generates deterministic brushed 316L stainless steel roughness & bump textures
 * scaled for meter-unit industrial vessels (zero external texture URLs).
 */
function createBrushedSteelMaps(): ProceduralSteelMaps {
  const size = 256
  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = size
  roughCanvas.height = size
  const rCtx = roughCanvas.getContext('2d')

  const bumpCanvas = document.createElement('canvas')
  bumpCanvas.width = size
  bumpCanvas.height = size
  const bCtx = bumpCanvas.getContext('2d')

  if (!rCtx || !bCtx) {
    throw new Error('Failed to create 2D canvas context for brushed 316L steel textures')
  }

  let seed = 133742
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }

  rCtx.fillStyle = '#525252'
  rCtx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)

  for (let y = 0; y < size; y++) {
    const bandShift = (rand() - 0.5) * 18
    const roughVal = Math.max(46, Math.min(126, Math.round(78 + bandShift)))
    rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`
    rCtx.fillRect(0, y, size, 1)

    const bumpVal = Math.max(102, Math.min(154, Math.round(128 + bandShift * 0.9)))
    bCtx.fillStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`
    bCtx.fillRect(0, y, size, 1)
  }

  for (let i = 0; i < 460; i++) {
    const x = Math.floor(rand() * size)
    const y = Math.floor(rand() * size)
    const len = 18 + Math.floor(rand() * 76)
    const bright = rand() > 0.5
    rCtx.fillStyle = bright ? 'rgba(148,148,148,0.22)' : 'rgba(38,38,38,0.24)'
    rCtx.fillRect(x, y, len, 1)
    if (x + len > size) {
      rCtx.fillRect(0, y, x + len - size, 1)
    }

    bCtx.fillStyle = bright ? 'rgba(176,176,176,0.2)' : 'rgba(84,84,84,0.2)'
    bCtx.fillRect(x, y, len, 1)
    if (x + len > size) {
      bCtx.fillRect(0, y, x + len - size, 1)
    }
  }

  const roughnessMap = new THREE.CanvasTexture(roughCanvas)
  roughnessMap.wrapS = THREE.RepeatWrapping
  roughnessMap.wrapT = THREE.RepeatWrapping
  roughnessMap.repeat.set(3, 2)

  const bumpMap = new THREE.CanvasTexture(bumpCanvas)
  bumpMap.wrapS = THREE.RepeatWrapping
  bumpMap.wrapT = THREE.RepeatWrapping
  bumpMap.repeat.set(3, 2)

  return {
    roughnessMap,
    bumpMap,
    dispose: () => {
      roughnessMap.dispose()
      bumpMap.dispose()
    },
  }
}

/**
 * Builds a high-contrast dark showroom softbox lighting studio for PMREM reflection baking.
 * Produces crisp cinematic cold-white, ice-blue, and warm-amber specular ribbons on 316L steel.
 */
function buildDarkSoftboxStudioScene(): { scene: THREE.Scene; dispose: () => void } {
  const studio = new THREE.Scene()
  studio.background = new THREE.Color(0x040914)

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
    const col = new THREE.Color(hex).multiplyScalar(intensity)
    const mat = new THREE.MeshBasicMaterial({
      color: col,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(pos[0], pos[1], pos[2])
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2])
    studio.add(mesh)
    geos.push(geo)
    mats.push(mat)
  }

  // 1. Overhead primary cool-white linear softbox strip (restrained peak so top domes stay metallic, never blown out)
  addSoftbox(22, 3.0, [0, 12, 2.5], [0, 0, 0], 0xe6f0fa, 2.35)
  // 2. Front-top secondary fill ribbon (keeps vessel fronts crisp without clipping specular)
  addSoftbox(18, 2.2, [2, 7.5, 13], [0, 1.5, 0], 0xd4e6fa, 1.65)
  // 3. Left-rear ice-blue sci-fi rim softbox (sharp cyan-blue edge highlight)
  addSoftbox(14, 7.0, [-13, 5.5, -9], [0, 1.5, 0], 0x38bdf8, 2.45)
  // 4. Right-front warm amber/gold reflection strip (lifts oil vessels & copper coil)
  addSoftbox(10, 5.5, [13, 4.5, 7], [0, 1.5, 0], 0xf59e0b, 1.45)
  // 5. Rear-top cold accent bar for silhouette separation
  addSoftbox(20, 2.0, [0, 9, -12], [0, 2, 0], 0x93c5fd, 1.65)
  // 6. Subtle cool-slate ground bounce so undersides never crush to dead black
  addSoftbox(26, 26, [0, -8, 0], [0, 0, 0], 0x1e3a5f, 0.55)

  return {
    scene: studio,
    dispose: () => {
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
    },
  }
}

/**
 * Creates a local studio IBL environment map via PMREMGenerator (zero external HDR URLs).
 * - 'dark': High-contrast dark showroom softbox rig for dramatic 316L stainless steel highlights.
 * - 'light': Clean bright industrial RoomEnvironment.
 */
export function createStudioEnvironment(
  renderer: THREE.WebGLRenderer,
  theme: ThemeMode = 'dark',
): StudioEnvironmentHandle {
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()

  let renderTarget: THREE.WebGLRenderTarget
  if (theme === 'dark') {
    const darkStudio = buildDarkSoftboxStudioScene()
    renderTarget = pmrem.fromScene(darkStudio.scene, 0.035)
    darkStudio.dispose()
  } else {
    const roomEnv = new RoomEnvironment()
    renderTarget = pmrem.fromScene(roomEnv, 0.04)
    roomEnv.dispose()
  }

  pmrem.dispose()

  return {
    envMap: renderTarget.texture,
    dispose: () => {
      renderTarget.dispose()
    },
  }
}

export function createSharedMaterials(): SharedMaterials {
  const steelMaps = createBrushedSteelMaps()

  const steelBody = new THREE.MeshStandardMaterial({
    color: 0xd8e2ec,
    metalness: 0.88,
    roughness: 0.24,
    roughnessMap: steelMaps.roughnessMap,
    bumpMap: steelMaps.bumpMap,
    bumpScale: 0.0032,
  })

  const steelDark = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.78,
    roughness: 0.4,
    roughnessMap: steelMaps.roughnessMap,
  })

  const steelFlange = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.86,
    roughness: 0.26,
    roughnessMap: steelMaps.roughnessMap,
    bumpMap: steelMaps.bumpMap,
    bumpScale: 0.0022,
  })

  const galvanizedSteel = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    metalness: 0.68,
    roughness: 0.44,
    roughnessMap: steelMaps.roughnessMap,
  })

  const valveBody = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.74,
    roughness: 0.34,
  })

  const handwheelRed = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    metalness: 0.3,
    roughness: 0.36,
  })

  const handwheelBlue = new THREE.MeshStandardMaterial({
    color: 0x2563eb,
    metalness: 0.34,
    roughness: 0.34,
  })

  const motorBlue = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    metalness: 0.48,
    roughness: 0.34,
  })

  const motorHousing = new THREE.MeshStandardMaterial({
    color: 0x172554,
    metalness: 0.56,
    roughness: 0.38,
  })

  const glassSight = new THREE.MeshPhysicalMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.24,
    roughness: 0.05,
    metalness: 0.05,
    transmission: 0.62,
    ior: 1.48,
    depthWrite: false,
  })

  const meterHousing = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.68,
    roughness: 0.3,
  })

  const meterGlass = new THREE.MeshPhysicalMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.14,
    roughness: 0.04,
    metalness: 0.08,
    ior: 1.48,
    depthWrite: false,
  })

  // Calibrated rich industrial liquids (saturated amber-gold depth, no whiteout at Bloom threshold=0.94)
  const goldOil = new THREE.MeshStandardMaterial({
    color: 0xd99b1e,
    emissive: 0x6b3a02,
    emissiveIntensity: 0.14,
    roughness: 0.2,
    metalness: 0.04,
    transparent: true,
    opacity: 0.9,
  })

  const amberEmulsion = new THREE.MeshStandardMaterial({
    color: 0xb86d16,
    emissive: 0x4f2302,
    emissiveIntensity: 0.12,
    roughness: 0.3,
    metalness: 0.03,
    transparent: true,
    opacity: 0.9,
  })

  const emulsionInterface = new THREE.MeshStandardMaterial({
    color: 0xc97b18,
    emissive: 0xb45309,
    emissiveIntensity: 0.42,
    roughness: 0.26,
    metalness: 0.04,
    transparent: true,
    opacity: 0.92,
  })

  const enzymePhase = new THREE.MeshStandardMaterial({
    color: 0x733b12,
    emissive: 0x361402,
    emissiveIntensity: 0.14,
    roughness: 0.36,
    metalness: 0.05,
    transparent: true,
    opacity: 0.94,
  })

  const waterCondensate = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.48,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.8,
  })

  const valveAccent = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.65,
    roughness: 0.34,
  })

  const probeRed = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0x991b1b,
    emissiveIntensity: 0.35,
    roughness: 0.32,
    metalness: 0.28,
  })

  const skidFrame = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.72,
    roughness: 0.42,
    roughnessMap: steelMaps.roughnessMap,
  })

  const allMaterials: THREE.Material[] = [
    steelBody,
    steelDark,
    steelFlange,
    galvanizedSteel,
    valveBody,
    handwheelRed,
    handwheelBlue,
    motorBlue,
    motorHousing,
    glassSight,
    meterHousing,
    meterGlass,
    goldOil,
    amberEmulsion,
    emulsionInterface,
    enzymePhase,
    waterCondensate,
    valveAccent,
    probeRed,
    skidFrame,
  ]

  return {
    steelBody,
    steelDark,
    steelFlange,
    galvanizedSteel,
    valveBody,
    handwheelRed,
    handwheelBlue,
    motorBlue,
    motorHousing,
    glassSight,
    meterHousing,
    meterGlass,
    goldOil,
    amberEmulsion,
    emulsionInterface,
    enzymePhase,
    waterCondensate,
    valveAccent,
    probeRed,
    skidFrame,
    dispose: () => {
      for (const mat of allMaterials) {
        mat.dispose()
      }
      steelMaps.dispose()
    },
  }
}

/**
 * Creates a sleek painted industrial pipe texture for calm steady state.
 */
export function createIdlePipeTexture(baseHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context for idle pipe texture')
  }

  ctx.fillStyle = baseHex
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.fillStyle = 'rgba(255,255,255,0.1)'
  ctx.fillRect(0, 0, 128, 10)
  ctx.fillStyle = 'rgba(2,6,23,0.18)'
  ctx.fillRect(0, 54, 128, 10)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Creates a crisp repeating directional chevron flow texture along the +U pipe axis.
 */
export function createFlowTexture(baseHex: string, streakHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context for pipe flow texture')
  }

  ctx.fillStyle = baseHex
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const grad = ctx.createLinearGradient(0, 0, 128, 0)
  grad.addColorStop(0, 'rgba(255,255,255,0)')
  grad.addColorStop(0.65, streakHex)
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = grad
  ctx.globalAlpha = 0.45
  ctx.fillRect(0, 8, 128, 48)
  ctx.fillRect(128, 8, 128, 48)
  ctx.globalAlpha = 1

  const drawChevron = (xOffset: number): void => {
    ctx.beginPath()
    ctx.moveTo(xOffset + 26, 12)
    ctx.lineTo(xOffset + 56, 32)
    ctx.lineTo(xOffset + 26, 52)
    ctx.lineTo(xOffset + 42, 52)
    ctx.lineTo(xOffset + 74, 32)
    ctx.lineTo(xOffset + 42, 12)
    ctx.closePath()
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  }

  drawChevron(24)
  drawChevron(152)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function createCutawayMaterial(baseColor = 0xd8e2ec): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: baseColor,
    metalness: 0.84,
    roughness: 0.25,
    transparent: false,
    opacity: 1,
    side: THREE.DoubleSide,
  })
}

export function createAlarmRingMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
}
