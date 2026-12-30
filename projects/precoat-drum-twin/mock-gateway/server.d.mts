import type { TelemetryFrame } from '../src/core/dataSource/DataSource'
import type { ProcessStageId, SetpointKey } from '../src/core/tags'

export interface MockPrecoatEngine {
  step(dt?: number): TelemetryFrame
  buildFrame(): TelemetryFrame
  setStage(nextId: ProcessStageId): void
  setSetpoint(key: SetpointKey, value: number): void
  setVacuumDropFault(active: boolean): void
  reset(): void
}

export interface MockPlcServerHandle {
  wss: {
    address(): string | { port: number; address: string; family: string } | null
    once(event: string, listener: () => void): void
  }
  engine: MockPrecoatEngine
  close(): Promise<void>
}

export function createMockPrecoatEngine(): MockPrecoatEngine
export function startMockPlcServer(port?: number, tickMs?: number): MockPlcServerHandle
