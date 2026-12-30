/**
 * Single-source-of-truth domain dictionary for the Precoat Rotary Vacuum Drum Filter Digital Twin.
 * Aligns 100% with docs/contracts/equipment-tree.json, docs/contracts/ports.json,
 * and the verified 4-stage (6-substage) process logic, 6 technical barriers, and 5 drawing corrections.
 */

export type ProcessStageId =
  | 'stage-1'
  | 'stage-2a'
  | 'stage-2b'
  | 'stage-3'
  | 'stage-4a'
  | 'stage-4b'

export type ProcessStageGroupId = 'stage-1' | 'stage-2' | 'stage-3' | 'stage-4'

export type MaterialId = 'water' | 'diatomite' | 'slurry' | 'filtrate' | 'vacuum' | 'waste'

export type CameraPresetId =
  | 'overview'
  | 'drum-core'
  | 'valve-head'
  | 'drum-cutaway'
  | 'scraper-cut'
  | 'trough-rake'
  | 'vacuum-sep'

export type ViewMode = 'assembled' | 'half-cut' | 'full-cut' | 'exploded'

export type ThemeMode = 'light' | 'dark'

export type SimSpeed = 1 | 2 | 5

export type SourceMode = 'local' | 'ws'

export type WsStatus = 'disconnected' | 'connecting' | 'connected' | 'fallback' | 'error'

export interface LayerVisibility {
  shell: boolean
  precoat: boolean
  cake: boolean
  piping: boolean
  flowParticles: boolean
  auxiliary: boolean
}

export type TelemetryTagId =
  | 'PI-01'
  | 'TI-PRECOAT'
  | 'FI-SCRAPER'
  | 'LI-01'
  | 'FI-01'
  | 'SI-01'
  | 'PDI-01'
  | 'SP-V41'

export type SetpointKey = 'FI-SCRAPER' | 'SI-01' | 'SP-V41'

export interface SetpointValues {
  'FI-SCRAPER': number
  'SI-01': number
  'SP-V41': number
}

export type PumpId = 'pump-1' | 'pump-2' | 'pump-3' | 'pump-4' | 'pump-5' | 'pump-6'

export type ValveType = 'manual' | 'throttle' | 'auto'

export type ValveState = 'closed' | 'open' | 'throttled'

export type ValveId =
  | 'valve-1-1'
  | 'valve-1-2'
  | 'valve-1-3'
  | 'valve-2-1'
  | 'valve-2-2'
  | 'valve-5-1'
  | 'valve-5-2'
  | 'valve-4-1'
  | 'valve-5-3'
  | 'valve-6-1'
  | 'valve-a-1'
  | 'valve-a-2'
  | 'valve-a-3'
  | 'valve-c-1'
  | 'valve-d-3'
  | 'valve-e-1'
  | 'valve-e-2'

export type PipeId =
  | 'pipe-1A-p1'
  | 'pipe-p1-agitator'
  | 'pipe-p1-wash'
  | 'pipe-agitator-p2'
  | 'pipe-p2-bypass'
  | 'pipe-p2-drum'
  | 'pipe-3A-drum'
  | 'pipe-drum-p3'
  | 'pipe-p3-agitator'
  | 'pipe-p3-2A'
  | 'pipe-drum-sep'
  | 'pipe-sep-p6'
  | 'pipe-wt-p6'
  | 'pipe-sep-p5'
  | 'pipe-p5-agitator'
  | 'pipe-p5-6A'
  | 'pipe-drain-drum'
  | 'pipe-drain-agitator'
  | 'pipe-drain-wt'

export interface MaterialSpec {
  id: MaterialId
  name: string
  shortName: string
  color: string
  emissive: string
  bgTint: string
  desc: string
}

export const MATERIALS: Readonly<Record<MaterialId, MaterialSpec>> = Object.freeze({
  water: {
    id: 'water',
    name: '清水 / 密封水',
    shortName: '清水/密封水',
    color: '#2B82B8',
    emissive: '#1B5A84',
    bgTint: '#E6F2FA',
    desc: '配制硅藻土悬浮液、水环真空泵工作液及滤布冲洗水',
  },
  diatomite: {
    id: 'diatomite',
    name: '硅藻土悬浮液',
    shortName: '硅藻土浆',
    color: '#B97822',
    emissive: '#8A5614',
    bgTint: '#FBF3E4',
    desc: '硅藻土与清水混匀的助滤剂浆体，用于真空吸附铺设 50mm 预涂层',
  },
  slurry: {
    id: 'slurry',
    name: '待滤原浆液',
    shortName: '待滤原浆',
    color: '#7E4BA8',
    emissive: '#5A337A',
    bgTint: '#F3ECF9',
    desc: '含微细悬浮杂质的待处理原浆料液，由 4# 潜污泵定量送入',
  },
  filtrate: {
    id: 'filtrate',
    name: '合格滤液（清液）',
    shortName: '合格清液',
    color: '#1B8A6B',
    emissive: '#12614B',
    bgTint: '#E5F5F0',
    desc: '穿过滤层并经气液分离后的高澄清度合格清液，送往 6-A',
  },
  vacuum: {
    id: 'vacuum',
    name: '负压抽气 / 气液流',
    shortName: '负压气液流',
    color: '#5A6B7C',
    emissive: '#3C4956',
    bgTint: '#EEF1F5',
    desc: '6# 水环真空泵建立的负压气液混合抽吸与尾气通道',
  },
  waste: {
    id: 'waste',
    name: '槽底排污 / 残渣',
    shortName: '槽底排污',
    color: '#C53A3A',
    emissive: '#8E2626',
    bgTint: '#FBEAEA',
    desc: '批次结束后泵抽不尽的死角底液，排向 5-A 排污收集池',
  },
})

