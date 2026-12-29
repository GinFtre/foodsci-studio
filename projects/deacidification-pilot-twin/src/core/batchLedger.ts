import { PARAM_SCHEMA_MAP } from './paramSchema'
import type { BatchLedgerSnapshot } from './tags'

const DEFAULT_INITIAL_ACID_VALUE = 4.8 // mgKOH/g raw feedstock baseline
const THREE_PHASE_VOLTAGE_V = 380
const POWER_FACTOR = 0.85
const SQRT_3 = Math.sqrt(3)
export const BATCH_ENERGY_ESTIMATION_NOTE = '仿真估算（按 380V 三相 PF=0.85 由 SI-01I 实时折算）'
export const LAB_BENCHMARK_ISOLATION_NOTE = '离线滴定仅用于仪表偏差核对，严禁反向篡改仿真动力学参数或覆盖在线探头读数'

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function createInitialBatchLedgerSnapshot(
  initialLi04L = PARAM_SCHEMA_MAP['LI-04']?.default ?? 3.2,
  initialAcidValue = DEFAULT_INITIAL_ACID_VALUE,
  currentAcidValue = PARAM_SCHEMA_MAP['AI-01']?.default ?? 0.86,
  batchId = 'BATCH-100L-001',
): BatchLedgerSnapshot {
  const deacidificationRatePct =
    initialAcidValue > 0
      ? clamp(((initialAcidValue - currentAcidValue) / initialAcidValue) * 100, 0, 100)
      : 0

  return {
    batchId,
    elapsedSec: 0,
    initialAcidValue,
    currentAcidValue,
    deacidificationRatePct: Number(deacidificationRatePct.toFixed(2)),
    dehydratedWaterL: 0,
    estimatedEnergyKwh: 0,
    energyNote: BATCH_ENERGY_ESTIMATION_NOTE,
    lastLi04L: initialLi04L,
  }
}

/**
 * Batch Deacidification Accounting Ledger (R05).
 * Accumulates processing time, condensed dehydration water (LI-04 delta),
 * three-motor simulated electrical consumption (converted from SI-01I), and real-time deacidification rate.
 */
export class BatchLedger {
  private state: BatchLedgerSnapshot

  constructor(initial?: Partial<BatchLedgerSnapshot>) {
    this.state = {
      ...createInitialBatchLedgerSnapshot(),
      ...initial,
      energyNote: BATCH_ENERGY_ESTIMATION_NOTE,
    }
  }

  update(dt: number, tags: Record<string, number>): BatchLedgerSnapshot {
    if (!Number.isFinite(dt) || dt < 0) return this.getSnapshot()

    const li04 = Number.isFinite(tags['LI-04']) ? tags['LI-04'] : this.state.lastLi04L
    const si01I = Number.isFinite(tags['SI-01I']) ? Math.max(0, tags['SI-01I']) : 0
    const ai01 = Number.isFinite(tags['AI-01']) ? tags['AI-01'] : this.state.currentAcidValue

    this.state.elapsedSec += dt

    // Positive LI-04 increment accumulates condensed water removed in this batch
    if (li04 > this.state.lastLi04L) {
      this.state.dehydratedWaterL += li04 - this.state.lastLi04L
    }
    this.state.lastLi04L = li04

    // Three-phase 380 V, PF=0.85 simulated electrical power kW -> kWh
    const powerKw = (SQRT_3 * THREE_PHASE_VOLTAGE_V * si01I * POWER_FACTOR) / 1000
    this.state.estimatedEnergyKwh += powerKw * (dt / 3600)

    this.state.currentAcidValue = ai01
    this.state.deacidificationRatePct =
      this.state.initialAcidValue > 0
        ? clamp(((this.state.initialAcidValue - ai01) / this.state.initialAcidValue) * 100, 0, 100)
        : 0

    return this.getSnapshot()
  }

  getSnapshot(): BatchLedgerSnapshot {
    return {
      ...this.state,
      elapsedSec: Number(this.state.elapsedSec.toFixed(3)),
      currentAcidValue: Number(this.state.currentAcidValue.toFixed(4)),
      deacidificationRatePct: Number(this.state.deacidificationRatePct.toFixed(2)),
      dehydratedWaterL: Number(this.state.dehydratedWaterL.toFixed(4)),
      estimatedEnergyKwh: Number(this.state.estimatedEnergyKwh.toFixed(5)),
      lastLi04L: Number(this.state.lastLi04L.toFixed(4)),
    }
  }

