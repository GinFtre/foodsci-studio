import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { createMockPrecoatEngine, startMockPlcServer } from '../../../mock-gateway/server.mjs'
import { AlarmTracker } from '../alarmTracker'
import { LocalSimulator, PRECOAT_MAX_MM, PRECOAT_MIN_SAFE_MM } from '../dataSource/LocalSimulator'
import { WebSocketSource } from '../dataSource/WebSocketSource'
import { EQUIPMENT_PARTS } from '../equipmentMeta'
import {
  ENGINEERING_CORRECTIONS,
  PROCESS_STAGES,
  PUMP_DEFINITIONS,
  TAG_DEFINITIONS,
  TECH_BARRIERS,
  VALVE_DEFINITIONS,
  type ProcessStageId,
} from '../tags'
import { usePlantStore } from '../../stores/plantStore'

describe('Precoat Drum Filter Domain Dictionary & Contracts', () => {
  it('registers 8 telemetry tags, 6 pumps, 17 valves with unique PLC addresses, 6 barriers, and 5 corrections', () => {
    expect(TAG_DEFINITIONS).toHaveLength(8)
    expect(PUMP_DEFINITIONS).toHaveLength(6)
    expect(VALVE_DEFINITIONS).toHaveLength(17)
    expect(PROCESS_STAGES).toHaveLength(6)
    expect(TECH_BARRIERS).toHaveLength(6)
    expect(ENGINEERING_CORRECTIONS).toHaveLength(5)
    expect(EQUIPMENT_PARTS).toHaveLength(21)

    const allPlcAddresses = [
      ...TAG_DEFINITIONS.map((t) => t.plcAddress),
      ...PUMP_DEFINITIONS.map((p) => p.plcAddress),
      ...VALVE_DEFINITIONS.map((v) => v.plcAddress),
    ]
    expect(new Set(allPlcAddresses).size).toBe(allPlcAddresses.length)

    // Every barrier must bind to valid equipment part IDs
    const validPartIds = new Set(EQUIPMENT_PARTS.map((p) => p.id))
    for (const barrier of TECH_BARRIERS) {
      expect(barrier.focusParts.length).toBeGreaterThan(0)
      for (const pid of barrier.focusParts) {
        expect(validPartIds.has(pid)).toBe(true)
      }
    }
  })
})

