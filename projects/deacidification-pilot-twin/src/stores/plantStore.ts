import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { AlarmTracker, type AlarmCounts, type TrackedAlarm } from '@/core/alarmTracker'
import { AuditLog, type AuditLogEntry } from '@/core/auditLog'
import {
  calculateLabDeviations,
  exportBatchReportCsv,
  parseOfflineTitrationCsv,
  type LabCsvValidationError,
  type LabDeviationSummary,
  type LabTitrationPoint,
} from '@/core/batchLedger'
import type {
  ConnectionStatus,
  ControlWriteOptions,
  DataSourceMode,
  PlantDataSource,
  SimSpeed,
} from '@/core/dataSource/DataSource'
import {
  LocalSimulator,
  type SimulatorSerializedState,
  type WhatIfPreviewResult,
} from '@/core/dataSource/LocalSimulator'
import { WebSocketSource, type WebSocketDiagnostics } from '@/core/dataSource/WebSocketSource'
import {
  CONTROL_PARAM_LIST,
  createDefaultControls,
  validateControlDraft,
  type DraftValidationSummary,
} from '@/core/paramSchema'
import {
  CrossTabWriterLock,
  deleteCustomSnapshot,
  exportSnapshotJson,
  listCustomSnapshots,
  listPresetSnapshots,
  loadAutosaveSnapshot,
  parseSnapshotJson,
  saveAutosaveSnapshot,
  saveCustomSnapshot,
  type SavedPlantSnapshot,
} from '@/core/snapshotStorage'
import {
  EQUIPMENT_LIST,
  TAG_DEFINITIONS,
  type ControlSetpoints,
  type ControlTagId,
  type EquipmentId,
  type FaultType,
  type PlantSnapshot,
} from '@/core/tags'
import {
  cloneLayerVisibility,
  createDefaultLayerVisibility,
  type CameraPose,
  type CameraPresetKey,
  type FlowHighlightMode,
  type FlowKey,
  type LayerVisibilityState,
  type LiquidDisplayMode,
  type ModelLoadState,
  type PickedSubpart,
  type ScenePerfStats,
  type SemanticLayerKey,
  type ThemeMode,
  type ViewMode,
  type WebGLContextState,
} from '@/scene/types'

export type UiMode = 'operate' | 'showcase' | 'debug'

export interface HistoryPoint {
  simTimeSec: number
  timeLabel: string
  acidValue: number
  temperature: number
  level: number
  vacuum: number
}

export interface PendingPlcChange {
  tagId: ControlTagId
  label: string
  plcAddress: string
  unit: string
  oldValue: number
  newValue: number
}

export interface PendingPlcAction {
  kind: 'control_batch' | 'fault_inject' | 'plant_reset'
  changes?: PendingPlcChange[]
  draftControls?: ControlSetpoints
  rampDurationSec?: number
  fault?: FaultType
  risks: string[]
  summary: string
}

export interface PreviewModalState {
  open: boolean
  mode: 'whatif' | 'plc_confirm'
  whatIfResult: WhatIfPreviewResult | null
  pendingPlcAction: PendingPlcAction | null
  draftControls: ControlSetpoints | null
  rampDurationSec: number
}

export interface ViewStateFrame {
  kind: Exclude<ViewMode, 'overview'>
  prevViewMode: ViewMode
  prevExplodeAmount: number
  prevLayers: LayerVisibilityState
  prevPreset: CameraPresetKey
  prevCameraPose: CameraPose | null
  prevSelectedEquipmentId: EquipmentId | null
}

export interface EscPopResult {
  action:
    | 'closed-modal'
    | 'exited-playback'
    | 'stopped-tour'
    | 'popped-mode'
    | 'cleared-part'
    | 'cleared-equipment'
    | 'reset-overview'
    | 'noop'
  restorePreset?: CameraPresetKey
  restorePose?: CameraPose | null
}

export interface EquipmentTopology {
  upstream: EquipmentId[]
  downstream: EquipmentId[]
  relatedFlows: FlowKey[]
}

/** 100 L 中试装置设备上下游拓扑与流道关联（与 contracts/ports.json 严格一致） */
export const EQUIPMENT_TOPOLOGY: Record<EquipmentId, EquipmentTopology> = {
  RAW_OIL_TANK: {
    upstream: [],
    downstream: ['REACTOR_100L'],
    relatedFlows: ['feedOil'],
  },
  PREMIX_TANK: {
    upstream: [],
    downstream: ['REACTOR_100L'],
    relatedFlows: ['feedOil'],
  },
  VACUUM_CONDENSER: {
    upstream: ['REACTOR_100L'],
    downstream: [],
    relatedFlows: ['vacuumExhaust'],
  },
  REACTOR_100L: {
    upstream: ['RAW_OIL_TANK', 'PREMIX_TANK', 'RECOVERY_TANK'],
    downstream: ['VACUUM_CONDENSER', 'SETTLER_1'],
    relatedFlows: ['feedOil', 'vacuumExhaust', 'reactorOut', 'enzymeRecycle'],
  },
  SETTLER_1: {
    upstream: ['REACTOR_100L', 'FINISHED_TANK'],
    downstream: ['SETTLER_2', 'RECOVERY_TANK'],
    relatedFlows: ['reactorOut', 'stage1Oil', 'enzymeCollect', 'offspecReturn'],
  },
  SETTLER_2: {
    upstream: ['SETTLER_1'],
    downstream: ['FINISHED_TANK', 'RECOVERY_TANK'],
    relatedFlows: ['stage1Oil', 'stage2Oil', 'enzymeCollect'],
  },
  RECOVERY_TANK: {
    upstream: ['SETTLER_1', 'SETTLER_2'],
    downstream: ['REACTOR_100L'],
    relatedFlows: ['enzymeCollect', 'enzymeRecycle'],
  },
  FINISHED_TANK: {
    upstream: ['SETTLER_2'],
    downstream: ['SETTLER_1'],
    relatedFlows: ['stage2Oil', 'finishedFill', 'offspecReturn'],
  },
}

function applyDocumentTheme(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = mode
  }
}

