import { createInitialBatchLedgerSnapshot } from './batchLedger'
import { SIM_SCHEMA_VERSION, type SimulatorSerializedState } from './dataSource/LocalSimulator'
import { createDefaultControls, createDefaultTags } from './paramSchema'

export const SNAPSHOT_SCHEMA_VERSION = SIM_SCHEMA_VERSION
export const AUTOSAVE_STORAGE_KEY = 'reactor-twin:autosave:v1'
export const CUSTOM_SNAPSHOTS_STORAGE_KEY = 'reactor-twin:custom-snapshots:v1'
export const WRITER_LOCK_STORAGE_KEY = 'reactor-twin:writer-lock:v1'

export interface SavedPlantSnapshot {
  schemaVersion: number
  id: string
  name: string
  description: string
  kind: 'preset' | 'custom' | 'autosave'
  createdAt: number
  simulatorState: SimulatorSerializedState
}

export interface SnapshotLoadResult {
  ok: boolean
  snapshot?: SavedPlantSnapshot
  incompatibleVersion?: boolean
  foundVersion?: unknown
  expectedVersion: number
  warning?: string
  error?: string
}

export interface CustomSnapshotsListResult {
  snapshots: SavedPlantSnapshot[]
  warnings: string[]
}

interface WriterLockRecord {
  tabId: string
  updatedAt: number
  expiresAt: number
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    return null
  }
  return null
}

function deepCloneSnapshot(snap: SavedPlantSnapshot): SavedPlantSnapshot {
  return {
    ...snap,
    simulatorState: {
      ...snap.simulatorState,
      controls: { ...snap.simulatorState.controls },
      tags: { ...snap.simulatorState.tags },
      activeRamps: snap.simulatorState.activeRamps.map((r) => ({ ...r })),
      batchLedger: { ...snap.simulatorState.batchLedger },
    },
  }
}

function makePresetSnapshot(
  id: string,
  name: string,
  description: string,
  overrides: {
    simTimeSec: number
    dryRunTripped?: boolean
    controls?: Partial<SimulatorSerializedState['controls']>
    tags?: Record<string, number>
    dehydratedWaterL?: number
    estimatedEnergyKwh?: number
  },
): SavedPlantSnapshot {
  const controls = { ...createDefaultControls(), ...(overrides.controls ?? {}) }
  const tags = { ...createDefaultTags(), ...(overrides.tags ?? {}) }
  const ledger = createInitialBatchLedgerSnapshot(tags['LI-04'], 4.8, tags['AI-01'])
  ledger.elapsedSec = overrides.simTimeSec
  ledger.dehydratedWaterL = overrides.dehydratedWaterL ?? Number((overrides.simTimeSec * 0.015).toFixed(3))
  ledger.estimatedEnergyKwh = overrides.estimatedEnergyKwh ?? Number((overrides.simTimeSec * 0.0016).toFixed(4))

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id,
    name,
    description,
    kind: 'preset',
    createdAt: 1735689600000,
    simulatorState: {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      savedAt: 1735689600000,
      simTimeSec: overrides.simTimeSec,
      speed: 1,
      paused: false,
      activeFault: 'NONE',
      dryRunTripped: overrides.dryRunTripped ?? false,
      controls,
      tags,
      activeRamps: [],
      batchLedger: ledger,
    },
  }
}

/**
 * 3 built-in named operating condition presets (R05):
 * 1. 「稳态最优脱酸」
 * 2. 「干转联锁临界」
 * 3. 「超温泄压前夕」
 */
