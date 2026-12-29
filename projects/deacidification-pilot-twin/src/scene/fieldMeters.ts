import * as THREE from 'three'
import { EQUIPMENT_LIST, TAG_MAP, type EquipmentId, type PlantSnapshot } from '@/core/tags'
import type { SharedMaterials } from './materials'
import type { SceneNodeUserData, ThemeMode } from './types'

export interface FieldMetersUpdateOptions {
  /** Set false when WebSocket/PLC link is disconnected so screens show "缺测 / --" */
  connected?: boolean
  /** Elapsed time in seconds for alarm lamp flashing */
  elapsed?: number
}

interface MeterRowSpec {
  tagId: string
  shortName: string
}

interface MicroScreenMeterRuntime {
  id: string
  equipmentId: EquipmentId
  title: string
  rows: MeterRowSpec[]
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.CanvasTexture
  screenMat: THREE.MeshBasicMaterial
  glassMat: THREE.MeshPhysicalMaterial
  accentTrimMat: THREE.MeshStandardMaterial
  worldPos: THREE.Vector3
  lastRenderKey: string
}

interface DualStatusLampRuntime {
  id: string
  equipmentId: EquipmentId
  labelPrefix: string
  ledMat: THREE.MeshStandardMaterial
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.CanvasTexture
  badgeMat: THREE.MeshBasicMaterial
  worldPos: THREE.Vector3
  lastStateKey: string
  flashing: boolean
}

interface SightScaleRuntime {
  equipmentId: 'SETTLER_1' | 'SETTLER_2'
  levelTag: 'LI-05' | 'LI-06'
  oilRatioTag: 'LG-01' | 'LG-02'
  pointerMesh: THREE.Mesh
  baseBottomY: number
  maxHeight: number
}

interface NameplateRuntime {
  equipmentId: EquipmentId
  code: string
  name: string
  group: THREE.Group
  basePos: THREE.Vector3
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.CanvasTexture
  faceMat: THREE.MeshBasicMaterial
  trimMat: THREE.MeshStandardMaterial
}

function assignUserData(obj: THREE.Object3D, data: SceneNodeUserData): void {
  obj.userData = { ...obj.userData, ...data }
  obj.traverse((child) => {
    child.userData = { ...child.userData, ...data }
  })
}

function formatTagReading(
  snapshot: PlantSnapshot | null,
  tagId: string,
  connected: boolean,
): {
  valueText: string
  unit: string
  ratio: number | null
  alarm: 'normal' | 'warning' | 'critical' | 'missing'
} {
  const def = TAG_MAP[tagId]
  const unit = def?.unit ?? ''

  if (!connected || !snapshot) {
    return { valueText: '缺测 / --', unit: '', ratio: null, alarm: 'missing' }
  }

  const raw = snapshot.tags[tagId]
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { valueText: '缺测 / --', unit: '', ratio: null, alarm: 'missing' }
  }

  const precision = def?.precision ?? 1
  const valueText = raw.toFixed(precision)
  const span = def ? Math.max(1e-4, def.max - def.min) : 100
  const ratio = def ? Math.max(0, Math.min(1, (raw - def.min) / span)) : 0.5

  let alarm: 'normal' | 'warning' | 'critical' = 'normal'
  for (const a of snapshot.alarms) {
    if (a.tagId === tagId) {
      if (a.severity === 'critical') {
        alarm = 'critical'
        break
      }
      alarm = 'warning'
    }
  }
  return { valueText, unit, ratio, alarm }
}

/**
 * Physical 3D field instrumentation layer (C08 / C05 / R02 + Dark-Stage HUD):
 * 1) 8 vessel equipment code nameplates (V-101 ~ V-501), with R-201 explode avoidance offset
 * 2) S-301 / S-302 borosilicate sight-window phase percentage scale rulers (LG-01 / LG-02)
 * 3) Grounded entity 3D micro-screen HUDs (obsidian screen + luminous ice-blue trim + mini bars,
 *    anti-Z-fighting glass offset >= 0.004m, dirty-flag Canvas redraws, distance fade, "-- / 缺测")
 * 4) Dual-coded (color LED + text) motor/pump status beacons
 */
export class FieldMeters {
  readonly group = new THREE.Group()

  private readonly meters: MicroScreenMeterRuntime[] = []
  private readonly lamps: DualStatusLampRuntime[] = []
  private readonly sightScales: SightScaleRuntime[] = []
  private readonly nameplates: NameplateRuntime[] = []
  private readonly pickableObjects: THREE.Object3D[] = []
  private readonly disposableGeometries: THREE.BufferGeometry[] = []
  private readonly disposableMaterials: THREE.Material[] = []
  private readonly disposableTextures: THREE.Texture[] = []