export const MATERIAL_LIST: readonly MaterialSpec[] = Object.freeze(Object.values(MATERIALS))

export interface TagDefinition {
  tag: TelemetryTagId
  name: string
  shortName: string
  unit: string
  normalRange: readonly [number, number]
  allowedRange: readonly [number, number]
  alarmLow?: number
  alarmHigh?: number
  plcAddress: string
  partId: string
  precision: number
  writable?: boolean
  defaultValue: number
  step?: number
  description: string
}

export const TAG_DEFINITIONS: readonly TagDefinition[] = Object.freeze([
  {
    tag: 'PI-01',
    name: '转鼓真空度',
    shortName: '真空度',
    unit: 'kPa',
    normalRange: [-68, -52],
    allowedRange: [-95, 0],
    alarmHigh: -35,
    plcAddress: 'DB2.DBD0',
    partId: 'part-valve-head',
    precision: 1,
    defaultValue: -62.0,
    description: '转鼓内部负压抽吸真空度；高于 -35 kPa（掉压）将引发 50mm 湿硅藻土预涂层垮塌风险。',
  },
  {
    tag: 'TI-PRECOAT',
    name: '硅藻土预涂层厚度',
    shortName: '预涂层厚',
    unit: 'mm',
    normalRange: [12, 50],
    allowedRange: [0, 55],
    alarmLow: 8,
    plcAddress: 'DB2.DBD4',
    partId: 'part-precoat-layer',
    precision: 1,
    defaultValue: 38.0,
    description: '转鼓滤布表面吸附的硅藻土助滤层厚度：预涂期 0→50 mm，过滤期随刮刀进给消耗至 5 mm 安全底膜。',
  },
  {
    tag: 'FI-SCRAPER',
    name: '刮刀微进给速率',
    shortName: '刮刀进给',
    unit: 'μm/rev',
    normalRange: [20, 80],
    allowedRange: [10, 120],
    plcAddress: 'DB2.DBD8',
    partId: 'part-scraper',
    precision: 0,
    writable: true,
    defaultValue: 35,
    step: 1,
    description: '伺服滚珠丝杠驱动硬质合金刮刀的每转微米级径向进刀深度，决定滤面更新速度与助滤剂耗量。',
  },
  {
    tag: 'LI-01',
    name: '主机储液槽液位',
    shortName: '储液槽液位',
    unit: '%',
    normalRange: [45, 68],
    allowedRange: [0, 100],
    alarmLow: 30,
    alarmHigh: 80,
    plcAddress: 'DB2.DBD12',
    partId: 'part-trough',
    precision: 1,
    defaultValue: 58.0,
    description: '转鼓下部 U 型储液槽液位百分比，由 4-1 截止阀进料开度与转鼓抽滤通量动态平衡决定。',
  },
  {
    tag: 'FI-01',
    name: '合格清液过滤通量',
    shortName: '清液通量',
    unit: 'L/h',
    normalRange: [850, 1450],
    allowedRange: [0, 2200],
    alarmLow: 600,
    plcAddress: 'DB2.DBD16',
    partId: 'part-pump-5',
    precision: 0,
    defaultValue: 1180,
    description: '穿过滤层并经气液分离器、5# 低 NPSH 滤液泵送往 6-A 成品口的实时澄清滤液流量。',
  },
  {
    tag: 'SI-01',
    name: '主轴转鼓转速',
    shortName: '转鼓转速',
    unit: 'rpm',
    normalRange: [1.0, 2.6],
    allowedRange: [0.5, 3.5],
    plcAddress: 'DB2.DBD20',
    partId: 'part-drum-skeleton',
    precision: 2,
    writable: true,
    defaultValue: 1.6,
    step: 0.1,
    description: '主轴变频蜗轮减速机驱动转鼓与 16 孔分配转盘的同步旋转速度。',
  },
  {
    tag: 'PDI-01',
    name: '错气盘分配阀压差',
    shortName: '错气盘压差',
    unit: 'kPa',
    normalRange: [1.5, 4.5],
    allowedRange: [0, 15],
    alarmHigh: 6.5,
    plcAddress: 'DB2.DBD24',
    partId: 'part-valve-head',
    precision: 2,
    defaultValue: 2.8,
    description: '旋转 16 孔转盘与静止青铜耐磨错气盘之间的端面密封流通压差，反映流道通畅度与滤层阻力。',
  },
  {
    tag: 'SP-V41',
    name: '4-1 截止阀调节开度',
    shortName: '4-1 阀开度',
    unit: '%',
    normalRange: [40, 75],
    allowedRange: [0, 100],
    plcAddress: 'DB2.DBD28',
    partId: 'part-pump-4',
    precision: 0,
    writable: true,
    defaultValue: 58,
    step: 1,
    description: '待滤原浆进料节流截止阀（4-1）开度设定，直接调控进料速率以稳住储液槽液位 LI-01。',
  },
])

export const TAG_MAP: Readonly<Record<TelemetryTagId, TagDefinition>> = Object.freeze(
  Object.fromEntries(TAG_DEFINITIONS.map((t) => [t.tag, t])) as Record<TelemetryTagId, TagDefinition>,
)

