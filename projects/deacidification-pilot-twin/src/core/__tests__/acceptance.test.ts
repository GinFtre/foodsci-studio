import { describe, expect, it } from 'vitest'
import { AlarmTracker, buildAlarmKey } from '../alarmTracker'
import { AuditLog } from '../auditLog'
import { calculateLabDeviations, parseOfflineTitrationCsv } from '../batchLedger'
import { FIXED_SUBSTEP_SEC, LocalSimulator } from '../dataSource/LocalSimulator'
import { WebSocketSource } from '../dataSource/WebSocketSource'
import { evaluateInterlocks, INTERLOCK_THRESHOLDS } from '../interlock'
import {
  CONTROL_PARAM_LIST,
  ENUM_PARAM_IDS,
  PARAM_SCHEMA_LIST,
  READ_PARAM_LIST,
  toBinaryEnum,
  validateControlDraft,
} from '../paramSchema'
import {
  AUTOSAVE_STORAGE_KEY,
  loadAutosaveSnapshot,
  parseSnapshotJson,
  PRESET_SNAPSHOTS,
  saveAutosaveSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
} from '../snapshotStorage'
import type { ControlSetpoints, ControlTagId } from '../tags'
// @ts-expect-error ESM mock gateway module without ambient .d.ts
import { createMockPlcEngine, startMockPlcServer } from '../../../mock-gateway/server.mjs'
// @ts-expect-error ws package is devDependency without @types/ws
import { WebSocket as NodeWebSocket } from 'ws'

function assertAllFinite(snap: ReturnType<LocalSimulator['getSnapshot']>): void {
  for (const [k, v] of Object.entries(snap.tags)) {
    expect(Number.isFinite(v), `tag ${k} should be finite`).toBe(true)
  }
  for (const [k, v] of Object.entries(snap.flows)) {
    expect(Number.isFinite(v), `flow ${k} should be finite`).toBe(true)
    expect(v, `flow ${k} >= 0`).toBeGreaterThanOrEqual(0)
    expect(v, `flow ${k} <= 1`).toBeLessThanOrEqual(1)
  }
  for (const [k, v] of Object.entries(snap.controls)) {
    expect(Number.isFinite(v), `control ${k} should be finite`).toBe(true)
  }
}

