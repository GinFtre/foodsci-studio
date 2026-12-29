import type { AlarmRecord, EquipmentId } from './tags'

export type AlarmConditionState = 'active' | 'cleared'
export type AlarmAckState = 'unacked' | 'acked'

export interface AlarmMetadata {
  readonly ruleId: string
  readonly tagId: string
  readonly severity: 'warning' | 'critical'
  readonly possibleCause: string
  readonly suggestedTags: readonly string[]
}

/**
 * Built-in attribution & recommended inspection tags for all 6 plant interlock alarm rules (R05).
 */
export const ALARM_METADATA_MAP: Readonly<Record<string, AlarmMetadata>> = Object.freeze({
  'ALM-DRY-RUN': Object.freeze({
    ruleId: 'ALM-DRY-RUN',
    tagId: 'LI-03',
    severity: 'critical',
    possibleCause: '原料/预混供料泵欠流、进料阀开度过小或出料阀过大导致釜内液位低于 25%',
    suggestedTags: Object.freeze(['LI-01', 'LI-02', 'SI-01', 'SP_FEED_VALVE', 'SP_DISCHARGE_VALVE']),
  }),
  'ALM-PSV-01': Object.freeze({
    ruleId: 'ALM-PSV-01',
    tagId: 'PSV-01',
    severity: 'critical',
    possibleCause: '夹套加热失控汽化或真空抽气管路堵塞导致釜内正压 >= 30 kPa',
    suggestedTags: Object.freeze(['PI-01', 'TIC-01', 'PIC-01', 'SP_FEED_VALVE']),
  }),
  'ALM-TIC-01': Object.freeze({
    ruleId: 'ALM-TIC-01',
    tagId: 'TIC-01',
    severity: 'critical',
    possibleCause: '夹套温控超调或换热回路异常导致釜温 >= 78 °C，脂肪酶存在热失活风险',
    suggestedTags: Object.freeze(['TIC-01', 'AI-01', 'AI-02', 'PI-01']),
  }),
  'ALM-PIC-01': Object.freeze({
    ruleId: 'ALM-PIC-01',
    tagId: 'PIC-01',
    severity: 'warning',
    possibleCause: '真空泵抽气效率下降、密封泄漏或冷凝温度偏高导致负压弱于 -30 kPa',
    suggestedTags: Object.freeze(['PIC-01', 'TI-02', 'LI-04', 'MI-01']),
  }),
  'ALM-MI-01': Object.freeze({
    ruleId: 'ALM-MI-01',
    tagId: 'MI-01',
    severity: 'warning',
    possibleCause: '抽真空脱水不足导致酯化生成水滞留，水分 >= 1.2% 抑制脱酸平衡右移',
    suggestedTags: Object.freeze(['MI-01', 'PIC-01', 'LI-04', 'AI-01']),
  }),
  'ALM-AI-01': Object.freeze({
    ruleId: 'ALM-AI-01',
    tagId: 'AI-01',
    severity: 'warning',
    possibleCause: '高剪切均质停机、温度偏离最适区或水分过高导致在线酸价 > 2.0 mgKOH/g',
    suggestedTags: Object.freeze(['AI-01', 'SI-01', 'TIC-01', 'MI-01', 'SP_OFFSPEC_RETURN']),
  }),
})

export interface TrackedAlarm {
  readonly key: string
  readonly ruleId: string
  readonly tagId: string
  readonly equipmentId: EquipmentId
  readonly severity: 'warning' | 'critical'
  readonly message: string
  readonly firstSeenAt: number
  readonly firstSeenSimSec: number
  readonly episodeStartSimSec: number
  readonly lastSeenAt: number
  readonly lastSeenSimSec: number
  readonly durationSec: number
  readonly count: number
  readonly clearedAt: number | null
  readonly clearedSimSec: number | null
  readonly condition: AlarmConditionState
  readonly ackState: AlarmAckState
  readonly acked: boolean
  readonly ackedAt: number | null
  readonly ackedBy: string | null
  readonly possibleCause: string
  readonly suggestedTags: readonly string[]
}