  private theme: ThemeMode = 'dark'
  private r201Nameplate: NameplateRuntime | null = null
  private _redrawCount = 0
  private internalElapsed = 0

  constructor(private readonly mats: SharedMaterials) {
    this.group.name = 'FIELD_METERS_ROOT'
    this.buildVesselNameplates()
    this.buildSettlerSightScales()
    this.buildMicroScreenMeters()
    this.buildDualCodedStatusLamps()
  }

  /** Number of actual 2D canvas redraws executed (for dirty-flag steady-state verification). */
  get redrawCount(): number {
    return this._redrawCount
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

  private drawNameplateCanvas(np: NameplateRuntime): void {
    const { ctx, canvas } = np
    const isDark = this.theme === 'dark'
    this._redrawCount += 1

    if (isDark) {
      ctx.fillStyle = '#060d1a'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#0c1c36'
      ctx.fillRect(0, 0, 512, 82)
      ctx.fillStyle = '#38bdf8'
      ctx.fillRect(0, 0, 14, 176)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.35)'
      ctx.fillRect(14, 81, 498, 2)

      ctx.fillStyle = '#e0f2fe'
      ctx.font = '800 50px "JetBrains Mono", "Consolas", monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(np.code, 264, 42)

      ctx.fillStyle = '#f8fafc'
      ctx.font = '700 38px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
      ctx.fillText(np.name, 264, 130, 470)
    } else {
      ctx.fillStyle = '#0f172a'
      ctx.fillRect(0, 0, 512, 82)
      ctx.fillStyle = '#2563eb'
      ctx.fillRect(0, 0, 14, 176)
      ctx.fillStyle = '#f8fafc'
      ctx.fillRect(14, 82, 498, 94)

      ctx.fillStyle = '#ffffff'
      ctx.font = '800 50px "JetBrains Mono", "Consolas", monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(np.code, 264, 42)

      ctx.fillStyle = '#0f172a'
      ctx.font = '700 38px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
      ctx.fillText(np.name, 264, 130, 470)
    }

    np.texture.needsUpdate = true
  }

  private buildVesselNameplates(): void {
    const placements: Record<
      EquipmentId,
      { pos: [number, number, number]; width: number; height: number }
    > = {
      RAW_OIL_TANK: { pos: [-9.5, 2.66, 0.98], width: 0.52, height: 0.2 },
      PREMIX_TANK: { pos: [-7.2, 2.2, 0.89], width: 0.52, height: 0.2 },
      VACUUM_CONDENSER: { pos: [-2.1, 4.18, -1.58], width: 0.56, height: 0.2 },
      REACTOR_100L: { pos: [-3.4, 3.36, 1.46], width: 0.66, height: 0.22 },
      SETTLER_1: { pos: [0.6, 3.38, 0.98], width: 0.54, height: 0.2 },
      SETTLER_2: { pos: [3.8, 3.38, 0.98], width: 0.54, height: 0.2 },
      RECOVERY_TANK: { pos: [6.8, 2.34, 0.91], width: 0.52, height: 0.2 },
      FINISHED_TANK: { pos: [9.8, 2.58, 1.11], width: 0.54, height: 0.2 },
    }

    for (const eq of EQUIPMENT_LIST) {
      const cfg = placements[eq.id]
      const plateGroup = new THREE.Group()
      plateGroup.name = `NAMEPLATE_${eq.code.replace('-', '')}`
      plateGroup.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2])

