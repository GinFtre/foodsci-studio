import type * as THREE from 'three'

export type ThemeMode = 'light' | 'dark'

export type ViewMode = 'assembled' | 'half-cut' | 'full-cut' | 'exploded'

export type CameraPresetId =
  | 'overview'
  | 'drum-core'
  | 'valve-head'
  | 'drum-cutaway'
  | 'scraper-cut'
  | 'trough-rake'
  | 'vacuum-sep'

export type MaterialStreamId =
  | 'water'
  | 'diatomite'
  | 'slurry'
  | 'filtrate'
  | 'vacuum'
  | 'waste'

export type StageId =
  | 'stage-1'
  | 'stage-2a'
  | 'stage-2b'
  | 'stage-3'
  | 'stage-4a'
  | 'stage-4b'
  | string

export type PartRole = 'core' | 'secondary' | 'auxiliary'

export type SceneLayerKey = 'shell' | 'precoat' | 'cake' | 'piping' | 'flowParticles' | 'auxiliary'

export interface LayerVisibilityState {
  shell: boolean
  precoat: boolean
  cake: boolean
  piping: boolean
  flowParticles: boolean
  auxiliary: boolean
}

export function createDefaultLayerVisibility(): LayerVisibilityState {
  return {
    shell: true,
    precoat: true,
    cake: true,
    piping: true,
    flowParticles: true,
    auxiliary: true,
  }
}

export function cloneLayerVisibility(src: LayerVisibilityState): LayerVisibilityState {
  return {
    shell: src.shell,
    precoat: src.precoat,
    cake: src.cake,
    piping: src.piping,
    flowParticles: src.flowParticles,
    auxiliary: src.auxiliary,
  }
}

export interface CameraPose {
  position: [number, number, number]
  target: [number, number, number]
  fov?: number
}

export interface CameraPresetConfig {
  id: CameraPresetId
  label: string
  position: [number, number, number]
  target: [number, number, number]
  fov: number
  description: string
}

export interface ModelLoadState {
  status: 'loading' | 'ready' | 'error'
  progress: number
  nodeCount?: number
  missingNodes?: string[]
  errorMessage?: string
}

export interface PickedPartInfo {
  partId: string
  partName: string
  meshName: string
  unit: string
  role: PartRole
  layer: string
  cameraPreset: CameraPresetId
  barrierIds: string[]
  pipeId?: string
  materialStream?: MaterialStreamId
}

export interface SceneNodeUserData {
  partId?: string
  partName?: string
  unit?: string
  role?: PartRole
  layer?: string
  cameraPreset?: CameraPresetId
  barrierIds?: string[]
  pipeId?: string
  materialStream?: MaterialStreamId
  nonPickable?: boolean
  semanticNodeName?: string
}

export interface PipeTelemetryState {
  active: boolean
  material?: MaterialStreamId
  speed?: number
  reverse?: boolean
}

/**
 * Decoupled telemetry snapshot consumed by the 3D scene engine.
 * Designed to accept rich snapshots from `src/core/` without tight type coupling.
 */
export interface SceneTelemetrySnapshot {
  stage?: StageId
  /** Drum speed (rpm), e.g. 0.5 ~ 3.5 */
  drumRpm?: number
  /** Precoat thickness (mm), 0 ~ 50 */
  precoatThicknessMm?: number
  /** Filter cake presence/thickness (mm), 0 ~ 20 */
  cakeThicknessMm?: number
  /** Trough liquid level (%), 0 ~ 100 */
  troughLevelPct?: number
  /** Separator liquid level (%), 0 ~ 100 */
  separatorLevelPct?: number
  /** Vacuum seal water tank level (%), 0 ~ 100 */
  waterTankLevelPct?: number
  /** Trough liquid stream color override */
  troughMaterial?: MaterialStreamId
  /** Separator liquid stream color override */
  separatorMaterial?: MaterialStreamId
  /** Vacuum gauge pressure (MPa, negative e.g. -0.08) */
  vacuumMpa?: number
  /** Scraper feed rate (um/rev) */
  scraperFeedUmPerRev?: number
  /** Whether scraper & screw conveyor are actively scraping cake */
  scraperActive?: boolean
  /** Whether trough oscillating rake agitator is active */
  agitatorActive?: boolean
  /** Whether 6# water-ring vacuum pump rotor is spinning */
  vacuumPumpRunning?: boolean
  /** Vacuum drop fault alarm active */
  vacuumFault?: boolean
  /** Active pipes list or per-pipe detailed state map */
  activePipes?: string[] | Record<string, boolean | PipeTelemetryState>
  /** Open valves map (valveId or code -> opening 0..1 or boolean) */
  valves?: Record<string, boolean | number>
  /** Running pumps map (pump id -> boolean) */
  pumps?: Record<string, boolean>
  /** Optional generic tags map compatible with PLC/P&ID tag dictionaries (e.g. SI-01, TI-PRECOAT, LI-01, PI-01) */
  tags?: Record<string, number | boolean | string | undefined>
}