export const DEFAULT_SETPOINTS: Readonly<SetpointValues> = Object.freeze({
  'FI-SCRAPER': TAG_MAP['FI-SCRAPER'].defaultValue,
  'SI-01': TAG_MAP['SI-01'].defaultValue,
  'SP-V41': TAG_MAP['SP-V41'].defaultValue,
})

export function clampTagValue(tag: TelemetryTagId, value: number): number {
  const def = TAG_MAP[tag]
  if (!Number.isFinite(value)) return def.defaultValue
  return Math.max(def.allowedRange[0], Math.min(def.allowedRange[1], value))
}

export interface PumpDefinition {
  id: PumpId
  code: string
  name: string
  plcAddress: string
  partId: string
  role: string
  relatedStages: readonly ProcessStageId[]
}

export const PUMP_DEFINITIONS: readonly PumpDefinition[] = Object.freeze([
  {
    id: 'pump-1',
    code: '1#',
    name: '1# 清水泵',
    plcAddress: 'DB2.DBX32.0',
    partId: 'part-pump-1',
    role: '向助剂搅拌罐定量注水制浆（1-1/1-2），或批次结束后经 1-3 冲洗滤布',
    relatedStages: ['stage-1'],
  },
  {
    id: 'pump-2',
    code: '2#',
    name: '2# 硅藻土泵',
    plcAddress: 'DB2.DBX32.1',
    partId: 'part-pump-2',
    role: '阶段 2A 经 2-1 与 d-3 将硅藻土悬浮液送入主机储液槽铺设 50mm 预涂层',
    relatedStages: ['stage-2a'],
  },
  {
    id: 'pump-3',
    code: '3#',
    name: '3# 残液回流泵',
    plcAddress: 'DB2.DBX32.2',
    partId: 'part-pump-3',
    role: '一泵两用：阶段 2B 经 a-2 回收硅藻土至助剂罐，阶段 4A 经 a-3 回收原浆至 2-A',
    relatedStages: ['stage-2b', 'stage-4a'],
  },
  {
    id: 'pump-4',
    code: '4#',
    name: '4# 潜污泵',
    plcAddress: 'DB2.DBX32.3',
    partId: 'part-pump-4',
    role: '阶段 3 从 3-A 抽送待滤原浆，配合 4-1 截止阀与 c-1 自动阀稳液位进料',
    relatedStages: ['stage-3'],
  },
  {
    id: 'pump-5',
    code: '5#',
    name: '5# 滤液泵',
    plcAddress: 'DB2.DBX32.4',
    partId: 'part-pump-5',
    role: '低 NPSH 真空抽出泵（补正原图漏写）：全真空过滤与预涂期必须连续运行',
    relatedStages: ['stage-2a', 'stage-2b', 'stage-3', 'stage-4a'],
  },
  {
    id: 'pump-6',
    code: '6#',
    name: '6# 真空泵',
    plcAddress: 'DB2.DBX32.5',
    partId: 'part-vac-pump',
    role: '水环式真空泵：从阶段 2A 至 4A 连续抽负压保压，稳住 50mm 预涂层不垮塌',
    relatedStages: ['stage-2a', 'stage-2b', 'stage-3', 'stage-4a'],
  },
])

export const PUMP_MAP: Readonly<Record<PumpId, PumpDefinition>> = Object.freeze(
  Object.fromEntries(PUMP_DEFINITIONS.map((p) => [p.id, p])) as Record<PumpId, PumpDefinition>,
)

export interface ValveDefinition {
  id: ValveId
  code: string
  name: string
  valveType: ValveType
  plcAddress: string
  partId: string
  interlockNote: string
  relatedStages: readonly ProcessStageId[]
}