export const PRESET_SNAPSHOTS: readonly SavedPlantSnapshot[] = Object.freeze([
  makePresetSnapshot(
    'preset-optimal-steady',
    '稳态最优脱酸',
    '默认最佳工艺设定，釜温 62 °C、真空 -84 kPa、均质 2200 rpm，在线酸价稳定 <= 0.9 mgKOH/g',
    {
      simTimeSec: 180,
      controls: {
        SP_FEED_VALVE: 55,
        SP_AGITATOR_RPM: 140,
        SP_HOMOGENIZER_RPM: 2200,
        SP_REACTOR_TEMP: 62,
        SP_VACUUM_KPA: -84,
        SP_DISCHARGE_VALVE: 50,
        SP_RECYCLE_ENZYME: 1,
        SP_OFFSPEC_RETURN: 0,
      },
      tags: {
        'LI-03': 66.8,
        'TIC-01': 62.0,
        'PIC-01': -84.0,
        'PI-01': -82.5,
        'PSV-01': 0,
        'SI-01': 2200,
        'SI-01A': 140,
        'SI-01I': 10.4,
        'AI-01': 0.88,
        'MI-01': 0.34,
        'LI-04': 6.4,
      },
      dehydratedWaterL: 3.2,
      estimatedEnergyKwh: 0.29,
    },
  ),
  makePresetSnapshot(
    'preset-dryrun-critical',
    '干转联锁临界',
    '釜内液位 LI-03 位于 26.2% 临界边缘（<25% 即触发防干转联锁停均质），供料阀偏小、出料阀偏大',
    {
      simTimeSec: 240,
      dryRunTripped: false,
      controls: {
        SP_FEED_VALVE: 15,
        SP_AGITATOR_RPM: 140,
        SP_HOMOGENIZER_RPM: 2200,
        SP_REACTOR_TEMP: 62,
        SP_VACUUM_KPA: -84,
        SP_DISCHARGE_VALVE: 80,
        SP_RECYCLE_ENZYME: 0,
        SP_OFFSPEC_RETURN: 0,
      },
      tags: {
        'LI-03': 26.2,
        'TIC-01': 62.3,
        'PIC-01': -82.5,
        'PI-01': -81.0,
        'PSV-01': 0,
        'SI-01': 2200,
        'SI-01A': 140,
        'SI-01I': 10.4,
        'AI-01': 0.96,
        'MI-01': 0.38,
        'LI-04': 7.8,
      },
      dehydratedWaterL: 4.6,
      estimatedEnergyKwh: 0.39,
    },
  ),
  makePresetSnapshot(
    'preset-overheat-psv-brink',
    '超温泄压前夕',
    '釜温 76.8 °C 临近 78 °C 酶失活阈值，釜压 27.5 kPa 临近 30 kPa PSV-01 泄压动作边界',
    {
      simTimeSec: 300,
      dryRunTripped: false,
      controls: {
        SP_FEED_VALVE: 55,
        SP_AGITATOR_RPM: 160,
        SP_HOMOGENIZER_RPM: 2200,
        SP_REACTOR_TEMP: 85,
        SP_VACUUM_KPA: -10,
        SP_DISCHARGE_VALVE: 45,
        SP_RECYCLE_ENZYME: 1,
        SP_OFFSPEC_RETURN: 0,
      },
      tags: {
        'LI-03': 64.5,
        'TIC-01': 76.8,
        'PIC-01': 24.5,
        'PI-01': 27.5,
        'PSV-01': 0,
        'SI-01': 2200,
        'SI-01A': 160,
        'SI-01I': 10.6,
        'AI-01': 1.85,
        'AI-02': 5.2,
        'MI-01': 1.08,
        'LI-04': 9.1,
      },
      dehydratedWaterL: 5.9,
      estimatedEnergyKwh: 0.5,
    },
  ),
])

export function listPresetSnapshots(): SavedPlantSnapshot[] {
  return PRESET_SNAPSHOTS.map(deepCloneSnapshot)
}

export function getPresetSnapshot(idOrName: string): SavedPlantSnapshot | null {
  const found = PRESET_SNAPSHOTS.find((p) => p.id === idOrName || p.name === idOrName)
  return found ? deepCloneSnapshot(found) : null
}

/**
 * Validate a parsed snapshot payload with strict schemaVersion check and graceful degradation warning.
 */
