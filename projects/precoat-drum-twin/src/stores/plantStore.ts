import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { AlarmTracker, type AlarmCounts, type TrackedAlarm } from '@/core/alarmTracker'
import type { DataSource, TelemetryFrame } from '@/core/dataSource/DataSource'
import { LocalSimulator } from '@/core/dataSource/LocalSimulator'
import { WebSocketSource } from '@/core/dataSource/WebSocketSource'
import { EQUIPMENT_PART_MAP, type EquipmentPartMeta } from '@/core/equipmentMeta'
import {
  DEFAULT_STAGE_ID,
  PROCESS_STAGE_MAP,
  TECH_BARRIER_MAP,
  createDefaultLayers,
  type CameraPresetId,
  type LayerVisibility,
  type ProcessStageId,
  type ProcessStageSpec,
  type SetpointKey,
  type SimSpeed,
  type SourceMode,
  type TechBarrier,
  type ThemeMode,
  type ViewMode,
  type WsStatus,
} from '@/core/tags'

export interface HistoryPoint {
  simTimeSec: number
  timeLabel: string
  vacuumKpa: number
  precoatMm: number
  filtrateFluxLh: number
  troughLevelPct: number
  valveHeadDpKpa: number
}

const MAX_HISTORY_POINTS = 90

const VALID_VIEW_MODES: readonly ViewMode[] = ['assembled', 'half-cut', 'full-cut', 'exploded']
const VALID_CAMERA_PRESETS: readonly CameraPresetId[] = [
  'overview',
  'drum-core',
  'valve-head',
  'drum-cutaway',
  'scraper-cut',
  'trough-rake',
  'vacuum-sep',
]
const VALID_STAGES: readonly ProcessStageId[] = [
  'stage-1',
  'stage-2a',
  'stage-2b',
  'stage-3',
  'stage-4a',
  'stage-4b',
]