export const VALVE_DEFINITIONS: readonly ValveDefinition[] = Object.freeze([
  { id: 'valve-1-1', code: '1-1', name: '1-1 清水进水阀', valveType: 'manual', plcAddress: 'DB2.DBX34.0', partId: 'part-pump-1', interlockNote: '阶段 1 注水开启，液位达标即关', relatedStages: ['stage-1'] },
  { id: 'valve-1-2', code: '1-2', name: '1-2 助剂罐进水阀', valveType: 'manual', plcAddress: 'DB2.DBX34.1', partId: 'part-aux-mix-tank', interlockNote: '与 1-3 冲洗支路互斥使用', relatedStages: ['stage-1'] },
  { id: 'valve-1-3', code: '1-3', name: '1-3 冲洗水支路阀', valveType: 'manual', plcAddress: 'DB2.DBX34.2', partId: 'part-wash-header', interlockNote: '常规生产严闭，仅批次间滤布再生冲洗开启', relatedStages: [] },
  { id: 'valve-2-1', code: '2-1', name: '2-1 硅藻土泵进口阀', valveType: 'manual', plcAddress: 'DB2.DBX34.3', partId: 'part-pump-2', interlockNote: '预涂达 50mm 停 2# 泵后同步关闭', relatedStages: ['stage-2a'] },
  { id: 'valve-2-2', code: '2-2', name: '2-2 硅藻土旁通回流阀', valveType: 'manual', plcAddress: 'DB2.DBX34.4', partId: 'part-pump-2', interlockNote: '防沉降旁通回流支路，正常预涂保持关闭', relatedStages: [] },
  { id: 'valve-5-1', code: '5-1', name: '5-1 助剂罐底排污阀', valveType: 'manual', plcAddress: 'DB2.DBX34.5', partId: 'part-aux-mix-tank', interlockNote: '仅检修清罐时排向 5-A', relatedStages: [] },
  { id: 'valve-5-2', code: '5-2', name: '5-2 主机槽底排污阀', valveType: 'manual', plcAddress: 'DB2.DBX34.6', partId: 'part-trough', interlockNote: '阶段 4B 停泵破真空后开启排净槽底死角残渣', relatedStages: ['stage-4b'] },
  { id: 'valve-4-1', code: '4-1', name: '4-1 进料流量调节截止阀', valveType: 'throttle', plcAddress: 'DB2.DBX34.7', partId: 'part-pump-4', interlockNote: '阶段 3 节流调节开度（SP-V41），平衡进料与抽滤液位', relatedStages: ['stage-3'] },
  { id: 'valve-5-3', code: '5-3', name: '5-3 循环水罐排污调节阀', valveType: 'throttle', plcAddress: 'DB2.DBX35.0', partId: 'part-water-tank', interlockNote: '定期置换水环冷却水用，常规运行关闭', relatedStages: [] },
  { id: 'valve-6-1', code: '6-1', name: '6-1 真空泵密封进水阀', valveType: 'throttle', plcAddress: 'DB2.DBX35.1', partId: 'part-vac-pump', interlockNote: '纠错 #5：阶段 2A~4A 开启供工作液，4B 停机必须联锁严关防倒灌', relatedStages: ['stage-2a', 'stage-2b', 'stage-3', 'stage-4a'] },
  { id: 'valve-a-1', code: 'a-1', name: 'a-1 残液回流泵进口自动阀', valveType: 'auto', plcAddress: 'DB2.DBX35.2', partId: 'part-pump-3', interlockNote: '阶段 2B 与 4A 回收槽内余液时开启', relatedStages: ['stage-2b', 'stage-4a'] },
  { id: 'valve-a-2', code: 'a-2', name: 'a-2 硅藻土余液回罐自动阀', valveType: 'auto', plcAddress: 'DB2.DBX35.3', partId: 'part-pump-3', interlockNote: '纠错 #2：与 a-3 严格互斥；仅 2B 开启，4A 锁定关闭严防脏原浆污染助剂罐', relatedStages: ['stage-2b'] },
  { id: 'valve-a-3', code: 'a-3', name: 'a-3 残余原浆回收自动阀', valveType: 'auto', plcAddress: 'DB2.DBX35.4', partId: 'part-pump-3', interlockNote: '纠错 #2：阶段 4A 明确开启送 2-A 收集罐，与 a-2 严格互斥', relatedStages: ['stage-4a'] },
  { id: 'valve-c-1', code: 'c-1', name: 'c-1 原浆进料自动阀', valveType: 'auto', plcAddress: 'DB2.DBX35.5', partId: 'part-pump-4', interlockNote: '与 d-3 互斥；仅阶段 3 正常过滤开启', relatedStages: ['stage-3'] },
  { id: 'valve-d-3', code: 'd-3', name: 'd-3 硅藻土进料自动阀', valveType: 'auto', plcAddress: 'DB2.DBX35.6', partId: 'part-pump-2', interlockNote: '纠错 #1：仅阶段 2A 开启，2B 换向及后续全程严密锁定关闭', relatedStages: ['stage-2a'] },
  { id: 'valve-e-1', code: 'e-1', name: 'e-1 预涂滤液回流自动阀', valveType: 'auto', plcAddress: 'DB2.DBX35.7', partId: 'part-pump-5', interlockNote: '与 e-2 互斥；阶段 2A/2B 走顶管闭路回助剂罐', relatedStages: ['stage-2a', 'stage-2b'] },
  { id: 'valve-e-2', code: 'e-2', name: 'e-2 合格清液外排自动阀', valveType: 'auto', plcAddress: 'DB2.DBX36.0', partId: 'part-pump-5', interlockNote: '与 e-1 互斥；阶段 3/4A 将澄清合格滤液送往 6-A', relatedStages: ['stage-3', 'stage-4a'] },
])

export const VALVE_MAP: Readonly<Record<ValveId, ValveDefinition>> = Object.freeze(
  Object.fromEntries(VALVE_DEFINITIONS.map((v) => [v.id, v])) as Record<ValveId, ValveDefinition>,
)

export const ALL_PIPE_IDS: readonly PipeId[] = Object.freeze([
  'pipe-1A-p1',
  'pipe-p1-agitator',
  'pipe-p1-wash',
  'pipe-agitator-p2',
  'pipe-p2-bypass',
  'pipe-p2-drum',
  'pipe-3A-drum',
  'pipe-drum-p3',
  'pipe-p3-agitator',
  'pipe-p3-2A',
  'pipe-drum-sep',
  'pipe-sep-p6',
  'pipe-wt-p6',
  'pipe-sep-p5',
  'pipe-p5-agitator',
  'pipe-p5-6A',
  'pipe-drain-drum',
  'pipe-drain-agitator',
  'pipe-drain-wt',
])

export interface StagePipeRule {
  material: MaterialId
  direction: 'forward' | 'reverse'
}

export interface ProcessStageSpec {
  id: ProcessStageId
  groupId: ProcessStageGroupId
  stepNumber: string
  shortTitle: string
  subLabel: string
  title: string
  tagline: string
  activePumps: readonly PumpId[]
  openValves: readonly ValveId[]
  throttledValves: readonly ValveId[]
  activePipes: Readonly<Partial<Record<PipeId, StagePipeRule>>>
  drumRotating: boolean
  troughAgitatorOn: boolean
  scraperEnabled: boolean
  vacuumActive: boolean
  auxTankAgitatorOn: boolean
  troughMaterial: MaterialId | 'none'
  separatorMaterial: MaterialId | 'none'
  steps: readonly string[]
}

