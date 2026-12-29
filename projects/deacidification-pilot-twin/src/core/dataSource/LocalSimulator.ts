import { BatchLedger, createInitialBatchLedgerSnapshot } from '../batchLedger'
import { evaluateInterlocks, INTERLOCK_THRESHOLDS } from '../interlock'
import {
  clampParamValue,
  createDefaultControls,
  createDefaultTags,
  isEnumParam,
  PARAM_SCHEMA_MAP,
  READ_PARAM_LIST,
  toBinaryEnum,
} from '../paramSchema'
import type {
  BatchLedgerSnapshot,
  ControlSetpoints,
  ControlTagId,
  FaultType,
  PipeFlows,
  PlantSnapshot,
  RampTask,
  TagQuality,
} from '../tags'
import type {
  ConnectionStatus,
  ControlWriteOptions,
  PlantDataSource,
  SimSpeed,
  SnapshotListener,
  StatusListener,
} from './DataSource'

export const FIXED_SUBSTEP_SEC = 0.25
export const SIM_SCHEMA_VERSION = 1 as const
const ALLOWED_SPEEDS: readonly SimSpeed[] = [1, 5, 20]

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min
  return Math.max(min, Math.min(max, v))
}

function normalizeSpeed(speed: number): SimSpeed {
  if (ALLOWED_SPEEDS.includes(speed as SimSpeed)) return speed as SimSpeed
  if (speed >= 12) return 20
  if (speed >= 3) return 5
  return 1
}

export interface SimulatorSerializedState {
  schemaVersion: 1
  savedAt: number
  simTimeSec: number
  speed: SimSpeed
  paused: boolean
  activeFault: FaultType
  dryRunTripped: boolean
  controls: ControlSetpoints
  tags: Record<string, number>
  activeRamps: RampTask[]
  batchLedger: BatchLedgerSnapshot
}

export interface WhatIfPreviewOptions {
  /** Ramp duration applied to numeric controls in the draft branch (default 0 = immediate). */
  rampDurationSec?: number
  /** Sampling interval in seconds for returned preview curves (default 5s). */
  sampleIntervalSec?: number
}

export interface WhatIfPoint {
  offsetSec: number
  simTimeSec: number
  ai01: number
  tic01: number
  li03: number
  pic01: number
  si01: number
  dryRunTripped: boolean
  psvRelieving: boolean
  offspecDiverted: boolean
}

export interface WhatIfTriggeredAlarm {
  id: string
  tagId: string
  severity: 'warning' | 'critical'
  message: string
  firstOffsetSec: number
}

export interface WhatIfPreviewResult {
  baseSimTimeSec: number
  horizonSec: number
  rampDurationSec: number
  draftControls: ControlSetpoints
  baseline: WhatIfPoint[]
  projected: WhatIfPoint[]
  baselineEnd: PlantSnapshot
  projectedEnd: PlantSnapshot
  triggeredAlarms: WhatIfTriggeredAlarm[]
  interlockSummary: {
    willTripDryRun: boolean
    willTriggerPsv: boolean
    willDivertOffspec: boolean
    willOverheat: boolean
  }
}

export class LocalSimulator implements PlantDataSource {
  readonly mode = 'simulator' as const

  private controls: ControlSetpoints = createDefaultControls()
  private tags: Record<string, number> = createDefaultTags()
  private activeFault: FaultType = 'NONE'
  private dryRunTripped = false
  private simTimeSec = 0
  private speed: SimSpeed = 1
  private paused = false
  private activeRamps = new Map<ControlTagId, RampTask>()
  private batchLedger = new BatchLedger(createInitialBatchLedgerSnapshot())

  private timer: ReturnType<typeof setInterval> | null = null
  private listeners = new Set<SnapshotListener>()
  private statusListeners = new Set<StatusListener>()

  constructor(private readonly tickMs = 250) {}

  start(): void {
    this.paused = false
    if (this.timer) {
      this.emitStatus('connected', `本地工艺物理仿真运行中 (${this.speed}x)`)
      return
    }
    this.emitStatus('connected', `本地工艺物理仿真运行中 (${this.speed}x)`)
    this.emitSnapshot()
    this.timer = setInterval(() => {
      if (this.paused) return
      this.advanceTick(this.tickMs)
      this.emitSnapshot()
    }, this.tickMs)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.emitStatus('disconnected', '仿真已停止')
  }

