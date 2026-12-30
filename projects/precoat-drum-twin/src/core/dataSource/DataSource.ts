import type { AlarmEvent } from '../alarmTracker'
import type {
  MaterialId,
  PipeId,
  ProcessStageId,
  PumpId,
  SetpointKey,
  SetpointValues,
  SimSpeed,
  SourceMode,
  TelemetryTagId,
  ValveId,
  ValveState,
  WsStatus,
} from '../tags'

export interface PipeFlowState {
  pipeId: PipeId
  active: boolean
  material: MaterialId
  color: string
  flowRate: number
  direction: 'forward' | 'reverse'
}

export interface ActivePipeSummary {
  material: MaterialId
  color: string
  flowRate: number
  direction: 'forward' | 'reverse'
}

export interface MechanicalState {
  drumRotating: boolean
  drumRpm: number
  precoatThicknessMm: number
  precoatNormalized: number
  cakeThicknessRatio: number
  scraperActive: boolean
  scraperFeedUmPerRev: number
  /** Radial translation offset along Z for SCRAPER_ASSEMBLY (-0.045..0 m). */
  scraperRadialOffsetM: number
  troughAgitatorOn: boolean
  troughLevelPct: number
  troughLevelNormalized: number
  troughMaterial: MaterialId | 'none'
  separatorLevelNormalized: number
  separatorMaterial: MaterialId | 'none'
  waterTankLevelNormalized: number
  auxTankLevelNormalized: number
  auxTankAgitatorOn: boolean
  screwAugerActive: boolean
  vacPumpActive: boolean
}

export interface ProcessInterlocks {
  vacuumLossFault: boolean
  precoatCollapseRisk: boolean
  precoatLowLimit: boolean
  troughHighLevel: boolean
  troughLowLevel: boolean
  d3LockedClosed: boolean
  a2a3MutuallyExclusive: boolean
  v61BackflowLocked: boolean
}

export interface TelemetryFrame {
  timestamp: number
  simTimeSec: number
  stageId: ProcessStageId
  tags: Record<TelemetryTagId, number>
  setpoints: SetpointValues
  pumps: Record<PumpId, boolean>
  valves: Record<ValveId, ValveState>
  valveOpenings: Record<ValveId, number>
  pipes: Record<PipeId, PipeFlowState>
  activePipes: Partial<Record<PipeId, ActivePipeSummary>>
  mechanical: MechanicalState
  interlocks: ProcessInterlocks
  alarms: AlarmEvent[]
  faults: {
    vacuumDrop: boolean
  }
  quality: 'ok' | 'stale' | 'disconnected'
}

export type TelemetryListener = (frame: TelemetryFrame) => void
export type StatusListener = (status: WsStatus, detail?: string) => void

/**
 * Abstract industrial telemetry data source.
 * Allows zero-change swapping between LocalSimulator and WebSocketSource (real PLC gateway).
 */
export interface DataSource {
  readonly mode: SourceMode
  start(): void
  stop(): void
  setStage(stageId: ProcessStageId): void
  setSetpoint(key: SetpointKey, value: number): void
  onTelemetry(cb: TelemetryListener): () => void
  onStatusChange?(cb: StatusListener): () => void
  setVacuumDropFault?(active: boolean): void
  setSpeed?(speed: SimSpeed): void
  setRunning?(running: boolean): void
  stepOnce?(): TelemetryFrame
  reset?(): void
  getLatestFrame?(): TelemetryFrame
}
