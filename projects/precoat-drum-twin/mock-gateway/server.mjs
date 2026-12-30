import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'

const FIXED_SUBSTEP_SEC = 0.25
const PRECOAT_MAX_MM = 50.0
const PRECOAT_MIN_SAFE_MM = 5.0
const SCRAPER_WEAR_SCALE = 15

const MATERIAL_COLORS = {
  water: '#2B82B8',
  diatomite: '#B97822',
  slurry: '#7E4BA8',
  filtrate: '#1B8A6B',
  vacuum: '#5A6B7C',
  waste: '#C53A3A',
}

const ALL_PUMPS = ['pump-1', 'pump-2', 'pump-3', 'pump-4', 'pump-5', 'pump-6']

const ALL_VALVES = [
  'valve-1-1', 'valve-1-2', 'valve-1-3', 'valve-2-1', 'valve-2-2', 'valve-5-1', 'valve-5-2',
  'valve-4-1', 'valve-5-3', 'valve-6-1',
  'valve-a-1', 'valve-a-2', 'valve-a-3', 'valve-c-1', 'valve-d-3', 'valve-e-1', 'valve-e-2',
]

const PIPE_DEFAULT_MATERIAL = {
  'pipe-1A-p1': 'water',
  'pipe-p1-agitator': 'water',
  'pipe-p1-wash': 'water',
  'pipe-agitator-p2': 'diatomite',
  'pipe-p2-bypass': 'diatomite',
  'pipe-p2-drum': 'diatomite',
  'pipe-3A-drum': 'slurry',
  'pipe-drum-p3': 'slurry',
  'pipe-p3-agitator': 'diatomite',
  'pipe-p3-2A': 'slurry',
  'pipe-drum-sep': 'vacuum',
  'pipe-sep-p6': 'vacuum',
  'pipe-wt-p6': 'water',
  'pipe-sep-p5': 'filtrate',
  'pipe-p5-agitator': 'water',
  'pipe-p5-6A': 'filtrate',
  'pipe-drain-drum': 'waste',
  'pipe-drain-agitator': 'waste',
  'pipe-drain-wt': 'waste',
}

const TAG_BOUNDS = {
  'PI-01': [-95, 0, -62.0],
  'TI-PRECOAT': [0, 55, 38.0],
  'FI-SCRAPER': [10, 120, 35],
  'LI-01': [0, 100, 58.0],
  'FI-01': [0, 2200, 1180],
  'SI-01': [0.5, 3.5, 1.6],
  'PDI-01': [0, 15, 2.8],
  'SP-V41': [0, 100, 58],
}