export function validateSnapshotPayload(raw: unknown): SnapshotLoadResult {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      expectedVersion: SNAPSHOT_SCHEMA_VERSION,
      warning: '快照数据为空或格式损坏，已安全回退至默认初态。',
      error: 'Invalid snapshot payload',
    }
  }

  const candidate = raw as Partial<SavedPlantSnapshot>
  if (candidate.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    return {
      ok: false,
      incompatibleVersion: true,
      foundVersion: candidate.schemaVersion,
      expectedVersion: SNAPSHOT_SCHEMA_VERSION,
      warning: `检测到不兼容的存档 schemaVersion（当前为 "${String(candidate.schemaVersion)}"，受支持版本为 v${SNAPSHOT_SCHEMA_VERSION}），已安全回退至默认初态，请重新保存快照或执行版本迁移。`,
      error: `Incompatible snapshot schemaVersion: ${String(candidate.schemaVersion)}`,
    }
  }

  const sim = candidate.simulatorState as Partial<SimulatorSerializedState> | undefined
  if (!sim || typeof sim !== 'object' || sim.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    return {
      ok: false,
      incompatibleVersion: true,
      foundVersion: sim?.schemaVersion,
      expectedVersion: SNAPSHOT_SCHEMA_VERSION,
      warning: `检测到不兼容的仿真内核存档版本（期望 v${SNAPSHOT_SCHEMA_VERSION}），已安全回退至默认初态。`,
      error: 'Incompatible simulatorState schemaVersion',
    }
  }

  if (!sim.controls || !sim.tags || typeof sim.simTimeSec !== 'number') {
    return {
      ok: false,
      expectedVersion: SNAPSHOT_SCHEMA_VERSION,
      warning: '快照缺少关键控制设定或测点状态字段，已安全回退至默认初态。',
      error: 'Missing controls/tags/simTimeSec fields',
    }
  }

  const normalized: SavedPlantSnapshot = deepCloneSnapshot({
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id: typeof candidate.id === 'string' && candidate.id ? candidate.id : `snap-${Date.now()}`,
    name: typeof candidate.name === 'string' && candidate.name ? candidate.name : '未命名工况快照',
    description: typeof candidate.description === 'string' ? candidate.description : '',
    kind: candidate.kind === 'preset' || candidate.kind === 'autosave' ? candidate.kind : 'custom',
    createdAt: typeof candidate.createdAt === 'number' ? candidate.createdAt : Date.now(),
    simulatorState: {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      savedAt: typeof sim.savedAt === 'number' ? sim.savedAt : Date.now(),
      simTimeSec: sim.simTimeSec,
      speed: sim.speed === 1 || sim.speed === 5 || sim.speed === 20 ? sim.speed : 1,
      paused: Boolean(sim.paused),
      activeFault: sim.activeFault ?? 'NONE',
      dryRunTripped: Boolean(sim.dryRunTripped),
      controls: sim.controls,
      tags: sim.tags,
      activeRamps: Array.isArray(sim.activeRamps) ? sim.activeRamps : [],
      batchLedger: sim.batchLedger ?? createInitialBatchLedgerSnapshot(sim.tags['LI-04']),
    },
  })

  return {
    ok: true,
    snapshot: normalized,
    expectedVersion: SNAPSHOT_SCHEMA_VERSION,
  }
}

export function exportSnapshotJson(snapshot: SavedPlantSnapshot): string {
  return JSON.stringify(snapshot, null, 2)
}

