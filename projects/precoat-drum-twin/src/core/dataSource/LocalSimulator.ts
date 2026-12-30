import type { AlarmEvent } from '../alarmTracker'
import {
  ALL_PIPE_IDS,
  DEFAULT_SETPOINTS,
  DEFAULT_STAGE_ID,
  MATERIALS,
  PROCESS_STAGE_MAP,
  PUMP_DEFINITIONS,
  TAG_DEFINITIONS,
  VALVE_DEFINITIONS,
  clampTagValue,
  type MaterialId,
  type PipeId,
  type ProcessStageId,
  type PumpId,
  type SetpointKey,
  type SetpointValues,
  type SimSpeed,
  type TelemetryTagId,
  type ValveId,
  type ValveState,
  type WsStatus,
} from '../tags'
import type {
  ActivePipeSummary,
  DataSource,
  MechanicalState,
  PipeFlowState,
  ProcessInterlocks,
  StatusListener,
  TelemetryFrame,
  TelemetryListener,
} from './DataSource'

export const FIXED_SUBSTEP_SEC = 0.25
export const PRECOAT_MAX_MM = 50.0
export const PRECOAT_MIN_SAFE_MM = 5.0
/** Calibrated wear multiplier so micron-scale scraping is observable in real time and unit tests while staying proportional to FI-SCRAPER * SI-01. */
const SCRAPER_WEAR_SCALE = 15

const PIPE_DEFAULT_MATERIAL: Readonly<Record<PipeId, MaterialId>> = {
  'pipe-1A-p1': 'water',
  'pipe-p1-agitator': 'water',
  'pipe-p1-wash': 'water',
  'pipe-agitator-p2': 'diatomite',
  'pipe-p2-bypass': 'diatomite',
  'pipe-p2-drum': 'diatomite',
  'pipe-3A-drum': 'slurry',
  'pipe-drum-p3': 'slurry',
  'pipe-p3-agitator': 'diatomite',
  'pipe-p3-2A': 'slurry',
  'pipe-drum-sep': 'vacuum',
  'pipe-sep-p6': 'vacuum',
  'pipe-wt-p6': 'water',
  'pipe-sep-p5': 'filtrate',
  'pipe-p5-agitator': 'water',
  'pipe-p5-6A': 'filtrate',
  'pipe-drain-drum': 'waste',
  'pipe-drain-agitator': 'waste',
  'pipe-drain-wt': 'waste',
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, value))
}

function normalizeSpeed(speed: number): SimSpeed {
  if (speed >= 4) return 5
  if (speed >= 2) return 2
  return 1
}

function createInitialTags(): Record<TelemetryTagId, number> {
  const tags = {} as Record<TelemetryTagId, number>
  for (const def of TAG_DEFINITIONS) {
    tags[def.tag] = def.defaultValue
  }
  return tags
}

export class LocalSimulator implements DataSource {
  readonly mode = 'local' as const

  private stageId: ProcessStageId = DEFAULT_STAGE_ID
  private setpoints: SetpointValues = { ...DEFAULT_SETPOINTS }
  private tags: Record<TelemetryTagId, number> = createInitialTags()
  private simTimeSec = 0
  private simSpeed: SimSpeed = 1
  private running = true
  private vacuumDropFault = false

  private separatorLevel = 0.48
  private waterTankLevel = 0.78
  private auxTankLevel = 0.46
  private cakeThicknessRatio = 0.85

  private timer: ReturnType<typeof setInterval> | null = null
  private listeners = new Set<TelemetryListener>()
  private statusListeners = new Set<StatusListener>()

  constructor(private readonly tickMs = 250) {}

  start(): void {
    this.running = true
    if (this.timer) {
      this.emitStatus('connected', `本地物理仿真运行中 (${this.simSpeed}x)`)
      return
    }
    this.emitStatus('connected', `本地物理仿真运行中 (${this.simSpeed}x)`)
    this.emitFrame()
    this.timer = setInterval(() => {
      if (!this.running) return
      const dt = (this.tickMs / 1000) * this.simSpeed
      this.step(dt)
      this.emitFrame()
    }, this.tickMs)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.running = false
    this.emitStatus('disconnected', '本地仿真已停止')
  }