  clone(): BatchLedger {
    return new BatchLedger({ ...this.state })
  }

  serialize(): BatchLedgerSnapshot {
    return { ...this.state }
  }

  deserialize(saved: BatchLedgerSnapshot): void {
    this.state = {
      batchId: typeof saved.batchId === 'string' && saved.batchId ? saved.batchId : 'BATCH-100L-001',
      elapsedSec: Number.isFinite(saved.elapsedSec) ? Math.max(0, saved.elapsedSec) : 0,
      initialAcidValue:
        Number.isFinite(saved.initialAcidValue) && saved.initialAcidValue > 0
          ? saved.initialAcidValue
          : DEFAULT_INITIAL_ACID_VALUE,
      currentAcidValue: Number.isFinite(saved.currentAcidValue) ? saved.currentAcidValue : 0.86,
      deacidificationRatePct: Number.isFinite(saved.deacidificationRatePct)
        ? clamp(saved.deacidificationRatePct, 0, 100)
        : 0,
      dehydratedWaterL: Number.isFinite(saved.dehydratedWaterL) ? Math.max(0, saved.dehydratedWaterL) : 0,
      estimatedEnergyKwh: Number.isFinite(saved.estimatedEnergyKwh)
        ? Math.max(0, saved.estimatedEnergyKwh)
        : 0,
      energyNote: BATCH_ENERGY_ESTIMATION_NOTE,
      lastLi04L: Number.isFinite(saved.lastLi04L) ? Math.max(0, saved.lastLi04L) : 3.2,
    }
  }

  reset(initialLi04L = PARAM_SCHEMA_MAP['LI-04']?.default ?? 3.2, initialAcidValue = DEFAULT_INITIAL_ACID_VALUE): void {
    this.state = createInitialBatchLedgerSnapshot(initialLi04L, initialAcidValue)
  }
}

export interface BatchDailyReportRow {
  simTimeSec: number
  acidValue: number
  temperature: number
  level: number
  vacuum: number
}

/** Export batch accounting daily report CSV with units and explicit simulation-estimation labels. */
export function exportBatchReportCsv(
  ledger: BatchLedgerSnapshot,
  samples: readonly BatchDailyReportRow[] = [],
  generatedAt = Date.now(),
): string {
  const lines: string[] = []
  lines.push('item,value,unit,note')
  lines.push(['batch_id', ledger.batchId, '', '100 L 酶法脱酸中试批次号'].map(escapeCsvCell).join(','))
  lines.push(['generated_at', new Date(generatedAt).toISOString(), 'ISO-8601', '报表导出时间'].map(escapeCsvCell).join(','))
  lines.push(['elapsed_time', ledger.elapsedSec.toFixed(1), 's', '批次累计运行时间'].map(escapeCsvCell).join(','))
  lines.push(['dehydrated_water', ledger.dehydratedWaterL.toFixed(3), 'L', '冷凝捕集累计脱水量（LI-04 增量核算）'].map(escapeCsvCell).join(','))
  lines.push(['estimated_energy', ledger.estimatedEnergyKwh.toFixed(4), 'kWh', ledger.energyNote].map(escapeCsvCell).join(','))
  lines.push(['initial_acid_value', ledger.initialAcidValue.toFixed(2), 'mgKOH/g', '毛油初始酸价基准'].map(escapeCsvCell).join(','))
  lines.push(['current_acid_value', ledger.currentAcidValue.toFixed(2), 'mgKOH/g', '当前在线酸价 AI-01'].map(escapeCsvCell).join(','))
  lines.push(['deacidification_rate', ledger.deacidificationRatePct.toFixed(2), '%', '实时脱酸率'].map(escapeCsvCell).join(','))

  if (samples.length > 0) {
    lines.push('')
    lines.push('sim_time_sec,AI-01_mgKOH_g,TIC-01_degC,LI-03_pct,PIC-01_kPa')
    for (const row of samples) {
      lines.push(
        [
          row.simTimeSec.toFixed(1),
          row.acidValue.toFixed(2),
          row.temperature.toFixed(1),
          row.level.toFixed(1),
          row.vacuum.toFixed(1),
        ]
          .map(escapeCsvCell)
          .join(','),
      )
    }
  }

  return `\uFEFF${lines.join('\r\n')}`
}