export interface AlarmCounts {
  total: number
  active: number
  cleared: number
  unacked: number
  acked: number
  activeCritical: number
  activeWarning: number
}

interface InternalTrackedAlarm {
  key: string
  ruleId: string
  tagId: string
  equipmentId: EquipmentId
  severity: 'warning' | 'critical'
  message: string
  firstSeenAt: number
  firstSeenSimSec: number
  episodeStartSimSec: number
  lastSeenAt: number
  lastSeenSimSec: number
  durationSec: number
  count: number
  clearedAt: number | null
  clearedSimSec: number | null
  condition: AlarmConditionState
  ackState: AlarmAckState
  acked: boolean
  ackedAt: number | null
  ackedBy: string | null
  possibleCause: string
  suggestedTags: readonly string[]
}

export function buildAlarmKey(equipmentId: EquipmentId, ruleId: string): string {
  return `${equipmentId}::${ruleId}`
}

export function getAlarmMetadata(ruleId: string, fallbackTagId = ''): AlarmMetadata {
  const known = ALARM_METADATA_MAP[ruleId]
  if (known) return known
  return {
    ruleId,
    tagId: fallbackTagId,
    severity: 'warning',
    possibleCause: '工艺参数越限，请结合上下游测点与阀门状态综合排查',
    suggestedTags: fallbackTagId ? [fallbackTagId] : [],
  }
}

function cloneTracked(entry: InternalTrackedAlarm): TrackedAlarm {
  return {
    ...entry,
    suggestedTags: [...entry.suggestedTags],
  }
}

/**
 * Structured Alarm Lifecycle State Machine (R05).
 * - Deduplicates continuous episodes by `${equipmentId}::${ruleId}`.
 * - Strictly decouples operator Acknowledgment (`unacked` / `acked`) from process Condition (`active` / `cleared`).
 * - Acknowledging an alarm NEVER clears an active interlock condition or modifies any simulator reading.
 */
export class AlarmTracker {
  private readonly entries = new Map<string, InternalTrackedAlarm>()

  /**
   * Ingest current snapshot's instantaneous alarm list at simulation time `simTimeSec`.
   */
  update(alarms: readonly AlarmRecord[], simTimeSec: number, now = Date.now()): TrackedAlarm[] {
    const activeKeys = new Set<string>()

    for (const alarm of alarms) {
      const key = buildAlarmKey(alarm.equipmentId, alarm.id)
      activeKeys.add(key)
      const existing = this.entries.get(key)
      const meta = getAlarmMetadata(alarm.id, alarm.tagId)

      if (!existing) {
        this.entries.set(key, {
          key,
          ruleId: alarm.id,
          tagId: alarm.tagId,
          equipmentId: alarm.equipmentId,
          severity: alarm.severity,
          message: alarm.message,
          firstSeenAt: alarm.timestamp || now,
          firstSeenSimSec: simTimeSec,
          episodeStartSimSec: simTimeSec,
          lastSeenAt: alarm.timestamp || now,
          lastSeenSimSec: simTimeSec,
          durationSec: 0,
          count: 1,
          clearedAt: null,
          clearedSimSec: null,
          condition: 'active',
          ackState: 'unacked',
          acked: false,
          ackedAt: null,
          ackedBy: null,
          possibleCause: meta.possibleCause,
          suggestedTags: meta.suggestedTags,
        })
      } else if (existing.condition === 'active') {
        // Merge ongoing episode; preserve firstSeenAt, count, and operator ackState
        existing.severity = alarm.severity
        existing.message = alarm.message
        existing.lastSeenAt = alarm.timestamp || now
        existing.lastSeenSimSec = simTimeSec
        existing.durationSec = Math.max(0, Number((simTimeSec - existing.episodeStartSimSec).toFixed(3)))
      } else {
        // Re-triggered after previously clearing -> start a new episode and increment count
        existing.severity = alarm.severity
        existing.message = alarm.message
        existing.episodeStartSimSec = simTimeSec
        existing.lastSeenAt = alarm.timestamp || now
        existing.lastSeenSimSec = simTimeSec
        existing.durationSec = 0
        existing.count += 1
        existing.condition = 'active'
        existing.clearedAt = null
        existing.clearedSimSec = null
        existing.ackState = 'unacked'
        existing.acked = false
        existing.ackedAt = null
        existing.ackedBy = null
      }
    }

    // Transition active alarms that are no longer present in the incoming snapshot to 'cleared'
    // without touching ackState / acked.
    for (const entry of this.entries.values()) {
      if (entry.condition === 'active' && !activeKeys.has(entry.key)) {
        entry.condition = 'cleared'
        entry.clearedAt = now
        entry.clearedSimSec = simTimeSec
        entry.durationSec = Math.max(
          entry.durationSec,
          Number(Math.max(0, simTimeSec - entry.episodeStartSimSec).toFixed(3)),
        )
      }
    }

    return this.getAll()
  }