export interface SceneCallbacks {
  onSelectPart?: (partId: string | null, info: PickedPartInfo | null) => void
  onHoverPart?: (partId: string | null, info: PickedPartInfo | null) => void
  onModelLoadState?: (state: ModelLoadState) => void
  onCameraChange?: (pose: CameraPose) => void
}

export interface SceneManagerOptions {
  glbUrl?: string
  dracoPath?: string
  initialTheme?: ThemeMode
  initialViewMode?: ViewMode
  initialCamera?: CameraPresetId
}

export interface EquipmentPartContract {
  id: string
  name: string
  unit: string
  role: PartRole
  detailTier: 'hero' | 'standard' | 'simplified'
  layer: string
  originThree: [number, number, number]
  boundsThree: { min: [number, number, number]; max: [number, number, number] }
  meshes: {
    assembled: string[]
    halfCut: string[]
    fullCut: string[]
    exploded: string[]
    all: string[]
  }
  explodeOffset: [number, number, number]
  nodeExplodeOffsets: Record<string, [number, number, number]>
  nodeBoundsThree?: Record<string, { min: [number, number, number]; max: [number, number, number] }>
  fullCutSlideOffsets?: Record<string, [number, number, number]>
  vesselShellYRange?: [number, number]
  movables: Array<{
    node: string
    motion: 'rotate' | 'oscillate' | 'translate'
    axis: 'X' | 'Y' | 'Z'
    pivotWorld?: [number, number, number]
    amplitudeDeg?: number
    frequencyHz?: number
    range?: [number, number]
    drivenBy: string
  }>
  cameraPreset: CameraPresetId
  summary: string
  engineeringDetail: string
  barrierIds: string[]
}

export interface EquipmentTreeContract {
  schemaVersion: number
  project: string
  title: string
  datumDimensions: Record<string, number | number[]>
  cameraPresets: Record<CameraPresetId, CameraPresetConfig>
  lockedMeshNodes: string[]
  parts: EquipmentPartContract[]
}

export interface PortMaterialContract {
  id: MaterialStreamId
  name: string
  shortName: string
  color: string
  emissive: string
  desc: string
}

export interface PortSpecContract {
  portId: string
  partId: string
  meshNode: string | null
  code: string
  role: string
  defaultMaterial: MaterialStreamId
  xyz: [number, number, number]
  normal: [number, number, number]
  diameter: number
  description: string
}

export interface RouteValveContract {
  valveId: string
  code: string
  type: 'manual' | 'auto' | 'throttle'
  xyz: [number, number, number]
}

export interface RouteSpecContract {
  pipeId: string
  name: string
  role: PartRole
  defaultMaterial: MaterialStreamId
  diameter: number
  fromPort: string
  toPort: string
  valves: RouteValveContract[]
  waypoints: [number, number, number][]
}

export interface PortsContract {
  schemaVersion: number
  materials: Record<MaterialStreamId, PortMaterialContract>
  ports: PortSpecContract[]
  routes: RouteSpecContract[]
}

export interface MaterialVisualSnapshot {
  transparent: boolean
  opacity: number
  depthWrite: boolean
  emissiveHex: number
  emissiveIntensity: number
  colorHex: number
  roughness: number
  metalness: number
  side: THREE.Side
}