// ==================== Offline Lab Titration CSV Parser & Deviation Benchmarking ====================

export interface LabTitrationPoint {
  readonly lineNumber: number
  readonly timestampSec: number
  readonly labAcidValue: number
  readonly note: string
}

export interface LabCsvValidationError {
  readonly lineNumber: number
  readonly message: string
}

export interface LabCsvParseResult {
  readonly ok: boolean
  readonly records: readonly LabTitrationPoint[]
  readonly errors: readonly LabCsvValidationError[]
}

export interface OnlineAcidSample {
  readonly simTimeSec: number
  readonly acidValue: number
}

export interface LabDeviationPoint {
  readonly lineNumber: number
  readonly timestampSec: number
  readonly labAcidValue: number
  readonly onlineAcidValue: number
  readonly signedDeviation: number
  readonly absDeviation: number
  readonly note: string
}

export interface LabDeviationSummary {
  readonly points: readonly LabDeviationPoint[]
  readonly matchedCount: number
  readonly meanAbsDeviation: number
  readonly maxAbsDeviation: number
  readonly meanSignedDeviation: number
  readonly note: string
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

/**
 * Parse and strictly validate offline lab titration CSV:
 *   Required header columns: `timestamp_sec`, `lab_acid_value_mgkoh_g` (optional `note`).
 *   Validates every row with exact 1-based line numbers against AI-01 allowed range [0, 25] mgKOH/g.
 *   Pure function: NEVER touches simulator parameters or online readings.
 */
export function parseOfflineTitrationCsv(csvText: string): LabCsvParseResult {
  const cleaned = csvText.replace(/^\uFEFF/, '')
  const rawLines = cleaned.split(/\r?\n/)

  // Find first non-empty line as header
  let headerIdx = -1
  for (let i = 0; i < rawLines.length; i++) {
    if (rawLines[i].trim().length > 0) {
      headerIdx = i
      break
    }
  }

  if (headerIdx === -1) {
    return {
      ok: false,
      records: [],
      errors: [{ lineNumber: 1, message: '第 1 行：CSV 文件为空，缺少标准表头（timestamp_sec,lab_acid_value_mgkoh_g,note）' }],
    }
  }

  const headerLineNumber = headerIdx + 1
  const headerCells = splitCsvLine(rawLines[headerIdx]).map((c) => c.toLowerCase())
  const tsCol = headerCells.indexOf('timestamp_sec')
  const acidCol = headerCells.indexOf('lab_acid_value_mgkoh_g')
  const noteCol = headerCells.indexOf('note')

  const missingCols: string[] = []
  if (tsCol === -1) missingCols.push('timestamp_sec')
  if (acidCol === -1) missingCols.push('lab_acid_value_mgkoh_g')

  if (missingCols.length > 0) {
    return {
      ok: false,
      records: [],
      errors: [
        {
          lineNumber: headerLineNumber,
          message: `第 ${headerLineNumber} 行：表头缺少必需列 ${missingCols.join(', ')}（标准格式：timestamp_sec,lab_acid_value_mgkoh_g,note）`,
        },
      ],
    }
  }

  const aiSchema = PARAM_SCHEMA_MAP['AI-01']
  const acidMin = aiSchema ? aiSchema.allowed[0] : 0
  const acidMax = aiSchema ? aiSchema.allowed[1] : 25

  const records: LabTitrationPoint[] = []
  const errors: LabCsvValidationError[] = []

  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const raw = rawLines[i]
    if (raw.trim().length === 0) continue

    const lineNumber = i + 1
    const cells = splitCsvLine(raw)

    const tsRaw = cells[tsCol] ?? ''
    const acidRaw = cells[acidCol] ?? ''
    const note = noteCol >= 0 ? (cells[noteCol] ?? '') : ''

    if (tsRaw === '' || acidRaw === '') {
      errors.push({
        lineNumber,
        message: `第 ${lineNumber} 行：缺少 timestamp_sec 或 lab_acid_value_mgkoh_g 数值`,
      })
      continue
    }

    const timestampSec = Number(tsRaw)
    const labAcidValue = Number(acidRaw)

    let rowValid = true
    if (!Number.isFinite(timestampSec) || timestampSec < 0 || timestampSec > 604800) {
      errors.push({
        lineNumber,
        message: `第 ${lineNumber} 行：timestamp_sec 非法（"${tsRaw}"），必须为 [0, 604800] 内的非负秒数`,
      })
      rowValid = false
    }

    if (!Number.isFinite(labAcidValue) || labAcidValue < acidMin || labAcidValue > acidMax) {
      errors.push({
        lineNumber,
        message: `第 ${lineNumber} 行：lab_acid_value_mgkoh_g 超出允许量程 [${acidMin}, ${acidMax}] mgKOH/g（当前值："${acidRaw}"）`,
      })
      rowValid = false
    }

    if (rowValid) {
      records.push(
        Object.freeze({
          lineNumber,
          timestampSec,
          labAcidValue,
          note,
        }),
      )
    }
  }