const STAGES = {
  'stage-1': {
    activePumps: ['pump-1'],
    openValves: ['valve-1-1', 'valve-1-2'],
    throttledValves: [],
    activePipes: {
      'pipe-1A-p1': { material: 'water', direction: 'forward' },
      'pipe-p1-agitator': { material: 'water', direction: 'forward' },
    },
    drumRotating: false,
    troughAgitatorOn: false,
    scraperEnabled: false,
    vacuumActive: false,
    auxTankAgitatorOn: true,
    troughMaterial: 'none',
    separatorMaterial: 'none',
  },
  'stage-2a': {
    activePumps: ['pump-2', 'pump-5', 'pump-6'],
    openValves: ['valve-2-1', 'valve-d-3', 'valve-6-1', 'valve-e-1'],
    throttledValves: [],
    activePipes: {
      'pipe-agitator-p2': { material: 'diatomite', direction: 'forward' },
      'pipe-p2-drum': { material: 'diatomite', direction: 'forward' },
      'pipe-drum-sep': { material: 'vacuum', direction: 'forward' },
      'pipe-sep-p6': { material: 'vacuum', direction: 'forward' },
      'pipe-wt-p6': { material: 'water', direction: 'forward' },
      'pipe-sep-p5': { material: 'water', direction: 'forward' },
      'pipe-p5-agitator': { material: 'water', direction: 'forward' },
    },
    drumRotating: true,
    troughAgitatorOn: true,
    scraperEnabled: false,
    vacuumActive: true,
    auxTankAgitatorOn: true,
    troughMaterial: 'diatomite',
    separatorMaterial: 'water',
  },
  'stage-2b': {
    activePumps: ['pump-3', 'pump-5', 'pump-6'],
    openValves: ['valve-a-1', 'valve-a-2', 'valve-6-1', 'valve-e-1'],
    throttledValves: [],
    activePipes: {
      'pipe-drum-p3': { material: 'diatomite', direction: 'forward' },
      'pipe-p3-agitator': { material: 'diatomite', direction: 'forward' },
      'pipe-drum-sep': { material: 'vacuum', direction: 'forward' },
      'pipe-sep-p6': { material: 'vacuum', direction: 'forward' },
      'pipe-wt-p6': { material: 'water', direction: 'forward' },
      'pipe-sep-p5': { material: 'water', direction: 'forward' },
      'pipe-p5-agitator': { material: 'water', direction: 'forward' },
    },
    drumRotating: true,
    troughAgitatorOn: true,
    scraperEnabled: false,
    vacuumActive: true,
    auxTankAgitatorOn: true,
    troughMaterial: 'diatomite',
    separatorMaterial: 'water',
  },
  'stage-3': {
    activePumps: ['pump-4', 'pump-5', 'pump-6'],
    openValves: ['valve-c-1', 'valve-6-1', 'valve-e-2'],
    throttledValves: ['valve-4-1'],
    activePipes: {
      'pipe-3A-drum': { material: 'slurry', direction: 'forward' },
      'pipe-drum-sep': { material: 'vacuum', direction: 'forward' },
      'pipe-sep-p6': { material: 'vacuum', direction: 'forward' },
      'pipe-wt-p6': { material: 'water', direction: 'forward' },
      'pipe-sep-p5': { material: 'filtrate', direction: 'forward' },
      'pipe-p5-6A': { material: 'filtrate', direction: 'forward' },
    },
    drumRotating: true,
    troughAgitatorOn: true,
    scraperEnabled: true,
    vacuumActive: true,
    auxTankAgitatorOn: false,
    troughMaterial: 'slurry',
    separatorMaterial: 'filtrate',
  },
  'stage-4a': {
    activePumps: ['pump-3', 'pump-5', 'pump-6'],
    openValves: ['valve-a-1', 'valve-a-3', 'valve-6-1', 'valve-e-2'],
    throttledValves: [],
    activePipes: {
      'pipe-drum-p3': { material: 'slurry', direction: 'forward' },
      'pipe-p3-2A': { material: 'slurry', direction: 'forward' },
      'pipe-drum-sep': { material: 'vacuum', direction: 'forward' },
      'pipe-sep-p6': { material: 'vacuum', direction: 'forward' },
      'pipe-wt-p6': { material: 'water', direction: 'forward' },
      'pipe-sep-p5': { material: 'filtrate', direction: 'forward' },
      'pipe-p5-6A': { material: 'filtrate', direction: 'forward' },
    },
    drumRotating: true,
    troughAgitatorOn: true,
    scraperEnabled: false,
    vacuumActive: true,
    auxTankAgitatorOn: false,
    troughMaterial: 'slurry',
    separatorMaterial: 'filtrate',
  },
  'stage-4b': {
    activePumps: [],
    openValves: ['valve-5-2'],
    throttledValves: [],
    activePipes: {
      'pipe-drain-drum': { material: 'waste', direction: 'forward' },
    },
    drumRotating: false,
    troughAgitatorOn: false,
    scraperEnabled: false,
    vacuumActive: false,
    auxTankAgitatorOn: false,
    troughMaterial: 'waste',
    separatorMaterial: 'none',
  },
}

function clamp(v, min, max) {
  if (!Number.isFinite(v)) return min
  return Math.max(min, Math.min(max, v))
}

function clampTag(tag, val) {
  const [min, max, def] = TAG_BOUNDS[tag]
  if (!Number.isFinite(val)) return def
  return Math.max(min, Math.min(max, val))
}

