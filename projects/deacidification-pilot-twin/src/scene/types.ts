import type { EquipmentId, PipeFlows } from '@/core/tags'

/** 画面视觉主题模式：暗夜电影工业展台 / 洁净浅棚 */
export type ThemeMode = 'dark' | 'light'

/** 相机预设机位键（与 R00/CameraRig 对齐） */
export type CameraPresetKey = 'overview' | 'feed' | 'reactor' | 'settlers' | 'recovery' | 'finished'

/** 9 路工艺流道键（与 src/core/tags.ts PipeFlows 严格一致） */
export type FlowKey = keyof PipeFlows

/** R03 四态视图模式：总览 / 单机隔离 / 前向 120° 工程半剖 / 爆炸拆解 */
export type ViewMode = 'overview' | 'solo' | 'cutaway120' | 'explode'

/** 液相图层三档显示状态：实体 / 半透明(0.35) / 隐藏 */
export type LiquidDisplayMode = 'solid' | 'translucent' | 'hidden'

/** 6 类工艺语义图层键（与 contracts/equipment-tree.json layers 严格一致） */
export type SemanticLayerKey =
  | 'shell'
  | 'jacket'
  | 'liquid'
  | 'internals'
  | 'instruments'
  | 'pipes'

export const SEMANTIC_LAYER_KEYS: readonly SemanticLayerKey[] = [
  'shell',
  'jacket',
  'liquid',
  'internals',
  'instruments',
  'pipes',
] as const

/** 管网流向箭头高亮策略：仅高亮选中关联流路 / 全厂高亮 / 关闭 */
export type FlowHighlightMode = 'selected' | 'all' | 'off'

/** 6 类语义图层可见性状态 */
export interface LayerVisibilityState {
  shell: boolean
  jacket: boolean
  liquid: LiquidDisplayMode
  internals: boolean
  instruments: boolean
  pipes: boolean
}

export function createDefaultLayerVisibility(): LayerVisibilityState {
  return {
    shell: true,
    jacket: true,
    liquid: 'solid',
    internals: true,
    instruments: true,
    pipes: true,
  }
}

export function cloneLayerVisibility(layers: LayerVisibilityState): LayerVisibilityState {
  return {
    shell: layers.shell,
    jacket: layers.jacket,
    liquid: layers.liquid,
    internals: layers.internals,
    instruments: layers.instruments,
    pipes: layers.pipes,
  }
}

/** 3D 穿透拾取命中的子部件/管段/仪表描述 */
export interface PickedSubpart {
  /** Three.js 节点名或管段/仪表唯一键 */
  nodeName: string
  /** 面向操作员的中文子部件名称 */
  label: string
  /** 归属工艺设备稳定键（主设备或管段主归属设备） */
  equipmentId: EquipmentId | null
  /** 所属语义图层 */
  layer: SemanticLayerKey
  /** 关联的 P&ID 读点或控制位号（如 AI-01、SI-01A、PSV-01、LG-01） */
  tagId?: string
  /** 若命中管网，对应的路由或阀泵编号（如 RT-01-FEED-MAIN、FV-FEED-01） */
  pipeId?: string
  /** 若命中管网，对应的 9 路流道键 */
  flowKey?: FlowKey
  /** 可选补充说明，用于 TagInspector 展示 */
  description?: string
}

/**
 * Three.js 场景节点 userData 约定（由 Blender glTF extras、vessels.ts、pipes.ts、fieldMeters.ts 共用）。
 * 注意：中性变换容器（如 EXPLODE_TOP_R201）必须设 layer: null，仅对叶网格生效图层显隐。
 */
export interface SceneNodeUserData {
  equipmentId?: EquipmentId
  layer?: SemanticLayerKey | null
  movableAxis?: 'X' | 'Y' | 'Z' | null
  portId?: string
  subpartLabel?: string
  tagId?: string
  pipeId?: string
  flowKey?: FlowKey
  explodeOffset?: [number, number, number]
  /** 设为 true 时不参与 Raycaster 拾取（例如门式管架、护栏、选框光环） */
  nonPickable?: boolean
  description?: string
}

/** 相机空间姿态快照（用于 viewStateStack 压栈与 Esc 精确还原） */
export interface CameraPose {
  position: [number, number, number]
  target: [number, number, number]
}

/** GLB 模型加载状态与程序化回退诊断信息 */
export interface ModelLoadState {
  source: 'loading' | 'glb' | 'procedural-fallback'
  url: string
  error?: string
  nodeCount?: number
}

/** R06 渲染性能监控指标（供调试 HUD 与性能治理展示） */
export interface ScenePerfStats {
  fps: number
  frameMs: number
  drawCalls: number
  triangles: number
  jsHeapMb: number | null
  degradeLevel: 0 | 1 | 2
}

/** R06 WebGL 上下文异常与恢复状态 */
export interface WebGLContextState {
  lost: boolean
  reason?: string
  recoveredAt?: number
}