export const PROCESS_STAGES: readonly ProcessStageSpec[] = Object.freeze([
  {
    id: 'stage-1',
    groupId: 'stage-1',
    stepNumber: '01',
    shortTitle: '配料制浆',
    subLabel: '01 配料制浆',
    title: '01 配料制浆（清水配制硅藻土悬浮液）',
    tagline: '往助剂罐定量注清水并投入 10 包硅藻土连续混匀 10 分钟，主机真空待命。',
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
    steps: [
      '确认 1-3 冲洗支路阀与 2-2 旁通阀关闭，打开 1-1 与 1-2 阀门。',
      '启动 1# 清水泵经 1-A 向助剂搅拌罐定量注水，达设定液位后停泵关阀。',
      '投加约 10 包硅藻土并持续搅拌 10 分钟，制成浓度均匀、无结块悬浮液。',
    ],
  },
  {
    id: 'stage-2a',
    groupId: 'stage-2',
    stepNumber: '02',
    shortTitle: '2A 闭路挂层',
    subLabel: '2A 闭路挂层',
    title: '02 预涂挂层（2A：闭路循环铺设 50mm 滤层）',
    tagline: '真空吸附硅藻土成 50mm 精密滤层，穿透清液经 5# 泵与 e-1 顶管闭路回罐。',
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
    steps: [
      '启动主机转鼓与槽底摆动搅拌耙，确认 c-1、a-1、e-2、2-2 严密关闭。',
      '打开 2-1、d-3、6-1 与 e-1，同步启动 6# 真空泵、2# 硅藻土泵与 5# 滤液泵（补正原图漏写）。',
      '硅藻土在负压下逐层吸附至 50 mm 满厚，滤水经分离器与 e-1 沿顶管回助剂罐复用。',
    ],
  },
  {
    id: 'stage-2b',
    groupId: 'stage-2',
    stepNumber: '02',
    shortTitle: '2B 余液回罐',
    subLabel: '2B 余液回罐与保压换向',
    title: '02 预涂挂层（2B：余液回罐与保压换向）',
    tagline: '6# 真空泵持续保压防滤层垮塌，3# 泵经 a-2 回收余浆，严关 d-3 杜绝串料。',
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
    steps: [
      '达 50 mm 预涂厚度后停 2# 泵，立即关闭 2-1 并严密锁定 d-3 关闭（修正原图笔误）。',
      '6# 真空泵、6-1 与 5# 滤液泵全程保持运行维持负压，死死吸住湿预涂层防垮塌。',
      '开 a-1 与 a-2（严锁 a-3 关闭），启 3# 泵将槽内剩余硅藻土打回助剂罐，随后换向开 e-2 迎原浆。',
    ],
  },
  {
    id: 'stage-3',
    groupId: 'stage-3',
    stepNumber: '03',
    shortTitle: '正常过滤刮料',
    subLabel: '03 正常过滤刮料',
    title: '03 正常连续过滤与微米刮料（默认工况）',
    tagline: '4-1 节流稳液位进原浆、5# 泵经 e-2 外排合格清液，微米刮刀连续削饼换新滤面。',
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
    steps: [
      '确认 d-3、a-1、e-1 严闭，开 c-1 并启 4# 潜污泵从 3-A 进料，精细调节 4-1 开度稳住 LI-01 液位。',
      '原浆在负压下穿过滤层：细微杂质截留表面成紫色滤饼，合格清液经 5# 滤液泵与 e-2 送往 6-A。',
      '自动刮刀按微米级速率（FI-SCRAPER）连续削下滤饼与极薄表层硅藻土，由螺旋输送机外排。',
    ],
  },
  {
    id: 'stage-4a',
    groupId: 'stage-4',
    stepNumber: '04',
    shortTitle: '4A 残液回收',
    subLabel: '4A 残余原浆回收',
    title: '04 残液回收与排污（4A：剩余原浆回送至 2-A）',
    tagline: '刮刀到位停 4# 泵关 c-1，开 a-1 与 a-3（严锁 a-2）将槽内贵重原浆回收至 2-A。',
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
    steps: [
      '刮刀行至 5 mm 底膜限位停进，停 4# 潜污泵并关闭 c-1 切断待滤原浆进料。',
      '打开 a-1 与 a-3 自动阀并严密锁定 a-2 关闭（纠错 #2 防串料），启 3# 泵回收原浆至 2-A。',
      '6# 真空泵与 5# 滤液泵继续吸干鼓面尾液送 6-A，排空吸口以上料液后停 3# 泵。',
    ],
  },
  {
    id: 'stage-4b',
    groupId: 'stage-4',
    stepNumber: '04',
    shortTitle: '4B 槽底排污',
    subLabel: '4B 槽底排污停机',
    title: '04 残液回收与排污（4B：停机联锁关 6-1 与 5-2 排污）',
    tagline: '停真空泵同步严关 6-1 防密封水倒灌，开 5-2 靠重力排净槽底死角残渣至 5-A。',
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
    steps: [
      '停转鼓与搅拌耙，破真空并停 6# 真空泵与 5# 滤液泵，同步联锁关闭 6-1 密封水阀与 e-2（纠错 #5）。',
      '拧开主机槽底 5-2 排污阀，将 3# 泵抽不尽的死角残液与沉渣排入 5-A 收集池。',
      '排空关闭 5-2 后批次结束；如需清洗滤布，再启 1# 清水泵经 1-3 喷淋冲洗。',
    ],
  },
])