export function createMockPrecoatEngine() {
  let stageId = 'stage-3'
  let simTimeSec = 0
  let vacuumDropFault = false
  let setpoints = { 'FI-SCRAPER': 35, 'SI-01': 1.6, 'SP-V41': 58 }
  let tags = {
    'PI-01': -62.0,
    'TI-PRECOAT': 38.0,
    'FI-SCRAPER': 35,
    'LI-01': 58.0,
    'FI-01': 1180,
    'SI-01': 1.6,
    'PDI-01': 2.8,
    'SP-V41': 58,
  }
  let separatorLevel = 0.48
  let waterTankLevel = 0.78
  let auxTankLevel = 0.46
  let cakeThicknessRatio = 0.85

  function setStage(nextId) {
    if (!STAGES[nextId]) return
    const prevStage = stageId
    stageId = nextId
    if (nextId === 'stage-1') {
      vacuumDropFault = false
      tags['PI-01'] = 0
      tags['TI-PRECOAT'] = 0
      tags['LI-01'] = 0
      tags['FI-01'] = 0
      tags['SI-01'] = 0
      tags['PDI-01'] = 0
      separatorLevel = 0.05
      auxTankLevel = 0.72
      cakeThicknessRatio = 0
    } else if (nextId === 'stage-2a') {
      if (prevStage !== 'stage-2a') tags['TI-PRECOAT'] = 0
      tags['PI-01'] = vacuumDropFault ? -20 : -58
      tags['LI-01'] = 60
      tags['FI-01'] = 0
      tags['SI-01'] = setpoints['SI-01']
      tags['PDI-01'] = 2.4
      separatorLevel = 0.42
      auxTankLevel = 0.56
      cakeThicknessRatio = 0
    } else if (nextId === 'stage-2b') {
      if (tags['TI-PRECOAT'] < 45) tags['TI-PRECOAT'] = PRECOAT_MAX_MM
      tags['PI-01'] = vacuumDropFault ? -20 : -64
      tags['LI-01'] = Math.max(tags['LI-01'], 56)
      tags['FI-01'] = 0
      tags['SI-01'] = setpoints['SI-01']
      tags['PDI-01'] = 2.9
      separatorLevel = 0.3
      auxTankLevel = 0.62
      cakeThicknessRatio = 0
    } else if (nextId === 'stage-3') {
      if (tags['TI-PRECOAT'] < 10) tags['TI-PRECOAT'] = 38.0
      tags['PI-01'] = vacuumDropFault ? -20 : -62.0
      tags['LI-01'] = prevStage === 'stage-2b' ? 54.0 : 58.0
      tags['SI-01'] = setpoints['SI-01']
      tags['FI-01'] = 1180
      tags['PDI-01'] = 2.8
      separatorLevel = 0.52
      cakeThicknessRatio = 0.85
    } else if (nextId === 'stage-4a') {
      if (tags['TI-PRECOAT'] < PRECOAT_MIN_SAFE_MM) tags['TI-PRECOAT'] = 9.0
      tags['PI-01'] = vacuumDropFault ? -20 : -56.0
      tags['LI-01'] = Math.max(tags['LI-01'], 44.0)
      tags['SI-01'] = setpoints['SI-01']
      tags['FI-01'] = 420
      tags['PDI-01'] = 2.1
      separatorLevel = 0.28
      cakeThicknessRatio = 0.25
    } else if (nextId === 'stage-4b') {
      vacuumDropFault = false
      tags['PI-01'] = 0
      tags['LI-01'] = Math.min(tags['LI-01'], 12.0)
      tags['FI-01'] = 0
      tags['SI-01'] = 0
      tags['PDI-01'] = 0
      separatorLevel = 0.05
      cakeThicknessRatio = 0
    }
  }

  function setSetpoint(key, value) {
    if (!(key in setpoints)) return
    const clamped = clampTag(key, Number(value))
    setpoints = { ...setpoints, [key]: clamped }
    tags[key] = clamped
    if (key === 'SI-01') {
      tags['SI-01'] = STAGES[stageId].drumRotating ? clamped : 0
    }
  }

  function setVacuumDropFault(active) {
    vacuumDropFault = Boolean(active)
    if (!vacuumDropFault && STAGES[stageId].vacuumActive && tags['PI-01'] > -50) {
      tags['PI-01'] = -60
    }
  }

  function reset() {
    stageId = 'stage-3'
    simTimeSec = 0
    vacuumDropFault = false
    setpoints = { 'FI-SCRAPER': 35, 'SI-01': 1.6, 'SP-V41': 58 }
    tags = {
      'PI-01': -62.0,
      'TI-PRECOAT': 38.0,
      'FI-SCRAPER': 35,
      'LI-01': 58.0,
      'FI-01': 1180,
      'SI-01': 1.6,
      'PDI-01': 2.8,
      'SP-V41': 58,
    }
    separatorLevel = 0.48
    waterTankLevel = 0.78
    auxTankLevel = 0.46
    cakeThicknessRatio = 0.85
  }

  function stepSingle(dt) {
    simTimeSec += dt
    const stage = STAGES[stageId]
    const wave = Math.sin(simTimeSec * 0.65) * 0.35

    tags['FI-SCRAPER'] = clampTag('FI-SCRAPER', setpoints['FI-SCRAPER'])
    tags['SP-V41'] = clampTag('SP-V41', setpoints['SP-V41'])
    const targetDrumRpm = stage.drumRotating ? clampTag('SI-01', setpoints['SI-01']) : 0
    tags['SI-01'] = clamp(tags['SI-01'] + (targetDrumRpm - tags['SI-01']) * Math.min(1, 3.0 * dt), 0, 3.5)

    let targetVac = 0
    if (stage.vacuumActive) {
      if (vacuumDropFault) {
        targetVac = -18.0
      } else {
        const baseVac = stageId === 'stage-2b' ? -64.0 : stageId === 'stage-4a' ? -56.0 : -62.0
        const airBreakPenalty = stageId === 'stage-3' && tags['LI-01'] < 30 ? (30 - tags['LI-01']) * 0.65 : 0
        targetVac = clamp(baseVac + airBreakPenalty + wave * 0.8, -88, -10)
      }
    }
    const vacRate = vacuumDropFault ? 1.85 : 0.85
    tags['PI-01'] = clamp(tags['PI-01'] + (targetVac - tags['PI-01']) * Math.min(1, vacRate * dt), -95, 0)

    const vacStrength = clamp((-tags['PI-01']) / 62.0, 0, 1.35)
    const vacuumCollapsed = stage.vacuumActive && tags['PI-01'] > -35

    if (stageId === 'stage-1') {
      tags['TI-PRECOAT'] = 0
      tags['LI-01'] = clamp(tags['LI-01'] - 6.0 * dt, 0, 100)
      tags['FI-01'] = 0
      tags['PDI-01'] = 0
      auxTankLevel = clamp(auxTankLevel + (0.82 - auxTankLevel) * 0.35 * dt, 0.1, 0.92)
      separatorLevel = clamp(separatorLevel + (0.04 - separatorLevel) * 0.5 * dt, 0.02, 0.85)
      cakeThicknessRatio = 0
    } else if (stageId === 'stage-2a') {
      if (!vacuumCollapsed && tags['TI-PRECOAT'] < PRECOAT_MAX_MM) {
        const remaining = PRECOAT_MAX_MM - tags['TI-PRECOAT']
        const speedFactor = clamp(tags['SI-01'] / 1.6, 0.45, 1.6)
        const buildRate = (1.65 + remaining * 0.06) * Math.max(0.25, vacStrength) * speedFactor
        tags['TI-PRECOAT'] = clamp(tags['TI-PRECOAT'] + buildRate * dt, 0, PRECOAT_MAX_MM)
      } else if (vacuumCollapsed && tags['TI-PRECOAT'] > 0) {
        tags['TI-PRECOAT'] = clamp(tags['TI-PRECOAT'] - 1.2 * dt, 0, PRECOAT_MAX_MM)
      }
      tags['LI-01'] = clamp(tags['LI-01'] + (62.0 - tags['LI-01']) * 0.4 * dt + wave * 0.15, 0, 100)
      tags['FI-01'] = 0
      tags['PDI-01'] = clamp(1.8 + vacStrength * 1.1 + (tags['TI-PRECOAT'] / 50) * 0.55 + wave * 0.08, 0, 15)
      separatorLevel = clamp(separatorLevel + (0.42 - separatorLevel) * 0.35 * dt, 0.05, 0.85)
      auxTankLevel = clamp(auxTankLevel + (0.52 - auxTankLevel) * 0.2 * dt, 0.15, 0.9)
      cakeThicknessRatio = 0
    } else if (stageId === 'stage-2b') {
      if (vacuumCollapsed && tags['TI-PRECOAT'] > 0) {
        tags['TI-PRECOAT'] = clamp(tags['TI-PRECOAT'] - 1.5 * dt, 0, PRECOAT_MAX_MM)
      }
      tags['LI-01'] = clamp(tags['LI-01'] + (20.0 - tags['LI-01']) * 0.35 * dt, 10, 100)
      tags['FI-01'] = 0
      tags['PDI-01'] = clamp(2.1 + vacStrength * 1.0 + wave * 0.08, 0, 15)
      separatorLevel = clamp(separatorLevel + (0.26 - separatorLevel) * 0.35 * dt, 0.05, 0.85)
      auxTankLevel = clamp(auxTankLevel + (0.72 - auxTankLevel) * 0.3 * dt, 0.15, 0.9)
      cakeThicknessRatio = 0
    } else if (stageId === 'stage-3') {
      const immersion = clamp(0.45 + (tags['LI-01'] / 58.0) * 0.55, 0.25, 1.38)
      const speedFactor = Math.pow(clamp(tags['SI-01'] / 1.6, 0.35, 2.2), 0.45)
      const permeability = clamp(1.08 - (tags['TI-PRECOAT'] / PRECOAT_MAX_MM) * 0.14, 0.85, 1.15)
      const targetFlux = vacuumCollapsed
        ? 180 * vacStrength
        : clamp(1180 * vacStrength * speedFactor * immersion * permeability + wave * 18, 0, 2200)
      tags['FI-01'] = clamp(tags['FI-01'] + (targetFlux - tags['FI-01']) * Math.min(1, 0.95 * dt), 0, 2200)

      const valveRatio = clamp(setpoints['SP-V41'] / 100.0, 0, 1)
      const inflowPctPerSec = valveRatio * 8.2
      const drawOffPctPerSec = (tags['FI-01'] / 1180.0) * (0.58 * 8.2)
      tags['LI-01'] = clamp(tags['LI-01'] + (inflowPctPerSec - drawOffPctPerSec) * dt, 5, 96)

      const canScrape = !vacuumCollapsed && tags['TI-PRECOAT'] > PRECOAT_MIN_SAFE_MM + 1e-6 && tags['SI-01'] > 0.1
      if (canScrape) {
        const wearMmPerSec = (tags['FI-SCRAPER'] / 1000.0) * (tags['SI-01'] / 60.0) * SCRAPER_WEAR_SCALE
        tags['TI-PRECOAT'] = clamp(tags['TI-PRECOAT'] - wearMmPerSec * dt, PRECOAT_MIN_SAFE_MM, PRECOAT_MAX_MM)
      } else if (vacuumCollapsed && tags['TI-PRECOAT'] > PRECOAT_MIN_SAFE_MM) {
        tags['TI-PRECOAT'] = clamp(tags['TI-PRECOAT'] - 1.1 * dt, PRECOAT_MIN_SAFE_MM, PRECOAT_MAX_MM)
      }

      const targetDp = vacuumCollapsed
        ? 0.9
        : clamp(1.4 + vacStrength * 1.15 + (tags['FI-01'] / 1180.0) * 0.45 + wave * 0.1, 0, 15)
      tags['PDI-01'] = clamp(tags['PDI-01'] + (targetDp - tags['PDI-01']) * Math.min(1, 0.8 * dt), 0, 15)
      separatorLevel = clamp(separatorLevel + (clamp(0.32 + (tags['FI-01'] / 1600) * 0.28, 0.15, 0.72) - separatorLevel) * 0.4 * dt, 0.05, 0.85)
      cakeThicknessRatio = canScrape ? clamp(0.75 + (tags['LI-01'] / 100) * 0.2, 0.4, 1.0) : 0.3
    } else if (stageId === 'stage-4a') {
      tags['LI-01'] = clamp(tags['LI-01'] + (10.0 - tags['LI-01']) * 0.42 * dt, 6, 100)
      const tailFlux = vacuumCollapsed ? 40 : clamp(120 + tags['LI-01'] * 7.5 * vacStrength, 0, 900)
      tags['FI-01'] = clamp(tags['FI-01'] + (tailFlux - tags['FI-01']) * 0.65 * dt, 0, 2200)
      tags['PDI-01'] = clamp(1.3 + vacStrength * 0.9 + wave * 0.06, 0, 15)
      separatorLevel = clamp(separatorLevel + (0.24 - separatorLevel) * 0.35 * dt, 0.05, 0.85)
      cakeThicknessRatio = 0.22
    } else if (stageId === 'stage-4b') {
      tags['LI-01'] = clamp(tags['LI-01'] - 4.5 * dt, 0, 100)
      tags['FI-01'] = 0
      tags['PDI-01'] = 0
      separatorLevel = clamp(separatorLevel + (0.04 - separatorLevel) * 0.5 * dt, 0.02, 0.85)
      cakeThicknessRatio = 0
    }

    waterTankLevel = clamp(waterTankLevel + ((stage.vacuumActive ? 0.74 : 0.8) - waterTankLevel) * 0.2 * dt, 0.2, 0.92)
  }

  function buildFrame() {
    const now = Date.now()
    const stage = STAGES[stageId]

    const pumps = {}
    for (const id of ALL_PUMPS) {
      pumps[id] = stage.activePumps.includes(id)
    }

    const valves = {}
    const valveOpenings = {}
    for (const id of ALL_VALVES) {
      if (stage.throttledValves.includes(id)) {
        valves[id] = 'throttled'
        valveOpenings[id] = id === 'valve-4-1' ? Math.round(setpoints['SP-V41']) : 65
      } else if (stage.openValves.includes(id)) {
        valves[id] = 'open'
        valveOpenings[id] = 100
      } else {
        valves[id] = 'closed'
        valveOpenings[id] = 0
      }
    }

    const precoatCollapseRisk = stage.vacuumActive && tags['PI-01'] > -35.0 && tags['TI-PRECOAT'] > 2.0
    const precoatLowLimit = stageId === 'stage-3' && tags['TI-PRECOAT'] <= PRECOAT_MIN_SAFE_MM + 0.5
    const troughHighLevel = stageId === 'stage-3' && tags['LI-01'] >= 80.0
    const troughLowLevel = stageId === 'stage-3' && tags['LI-01'] <= 30.0

    const alarms = []
    if (stage.vacuumActive && tags['PI-01'] > -35.0) {
      alarms.push({
        id: 'ALM-VAC-DROP',
        ruleId: 'ALM-VAC-DROP',
        tag: 'PI-01',
        partId: 'part-valve-head',
        severity: 'critical',
        message: `转鼓真空度掉压（${tags['PI-01'].toFixed(1)} kPa > -35 kPa）：50mm 硅藻土预涂层存在瞬时垮塌风险！`,
        suggestion: '立即核查 6# 真空泵、6-1 密封水阀与错气盘端面密封，联锁暂停刮刀进给。',
        timestamp: now,
      })
    }
    if (stageId === 'stage-3' && tags['TI-PRECOAT'] <= 8.0) {
      alarms.push({
        id: 'ALM-PRECOAT-LOW',
        ruleId: 'ALM-PRECOAT-LOW',
        tag: 'TI-PRECOAT',
        partId: 'part-precoat-layer',
        severity: tags['TI-PRECOAT'] <= 5.5 ? 'critical' : 'warning',
        message: `硅藻土预涂层偏薄（${tags['TI-PRECOAT'].toFixed(1)} mm），请准备切换 4A 残液回收。`,
        suggestion: '准备停止进料并切入阶段 4A（开 a-1/a-3 回收残余原浆至 2-A）。',
        timestamp: now,
      })
    }
    if (troughHighLevel) {
      alarms.push({
        id: 'ALM-LI01-HIGH',
        ruleId: 'ALM-LI01-HIGH',
        tag: 'LI-01',
        partId: 'part-trough',
        severity: 'warning',
        message: `主机储液槽液位过高（${tags['LI-01'].toFixed(1)}% >= 80%），存在漫槽溢流风险！`,
        suggestion: '立即关小 4-1 进料截止阀开度（SP-V41）。',
        timestamp: now,
      })
    }
    if (troughLowLevel) {
      alarms.push({
        id: 'ALM-LI01-LOW',
        ruleId: 'ALM-LI01-LOW',
        tag: 'LI-01',
        partId: 'part-trough',
        severity: 'warning',
        message: `主机储液槽液位过低（${tags['LI-01'].toFixed(1)}% <= 30%），滤层暴露可能吸气开裂！`,
        suggestion: '适当开大 4-1 进料截止阀开度（SP-V41）。',
        timestamp: now,
      })
    }

    const pipes = {}
    const activePipes = {}
    for (const [pipeId, defaultMat] of Object.entries(PIPE_DEFAULT_MATERIAL)) {
      const rule = stage.activePipes[pipeId]
      const material = rule?.material ?? defaultMat
      const color = MATERIAL_COLORS[material]
      const active = Boolean(rule)
      let flowRate = 0
      if (active) {
        if (pipeId === 'pipe-3A-drum') flowRate = clamp(setpoints['SP-V41'] / 100, 0.08, 1.0)
        else if (pipeId === 'pipe-drum-sep' || pipeId === 'pipe-sep-p6') flowRate = clamp((-tags['PI-01']) / 75, 0.15, 1.0)
        else if (pipeId === 'pipe-p5-6A' || pipeId === 'pipe-sep-p5') flowRate = stageId === 'stage-3' ? clamp(tags['FI-01'] / 1450, 0.15, 1.0) : 0.72
        else flowRate = 0.75
      }
      pipes[pipeId] = {
        pipeId,
        active,
        material,
        color,
        flowRate: Number(flowRate.toFixed(3)),
        direction: rule?.direction ?? 'forward',
      }
      if (active) {
        activePipes[pipeId] = {
          material,
          color,
          flowRate: Number(flowRate.toFixed(3)),
          direction: rule?.direction ?? 'forward',
        }
      }
    }

    const scraperActive = stage.scraperEnabled && !precoatCollapseRisk && !precoatLowLimit && tags['TI-PRECOAT'] > PRECOAT_MIN_SAFE_MM + 0.05
    const precoatNormalized = clamp(tags['TI-PRECOAT'] / PRECOAT_MAX_MM, 0, 1)

    return {
      timestamp: now,
      simTimeSec: Number(simTimeSec.toFixed(3)),
      stageId,
      tags: {
        'PI-01': Number(tags['PI-01'].toFixed(2)),
        'TI-PRECOAT': Number(tags['TI-PRECOAT'].toFixed(2)),
        'FI-SCRAPER': Math.round(tags['FI-SCRAPER']),
        'LI-01': Number(tags['LI-01'].toFixed(2)),
        'FI-01': Math.round(tags['FI-01']),
        'SI-01': Number(tags['SI-01'].toFixed(2)),
        'PDI-01': Number(tags['PDI-01'].toFixed(2)),
        'SP-V41': Math.round(tags['SP-V41']),
      },
      setpoints: { ...setpoints },
      pumps,
      valves,
      valveOpenings,
      pipes,
      activePipes,
      mechanical: {
        drumRotating: stage.drumRotating && tags['SI-01'] > 0.05,
        drumRpm: Number(tags['SI-01'].toFixed(2)),
        precoatThicknessMm: Number(tags['TI-PRECOAT'].toFixed(2)),
        precoatNormalized: Number(precoatNormalized.toFixed(4)),
        cakeThicknessRatio: Number(clamp(cakeThicknessRatio, 0, 1).toFixed(3)),
        scraperActive,
        scraperFeedUmPerRev: Math.round(tags['FI-SCRAPER']),
        scraperRadialOffsetM: Number((-(1 - precoatNormalized) * 0.045).toFixed(4)),
        troughAgitatorOn: stage.troughAgitatorOn,
        troughLevelPct: Number(tags['LI-01'].toFixed(1)),
        troughLevelNormalized: Number(clamp(tags['LI-01'] / 100, 0, 1).toFixed(4)),
        troughMaterial: stage.troughMaterial,
        separatorLevelNormalized: Number(separatorLevel.toFixed(3)),
        separatorMaterial: stage.separatorMaterial,
        waterTankLevelNormalized: Number(waterTankLevel.toFixed(3)),
        auxTankLevelNormalized: Number(auxTankLevel.toFixed(3)),
        auxTankAgitatorOn: stage.auxTankAgitatorOn,
        screwAugerActive: scraperActive,
        vacPumpActive: pumps['pump-6'],
      },
      interlocks: {
        vacuumLossFault: vacuumDropFault,
        precoatCollapseRisk,
        precoatLowLimit,
        troughHighLevel,
        troughLowLevel,
        d3LockedClosed: stageId !== 'stage-2a' && valves['valve-d-3'] === 'closed',
        a2a3MutuallyExclusive: !(valves['valve-a-2'] !== 'closed' && valves['valve-a-3'] !== 'closed'),
        v61BackflowLocked: stageId === 'stage-4b' ? valves['valve-6-1'] === 'closed' : true,
      },
      alarms,
      faults: { vacuumDrop: vacuumDropFault },
      quality: 'ok',
    }
  }

  function step(dt = FIXED_SUBSTEP_SEC) {
    if (!Number.isFinite(dt) || dt <= 0) return buildFrame()
    let remaining = Math.min(dt, 3600)
    while (remaining >= FIXED_SUBSTEP_SEC - 1e-9) {
      stepSingle(FIXED_SUBSTEP_SEC)
      remaining -= FIXED_SUBSTEP_SEC
    }
    if (remaining > 1e-9) stepSingle(remaining)
    return buildFrame()
  }

  return {
    step,
    buildFrame,
    setStage,
    setSetpoint,
    setVacuumDropFault,
    reset,
  }
}