function formatSimTime(secRaw: number): string {
  const sec = Math.max(0, Math.floor(secRaw))
  const mm = String(Math.floor(sec / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function applyThemeToDom(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = mode
  }
}

export const usePlantStore = defineStore('plant', () => {
  const initialSim = new LocalSimulator(250)
  const initialFrame = initialSim.getLatestFrame()

  // ==================== Core Telemetry, History & Alarms ====================
  const telemetry = shallowRef<TelemetryFrame>(initialFrame)
  const history = ref<HistoryPoint[]>([
    {
      simTimeSec: 0,
      timeLabel: '00:00',
      vacuumKpa: initialFrame.tags['PI-01'],
      precoatMm: initialFrame.tags['TI-PRECOAT'],
      filtrateFluxLh: initialFrame.tags['FI-01'],
      troughLevelPct: initialFrame.tags['LI-01'],
      valveHeadDpKpa: initialFrame.tags['PDI-01'],
    },
  ])

  const alarmTracker = new AlarmTracker()
  const alarms = ref<TrackedAlarm[]>([])
  const alarmCounts = ref<AlarmCounts>(alarmTracker.getCounts())

  // ==================== Process & DataSource Controls ====================
  const stageId = ref<ProcessStageId>(DEFAULT_STAGE_ID)
  const simRunning = ref<boolean>(true)
  const simSpeed = ref<SimSpeed>(1)
  const sourceMode = ref<SourceMode>('local')
  const wsUrl = ref<string>('ws://127.0.0.1:8765')
  const wsStatus = ref<WsStatus>('connected')
  const wsStatusDetail = ref<string>('本地物理仿真运行中 (1x)')

  // ==================== 3D Inspection, Cutaway, Explode & Layers ====================
  const viewMode = ref<ViewMode>('assembled')
  const explodeAmount = ref<number>(0)
  const clipRatio = ref<number>(0)
  const layers = ref<LayerVisibility>(createDefaultLayers())
  const themeMode = ref<ThemeMode>('light')

  // ==================== Selection, Barriers & Camera Rig ====================
  const selectedPartId = ref<string | null>(null)
  const hoveredPartId = ref<string | null>(null)
  const activeBarrierId = ref<string | null>(null)
  const cameraPreset = ref<CameraPresetId>('overview')
  const cameraRequestSeq = ref<number>(0)

  // ==================== UI Layout States ====================
  const leftPanelOpen = ref<boolean>(true)
  const rightPanelOpen = ref<boolean>(true)
  const correctionsModalOpen = ref<boolean>(false)

  let dataSource: DataSource | null = null
  let unsubTelemetry: (() => void) | null = null
  let unsubStatus: (() => void) | null = null
  let lastHistorySecond = 0

  applyThemeToDom(themeMode.value)

  // ==================== Computed Views ====================
  const currentStageSpec = computed<ProcessStageSpec>(() => PROCESS_STAGE_MAP[stageId.value])

  const selectedPart = computed<EquipmentPartMeta | null>(() =>
    selectedPartId.value ? EQUIPMENT_PART_MAP[selectedPartId.value] ?? null : null,
  )

  const activeBarrier = computed<TechBarrier | null>(() =>
    activeBarrierId.value ? TECH_BARRIER_MAP[activeBarrierId.value] ?? null : null,
  )

  const highlightedPartIds = computed<readonly string[]>(() => {
    if (activeBarrier.value) return activeBarrier.value.focusParts
    if (selectedPartId.value) return [selectedPartId.value]
    return []
  })

  const activeAlarms = computed<TrackedAlarm[]>(() =>
    alarms.value.filter((a) => a.condition === 'active'),
  )

  const unackedAlarmCount = computed<number>(() => alarmCounts.value.unacked)

  const criticalAlarmCount = computed<number>(() => alarmCounts.value.criticalActive)

  const vacuumDropFault = computed<boolean>(() => Boolean(telemetry.value.faults.vacuumDrop))

  function syncAlarms(): void {
    alarms.value = alarmTracker.getAll()
    alarmCounts.value = alarmTracker.getCounts()
  }

  function recordHistory(frame: TelemetryFrame): void {
    const secBucket = Math.floor(frame.simTimeSec)
    if (secBucket === lastHistorySecond && history.value.length > 0) {
      // Update latest point smoothly without bloating queue at sub-second ticks
      const updated = history.value.slice()
      updated[updated.length - 1] = {
        simTimeSec: frame.simTimeSec,
        timeLabel: formatSimTime(frame.simTimeSec),
        vacuumKpa: frame.tags['PI-01'],
        precoatMm: frame.tags['TI-PRECOAT'],
        filtrateFluxLh: frame.tags['FI-01'],
        troughLevelPct: frame.tags['LI-01'],
        valveHeadDpKpa: frame.tags['PDI-01'],
      }
      history.value = updated
      return
    }

    lastHistorySecond = secBucket
    const point: HistoryPoint = {
      simTimeSec: frame.simTimeSec,
      timeLabel: formatSimTime(frame.simTimeSec),
      vacuumKpa: frame.tags['PI-01'],
      precoatMm: frame.tags['TI-PRECOAT'],
      filtrateFluxLh: frame.tags['FI-01'],
      troughLevelPct: frame.tags['LI-01'],
      valveHeadDpKpa: frame.tags['PDI-01'],
    }
    const next = history.value.length >= MAX_HISTORY_POINTS
      ? [...history.value.slice(-(MAX_HISTORY_POINTS - 1)), point]
      : [...history.value, point]
    history.value = next
  }

  function mountDataSource(nextSource: DataSource): void {
    unsubTelemetry?.()
    unsubStatus?.()
    dataSource?.stop()

    dataSource = nextSource
    sourceMode.value = nextSource.mode

    unsubStatus =
      nextSource.onStatusChange?.((status, detail) => {
        wsStatus.value = status
        if (detail) wsStatusDetail.value = detail
      }) ?? null

    unsubTelemetry = nextSource.onTelemetry((frame) => {
      telemetry.value = frame
      stageId.value = frame.stageId
      alarmTracker.update(frame.alarms, frame.simTimeSec, frame.timestamp)
      syncAlarms()
      recordHistory(frame)
    })

    nextSource.setStage(stageId.value)
    nextSource.setSpeed?.(simSpeed.value)
    if (simRunning.value) {
      nextSource.start()
    } else {
      nextSource.setRunning?.(false)
    }
  }

  function init(): void {
    applyThemeToDom(themeMode.value)
    if (dataSource) return
    mountDataSource(initialSim)
  }

  function dispose(): void {
    unsubTelemetry?.()
    unsubStatus?.()
    dataSource?.stop()
    unsubTelemetry = null
    unsubStatus = null
    dataSource = null
  }

  // ==================== Process & Simulation Actions ====================
  function setStage(nextStage: ProcessStageId): void {
    if (!PROCESS_STAGE_MAP[nextStage]) return
    stageId.value = nextStage
    dataSource?.setStage(nextStage)
  }

  function setSetpoint(key: SetpointKey, value: number): void {
    dataSource?.setSetpoint(key, value)
  }

  function setSimRunning(running: boolean): void {
    simRunning.value = Boolean(running)
    dataSource?.setRunning?.(simRunning.value)
  }

  function toggleSimRunning(): void {
    setSimRunning(!simRunning.value)
  }

  function setSimSpeed(speed: SimSpeed): void {
    simSpeed.value = speed
    dataSource?.setSpeed?.(speed)
  }

  function stepOnce(): void {
    if (simRunning.value) {
      setSimRunning(false)
    }
    dataSource?.stepOnce?.()
  }

  function setSourceMode(mode: SourceMode, customUrl?: string): void {
    if (customUrl) wsUrl.value = customUrl
    if (mode === 'local') {
      mountDataSource(new LocalSimulator(250))
    } else {
      mountDataSource(new WebSocketSource(wsUrl.value))
    }
  }

  function setVacuumDropFault(active: boolean): void {
    dataSource?.setVacuumDropFault?.(active)
  }

  function toggleVacuumDropFault(): void {
    setVacuumDropFault(!vacuumDropFault.value)
  }

  function clearFaults(): void {
    setVacuumDropFault(false)
  }

  function resetSimulation(): void {
    alarmTracker.reset()
    syncAlarms()
    history.value = []
    lastHistorySecond = -1
    stageId.value = DEFAULT_STAGE_ID
    dataSource?.reset?.()
  }

  function acknowledgeAlarm(ruleId: string): void {
    alarmTracker.acknowledge(ruleId)
    syncAlarms()
  }

  function acknowledgeAllAlarms(): void {
    alarmTracker.acknowledgeAll()
    syncAlarms()
  }

  // ==================== 3D View, Cutaway, Explode & Theme Actions ====================
  function setViewMode(mode: ViewMode): void {
    if (!VALID_VIEW_MODES.includes(mode)) return
    viewMode.value = mode
    if (mode === 'exploded') {
      if (explodeAmount.value < 0.05) {
        explodeAmount.value = 0.85
      }
      clipRatio.value = 0
    } else {
      explodeAmount.value = 0
      if (mode === 'assembled') {
        clipRatio.value = 0
      }
    }
  }

  function setExplodeAmount(amount: number): void {
    explodeAmount.value = Number(clamp01(amount).toFixed(3))
    if (explodeAmount.value > 0.01 && viewMode.value !== 'exploded') {
      viewMode.value = 'exploded'
    }
  }

  function setClipRatio(ratio: number): void {
    clipRatio.value = Number(clamp01(ratio).toFixed(3))
  }

  function setLayer(key: keyof LayerVisibility, visible: boolean): void {
    layers.value = { ...layers.value, [key]: Boolean(visible) }
  }

  function toggleLayer(key: keyof LayerVisibility): void {
    setLayer(key, !layers.value[key])
  }

  function resetLayers(): void {
    layers.value = createDefaultLayers()
  }

  function setThemeMode(mode: ThemeMode): void {
    themeMode.value = mode
    applyThemeToDom(mode)
  }

  function toggleThemeMode(): void {
    setThemeMode(themeMode.value === 'light' ? 'dark' : 'light')
  }

  // ==================== Selection, Barriers & Camera Rig Actions ====================
  function requestCamera(preset: CameraPresetId): void {
    if (!VALID_CAMERA_PRESETS.includes(preset)) return
    cameraPreset.value = preset
    cameraRequestSeq.value += 1
  }

  function selectPart(partId: string | null, options?: { focusCamera?: boolean }): void {
    if (!partId) {
      selectedPartId.value = null
      return
    }
    const meta = EQUIPMENT_PART_MAP[partId]
    if (!meta) return
    activeBarrierId.value = null
    selectedPartId.value = partId
    if (options?.focusCamera !== false) {
      requestCamera(meta.cameraPreset)
    }
  }

  function setHoveredPart(partId: string | null): void {
    hoveredPartId.value = partId
  }

  function activateBarrier(barrierId: string | null): void {
    if (!barrierId) {
      activeBarrierId.value = null
      return
    }
    const barrier = TECH_BARRIER_MAP[barrierId]
    if (!barrier) return
    activeBarrierId.value = barrier.id
    selectedPartId.value = barrier.focusParts[0] ?? null
    setStage(barrier.recommendedStage)
    setViewMode(barrier.recommendedViewMode)
    requestCamera(barrier.cameraPreset)
  }

  // ==================== UI Layout & URL Parameter Helpers ====================
  function setLeftPanelOpen(open: boolean): void {
    leftPanelOpen.value = Boolean(open)
  }

  function toggleLeftPanel(): void {
    leftPanelOpen.value = !leftPanelOpen.value
  }

  function setRightPanelOpen(open: boolean): void {
    rightPanelOpen.value = Boolean(open)
  }

  function toggleRightPanel(): void {
    rightPanelOpen.value = !rightPanelOpen.value
  }

  function setPanelsOpen(open: boolean): void {
    leftPanelOpen.value = Boolean(open)
    rightPanelOpen.value = Boolean(open)
  }

  function togglePanels(): void {
    const anyOpen = leftPanelOpen.value || rightPanelOpen.value
    setPanelsOpen(!anyOpen)
  }

  function setCorrectionsModalOpen(open: boolean): void {
    correctionsModalOpen.value = Boolean(open)
  }

  /**
   * Parses portfolio & QA showcase query parameters:
   * ?view=assembled|half-cut|full-cut|exploded&explode=0.85&clip=0.4&camera=overview|...&theme=light|dark&panels=closed|open&stage=stage-3&barrier=barrier-precoat-collapse
   */
  function applyUrlParams(search?: string): void {
    const raw =
      search !== undefined
        ? search
        : typeof window !== 'undefined'
          ? window.location.search
          : ''
    if (!raw) return
    const params = new URLSearchParams(raw.startsWith('?') ? raw : `?${raw}`)

    const theme = params.get('theme')
    if (theme === 'light' || theme === 'dark') {
      setThemeMode(theme)
    }

    const panels = params.get('panels')
    if (panels === 'closed' || panels === '0' || panels === 'false') {
      setPanelsOpen(false)
    } else if (panels === 'open' || panels === '1' || panels === 'true') {
      setPanelsOpen(true)
    }

    const stage = params.get('stage') as ProcessStageId | null
    if (stage && VALID_STAGES.includes(stage)) {
      setStage(stage)
    }

    const barrier = params.get('barrier')
    if (barrier && TECH_BARRIER_MAP[barrier]) {
      activateBarrier(barrier)
    }

    const view = params.get('view') as ViewMode | null
    if (view && VALID_VIEW_MODES.includes(view)) {
      setViewMode(view)
    }

    const explode = params.get('explode')
    if (explode !== null) {
      const parsed = Number(explode)
      if (Number.isFinite(parsed)) {
        setExplodeAmount(parsed)
      }
    }

    const clip = params.get('clip')
    if (clip !== null) {
      const parsed = Number(clip)
      if (Number.isFinite(parsed)) {
        setClipRatio(parsed)
      }
    }

    const camera = params.get('camera') as CameraPresetId | null
    if (camera && VALID_CAMERA_PRESETS.includes(camera)) {
      requestCamera(camera)
    }
  }

  return {
    // State
    telemetry,
    history,
    alarms,
    alarmCounts,
    stageId,
    simRunning,
    simSpeed,
    sourceMode,
    wsUrl,
    wsStatus,
    wsStatusDetail,
    viewMode,
    explodeAmount,
    clipRatio,
    layers,
    themeMode,
    selectedPartId,
    hoveredPartId,
    activeBarrierId,
    cameraPreset,
    cameraRequestSeq,
    leftPanelOpen,
    rightPanelOpen,
    correctionsModalOpen,

    // Computed
    currentStageSpec,
    selectedPart,
    activeBarrier,
    highlightedPartIds,
    activeAlarms,
    unackedAlarmCount,
    criticalAlarmCount,
    vacuumDropFault,

    // Actions
    init,
    dispose,
    setStage,
    setSetpoint,
    setSimRunning,
    toggleSimRunning,
    setSimSpeed,
    stepOnce,
    setSourceMode,
    setVacuumDropFault,
    toggleVacuumDropFault,
    clearFaults,
    resetSimulation,
    acknowledgeAlarm,
    acknowledgeAllAlarms,
    setViewMode,
    setExplodeAmount,
    setClipRatio,
    setLayer,
    toggleLayer,
    resetLayers,
    setThemeMode,
    toggleThemeMode,
    requestCamera,
    selectPart,
    setHoveredPart,
    activateBarrier,
    setLeftPanelOpen,
    toggleLeftPanel,
    setRightPanelOpen,
    toggleRightPanel,
    setPanelsOpen,
    togglePanels,
    setCorrectionsModalOpen,
    applyUrlParams,
  }
})