describe('R06 Acceptance Suite (V01–V07, V09)', () => {
  it('V01: unified 36-parameter schema has unique IDs/PLC addresses, valid normal/allowed bounds, and discrete enums', () => {
    expect(READ_PARAM_LIST.length).toBe(28)
    expect(CONTROL_PARAM_LIST.length).toBe(8)
    expect(PARAM_SCHEMA_LIST.length).toBe(36)

    const ids = new Set<string>()
    const addrs = new Set<string>()
    for (const p of PARAM_SCHEMA_LIST) {
      expect(ids.has(p.id), `duplicate id ${p.id}`).toBe(false)
      expect(addrs.has(p.plcAddress), `duplicate plcAddress ${p.plcAddress}`).toBe(false)
      ids.add(p.id)
      addrs.add(p.plcAddress)

      const [allowMin, allowMax] = p.allowed
      const [normMin, normMax] = p.normal
      expect(allowMin).toBeLessThanOrEqual(normMin)
      expect(normMin).toBeLessThanOrEqual(p.default)
      expect(p.default).toBeLessThanOrEqual(normMax)
      expect(normMax).toBeLessThanOrEqual(allowMax)

      if (p.valueType === 'enum') {
        expect(ENUM_PARAM_IDS).toContain(p.id)
        expect([0, 1]).toContain(p.default)
        expect(p.enumMap).toBeDefined()
      }
    }

    // Enum controls must NEVER interpolate during a ramp, and toBinaryEnum strictly rejects non-integer floats
    const sim = new LocalSimulator()
    sim.writeControl('SP_RECYCLE_ENZYME', 0, { rampDurationSec: 30 })
    const snap0 = sim.getSnapshot()
    expect(snap0.controls.SP_RECYCLE_ENZYME).toBe(0)
    expect(snap0.activeRamps.some((r) => r.tagId === 'SP_RECYCLE_ENZYME')).toBe(false)
    expect(toBinaryEnum(0)).toBe(0)
    expect(toBinaryEnum(1)).toBe(1)
    expect(toBinaryEnum('1')).toBe(1)
    expect(toBinaryEnum(0.51)).toBe(0) // strict discrete check (no >0.5 float threshold)

    // Draft validation distinguishes normal warning vs allowed hard block
    const warnDraft = { ...snap0.controls, SP_REACTOR_TEMP: 82 }
    const warnSummary = validateControlDraft(warnDraft)
    expect(warnSummary.valid).toBe(true)
    expect(warnSummary.hasWarnings).toBe(true)
    expect(warnSummary.warnings.SP_REACTOR_TEMP).toBeDefined()

    const badDraft = { ...snap0.controls, SP_REACTOR_TEMP: 120 }
    const badSummary = validateControlDraft(badDraft)
    expect(badSummary.valid).toBe(false)
    expect(badSummary.errors.SP_REACTOR_TEMP).toBeDefined()
  })

  it('V02: default steady-state over 600s stays in operating window with <1% trailing 60s drift and zero false alarms', () => {
    const sim = new LocalSimulator()
    const totalSteps = Math.round(600 / FIXED_SUBSTEP_SEC) // 2400 steps
    const windowStartStep = Math.round(480 / FIXED_SUBSTEP_SEC)
    const trailingStartStep = Math.round(540 / FIXED_SUBSTEP_SEC)

    // Compare 60s trailing window mean (540-600s) vs preceding 60s window mean (480-540s)
    // to measure true secular drift without aliasing the built-in 9s sine sensor ripple
    const sumPrev = { 'LI-03': 0, 'TIC-01': 0, 'AI-01': 0 }
    const sumLast = { 'LI-03': 0, 'TIC-01': 0, 'AI-01': 0 }
    let countPrev = 0
    let countLast = 0
    let snap = sim.getSnapshot()

    for (let i = 1; i <= totalSteps; i++) {
      snap = sim.step(FIXED_SUBSTEP_SEC)
      if (i > windowStartStep && i <= trailingStartStep) {
        sumPrev['LI-03'] += snap.tags['LI-03']
        sumPrev['TIC-01'] += snap.tags['TIC-01']
        sumPrev['AI-01'] += snap.tags['AI-01']
        countPrev++
      } else if (i > trailingStartStep) {
        sumLast['LI-03'] += snap.tags['LI-03']
        sumLast['TIC-01'] += snap.tags['TIC-01']
        sumLast['AI-01'] += snap.tags['AI-01']
        countLast++
      }
    }

    expect(snap.tags['LI-03']).toBeGreaterThanOrEqual(60)
    expect(snap.tags['LI-03']).toBeLessThanOrEqual(70)
    expect(snap.tags['TIC-01']).toBeGreaterThanOrEqual(61)
    expect(snap.tags['TIC-01']).toBeLessThanOrEqual(63)
    expect(snap.tags['AI-01']).toBeLessThanOrEqual(1.0)
    expect(snap.alarms.length).toBe(0)

    for (const key of ['LI-03', 'TIC-01', 'AI-01'] as const) {
      const meanPrev = sumPrev[key] / countPrev
      const meanLast = sumLast[key] / countLast
      const driftPct = (Math.abs(meanLast - meanPrev) / Math.max(Math.abs(meanPrev), 1e-3)) * 100
      expect(driftPct, `${key} trailing 60s mean drift ${driftPct.toFixed(4)}%`).toBeLessThan(1.0)
    }
  })

  it('V03: dry-run 25%/30% hysteresis latch matches identically between LocalSimulator and mock-gateway', () => {
    const sim = new LocalSimulator()
    const plc = createMockPlcEngine()

    // 1. Run LOW_LEVEL_DRY_RUN identically until LI-03 < 25%
    sim.injectFault('LOW_LEVEL_DRY_RUN')
    plc.injectFault('LOW_LEVEL_DRY_RUN')

    let simSnap = sim.getSnapshot()
    let plcSnap = plc.buildSnapshot()
    for (let i = 0; i < 28; i++) {
      simSnap = sim.step(FIXED_SUBSTEP_SEC)
      plcSnap = plc.step(FIXED_SUBSTEP_SEC)
    }

    expect(simSnap.tags['LI-03']).toBeLessThan(INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW)
    expect(plcSnap.tags['LI-03']).toBeLessThan(INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW)
    expect(simSnap.interlocks.dryRunTripped).toBe(true)
    expect(plcSnap.interlocks.dryRunTripped).toBe(true)
    expect(simSnap.tags['SI-01']).toBeLessThan(20)
    expect(plcSnap.tags['SI-01']).toBeLessThan(20)
    expect(simSnap.effectiveControls.SP_HOMOGENIZER_RPM).toBe(0)
    expect(plcSnap.effectiveControls.SP_HOMOGENIZER_RPM).toBe(0)
    expect(simSnap.alarms.map((a) => a.id)).toEqual(
      plcSnap.alarms.map((a: { id: string }) => a.id),
    )

    // 2. Hysteresis deadband check at 24% -> 28% (MUST remain latched) -> 31% (MUST unlatch)
    const state24 = sim.serialize()
    state24.activeFault = 'NONE'
    state24.tags['LI-03'] = 24
    state24.dryRunTripped = true
    sim.deserialize(state24)
    plc.injectFault('NONE')
    plc.setTagForTest('LI-03', 24)
    expect(sim.getSnapshot().interlocks.dryRunTripped).toBe(true)
    expect(plc.buildSnapshot().interlocks.dryRunTripped).toBe(true)

    const state28 = sim.serialize()
    state28.tags['LI-03'] = 28
    state28.dryRunTripped = true
    sim.deserialize(state28)
    plc.setTagForTest('LI-03', 28)
    const simAt28 = sim.getSnapshot()
    const plcAt28 = plc.buildSnapshot()
    expect(simAt28.interlocks.dryRunTripped).toBe(true)
    expect(plcAt28.interlocks.dryRunTripped).toBe(true)
    expect(simAt28.effectiveControls.SP_HOMOGENIZER_RPM).toBe(0)
    expect(plcAt28.effectiveControls.SP_HOMOGENIZER_RPM).toBe(0)
    expect(simAt28.alarms.some((a) => a.id === 'ALM-DRY-RUN')).toBe(true)
    expect(plcAt28.alarms.some((a: { id: string }) => a.id === 'ALM-DRY-RUN')).toBe(true)

    const state31 = sim.serialize()
    state31.tags['LI-03'] = 31
    sim.deserialize(state31)
    plc.setTagForTest('LI-03', 31)
    const simAt31 = sim.getSnapshot()
    const plcAt31 = plc.buildSnapshot()
    expect(simAt31.interlocks.dryRunTripped).toBe(false)
    expect(plcAt31.interlocks.dryRunTripped).toBe(false)
    expect(simAt31.effectiveControls.SP_HOMOGENIZER_RPM).toBe(simAt31.controls.SP_HOMOGENIZER_RPM)
    expect(plcAt31.effectiveControls.SP_HOMOGENIZER_RPM).toBe(plcAt31.controls.SP_HOMOGENIZER_RPM)
  })

  it('V04: JACKET_OVERHEAT over 15s triggers TIC-01 >= 78°C, PI-01 >= 30 kPa, PSV-01=1, feed cutoff, and >=2 critical alarms', () => {
    const sim = new LocalSimulator()
    sim.injectFault('JACKET_OVERHEAT')

    let snap = sim.getSnapshot()
    for (let i = 0; i < Math.round(15 / FIXED_SUBSTEP_SEC); i++) {
      snap = sim.step(FIXED_SUBSTEP_SEC)
    }

    expect(snap.tags['TIC-01']).toBeGreaterThanOrEqual(78)
    expect(snap.tags['PI-01']).toBeGreaterThanOrEqual(30)
    expect(snap.tags['PSV-01']).toBe(1)
    expect(snap.interlocks.psvRelieving).toBe(true)
    expect(snap.effectiveControls.SP_FEED_VALVE).toBe(0)
    expect(snap.flows.feedOil).toBe(0)
    const criticalAlarms = snap.alarms.filter((a) => a.severity === 'critical')
    expect(criticalAlarms.length).toBeGreaterThanOrEqual(2)
    expect(criticalAlarms.some((a) => a.id === 'ALM-PSV-01')).toBe(true)
    expect(criticalAlarms.some((a) => a.id === 'ALM-TIC-01')).toBe(true)
  })

  it('V05: VACUUM_LOSS and OFFSPEC_ACID trigger expected alarms, moisture rise, and off-spec diversion', () => {
    const simVac = new LocalSimulator()
    simVac.injectFault('VACUUM_LOSS')
    let snapVac = simVac.getSnapshot()
    for (let i = 0; i < 60; i++) {
      snapVac = simVac.step(FIXED_SUBSTEP_SEC)
    }
    expect(snapVac.tags['PIC-01']).toBeGreaterThan(-30)
    expect(snapVac.tags['MI-01']).toBeGreaterThanOrEqual(1.2)
    expect(snapVac.alarms.some((a) => a.id === 'ALM-PIC-01')).toBe(true)
    expect(snapVac.alarms.some((a) => a.id === 'ALM-MI-01')).toBe(true)

    const simAcid = new LocalSimulator()
    simAcid.injectFault('OFFSPEC_ACID')
    const snapAcid = simAcid.step(FIXED_SUBSTEP_SEC)
    expect(snapAcid.tags['AI-01']).toBeGreaterThan(2.0)
    expect(snapAcid.interlocks.offspecDiverted).toBe(true)
    expect(snapAcid.flows.finishedFill).toBe(0)
    expect(snapAcid.flows.offspecReturn).toBeGreaterThan(0)
    expect(snapAcid.alarms.some((a) => a.id === 'ALM-AI-01')).toBe(true)
  })

  it('V06: 30-minute extreme allowed lower & upper bound stress test produces zero NaN/Infinity or unclamped values', () => {
    const steps30Min = Math.round((30 * 60) / FIXED_SUBSTEP_SEC) // 7200 steps

    const runExtreme = (boundIndex: 0 | 1) => {
      const sim = new LocalSimulator()
      const extremeControls = {} as Partial<ControlSetpoints>
      for (const p of CONTROL_PARAM_LIST) {
        ;(extremeControls as Record<string, number>)[p.id as ControlTagId] = p.allowed[boundIndex]
      }
      sim.writeControlsBatch(extremeControls)

      let snap = sim.getSnapshot()
      for (let i = 0; i < steps30Min; i++) {
        snap = sim.step(FIXED_SUBSTEP_SEC)
        if (i % 600 === 0 || i === steps30Min - 1) {
          assertAllFinite(snap)
          for (const p of READ_PARAM_LIST) {
            const val = snap.tags[p.id]
            expect(val).toBeGreaterThanOrEqual(p.allowed[0] - 1e-9)
            expect(val).toBeLessThanOrEqual(p.allowed[1] + 1e-9)
          }
        }
      }
    }

    runExtreme(0) // All controls at allowed min for 30 min
    runExtreme(1) // All controls at allowed max for 30 min
  })

  it('V07: 3600s (14,400 fixed substeps) single-thread runtime < 1.0s and deterministic speed parity < 1e-6', () => {
    const simPerf = new LocalSimulator()
    const t0 = performance.now()
    const samples: number[] = []
    for (let i = 1; i <= 14400; i++) {
      const s = simPerf.step(FIXED_SUBSTEP_SEC)
      if (i % 240 === 0) samples.push(s.tags['AI-01'])
    }
    const elapsedMs = performance.now() - t0
    expect(samples.length).toBe(60)
    expect(elapsedMs, `14400 steps took ${elapsedMs.toFixed(1)} ms`).toBeLessThan(1000)

    // R04 deterministic speed comparison: 240 single steps vs 12 virtual 250ms ticks at 20x
    const simStep = new LocalSimulator(250)
    const simFast = new LocalSimulator(250)
    simFast.setSpeed(20)

    for (let i = 0; i < 240; i++) simStep.step(FIXED_SUBSTEP_SEC)
    for (let i = 0; i < 12; i++) simFast.advanceTick(250)

    const a = simStep.getSnapshot()
    const b = simFast.getSnapshot()
    expect(Math.abs(a.simTimeSec - b.simTimeSec)).toBeLessThan(1e-6)
    for (const key of ['LI-03', 'TIC-01', 'AI-01', 'PIC-01'] as const) {
      expect(Math.abs(a.tags[key] - b.tags[key])).toBeLessThan(1e-6)
    }
  })

  it('R04/R05: What-if 5min preview is zero-pollution; AlarmTracker separates Ack from Cleared; CSV 3-case check; snapshot t=30s resume parity < 1e-6', () => {
    // 1. What-if zero pollution
    const mainSim = new LocalSimulator()
    for (let i = 0; i < 400; i++) mainSim.step(FIXED_SUBSTEP_SEC) // t = 100s
    const before = mainSim.getSnapshot()
    const preview = mainSim.runWhatIfPreview(
      { ...before.controls, SP_HOMOGENIZER_RPM: 600 },
      300,
    )
    const after = mainSim.getSnapshot()

    expect(preview.projectedEnd.tags['AI-01']).toBeGreaterThan(preview.baselineEnd.tags['AI-01'])
    expect(after.simTimeSec).toBe(before.simTimeSec)
    expect(after.controls.SP_HOMOGENIZER_RPM).toBe(before.controls.SP_HOMOGENIZER_RPM)
    expect(after.tags['AI-01']).toBe(before.tags['AI-01'])

    // 2. AlarmTracker merge, duration, Ack vs Cleared separation, repeat count
    const tracker = new AlarmTracker()
    const baseNow = 1700000000000
    const dryAlarm = evaluateInterlocks(
      { ...before.tags, 'LI-03': 22 },
      before.controls,
      false,
      baseNow,
    ).alarms

    for (let step = 0; step < 40; step++) {
      tracker.update(dryAlarm, step * 0.25, baseNow + step * 250)
    }
    const key = buildAlarmKey('REACTOR_100L', 'ALM-DRY-RUN')
    let entry = tracker.getByKey(key)!
    expect(tracker.getAll().length).toBe(1)
    expect(entry.count).toBe(1)
    expect(entry.durationSec).toBeCloseTo(9.75, 2)
    expect(entry.condition).toBe('active')
    expect(entry.acked).toBe(false)

    // Ack must NOT clear active condition
    tracker.acknowledge(key, 'QA', baseNow + 11000)
    entry = tracker.getByKey(key)!
    expect(entry.acked).toBe(true)
    expect(entry.ackState).toBe('acked')
    expect(entry.condition).toBe('active')

    // Process condition recovery sets clearedAt
    tracker.update([], 12, baseNow + 12000)
    entry = tracker.getByKey(key)!
    expect(entry.condition).toBe('cleared')
    expect(entry.clearedAt).toBe(baseNow + 12000)

    // Re-trigger increments count to 2 and resets acked to false
    tracker.update(dryAlarm, 15, baseNow + 15000)
    entry = tracker.getByKey(key)!
    expect(entry.count).toBe(2)
    expect(entry.condition).toBe('active')
    expect(entry.acked).toBe(false)

    // AuditLog CSV export sanity
    const audit = new AuditLog()
    audit.recordAlarmAck({
      alarmKey: key,
      ruleId: 'ALM-DRY-RUN',
      tagId: 'LI-03',
      equipmentId: 'REACTOR_100L',
      severity: 'critical',
      sourceMode: 'simulator',
      simTimeSec: 11,
    })
    expect(audit.exportCsv()).toContain('ALM-DRY-RUN')

    // 3. Offline titration CSV 3-case check (valid / empty-missing cols / out-of-range)
    const validCsv = [
      'timestamp_sec,lab_acid_value_mgkoh_g,note',
      '10,0.92,滴定1',
      '20,0.89,滴定2',
      '30,0.87,滴定3',
      '40,0.85,滴定4',
      '50,0.88,滴定5',
    ].join('\n')
    const parsedValid = parseOfflineTitrationCsv(validCsv)
    expect(parsedValid.ok).toBe(true)
    expect(parsedValid.records.length).toBe(5)

    const onlineBefore = mainSim.getSnapshot().tags['AI-01']
    const dev = calculateLabDeviations(
      parsedValid.records,
      [10, 20, 30, 40, 50].map((t) => ({ simTimeSec: t, acidValue: 0.86 })),
    )
    expect(dev.matchedCount).toBe(5)
    expect(dev.meanAbsDeviation).toBeGreaterThan(0)
    expect(mainSim.getSnapshot().tags['AI-01']).toBe(onlineBefore) // zero simulator tampering

    const parsedEmpty = parseOfflineTitrationCsv('')
    expect(parsedEmpty.ok).toBe(false)
    expect(parsedEmpty.errors.length).toBeGreaterThan(0)

    const parsedBad = parseOfflineTitrationCsv(
      'timestamp_sec,lab_acid_value_mgkoh_g,note\n10,-1.5,负数\n20,999,超量程\n',
    )
    expect(parsedBad.ok).toBe(false)
    expect(parsedBad.errors.some((e) => e.lineNumber === 2)).toBe(true)
    expect(parsedBad.errors.some((e) => e.lineNumber === 3)).toBe(true)

    // 4. Snapshot t=30s serialize/resume parity < 1e-6 (including active ramp & batchLedger) + bad schemaVersion fallback
    const simCont = new LocalSimulator()
    const simSplit = new LocalSimulator()
    simCont.writeControl('SP_REACTOR_TEMP', 66, { rampDurationSec: 40 })
    simSplit.writeControl('SP_REACTOR_TEMP', 66, { rampDurationSec: 40 })

    for (let i = 0; i < 120; i++) {
      simCont.step(FIXED_SUBSTEP_SEC)
      simSplit.step(FIXED_SUBSTEP_SEC)
    }
    const savedAt30 = simSplit.serialize()
    expect(savedAt30.schemaVersion).toBe(SNAPSHOT_SCHEMA_VERSION)
    expect(savedAt30.activeRamps.length).toBe(1)

    const memStore = new Map<string, string>()
    const fakeStorage = {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v)
      },
      removeItem: (k: string) => {
        memStore.delete(k)
      },
    } as unknown as Storage

    expect(saveAutosaveSnapshot(savedAt30, { storage: fakeStorage })).toBe(true)
    const loaded = loadAutosaveSnapshot(fakeStorage)
    expect(loaded.ok).toBe(true)

    const simResumed = new LocalSimulator()
    simResumed.deserialize(loaded.snapshot!.simulatorState)
    for (let i = 0; i < 120; i++) {
      simCont.step(FIXED_SUBSTEP_SEC)
      simResumed.step(FIXED_SUBSTEP_SEC)
    }

    const endCont = simCont.getSnapshot()
    const endResumed = simResumed.getSnapshot()
    for (const k of ['LI-03', 'TIC-01', 'AI-01', 'PIC-01', 'LI-04'] as const) {
      expect(Math.abs(endCont.tags[k] - endResumed.tags[k])).toBeLessThan(1e-6)
    }
    expect(
      Math.abs(endCont.batchLedger.estimatedEnergyKwh - endResumed.batchLedger.estimatedEnergyKwh),
    ).toBeLessThan(1e-6)

    // Incompatible schemaVersion must gracefully fail without throwing
    fakeStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify({ schemaVersion: 999, simulatorState: {} }))
    const badVer = loadAutosaveSnapshot(fakeStorage)
    expect(badVer.ok).toBe(false)
    expect(badVer.incompatibleVersion).toBe(true)
    expect(badVer.warning).toBeTruthy()
    expect(parseSnapshotJson('{broken json').ok).toBe(false)
    expect(PRESET_SNAPSHOTS.length).toBe(3)
  })

  it('V09: WebSocketSource handles real mock-gateway frames, malformed JSON without crash, disconnect reconnect, and 0 outbound frames when unconfirmed', async () => {
    const port = 18765
    const server = startMockPlcServer(port, 80)

    const wsSource = new WebSocketSource(`ws://127.0.0.1:${port}`, {
      WebSocketCtor: NodeWebSocket as unknown as typeof WebSocket,
      initialReconnectMs: 120,
      maxReconnectMs: 500,
      heartbeatIntervalMs: 5000,
    })

    const received: ReturnType<LocalSimulator['getSnapshot']>[] = []
    const statuses: string[] = []
    wsSource.subscribe((snap) => received.push(snap))
    wsSource.onStatusChange((st) => statuses.push(st))

    try {
      wsSource.start()
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 3000
        const poll = setInterval(() => {
          if (received.length >= 2) {
            clearInterval(poll)
            resolve()
          } else if (Date.now() > deadline) {
            clearInterval(poll)
            reject(new Error('Timed out waiting for mock-plc snapshot frames'))
          }
        }, 30)
      })

      // Unconfirmed PLC draft sends 0 outbound frames
      expect(wsSource.getDiagnostics().outboundFrameCount).toBe(0)
      expect(wsSource.getQuality()).toBe('ok')

      // Inject malformed JSON from server; client must survive and count malformedFrameCount
      for (const client of server.wss.clients) {
        client.send('{{NOT_VALID_JSON')
      }
      await new Promise((r) => setTimeout(r, 120))
      expect(wsSource.getDiagnostics().malformedFrameCount).toBeGreaterThanOrEqual(1)

      // Force server-side client disconnect and verify automatic reconnect triggers
      for (const client of server.wss.clients) {
        client.close()
      }
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 3000
        const poll = setInterval(() => {
          if (
            statuses.includes('disconnected') &&
            wsSource.getDiagnostics().status === 'connected' &&
            wsSource.getQuality() === 'ok'
          ) {
            clearInterval(poll)
            resolve()
          } else if (Date.now() > deadline) {
            clearInterval(poll)
            reject(new Error(`Reconnect check failed: statuses=${statuses.join(',')}`))
          }
        }, 40)
      })
    } finally {
      wsSource.stop()
      await server.close()
    }
  })
})
