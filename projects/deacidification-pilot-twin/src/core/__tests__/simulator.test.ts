import { describe, expect, it } from 'vitest'
import { LocalSimulator } from '../dataSource/LocalSimulator'
import { TAG_DEFINITIONS } from '../tags'

describe('100L Deacidification Pilot Plant Simulator', () => {
  it('registers all P&ID instrument tags with unique PLC addresses', () => {
    const ids = new Set(TAG_DEFINITIONS.map((t) => t.id))
    const addrs = new Set(TAG_DEFINITIONS.map((t) => t.plcAddress))
    expect(ids.size).toBe(TAG_DEFINITIONS.length)
    expect(addrs.size).toBe(TAG_DEFINITIONS.length)
    expect(ids.has('LI-03')).toBe(true)
    expect(ids.has('SI-01')).toBe(true)
    expect(ids.has('AI-01')).toBe(true)
    expect(ids.has('LG-01')).toBe(true)
    expect(ids.has('LG-02')).toBe(true)
  })

  it('trips dual high-shear homogenizers when LI-03 drops below 25% (dry-run interlock)', () => {
    const sim = new LocalSimulator()
    sim.injectFault('LOW_LEVEL_DRY_RUN')

    let snap = sim.step(0.5)
    for (let i = 0; i < 14; i++) {
      snap = sim.step(0.5)
    }

    expect(snap.tags['LI-03']).toBeLessThan(25)
    expect(snap.interlocks.dryRunTripped).toBe(true)
    expect(snap.tags['SI-01']).toBeLessThan(20)
    expect(snap.alarms.some((a) => a.tagId === 'LI-03' && a.severity === 'critical')).toBe(true)
  })

  it('triggers PSV-01 relief and cuts feed when jacket overheats and overpressurizes', () => {
    const sim = new LocalSimulator()
    sim.injectFault('JACKET_OVERHEAT')

    let snap = sim.step(0.5)
    for (let i = 0; i < 20; i++) {
      snap = sim.step(0.5)
    }

    expect(snap.tags['TIC-01']).toBeGreaterThan(78)
    expect(snap.interlocks.psvRelieving).toBe(true)
    expect(snap.tags['PSV-01']).toBe(1)
    expect(snap.flows.feedOil).toBe(0)
  })

  it('diverts off-spec oil back to Stage 1 settler when acid value exceeds spec', () => {
    const sim = new LocalSimulator()
    sim.injectFault('OFFSPEC_ACID')
    const snap = sim.step(0.5)

    expect(snap.tags['AI-01']).toBeGreaterThan(2.0)
    expect(snap.interlocks.offspecDiverted).toBe(true)
    expect(snap.flows.offspecReturn).toBeGreaterThan(0)
    expect(snap.flows.finishedFill).toBe(0)
  })
})