  setRunning(running: boolean): void {
    this.running = Boolean(running)
    if (this.running && !this.timer) {
      this.start()
      return
    }
    this.emitStatus(
      'connected',
      this.running ? `本地物理仿真运行中 (${this.simSpeed}x)` : '仿真已暂停',
    )
  }

  isRunning(): boolean {
    return this.running
  }

  setSpeed(speed: SimSpeed): void {
    this.simSpeed = normalizeSpeed(speed)
    if (this.running) {
      this.emitStatus('connected', `本地物理仿真运行中 (${this.simSpeed}x)`)
    }
  }

  getSpeed(): SimSpeed {
    return this.simSpeed
  }

  setStage(stageId: ProcessStageId): void {
    if (!PROCESS_STAGE_MAP[stageId]) return
    const prevStage = this.stageId
    this.stageId = stageId

    if (stageId === 'stage-1') {
      this.vacuumDropFault = false
      this.tags['PI-01'] = 0
      this.tags['TI-PRECOAT'] = 0
      this.tags['LI-01'] = 0
      this.tags['FI-01'] = 0
      this.tags['SI-01'] = 0
      this.tags['PDI-01'] = 0
      this.separatorLevel = 0.05
      this.auxTankLevel = 0.72
      this.cakeThicknessRatio = 0
    } else if (stageId === 'stage-2a') {
      // Starting precoat coating: start from 0 mm so buildup 0 -> 50 mm is clearly observable
      if (prevStage !== 'stage-2a') {
        this.tags['TI-PRECOAT'] = 0
      }
      this.tags['PI-01'] = this.vacuumDropFault ? -20 : -58
      this.tags['LI-01'] = 60
      this.tags['FI-01'] = 0
      this.tags['SI-01'] = this.setpoints['SI-01']
      this.tags['PDI-01'] = 2.4
      this.separatorLevel = 0.42
      this.auxTankLevel = 0.56
      this.cakeThicknessRatio = 0
    } else if (stageId === 'stage-2b') {
      // Precoat complete, returning residual slurry while holding vacuum
      if (this.tags['TI-PRECOAT'] < 45) {
        this.tags['TI-PRECOAT'] = PRECOAT_MAX_MM
      }
      this.tags['PI-01'] = this.vacuumDropFault ? -20 : -64
      this.tags['LI-01'] = Math.max(this.tags['LI-01'], 56)
      this.tags['FI-01'] = 0
      this.tags['SI-01'] = this.setpoints['SI-01']
      this.tags['PDI-01'] = 2.9
      this.separatorLevel = 0.3
      this.auxTankLevel = 0.62
      this.cakeThicknessRatio = 0
    } else if (stageId === 'stage-3') {
      if (this.tags['TI-PRECOAT'] < 10) {
        this.tags['TI-PRECOAT'] = 38.0
      }
      this.tags['PI-01'] = this.vacuumDropFault ? -20 : -62.0
      this.tags['LI-01'] = prevStage === 'stage-2b' ? 54.0 : 58.0
      this.tags['SI-01'] = this.setpoints['SI-01']
      this.tags['FI-01'] = 1180
      this.tags['PDI-01'] = 2.8
      this.separatorLevel = 0.52
      this.cakeThicknessRatio = 0.85
    } else if (stageId === 'stage-4a') {
      if (this.tags['TI-PRECOAT'] < PRECOAT_MIN_SAFE_MM) {
        this.tags['TI-PRECOAT'] = 9.0
      }
      this.tags['PI-01'] = this.vacuumDropFault ? -20 : -56.0
      this.tags['LI-01'] = Math.max(this.tags['LI-01'], 44.0)
      this.tags['SI-01'] = this.setpoints['SI-01']
      this.tags['FI-01'] = 420
      this.tags['PDI-01'] = 2.1
      this.separatorLevel = 0.28
      this.cakeThicknessRatio = 0.25
    } else if (stageId === 'stage-4b') {
      this.vacuumDropFault = false
      this.tags['PI-01'] = 0
      this.tags['LI-01'] = Math.min(this.tags['LI-01'], 12.0)
      this.tags['FI-01'] = 0
      this.tags['SI-01'] = 0
      this.tags['PDI-01'] = 0
      this.separatorLevel = 0.05
      this.cakeThicknessRatio = 0
    }

    this.sanitizeTags()
    this.emitFrame()
  }