  if (errors.length > 0) {
    return { ok: false, records: [], errors }
  }

  if (records.length === 0) {
    return {
      ok: false,
      records: [],
      errors: [{ lineNumber: headerLineNumber + 1, message: `第 ${headerLineNumber + 1} 行：CSV 仅有表头，未包含任何化验数据行` }],
    }
  }

  records.sort((a, b) => a.timestampSec - b.timestampSec)
  return { ok: true, records, errors: [] }
}

/**
 * Pure deviation calculator between offline lab titration points and online AI-01 trend samples.
 * Strictly read-only: never alters simulator parameters or online series.
 */
export function calculateLabDeviations(
  labPoints: readonly LabTitrationPoint[],
  onlineSeries: readonly OnlineAcidSample[],
): LabDeviationSummary {
  if (labPoints.length === 0 || onlineSeries.length === 0) {
    return {
      points: [],
      matchedCount: 0,
      meanAbsDeviation: 0,
      maxAbsDeviation: 0,
      meanSignedDeviation: 0,
      note: LAB_BENCHMARK_ISOLATION_NOTE,
    }
  }

  const sortedOnline = [...onlineSeries].sort((a, b) => a.simTimeSec - b.simTimeSec)
  const points: LabDeviationPoint[] = []

  let sumAbs = 0
  let sumSigned = 0
  let maxAbs = 0

  for (const lab of labPoints) {
    // Linearly interpolate between nearest bounding online points (or clamp to nearest edge)
    let onlineVal = sortedOnline[0].acidValue
    if (lab.timestampSec <= sortedOnline[0].simTimeSec) {
      onlineVal = sortedOnline[0].acidValue
    } else if (lab.timestampSec >= sortedOnline[sortedOnline.length - 1].simTimeSec) {
      onlineVal = sortedOnline[sortedOnline.length - 1].acidValue
    } else {
      for (let i = 0; i < sortedOnline.length - 1; i++) {
        const p0 = sortedOnline[i]
        const p1 = sortedOnline[i + 1]
        if (lab.timestampSec >= p0.simTimeSec && lab.timestampSec <= p1.simTimeSec) {
          const span = p1.simTimeSec - p0.simTimeSec
          const alpha = span > 0 ? (lab.timestampSec - p0.simTimeSec) / span : 0
          onlineVal = p0.acidValue + (p1.acidValue - p0.acidValue) * alpha
          break
        }
      }
    }

    const signedDeviation = lab.labAcidValue - onlineVal
    const absDeviation = Math.abs(signedDeviation)
    sumAbs += absDeviation
    sumSigned += signedDeviation
    if (absDeviation > maxAbs) maxAbs = absDeviation

    points.push(
      Object.freeze({
        lineNumber: lab.lineNumber,
        timestampSec: lab.timestampSec,
        labAcidValue: Number(lab.labAcidValue.toFixed(3)),
        onlineAcidValue: Number(onlineVal.toFixed(3)),
        signedDeviation: Number(signedDeviation.toFixed(3)),
        absDeviation: Number(absDeviation.toFixed(3)),
        note: lab.note,
      }),
    )
  }

  const matchedCount = points.length
  return {
    points,
    matchedCount,
    meanAbsDeviation: Number((sumAbs / matchedCount).toFixed(3)),
    maxAbsDeviation: Number(maxAbs.toFixed(3)),
    meanSignedDeviation: Number((sumSigned / matchedCount).toFixed(3)),
    note: LAB_BENCHMARK_ISOLATION_NOTE,
  }
}