export const PROCESS_STAGE_MAP: Readonly<Record<ProcessStageId, ProcessStageSpec>> = Object.freeze(
  Object.fromEntries(PROCESS_STAGES.map((s) => [s.id, s])) as Record<ProcessStageId, ProcessStageSpec>,
)

export const DEFAULT_STAGE_ID: ProcessStageId = 'stage-3'

export interface TechBarrier {
  id: string
  code: 'B-01' | 'B-02' | 'B-03' | 'B-04' | 'B-05' | 'B-06'
  title: string
  level: '极高' | '高'
  analogy: string
  whyHard: string
  consequence: string
  solution: string
  focusParts: readonly string[]
  cameraPreset: CameraPresetId
  recommendedCutaway: 'half' | 'full'
  recommendedViewMode: ViewMode
  recommendedStage: ProcessStageId
}

export const TECH_BARRIERS: readonly TechBarrier[] = Object.freeze([
  {
    id: 'barrier-precoat-collapse',
    code: 'B-01',
    title: '50mm 硅藻土预涂层均匀成膜与“瞬时保压防垮塌”',
    level: '极高',
    analogy: '就像往一只不停旋转的大水桶外壁糊上一层 5 厘米厚的湿泥沙，全靠桶里吸气拉住它；只要吸气稍微松一口气，整层湿泥沙就会瞬间滑落塌方。',
    whyHard: '一方面须在轴向与周向形成厚度公差毫米级、无龟裂的 50 mm 预涂层；另一方面从 2A 挂层结束、2B 排空槽内余液到 3 换进原浆的“空槽换液窗口期”，湿滤饼失去槽内浮力托举，完全依靠 6# 真空泵持续负压附着在滤布上。',
    consequence: '换向瞬间哪怕真空度跌破 -35 kPa 持续 1~2 秒，湿硅藻土层就会裂纹短路甚至整块塌饼脱落，导致脏原浆直穿滤布污染 6-A 成品清液，整批助滤剂报废停机清洗。',
    solution: '配置真空稳压缓冲与变频真空闭环，PLC 硬联锁写死“换液不停 6# 真空泵与 5# 滤液泵”，并在左端青铜错气盘内做浸没区/吸干区/刮料区独立分区真空分配。',
    focusParts: ['part-precoat-layer', 'part-drum-skeleton', 'part-valve-head', 'part-agitator-rake', 'part-vac-pump', 'part-pump-2', 'part-pump-3'],
    cameraPreset: 'drum-cutaway',
    recommendedCutaway: 'full',
    recommendedViewMode: 'full-cut',
    recommendedStage: 'stage-2b',
  },
  {
    id: 'barrier-micron-scraper',
    code: 'B-02',
    title: '微米级自动刮刀进给与大型转鼓超精密同轴度',
    level: '极高',
    analogy: '相当于在一只直径近两米、重达数吨的旋转钢鼓上削苹果皮，要求每一圈只削掉比头发丝还细的 0.03 毫米表皮，既不漏削脏皮，也绝不啃伤滤布。',
    whyHard: '胶体与微米杂质会瞬间糊死硅藻土最外层 20~100 μm 微孔，刮刀必须随转鼓每转精确进刀 10~120 μm。两米宽刀口要均匀切到如此薄的一层，转鼓圆度、主轴同轴度与刀架抗弯刚度必须控制在 <= 0.15 mm。',
    consequence: '一旦转鼓偏心或刀架刚度不足，就会出现“一侧削空导致通量断崖暴跌、一侧啃深提前削光 50 mm 硅藻土甚至划破滤布漏料”的严重事故。',
    solution: '转鼓退火后一次装夹数控精车配重型调心滚子轴承；刮刀采用碳化钨硬质合金斜刃 + 无背隙滚珠丝杠 + 伺服步进驱动，并在剩余 5 mm 安全底膜处设置机械硬限位自动退刀。',
    focusParts: ['part-scraper', 'part-screw-conveyor', 'part-drum-skeleton', 'part-filter-cloth', 'part-precoat-layer', 'part-filter-cake', 'part-frame-base', 'part-drive-motor'],
    cameraPreset: 'scraper-cut',
    recommendedCutaway: 'half',
    recommendedViewMode: 'half-cut',
    recommendedStage: 'stage-3',
  },
  {
    id: 'barrier-level-balance',
    code: 'B-03',
    title: '进料速率与抽滤速率的液位动态平衡',
    level: '高',
    analogy: '就像一边往滤网盆里倒豆浆、一边在底下抽汁：倒太快立刻满溢，倒太慢滤网露在空气里吸进大量空气把滤层吹裂。',
    whyHard: '阶段 3 正常过滤时原浆固含量与黏度持续波动，且刮刀进刀量变化会改变实时抽滤通量 FI-01。单靠人工拧 4-1 截止阀存在滞后与过调振荡，极难把槽液位 LI-01 稳定在 45%~68% 最佳浸没区。',
    consequence: '液位过高漫槽溢流或冲刷未成形滤饼；液位过低导致转鼓浸没角锐减、空气穿透薄弱区引发真空度剧烈波动与预涂层干裂。',
    solution: 'U 型储液槽配置抗泡沫雷达液位计，与 4-1 调节阀及 4# 潜污泵组成 PID 自动稳液位闭环，叠加高液位溢流保护与低液位报警联锁。',
    focusParts: ['part-trough', 'part-pump-4', 'part-pump-5', 'part-filter-cake'],
    cameraPreset: 'trough-rake',
    recommendedCutaway: 'half',
    recommendedViewMode: 'half-cut',
    recommendedStage: 'stage-3',
  },
  {
    id: 'barrier-vacuum-cavitation',
    code: 'B-04',
    title: '高真空下的气液彻底分离与水环泵防气蚀/防倒灌',
    level: '高',
    analogy: '气液分离器内部如同极低压舱，5# 滤液泵要在水随时沸腾起泡的负压里硬抽出清液，同时 6# 真空泵绝对不能喝进一口滤液或停机倒灌水。',
    whyHard: '分离器内维持 -60 至 -85 kPa 强负压，普通离心泵极易汽蚀空转；气液夹带泡沫若进入 6# 真空泵将引发液击闷车；停机时若未立即关闭 6-1 密封水阀，循环水会在余负压下倒灌淹泵。',
    consequence: '5# 泵气蚀损毁、分离器液位暴涨淹没抽气口，6# 水环泵吸入硬液烧电机或断轴，停机倒灌还会污染洁净循环水罐。',
    solution: '5# 泵选用真空工况专用低 NPSH 滤液泵；分离器内置切向导流筒、双层人字折流板与丝网除沫器；6# 真空泵与 6-1 密封水阀执行“停泵即闭水+破真空”硬联锁。',
    focusParts: ['part-separator', 'part-vac-pump', 'part-water-tank', 'part-pump-5', 'part-valve-head'],
    cameraPreset: 'vacuum-sep',
    recommendedCutaway: 'full',
    recommendedViewMode: 'full-cut',
    recommendedStage: 'stage-3',
  },
  {
    id: 'barrier-slurry-interlock',
    code: 'B-05',
    title: '易沉降悬浮液的防堵、防沉淀与多阀防串料联锁',
    level: '高',
    analogy: '硅藻土浆液静置几分钟就会像泥沙沉底板结，而且全系统有多组共用干管的分叉阀门，开错任意一对就会把脏原浆串进净料罐。',
    whyHard: '硅藻土属快沉降悬浮体，流速低于临界沉降速度即堵管；同时存在三组高危互斥阀对：d-3/c-1、a-2/a-3、e-1/e-2。原纸质图纸靠人工记忆操作导致 d-3 误开、a-3 漏写等高危缺陷。',
    consequence: '管路沉降堵死需拆法兰疏通；阀门误开导致脏原浆串入助剂罐或浑浊预涂液排入 6-A 成品储罐，引发整批报废。',
    solution: '配置槽底弧形摆动搅拌耙、2-2 防沉降旁通回流线与大曲率弯头；全部关键换向阀升级为带双限位反馈的自动阀，由 PLC 执行“先关后开”硬互斥联锁。',
    focusParts: ['part-agitator-rake', 'part-pump-2', 'part-pump-3', 'part-aux-mix-tank'],
    cameraPreset: 'trough-rake',
    recommendedCutaway: 'half',
    recommendedViewMode: 'half-cut',
    recommendedStage: 'stage-2b',
  },
  {
    id: 'barrier-zero-waste-drain',
    code: 'B-06',
    title: '高价值/高危浆液的残液零浪费回收与死角排污设计',
    level: '高',
    analogy: '如同喝完一杯昂贵的浓稠果昔，既要用回流泵把能回收的 95% 全部收回，又要让槽底做大坡度斜底，拧开底塞一冲即净零死角。',
    whyHard: '精细化工与发酵制药场景中单槽容积达数百升，直接排污损失巨大且危废负荷高；但低液位抽吸极易吸空漩涡气缚，留下厚重残渣板结槽底。',
    consequence: '有效物料收率下降、环保 COD 飙升；残留固相在槽底硬化结晶后，下批启动槽底摆动搅拌耙极易卡死断轴。',
    solution: '采用“两段式排空”：4A 由 3# 泵经 a-1/a-3 回收 90% 以上原浆至 2-A；U 型槽底设最低点 5-2 排污法兰在 4B 重力排净至 5-A，再由顶置喷淋集管完成原位清洗（CIP）。',
    focusParts: ['part-trough', 'part-pump-3', 'part-wash-header', 'part-pump-1'],
    cameraPreset: 'trough-rake',
    recommendedCutaway: 'half',
    recommendedViewMode: 'half-cut',
    recommendedStage: 'stage-4a',
  },
])