  /**
   * Operator acknowledges an alarm by key (`${equipmentId}::${ruleId}`) or ruleId (`ALM-...`).
   * Strictly preserves `condition` ('active' stays 'active' until process recovers).
   */
  acknowledge(keyOrRuleId: string, operator = 'operator', now = Date.now()): TrackedAlarm | null {
    let target = this.entries.get(keyOrRuleId)
    if (!target) {
      for (const entry of this.entries.values()) {
        if (entry.ruleId === keyOrRuleId) {
          target = entry
          break
        }
      }
    }
    if (!target) return null
    target.ackState = 'acked'
    target.acked = true
    target.ackedAt = now
    target.ackedBy = operator
    return cloneTracked(target)
  }

  acknowledgeAll(operator = 'operator', now = Date.now()): TrackedAlarm[] {
    const updated: TrackedAlarm[] = []
    for (const entry of this.entries.values()) {
      if (entry.ackState === 'unacked') {
        entry.ackState = 'acked'
        entry.acked = true
        entry.ackedAt = now
        entry.ackedBy = operator
        updated.push(cloneTracked(entry))
      }
    }
    return updated
  }

  getByKey(keyOrRuleId: string): TrackedAlarm | null {
    const direct = this.entries.get(keyOrRuleId)
    if (direct) return cloneTracked(direct)
    for (const entry of this.entries.values()) {
      if (entry.ruleId === keyOrRuleId) return cloneTracked(entry)
    }
    return null
  }

  getAll(): TrackedAlarm[] {
    return Array.from(this.entries.values())
      .sort((a, b) => {
        if (a.condition !== b.condition) return a.condition === 'active' ? -1 : 1
        if (a.ackState !== b.ackState) return a.ackState === 'unacked' ? -1 : 1
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1
        return b.lastSeenAt - a.lastSeenAt
      })
      .map(cloneTracked)
  }

  getActive(): TrackedAlarm[] {
    return this.getAll().filter((a) => a.condition === 'active')
  }

  getCleared(): TrackedAlarm[] {
    return this.getAll().filter((a) => a.condition === 'cleared')
  }

  getUnacked(): TrackedAlarm[] {
    return this.getAll().filter((a) => a.ackState === 'unacked')
  }

  getAcked(): TrackedAlarm[] {
    return this.getAll().filter((a) => a.ackState === 'acked')
  }

  getCounts(): AlarmCounts {
    let active = 0
    let cleared = 0
    let unacked = 0
    let acked = 0
    let activeCritical = 0
    let activeWarning = 0

    for (const e of this.entries.values()) {
      if (e.condition === 'active') {
        active++
        if (e.severity === 'critical') activeCritical++
        else activeWarning++
      } else {
        cleared++
      }
      if (e.ackState === 'acked') acked++
      else unacked++
    }

    return {
      total: this.entries.size,
      active,
      cleared,
      unacked,
      acked,
      activeCritical,
      activeWarning,
    }
  }

  reset(): void {
    this.entries.clear()
  }

  serialize(): TrackedAlarm[] {
    return this.getAll()
  }

  deserialize(items: readonly TrackedAlarm[]): void {
    this.entries.clear()
    for (const item of items) {
      this.entries.set(item.key, {
        ...item,
        suggestedTags: [...item.suggestedTags],
      })
    }
  }
}