export function parseSnapshotJson(jsonText: string): SnapshotLoadResult {
  try {
    const parsed = JSON.parse(jsonText) as unknown
    return validateSnapshotPayload(parsed)
  } catch (err) {
    return {
      ok: false,
      expectedVersion: SNAPSHOT_SCHEMA_VERSION,
      warning: '快照 JSON 语法解析失败，已拒绝加载并保持当前安全运行状态。',
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/**
 * Cross-tab single-writer lock over localStorage lease heartbeats (R05).
 * Prevents multiple open browser tabs from clobbering each other's autosave state.
 */
export class CrossTabWriterLock {
  private readonly tabId: string
  private readonly storage: Storage | null
  private readonly lockKey: string
  private readonly leaseMs: number
  private renewTimer: ReturnType<typeof setInterval> | null = null
  private owned = false
  private beforeUnloadHandler: (() => void) | null = null

  constructor(options?: { storage?: Storage | null; lockKey?: string; leaseMs?: number; tabId?: string }) {
    this.storage = options?.storage !== undefined ? options.storage : getDefaultStorage()
    this.lockKey = options?.lockKey ?? WRITER_LOCK_STORAGE_KEY
    this.leaseMs = options?.leaseMs ?? 6000
    this.tabId =
      options?.tabId ?? `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  }

  getTabId(): string {
    return this.tabId
  }

  private readLock(): WriterLockRecord | null {
    if (!this.storage) return null
    try {
      const raw = this.storage.getItem(this.lockKey)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<WriterLockRecord>
      if (typeof parsed.tabId === 'string' && typeof parsed.expiresAt === 'number') {
        return {
          tabId: parsed.tabId,
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
          expiresAt: parsed.expiresAt,
        }
      }
      return null
    } catch {
      return null
    }
  }

  acquire(now = Date.now()): boolean {
    if (!this.storage) {
      this.owned = true
      return true
    }
    const existing = this.readLock()
    if (existing && existing.tabId !== this.tabId && existing.expiresAt > now) {
      this.owned = false
      return false
    }

    const record: WriterLockRecord = {
      tabId: this.tabId,
      updatedAt: now,
      expiresAt: now + this.leaseMs,
    }
    try {
      this.storage.setItem(this.lockKey, JSON.stringify(record))
      // Re-read to confirm no simultaneous race overwrote our tabId
      const confirmed = this.readLock()
      this.owned = confirmed?.tabId === this.tabId
      if (this.owned) {
        this.startHeartbeat()
      }
      return this.owned
    } catch {
      this.owned = false
      return false
    }
  }

  renew(now = Date.now()): boolean {
    if (!this.storage) return this.owned
    const existing = this.readLock()
    if (existing && existing.tabId !== this.tabId && existing.expiresAt > now) {
      this.owned = false
      this.stopHeartbeat()
      return false
    }
    try {
      const record: WriterLockRecord = {
        tabId: this.tabId,
        updatedAt: now,
        expiresAt: now + this.leaseMs,
      }
      this.storage.setItem(this.lockKey, JSON.stringify(record))
      this.owned = true
      return true
    } catch {
      this.owned = false
      return false
    }
  }

  isOwner(now = Date.now()): boolean {
    if (!this.storage) return this.owned
    const existing = this.readLock()
    if (!existing) return false
    this.owned = existing.tabId === this.tabId && existing.expiresAt > now
    return this.owned
  }

  release(): void {
    this.stopHeartbeat()
    if (this.storage) {
      const existing = this.readLock()
      if (existing?.tabId === this.tabId) {
        try {
          this.storage.removeItem(this.lockKey)
        } catch {
          // ignore storage removal errors
        }
      }
    }
    this.owned = false
  }

  private startHeartbeat(): void {
    if (this.renewTimer) return
    const intervalMs = Math.max(500, Math.floor(this.leaseMs / 3))
    this.renewTimer = setInterval(() => {
      this.renew()
    }, intervalMs)
    if (typeof window !== 'undefined' && !this.beforeUnloadHandler) {
      this.beforeUnloadHandler = () => this.release()
      window.addEventListener('beforeunload', this.beforeUnloadHandler)
    }
  }

  private stopHeartbeat(): void {
    if (this.renewTimer) {
      clearInterval(this.renewTimer)
      this.renewTimer = null
    }
    if (typeof window !== 'undefined' && this.beforeUnloadHandler) {
      window.removeEventListener('beforeunload', this.beforeUnloadHandler)
      this.beforeUnloadHandler = null
    }
  }
}

export function saveAutosaveSnapshot(
  state: SimulatorSerializedState,
  options?: { storage?: Storage | null; lock?: CrossTabWriterLock },
): boolean {
  const storage = options?.storage !== undefined ? options.storage : getDefaultStorage()
  if (!storage) return false
  if (options?.lock && !options.lock.isOwner() && !options.lock.acquire()) {
    return false
  }

  const payload: SavedPlantSnapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id: 'autosave-latest',
    name: '自动断点续算存档',
    description: `自动保存于 simTime=${state.simTimeSec.toFixed(1)}s`,
    kind: 'autosave',
    createdAt: Date.now(),
    simulatorState: state,
  }

  try {
    storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function loadAutosaveSnapshot(storageArg?: Storage | null): SnapshotLoadResult {
  const storage = storageArg !== undefined ? storageArg : getDefaultStorage()
  if (!storage) {
    return { ok: false, expectedVersion: SNAPSHOT_SCHEMA_VERSION }
  }
  const raw = storage.getItem(AUTOSAVE_STORAGE_KEY)
  if (!raw) {
    return { ok: false, expectedVersion: SNAPSHOT_SCHEMA_VERSION }
  }
  return parseSnapshotJson(raw)
}

export function clearAutosaveSnapshot(storageArg?: Storage | null): void {
  const storage = storageArg !== undefined ? storageArg : getDefaultStorage()
  try {
    storage?.removeItem(AUTOSAVE_STORAGE_KEY)
  } catch {
    // ignore
  }
}

export function listCustomSnapshots(storageArg?: Storage | null): CustomSnapshotsListResult {
  const storage = storageArg !== undefined ? storageArg : getDefaultStorage()
  if (!storage) return { snapshots: [], warnings: [] }

  const raw = storage.getItem(CUSTOM_SNAPSHOTS_STORAGE_KEY)
  if (!raw) return { snapshots: [], warnings: [] }

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      return {
        snapshots: [],
        warnings: ['自定义工况存档列表格式异常，已安全跳过损坏条目。'],
      }
    }

    const snapshots: SavedPlantSnapshot[] = []
    const warnings: string[] = []

    for (const item of parsed) {
      const checked = validateSnapshotPayload(item)
      if (checked.ok && checked.snapshot) {
        snapshots.push(checked.snapshot)
      } else if (checked.warning) {
        warnings.push(checked.warning)
      }
    }

    snapshots.sort((a, b) => b.createdAt - a.createdAt)
    return { snapshots, warnings }
  } catch {
    return {
      snapshots: [],
      warnings: ['自定义工况存档 JSON 损坏，已安全忽略。'],
    }
  }
}

export function saveCustomSnapshot(
  name: string,
  state: SimulatorSerializedState,
  description = '',
  storageArg?: Storage | null,
): SavedPlantSnapshot {
  const storage = storageArg !== undefined ? storageArg : getDefaultStorage()
  const now = Date.now()
  const entry: SavedPlantSnapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id: `custom-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || `自定义工况 ${new Date(now).toLocaleTimeString()}`,
    description: description.trim() || `保存于仿真时刻 t = ${state.simTimeSec.toFixed(1)} s`,
    kind: 'custom',
    createdAt: now,
    simulatorState: state,
  }

  if (storage) {
    const existing = listCustomSnapshots(storage).snapshots
    const next = [entry, ...existing].slice(0, 30)
    try {
      storage.setItem(CUSTOM_SNAPSHOTS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore quota error
    }
  }

  return deepCloneSnapshot(entry)
}

export function deleteCustomSnapshot(id: string, storageArg?: Storage | null): boolean {
  const storage = storageArg !== undefined ? storageArg : getDefaultStorage()
  if (!storage) return false
  const existing = listCustomSnapshots(storage).snapshots
  const filtered = existing.filter((s) => s.id !== id)
  if (filtered.length === existing.length) return false
  try {
    storage.setItem(CUSTOM_SNAPSHOTS_STORAGE_KEY, JSON.stringify(filtered))
    return true
  } catch {
    return false
  }
}