export const TECH_BARRIER_MAP: Readonly<Record<string, TechBarrier>> = Object.freeze(
  Object.fromEntries(TECH_BARRIERS.map((b) => [b.id, b])),
)

export interface EngineeringCorrection {
  id: string
  index: string
  severity: '严重逻辑纠错' | '防串料补全' | '关键设备补全' | '支路说明补全' | '停机安全补全'
  title: string
  originalText: string
  issue: string
  fix: string
  relatedValves: readonly ValveId[]
  relatedPumps: readonly PumpId[]
  recommendedStage: ProcessStageId
}

export const ENGINEERING_CORRECTIONS: readonly EngineeringCorrection[] = Object.freeze([
  {
    id: 'corr-d3-typo',
    index: '01',
    severity: '严重逻辑纠错',
    title: '修正预涂结束末尾误写“打开 d-3 阀门”的危险笔误',
    originalText: '原图左下角第 8 步末尾写为：“关闭 a-1、a-2、d-3、e-1 阀门，打开 d-3 阀门，打开 e-2 阀门”。',
    issue: '预涂与余液回罐均已完毕，随后将开 c-1 进待滤原浆。若误开 d-3，4# 潜污泵打入的原浆会倒串进 2# 硅藻土管路污染助剂系统并泄压。',
    fix: '阶段 2B 换向收尾及阶段 3 过滤全程严格锁定 d-3 关闭，仅执行关 e-1、开 e-2 的清液外排换向。',
    relatedValves: ['valve-d-3', 'valve-c-1', 'valve-e-1', 'valve-e-2'],
    relatedPumps: ['pump-2', 'pump-4'],
    recommendedStage: 'stage-2b',
  },
  {
    id: 'corr-a3-a2-omission',
    index: '02',
    severity: '防串料补全',
    title: '补全过滤残液回收阶段“开 a-3、关 a-2”的互斥联锁',
    originalText: '原图右下角第 6 步仅写：“打开 a-1 阀门，打开 3# 残液回流泵把主机储液槽浆液打回浆液收集罐里”。',
    issue: '3# 泵出口分接 a-2（回助剂罐）与 a-3（去 2-A 浆液收集罐）。漏开 a-3 会憋泵过载，漏关 a-2 会将脏原浆直接打入洁净助剂搅拌罐。',
    fix: '阶段 4A 强制开启 a-1 与 a-3，并联锁锁定 a-2 关闭，确保剩余原浆唯一送回 2-A 收集罐。',
    relatedValves: ['valve-a-1', 'valve-a-2', 'valve-a-3'],
    relatedPumps: ['pump-3'],
    recommendedStage: 'stage-4a',
  },
  {
    id: 'corr-pump5-omission',
    index: '03',
    severity: '关键设备补全',
    title: '补全全流程中漏写的“5# 滤液泵”启停控制',
    originalText: '原图预涂与浆液过滤两段文字说明中，全程只字未提 5# 滤液泵的启停时机。',
    issue: '气液分离器处于 -60~-85 kPa 强负压，清液无法自流排出；若不随 6# 真空泵联动启动 5# 滤液泵，分离器数分钟内即满液倒灌进真空泵。',
    fix: '阶段 2A/2B 联动运行 5# 滤液泵经 e-1 闭路回水；阶段 3/4A 保持运行经 e-2 送 6-A 成品清液；阶段 4B 随真空泵同步停机。',
    relatedValves: ['valve-e-1', 'valve-e-2'],
    relatedPumps: ['pump-5', 'pump-6'],
    recommendedStage: 'stage-3',
  },
  {
    id: 'corr-wash-auxiliary',
    index: '04',
    severity: '支路说明补全',
    title: '补全 1-3 / 1-4 / 4-A 冲洗支路与 2-2 / 5-1 / 5-3 辅助阀用途',
    originalText: '原图纸面绘有 1-3、2-2、5-1、5-3 与 4-A 接口，但文字步骤几乎留白。',
    issue: '操作与审查人员容易误判悬空支路为画错或遗漏工艺。',
    fix: '明确工程角色：1-3 供转鼓顶置喷淋集管作批次间滤布 CIP 冲洗；2-2 为 2# 泵防沉降旁通；5-1、5-3 分别为助剂罐与循环水罐检修排污阀。',
    relatedValves: ['valve-1-3', 'valve-2-2', 'valve-5-1', 'valve-5-3'],
    relatedPumps: ['pump-1', 'pump-2'],
    recommendedStage: 'stage-1',
  },
  {
    id: 'corr-6-1-backflow',
    index: '05',
    severity: '停机安全补全',
    title: '补全停机必关 6-1 密封水阀防倒灌，并注明水环回水简化',
    originalText: '原图右下角第 8 步仅写：“关闭真空泵，浆液过滤操作流程完毕”，未提 6-1 联锁关闭。',
    issue: '停 6# 水环真空泵时若不立即关闭 6-1 并破真空，循环水会在管道余负压下倒灌充满泵腔与分离器，下次启动极易闷车烧电机。',
    fix: '阶段 4B 停机强制联锁关闭 6-1 密封水阀与 e-2 并破真空；并在循环水罐说明中标注原图对闭式水环回水路的简化示意。',
    relatedValves: ['valve-6-1', 'valve-5-2', 'valve-e-2'],
    relatedPumps: ['pump-6', 'pump-5'],
    recommendedStage: 'stage-4b',
  },
])