  pause(): void {
    this.paused = true
    this.emitStatus('connected', '仿真已暂停（支持单步推进与 3D 巡检）')
  }

  resume(): void {
    this.paused = false
    if (!this.timer) {
      this.start()
      return
    }
    this.emitStatus('connected', `本地工艺物理仿真运行中 (${this.speed}x)`)
  }

  isPaused(): boolean {
    return this.paused
  }

  setSpeed(speed: SimSpeed): void {
    this.speed = normalizeSpeed(speed)
    if (this.timer && !this.paused) {
      this.emitStatus('connected', `本地工艺物理仿真运行中 (${this.speed}x)`)
    }
  }

  getSpeed(): SimSpeed {
    return this.speed
  }

  getSimTimeSec(): number {
    return this.simTimeSec
  }

  getQuality(): TagQuality {
    return 'ok'
  }

  getSnapshot(): PlantSnapshot {
    return this.buildSnapshot()
  }

  /** Advance by exactly one deterministic fixed substep (0.25 s) and notify subscribers. */
  stepOnce(): PlantSnapshot {
    const snap = this.step(FIXED_SUBSTEP_SEC)
    this.emitSnapshot(snap)
    return snap
  }

  /**
   * Deterministic virtual tick advancement using the configured speed multiplier (1x / 5x / 20x).
   * At tickMs = 250 ms and speed = 20, one tick advances 5.0 s = exactly 20 fixed substeps of 0.25 s.
   */
  advanceTick(tickMs = this.tickMs): PlantSnapshot {
    const simDt = (tickMs / 1000) * this.speed
    return this.step(simDt)
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener)
    listener(this.buildSnapshot())
    return () => {
      this.listeners.delete(listener)
    }
  }

  onStatusChange(listener: StatusListener): () => void {
    this.statusListeners.add(listener)
    listener(this.timer ? 'connected' : 'disconnected')
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  writeControl(tagId: ControlTagId, value: number, options?: ControlWriteOptions): void {
    this.applyControlTarget(tagId, value, options?.rampDurationSec ?? 0)
    this.emitSnapshot()
  }

  writeControlsBatch(changes: Partial<ControlSetpoints>, options?: ControlWriteOptions): void {
    const rampDurationSec = options?.rampDurationSec ?? 0
    for (const [key, val] of Object.entries(changes)) {
      if (val === undefined) continue
      this.applyControlTarget(key as ControlTagId, val, rampDurationSec)
    }
    this.emitSnapshot()
  }

  cancelRamp(tagId?: ControlTagId): void {
    if (tagId) {
      this.activeRamps.delete(tagId)
    } else {
      this.activeRamps.clear()
    }
  }

  injectFault(fault: FaultType): void {
    this.activeFault = fault
    if (fault === 'OFFSPEC_ACID') {
      this.tags['AI-01'] = 4.6
    } else if (fault === 'NONE') {
      // Gently clear hard fault spikes back toward operating envelope
      if (this.tags['LI-03'] < 45) this.tags['LI-03'] = 60
      if (this.tags['TIC-01'] > 75) this.tags['TIC-01'] = 64
      if (this.tags['PI-01'] > 0) this.tags['PI-01'] = -70
      if (this.tags['AI-01'] > 2.0) this.tags['AI-01'] = 0.92
      this.dryRunTripped = this.dryRunTripped
        ? this.tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_RESET
        : this.tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW
      this.tags['PSV-01'] = this.tags['PI-01'] >= INTERLOCK_THRESHOLDS.PSV_OPEN_PRESSURE ? 1 : 0
    }
    this.emitSnapshot()
  }

  reset(): void {
    this.controls = createDefaultControls()
    this.tags = createDefaultTags()
    this.activeFault = 'NONE'
    this.dryRunTripped = false
    this.simTimeSec = 0
    this.activeRamps.clear()
    this.batchLedger.reset(this.tags['LI-04'])
    this.emitSnapshot()
  }

  /**
   * Side-effect-free deep clone for What-if sandbox preview and isolated replay.
   * Cloned instance has no timer and no attached listeners.
   */
  clone(): LocalSimulator {
    const copy = new LocalSimulator(this.tickMs)
    copy.controls = { ...this.controls }
    copy.tags = { ...this.tags }
    copy.activeFault = this.activeFault
    copy.dryRunTripped = this.dryRunTripped
    copy.simTimeSec = this.simTimeSec
    copy.speed = this.speed
    copy.paused = this.paused
    copy.activeRamps = new Map(
      Array.from(this.activeRamps.entries()).map(([k, task]) => [k, { ...task }]),
    )
    copy.batchLedger = this.batchLedger.clone()
    return copy
  }

  /**
   * Side-effect-free future What-if comparison preview (default 300 s = 5 min).
   * Clones the simulator twice (baseline vs draft) and never mutates the live clock, history, or gateway.
   */
  runWhatIfPreview(
    draftControls: Partial<ControlSetpoints>,
    horizonSec = 300,
    options?: WhatIfPreviewOptions,
  ): WhatIfPreviewResult {
    const safeHorizon = Math.max(FIXED_SUBSTEP_SEC, Math.min(3600, horizonSec))
    const rampDurationSec = Math.max(0, options?.rampDurationSec ?? 0)
    const sampleIntervalSec = Math.max(FIXED_SUBSTEP_SEC, options?.sampleIntervalSec ?? 5)

    const baselineSim = this.clone()
    const draftSim = this.clone()

    const mergedDraft: ControlSetpoints = { ...this.controls }
    for (const [key, val] of Object.entries(draftControls)) {
      if (val === undefined) continue
      const tagId = key as ControlTagId
      const clamped = clampParamValue(tagId, val)
      if (tagId === 'SP_RECYCLE_ENZYME' || tagId === 'SP_OFFSPEC_RETURN') {
        mergedDraft[tagId] = toBinaryEnum(clamped)
      } else {
        mergedDraft[tagId] = clamped
      }
      draftSim.applyControlTarget(tagId, clamped, rampDurationSec)
    }

    const baseSimTimeSec = this.simTimeSec
    const baseline: WhatIfPoint[] = []
    const projected: WhatIfPoint[] = []
    const triggeredMap = new Map<string, WhatIfTriggeredAlarm>()

    let willTripDryRun = false
    let willTriggerPsv = false
    let willDivertOffspec = false
    let willOverheat = false

    const recordPoint = (
      offsetSec: number,
      baseSnap: PlantSnapshot,
      projSnap: PlantSnapshot,
    ) => {
      baseline.push({
        offsetSec,
        simTimeSec: baseSnap.simTimeSec,
        ai01: Number(baseSnap.tags['AI-01'].toFixed(3)),
        tic01: Number(baseSnap.tags['TIC-01'].toFixed(2)),
        li03: Number(baseSnap.tags['LI-03'].toFixed(2)),
        pic01: Number(baseSnap.tags['PIC-01'].toFixed(2)),
        si01: Number(baseSnap.tags['SI-01'].toFixed(1)),
        dryRunTripped: baseSnap.interlocks.dryRunTripped,
        psvRelieving: baseSnap.interlocks.psvRelieving,
        offspecDiverted: baseSnap.interlocks.offspecDiverted,
      })

      projected.push({
        offsetSec,
        simTimeSec: projSnap.simTimeSec,
        ai01: Number(projSnap.tags['AI-01'].toFixed(3)),
        tic01: Number(projSnap.tags['TIC-01'].toFixed(2)),
        li03: Number(projSnap.tags['LI-03'].toFixed(2)),
        pic01: Number(projSnap.tags['PIC-01'].toFixed(2)),
        si01: Number(projSnap.tags['SI-01'].toFixed(1)),
        dryRunTripped: projSnap.interlocks.dryRunTripped,
        psvRelieving: projSnap.interlocks.psvRelieving,
        offspecDiverted: projSnap.interlocks.offspecDiverted,
      })

      if (projSnap.interlocks.dryRunTripped) willTripDryRun = true
      if (projSnap.interlocks.psvRelieving) willTriggerPsv = true
      if (projSnap.interlocks.offspecDiverted) willDivertOffspec = true
      if (projSnap.tags['TIC-01'] >= INTERLOCK_THRESHOLDS.OVERHEAT_TEMP) willOverheat = true

      for (const alarm of projSnap.alarms) {
        if (!triggeredMap.has(alarm.id)) {
          triggeredMap.set(alarm.id, {
            id: alarm.id,
            tagId: alarm.tagId,
            severity: alarm.severity,
            message: alarm.message,
            firstOffsetSec: offsetSec,
          })
        }
      }
    }

    let baseSnap = baselineSim.getSnapshot()
    let projSnap = draftSim.getSnapshot()
    recordPoint(0, baseSnap, projSnap)

    const totalSteps = Math.round(safeHorizon / FIXED_SUBSTEP_SEC)
    const sampleEverySteps = Math.max(1, Math.round(sampleIntervalSec / FIXED_SUBSTEP_SEC))

    for (let stepIdx = 1; stepIdx <= totalSteps; stepIdx++) {
      baselineSim.stepSingleFixed(FIXED_SUBSTEP_SEC)
      draftSim.stepSingleFixed(FIXED_SUBSTEP_SEC)

      if (stepIdx % sampleEverySteps === 0 || stepIdx === totalSteps) {
        const offsetSec = Number((stepIdx * FIXED_SUBSTEP_SEC).toFixed(2))
        baseSnap = baselineSim.getSnapshot()
        projSnap = draftSim.getSnapshot()
        recordPoint(offsetSec, baseSnap, projSnap)
      }
    }

    return {
      baseSimTimeSec,
      horizonSec: safeHorizon,
      rampDurationSec,
      draftControls: mergedDraft,
      baseline,
      projected,
      baselineEnd: baseSnap,
      projectedEnd: projSnap,
      triggeredAlarms: Array.from(triggeredMap.values()),
      interlockSummary: {
        willTripDryRun,
        willTriggerPsv,
        willDivertOffspec,
        willOverheat,
      },
    }
  }

  /**
   * Full exact serialization (preserves raw floats, simTimeSec, activeRamps, and batchLedger)
   * so snapshot resume matches uninterrupted execution within < 1e-6.
   */
  serialize(): SimulatorSerializedState {
    return {
      schemaVersion: SIM_SCHEMA_VERSION,
      savedAt: Date.now(),
      simTimeSec: this.simTimeSec,
      speed: this.speed,
      paused: this.paused,
      activeFault: this.activeFault,
      dryRunTripped: this.dryRunTripped,
      controls: { ...this.controls },
      tags: { ...this.tags },
      activeRamps: Array.from(this.activeRamps.values()).map((r) => ({ ...r })),
      batchLedger: this.batchLedger.serialize(),
    }
  }

  /** Restore simulator state from a schemaVersion=1 serialized payload. */
  deserialize(state: SimulatorSerializedState): void {
    if (!state || state.schemaVersion !== SIM_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported simulator snapshot schemaVersion: ${String((state as { schemaVersion?: unknown })?.schemaVersion)}`,
      )
    }

    const nextControls = createDefaultControls()
    if (state.controls) {
      nextControls.SP_FEED_VALVE = clampParamValue('SP_FEED_VALVE', state.controls.SP_FEED_VALVE)
      nextControls.SP_AGITATOR_RPM = clampParamValue('SP_AGITATOR_RPM', state.controls.SP_AGITATOR_RPM)
      nextControls.SP_HOMOGENIZER_RPM = clampParamValue('SP_HOMOGENIZER_RPM', state.controls.SP_HOMOGENIZER_RPM)
      nextControls.SP_REACTOR_TEMP = clampParamValue('SP_REACTOR_TEMP', state.controls.SP_REACTOR_TEMP)
      nextControls.SP_VACUUM_KPA = clampParamValue('SP_VACUUM_KPA', state.controls.SP_VACUUM_KPA)
      nextControls.SP_DISCHARGE_VALVE = clampParamValue('SP_DISCHARGE_VALVE', state.controls.SP_DISCHARGE_VALVE)
      nextControls.SP_RECYCLE_ENZYME = toBinaryEnum(state.controls.SP_RECYCLE_ENZYME)
      nextControls.SP_OFFSPEC_RETURN = toBinaryEnum(state.controls.SP_OFFSPEC_RETURN)
    }

    const nextTags = createDefaultTags()
    if (state.tags) {
      for (const entry of READ_PARAM_LIST) {
        if (entry.id in state.tags) {
          nextTags[entry.id] = clampParamValue(entry.id, state.tags[entry.id])
        }
      }
    }

    this.controls = nextControls
    this.tags = nextTags
    this.simTimeSec = Number.isFinite(state.simTimeSec) ? Math.max(0, state.simTimeSec) : 0
    this.speed = normalizeSpeed(state.speed ?? 1)
    this.paused = Boolean(state.paused)
    this.activeFault = state.activeFault ?? 'NONE'
    this.dryRunTripped = Boolean(state.dryRunTripped)

    this.activeRamps.clear()
    if (Array.isArray(state.activeRamps)) {
      for (const ramp of state.activeRamps) {
        if (!ramp || isEnumParam(ramp.tagId)) continue
        if (ramp.durationSec > 0 && ramp.elapsedSec < ramp.durationSec) {
          this.activeRamps.set(ramp.tagId, {
            tagId: ramp.tagId,
            startValue: clampParamValue(ramp.tagId, ramp.startValue),
            targetValue: clampParamValue(ramp.tagId, ramp.targetValue),
            durationSec: ramp.durationSec,
            elapsedSec: Math.max(0, ramp.elapsedSec),
            startedAtSimSec: Number.isFinite(ramp.startedAtSimSec) ? ramp.startedAtSimSec : this.simTimeSec,
          })
        }
      }
    }

    if (state.batchLedger) {
      this.batchLedger.deserialize(state.batchLedger)
    } else {
      this.batchLedger.reset(this.tags['LI-04'])
    }

    this.emitSnapshot()
  }

  /**
   * Deterministic fixed-substep integration (substep = 0.25 s).
   * Any dt >= 0.25 s is cleanly decomposed into exact 0.25 s fixed substeps so
   * multi-speed ticking and single-step stepping produce identical floating-point trajectories.
   */
  step(dt: number = FIXED_SUBSTEP_SEC): PlantSnapshot {
    if (!Number.isFinite(dt) || dt <= 0) {
      return this.buildSnapshot()
    }

    let remaining = dt
    while (remaining >= FIXED_SUBSTEP_SEC - 1e-9) {
      this.stepSingleFixed(FIXED_SUBSTEP_SEC)
      remaining -= FIXED_SUBSTEP_SEC
    }
    if (remaining > 1e-9) {
      this.stepSingleFixed(remaining)
    }

    return this.buildSnapshot()
  }

  private applyControlTarget(tagId: ControlTagId, value: number, rampDurationSec: number): void {
    const clamped = clampParamValue(tagId, value)

    // Hard rule: discrete enum fields are NEVER interpolated.
    if (tagId === 'SP_RECYCLE_ENZYME' || tagId === 'SP_OFFSPEC_RETURN' || isEnumParam(tagId)) {
      this.activeRamps.delete(tagId)
      if (tagId === 'SP_RECYCLE_ENZYME' || tagId === 'SP_OFFSPEC_RETURN') {
        this.controls = { ...this.controls, [tagId]: toBinaryEnum(clamped) }
      }
      return
    }

    const currentVal = this.controls[tagId]
    if (!Number.isFinite(rampDurationSec) || rampDurationSec <= 0 || Math.abs(clamped - currentVal) < 1e-9) {
      this.activeRamps.delete(tagId)
      this.controls = { ...this.controls, [tagId]: clamped }
      return
    }

    this.activeRamps.set(tagId, {
      tagId,
      startValue: currentVal,
      targetValue: clamped,
      durationSec: rampDurationSec,
      elapsedSec: 0,
      startedAtSimSec: this.simTimeSec,
    })
  }

  private advanceRamps(dt: number): void {
    if (this.activeRamps.size === 0) return

    for (const [tagId, ramp] of this.activeRamps.entries()) {
      if (isEnumParam(tagId)) {
        this.activeRamps.delete(tagId)
        continue
      }
      ramp.elapsedSec = Math.min(ramp.durationSec, ramp.elapsedSec + dt)
      const ratio = ramp.durationSec > 0 ? ramp.elapsedSec / ramp.durationSec : 1
      const interpolated =
        ramp.elapsedSec >= ramp.durationSec - 1e-9
          ? ramp.targetValue
          : ramp.startValue + (ramp.targetValue - ramp.startValue) * ratio

      const clamped = clampParamValue(tagId, interpolated)
      if (tagId !== 'SP_RECYCLE_ENZYME' && tagId !== 'SP_OFFSPEC_RETURN') {
        this.controls[tagId] = clamped
      }
      if (ramp.elapsedSec >= ramp.durationSec - 1e-9) {
        this.activeRamps.delete(tagId)
      }
    }
  }

  private stepSingleFixed(dt: number): void {
    this.simTimeSec += dt
    this.advanceRamps(dt)

    const t = this.tags
    const c = this.controls
    const wave = Math.sin(this.simTimeSec * 0.7) * 0.15

    // 1. Evaluate interlocks from current state (wall-clock independent for determinism)
    const interlock = evaluateInterlocks(t, c, this.dryRunTripped, 0)
    this.dryRunTripped = interlock.dryRunTripped

    // 2. Feed & Reactor Level Balance (LI-01, LI-02, LI-03)
    const feedRate = interlock.effectiveFeedValve / 100
    const dischargeRate = c.SP_DISCHARGE_VALVE / 100
    const recycleActive = c.SP_RECYCLE_ENZYME === 1
    const recycleRate = recycleActive && t['LI-07'] > 12 ? 0.35 : 0

    if (this.activeFault === 'LOW_LEVEL_DRY_RUN') {
      // Simulate feed pump starvation / fast drain so LI-03 trips dry-run interlock
      t['LI-03'] = clamp(t['LI-03'] - 9.5 * dt, 14, 95)
    } else {
      const levelDelta = (feedRate * 0.55 + recycleRate * 0.25 - dischargeRate * 0.68) * 3.8 * dt
      // Self-stabilize gently around 65% when balanced
      const balancePull = (65 - t['LI-03']) * 0.04 * dt
      t['LI-03'] = clamp(t['LI-03'] + levelDelta + balancePull, 12, 94)
    }

    // Feed tanks replenish gently as continuous pilot supply
    t['LI-01'] = clamp(t['LI-01'] - feedRate * 0.45 * dt + (t['LI-01'] < 45 ? 0.9 * dt : 0), 25, 92)
    t['LI-02'] = clamp(t['LI-02'] - feedRate * 0.28 * dt + (t['LI-02'] < 45 ? 0.65 * dt : 0), 25, 92)
    t['TI-01'] = clamp(t['TI-01'] + (45 - t['TI-01']) * 0.2 * dt + wave * 0.08, 25, 65)

    // 3. Reactor Jacket Temperature & Pressure / Vacuum
    const targetTemp = this.activeFault === 'JACKET_OVERHEAT' ? 96 : c.SP_REACTOR_TEMP
    t['TIC-01'] = clamp(t['TIC-01'] + (targetTemp - t['TIC-01']) * 0.32 * dt + wave * 0.12, 22, 110)

    const targetVacuum =
      this.activeFault === 'VACUUM_LOSS'
        ? -6
        : this.activeFault === 'JACKET_OVERHEAT'
          ? 48
          : c.SP_VACUUM_KPA

    t['PIC-01'] = clamp(t['PIC-01'] + (targetVacuum - t['PIC-01']) * 0.55 * dt, -96, 55)
    const psvRelief = t['PI-01'] >= 34 ? -8 * dt : 0
    const targetReactorPressure =
      this.activeFault === 'JACKET_OVERHEAT' ? Math.max(t['PIC-01'], 44) : t['PIC-01'] + 1.5
    t['PI-01'] = clamp(
      t['PI-01'] + (targetReactorPressure - t['PI-01']) * 0.65 * dt + psvRelief,
      -95,
      58,
    )
    t['PSV-01'] = t['PI-01'] >= INTERLOCK_THRESHOLDS.PSV_OPEN_PRESSURE ? 1 : 0

    // Condenser dehydration (LI-04, TI-02)
    const vacuumEfficiency = clamp((-t['PIC-01']) / 85, 0, 1.1)
    const dehydrateRate = vacuumEfficiency * (t['TIC-01'] / 62) * 0.045 * dt
    t['LI-04'] = clamp(t['LI-04'] + dehydrateRate, 0, 22)
    t['TI-02'] = clamp(18 + vacuumEfficiency * 4 + (t['TIC-01'] - 60) * 0.18 + wave * 0.2, 12, 48)

    // 4. Three-Motor Mixing Speeds & Current
    const targetHomog = interlock.effectiveHomogenizerRpm
    t['SI-01'] = clamp(t['SI-01'] + (targetHomog - t['SI-01']) * Math.min(1, 2.8 * dt), 0, 3200)
    t['SI-01A'] = clamp(t['SI-01A'] + (c.SP_AGITATOR_RPM - t['SI-01A']) * Math.min(1, 2.4 * dt), 0, 320)
    t['SI-01I'] = clamp(1.2 + (t['SI-01'] / 3000) * 10.5 + (t['SI-01A'] / 300) * 3.2, 0.5, 22)

    // 5. Interfacial Deacidification Kinetics (AI-01 Acid Value, MI-01 Moisture, AI-02 POV, VI-01)
    const shearFactor = clamp(t['SI-01'] / 2200, 0.15, 1.25)
    const thermalOptimum = Math.exp(-Math.pow((t['TIC-01'] - 62) / 18, 2))
    const targetMoisture = clamp(1.85 - vacuumEfficiency * 1.52, 0.18, 2.4)
    t['MI-01'] = clamp(t['MI-01'] + (targetMoisture - t['MI-01']) * 0.35 * dt, 0.12, 3.0)

    const targetAcid =
      this.activeFault === 'OFFSPEC_ACID'
        ? 4.4
        : clamp(4.8 - 3.95 * clamp(shearFactor * thermalOptimum * vacuumEfficiency, 0.1, 1.05), 0.45, 6.2)
    t['AI-01'] = clamp(t['AI-01'] + (targetAcid - t['AI-01']) * 0.3 * dt + wave * 0.02, 0.3, 12)
    t['AI-02'] = clamp(2.1 + Math.max(0, t['TIC-01'] - 68) * 0.16 + (1 - vacuumEfficiency) * 1.8, 1.2, 14)
    t['AI-03'] = clamp(5.8 - (t['AI-01'] - 0.8) * 0.18, 4.2, 6.8)
    t['VI-01'] = clamp(92 - t['TIC-01'] * 0.62 + t['MI-01'] * 4.5, 28, 130)

    // 6. Stage 1 & Stage 2 Settlers + Phase Interface (LG-01, LG-02)
    const offspecActive = c.SP_OFFSPEC_RETURN === 1 || t['AI-01'] > INTERLOCK_THRESHOLDS.ACID_SPEC_MAX
    t['TIC-02'] = clamp(58 + wave * 0.3, 45, 70)
    t['TIC-03'] = clamp(56 + wave * 0.25, 45, 68)
    t['LI-05'] = clamp(
      t['LI-05'] + (dischargeRate * 0.7 + (offspecActive ? 0.3 : 0) - 0.38) * 1.2 * dt + (68 - t['LI-05']) * 0.08 * dt,
      25,
      88,
    )
    t['LI-06'] = clamp(t['LI-06'] + (0.42 - 0.4) * dt + (64 - t['LI-06']) * 0.08 * dt, 25, 88)
    // Oil layer fraction improves from Stage 1 (~74%) to Stage 2 (~86%)
    t['LG-01'] = clamp(72 + (t['TIC-02'] - 55) * 0.45 - (t['SI-01'] > 2800 ? 4 : 0), 58, 84)
    t['LG-02'] = clamp(85 + (t['TIC-03'] - 54) * 0.4, 72, 93)

    // 7. Recovery Tank & Finished Tank
    const enzymeCollectActive = dischargeRate > 0.1 ? 1 : 0.25
    t['PI-02'] = clamp(enzymeCollectActive * 165 + (recycleRate > 0 ? 35 : 0) + wave * 4, 0, 340)
    t['LI-07'] = clamp(
      t['LI-07'] + (enzymeCollectActive * 0.35 - recycleRate * 0.6) * dt + (55 - t['LI-07']) * 0.06 * dt,
      20,
      86,
    )
    t['TI-03'] = clamp(48 + wave * 0.3, 35, 62)
    t['LI-08'] = clamp(t['LI-08'] + (offspecActive ? -0.45 : 0.22) * dt + (54 - t['LI-08']) * 0.05 * dt, 20, 88)

    // 8. Enforce hard safety schema clamp across all 28 read points (zero NaN/Infinity/out-of-bounds)
    for (const entry of READ_PARAM_LIST) {
      const val = t[entry.id]
      const [allowMin, allowMax] = PARAM_SCHEMA_MAP[entry.id].allowed
      t[entry.id] = entry.valueType === 'enum' ? toBinaryEnum(val) : clamp(val, allowMin, allowMax)
    }

    // 9. Keep hysteresis latch synced with post-step LI-03 so buildSnapshot() remains 100% pure
    this.dryRunTripped = this.dryRunTripped
      ? t['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_RESET
      : t['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW

    // 10. Advance batch accounting ledger in lockstep with physics
    this.batchLedger.update(dt, t)
  }

  /** Pure read-only atomic snapshot builder (zero mutation of simulator physics state). */
  private buildSnapshot(): PlantSnapshot {
    const now = Date.now()
    const interlock = evaluateInterlocks(this.tags, this.controls, this.dryRunTripped, now)

    const feedFlow = clamp(interlock.effectiveFeedValve / 100, 0, 1)
    const dischargeFlow = clamp(this.controls.SP_DISCHARGE_VALVE / 100, 0, 1)
    const vacuumFlow = clamp((-this.tags['PIC-01']) / 85, 0, 1)
    const enzymeRecycleFlow = this.controls.SP_RECYCLE_ENZYME === 1 ? 0.78 : 0
    const offspecFlow = interlock.offspecDiverted ? 0.85 : 0

    const flows: PipeFlows = {
      feedOil: feedFlow,
      vacuumExhaust: vacuumFlow,
      reactorOut: dischargeFlow,
      stage1Oil: dischargeFlow > 0.05 ? clamp(dischargeFlow * 0.95, 0.25, 1) : 0.15,
      stage2Oil: offspecFlow > 0 ? 0.25 : clamp(dischargeFlow * 0.9, 0.25, 1),
      enzymeCollect: dischargeFlow > 0.05 ? 0.7 : 0.2,
      enzymeRecycle: enzymeRecycleFlow,
      finishedFill: offspecFlow > 0 ? 0 : 0.55,
      offspecReturn: offspecFlow,
    }

    return {
      timestamp: now,
      simTimeSec: this.simTimeSec,
      tags: { ...this.tags },
      controls: { ...this.controls },
      effectiveControls: { ...interlock.effectiveControls },
      tagQuality: 'ok',
      flows,
      alarms: interlock.alarms,
      interlocks: {
        dryRunTripped: interlock.dryRunTripped,
        psvRelieving: interlock.psvRelieving,
        offspecDiverted: interlock.offspecDiverted,
      },
      activeFault: this.activeFault,
      activeRamps: Array.from(this.activeRamps.values()).map((r) => ({ ...r })),
      batchLedger: this.batchLedger.getSnapshot(),
    }
  }

  private emitSnapshot(existing?: PlantSnapshot): void {
    const snap = existing ?? this.buildSnapshot()
    for (const listener of this.listeners) {
      listener(snap)
    }
  }

  private emitStatus(status: ConnectionStatus, detail?: string): void {
    for (const listener of this.statusListeners) {
      listener(status, detail)
    }
  }
}
