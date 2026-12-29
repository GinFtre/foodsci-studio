import { createInitialBatchLedgerSnapshot } from '../batchLedger'
import { evaluateInterlocks } from '../interlock'
import { clampParamValue, createDefaultControls, toBinaryEnum } from '../paramSchema'
import type { ControlSetpoints, ControlTagId, FaultType, PlantSnapshot, TagQuality } from '../tags'
import type {
  ConnectionStatus,
  ControlWriteOptions,
  PlantDataSource,
  SnapshotListener,
  StatusListener,
} from './DataSource'

export interface WebSocketSourceOptions {
  /** Initial reconnect delay in ms (default 1000). */
  initialReconnectMs?: number
  /** Maximum exponential backoff delay in ms (default 15000). */
  maxReconnectMs?: number
  /** Backoff multiplier per attempt (default 2). */
  backoffFactor?: number
  /** Maximum automatic reconnect attempts (default Infinity). */
  maxReconnectAttempts?: number
  /** Heartbeat ping & staleness check interval in ms (default 5000). */
  heartbeatIntervalMs?: number
  /** Threshold in ms before data is flagged stale (default 5000). */
  staleThresholdMs?: number
  /** Threshold in ms without any frame before forcing reconnect (default 12000). */
  heartbeatTimeoutMs?: number
  /** Optional WebSocket constructor override (useful for Node/Vitest unit testing). */
  WebSocketCtor?: typeof WebSocket
}

export interface WebSocketDiagnostics {
  url: string
  status: ConnectionStatus
  tagQuality: TagQuality
  reconnectAttempt: number
  malformedFrameCount: number
  outboundFrameCount: number
  lastFrameAt: number | null
  latencyMs: number | null
  manuallyStopped: boolean
}

function normalizeInboundSnapshot(raw: PlantSnapshot, quality: TagQuality): PlantSnapshot {
  const controls: ControlSetpoints = {
    ...createDefaultControls(),
    ...(raw.controls ?? {}),
    SP_RECYCLE_ENZYME: toBinaryEnum(raw.controls?.SP_RECYCLE_ENZYME ?? 1),
    SP_OFFSPEC_RETURN: toBinaryEnum(raw.controls?.SP_OFFSPEC_RETURN ?? 0),
  }

  const tags = { ...(raw.tags ?? {}) }
  const interlock = evaluateInterlocks(tags, controls, Boolean(raw.interlocks?.dryRunTripped), raw.timestamp || Date.now())

  return {
    ...raw,
    tags,
    controls,
    effectiveControls: raw.effectiveControls ?? interlock.effectiveControls,
    tagQuality: raw.tagQuality ?? quality,
    activeRamps: Array.isArray(raw.activeRamps) ? raw.activeRamps : [],
    batchLedger: raw.batchLedger ?? createInitialBatchLedgerSnapshot(tags['LI-04'], 4.8, tags['AI-01']),
  }
}

/**
 * Fault-tolerant WebSocket adapter for external PLC gateway / Node-RED / Python snap7 bridge (R06).
 * Features:
 * - Safe JSON.parse wrapped in try/catch (malformed frames never crash the app)
 * - Heartbeat ping/pong & staleness detection (`ok` -> `stale` -> reconnect)
 * - Exponential backoff automatic reconnect
 * - Clean manual stop (no runaway reconnect timers)
 * - Disconnected snapshots explicitly flagged with `tagQuality: 'disconnected'`
 */
export class WebSocketSource implements PlantDataSource {
  readonly mode = 'websocket' as const

  private ws: WebSocket | null = null
  private listeners = new Set<SnapshotListener>()
  private statusListeners = new Set<StatusListener>()
  private lastSnapshot: PlantSnapshot | null = null

  private status: ConnectionStatus = 'disconnected'
  private tagQuality: TagQuality = 'disconnected'
  private manuallyStopped = false
  private reconnectAttempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private lastFrameAt: number | null = null
  private lastPingSentAt: number | null = null
  private latencyMs: number | null = null
  private malformedFrameCount = 0
  private outboundFrameCount = 0

  private readonly initialReconnectMs: number
  private readonly maxReconnectMs: number
  private readonly backoffFactor: number
  private readonly maxReconnectAttempts: number
  private readonly heartbeatIntervalMs: number
  private readonly staleThresholdMs: number
  private readonly heartbeatTimeoutMs: number
  private readonly WebSocketCtor: typeof WebSocket