export function startMockPlcServer(port = Number(process.env.PLC_GATEWAY_PORT || 8765), tickMs = 250) {
  const engine = createMockPrecoatEngine()
  const wss = new WebSocketServer({ host: '127.0.0.1', port })

  const timer = setInterval(() => {
    const payload = engine.step(tickMs / 1000)
    const frame = JSON.stringify({ type: 'telemetry', payload })
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(frame)
    }
  }, tickMs)

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'telemetry', payload: engine.buildFrame() }))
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
      } else if (msg.type === 'set_stage' && typeof msg.stageId === 'string') {
        engine.setStage(msg.stageId)
        ws.send(JSON.stringify({ type: 'telemetry', payload: engine.buildFrame() }))
      } else if (msg.type === 'set_setpoint' && typeof msg.key === 'string') {
        engine.setSetpoint(msg.key, Number(msg.value))
        ws.send(JSON.stringify({ type: 'telemetry', payload: engine.buildFrame() }))
      } else if (msg.type === 'set_fault' && msg.fault === 'vacuum_drop') {
        engine.setVacuumDropFault(Boolean(msg.active))
        ws.send(JSON.stringify({ type: 'telemetry', payload: engine.buildFrame() }))
      } else if (msg.type === 'reset') {
        engine.reset()
        ws.send(JSON.stringify({ type: 'telemetry', payload: engine.buildFrame() }))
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
  console.log(`[mock-plc] Precoat Drum Filter PLC Gateway listening on ws://127.0.0.1:${port}`)
}
