import type { TelemetryTagId } from './tags'

export type AlarmSeverity = 'warning' | 'critical'
export type AlarmConditionState = 'active' | 'cleared'

export interface AlarmEvent {
  id: string
  ruleId: string
  tag: TelemetryTagId
  partId: string
  severity: AlarmSeverity
  message: string
  suggestion: string
  timestamp: number
}

export interface TrackedAlarm {
  readonly id: string
  readonly ruleId: string
  readonly tag: TelemetryTagId
  readonly partId: string
  readonly severity: AlarmSeverity
  readonly message: string
  readonly suggestion: string
  readonly condition: AlarmConditionState
  readonly acked: boolean
  readonly firstSeenAt: number
  readonly firstSeenSimSec: number
  readonly lastSeenAt: number
  readonly lastSeenSimSec: number
  readonly clearedAt: number | null
  readonly ackedAt: number | null
  readonly count: number
}

export interface AlarmCounts {
  total: number
  active: number
  cleared: number
  unacked: number
  criticalActive: number
  warningActive: number
}

interface MutableTrackedAlarm {
  id: string
  ruleId: string
  tag: TelemetryTagId
  partId: string
  severity: AlarmSeverity
  message: string
  suggestion: string
  condition: AlarmConditionState
  acked: boolean
  firstSeenAt: number
  firstSeenSimSec: number
  lastSeenAt: number
  lastSeenSimSec: number
  clearedAt: number | null
  ackedAt: number | null
  count: number
}

/**
 * Structured alarm lifecycle tracker.
 * Decouples operator acknowledgment (`acked`) from physical process condition (`active` / `cleared`).
 */
export class AlarmTracker {
  private readonly entries = new Map<string, MutableTrackedAlarm>()

  update(events: readonly AlarmEvent[], simTimeSec: number, now = Date.now()): TrackedAlarm[] {
    const activeIds = new Set<string>()

    for (const ev of events) {
      activeIds.add(ev.ruleId)
      const existing = this.entries.get(ev.ruleId)

      if (!existing) {
        this.entries.set(ev.ruleId, {
          id: ev.ruleId,
          ruleId: ev.ruleId,
          tag: ev.tag,
          partId: ev.partId,
          severity: ev.severity,
          message: ev.message,
          suggestion: ev.suggestion,
          condition: 'active',
          acked: false,
          firstSeenAt: ev.timestamp || now,
          firstSeenSimSec: simTimeSec,
          lastSeenAt: ev.timestamp || now,
          lastSeenSimSec: simTimeSec,
          clearedAt: null,
          ackedAt: null,
          count: 1,
        })
      } else if (existing.condition === 'active') {
        existing.severity = ev.severity
        existing.message = ev.message
        existing.suggestion = ev.suggestion
        existing.lastSeenAt = ev.timestamp || now
        existing.lastSeenSimSec = simTimeSec
      } else {
        existing.severity = ev.severity
        existing.message = ev.message
        existing.suggestion = ev.suggestion
        existing.condition = 'active'
        existing.acked = false
        existing.ackedAt = null
        existing.clearedAt = null
        existing.lastSeenAt = ev.timestamp || now
        existing.lastSeenSimSec = simTimeSec
        existing.count += 1
      }
    }

    for (const entry of this.entries.values()) {
      if (entry.condition === 'active' && !activeIds.has(entry.ruleId)) {
        entry.condition = 'cleared'
        entry.clearedAt = now
      }
    }

    return this.getAll()
  }

  acknowledge(ruleId: string, now = Date.now()): TrackedAlarm | null {
    const target = this.entries.get(ruleId)
    if (!target) return null
    target.acked = true
    target.ackedAt = now
    return { ...target }
  }

  acknowledgeAll(now = Date.now()): TrackedAlarm[] {
    for (const entry of this.entries.values()) {
      if (!entry.acked) {
        entry.acked = true
        entry.ackedAt = now
      }
    }
    return this.getAll()
  }

  getAll(): TrackedAlarm[] {
    return Array.from(this.entries.values())
      .sort((a, b) => {
        if (a.condition !== b.condition) return a.condition === 'active' ? -1 : 1
        if (a.acked !== b.acked) return a.acked ? 1 : -1
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1
        return b.lastSeenAt - a.lastSeenAt
      })
      .map((item) => ({ ...item }))
  }

  getActive(): TrackedAlarm[] {
    return this.getAll().filter((a) => a.condition === 'active')
  }

  getCounts(): AlarmCounts {
    let active = 0
    let cleared = 0
    let unacked = 0
    let criticalActive = 0
    let warningActive = 0

    for (const entry of this.entries.values()) {
      if (entry.condition === 'active') {
        active += 1
        if (entry.severity === 'critical') criticalActive += 1
        else warningActive += 1
      } else {
        cleared += 1
      }
      if (!entry.acked) unacked += 1
    }

    return {
      total: this.entries.size,
      active,
      cleared,
      unacked,
      criticalActive,
      warningActive,
    }
  }

  reset(): void {
    this.entries.clear()
  }
}
