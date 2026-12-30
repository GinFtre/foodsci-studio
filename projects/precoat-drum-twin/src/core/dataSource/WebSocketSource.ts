import {
  DEFAULT_SETPOINTS,
  DEFAULT_STAGE_ID,
  clampTagValue,
  type ProcessStageId,
  type SetpointKey,
  type SetpointValues,
  type SimSpeed,
  type WsStatus,
} from '../tags'
import type {
  DataSource,
  StatusListener,
  TelemetryFrame,
  TelemetryListener,
} from './DataSource'
import { LocalSimulator } from './LocalSimulator'

export interface WebSocketSourceOptions {
  connectTimeoutMs?: number
  WebSocketCtor?: typeof WebSocket
  tickMs?: number
}

/**
 * PLC WebSocket gateway telemetry adapter with automatic fallback to LocalSimulator.
 * Shares the exact same TelemetryFrame JSON protocol as mock-gateway/server.mjs.
 */
export class WebSocketSource implements DataSource {
  readonly mode = 'ws' as const

  private ws: WebSocket | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private listeners = new Set<TelemetryListener>()
  private statusListeners = new Set<StatusListener>()

  private status: WsStatus = 'disconnected'
  private statusDetail = '未连接 PLC 网关'
  private usingFallback = false
  private stopped = true

  private stageId: ProcessStageId = DEFAULT_STAGE_ID
  private setpoints: SetpointValues = { ...DEFAULT_SETPOINTS }
  private vacuumDropFault = false
  private simSpeed: SimSpeed = 1
  private running = true

  private fallbackSim: LocalSimulator
  private unsubFallback: (() => void) | null = null
  private latestFrame: TelemetryFrame

  private readonly connectTimeoutMs: number
  private readonly WebSocketCtor: typeof WebSocket | undefined