      const back = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(cfg.width, cfg.height, 0.016)),
        this.mats.meterHousing,
      )
      plateGroup.add(back)

      // Subtle glowing top trim line for dark-stage legibility
      const trimMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x38bdf8,
          emissiveIntensity: 1.1,
          roughness: 0.25,
        }),
      )
      const topTrim = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(cfg.width + 0.01, 0.008, 0.018)),
        trimMat,
      )
      topTrim.position.y = cfg.height / 2 + 0.004
      plateGroup.add(topTrim)

      const canvas = document.createElement('canvas')
      canvas.width = 512
      canvas.height = 176
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Failed to create 2D canvas context for vessel nameplate')

      const tex = this.trackTex(new THREE.CanvasTexture(canvas))
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 4

      const faceMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.98,
        }),
      )
      const face = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(cfg.width - 0.02, cfg.height - 0.02)),
        faceMat,
      )
      face.position.z = 0.012
      plateGroup.add(face)

      assignUserData(plateGroup, {
        equipmentId: eq.id,
        layer: 'instruments',
        subpartLabel: `${eq.code} ${eq.name} 位号铭牌`,
        description: eq.role,
      })

      this.group.add(plateGroup)
      this.pickableObjects.push(plateGroup)

      const runtime: NameplateRuntime = {
        equipmentId: eq.id,
        code: eq.code,
        name: eq.name,
        group: plateGroup,
        basePos: new THREE.Vector3(...cfg.pos),
        canvas,
        ctx,
        texture: tex,
        faceMat,
        trimMat,
      }
      this.drawNameplateCanvas(runtime)
      this.nameplates.push(runtime)
      if (eq.id === 'REACTOR_100L') {
        this.r201Nameplate = runtime
      }
    }
  }

  private buildSettlerSightScales(): void {
    const configs: {
      equipmentId: 'SETTLER_1' | 'SETTLER_2'
      code: string
      x: number
      levelTag: 'LI-05' | 'LI-06'
      oilRatioTag: 'LG-01' | 'LG-02'
    }[] = [
      { equipmentId: 'SETTLER_1', code: 'S301', x: 0.6, levelTag: 'LI-05', oilRatioTag: 'LG-01' },
      { equipmentId: 'SETTLER_2', code: 'S302', x: 3.8, levelTag: 'LI-06', oilRatioTag: 'LG-02' },
    ]

    const baseBottomY = 1.06
    const maxHeight = 2.05

    for (const cfg of configs) {
      const scaleGroup = new THREE.Group()
      scaleGroup.name = `SIGHT_SCALE_${cfg.code}_${cfg.oilRatioTag.replace('-', '')}`

      const rulerX = cfg.x + 0.365
      const rulerZ = 1.055
      const rulerCenterY = baseBottomY + maxHeight / 2

      const backing = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.14, maxHeight + 0.06, 0.016)),
        this.mats.meterHousing,
      )
      backing.position.set(rulerX, rulerCenterY, rulerZ)
      scaleGroup.add(backing)

      const canvas = document.createElement('canvas')
      canvas.width = 128
      canvas.height = 512
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Failed to create 2D canvas context for sight scale ruler')

      ctx.fillStyle = '#081224'
      ctx.fillRect(0, 0, 128, 512)
      ctx.fillStyle = '#0284c7'
      ctx.fillRect(0, 0, 128, 30)
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 18px "JetBrains Mono", monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(cfg.oilRatioTag, 64, 16)

      const topPad = 42
      const botPad = 24
      const usableH = 512 - topPad - botPad
      for (let pct = 0; pct <= 100; pct += 10) {
        const y = topPad + usableH * (1 - pct / 100)
        const isMajor = pct % 20 === 0
        ctx.fillStyle = isMajor ? '#38bdf8' : '#64748b'
        ctx.fillRect(6, y - 1, isMajor ? 34 : 20, isMajor ? 3 : 2)
        if (isMajor) {
          ctx.fillStyle = '#e2e8f0'
          ctx.font = '700 22px "JetBrains Mono", monospace'
          ctx.textAlign = 'right'
          ctx.fillText(`${pct}%`, 120, y + 1)
        }
      }

      const tex = this.trackTex(new THREE.CanvasTexture(canvas))
      tex.colorSpace = THREE.SRGBColorSpace
      const rulerFace = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(0.132, maxHeight + 0.02)),
        this.trackMat(new THREE.MeshBasicMaterial({ map: tex })),
      )
      rulerFace.position.set(rulerX, rulerCenterY, rulerZ + 0.012)
      scaleGroup.add(rulerFace)

      const pointerMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.35,
          roughness: 0.22,
        }),
      )
      const pointer = new THREE.Mesh(
        this.trackGeo(new THREE.ConeGeometry(0.032, 0.075, 4)),
        pointerMat,
      )
      pointer.rotation.z = Math.PI / 2
      pointer.position.set(rulerX - 0.09, baseBottomY + maxHeight * 0.3, rulerZ + 0.02)
      scaleGroup.add(pointer)

      assignUserData(scaleGroup, {
        equipmentId: cfg.equipmentId,
        layer: 'instruments',
        tagId: cfg.oilRatioTag,
        subpartLabel: `${cfg.code} 玻璃视窗分相刻度尺 (${cfg.oilRatioTag})`,
        description: `读取 ${cfg.levelTag} 总液位与 ${cfg.oilRatioTag} 上层脱酸油分相界面高度`,
      })

      this.group.add(scaleGroup)
      this.pickableObjects.push(scaleGroup)
      this.sightScales.push({
        equipmentId: cfg.equipmentId,
        levelTag: cfg.levelTag,
        oilRatioTag: cfg.oilRatioTag,
        pointerMesh: pointer,
        baseBottomY,
        maxHeight,
      })
    }
  }

  private createMicroScreenAssembly(config: {
    id: string
    equipmentId: EquipmentId
    title: string
    primaryTagId: string
    pos: [number, number, number]
    baseY: number
    rotY?: number
    width: number
    height: number
    rows: MeterRowSpec[]
  }): void {
    const root = new THREE.Group()
    root.name = config.id
    root.position.set(config.pos[0], config.pos[1], config.pos[2])
    root.rotation.y = config.rotY ?? 0

    // Grounded steel mounting stanchion (strictly non-pickable)
    const poleH = Math.max(0.12, config.pos[1] - config.height / 2 - config.baseY)
    const stanchion = new THREE.Group()
    const pole = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.028, 0.032, poleH, 12)),
      this.mats.galvanizedSteel,
    )
    pole.position.y = -config.height / 2 - poleH / 2
    pole.castShadow = true
    stanchion.add(pole)

    const basePlate = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.11, 0.12, 0.022, 16)),
      this.mats.steelDark,
    )
    basePlate.position.y = -config.height / 2 - poleH + 0.011
    stanchion.add(basePlate)

    assignUserData(stanchion, { layer: 'instruments', nonPickable: true })
    root.add(stanchion)

    // Metallic beveled instrument housing
    const depth = 0.09
    const headGroup = new THREE.Group()
    const housing = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(config.width, config.height, depth)),
      this.mats.meterHousing,
    )
    housing.castShadow = true
    headGroup.add(housing)

    // Slim glowing ice-blue perimeter frame for dark-stage HUD polish (catches subtle Bloom)
    const accentTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.35,
        roughness: 0.2,
        metalness: 0.1,
      }),
    )
    const barThick = 0.012
    const barZ = depth / 2 + 0.002
    const topBar = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(config.width + 0.016, barThick, 0.012)),
      accentTrimMat,
    )
    topBar.position.set(0, config.height / 2 + barThick / 2, barZ)
    const botBar = topBar.clone()
    botBar.position.y = -config.height / 2 - barThick / 2

    const leftBar = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(barThick, config.height + 0.016, 0.012)),
      accentTrimMat,
    )
    leftBar.position.set(-config.width / 2 - barThick / 2, 0, barZ)
    const rightBar = leftBar.clone()
    rightBar.position.x = config.width / 2 + barThick / 2
    headGroup.add(topBar, botBar, leftBar, rightBar)

    // Screen CanvasTexture (dirty-flag redrawn only when formatted text or theme changes)
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = Math.max(272, 86 + config.rows.length * 82)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(`Failed to create 2D canvas context for field meter ${config.id}`)

    const texture = this.trackTex(new THREE.CanvasTexture(canvas))
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4

    const screenMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 1,
      }),
    )

    // Screen plane at z = depth/2 + 0.006 (clear of housing face by 6 mm)
    const screenPlane = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(config.width - 0.036, config.height - 0.036)),
      screenMat,
    )
    screenPlane.position.z = depth / 2 + 0.006
    headGroup.add(screenPlane)

    // Protective glass cover offset +0.006 m in front of screen (>= 0.004 m anti-Z-fighting rule)
    const glassMat = this.trackMat(this.mats.meterGlass.clone())
    const glassPane = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(config.width - 0.02, config.height - 0.02)),
      glassMat,
    )
    glassPane.position.z = depth / 2 + 0.012
    headGroup.add(glassPane)

    assignUserData(headGroup, {
      equipmentId: config.equipmentId,
      layer: 'instruments',
      tagId: config.primaryTagId,
      subpartLabel: `${config.title} (${config.id})`,
      description: `在线监测: ${config.rows.map((r) => r.tagId).join(' / ')}`,
    })
    root.add(headGroup)

    this.group.add(root)
    this.pickableObjects.push(headGroup)

    const runtime: MicroScreenMeterRuntime = {
      id: config.id,
      equipmentId: config.equipmentId,
      title: config.title,
      rows: config.rows,
      canvas,
      ctx,
      texture,
      screenMat,
      glassMat,
      accentTrimMat,
      worldPos: new THREE.Vector3(...config.pos),
      lastRenderKey: '',
    }
    this.meters.push(runtime)
    this.renderMeterCanvas(runtime, null, false)
  }

  private buildMicroScreenMeters(): void {
    this.createMicroScreenAssembly({
      id: 'METER_R201_PANEL',
      equipmentId: 'REACTOR_100L',
      title: 'R-201 反应釜现场表',
      primaryTagId: 'TIC-01',
      pos: [-1.85, 1.56, 1.38],
      baseY: 0.14,
      rotY: -0.14,
      width: 0.88,
      height: 0.86,
      rows: [
        { tagId: 'TIC-01', shortName: '釜温' },
        { tagId: 'PI-01', shortName: '釜压' },
        { tagId: 'LI-03', shortName: '液位' },
        { tagId: 'AI-01', shortName: '酸价' },
        { tagId: 'SI-01', shortName: '均质' },
      ],
    })

    this.createMicroScreenAssembly({
      id: 'METER_VC101_PIC01',
      equipmentId: 'VACUUM_CONDENSER',
      title: 'VC-101 真空脱水表',
      primaryTagId: 'PIC-01',
      pos: [-2.05, 4.02, -1.08],
      baseY: 3.31,
      rotY: 0.08,
      width: 0.78,
      height: 0.58,
      rows: [
        { tagId: 'PIC-01', shortName: '真空' },
        { tagId: 'LI-04', shortName: '脱水' },
        { tagId: 'TI-02', shortName: '尾温' },
      ],
    })

    this.createMicroScreenAssembly({
      id: 'METER_S301_PANEL',
      equipmentId: 'SETTLER_1',
      title: 'S-301 一级分层表',
      primaryTagId: 'LG-01',
      pos: [1.56, 1.32, 1.18],
      baseY: 0.14,
      rotY: -0.06,
      width: 0.72,
      height: 0.56,
      rows: [
        { tagId: 'TIC-02', shortName: '伴热' },
        { tagId: 'LI-05', shortName: '液位' },
        { tagId: 'LG-01', shortName: '油相' },
      ],
    })

    this.createMicroScreenAssembly({
      id: 'METER_S302_PANEL',
      equipmentId: 'SETTLER_2',
      title: 'S-302 二级分层表',
      primaryTagId: 'LG-02',
      pos: [4.76, 1.32, 1.18],
      baseY: 0.14,
      rotY: -0.06,
      width: 0.72,
      height: 0.56,
      rows: [
        { tagId: 'TIC-03', shortName: '伴热' },
        { tagId: 'LI-06', shortName: '液位' },
        { tagId: 'LG-02', shortName: '油相' },
      ],
    })
  }

  private renderMeterCanvas(
    meter: MicroScreenMeterRuntime,
    snapshot: PlantSnapshot | null,
    connected: boolean,
  ): void {
    const formatted = meter.rows.map((r) => ({
      ...r,
      ...formatTagReading(snapshot, r.tagId, connected),
    }))

    const renderKey =
      `${this.theme}|${connected ? 'C' : 'D'}|` +
      formatted.map((f) => `${f.tagId}:${f.valueText}:${f.alarm}`).join('|')

    if (renderKey === meter.lastRenderKey) {
      return
    }
    meter.lastRenderKey = renderKey
    this._redrawCount += 1

    const { ctx, canvas } = meter
    const w = canvas.width
    const h = canvas.height
    const isDark = this.theme === 'dark'

    // Deep obsidian sci-fi HUD in dark mode / crisp slate HMI in light mode
    ctx.fillStyle = isDark ? '#060d1a' : '#0b1324'
    ctx.fillRect(0, 0, w, h)

    // Subtle glowing border inset
    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.42)' : 'rgba(148, 163, 184, 0.35)'
    ctx.lineWidth = 3
    ctx.strokeRect(4, 4, w - 8, h - 8)

    // Header bar
    ctx.fillStyle = connected ? (isDark ? '#0c2448' : '#1d4ed8') : '#334155'
    ctx.fillRect(6, 6, w - 12, 60)

    // Top-header cyan accent line
    ctx.fillStyle = connected ? '#38bdf8' : '#ef4444'
    ctx.fillRect(6, 64, w - 12, 3)

    ctx.fillStyle = '#f8fafc'
    ctx.font = '700 28px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(meter.title, 20, 36)

    // Online / offline status badge
    ctx.fillStyle = connected ? '#15803d' : '#b91c1c'
    ctx.fillRect(w - 114, 18, 94, 32)
    ctx.fillStyle = '#ffffff'
    ctx.font = '700 19px "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(connected ? '在线' : '离线', w - 67, 35)

    // Tag reading rows + mini progress bar
    const rowStartY = 76
    const rowH = (h - rowStartY - 12) / formatted.length

    formatted.forEach((row, idx) => {
      const y = rowStartY + idx * rowH
      if (idx % 2 === 1) {
        ctx.fillStyle = isDark ? 'rgba(15, 31, 56, 0.55)' : 'rgba(30, 41, 59, 0.5)'
        ctx.fillRect(12, y, w - 24, rowH - 4)
      }

      const textY = y + rowH * 0.42

      ctx.fillStyle = '#38bdf8'
      ctx.font = '700 24px "JetBrains Mono", "Consolas", monospace'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(row.tagId, 20, textY)

      ctx.fillStyle = '#94a3b8'
      ctx.font = '600 21px "Microsoft YaHei", sans-serif'
      ctx.fillText(row.shortName, 134, textY)

      let valColor = '#f8fafc'
      let barColor = '#38bdf8'
      if (row.alarm === 'critical') {
        valColor = '#f87171'
        barColor = '#ef4444'
      } else if (row.alarm === 'warning') {
        valColor = '#fbbf24'
        barColor = '#f59e0b'
      } else if (row.alarm === 'missing') {
        valColor = '#64748b'
        barColor = '#334155'
      }

      ctx.fillStyle = valColor
      ctx.font = '800 30px "JetBrains Mono", "Consolas", monospace'
      ctx.textAlign = 'right'
      const valDisplay = row.unit ? `${row.valueText} ${row.unit}` : row.valueText
      ctx.fillText(valDisplay, w - 20, textY, 255)

      // Mini precision progress bar along bottom of each row
      const barY = y + rowH - 12
      const barW = w - 40
      ctx.fillStyle = 'rgba(51, 65, 85, 0.65)'
      ctx.fillRect(20, barY, barW, 5)
      if (row.ratio !== null) {
        ctx.fillStyle = barColor
        ctx.fillRect(20, barY, Math.max(4, Math.round(barW * row.ratio)), 5)
      }
    })

    // Sync perimeter bezel color with critical alarm / connection state
    const hasCritical = formatted.some((r) => r.alarm === 'critical')
    const hasWarn = formatted.some((r) => r.alarm === 'warning')
    const trimHex = !connected ? 0x64748b : hasCritical ? 0xef4444 : hasWarn ? 0xf59e0b : 0x38bdf8
    meter.accentTrimMat.color.setHex(trimHex)
    meter.accentTrimMat.emissive.setHex(trimHex)
    meter.accentTrimMat.emissiveIntensity = isDark ? (hasCritical ? 1.85 : 1.3) : 0.45

    meter.texture.needsUpdate = true
  }

  private createStatusLamp(config: {
    id: string
    equipmentId: EquipmentId
    tagId: string
    labelPrefix: string
    pos: [number, number, number]
    rotY?: number
    mastHeight: number
  }): void {
    const root = new THREE.Group()
    root.name = config.id
    root.position.set(config.pos[0], config.pos[1], config.pos[2])
    root.rotation.y = config.rotY ?? 0

    const mast = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.018, 0.022, config.mastHeight, 10)),
      this.mats.galvanizedSteel,
    )
    mast.position.y = -config.mastHeight / 2
    assignUserData(mast, { layer: 'instruments', nonPickable: true })
    root.add(mast)

    const head = new THREE.Group()

    const ledMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x64748b,
        emissive: 0x334155,
        emissiveIntensity: 0.2,
        roughness: 0.18,
        metalness: 0.08,
      }),
    )
    const ledDome = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.052, 0.056, 0.11, 16)),
      ledMat,
    )
    ledDome.position.set(-0.22, 0.02, 0)
    head.add(ledDome)

    const ledBase = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.06, 0.064, 0.04, 16)),
      this.mats.meterHousing,
    )
    ledBase.position.set(-0.22, -0.05, 0)
    head.add(ledBase)

    const placardBack = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.42, 0.15, 0.024)),
      this.mats.meterHousing,
    )
    placardBack.position.set(0.06, 0.01, 0)
    head.add(placardBack)

    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 112
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(`Failed to create 2D canvas context for status lamp ${config.id}`)

    const texture = this.trackTex(new THREE.CanvasTexture(canvas))
    texture.colorSpace = THREE.SRGBColorSpace
    const badgeMat = this.trackMat(
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 1 }),
    )
    const badgePlane = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(0.39, 0.13)), badgeMat)
    badgePlane.position.set(0.06, 0.01, 0.017)
    head.add(badgePlane)

    assignUserData(head, {
      equipmentId: config.equipmentId,
      layer: 'instruments',
      tagId: config.tagId,
      subpartLabel: `${config.labelPrefix} 双编码状态灯 (${config.id})`,
    })
    root.add(head)
    this.group.add(root)
    this.pickableObjects.push(head)

    const runtime: DualStatusLampRuntime = {
      id: config.id,
      equipmentId: config.equipmentId,
      labelPrefix: config.labelPrefix,
      ledMat,
      canvas,
      ctx,
      texture,
      badgeMat,
      worldPos: new THREE.Vector3(...config.pos),
      lastStateKey: '',
      flashing: false,
    }
    this.lamps.push(runtime)
    this.renderStatusLamp(runtime, 'missing', '缺测')
  }

  private buildDualCodedStatusLamps(): void {
    this.createStatusLamp({
      id: 'STATUS_LAMP_R201_MOTORS',
      equipmentId: 'REACTOR_100L',
      tagId: 'SI-01',
      labelPrefix: 'R-201 三电机',
      pos: [-1.85, 2.18, 1.38],
      rotY: -0.14,
      mastHeight: 0.18,
    })

    this.createStatusLamp({
      id: 'STATUS_LAMP_V102',
      equipmentId: 'PREMIX_TANK',
      tagId: 'LI-02',
      labelPrefix: 'V-102 预混',
      pos: [-7.2, 3.24, 0.44],
      mastHeight: 0.36,
    })

    this.createStatusLamp({
      id: 'STATUS_LAMP_VC101',
      equipmentId: 'VACUUM_CONDENSER',
      tagId: 'PIC-01',
      labelPrefix: 'VC-101 真空',
      pos: [-2.05, 4.48, -1.08],
      rotY: 0.08,
      mastHeight: 0.16,
    })

    this.createStatusLamp({
      id: 'STATUS_LAMP_V401',
      equipmentId: 'RECOVERY_TANK',
      tagId: 'LI-07',
      labelPrefix: 'V-401 套用',
      pos: [6.8, 3.38, 0.44],
      mastHeight: 0.36,
    })
  }

  private renderStatusLamp(
    lamp: DualStatusLampRuntime,
    mode: 'run' | 'stop' | 'warn' | 'trip' | 'missing',
    statusText: string,
  ): void {
    const stateKey = `${this.theme}|${mode}|${statusText}`
    if (stateKey === lamp.lastStateKey) return
    lamp.lastStateKey = stateKey
    lamp.flashing = mode === 'trip'
    this._redrawCount += 1

    const isDark = this.theme === 'dark'
    const palette: Record<
      typeof mode,
      { bg: string; border: string; dot: number; emissive: number; text: string }
    > = {
      run: { bg: '#052e16', border: '#22c55e', dot: 0x22c55e, emissive: 0x22c55e, text: '#dcfce7' },
      stop: { bg: '#1e293b', border: '#64748b', dot: 0x64748b, emissive: 0x334155, text: '#e2e8f0' },
      warn: { bg: '#451a03', border: '#f59e0b', dot: 0xf59e0b, emissive: 0xf59e0b, text: '#fef3c7' },
      trip: { bg: '#450a0a', border: '#ef4444', dot: 0xef4444, emissive: 0xef4444, text: '#fee2e2' },
      missing: { bg: '#0f172a', border: '#475569', dot: 0x475569, emissive: 0x1e293b, text: '#94a3b8' },
    }
    const p = palette[mode]

    lamp.ledMat.color.setHex(p.dot)
    lamp.ledMat.emissive.setHex(p.emissive)
    const activeGlow = isDark ? 1.45 : 0.65
    lamp.ledMat.emissiveIntensity = mode === 'stop' || mode === 'missing' ? 0.14 : activeGlow

    const { ctx, canvas } = lamp
    ctx.fillStyle = p.bg
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = p.border
    ctx.lineWidth = 5
    ctx.strokeRect(2.5, 2.5, canvas.width - 5, canvas.height - 5)

    ctx.fillStyle = '#cbd5e1'
    ctx.font = '600 24px "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(lamp.labelPrefix, 160, 32)

    ctx.fillStyle = p.text
    ctx.font = '800 34px "Microsoft YaHei", "JetBrains Mono", sans-serif'
    ctx.fillText(statusText, 160, 78)

    lamp.texture.needsUpdate = true
  }

  private evaluateLampState(
    lamp: DualStatusLampRuntime,
    snapshot: PlantSnapshot | null,
    connected: boolean,
  ): { mode: 'run' | 'stop' | 'warn' | 'trip' | 'missing'; text: string } {
    if (!connected || !snapshot) {
      return { mode: 'missing', text: '缺测 / --' }
    }

    const t = snapshot.tags
    switch (lamp.id) {
      case 'STATUS_LAMP_R201_MOTORS': {
        if (snapshot.interlocks.psvRelieving) {
          return { mode: 'trip', text: '联锁 · 泄压' }
        }
        if (snapshot.interlocks.dryRunTripped) {
          return { mode: 'trip', text: '联锁 · 防干转' }
        }
        const si01 = t['SI-01'] ?? 0
        const si01a = t['SI-01A'] ?? 0
        if (si01 > 5 || si01a > 2) {
          return { mode: 'run', text: '运行 RUN' }
        }
        return { mode: 'stop', text: '停机 STOP' }
      }
      case 'STATUS_LAMP_V102': {
        if (snapshot.interlocks.psvRelieving) {
          return { mode: 'trip', text: '进料切断' }
        }
        return snapshot.flows.feedOil > 0.02
          ? { mode: 'run', text: '运行 RUN' }
          : { mode: 'stop', text: '停机 STOP' }
      }
      case 'STATUS_LAMP_VC101': {
        const vacAlarm = snapshot.alarms.some((a) => a.equipmentId === 'VACUUM_CONDENSER')
        if (vacAlarm) return { mode: 'warn', text: '真空不足' }
        return snapshot.flows.vacuumExhaust > 0.05
          ? { mode: 'run', text: '抽真空中' }
          : { mode: 'stop', text: '停机 STOP' }
      }
      case 'STATUS_LAMP_V401': {
        const recOn = snapshot.controls.SP_RECYCLE_ENZYME > 0.5 && snapshot.flows.enzymeRecycle > 0.02
        return recOn ? { mode: 'run', text: '套用运行' } : { mode: 'stop', text: '待机 STOP' }
      }
      default:
        return { mode: 'stop', text: '停机 STOP' }
    }
  }

  /**
   * Switches all 3D field micro-screens, nameplates, and luminous trim bezels
   * seamlessly between dark showroom HUD and light studio themes.
   */
  setTheme(theme: ThemeMode): void {
    if (this.theme === theme) return
    this.theme = theme
    const isDark = theme === 'dark'

    for (const np of this.nameplates) {
      this.drawNameplateCanvas(np)
      np.trimMat.emissiveIntensity = isDark ? 1.15 : 0.25
    }
    // Force dirty-flag refresh on next update tick
    for (const m of this.meters) {
      m.lastRenderKey = ''
    }
    for (const l of this.lamps) {
      l.lastStateKey = ''
    }
  }

  /**
   * Smoothly offsets NAMEPLATE_R201 during R-201 explode disassembly (0..1)
   * so it stays well clear of the forward-sliding front cutaway shell & jacket.
   */
  setReactorExplodeOffset(amount: number): void {
    if (!this.r201Nameplate) return
    const t = Math.max(0, Math.min(1, amount))
    const base = this.r201Nameplate.basePos
    this.r201Nameplate.group.position.set(
      base.x - 0.62 * t,
      base.y + 0.66 * t,
      base.z + 0.12 * t,
    )
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible
  }

  getPickableObjects(): THREE.Object3D[] {
    return this.pickableObjects
  }

  update(
    snapshot: PlantSnapshot | null,
    camera?: THREE.Camera,
    options?: FieldMetersUpdateOptions,
  ): void {
    const connected = options?.connected ?? snapshot !== null
    const elapsed = options?.elapsed ?? (this.internalElapsed += 0.016)

    for (const meter of this.meters) {
      this.renderMeterCanvas(meter, snapshot, connected)
      if (camera) {
        const dist = camera.position.distanceTo(meter.worldPos)
        const fade = 1 - Math.max(0, Math.min(1, (dist - 22) / 12))
        meter.screenMat.opacity = fade
        meter.glassMat.opacity = 0.14 * fade
        meter.screenMat.visible = fade > 0.03
      }
    }

    const flash = 0.5 + 0.5 * Math.sin(elapsed * 7.0)
    const flashBoost = this.theme === 'dark' ? 1.65 : 0.95
    for (const lamp of this.lamps) {
      const next = this.evaluateLampState(lamp, snapshot, connected)
      this.renderStatusLamp(lamp, next.mode, next.text)
      if (lamp.flashing) {
        lamp.ledMat.emissiveIntensity = 0.3 + flash * flashBoost
      }
      if (camera) {
        const dist = camera.position.distanceTo(lamp.worldPos)
        const fade = 1 - Math.max(0, Math.min(1, (dist - 23) / 12))
        lamp.badgeMat.opacity = fade
      }
    }

    if (connected && snapshot) {
      for (const scale of this.sightScales) {
        const totalPct = snapshot.tags[scale.levelTag]
        const oilRatioPct = snapshot.tags[scale.oilRatioTag]
        if (Number.isFinite(totalPct) && Number.isFinite(oilRatioPct)) {
          const totalH = Math.max(0.25, (totalPct / 100) * scale.maxHeight)
          const oilFrac = Math.max(0.2, Math.min(0.92, oilRatioPct / 100))
          const enzymeH = totalH * (1 - oilFrac)
          scale.pointerMesh.position.y = scale.baseBottomY + enzymeH
          scale.pointerMesh.visible = true
        } else {
          scale.pointerMesh.visible = false
        }
      }
    } else {
      for (const scale of this.sightScales) {
        scale.pointerMesh.visible = false
      }
    }

    if (camera) {
      for (const np of this.nameplates) {
        const dist = camera.position.distanceTo(np.group.position)
        const fade = 1 - Math.max(0, Math.min(1, (dist - 26) / 12))
        np.faceMat.opacity = Math.max(0.3, fade)
      }
    }
  }

  dispose(): void {
    for (const geo of this.disposableGeometries) geo.dispose()
    for (const mat of this.disposableMaterials) mat.dispose()
    for (const tex of this.disposableTextures) tex.dispose()
  }
}