function formatSimTime(secRaw: number): string {
  const sec = Math.max(0, Math.floor(secRaw))
  const mm = String(Math.floor(sec / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

function cloneCompactSnapshot(snap: PlantSnapshot): PlantSnapshot {
  return {
    timestamp: snap.timestamp,
    simTimeSec: snap.simTimeSec,
    tags: { ...snap.tags },
    controls: { ...snap.controls },
    effectiveControls: { ...snap.effectiveControls },
    tagQuality: snap.tagQuality,
    flows: { ...snap.flows },
    alarms: snap.alarms.map((a) => ({ ...a })),
    interlocks: { ...snap.interlocks },
    activeFault: snap.activeFault,
    activeRamps: snap.activeRamps.map((r) => ({ ...r })),
    batchLedger: { ...snap.batchLedger },
  }
}

const MAX_PLAYBACK_FRAMES = 1800
const AUTOSAVE_INTERVAL_MS = 2500

export const usePlantStore = defineStore('plant', () => {
  // 实时最新帧与 1800 点紧凑历史缓冲（支持只读回放）
  const liveSnapshot = shallowRef<PlantSnapshot | null>(null)
  const playbackBuffer = shallowRef<PlantSnapshot[]>([])
  const playbackIndex = ref<number | null>(null)
  const playbackOpen = ref(false)
  const history = ref<HistoryPoint[]>([])

  // 对外统一只读快照：回放态返回对应历史帧（驱动 3D 与曲线复盘），实时态返回最新帧
  const isPlaybackActive = computed(
    () =>
      playbackIndex.value !== null &&
      playbackIndex.value >= 0 &&
      playbackIndex.value < playbackBuffer.value.length,
  )

  const snapshot = computed<PlantSnapshot | null>(() => {
    if (isPlaybackActive.value && playbackIndex.value !== null) {
      return playbackBuffer.value[playbackIndex.value] ?? liveSnapshot.value
    }
    return liveSnapshot.value
  })

  // 界面呈现模式（运行 Operate / 展示 Showcase / 调试 Debug），切模式严禁重置仿真
  const uiMode = ref<UiMode>('showcase')
  const themeMode = ref<ThemeMode>('dark')
  const tourActive = ref(false)
  const showLeftPanel = ref(false)
  const showRightPanel = ref(false)
  const pfdExpanded = ref(false)
  const selectedEquipmentId = ref<EquipmentId | null>(null)
  const hoveredEquipmentId = ref<EquipmentId | null>(null)
  const activePreset = ref<CameraPresetKey>('overview')

  // R03 四态视图、爆炸拆解、6 类语义图层、管网流向高亮、穿透子部件与状态栈
  const viewMode = ref<ViewMode>('overview')
  const explodeAmount = ref(0)
  const layers = ref<LayerVisibilityState>(createDefaultLayerVisibility())
  const flowHighlightMode = ref<FlowHighlightMode>('selected')
  const selectedFlowKey = ref<FlowKey | null>(null)
  const selectedPart = ref<PickedSubpart | null>(null)
  const viewStateStack = ref<ViewStateFrame[]>([])
  const modelLoadState = ref<ModelLoadState>({
    source: 'loading',
    url: './models/reactor_pilot_100l.glb',
  })

  // R06 渲染性能与 WebGL 上下文健康态（供调试模式展示）
  const perfStats = ref<ScenePerfStats>({
    fps: 60,
    frameMs: 16.7,
    drawCalls: 0,
    triangles: 0,
    jsHeapMb: null,
    degradeLevel: 0,
  })
  const webglContextState = ref<WebGLContextState>({ lost: false })

  // R04 仿真时钟控制（暂停/单步/倍速 1x|5x|20x）与预演/PLC 二次确认浮层
  const simPaused = ref(false)
  const simSpeed = ref<SimSpeed>(1)
  const previewModal = ref<PreviewModalState>({
    open: false,
    mode: 'whatif',
    whatIfResult: null,
    pendingPlcAction: null,
    draftControls: null,
    rampDurationSec: 0,
  })

  // R05 结构化报警、审计日志、离线滴定对标、命名快照与续算提示
  const alarmTracker = new AlarmTracker()
  const auditLog = new AuditLog()
  const writerLock = new CrossTabWriterLock()

  const trackedAlarms = ref<TrackedAlarm[]>([])
  const alarmCounts = ref<AlarmCounts>(alarmTracker.getCounts())
  const auditEntries = ref<AuditLogEntry[]>([])
  const labPoints = ref<LabTitrationPoint[]>([])
  const labCsvErrors = ref<LabCsvValidationError[]>([])
  const presetSnapshots = ref<SavedPlantSnapshot[]>([...listPresetSnapshots()])
  const customSnapshots = ref<SavedPlantSnapshot[]>([])
  const storageNotice = ref<string | null>(null)
  const isAutosaveOwner = ref(true)

  // 数据源与通信诊断
  const dataSourceMode = ref<DataSourceMode>('simulator')
  const wsUrl = ref('ws://127.0.0.1:8765')
  const connectionStatus = ref<ConnectionStatus>('disconnected')
  const connectionDetail = ref('未启动')
  const wsDiagnostics = ref<WebSocketDiagnostics | null>(null)

  // 兼容旧版 cutaway 布尔读取
  const cutaway = computed(() => viewMode.value === 'cutaway120')

  let source: PlantDataSource | null = null
  let unsubSnap: (() => void) | null = null
  let unsubStatus: (() => void) | null = null
  let autosaveTimer: ReturnType<typeof setInterval> | null = null
  let lastRecordedSec = -1

  applyDocumentTheme(themeMode.value)

  const selectedEquipment = computed(
    () => EQUIPMENT_LIST.find((e) => e.id === selectedEquipmentId.value) ?? null,
  )

  const selectedEquipmentTags = computed(() => {
    if (!selectedEquipmentId.value) return []
    return TAG_DEFINITIONS.filter((t) => t.equipmentId === selectedEquipmentId.value)
  })

  const selectedEquipmentTopology = computed(() => {
    if (!selectedEquipmentId.value) return null
    const topo = EQUIPMENT_TOPOLOGY[selectedEquipmentId.value]
    return {
      upstream: topo.upstream
        .map((id) => EQUIPMENT_LIST.find((e) => e.id === id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e)),
      downstream: topo.downstream
        .map((id) => EQUIPMENT_LIST.find((e) => e.id === id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e)),
      relatedFlows: topo.relatedFlows,
    }
  })

  const criticalAlarmCount = computed(
    () => snapshot.value?.alarms.filter((a) => a.severity === 'critical').length ?? 0,
  )

  const hiddenLayerCount = computed(() => {
    const l = layers.value
    let count = 0
    if (!l.shell) count++
    if (!l.jacket) count++
    if (l.liquid !== 'solid') count++
    if (!l.internals) count++
    if (!l.instruments) count++
    if (!l.pipes) count++
    return count
  })

  const labDeviationSummary = computed<LabDeviationSummary>(() => {
    const onlineSeries = history.value.map((p) => ({
      simTimeSec: p.simTimeSec,
      acidValue: p.acidValue,
    }))
    return calculateLabDeviations(labPoints.value, onlineSeries)
  })

  function refreshAlarmState(): void {
    trackedAlarms.value = alarmTracker.getAll()
    alarmCounts.value = alarmTracker.getCounts()
  }

  function refreshAuditState(): void {
    auditEntries.value = [...auditLog.getLatestFirst()]
  }

  function refreshCustomSnapshots(): void {
    const res = listCustomSnapshots()
    customSnapshots.value = res.snapshots
    if (res.warnings.length > 0 && !storageNotice.value) {
      storageNotice.value = res.warnings[0]
    }
  }

  function getLocalSimulator(): LocalSimulator | null {
    return source instanceof LocalSimulator ? source : null
  }

  function getWebSocketSource(): WebSocketSource | null {
    return source instanceof WebSocketSource ? source : null
  }

  function recordSnapshotToHistory(snap: PlantSnapshot): void {
    const sec = Math.floor(snap.simTimeSec)
    if (sec === lastRecordedSec && playbackBuffer.value.length > 0) return
    lastRecordedSec = sec

    const compact = cloneCompactSnapshot(snap)
    const buf = playbackBuffer.value
    const nextBuf =
      buf.length >= MAX_PLAYBACK_FRAMES
        ? [...buf.slice(-(MAX_PLAYBACK_FRAMES - 1)), compact]
        : [...buf, compact]
    playbackBuffer.value = nextBuf

    const nextPoint: HistoryPoint = {
      simTimeSec: Number(snap.simTimeSec.toFixed(1)),
      timeLabel: formatSimTime(snap.simTimeSec),
      acidValue: Number(snap.tags['AI-01'].toFixed(2)),
      temperature: Number(snap.tags['TIC-01'].toFixed(1)),
      level: Number(snap.tags['LI-03'].toFixed(1)),
      vacuum: Number(snap.tags['PIC-01'].toFixed(1)),
    }
    const list = history.value
    history.value =
      list.length >= MAX_PLAYBACK_FRAMES
        ? [...list.slice(-(MAX_PLAYBACK_FRAMES - 1)), nextPoint]
        : [...list, nextPoint]
  }

  function startAutosaveLoop(): void {
    if (autosaveTimer) return
    isAutosaveOwner.value = writerLock.acquire()
    if (!isAutosaveOwner.value) {
      storageNotice.value = '检测到其他标签页持有自动存档写锁，当前页以临时演示态运行，不覆盖主页续算。'
    }
    autosaveTimer = setInterval(() => {
      const sim = getLocalSimulator()
      if (!sim) return
      if (!writerLock.isOwner() && !writerLock.acquire()) {
        isAutosaveOwner.value = false
        return
      }
      isAutosaveOwner.value = true
      saveAutosaveSnapshot(sim.serialize(), { lock: writerLock })
    }, AUTOSAVE_INTERVAL_MS)
  }

  function stopAutosaveLoop(): void {
    if (autosaveTimer) {
      clearInterval(autosaveTimer)
      autosaveTimer = null
    }
    writerLock.release()
  }

  function mountSource(next: PlantDataSource, restoreFromAutosave = false): void {
    unsubSnap?.()
    unsubStatus?.()
    source?.stop()

    source = next
    dataSourceMode.value = next.mode
    playbackIndex.value = null
    wsDiagnostics.value = next instanceof WebSocketSource ? next.getDiagnostics() : null

    if (next instanceof LocalSimulator) {
      if (restoreFromAutosave) {
        const loaded = loadAutosaveSnapshot()
        if (loaded.ok && loaded.snapshot) {
          try {
            next.deserialize(loaded.snapshot.simulatorState)
            storageNotice.value = `已从断点续算恢复（t = ${loaded.snapshot.simulatorState.simTimeSec.toFixed(1)} s）`
          } catch {
            storageNotice.value = '自动续算存档结构异常，已安全回退至默认初态。'
          }
        } else if (loaded.incompatibleVersion || loaded.warning) {
          storageNotice.value = loaded.warning ?? '检测到不兼容版本的本地存档，已安全回退至默认初态。'
        }
      }
      simSpeed.value = next.getSpeed()
      simPaused.value = next.isPaused()
    } else {
      simSpeed.value = 1
      simPaused.value = false
    }

    unsubStatus = next.onStatusChange((status, detail) => {
      if (next instanceof WebSocketSource) {
        wsDiagnostics.value = next.getDiagnostics()
      }
      if (simPaused.value && next.mode === 'simulator') {
        connectionStatus.value = 'connected'
        connectionDetail.value = `仿真已暂停 (${simSpeed.value}x，3D 自由巡检)`
        return
      }
      connectionStatus.value = status
      if (detail) connectionDetail.value = detail
    })

    unsubSnap = next.subscribe((snap) => {
      if (next instanceof WebSocketSource) {
        wsDiagnostics.value = next.getDiagnostics()
      }
      liveSnapshot.value = snap
      alarmTracker.update(snap.alarms, snap.simTimeSec, snap.timestamp)
      refreshAlarmState()
      recordSnapshotToHistory(snap)
    })

    next.start()
  }

  function init(): void {
    applyDocumentTheme(themeMode.value)
    refreshCustomSnapshots()
    if (source) return
    mountSource(new LocalSimulator(250), true)
    startAutosaveLoop()
  }

  function switchDataSource(mode: DataSourceMode, customWsUrl?: string): void {
    if (customWsUrl) wsUrl.value = customWsUrl
    closePreviewModal()
    exitPlayback()
    if (mode === 'simulator') {
      mountSource(new LocalSimulator(250), false)
    } else {
      mountSource(new WebSocketSource(wsUrl.value), false)
    }
  }

  function reconnectWsNow(): void {
    getWebSocketSource()?.reconnectNow()
  }

  function stopWsReconnect(): void {
    getWebSocketSource()?.cancelReconnect()
  }

  /** 无损切换运行 / 展示 / 调试三界面模式（严禁重置仿真时钟、历史或断开 WS） */
  function setUiMode(mode: UiMode): void {
    uiMode.value = mode
    if (mode === 'showcase') {
      showLeftPanel.value = false
      showRightPanel.value = false
      pfdExpanded.value = false
      playbackOpen.value = false
    } else if (mode === 'operate') {
      showLeftPanel.value = true
      showRightPanel.value = true
    } else if (mode === 'debug') {
      showRightPanel.value = true
    }
  }

  /** 切换暗夜/浅棚主题（严禁重置仿真状态、时钟或历史） */
  function setThemeMode(mode: ThemeMode): void {
    themeMode.value = mode
    applyDocumentTheme(mode)
  }

  function toggleThemeMode(): void {
    setThemeMode(themeMode.value === 'dark' ? 'light' : 'dark')
  }

  /** 24 秒电影级自动巡检运镜开关：启动时同步关闭所有抽屉、PFD 与点位卡 */
  function setTourActive(active: boolean): void {
    tourActive.value = active
    if (active) {
      showLeftPanel.value = false
      showRightPanel.value = false
      pfdExpanded.value = false
      selectedPart.value = null
      selectedFlowKey.value = null
      selectedEquipmentId.value = null
    }
  }

  function toggleTour(): void {
    setTourActive(!tourActive.value)
  }

  function setShowLeftPanel(visible: boolean): void {
    showLeftPanel.value = visible
  }

  function toggleLeftPanel(): void {
    showLeftPanel.value = !showLeftPanel.value
  }

  function setShowRightPanel(visible: boolean): void {
    showRightPanel.value = visible
  }

  function toggleRightPanel(): void {
    showRightPanel.value = !showRightPanel.value
  }

  /** 一键回到纯净大片展厅态（收起所有侧栏、PFD 与点位卡，不重置仿真） */
  function enterShowcaseClean(): void {
    uiMode.value = 'showcase'
    showLeftPanel.value = false
    showRightPanel.value = false
    pfdExpanded.value = false
    playbackOpen.value = false
    selectedPart.value = null
    selectedFlowKey.value = null
    selectedEquipmentId.value = null
  }

  // ==================== R04 仿真时钟控制（暂停/继续/单步/倍速） ====================
  function setSimPaused(paused: boolean): void {
    if (simPaused.value === paused) return
    simPaused.value = paused
    const sim = getLocalSimulator()
    if (sim) {
      if (paused) {
        sim.pause()
        connectionStatus.value = 'connected'
        connectionDetail.value = `仿真已暂停 (${simSpeed.value}x，3D 自由巡检)`
      } else {
        sim.resume()
      }
    } else if (source?.mode === 'websocket') {
      connectionDetail.value = paused
        ? `PLC 实时遥测保持同步（界面静默提示）`
        : `已连接 PLC 网关 (${wsUrl.value})`
    }
  }

  function toggleSimPaused(): void {
    setSimPaused(!simPaused.value)
  }

  function stepSimOnce(): void {
    const sim = getLocalSimulator()
    if (!sim) return
    if (!simPaused.value) {
      setSimPaused(true)
    }
    exitPlayback()
    sim.stepOnce()
  }

  function setSimSpeed(speed: SimSpeed): void {
    if (dataSourceMode.value === 'websocket') return
    const sim = getLocalSimulator()
    if (!sim) return
    sim.setSpeed(speed)
    simSpeed.value = sim.getSpeed()
  }

  // ==================== R04 安全中控（草稿校验、What-if 预演、PLC 二次确认、写审计） ====================
  function validateDraft(draft: ControlSetpoints): DraftValidationSummary {
    return validateControlDraft(draft)
  }

  function computePendingChanges(draft: ControlSetpoints): PendingPlcChange[] {
    const current = liveSnapshot.value?.controls ?? createDefaultControls()
    const changes: PendingPlcChange[] = []
    for (const p of CONTROL_PARAM_LIST) {
      const id = p.id as ControlTagId
      const oldVal = current[id]
      const newVal = draft[id]
      if (Math.abs(newVal - oldVal) > 1e-6) {
        changes.push({
          tagId: id,
          label: p.label,
          plcAddress: p.plcAddress,
          unit: p.unit,
          oldValue: oldVal,
          newValue: newVal,
        })
      }
    }
    return changes
  }

  /** 启动未来 5 分钟 What-if 沙箱预演（纯克隆零污染主时钟与网关） */
  function openWhatIfPreview(draft: ControlSetpoints, rampDurationSec = 0): boolean {
    if (isPlaybackActive.value) return false
    const sim = getLocalSimulator()
    if (!sim) {
      // PLC 网关模式下无本地物理副本，改用离线临时副本从当前快照推演参考
      const tempSim = new LocalSimulator(250)
      if (liveSnapshot.value) {
        tempSim.deserialize({
          schemaVersion: 1,
          savedAt: Date.now(),
          simTimeSec: liveSnapshot.value.simTimeSec,
          speed: 1,
          paused: true,
          activeFault: liveSnapshot.value.activeFault,
          dryRunTripped: liveSnapshot.value.interlocks.dryRunTripped,
          controls: { ...liveSnapshot.value.controls },
          tags: { ...liveSnapshot.value.tags },
          activeRamps: liveSnapshot.value.activeRamps.map((r) => ({ ...r })),
          batchLedger: { ...liveSnapshot.value.batchLedger },
        })
      }
      const result = tempSim.runWhatIfPreview(draft, 300, { rampDurationSec, sampleIntervalSec: 5 })
      previewModal.value = {
        open: true,
        mode: 'whatif',
        whatIfResult: result,
        pendingPlcAction: null,
        draftControls: { ...draft },
        rampDurationSec,
      }
      return true
    }

    const result = sim.runWhatIfPreview(draft, 300, { rampDurationSec, sampleIntervalSec: 5 })
    previewModal.value = {
      open: true,
      mode: 'whatif',
      whatIfResult: result,
      pendingPlcAction: null,
      draftControls: { ...draft },
      rampDurationSec,
    }
    return true
  }

  function closePreviewModal(): void {
    previewModal.value = {
      open: false,
      mode: 'whatif',
      whatIfResult: null,
      pendingPlcAction: null,
      draftControls: null,
      rampDurationSec: 0,
    }
  }

  /** 内部真正向数据源下发控制并写入审计日志 */
  function executeControlBatch(
    draft: ControlSetpoints,
    rampDurationSec = 0,
    confirmedByUser = false,
  ): void {
    if (isPlaybackActive.value || !source) return
    const current = liveSnapshot.value?.controls ?? createDefaultControls()
    const simTime = liveSnapshot.value?.simTimeSec ?? 0
    const changes: Partial<ControlSetpoints> = {}
    const changedList = computePendingChanges(draft)
    if (changedList.length === 0) return

    for (const item of changedList) {
      changes[item.tagId] = item.newValue as never
    }

    if (source.writeControlsBatch) {
      source.writeControlsBatch(changes, { rampDurationSec })
    } else {
      for (const item of changedList) {
        source.writeControl(item.tagId, item.newValue, { rampDurationSec })
      }
    }

    for (const item of changedList) {
      auditLog.recordControlWrite({
        tagId: item.tagId,
        oldValue: current[item.tagId],
        newValue: item.newValue,
        rampDurationSec,
        sourceMode: dataSourceMode.value,
        simTimeSec: simTime,
        confirmedByUser,
      })
    }
    refreshAuditState()
  }

  /**
   * 统一提交控制草稿入口：
   * - 回放态直接拦截；
   * - allowed 越界直接拦截；
   * - PLC 网关模式下强制弹出二次确认框，严禁未经确认外发写指令；
   * - 本地仿真模式下校验通过即执行（或从 What-if 预演弹窗确认提交）。
   */
  function submitControlDraft(
    draft: ControlSetpoints,
    rampDurationSec = 0,
    options?: { skipPlcModal?: boolean },
  ): { ok: boolean; needsConfirmation?: boolean; reason?: string } {
    if (isPlaybackActive.value) {
      return { ok: false, reason: '当前处于历史回放只读模式，禁止写入控制设定' }
    }
    const validation = validateControlDraft(draft)
    if (!validation.valid) {
      const firstErr = Object.values(validation.errors)[0] ?? '参数超出允许安全边界'
      return { ok: false, reason: firstErr }
    }
    const changes = computePendingChanges(draft)
    if (changes.length === 0) {
      return { ok: false, reason: '未修改任何工艺设定值' }
    }

    if (dataSourceMode.value === 'websocket' && !options?.skipPlcModal) {
      previewModal.value = {
        open: true,
        mode: 'plc_confirm',
        whatIfResult: null,
        pendingPlcAction: {
          kind: 'control_batch',
          changes,
          draftControls: { ...draft },
          rampDurationSec,
          risks: validation.risks,
          summary: `即将向外部 PLC 网关写入 ${changes.length} 项控制参数`,
        },
        draftControls: { ...draft },
        rampDurationSec,
      }
      return { ok: false, needsConfirmation: true }
    }

    executeControlBatch(draft, rampDurationSec, Boolean(options?.skipPlcModal))
    return { ok: true }
  }

  function confirmPreviewModal(): void {
    const modal = previewModal.value
    if (!modal.open) return

    if (modal.mode === 'whatif' && modal.draftControls) {
      const draft = { ...modal.draftControls }
      const rampSec = modal.rampDurationSec
      closePreviewModal()
      // 若在 PLC 网关模式下从预演点确认，仍进入 PLC 二次确认闸门
      submitControlDraft(draft, rampSec)
      return
    }

    if (modal.mode === 'plc_confirm' && modal.pendingPlcAction) {
      const action = modal.pendingPlcAction
      closePreviewModal()
      if (action.kind === 'control_batch' && action.draftControls) {
        executeControlBatch(action.draftControls, action.rampDurationSec ?? 0, true)
      } else if (action.kind === 'fault_inject' && action.fault) {
        executeFaultInject(action.fault)
      } else if (action.kind === 'plant_reset') {
        executeResetPlant()
      }
    }
  }

  /** 兼容直写单点（带回放拦截与审计记录；PLC 模式同样走确认闸门） */
  function setControl(tagId: ControlTagId, value: number, options?: ControlWriteOptions): void {
    if (isPlaybackActive.value) return
    const base = { ...(liveSnapshot.value?.controls ?? createDefaultControls()) }
    base[tagId] = value as never
    submitControlDraft(base, options?.rampDurationSec ?? 0)
  }

  function executeFaultInject(fault: FaultType): void {
    if (!source) return
    const prevFault = liveSnapshot.value?.activeFault ?? 'NONE'
    const simTime = liveSnapshot.value?.simTimeSec ?? 0
    source.injectFault(fault)
    auditLog.recordFaultInject({
      prevFault,
      fault,
      sourceMode: dataSourceMode.value,
      simTimeSec: simTime,
    })
    refreshAuditState()
  }

  function injectFault(fault: FaultType): void {
    if (isPlaybackActive.value) return
    if (dataSourceMode.value === 'websocket') {
      previewModal.value = {
        open: true,
        mode: 'plc_confirm',
        whatIfResult: null,
        pendingPlcAction: {
          kind: 'fault_inject',
          fault,
          risks: ['向外部 PLC 网关下发故障注入指令可能触发真实联锁停机'],
          summary: `即将向 PLC 网关下发故障注入：${fault}`,
        },
        draftControls: null,
        rampDurationSec: 0,
      }
      return
    }
    executeFaultInject(fault)
  }

  function executeResetPlant(): void {
    if (!source) return
    const simTime = liveSnapshot.value?.simTimeSec ?? 0
    exitPlayback()
    history.value = []
    playbackBuffer.value = []
    lastRecordedSec = -1
    alarmTracker.reset()
    source.reset()
    auditLog.recordReset({
      sourceMode: dataSourceMode.value,
      simTimeSec: simTime,
      reason: '人工复位至初始工况',
    })
    refreshAlarmState()
    refreshAuditState()
  }

  function resetPlant(): void {
    if (dataSourceMode.value === 'websocket') {
      previewModal.value = {
        open: true,
        mode: 'plc_confirm',
        whatIfResult: null,
        pendingPlcAction: {
          kind: 'plant_reset',
          risks: ['复位指令将重置网关侧设定值与状态机'],
          summary: '即将向外部 PLC 网关发送装置复位指令',
        },
        draftControls: null,
        rampDurationSec: 0,
      }
      return
    }
    executeResetPlant()
  }

  // ==================== R05 报警 Ack、审计导出、只读历史回放、台账与 CSV 对标 ====================
  function acknowledgeAlarm(keyOrRuleId: string): void {
    const target = trackedAlarms.value.find((a) => a.key === keyOrRuleId || a.ruleId === keyOrRuleId)
    const acked = alarmTracker.acknowledge(keyOrRuleId, 'operator')
    if (!acked) return
    refreshAlarmState()
    if (target) {
      auditLog.recordAlarmAck({
        alarmKey: target.key,
        ruleId: target.ruleId,
        tagId: target.tagId,
        equipmentId: target.equipmentId,
        severity: target.severity,
        sourceMode: dataSourceMode.value,
        simTimeSec: liveSnapshot.value?.simTimeSec ?? 0,
      })
      refreshAuditState()
    }
  }

  function acknowledgeAllAlarms(): void {
    const unacked = trackedAlarms.value.filter((a) => !a.acked)
    if (unacked.length === 0) return
    alarmTracker.acknowledgeAll('operator')
    refreshAlarmState()
    for (const target of unacked) {
      auditLog.recordAlarmAck({
        alarmKey: target.key,
        ruleId: target.ruleId,
        tagId: target.tagId,
        equipmentId: target.equipmentId,
        severity: target.severity,
        sourceMode: dataSourceMode.value,
        simTimeSec: liveSnapshot.value?.simTimeSec ?? 0,
      })
    }
    refreshAuditState()
  }

  function exportAuditLogCsv(): string {
    return auditLog.exportCsv()
  }

  function exportBatchLedgerCsv(): string {
    const ledger = snapshot.value?.batchLedger
    if (!ledger) return ''
    return exportBatchReportCsv(
      ledger,
      history.value.map((p) => ({
        simTimeSec: p.simTimeSec,
        acidValue: p.acidValue,
        temperature: p.temperature,
        level: p.level,
        vacuum: p.vacuum,
      })),
    )
  }

  /** 导入离线滴定 CSV：仅用于偏差核对，严禁修改仿真动力学或在线读数 */
  function importOfflineTitrationCsv(csvText: string): { ok: boolean; errors: LabCsvValidationError[] } {
    const parsed = parseOfflineTitrationCsv(csvText)
    if (!parsed.ok) {
      const errs = [...parsed.errors]
      labCsvErrors.value = errs
      return { ok: false, errors: errs }
    }
    labCsvErrors.value = []
    labPoints.value = [...parsed.records]
    return { ok: true, errors: [] }
  }

  function clearOfflineTitration(): void {
    labPoints.value = []
    labCsvErrors.value = []
  }

  function setPlaybackIndex(index: number | null): void {
    if (index === null || playbackBuffer.value.length === 0) {
      playbackIndex.value = null
      return
    }
    const maxIdx = playbackBuffer.value.length - 1
    const clamped = Math.max(0, Math.min(maxIdx, Math.round(index)))
    playbackIndex.value = clamped
  }

  function exitPlayback(): void {
    playbackIndex.value = null
  }

  function togglePlaybackBar(): void {
    playbackOpen.value = !playbackOpen.value
    if (!playbackOpen.value) {
      exitPlayback()
    }
  }

  // ==================== R05 命名工况快照保存/载入/导入/导出 ====================
  function applySimulatorState(state: SimulatorSerializedState, snapshotName: string): boolean {
    let sim = getLocalSimulator()
    if (!sim) {
      // 若在 PLC 网关模式下载入命名工况，安全切换回本地仿真
      mountSource(new LocalSimulator(250), false)
      sim = getLocalSimulator()
    }
    if (!sim) return false

    exitPlayback()
    history.value = []
    playbackBuffer.value = []
    lastRecordedSec = -1
    alarmTracker.reset()

    sim.deserialize(state)
    simSpeed.value = sim.getSpeed()
    simPaused.value = sim.isPaused()
    storageNotice.value = `已载入命名工况「${snapshotName}」(t = ${state.simTimeSec.toFixed(1)} s)`

    auditLog.recordSnapshotAction({
      operation: 'load',
      snapshotName,
      sourceMode: dataSourceMode.value,
      simTimeSec: state.simTimeSec,
    })
    refreshAuditState()
    return true
  }

  function loadPresetCondition(idOrName: string): boolean {
    const found = presetSnapshots.value.find((p) => p.id === idOrName || p.name === idOrName)
    if (!found) return false
    return applySimulatorState(found.simulatorState, found.name)
  }

  function loadSavedSnapshot(saved: SavedPlantSnapshot): boolean {
    return applySimulatorState(saved.simulatorState, saved.name)
  }

  function saveCurrentAsSnapshot(name: string, description = ''): SavedPlantSnapshot | null {
    const sim = getLocalSimulator()
    if (!sim) {
      storageNotice.value = '仅本地仿真模式支持保存完整内核工况快照。'
      return null
    }
    const saved = saveCustomSnapshot(name, sim.serialize(), description)
    refreshCustomSnapshots()
    storageNotice.value = `已保存命名工况「${saved.name}」`
    auditLog.recordSnapshotAction({
      operation: 'save',
      snapshotName: saved.name,
      sourceMode: dataSourceMode.value,
      simTimeSec: saved.simulatorState.simTimeSec,
    })
    refreshAuditState()
    return saved
  }

  function removeCustomSnapshot(id: string): void {
    const found = customSnapshots.value.find((s) => s.id === id)
    if (deleteCustomSnapshot(id)) {
      refreshCustomSnapshots()
      if (found) {
        auditLog.recordSnapshotAction({
          operation: 'delete',
          snapshotName: found.name,
          sourceMode: dataSourceMode.value,
          simTimeSec: liveSnapshot.value?.simTimeSec ?? 0,
        })
        refreshAuditState()
      }
    }
  }

  function exportCurrentSnapshotJson(name = '100L脱酸工况快照'): string | null {
    const sim = getLocalSimulator()
    if (!sim) return null
    const snap: SavedPlantSnapshot = {
      schemaVersion: 1,
      id: `export-${Date.now().toString(36)}`,
      name,
      description: `导出于仿真时刻 t = ${sim.getSimTimeSec().toFixed(1)} s`,
      kind: 'custom',
      createdAt: Date.now(),
      simulatorState: sim.serialize(),
    }
    auditLog.recordSnapshotAction({
      operation: 'export',
      snapshotName: name,
      sourceMode: dataSourceMode.value,
      simTimeSec: sim.getSimTimeSec(),
    })
    refreshAuditState()
    return exportSnapshotJson(snap)
  }

  function importSnapshotJsonText(jsonText: string): { ok: boolean; message: string } {
    const parsed = parseSnapshotJson(jsonText)
    if (!parsed.ok || !parsed.snapshot) {
      const msg = parsed.warning ?? parsed.error ?? '快照文件校验失败，已安全忽略。'
      storageNotice.value = msg
      return { ok: false, message: msg }
    }
    applySimulatorState(parsed.snapshot.simulatorState, parsed.snapshot.name)
    auditLog.recordSnapshotAction({
      operation: 'import',
      snapshotName: parsed.snapshot.name,
      sourceMode: dataSourceMode.value,
      simTimeSec: parsed.snapshot.simulatorState.simTimeSec,
    })
    refreshAuditState()
    return { ok: true, message: `已导入并恢复「${parsed.snapshot.name}」` }
  }

  function dismissStorageNotice(): void {
    storageNotice.value = null
  }

  // ==================== R03 设备拾取、四态视图与 Esc 逐层还原 ====================
  function selectEquipment(id: EquipmentId | null): void {
    selectedEquipmentId.value = id
    selectedFlowKey.value = null
    if (!id || (selectedPart.value && selectedPart.value.equipmentId !== id)) {
      selectedPart.value = null
    }
  }

  function selectPart(part: PickedSubpart | null): void {
    selectedPart.value = part
    if (!part) return
    if (part.equipmentId) {
      selectedEquipmentId.value = part.equipmentId
    }
    if (part.flowKey) {
      selectedFlowKey.value = part.flowKey
    } else {
      selectedFlowKey.value = null
    }
  }

  function selectFlow(flowKey: FlowKey | null): void {
    selectedFlowKey.value = flowKey
    if (flowKey && flowHighlightMode.value === 'off') {
      flowHighlightMode.value = 'selected'
    }
  }

  function setHoveredEquipment(id: EquipmentId | null): void {
    hoveredEquipmentId.value = id
  }

  /**
   * 切换四态视图模式（overview / solo / cutaway120 / explode）。
   * 验收 UX 精修：
   * - 进入 cutaway120 / explode 时自动将液相切换为 translucent（退出由 viewStateStack 精确还原），让紫铜盘管与三电机桨叶一眼通透；
   * - 通过顶栏快捷按钮进入 cutaway120 / explode 时，不强行弹出底部 TagInspector 遮挡反应釜（仅当用户已有选中设备时维持现状）。
   */
  function setViewMode(
    nextMode: ViewMode,
    currentCameraPose?: CameraPose | null,
    options?: { keepSelectionUntouched?: boolean },
  ): void {
    if (nextMode === viewMode.value) return

    if (nextMode === 'overview') {
      if (viewStateStack.value.length > 0) {
        const baseFrame = viewStateStack.value[0]
        layers.value = cloneLayerVisibility(baseFrame.prevLayers)
        viewStateStack.value = []
      }
      viewMode.value = 'overview'
      explodeAmount.value = 0
      return
    }

    const frame: ViewStateFrame = {
      kind: nextMode,
      prevViewMode: viewMode.value,
      prevExplodeAmount: explodeAmount.value,
      prevLayers: cloneLayerVisibility(layers.value),
      prevPreset: activePreset.value,
      prevCameraPose: currentCameraPose ?? null,
      prevSelectedEquipmentId: selectedEquipmentId.value,
    }
    viewStateStack.value = [...viewStateStack.value, frame]

    if (nextMode === 'explode') {
      activePreset.value = 'reactor'
      explodeAmount.value = explodeAmount.value > 0 ? explodeAmount.value : 1
      if (layers.value.liquid === 'solid') {
        layers.value = { ...layers.value, liquid: 'translucent' }
      }
    } else if (nextMode === 'cutaway120') {
      explodeAmount.value = 0
      if (layers.value.liquid === 'solid') {
        layers.value = { ...layers.value, liquid: 'translucent' }
      }
    } else {
      // solo 模式需要目标设备，若当前未选中且未指定不改动，默认聚焦 R-201
      if (!selectedEquipmentId.value && !options?.keepSelectionUntouched) {
        selectedEquipmentId.value = 'REACTOR_100L'
      }
      explodeAmount.value = 0
    }

    viewMode.value = nextMode
  }

  function setExplodeAmount(amount: number): void {
    const clamped = Math.max(0, Math.min(1, amount))
    explodeAmount.value = clamped
    if (clamped > 0.01 && viewMode.value !== 'explode') {
      setViewMode('explode', null, { keepSelectionUntouched: true })
      explodeAmount.value = clamped
    }
  }

  function setLayerVisible(key: Exclude<SemanticLayerKey, 'liquid'>, visible: boolean): void {
    layers.value = {
      ...layers.value,
      [key]: visible,
    }
  }

  function toggleLayer(key: Exclude<SemanticLayerKey, 'liquid'>): void {
    setLayerVisible(key, !layers.value[key])
  }

  function setLiquidMode(mode: LiquidDisplayMode): void {
    layers.value = {
      ...layers.value,
      liquid: mode,
    }
  }

  function resetLayers(): void {
    layers.value = createDefaultLayerVisibility()
  }

  function setFlowHighlightMode(mode: FlowHighlightMode): void {
    flowHighlightMode.value = mode
  }

  function togglePfd(): void {
    pfdExpanded.value = !pfdExpanded.value
  }

  function setPfdExpanded(expanded: boolean): void {
    pfdExpanded.value = expanded
  }

  function setModelLoadState(state: ModelLoadState): void {
    modelLoadState.value = state
  }

  function setPerfStats(stats: ScenePerfStats): void {
    perfStats.value = stats
  }

  function setWebglContextState(state: WebGLContextState): void {
    webglContextState.value = state
  }

  function toggleCutaway(currentCameraPose?: CameraPose | null): void {
    if (viewMode.value === 'cutaway120') {
      if (
        viewStateStack.value.length > 0 &&
        viewStateStack.value[viewStateStack.value.length - 1].kind === 'cutaway120'
      ) {
        popEscLayer()
      } else {
        setViewMode('overview')
      }
    } else {
      setViewMode('cutaway120', currentCameraPose, { keepSelectionUntouched: true })
    }
  }

  /**
   * Esc 逐层退出契约（优先关闭浮层 / 退出回放 / 停止运镜 / 逐层退回视图并精确还原图层与机位）
   */
  function popEscLayer(): EscPopResult {
    if (previewModal.value.open) {
      closePreviewModal()
      return { action: 'closed-modal' }
    }

    if (isPlaybackActive.value) {
      exitPlayback()
      return { action: 'exited-playback' }
    }

    if (tourActive.value) {
      tourActive.value = false
      return { action: 'stopped-tour' }
    }

    if (viewStateStack.value.length > 0) {
      const nextStack = [...viewStateStack.value]
      const popped = nextStack.pop()!
      viewStateStack.value = nextStack
      viewMode.value = popped.prevViewMode
      explodeAmount.value = popped.prevExplodeAmount
      layers.value = cloneLayerVisibility(popped.prevLayers)
      activePreset.value = popped.prevPreset
      return {
        action: 'popped-mode',
        restorePreset: popped.prevPreset,
        restorePose: popped.prevCameraPose,
      }
    }

    if (viewMode.value !== 'overview') {
      viewMode.value = 'overview'
      explodeAmount.value = 0
      return { action: 'popped-mode', restorePreset: 'overview' }
    }

    if (selectedPart.value || selectedFlowKey.value) {
      selectedPart.value = null
      selectedFlowKey.value = null
      return { action: 'cleared-part' }
    }

    if (selectedEquipmentId.value) {
      selectedEquipmentId.value = null
      return { action: 'cleared-equipment' }
    }

    if (activePreset.value !== 'overview') {
      activePreset.value = 'overview'
      return { action: 'reset-overview', restorePreset: 'overview' }
    }

    return { action: 'noop' }
  }

  function setActivePreset(preset: CameraPresetKey): void {
    activePreset.value = preset
  }

  function dispose(): void {
    stopAutosaveLoop()
    unsubSnap?.()
    unsubStatus?.()
    source?.stop()
    source = null
  }

  return {
    snapshot,
    liveSnapshot,
    history,
    playbackBuffer,
    playbackIndex,
    playbackOpen,
    isPlaybackActive,
    uiMode,
    themeMode,
    tourActive,
    showLeftPanel,
    showRightPanel,
    selectedEquipmentId,
    hoveredEquipmentId,
    selectedEquipment,
    selectedEquipmentTags,
    selectedEquipmentTopology,
    criticalAlarmCount,
    hiddenLayerCount,
    cutaway,
    activePreset,
    viewMode,
    explodeAmount,
    layers,
    flowHighlightMode,
    selectedFlowKey,
    selectedPart,
    simPaused,
    simSpeed,
    previewModal,
    trackedAlarms,
    alarmCounts,
    auditEntries,
    labPoints,
    labCsvErrors,
    labDeviationSummary,
    presetSnapshots,
    customSnapshots,
    storageNotice,
    isAutosaveOwner,
    pfdExpanded,
    viewStateStack,
    modelLoadState,
    perfStats,
    webglContextState,
    dataSourceMode,
    wsUrl,
    connectionStatus,
    connectionDetail,
    wsDiagnostics,
    init,
    switchDataSource,
    reconnectWsNow,
    stopWsReconnect,
    setUiMode,
    setThemeMode,
    toggleThemeMode,
    setTourActive,
    toggleTour,
    setShowLeftPanel,
    toggleLeftPanel,
    setShowRightPanel,
    toggleRightPanel,
    enterShowcaseClean,
    setSimPaused,
    toggleSimPaused,
    stepSimOnce,
    setSimSpeed,
    validateDraft,
    openWhatIfPreview,
    closePreviewModal,
    submitControlDraft,
    confirmPreviewModal,
    setControl,
    injectFault,
    resetPlant,
    acknowledgeAlarm,
    acknowledgeAllAlarms,
    exportAuditLogCsv,
    exportBatchLedgerCsv,
    importOfflineTitrationCsv,
    clearOfflineTitration,
    setPlaybackIndex,
    exitPlayback,
    togglePlaybackBar,
    loadPresetCondition,
    loadSavedSnapshot,
    saveCurrentAsSnapshot,
    removeCustomSnapshot,
    exportCurrentSnapshotJson,
    importSnapshotJsonText,
    dismissStorageNotice,
    selectEquipment,
    selectPart,
    selectFlow,
    setHoveredEquipment,
    setViewMode,
    setExplodeAmount,
    setLayerVisible,
    toggleLayer,
    setLiquidMode,
    resetLayers,
    setFlowHighlightMode,
    togglePfd,
    setPfdExpanded,
    setModelLoadState,
    setPerfStats,
    setWebglContextState,
    toggleCutaway,
    popEscLayer,
    setActivePreset,
    dispose,
  }
})