  constructor(
    private readonly url = 'ws://127.0.0.1:8765',
    options?: WebSocketSourceOptions,
  ) {
    this.connectTimeoutMs = options?.connectTimeoutMs ?? 2500
    this.WebSocketCtor = options?.WebSocketCtor ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined)
    this.fallbackSim = new LocalSimulator(options?.tickMs ?? 250)
    this.latestFrame = this.fallbackSim.getLatestFrame()
  }

  start(): void {
    this.stopped = false
    this.usingFallback = false
    this.stopFallback()
    this.openSocket()
  }

  stop(): void {
    this.stopped = true
    this.clearConnectTimer()
    this.closeSocket()
    this.stopFallback()
    this.usingFallback = false
    this.emitStatus('disconnected', `已断开 PLC 网关 (${this.url})`)
  }

  setStage(stageId: ProcessStageId): void {
    this.stageId = stageId
    this.fallbackSim.setStage(stageId)
    if (!this.usingFallback && this.isOpen()) {
      this.send({ type: 'set_stage', stageId })
    }
  }

  setSetpoint(key: SetpointKey, value: number): void {
    const clamped = clampTagValue(key, value)
    this.setpoints = { ...this.setpoints, [key]: clamped }
    this.fallbackSim.setSetpoint(key, clamped)
    if (!this.usingFallback && this.isOpen()) {
      this.send({ type: 'set_setpoint', key, value: clamped })
    }
  }

  setVacuumDropFault(active: boolean): void {
    this.vacuumDropFault = Boolean(active)
    this.fallbackSim.setVacuumDropFault(this.vacuumDropFault)
    if (!this.usingFallback && this.isOpen()) {
      this.send({ type: 'set_fault', fault: 'vacuum_drop', active: this.vacuumDropFault })
    }
  }

  setSpeed(speed: SimSpeed): void {
    this.simSpeed = speed
    this.fallbackSim.setSpeed(speed)
  }

  setRunning(running: boolean): void {
    this.running = running
    if (this.usingFallback) {
      this.fallbackSim.setRunning(running)
    }
  }

  reset(): void {
    this.stageId = DEFAULT_STAGE_ID
    this.setpoints = { ...DEFAULT_SETPOINTS }
    this.vacuumDropFault = false
    this.fallbackSim.reset()
    if (!this.usingFallback && this.isOpen()) {
      this.send({ type: 'reset' })
    }
  }

  onTelemetry(cb: TelemetryListener): () => void {
    this.listeners.add(cb)
    cb(this.latestFrame)
    return () => {
      this.listeners.delete(cb)
    }
  }

  onStatusChange(cb: StatusListener): () => void {
    this.statusListeners.add(cb)
    cb(this.status, this.statusDetail)
    return () => {
      this.statusListeners.delete(cb)
    }
  }

  getLatestFrame(): TelemetryFrame {
    return this.latestFrame
  }

  isUsingFallback(): boolean {
    return this.usingFallback
  }

  private isOpen(): boolean {
    return Boolean(this.ws && this.WebSocketCtor && this.ws.readyState === this.WebSocketCtor.OPEN)
  }

  private openSocket(): void {
    if (!this.WebSocketCtor) {
      this.activateFallback('当前环境无 WebSocket 客户端，已自动回退本地仿真')
      return
    }

    this.emitStatus('connecting', `正在连接 PLC 网关 ${this.url}...`)
    let socket: WebSocket
    try {
      socket = new this.WebSocketCtor(this.url)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.activateFallback(`无法连接 ${this.url} (${msg})，已自动回退本地仿真`)
      return
    }

    this.ws = socket
    this.clearConnectTimer()
    this.connectTimer = setTimeout(() => {
      if (this.ws === socket && socket.readyState !== this.WebSocketCtor!.OPEN) {
        this.closeSocket()
        this.activateFallback(`连接 ${this.url} 超时（可运行 npm run mock-plc），已自动回退本地仿真`)
      }
    }, this.connectTimeoutMs)

    socket.onopen = () => {
      if (this.ws !== socket) return
      this.clearConnectTimer()
      this.usingFallback = false
      this.stopFallback()
      this.emitStatus('connected', `已连接 PLC 网关 (${this.url})`)
      // Sync current stage/setpoints to newly connected gateway
      this.send({ type: 'set_stage', stageId: this.stageId })
      for (const [key, value] of Object.entries(this.setpoints)) {
        this.send({ type: 'set_setpoint', key, value })
      }
      if (this.vacuumDropFault) {
        this.send({ type: 'set_fault', fault: 'vacuum_drop', active: true })
      }
    }

    socket.onmessage = (event) => {
      if (this.ws !== socket) return
      this.handleMessage(event.data)
    }

    socket.onerror = () => {
      if (this.ws !== socket) return
      this.clearConnectTimer()
      this.closeSocket()
      this.activateFallback(`PLC 网关 ${this.url} 连接失败，已自动回退本地仿真`)
    }

    socket.onclose = () => {
      if (this.ws !== socket) return
      this.clearConnectTimer()
      this.ws = null
      if (!this.stopped && !this.usingFallback) {
        this.activateFallback(`PLC 网关 ${this.url} 已断开，已自动回退本地仿真`)
      }
    }
  }

  private handleMessage(raw: unknown): void {
    let parsed: { type?: unknown; payload?: unknown }
    try {
      parsed = JSON.parse(String(raw)) as { type?: unknown; payload?: unknown }
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object') return

    if (parsed.type === 'telemetry' && parsed.payload && typeof parsed.payload === 'object') {
      const frame = parsed.payload as TelemetryFrame
      if (!frame.tags || !frame.stageId) return
      this.latestFrame = frame
      this.stageId = frame.stageId
      if (frame.setpoints) {
        this.setpoints = { ...frame.setpoints }
      }
      for (const cb of this.listeners) {
        cb(frame)
      }
    }
  }

  private activateFallback(reason: string): void {
    if (this.stopped) return
    if (this.usingFallback) return
    this.usingFallback = true
    this.emitStatus('fallback', reason)

    this.fallbackSim.setStage(this.stageId)
    this.fallbackSim.setSetpoint('FI-SCRAPER', this.setpoints['FI-SCRAPER'])
    this.fallbackSim.setSetpoint('SI-01', this.setpoints['SI-01'])
    this.fallbackSim.setSetpoint('SP-V41', this.setpoints['SP-V41'])
    this.fallbackSim.setVacuumDropFault(this.vacuumDropFault)
    this.fallbackSim.setSpeed(this.simSpeed)

    this.unsubFallback?.()
    this.unsubFallback = this.fallbackSim.onTelemetry((frame) => {
      this.latestFrame = frame
      for (const cb of this.listeners) {
        cb(frame)
      }
    })
    if (this.running) {
      this.fallbackSim.start()
    }
  }

  private stopFallback(): void {
    this.unsubFallback?.()
    this.unsubFallback = null
    this.fallbackSim.stop()
  }

  private closeSocket(): void {
    if (!this.ws) return
    const socket = this.ws
    this.ws = null
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
    try {
      socket.close()
    } catch {
      // ignore close errors
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
  }

  private send(msg: Record<string, unknown>): void {
    if (!this.isOpen() || !this.ws) return
    try {
      this.ws.send(JSON.stringify(msg))
    } catch {
      // ignore transient write errors
    }
  }

  private emitStatus(status: WsStatus, detail: string): void {
    this.status = status
    this.statusDetail = detail
    for (const cb of this.statusListeners) {
      cb(status, detail)
    }
  }
}