export interface CameraPresetMeta {
  id: CameraPresetId
  label: string
  description: string
}

export const CAMERA_PRESET_LIST: readonly CameraPresetMeta[] = Object.freeze([
  { id: 'overview', label: '总览', description: '整机四分之三标准英雄视角，主机与正面刮刀居 C 位' },
  { id: 'drum-core', label: '转鼓核心', description: '转鼓真空过滤机主机精密特写' },
  { id: 'valve-head', label: '错气盘阀头', description: '旋转错气盘青铜耐磨盘、16 孔转盘与压缩弹簧端盖特写' },
  { id: 'drum-cutaway', label: '内部管束剖面', description: '四层阶梯剖面与内部 16 扇区弯曲集液抽吸管束特写' },
  { id: 'scraper-cut', label: '微米刮刀口', description: '滚珠丝杠、双导轨、斜刃刮刀削饼口与螺旋输送机特写' },
  { id: 'trough-rake', label: '搅拌耙剖面', description: 'U 型储液槽前剖面与弧形摆动搅拌耙特写' },
  { id: 'vacuum-sep', label: '气液分离', description: '气液分离器半剖双层除雾板与 6# 水环真空泵特写' },
])

export function createDefaultLayers(): LayerVisibility {
  return {
    shell: true,
    precoat: true,
    cake: true,
    piping: true,
    flowParticles: true,
    auxiliary: true,
  }
}
