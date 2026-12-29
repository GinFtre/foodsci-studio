import type { ControlSetpoints, ControlTagId, FaultType, PlantSnapshot, TagQuality } from '../tags'

export type DataSourceMode = 'simulator' | 'websocket'
export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected' | 'error'
export type SimSpeed = 1 | 5 | 20

export interface ControlWriteOptions {
  /** Linear ramp duration in seconds (0 = immediate). Ignored for discrete enum parameters. */
  rampDurationSec?: number
}

export type SnapshotListener = (snapshot: PlantSnapshot) => void
export type StatusListener = (status: ConnectionStatus, detail?: string) => void

/**
 * Pluggable industrial telemetry interface.
 * Swap LocalSimulator for WebSocketSource (connected to a PLC gateway)
 * without changing any 3D scene or UI component.
 */
export interface PlantDataSource {
  readonly mode: DataSourceMode
  start(): void
  stop(): void
  subscribe(listener: SnapshotListener): () => void
  onStatusChange(listener: StatusListener): () => void
  writeControl(tagId: ControlTagId, value: number, options?: ControlWriteOptions): void
  writeControlsBatch?(changes: Partial<ControlSetpoints>, options?: ControlWriteOptions): void
  injectFault(fault: FaultType): void
  reset(): void
  getQuality?(): TagQuality
}
