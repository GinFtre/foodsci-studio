import type { DataSourceMode } from './dataSource/DataSource'
import { FAULT_ENUM_MAP, PARAM_SCHEMA_MAP, formatParamValue } from './paramSchema'
import type { ControlTagId, EquipmentId, FaultType } from './tags'

export type AuditActionType =
  | 'control_write'
  | 'fault_inject'
  | 'plant_reset'
  | 'alarm_ack'
  | 'snapshot_action'

export interface AuditLogEntry {
  readonly id: string
  readonly seq: number
  readonly timestamp: number
  readonly isoTime: string
  readonly simTimeSec: number
  readonly action: AuditActionType
  readonly sourceMode: DataSourceMode
  readonly targetId: string
  readonly targetLabel: string
  readonly plcAddress: string
  readonly oldValue: string
  readonly newValue: string
  readonly unit: string
  readonly rampDurationSec: number
  readonly summary: string
}

export interface ControlWriteAuditInput {
  tagId: ControlTagId
  oldValue: number
  newValue: number
  rampDurationSec?: number
  sourceMode: DataSourceMode
  simTimeSec: number
  confirmedByUser?: boolean
  timestamp?: number
}

export interface FaultInjectAuditInput {
  prevFault: FaultType
  fault: FaultType
  sourceMode: DataSourceMode
  simTimeSec: number
  timestamp?: number
}

export interface ResetAuditInput {
  sourceMode: DataSourceMode
  simTimeSec: number
  reason?: string
  timestamp?: number
}

export interface AlarmAckAuditInput {
  alarmKey: string
  ruleId: string
  tagId: string
  equipmentId: EquipmentId
  severity: 'warning' | 'critical'
  sourceMode: DataSourceMode
  simTimeSec: number
  timestamp?: number
}

export interface SnapshotAuditInput {
  operation: 'save' | 'load' | 'export' | 'import' | 'delete'
  snapshotName: string
  sourceMode: DataSourceMode
  simTimeSec: number
  timestamp?: number
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/**
 * Read-only append-only operational audit log (R05).
 * Records every control setpoint write, fault injection, reset, alarm ack, and snapshot operation,
 * and supports UTF-8 BOM CSV export with explicit units and ISO timestamps.
 */
export class AuditLog {
  private readonly entries: AuditLogEntry[] = []
  private nextSeq = 1

  constructor(private readonly maxEntries = 2000) {}

  private append(entry: Omit<AuditLogEntry, 'id' | 'seq' | 'isoTime'>): AuditLogEntry {
    const seq = this.nextSeq++
    const frozen: AuditLogEntry = Object.freeze({
      ...entry,
      id: `AUD-${String(seq).padStart(5, '0')}`,
      seq,
      isoTime: new Date(entry.timestamp).toISOString(),
    })
    this.entries.push(frozen)
    if (this.entries.length > this.maxEntries) {
      this.entries.shift()
    }
    return frozen
  }

  recordControlWrite(input: ControlWriteAuditInput): AuditLogEntry {
    const schema = PARAM_SCHEMA_MAP[input.tagId]
    const label = schema?.label ?? input.tagId
    const unit = schema?.unit ?? ''
    const plcAddress = schema?.plcAddress ?? ''
    const rampSec = Math.max(0, input.rampDurationSec ?? 0)
    const oldText = formatParamValue(input.tagId, input.oldValue, false)
    const newText = formatParamValue(input.tagId, input.newValue, false)
    const modeNote = input.sourceMode === 'websocket' ? 'PLC 网关' : '本地仿真'
    const rampNote = rampSec > 0 ? `（${rampSec}s 线性渐变）` : '（立即执行）'
    const confirmNote = input.confirmedByUser ? ' [人工二次确认]' : ''

    return this.append({
      timestamp: input.timestamp ?? Date.now(),
      simTimeSec: Number(input.simTimeSec.toFixed(2)),
      action: 'control_write',
      sourceMode: input.sourceMode,
      targetId: input.tagId,
      targetLabel: label,
      plcAddress,
      oldValue: oldText,
      newValue: newText,
      unit,
      rampDurationSec: rampSec,
      summary: `[${modeNote}] ${label} (${input.tagId}): ${oldText} → ${newText}${unit ? ` ${unit}` : ''}${rampNote}${confirmNote}`,
    })
  }

