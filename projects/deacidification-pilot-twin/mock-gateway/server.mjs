import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'
import {
  INTERLOCK_THRESHOLDS,
  PARAM_SCHEMA_MAP,
  READ_PARAM_LIST,
  clampParamValue,
  createDefaultControls,
  createDefaultTags,
  evaluateInterlocks,
  toBinaryEnum,
} from '../src/core/sharedConfig.mjs'

const DEFAULT_INITIAL_ACID = 4.8
const SQRT_3 = Math.sqrt(3)
const ENERGY_NOTE = '仿真估算（按 380V 三相 PF=0.85 由 SI-01I 实时折算）'

function clamp(v, min, max) {
  if (!Number.isFinite(v)) return min
  return Math.max(min, Math.min(max, v))
}

/**
 * Reusable mock PLC simulation engine powered directly by src/core/sharedConfig.mjs.
 * Guarantees 100% identical 36-parameter bounds, 25%/30% dry-run hysteresis latch,
 * and all 6 structured alarm rules with LocalSimulator.
 */
export function createMockPlcEngine() {
  let simTimeSec = 0
  let activeFault = 'NONE'
  let dryRunTripped = false
  let controls = createDefaultControls()
  let tags = createDefaultTags()
  let batchLedger = {
    batchId: 'PLC-100L-001',
    elapsedSec: 0,
    initialAcidValue: DEFAULT_INITIAL_ACID,
    currentAcidValue: tags['AI-01'],
    deacidificationRatePct: Number((((DEFAULT_INITIAL_ACID - tags['AI-01']) / DEFAULT_INITIAL_ACID) * 100).toFixed(2)),
    dehydratedWaterL: 0,
    estimatedEnergyKwh: 0,
    energyNote: ENERGY_NOTE,
    lastLi04L: tags['LI-04'],
  }

  function stepSingle(dt) {
    simTimeSec += dt
    const wave = Math.sin(simTimeSec * 0.7) * 0.15

    const interlock = evaluateInterlocks(tags, controls, dryRunTripped, 0)
    dryRunTripped = interlock.dryRunTripped

    const feedRate = interlock.effectiveFeedValve / 100
    const dischargeRate = controls.SP_DISCHARGE_VALVE / 100
    const recycleActive = controls.SP_RECYCLE_ENZYME === 1
    const recycleRate = recycleActive && tags['LI-07'] > 12 ? 0.35 : 0

    if (activeFault === 'LOW_LEVEL_DRY_RUN') {
      tags['LI-03'] = clamp(tags['LI-03'] - 9.5 * dt, 14, 95)
    } else {
      const levelDelta = (feedRate * 0.55 + recycleRate * 0.25 - dischargeRate * 0.68) * 3.8 * dt
      const balancePull = (65 - tags['LI-03']) * 0.04 * dt
      tags['LI-03'] = clamp(tags['LI-03'] + levelDelta + balancePull, 12, 94)
    }

    tags['LI-01'] = clamp(tags['LI-01'] - feedRate * 0.45 * dt + (tags['LI-01'] < 45 ? 0.9 * dt : 0), 25, 92)
    tags['LI-02'] = clamp(tags['LI-02'] - feedRate * 0.28 * dt + (tags['LI-02'] < 45 ? 0.65 * dt : 0), 25, 92)
    tags['TI-01'] = clamp(tags['TI-01'] + (45 - tags['TI-01']) * 0.2 * dt + wave * 0.08, 25, 65)

    const targetTemp = activeFault === 'JACKET_OVERHEAT' ? 96 : controls.SP_REACTOR_TEMP
    tags['TIC-01'] = clamp(tags['TIC-01'] + (targetTemp - tags['TIC-01']) * 0.32 * dt + wave * 0.12, 22, 110)

    const targetVac =
      activeFault === 'VACUUM_LOSS'
        ? -6
        : activeFault === 'JACKET_OVERHEAT'
          ? 48
          : controls.SP_VACUUM_KPA
    tags['PIC-01'] = clamp(tags['PIC-01'] + (targetVac - tags['PIC-01']) * 0.55 * dt, -96, 55)

    const psvRelief = tags['PI-01'] >= 34 ? -8 * dt : 0
    const targetReactorPressure =
      activeFault === 'JACKET_OVERHEAT' ? Math.max(tags['PIC-01'], 44) : tags['PIC-01'] + 1.5
    tags['PI-01'] = clamp(
      tags['PI-01'] + (targetReactorPressure - tags['PI-01']) * 0.65 * dt + psvRelief,
      -95,
      58,
    )
    tags['PSV-01'] = tags['PI-01'] >= INTERLOCK_THRESHOLDS.PSV_OPEN_PRESSURE ? 1 : 0

    const vacuumEfficiency = clamp((-tags['PIC-01']) / 85, 0, 1.1)
    const dehydrateRate = vacuumEfficiency * (tags['TIC-01'] / 62) * 0.045 * dt
    tags['LI-04'] = clamp(tags['LI-04'] + dehydrateRate, 0, 22)
    tags['TI-02'] = clamp(18 + vacuumEfficiency * 4 + (tags['TIC-01'] - 60) * 0.18 + wave * 0.2, 12, 48)

    const targetHomog = interlock.effectiveHomogenizerRpm
    tags['SI-01'] = clamp(tags['SI-01'] + (targetHomog - tags['SI-01']) * Math.min(1, 2.8 * dt), 0, 3200)
    tags['SI-01A'] = clamp(tags['SI-01A'] + (controls.SP_AGITATOR_RPM - tags['SI-01A']) * Math.min(1, 2.4 * dt), 0, 320)
    tags['SI-01I'] = clamp(1.2 + (tags['SI-01'] / 3000) * 10.5 + (tags['SI-01A'] / 300) * 3.2, 0.5, 22)

    const shearFactor = clamp(tags['SI-01'] / 2200, 0.15, 1.25)
    const thermalOptimum = Math.exp(-Math.pow((tags['TIC-01'] - 62) / 18, 2))
    const targetMoisture = clamp(1.85 - vacuumEfficiency * 1.52, 0.18, 2.4)
    tags['MI-01'] = clamp(tags['MI-01'] + (targetMoisture - tags['MI-01']) * 0.35 * dt, 0.12, 3.0)

    const targetAcid =
      activeFault === 'OFFSPEC_ACID'
        ? 4.4
        : clamp(4.8 - 3.95 * clamp(shearFactor * thermalOptimum * vacuumEfficiency, 0.1, 1.05), 0.45, 6.2)
    tags['AI-01'] = clamp(tags['AI-01'] + (targetAcid - tags['AI-01']) * 0.3 * dt + wave * 0.02, 0.3, 12)
    tags['AI-02'] = clamp(2.1 + Math.max(0, tags['TIC-01'] - 68) * 0.16 + (1 - vacuumEfficiency) * 1.8, 1.2, 14)
    tags['AI-03'] = clamp(5.8 - (tags['AI-01'] - 0.8) * 0.18, 4.2, 6.8)
    tags['VI-01'] = clamp(92 - tags['TIC-01'] * 0.62 + tags['MI-01'] * 4.5, 28, 130)

    const offspecActive = controls.SP_OFFSPEC_RETURN === 1 || tags['AI-01'] > INTERLOCK_THRESHOLDS.ACID_SPEC_MAX
    tags['TIC-02'] = clamp(58 + wave * 0.3, 45, 70)
    tags['TIC-03'] = clamp(56 + wave * 0.25, 45, 68)
    tags['LI-05'] = clamp(
      tags['LI-05'] + (dischargeRate * 0.7 + (offspecActive ? 0.3 : 0) - 0.38) * 1.2 * dt + (68 - tags['LI-05']) * 0.08 * dt,
      25,
      88,
    )
    tags['LI-06'] = clamp(tags['LI-06'] + (0.42 - 0.4) * dt + (64 - tags['LI-06']) * 0.08 * dt, 25, 88)
    tags['LG-01'] = clamp(72 + (tags['TIC-02'] - 55) * 0.45 - (tags['SI-01'] > 2800 ? 4 : 0), 58, 84)
    tags['LG-02'] = clamp(85 + (tags['TIC-03'] - 54) * 0.4, 72, 93)

    const enzymeCollectActive = dischargeRate > 0.1 ? 1 : 0.25
    tags['PI-02'] = clamp(enzymeCollectActive * 165 + (recycleRate > 0 ? 35 : 0) + wave * 4, 0, 340)
    tags['LI-07'] = clamp(
      tags['LI-07'] + (enzymeCollectActive * 0.35 - recycleRate * 0.6) * dt + (55 - tags['LI-07']) * 0.06 * dt,
      20,
      86,
    )
    tags['TI-03'] = clamp(48 + wave * 0.3, 35, 62)
    tags['LI-08'] = clamp(tags['LI-08'] + (offspecActive ? -0.45 : 0.22) * dt + (54 - tags['LI-08']) * 0.05 * dt, 20, 88)

    for (const entry of READ_PARAM_LIST) {
      const [allowMin, allowMax] = PARAM_SCHEMA_MAP[entry.id].allowed
      tags[entry.id] = entry.valueType === 'enum' ? toBinaryEnum(tags[entry.id]) : clamp(tags[entry.id], allowMin, allowMax)
    }

    dryRunTripped = dryRunTripped
      ? tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_RESET
      : tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW

    // Batch ledger update
    batchLedger.elapsedSec += dt
    if (tags['LI-04'] > batchLedger.lastLi04L) {
      batchLedger.dehydratedWaterL += tags['LI-04'] - batchLedger.lastLi04L
    }
    batchLedger.lastLi04L = tags['LI-04']
    const powerKw = (SQRT_3 * 380 * Math.max(0, tags['SI-01I']) * 0.85) / 1000
    batchLedger.estimatedEnergyKwh += powerKw * (dt / 3600)
    batchLedger.currentAcidValue = tags['AI-01']
    batchLedger.deacidificationRatePct = clamp(
      ((batchLedger.initialAcidValue - tags['AI-01']) / batchLedger.initialAcidValue) * 100,
      0,
      100,
    )
  }

  function buildSnapshot() {
    const now = Date.now()
    const interlock = evaluateInterlocks(tags, controls, dryRunTripped, now)

    const feedFlow = clamp(interlock.effectiveFeedValve / 100, 0, 1)
    const dischargeFlow = clamp(controls.SP_DISCHARGE_VALVE / 100, 0, 1)
    const vacuumFlow = clamp((-tags['PIC-01']) / 85, 0, 1)
    const enzymeRecycleFlow = controls.SP_RECYCLE_ENZYME === 1 ? 0.78 : 0
    const offspecFlow = interlock.offspecDiverted ? 0.85 : 0

    return {
      timestamp: now,
      simTimeSec,
      tags: { ...tags },
      controls: { ...controls },
      effectiveControls: { ...interlock.effectiveControls },
      tagQuality: 'ok',
      flows: {
        feedOil: feedFlow,
        vacuumExhaust: vacuumFlow,
        reactorOut: dischargeFlow,
        stage1Oil: dischargeFlow > 0.05 ? clamp(dischargeFlow * 0.95, 0.25, 1) : 0.15,
        stage2Oil: offspecFlow > 0 ? 0.25 : clamp(dischargeFlow * 0.9, 0.25, 1),
        enzymeCollect: dischargeFlow > 0.05 ? 0.7 : 0.2,
        enzymeRecycle: enzymeRecycleFlow,
        finishedFill: offspecFlow > 0 ? 0 : 0.55,
        offspecReturn: offspecFlow,
      },
      alarms: interlock.alarms,
      interlocks: {
        dryRunTripped: interlock.dryRunTripped,
        psvRelieving: interlock.psvRelieving,
        offspecDiverted: interlock.offspecDiverted,
      },
      activeFault,
      activeRamps: [],
      batchLedger: {
        ...batchLedger,
        elapsedSec: Number(batchLedger.elapsedSec.toFixed(3)),
        currentAcidValue: Number(batchLedger.currentAcidValue.toFixed(4)),
        deacidificationRatePct: Number(batchLedger.deacidificationRatePct.toFixed(2)),
        dehydratedWaterL: Number(batchLedger.dehydratedWaterL.toFixed(4)),
        estimatedEnergyKwh: Number(batchLedger.estimatedEnergyKwh.toFixed(5)),
        lastLi04L: Number(batchLedger.lastLi04L.toFixed(4)),
      },
    }
  }

  function step(dt = 0.25) {
    if (!Number.isFinite(dt) || dt <= 0) return buildSnapshot()
    let remaining = dt
    while (remaining >= 0.25 - 1e-9) {
      stepSingle(0.25)
      remaining -= 0.25
    }
    if (remaining > 1e-9) {
      stepSingle(remaining)
    }
    return buildSnapshot()
  }

  function writeControl(tagId, value) {
    const schema = PARAM_SCHEMA_MAP[tagId]
    if (!schema || !schema.writable) return false
    const clamped = clampParamValue(tagId, value)
    controls = { ...controls, [tagId]: clamped }
    return true
  }

  function injectFault(fault) {
    const nextFault = String(fault || 'NONE')
    activeFault = nextFault
    if (nextFault === 'OFFSPEC_ACID') {
      tags['AI-01'] = 4.6
    } else if (nextFault === 'NONE') {
      if (tags['LI-03'] < 45) tags['LI-03'] = 60
      if (tags['TIC-01'] > 75) tags['TIC-01'] = 64
      if (tags['PI-01'] > 0) tags['PI-01'] = -70
      if (tags['AI-01'] > 2.0) tags['AI-01'] = 0.92
      dryRunTripped = dryRunTripped
        ? tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_RESET
        : tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW
      tags['PSV-01'] = tags['PI-01'] >= INTERLOCK_THRESHOLDS.PSV_OPEN_PRESSURE ? 1 : 0
    }
  }

  function reset() {
    simTimeSec = 0
    activeFault = 'NONE'
    dryRunTripped = false
    controls = createDefaultControls()
    tags = createDefaultTags()
    batchLedger = {
      batchId: 'PLC-100L-001',
      elapsedSec: 0,
      initialAcidValue: DEFAULT_INITIAL_ACID,
      currentAcidValue: tags['AI-01'],
      deacidificationRatePct: Number((((DEFAULT_INITIAL_ACID - tags['AI-01']) / DEFAULT_INITIAL_ACID) * 100).toFixed(2)),
      dehydratedWaterL: 0,
      estimatedEnergyKwh: 0,
      energyNote: ENERGY_NOTE,
      lastLi04L: tags['LI-04'],
    }
  }

  /** Direct tag injection helper for deterministic interlock hysteresis tests. */
  function setTagForTest(tagId, value) {
    if (!(tagId in tags)) return
    tags[tagId] = clampParamValue(tagId, value)
    dryRunTripped = dryRunTripped
      ? tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_RESET
      : tags['LI-03'] < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW
    tags['PSV-01'] = tags['PI-01'] >= INTERLOCK_THRESHOLDS.PSV_OPEN_PRESSURE ? 1 : 0
  }

  return {
    step,
    buildSnapshot,
    writeControl,
    injectFault,
    reset,
    setTagForTest,
  }
}