  setSetpoint(key: SetpointKey, value: number): void {
    const clamped = clampTagValue(key, value)
    this.setpoints = { ...this.setpoints, [key]: clamped }
    this.tags[key] = clamped
    if (key === 'SI-01') {
      const stage = PROCESS_STAGE_MAP[this.stageId]
      this.tags['SI-01'] = stage.drumRotating ? clamped : 0
    }
    this.sanitizeTags()
    this.emitFrame()
  }

  setVacuumDropFault(active: boolean): void {
    this.vacuumDropFault = Boolean(active)
    if (!this.vacuumDropFault) {
      const stage = PROCESS_STAGE_MAP[this.stageId]
      if (stage.vacuumActive && this.tags['PI-01'] > -50) {
        this.tags['PI-01'] = -60
      }
    }
    this.emitFrame()
  }

  getVacuumDropFault(): boolean {
    return this.vacuumDropFault
  }

  reset(): void {
    this.stageId = DEFAULT_STAGE_ID
    this.setpoints = { ...DEFAULT_SETPOINTS }
    this.tags = createInitialTags()
    this.simTimeSec = 0
    this.vacuumDropFault = false
    this.separatorLevel = 0.48
    this.waterTankLevel = 0.78
    this.auxTankLevel = 0.46
    this.cakeThicknessRatio = 0.85
    this.emitFrame()
  }

  onTelemetry(cb: TelemetryListener): () => void {
    this.listeners.add(cb)
    cb(this.buildFrame())
    return () => {
      this.listeners.delete(cb)
    }
  }

  onStatusChange(cb: StatusListener): () => void {
    this.statusListeners.add(cb)
    cb(this.timer ? 'connected' : 'disconnected')
    return () => {
      this.statusListeners.delete(cb)
    }
  }

  getLatestFrame(): TelemetryFrame {
    return this.buildFrame()
  }

  stepOnce(): TelemetryFrame {
    const frame = this.step(FIXED_SUBSTEP_SEC)
    this.emitFrame(frame)
    return frame
  }

  /**
   * Deterministic fixed-substep integration. Safe against NaN, negative, or oversized dt.
   */
  step(dt: number = FIXED_SUBSTEP_SEC): TelemetryFrame {
    if (!Number.isFinite(dt) || dt <= 0) {
      return this.buildFrame()
    }
    const safeDt = Math.min(dt, 3600)
    let remaining = safeDt
    while (remaining >= FIXED_SUBSTEP_SEC - 1e-9) {
      this.stepSingle(FIXED_SUBSTEP_SEC)
      remaining -= FIXED_SUBSTEP_SEC
    }
    if (remaining > 1e-9) {
      this.stepSingle(remaining)
    }
    return this.buildFrame()
  }