  recordFaultInject(input: FaultInjectAuditInput): AuditLogEntry {
    const prevLabel = FAULT_ENUM_MAP[input.prevFault] ?? input.prevFault
    const nextLabel = FAULT_ENUM_MAP[input.fault] ?? input.fault
    const modeNote = input.sourceMode === 'websocket' ? 'PLC 网关' : '本地仿真'

    return this.append({
      timestamp: input.timestamp ?? Date.now(),
      simTimeSec: Number(input.simTimeSec.toFixed(2)),
      action: 'fault_inject',
      sourceMode: input.sourceMode,
      targetId: 'ACTIVE_FAULT',
      targetLabel: '联锁与故障注入',
      plcAddress: 'SYS.FAULT',
      oldValue: `${input.prevFault} (${prevLabel})`,
      newValue: `${input.fault} (${nextLabel})`,
      unit: '枚举',
      rampDurationSec: 0,
      summary: `[${modeNote}] 工况/故障切换: ${prevLabel} → ${nextLabel}`,
    })
  }

  recordReset(input: ResetAuditInput): AuditLogEntry {
    const modeNote = input.sourceMode === 'websocket' ? 'PLC 网关' : '本地仿真'
    return this.append({
      timestamp: input.timestamp ?? Date.now(),
      simTimeSec: Number(input.simTimeSec.toFixed(2)),
      action: 'plant_reset',
      sourceMode: input.sourceMode,
      targetId: 'PLANT_RESET',
      targetLabel: '装置复位',
      plcAddress: 'SYS.RESET',
      oldValue: '',
      newValue: 'DEFAULT',
      unit: '',
      rampDurationSec: 0,
      summary: `[${modeNote}] 执行装置复位${input.reason ? `（${input.reason}）` : ''}`,
    })
  }

  recordAlarmAck(input: AlarmAckAuditInput): AuditLogEntry {
    const schema = PARAM_SCHEMA_MAP[input.tagId]
    const modeNote = input.sourceMode === 'websocket' ? 'PLC 网关' : '本地仿真'
    return this.append({
      timestamp: input.timestamp ?? Date.now(),
      simTimeSec: Number(input.simTimeSec.toFixed(2)),
      action: 'alarm_ack',
      sourceMode: input.sourceMode,
      targetId: input.ruleId,
      targetLabel: `${input.tagId} 报警确认`,
      plcAddress: schema?.plcAddress ?? '',
      oldValue: 'unacked',
      newValue: 'acked',
      unit: '',
      rampDurationSec: 0,
      summary: `[${modeNote}] 人工确认告警 ${input.ruleId} (${input.tagId} @ ${input.equipmentId})`,
    })
  }

  recordSnapshotAction(input: SnapshotAuditInput): AuditLogEntry {
    const verbMap: Record<SnapshotAuditInput['operation'], string> = {
      save: '保存工况快照',
      load: '加载工况快照',
      export: '导出工况快照',
      import: '导入工况快照',
      delete: '删除工况快照',
    }
    const verb = verbMap[input.operation]
    return this.append({
      timestamp: input.timestamp ?? Date.now(),
      simTimeSec: Number(input.simTimeSec.toFixed(2)),
      action: 'snapshot_action',
      sourceMode: input.sourceMode,
      targetId: `SNAPSHOT_${input.operation.toUpperCase()}`,
      targetLabel: verb,
      plcAddress: 'SYS.SNAPSHOT',
      oldValue: '',
      newValue: input.snapshotName,
      unit: '',
      rampDurationSec: 0,
      summary: `${verb}：${input.snapshotName}`,
    })
  }

  /** Returns a read-only shallow copy (newest last) so callers cannot mutate the log. */
  getEntries(): readonly AuditLogEntry[] {
    return Object.freeze([...this.entries])
  }

  /** Returns newest-first read-only list for UI display. */
  getLatestFirst(): readonly AuditLogEntry[] {
    return Object.freeze([...this.entries].reverse())
  }

  size(): number {
    return this.entries.length
  }

  clear(): void {
    this.entries.length = 0
  }

  /** Export full audit log as UTF-8 BOM RFC-4180 CSV with timestamps and units. */
  exportCsv(): string {
    const headers = [
      'seq',
      'iso_time',
      'sim_time_sec',
      'action',
      'source_mode',
      'target_id',
      'target_label',
      'plc_address',
      'old_value',
      'new_value',
      'unit',
      'ramp_duration_sec',
      'summary',
    ]
    const rows = [headers.join(',')]
    for (const e of this.entries) {
      rows.push(
        [
          e.seq,
          e.isoTime,
          e.simTimeSec.toFixed(2),
          e.action,
          e.sourceMode,
          e.targetId,
          e.targetLabel,
          e.plcAddress,
          e.oldValue,
          e.newValue,
          e.unit,
          e.rampDurationSec,
          e.summary,
        ]
          .map(escapeCsvCell)
          .join(','),
      )
    }
    return `\uFEFF${rows.join('\r\n')}`
  }
}