export function startMockPlcServer(port = Number(process.env.PLC_GATEWAY_PORT || 8765), tickMs = 250) {
  const engine = createMockPlcEngine()
  const wss = new WebSocketServer({ host: '127.0.0.1', port })

  const timer = setInterval(() => {
    const payload = engine.step(0.25)
    const frame = JSON.stringify({ type: 'snapshot', payload })
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(frame)
    }
  }, tickMs)

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'snapshot', payload: engine.buildSnapshot() }))
    ws.on('message', (raw) => {
      let msg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }))
      } else if (msg.type === 'write_control' && typeof msg.tagId === 'string') {
        engine.writeControl(msg.tagId, Number(msg.value))
        ws.send(JSON.stringify({ type: 'snapshot', payload: engine.buildSnapshot() }))
      } else if (msg.type === 'inject_fault') {
        engine.injectFault(msg.fault)
        ws.send(JSON.stringify({ type: 'snapshot', payload: engine.buildSnapshot() }))
      } else if (msg.type === 'reset') {
        engine.reset()
        ws.send(JSON.stringify({ type: 'snapshot', payload: engine.buildSnapshot() }))
      }
    })
  })

  wss.on('close', () => {
    clearInterval(timer)
  })

  return {
    wss,
    engine,
    close: () =>
      new Promise((resolve) => {
        clearInterval(timer)
        for (const client of wss.clients) {
          client.terminate()
        }
        wss.close(() => resolve())
      }),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PLC_GATEWAY_PORT || 8765)
  startMockPlcServer(port)
  console.log(`[mock-plc] WebSocket gateway listening on ws://127.0.0.1:${port}`)
}