describe('4-Stage (6-Substage) Pump/Valve States & 5 Engineering Corrections', () => {
  it('enforces exact pump/valve truth table and all 5 drawing corrections across stages', () => {
    const sim = new LocalSimulator()

    // Stage 1: Slurry preparation (pump-1 only, valves 1-1 & 1-2 open)
    sim.setStage('stage-1')
    const f1 = sim.step(1)
    expect(f1.pumps['pump-1']).toBe(true)
    expect(f1.pumps['pump-5']).toBe(false)
    expect(f1.pumps['pump-6']).toBe(false)
    expect(f1.valves['valve-1-1']).toBe('open')
    expect(f1.valves['valve-1-2']).toBe('open')
    expect(f1.valves['valve-1-3']).toBe('closed')
    expect(f1.valves['valve-d-3']).toBe('closed')

    // Stage 2A: Closed-loop precoat (pump-2, pump-5 [Correction #3], pump-6; valves 2-1, d-3, 6-1, e-1)
    sim.setStage('stage-2a')
    const f2a = sim.step(1)
    expect(f2a.pumps['pump-2']).toBe(true)
    expect(f2a.pumps['pump-5']).toBe(true) // Correction #3: 5# filtrate pump active
    expect(f2a.pumps['pump-6']).toBe(true)
    expect(f2a.valves['valve-2-1']).toBe('open')
    expect(f2a.valves['valve-d-3']).toBe('open')
    expect(f2a.valves['valve-6-1']).toBe('open')
    expect(f2a.valves['valve-e-1']).toBe('open')
    expect(f2a.valves['valve-e-2']).toBe('closed')
    expect(f2a.valves['valve-c-1']).toBe('closed')

    // Stage 2B: Return precoat residual + hold vacuum (Correction #1: d-3 STRICTLY CLOSED; Correction #3: pump-5 active)
    sim.setStage('stage-2b')
    const f2b = sim.step(1)
    expect(f2b.pumps['pump-2']).toBe(false)
    expect(f2b.pumps['pump-3']).toBe(true)
    expect(f2b.pumps['pump-5']).toBe(true)
    expect(f2b.pumps['pump-6']).toBe(true)
    expect(f2b.valves['valve-d-3']).toBe('closed') // Correction #1
    expect(f2b.interlocks.d3LockedClosed).toBe(true)
    expect(f2b.valves['valve-a-1']).toBe('open')
    expect(f2b.valves['valve-a-2']).toBe('open')
    expect(f2b.valves['valve-a-3']).toBe('closed')
    expect(f2b.interlocks.a2a3MutuallyExclusive).toBe(true)

    // Stage 3: Normal filtration + micron scraping (Correction #1: d-3 closed; Correction #3: pump-5 active; 4-1 throttled)
    sim.setStage('stage-3')
    const f3 = sim.step(1)
    expect(f3.pumps['pump-4']).toBe(true)
    expect(f3.pumps['pump-5']).toBe(true)
    expect(f3.pumps['pump-6']).toBe(true)
    expect(f3.valves['valve-c-1']).toBe('open')
    expect(f3.valves['valve-4-1']).toBe('throttled')
    expect(f3.valves['valve-6-1']).toBe('open')
    expect(f3.valves['valve-e-2']).toBe('open')
    expect(f3.valves['valve-e-1']).toBe('closed')
    expect(f3.valves['valve-d-3']).toBe('closed')
    expect(f3.activePipes['pipe-3A-drum']?.material).toBe('slurry')
    expect(f3.activePipes['pipe-p5-6A']?.material).toBe('filtrate')

    // Stage 4A: Residual slurry recovery to 2-A (Correction #2: a-3 OPEN, a-2 STRICTLY CLOSED; Correction #3: pump-5 active)
    sim.setStage('stage-4a')
    const f4a = sim.step(1)
    expect(f4a.pumps['pump-4']).toBe(false)
    expect(f4a.pumps['pump-3']).toBe(true)
    expect(f4a.pumps['pump-5']).toBe(true)
    expect(f4a.pumps['pump-6']).toBe(true)
    expect(f4a.valves['valve-a-1']).toBe('open')
    expect(f4a.valves['valve-a-3']).toBe('open') // Correction #2
    expect(f4a.valves['valve-a-2']).toBe('closed') // Correction #2
    expect(f4a.valves['valve-d-3']).toBe('closed')
    expect(f4a.interlocks.a2a3MutuallyExclusive).toBe(true)

    // Stage 4B: Bottom drain & safe shutdown (Correction #5: 6-1 STRICTLY CLOSED, all pumps off, 5-2 open)
    sim.setStage('stage-4b')
    const f4b = sim.step(1)
    for (const pump of PUMP_DEFINITIONS) {
      expect(f4b.pumps[pump.id]).toBe(false)
    }
    expect(f4b.valves['valve-6-1']).toBe('closed') // Correction #5: prevent water backflow
    expect(f4b.interlocks.v61BackflowLocked).toBe(true)
    expect(f4b.valves['valve-5-2']).toBe('open')
    expect(f4b.activePipes['pipe-drain-drum']?.material).toBe('waste')
  })
})