  constructor(
    private readonly url = 'ws://127.0.0.1:8765',
    options?: WebSocketSourceOptions,
  ) {
    this.initialReconnectMs = options?.initialReconnectMs ?? 1000
    this.maxReconnectMs = options?.maxReconnectMs ?? 15000
    this.backoffFactor = options?.backoffFactor ?? 2
    this.maxReconnectAttempts = options?.maxReconnectAttempts ?? Infinity
    this.heartbeatIntervalMs = options?.heartbeatIntervalMs ?? 5000
    this.staleThresholdMs = options?.staleThresholdMs ?? 5000
    this.heartbeatTimeoutMs = options?.heartbeatTimeoutMs ?? 12000
    this.WebSocketCtor = options?.WebSocketCtor ?? WebSocket
  }

  start(): void {
    this.manuallyStopped = false
    this.clearReconnectTimer()
    if (this.ws && (this.ws.readyState === this.WebSocketCtor.OPEN || this.ws.readyState === this.WebSocketCtor.CONNECTING)) {
      return
    }
    this.openSocket()
  }

  /** Manual stop: closes socket, stops heartbeat, and cancels any scheduled reconnect. */
  stop(): void {
    this.manuallyStopped = true
    this.clearReconnectTimer()
    this.stopHeartbeat()
    this.tagQuality = 'disconnected'

    if (this.ws) {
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

    this.emitDisconnectedQualitySnapshot()
    this.emitStatus('disconnected', `已手动断开 PLC 网关 (${this.url})`)
  }

  cancelReconnect(): void {
    this.manuallyStopped = true
    this.clearReconnectTimer()
    this.emitStatus('disconnected', `已停止自动重连 (${this.url})`)
  }

  reconnectNow(): void {
    this.manuallyStopped = false
    this.reconnectAttempt = 0
    this.clearReconnectTimer()
    if (this.ws) {
      const socket = this.ws
      this.ws = null
      socket.onopen = null
      socket.onmessage = null
      socket.onerror = null
      socket.onclose = null
      try {
        socket.close()
      } catch {
        // ignore
      }
    }
    this.openSocket()
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener)
    if (this.lastSnapshot) listener(this.lastSnapshot)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onStatusChange(listener: StatusListener): () => void {
    this.statusListeners.add(listener)
    listener(this.status)
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  writeControl(tagId: ControlTagId, value: number, options?: ControlWriteOptions): void {
    const clamped = clampParamValue(tagId, value)
    this.send({
      type: 'write_control',
      tagId,
      value: clamped,
      rampDurationSec: options?.rampDurationSec ?? 0,
    })
  }

  writeControlsBatch(changes: Partial<ControlSetpoints>, options?: ControlWriteOptions): void {
    for (const [key, val] of Object.entries(changes)) {
      if (val === undefined) continue
      this.writeControl(key as ControlTagId, val, options)
    }
  }

  injectFault(fault: FaultType): void {
    this.send({ type: 'inject_fault', fault })
  }

  reset(): void {
    this.send({ type: 'reset' })
  }

  getQuality(): TagQuality {
    return this.tagQuality
  }

  getDiagnostics(): WebSocketDiagnostics {
    return {
      url: this.url,
      status: this.status,
      tagQuality: this.tagQuality,
      reconnectAttempt: this.reconnectAttempt,
      malformedFrameCount: this.malformedFrameCount,
      outboundFrameCount: this.outboundFrameCount,
      lastFrameAt: this.lastFrameAt,
      latencyMs: this.latencyMs,
      manuallyStopped: this.manuallyStopped,
    }
  }

  private openSocket(): void {
    this.emitStatus(
      'connecting',
      this.reconnectAttempt > 0
        ? `正在第 ${this.reconnectAttempt} 次重连 PLC 网关 ${this.url}...`
        : `正在连接 PLC 网关 ${this.url}`,
    )

    let ws: WebSocket
    try {
      ws = new this.WebSocketCtor(this.url)
    } catch (err) {
      this.tagQuality = 'disconnected'
      this.emitDisconnectedQualitySnapshot()
      this.emitStatus('error', `无法创建 WebSocket 连接 (${err instanceof Error ? err.message : String(err)})`)
      this.scheduleReconnect()
      return
    }

    this.ws = ws

    ws.onopen = () => {
      if (this.ws !== ws) return
      this.reconnectAttempt = 0
      this.lastFrameAt = Date.now()
      this.tagQuality = 'ok'
      this.emitStatus('connected', `已连接 PLC 网关 (${this.url})`)
      this.startHeartbeat()
    }

    ws.onmessage = (event) => {
      if (this.ws !== ws) return
      this.handleInboundFrame(event.data)
    }

    ws.onerror = () => {
      if (this.ws !== ws) return
      this.tagQuality = 'disconnected'
      this.emitStatus('error', `无法连接网关 ${this.url}（可先运行 npm run mock-plc）`)
    }

    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.stopHeartbeat()
      this.tagQuality = 'disconnected'
      this.emitDisconnectedQualitySnapshot()

      if (this.manuallyStopped) {
        this.emitStatus('disconnected', `PLC 网关已断开 (${this.url})`)
        return
      }
      this.scheduleReconnect()
    }
  }

  private handleInboundFrame(rawData: unknown): void {
    let parsed: { type?: unknown; payload?: unknown; ts?: unknown }
    try {
      parsed = JSON.parse(String(rawData)) as { type?: unknown; payload?: unknown; ts?: unknown }
    } catch {
      this.malformedFrameCount += 1
      this.emitStatus(
        this.status,
        `已忽略损坏的 PLC 报文 (#${this.malformedFrameCount})，连接保持运行`,
      )
      return
    }

    if (!parsed || typeof parsed !== 'object') {
      this.malformedFrameCount += 1
      return
    }

    const now = Date.now()
    this.lastFrameAt = now

    if (parsed.type === 'pong') {
      if (this.lastPingSentAt !== null) {
        this.latencyMs = Math.max(0, now - this.lastPingSentAt)
      }
      if (this.tagQuality === 'stale') {
        this.tagQuality = 'ok'
        this.emitStatus('connected', `已恢复 PLC 网关实时心跳 (${this.url})`)
      }
      return
    }

    if (parsed.type === 'snapshot' && parsed.payload && typeof parsed.payload === 'object') {
      const rawSnap = parsed.payload as PlantSnapshot
      if (!rawSnap.tags || typeof rawSnap.tags !== 'object') {
        this.malformedFrameCount += 1
        return
      }

      if (typeof rawSnap.timestamp === 'number' && rawSnap.timestamp > 0) {
        this.latencyMs = Math.max(0, now - rawSnap.timestamp)
      }
      this.tagQuality = 'ok'
      const normalized = normalizeInboundSnapshot(rawSnap, 'ok')
      this.lastSnapshot = normalized
      for (const listener of this.listeners) {
        listener(normalized)
      }
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== this.WebSocketCtor.OPEN) return
      const now = Date.now()

      if (this.lastFrameAt !== null) {
        const silentMs = now - this.lastFrameAt
        if (silentMs >= this.heartbeatTimeoutMs) {
          this.tagQuality = 'disconnected'
          this.emitDisconnectedQualitySnapshot()
          this.emitStatus('error', `PLC 网关超过 ${Math.round(silentMs / 1000)}s 无心跳响应，正在重连...`)
          try {
            this.ws.close()
          } catch {
            // ignore
          }
          return
        }
        if (silentMs >= this.staleThresholdMs && this.tagQuality !== 'stale') {
          this.tagQuality = 'stale'
          if (this.lastSnapshot) {
            const staleSnap: PlantSnapshot = { ...this.lastSnapshot, tagQuality: 'stale' }
            this.lastSnapshot = staleSnap
            for (const listener of this.listeners) {
              listener(staleSnap)
            }
          }
          this.emitStatus('connected', `PLC 遥测数据陈旧 (>${Math.round(silentMs / 1000)}s 未刷新)`)
        }
      }

      this.lastPingSentAt = now
      try {
        this.ws.send(JSON.stringify({ type: 'ping', ts: now }))
      } catch {
        // ignore send errors; close handler will trigger reconnect
      }
    }, this.heartbeatIntervalMs)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyStopped) return
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      this.emitStatus('disconnected', `已达最大重连次数 (${this.maxReconnectAttempts})，请手动重连或切回本地仿真`)
      return
    }

    this.reconnectAttempt += 1
    const delayMs = Math.min(
      this.maxReconnectMs,
      Math.round(this.initialReconnectMs * Math.pow(this.backoffFactor, this.reconnectAttempt - 1)),
    )

    this.emitStatus(
      'disconnected',
      `PLC 网关已断开，${(delayMs / 1000).toFixed(1)}s 后进行第 ${this.reconnectAttempt} 次指数退避重连`,
    )

    this.clearReconnectTimer()
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.manuallyStopped) {
        this.openSocket()
      }
    }, delayMs)
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private emitDisconnectedQualitySnapshot(): void {
    if (!this.lastSnapshot) return
    if (this.lastSnapshot.tagQuality === 'disconnected') return
    const degraded: PlantSnapshot = {
      ...this.lastSnapshot,
      tagQuality: 'disconnected',
    }
    this.lastSnapshot = degraded
    for (const listener of this.listeners) {
      listener(degraded)
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== this.WebSocketCtor.OPEN) return
    this.outboundFrameCount += 1
    this.ws.send(JSON.stringify(payload))
  }

  private emitStatus(status: ConnectionStatus, detail?: string): void {
    this.status = status
    for (const listener of this.statusListeners) {
      listener(status, detail)
    }
  }
}