  private stepSingle(dt: number): void {
    this.simTimeSec += dt
    const stage = PROCESS_STAGE_MAP[this.stageId]
    const wave = Math.sin(this.simTimeSec * 0.65) * 0.35

    // Sync setpoint-backed tags cleanly
    this.tags['FI-SCRAPER'] = clampTagValue('FI-SCRAPER', this.setpoints['FI-SCRAPER'])
    this.tags['SP-V41'] = clampTagValue('SP-V41', this.setpoints['SP-V41'])
    const targetDrumRpm = stage.drumRotating ? clampTagValue('SI-01', this.setpoints['SI-01']) : 0
    this.tags['SI-01'] = clamp(
      this.tags['SI-01'] + (targetDrumRpm - this.tags['SI-01']) * Math.min(1, 3.0 * dt),
      0,
      3.5,
    )

    // 1. Vacuum dynamics (PI-01)
    let targetVac = 0
    if (stage.vacuumActive) {
      if (this.vacuumDropFault) {
        targetVac = -18.0
      } else {
        const baseVac =
          this.stageId === 'stage-2b'
            ? -64.0
            : this.stageId === 'stage-4a'
              ? -56.0
              : -62.0
        // Very low trough level in stage-3 admits air and weakens vacuum slightly
        const airBreakPenalty =
          this.stageId === 'stage-3' && this.tags['LI-01'] < 30
            ? (30 - this.tags['LI-01']) * 0.65
            : 0
        targetVac = clamp(baseVac + airBreakPenalty + wave * 0.8, -88, -10)
      }
    }
    const vacRate = this.vacuumDropFault ? 1.85 : 0.85
    this.tags['PI-01'] = clamp(
      this.tags['PI-01'] + (targetVac - this.tags['PI-01']) * Math.min(1, vacRate * dt),
      -95,
      0,
    )

    const vacStrength = clamp((-this.tags['PI-01']) / 62.0, 0, 1.35)
    const vacuumCollapsed = stage.vacuumActive && this.tags['PI-01'] > -35

    // 2. Stage-specific mass balance, precoat thickness, and filtration flux
    if (this.stageId === 'stage-1') {
      this.tags['TI-PRECOAT'] = 0
      this.tags['LI-01'] = clamp(this.tags['LI-01'] - 6.0 * dt, 0, 100)
      this.tags['FI-01'] = 0
      this.tags['PDI-01'] = 0
      this.auxTankLevel = clamp(this.auxTankLevel + (0.82 - this.auxTankLevel) * 0.35 * dt, 0.1, 0.92)
      this.separatorLevel = clamp(this.separatorLevel + (0.04 - this.separatorLevel) * 0.5 * dt, 0.02, 0.85)
      this.cakeThicknessRatio = 0
    } else if (this.stageId === 'stage-2a') {
      // Closed-loop precoat buildup: smooth growth 0 -> 50 mm
      if (!vacuumCollapsed && this.tags['TI-PRECOAT'] < PRECOAT_MAX_MM) {
        const remaining = PRECOAT_MAX_MM - this.tags['TI-PRECOAT']
        const speedFactor = clamp(this.tags['SI-01'] / 1.6, 0.45, 1.6)
        const buildRate = (1.65 + remaining * 0.06) * Math.max(0.25, vacStrength) * speedFactor
        this.tags['TI-PRECOAT'] = clamp(this.tags['TI-PRECOAT'] + buildRate * dt, 0, PRECOAT_MAX_MM)
      } else if (vacuumCollapsed && this.tags['TI-PRECOAT'] > 0) {
        // Slumping risk if vacuum collapses during precoat
        this.tags['TI-PRECOAT'] = clamp(this.tags['TI-PRECOAT'] - 1.2 * dt, 0, PRECOAT_MAX_MM)
      }
      this.tags['LI-01'] = clamp(this.tags['LI-01'] + (62.0 - this.tags['LI-01']) * 0.4 * dt + wave * 0.15, 0, 100)
      this.tags['FI-01'] = 0 // e-2 closed; water recycles via e-1 back to aux tank
      this.tags['PDI-01'] = clamp(1.8 + vacStrength * 1.1 + (this.tags['TI-PRECOAT'] / 50) * 0.55 + wave * 0.08, 0, 15)
      this.separatorLevel = clamp(this.separatorLevel + (0.42 - this.separatorLevel) * 0.35 * dt, 0.05, 0.85)
      this.auxTankLevel = clamp(this.auxTankLevel + (0.52 - this.auxTankLevel) * 0.2 * dt, 0.15, 0.9)
      this.cakeThicknessRatio = 0
    } else if (this.stageId === 'stage-2b') {
      // Return residual diatomite slurry to aux tank while holding vacuum on 50 mm precoat
      if (vacuumCollapsed && this.tags['TI-PRECOAT'] > 0) {
        this.tags['TI-PRECOAT'] = clamp(this.tags['TI-PRECOAT'] - 1.5 * dt, 0, PRECOAT_MAX_MM)
      }
      this.tags['LI-01'] = clamp(this.tags['LI-01'] + (20.0 - this.tags['LI-01']) * 0.35 * dt, 10, 100)
      this.tags['FI-01'] = 0
      this.tags['PDI-01'] = clamp(2.1 + vacStrength * 1.0 + wave * 0.08, 0, 15)
      this.separatorLevel = clamp(this.separatorLevel + (0.26 - this.separatorLevel) * 0.35 * dt, 0.05, 0.85)
      this.auxTankLevel = clamp(this.auxTankLevel + (0.72 - this.auxTankLevel) * 0.3 * dt, 0.15, 0.9)
      this.cakeThicknessRatio = 0
    } else if (this.stageId === 'stage-3') {
      // Normal continuous filtration & micron scraping
      const immersion = clamp(0.45 + (this.tags['LI-01'] / 58.0) * 0.55, 0.25, 1.38)
      const speedFactor = Math.pow(clamp(this.tags['SI-01'] / 1.6, 0.35, 2.2), 0.45)
      const permeability = clamp(1.08 - (this.tags['TI-PRECOAT'] / PRECOAT_MAX_MM) * 0.14, 0.85, 1.15)
      const targetFlux = vacuumCollapsed
        ? 180 * vacStrength
        : clamp(1180 * vacStrength * speedFactor * immersion * permeability + wave * 18, 0, 2200)
      this.tags['FI-01'] = clamp(
        this.tags['FI-01'] + (targetFlux - this.tags['FI-01']) * Math.min(1, 0.95 * dt),
        0,
        2200,
      )

      // Dynamic level balance: SP-V41 inflow vs filtration draw-off
      const valveRatio = clamp(this.setpoints['SP-V41'] / 100.0, 0, 1)
      const inflowPctPerSec = valveRatio * 8.2
      const drawOffPctPerSec = (this.tags['FI-01'] / 1180.0) * (0.58 * 8.2)
      const levelDelta = (inflowPctPerSec - drawOffPctPerSec) * dt
      this.tags['LI-01'] = clamp(this.tags['LI-01'] + levelDelta, 5, 96)

      // Micron scraper consumption: proportional to FI-SCRAPER (um/rev) and SI-01 (rpm)
      const canScrape =
        !vacuumCollapsed &&
        this.tags['TI-PRECOAT'] > PRECOAT_MIN_SAFE_MM + 1e-6 &&
        this.tags['SI-01'] > 0.1
      if (canScrape) {
        const wearMmPerSec =
          (this.tags['FI-SCRAPER'] / 1000.0) * (this.tags['SI-01'] / 60.0) * SCRAPER_WEAR_SCALE
        this.tags['TI-PRECOAT'] = clamp(
          this.tags['TI-PRECOAT'] - wearMmPerSec * dt,
          PRECOAT_MIN_SAFE_MM,
          PRECOAT_MAX_MM,
        )
      } else if (vacuumCollapsed && this.tags['TI-PRECOAT'] > PRECOAT_MIN_SAFE_MM) {
        this.tags['TI-PRECOAT'] = clamp(
          this.tags['TI-PRECOAT'] - 1.1 * dt,
          PRECOAT_MIN_SAFE_MM,
          PRECOAT_MAX_MM,
        )
      }

      const targetDp = vacuumCollapsed
        ? 0.9
        : clamp(1.4 + vacStrength * 1.15 + (this.tags['FI-01'] / 1180.0) * 0.45 + wave * 0.1, 0, 15)
      this.tags['PDI-01'] = clamp(
        this.tags['PDI-01'] + (targetDp - this.tags['PDI-01']) * Math.min(1, 0.8 * dt),
        0,
        15,
      )
      this.separatorLevel = clamp(
        this.separatorLevel + (clamp(0.32 + (this.tags['FI-01'] / 1600) * 0.28, 0.15, 0.72) - this.separatorLevel) * 0.4 * dt,
        0.05,
        0.85,
      )
      this.cakeThicknessRatio = canScrape ? clamp(0.75 + (this.tags['LI-01'] / 100) * 0.2, 0.4, 1.0) : 0.3
    } else if (this.stageId === 'stage-4a') {
      // Recover residual slurry via pump-3 -> a-3 to 2-A while finishing tail filtration
      this.tags['LI-01'] = clamp(this.tags['LI-01'] + (10.0 - this.tags['LI-01']) * 0.42 * dt, 6, 100)
      const tailFlux = vacuumCollapsed ? 40 : clamp(120 + this.tags['LI-01'] * 7.5 * vacStrength, 0, 900)
      this.tags['FI-01'] = clamp(this.tags['FI-01'] + (tailFlux - this.tags['FI-01']) * 0.65 * dt, 0, 2200)
      this.tags['PDI-01'] = clamp(1.3 + vacStrength * 0.9 + wave * 0.06, 0, 15)
      this.separatorLevel = clamp(this.separatorLevel + (0.24 - this.separatorLevel) * 0.35 * dt, 0.05, 0.85)
      this.cakeThicknessRatio = 0.22
    } else if (this.stageId === 'stage-4b') {
      // Gravity bottom drain via 5-2, all pumps stopped, 6-1 locked closed
      this.tags['LI-01'] = clamp(this.tags['LI-01'] - 4.5 * dt, 0, 100)
      this.tags['FI-01'] = 0
      this.tags['PDI-01'] = 0
      this.separatorLevel = clamp(this.separatorLevel + (0.04 - this.separatorLevel) * 0.5 * dt, 0.02, 0.85)
      this.cakeThicknessRatio = 0
    }

    this.waterTankLevel = clamp(
      this.waterTankLevel + ((stage.vacuumActive ? 0.74 : 0.8) - this.waterTankLevel) * 0.2 * dt,
      0.2,
      0.92,
    )

    this.sanitizeTags()
  }