describe('Dynamic Physical Process Model', () => {
  it('builds precoat thickness smoothly from 0 mm up to 50 mm during Stage 2A', () => {
    const sim = new LocalSimulator()
    sim.setStage('stage-2a')
    const startFrame = sim.getLatestFrame()
    expect(startFrame.tags['TI-PRECOAT']).toBe(0)

    const midFrame = sim.step(6)
    expect(midFrame.tags['TI-PRECOAT']).toBeGreaterThan(10)
    expect(midFrame.tags['TI-PRECOAT']).toBeLessThan(PRECOAT_MAX_MM)

    const endFrame = sim.step(30)
    expect(endFrame.tags['TI-PRECOAT']).toBeCloseTo(PRECOAT_MAX_MM, 1)
    expect(endFrame.tags['TI-PRECOAT']).toBeLessThanOrEqual(PRECOAT_MAX_MM)
  })

  it('consumes precoat thickness proportionally to FI-SCRAPER and SI-01 in Stage 3 and stops at 5 mm safe floor', () => {
    const simSlow = new LocalSimulator()
    simSlow.setStage('stage-3')
    simSlow.setSetpoint('FI-SCRAPER', 25)
    simSlow.setSetpoint('SI-01', 1.2)

    const simFast = new LocalSimulator()
    simFast.setStage('stage-3')
    simFast.setSetpoint('FI-SCRAPER', 100)
    simFast.setSetpoint('SI-01', 3.0)

    const slowAfter = simSlow.step(60)
    const fastAfter = simFast.step(60)

    expect(slowAfter.tags['TI-PRECOAT']).toBeLessThan(38.0)
    expect(fastAfter.tags['TI-PRECOAT']).toBeLessThan(slowAfter.tags['TI-PRECOAT'])

    // Step far enough to hit 5 mm hard safety stop
    const floorFrame = simFast.step(800)
    expect(floorFrame.tags['TI-PRECOAT']).toBeGreaterThanOrEqual(PRECOAT_MIN_SAFE_MM)
    expect(floorFrame.tags['TI-PRECOAT']).toBeCloseTo(PRECOAT_MIN_SAFE_MM, 1)
    expect(floorFrame.interlocks.precoatLowLimit).toBe(true)
    expect(floorFrame.mechanical.scraperActive).toBe(false)
  })

  it('dynamically balances trough level LI-01 in response to 4-1 throttle valve SP-V41', () => {
    const simHigh = new LocalSimulator()
    simHigh.setStage('stage-3')
    simHigh.setSetpoint('SP-V41', 90)
    const highFrame = simHigh.step(20)
    expect(highFrame.tags['LI-01']).toBeGreaterThan(75)

    const simLow = new LocalSimulator()
    simLow.setStage('stage-3')
    simLow.setSetpoint('SP-V41', 15)
    const lowFrame = simLow.step(20)
    expect(lowFrame.tags['LI-01']).toBeLessThan(35)
    expect(lowFrame.alarms.some((a) => a.ruleId === 'ALM-LI01-LOW')).toBe(true)
  })

  it('triggers critical precoat-collapse alarm and pauses scraper on vacuum drop fault (> -35 kPa)', () => {
    const sim = new LocalSimulator()
    sim.setStage('stage-3')
    sim.setVacuumDropFault(true)

    const frame = sim.step(3)
    expect(frame.tags['PI-01']).toBeGreaterThan(-35)
    expect(frame.interlocks.precoatCollapseRisk).toBe(true)
    expect(frame.mechanical.scraperActive).toBe(false)
    expect(frame.alarms.some((a) => a.ruleId === 'ALM-VAC-DROP' && a.severity === 'critical')).toBe(true)

    // Clearing fault restores vacuum and clears active alarm
    sim.setVacuumDropFault(false)
    const recovered = sim.step(6)
    expect(recovered.tags['PI-01']).toBeLessThan(-50)
    expect(recovered.interlocks.precoatCollapseRisk).toBe(false)
    expect(recovered.alarms.some((a) => a.ruleId === 'ALM-VAC-DROP')).toBe(false)
  })

  it('never produces NaN or out-of-bounds values under extreme inputs across all stages', () => {
    const sim = new LocalSimulator()
    const stages: ProcessStageId[] = ['stage-1', 'stage-2a', 'stage-2b', 'stage-3', 'stage-4a', 'stage-4b']

    sim.setSetpoint('FI-SCRAPER', Number.NaN)
    sim.setSetpoint('SI-01', Number.POSITIVE_INFINITY)
    sim.setSetpoint('SP-V41', -99999)
    sim.step(Number.NaN)
    sim.step(-50)

    for (const s of stages) {
      sim.setStage(s)
      sim.setSetpoint('FI-SCRAPER', 999999)
      sim.setSetpoint('SI-01', -100)
      sim.setSetpoint('SP-V41', 500)
      const frame = sim.step(12)

      for (const def of TAG_DEFINITIONS) {
        const v = frame.tags[def.tag]
        expect(Number.isFinite(v)).toBe(true)
        if (def.tag !== 'SI-01' || frame.mechanical.drumRotating) {
          expect(v).toBeGreaterThanOrEqual(def.allowedRange[0])
          expect(v).toBeLessThanOrEqual(def.allowedRange[1])
        } else {
          expect(v).toBe(0)
        }
      }
    }
  })
})

describe('AlarmTracker, WebSocket Fallback, Mock Gateway & Pinia Store', () => {
  it('decouples alarm acknowledgement from physical active condition', () => {
    const tracker = new AlarmTracker()
    const sim = new LocalSimulator()
    sim.setVacuumDropFault(true)
    const faultFrame = sim.step(3)

    tracker.update(faultFrame.alarms, faultFrame.simTimeSec, faultFrame.timestamp)
    expect(tracker.getCounts().active).toBeGreaterThanOrEqual(1)
    expect(tracker.getCounts().unacked).toBeGreaterThanOrEqual(1)

    tracker.acknowledge('ALM-VAC-DROP')
    const ackedEntry = tracker.getAll().find((a) => a.ruleId === 'ALM-VAC-DROP')
    expect(ackedEntry?.acked).toBe(true)
    expect(ackedEntry?.condition).toBe('active')

    sim.setVacuumDropFault(false)
    const okFrame = sim.step(6)
    tracker.update(okFrame.alarms, okFrame.simTimeSec, okFrame.timestamp)
    const clearedEntry = tracker.getAll().find((a) => a.ruleId === 'ALM-VAC-DROP')
    expect(clearedEntry?.condition).toBe('cleared')
  })

  it('auto-falls back to LocalSimulator when WebSocket connection fails', () => {
    class FailingWebSocket {
      static OPEN = 1
      readyState = 3
      onopen: (() => void) | null = null
      onmessage: ((ev: { data: unknown }) => void) | null = null
      onerror: (() => void) | null = null
      onclose: (() => void) | null = null
      constructor() {
        queueMicrotask(() => {
          this.onerror?.()
        })
      }
      close() {}
      send() {}
    }

    const statuses: string[] = []
    const wsSource = new WebSocketSource('ws://127.0.0.1:19999', {
      WebSocketCtor: FailingWebSocket as unknown as typeof WebSocket,
      connectTimeoutMs: 50,
    })
    wsSource.onStatusChange((status) => statuses.push(status))
    wsSource.start()

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(wsSource.isUsingFallback()).toBe(true)
        expect(statuses).toContain('fallback')
        expect(wsSource.getLatestFrame().stageId).toBe('stage-3')
        wsSource.stop()
        resolve()
      }, 40)
    })
  })

  it('mock-gateway engine produces telemetry frames matching LocalSimulator protocol', () => {
    const engine = createMockPrecoatEngine()
    engine.setStage('stage-4a')
    const frame = engine.step(1)
    expect(frame.stageId).toBe('stage-4a')
    expect(frame.valves['valve-a-3']).toBe('open')
    expect(frame.valves['valve-a-2']).toBe('closed')
    expect(frame.pumps['pump-5']).toBe(true)
  })

  it('WebSocketSource connects live to mock-gateway server and exchanges stage/setpoint commands', async () => {
    const server = startMockPlcServer(0, 60)
    await new Promise<void>((resolve) => {
      if (server.wss.address()) {
        resolve()
      } else {
        server.wss.once('listening', () => resolve())
      }
    })
    const addr = server.wss.address()
    const port = typeof addr === 'object' && addr ? addr.port : 8765
    const wsSource = new WebSocketSource(`ws://127.0.0.1:${port}`, {
      connectTimeoutMs: 1500,
    })

    try {
      const receivedStage2b = await new Promise<boolean>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for WS telemetry')), 2000)
        wsSource.onStatusChange((status) => {
          if (status === 'connected') {
            wsSource.setStage('stage-2b')
            wsSource.setSetpoint('SP-V41', 64)
          }
        })
        wsSource.onTelemetry((frame) => {
          if (frame.stageId === 'stage-2b' && frame.valves['valve-d-3'] === 'closed') {
            clearTimeout(timeout)
            resolve(true)
          }
        })
        wsSource.start()
      })

      expect(receivedStage2b).toBe(true)
      expect(wsSource.isUsingFallback()).toBe(false)
    } finally {
      wsSource.stop()
      await server.close()
    }
  })

  it('plantStore manages viewMode, barrier activation, camera requests, and URL params cleanly', () => {
    setActivePinia(createPinia())
    const store = usePlantStore()
    store.init()

    expect(store.stageId).toBe('stage-3')
    expect(store.themeMode).toBe('light')
    expect(store.viewMode).toBe('assembled')

    const initialSeq = store.cameraRequestSeq
    store.activateBarrier('barrier-precoat-collapse')
    expect(store.activeBarrierId).toBe('barrier-precoat-collapse')
    expect(store.stageId).toBe('stage-2b')
    expect(store.viewMode).toBe('full-cut')
    expect(store.cameraPreset).toBe('drum-cutaway')
    expect(store.cameraRequestSeq).toBe(initialSeq + 1)

    store.applyUrlParams('?view=exploded&explode=0.85&camera=overview&theme=dark&panels=closed&stage=stage-3')
    expect(store.viewMode).toBe('exploded')
    expect(store.explodeAmount).toBe(0.85)
    expect(store.cameraPreset).toBe('overview')
    expect(store.themeMode).toBe('dark')
    expect(store.leftPanelOpen).toBe(false)
    expect(store.rightPanelOpen).toBe(false)
    expect(store.stageId).toBe('stage-3')

    store.dispose()
  })
})