  private sanitizeTags(): void {
    for (const def of TAG_DEFINITIONS) {
      if (def.tag === 'SI-01' && !PROCESS_STAGE_MAP[this.stageId].drumRotating) {
        this.tags['SI-01'] = 0
      } else {
        this.tags[def.tag] = clampTagValue(def.tag, this.tags[def.tag])
      }
    }
  }

  private buildFrame(): TelemetryFrame {
    const now = Date.now()
    const stage = PROCESS_STAGE_MAP[this.stageId]

    // Pump digital states (enforcing engineering correction #3: pump-5 runs throughout 2A/2B/3/4A)
    const pumps = {} as Record<PumpId, boolean>
    for (const p of PUMP_DEFINITIONS) {
      pumps[p.id] = stage.activePumps.includes(p.id)
    }

    // Valve states & openings (enforcing engineering corrections #1, #2, #5)
    const valves = {} as Record<ValveId, ValveState>
    const valveOpenings = {} as Record<ValveId, number>
    for (const v of VALVE_DEFINITIONS) {
      if (stage.throttledValves.includes(v.id)) {
        valves[v.id] = 'throttled'
        valveOpenings[v.id] = v.id === 'valve-4-1' ? Math.round(this.setpoints['SP-V41']) : 65
      } else if (stage.openValves.includes(v.id)) {
        valves[v.id] = 'open'
        valveOpenings[v.id] = 100
      } else {
        valves[v.id] = 'closed'
        valveOpenings[v.id] = 0
      }
    }

    // Hard engineering interlock invariants
    const d3LockedClosed = this.stageId !== 'stage-2a' && valves['valve-d-3'] === 'closed'
    const a2a3MutuallyExclusive = !(valves['valve-a-2'] !== 'closed' && valves['valve-a-3'] !== 'closed')
    const v61BackflowLocked = this.stageId === 'stage-4b' ? valves['valve-6-1'] === 'closed' : true

    const precoatCollapseRisk =
      stage.vacuumActive && this.tags['PI-01'] > -35.0 && this.tags['TI-PRECOAT'] > 2.0
    const precoatLowLimit =
      this.stageId === 'stage-3' && this.tags['TI-PRECOAT'] <= PRECOAT_MIN_SAFE_MM + 0.5
    const troughHighLevel = this.stageId === 'stage-3' && this.tags['LI-01'] >= 80.0
    const troughLowLevel = this.stageId === 'stage-3' && this.tags['LI-01'] <= 30.0

    const interlocks: ProcessInterlocks = {
      vacuumLossFault: this.vacuumDropFault,
      precoatCollapseRisk,
      precoatLowLimit,
      troughHighLevel,
      troughLowLevel,
      d3LockedClosed,
      a2a3MutuallyExclusive,
      v61BackflowLocked,
    }

    // Structured real-time alarm evaluation
    const alarms: AlarmEvent[] = []
    if (stage.vacuumActive && this.tags['PI-01'] > -35.0) {
      alarms.push({
        id: 'ALM-VAC-DROP',
        ruleId: 'ALM-VAC-DROP',
        tag: 'PI-01',
        partId: 'part-valve-head',
        severity: 'critical',
        message: `转鼓真空度掉压（${this.tags['PI-01'].toFixed(1)} kPa > -35 kPa）：50mm 硅藻土预涂层存在瞬时垮塌风险！`,
        suggestion: '立即核查 6# 真空泵、6-1 密封水阀与错气盘端面密封，联锁暂停刮刀进给。',
        timestamp: now,
      })
    }
    if (this.stageId === 'stage-3' && this.tags['TI-PRECOAT'] <= 8.0) {
      alarms.push({
        id: 'ALM-PRECOAT-LOW',
        ruleId: 'ALM-PRECOAT-LOW',
        tag: 'TI-PRECOAT',
        partId: 'part-precoat-layer',
        severity: this.tags['TI-PRECOAT'] <= 5.5 ? 'critical' : 'warning',
        message:
          this.tags['TI-PRECOAT'] <= 5.5
            ? `硅藻土预涂层已达 5 mm 安全底膜限位（${this.tags['TI-PRECOAT'].toFixed(1)} mm），刮刀已自动退刀保护滤布！`
            : `硅藻土预涂层偏薄（${this.tags['TI-PRECOAT'].toFixed(1)} mm <= 8 mm），请准备切换 4A 残液回收。`,
        suggestion: '准备停止进料并切入阶段 4A（开 a-1/a-3 回收残余原浆至 2-A）。',
        timestamp: now,
      })
    }
    if (troughHighLevel) {
      alarms.push({
        id: 'ALM-LI01-HIGH',
        ruleId: 'ALM-LI01-HIGH',
        tag: 'LI-01',
        partId: 'part-trough',
        severity: 'warning',
        message: `主机储液槽液位过高（${this.tags['LI-01'].toFixed(1)}% >= 80%），存在漫槽溢流风险！`,
        suggestion: '立即关小 4-1 进料截止阀开度（SP-V41）以恢复进料与抽滤平衡。',
        timestamp: now,
      })
    }
    if (troughLowLevel) {
      alarms.push({
        id: 'ALM-LI01-LOW',
        ruleId: 'ALM-LI01-LOW',
        tag: 'LI-01',
        partId: 'part-trough',
        severity: 'warning',
        message: `主机储液槽液位过低（${this.tags['LI-01'].toFixed(1)}% <= 30%），滤层暴露可能吸气开裂！`,
        suggestion: '适当开大 4-1 进料截止阀开度（SP-V41）以维持 45%~68% 最佳浸没液位。',
        timestamp: now,
      })
    }
    if (this.stageId === 'stage-3' && !precoatCollapseRisk && this.tags['FI-01'] < 600) {
      alarms.push({
        id: 'ALM-FI01-LOW',
        ruleId: 'ALM-FI01-LOW',
        tag: 'FI-01',
        partId: 'part-pump-5',
        severity: 'warning',
        message: `合格清液过滤通量偏低（${Math.round(this.tags['FI-01'])} L/h < 600 L/h）。`,
        suggestion: '适当调大刮刀微进给速率（FI-SCRAPER）或检查真空度与储液槽液位。',
        timestamp: now,
      })
    }
    if (stage.vacuumActive && this.tags['PDI-01'] > 6.5) {
      alarms.push({
        id: 'ALM-PDI01-HIGH',
        ruleId: 'ALM-PDI01-HIGH',
        tag: 'PDI-01',
        partId: 'part-valve-head',
        severity: 'warning',
        message: `错气盘分配阀压差偏高（${this.tags['PDI-01'].toFixed(2)} kPa > 6.5 kPa）。`,
        suggestion: '检查青铜错气盘扇形腔道与内部 16 根集液管束是否结垢堵塞。',
        timestamp: now,
      })
    }

    // Active pipe flow mapping (6-color scientific palette)
    const pipes = {} as Record<PipeId, PipeFlowState>
    const activePipes: Partial<Record<PipeId, ActivePipeSummary>> = {}
    for (const pipeId of ALL_PIPE_IDS) {
      const rule = stage.activePipes[pipeId]
      const mat = rule?.material ?? PIPE_DEFAULT_MATERIAL[pipeId]
      let flowRate = 0
      if (rule) {
        if (pipeId === 'pipe-3A-drum') {
          flowRate = clamp(this.setpoints['SP-V41'] / 100, 0.08, 1.0)
        } else if (pipeId === 'pipe-drum-sep' || pipeId === 'pipe-sep-p6') {
          flowRate = clamp((-this.tags['PI-01']) / 75, 0.15, 1.0)
        } else if (pipeId === 'pipe-p5-6A' || pipeId === 'pipe-sep-p5') {
          flowRate = this.stageId === 'stage-3' ? clamp(this.tags['FI-01'] / 1450, 0.15, 1.0) : 0.72
        } else {
          flowRate = 0.75
        }
      }
      const color = MATERIALS[mat].color
      const active = Boolean(rule)
      pipes[pipeId] = {
        pipeId,
        active,
        material: mat,
        color,
        flowRate: Number(flowRate.toFixed(3)),
        direction: rule?.direction ?? 'forward',
      }
      if (active) {
        activePipes[pipeId] = {
          material: mat,
          color,
          flowRate: Number(flowRate.toFixed(3)),
          direction: rule?.direction ?? 'forward',
        }
      }
    }

    const scraperActive =
      stage.scraperEnabled &&
      !precoatCollapseRisk &&
      !precoatLowLimit &&
      this.tags['TI-PRECOAT'] > PRECOAT_MIN_SAFE_MM + 0.05
    const precoatNormalized = clamp(this.tags['TI-PRECOAT'] / PRECOAT_MAX_MM, 0, 1)
    // Radial advance: at 50mm offset = 0 m; as thickness drops to 5mm, blade advances -0.045 m toward drum center
    const scraperRadialOffsetM = Number((-(1 - precoatNormalized) * 0.045).toFixed(4))

    const mechanical: MechanicalState = {
      drumRotating: stage.drumRotating && this.tags['SI-01'] > 0.05,
      drumRpm: Number(this.tags['SI-01'].toFixed(2)),
      precoatThicknessMm: Number(this.tags['TI-PRECOAT'].toFixed(2)),
      precoatNormalized: Number(precoatNormalized.toFixed(4)),
      cakeThicknessRatio: Number(clamp(this.cakeThicknessRatio, 0, 1).toFixed(3)),
      scraperActive,
      scraperFeedUmPerRev: Math.round(this.tags['FI-SCRAPER']),
      scraperRadialOffsetM,
      troughAgitatorOn: stage.troughAgitatorOn,
      troughLevelPct: Number(this.tags['LI-01'].toFixed(1)),
      troughLevelNormalized: Number(clamp(this.tags['LI-01'] / 100, 0, 1).toFixed(4)),
      troughMaterial: stage.troughMaterial,
      separatorLevelNormalized: Number(this.separatorLevel.toFixed(3)),
      separatorMaterial: stage.separatorMaterial,
      waterTankLevelNormalized: Number(this.waterTankLevel.toFixed(3)),
      auxTankLevelNormalized: Number(this.auxTankLevel.toFixed(3)),
      auxTankAgitatorOn: stage.auxTankAgitatorOn,
      screwAugerActive: scraperActive,
      vacPumpActive: pumps['pump-6'],
    }

    return {
      timestamp: now,
      simTimeSec: Number(this.simTimeSec.toFixed(3)),
      stageId: this.stageId,
      tags: {
        'PI-01': Number(this.tags['PI-01'].toFixed(2)),
        'TI-PRECOAT': Number(this.tags['TI-PRECOAT'].toFixed(2)),
        'FI-SCRAPER': Math.round(this.tags['FI-SCRAPER']),
        'LI-01': Number(this.tags['LI-01'].toFixed(2)),
        'FI-01': Math.round(this.tags['FI-01']),
        'SI-01': Number(this.tags['SI-01'].toFixed(2)),
        'PDI-01': Number(this.tags['PDI-01'].toFixed(2)),
        'SP-V41': Math.round(this.tags['SP-V41']),
      },
      setpoints: { ...this.setpoints },
      pumps,
      valves,
      valveOpenings,
      pipes,
      activePipes,
      mechanical,
      interlocks,
      alarms,
      faults: {
        vacuumDrop: this.vacuumDropFault,
      },
      quality: 'ok',
    }
  }

  private emitFrame(existing?: TelemetryFrame): void {
    const frame = existing ?? this.buildFrame()
    for (const cb of this.listeners) {
      cb(frame)
    }
  }

  private emitStatus(status: WsStatus, detail?: string): void {
    for (const cb of this.statusListeners) {
      cb(status, detail)
    }
  }
}
