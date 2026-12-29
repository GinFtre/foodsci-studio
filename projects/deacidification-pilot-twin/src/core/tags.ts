import {
  CONTROL_PARAM_LIST,
  ENUM_PARAM_IDS,
  FAULT_ENUM_MAP,
  PARAM_SCHEMA_LIST,
  PARAM_SCHEMA_MAP,
  READ_PARAM_LIST,
  type ParamSchemaEntry,
  type ParamValueType,
} from './paramSchema'

export type EquipmentId =
  | 'RAW_OIL_TANK'
  | 'PREMIX_TANK'
  | 'VACUUM_CONDENSER'
  | 'REACTOR_100L'
  | 'SETTLER_1'
  | 'SETTLER_2'
  | 'RECOVERY_TANK'
  | 'FINISHED_TANK'

export type TagCategory = 'level' | 'temperature' | 'pressure' | 'analytical' | 'speed' | 'safety' | 'control'

/** Strictly integer binary enum encoding (0 | 1); interpolation and loose > 0.5 checks are forbidden. */
export type BinaryEnum = 0 | 1

export type TagQuality = 'ok' | 'stale' | 'bad' | 'disconnected'

export interface TagDefinition {
  id: string
  label: string
  unit: string
  equipmentId: EquipmentId
  category: TagCategory
  plcAddress: string
  default: number
  normal: readonly [number, number]
  allowed: readonly [number, number]
  min: number
  max: number
  lowAlarm?: number
  highAlarm?: number
  step?: number
  writable?: boolean
  valueType: ParamValueType
  enumMap?: Readonly<Record<number, string>>
  precision: number
  description: string
}

export interface EquipmentMeta {
  id: EquipmentId
  code: string
  name: string
  subtitle: string
  role: string
  cameraPreset: 'overview' | 'feed' | 'reactor' | 'settlers' | 'recovery' | 'finished'
}

export const EQUIPMENT_LIST: EquipmentMeta[] = [
  {
    id: 'RAW_OIL_TANK',
    code: 'V-101',
    name: '原料油罐',
    subtitle: '待脱酸油脂供料',
    role: '储存高酸价毛油，经计量泵定量送入反应釜投料口。',
    cameraPreset: 'feed',
  },
  {
    id: 'PREMIX_TANK',
    code: 'V-102',
    name: '甘油-酶预混罐',
    subtitle: '甘油与脂肪酶预混',
    role: '带顶置搅拌与控温，按比例制备甘油-酶催化乳液并泵入反应釜。',
    cameraPreset: 'feed',
  },
  {
    id: 'VACUUM_CONDENSER',
    code: 'VC-101',
    name: '冷凝捕集与真空系统',
    subtitle: '负压稳压连续除水',
    role: '抽真空排出酯化生成水，经冷凝捕集计量以推动脱酸平衡右移。',
    cameraPreset: 'reactor',
  },
  {
    id: 'REACTOR_100L',
    code: 'R-201',
    name: '100 L 三电机反应釜',
    subtitle: '界面强化脱酸核心',
    role: '中轴机械搅拌配两侧高速剪切均质，夹套温控与在线多参数探头全集成。',
    cameraPreset: 'reactor',
  },
  {
    id: 'SETTLER_1',
    code: 'S-301',
    name: '一级静置分层罐',
    subtitle: '夹套加热 + 玻璃视窗',
    role: '油-甘油酶双相重力沉降初分，中侧抽上层油、锥底排甘油-酶。',
    cameraPreset: 'settlers',
  },
  {
    id: 'SETTLER_2',
    code: 'S-302',
    name: '二级静置分层罐',
    subtitle: '深度分相 + 玻璃视窗',
    role: '进一步脱除夹带酶相，上层合格脱酸油送成品罐，锥底酶相汇合回收。',
    cameraPreset: 'settlers',
  },
  {
    id: 'RECOVERY_TANK',
    code: 'V-401',
    name: '甘油-酶回收罐',
    subtitle: '搅拌混合 / 循环套用',
    role: '收集两级锥底甘油-酶相，混匀调温后经顶部回流管套用回反应釜。',
    cameraPreset: 'recovery',
  },
  {
    id: 'FINISHED_TANK',
    code: 'V-501',
    name: '成品罐',
    subtitle: '脱酸成品油常温储存',
    role: '常温储存脱酸油，终检合格去灌装，复检不合格则回流至一级静置罐。',
    cameraPreset: 'finished',
  },
]

/** 28 read-only P&ID instrument tags, sourced directly from the unified 36-parameter dictionary. */
export const TAG_DEFINITIONS: TagDefinition[] = READ_PARAM_LIST.map((entry: ParamSchemaEntry) => ({
  id: entry.id,
  label: entry.label,
  unit: entry.unit,
  equipmentId: entry.equipmentId,
  category: entry.category,
  plcAddress: entry.plcAddress,
  default: entry.default,
  normal: entry.normal,
  allowed: entry.allowed,
  min: entry.min,
  max: entry.max,
  lowAlarm: entry.lowAlarm,
  highAlarm: entry.highAlarm,
  step: entry.step,
  writable: entry.writable,
  valueType: entry.valueType,
  enumMap: entry.enumMap,
  precision: entry.precision,
  description: entry.description,
}))

/** 8 writable control setpoint definitions, sourced from the unified 36-parameter dictionary. */
export const CONTROL_DEFINITIONS: TagDefinition[] = CONTROL_PARAM_LIST.map((entry: ParamSchemaEntry) => ({
  id: entry.id,
  label: entry.label,
  unit: entry.unit,
  equipmentId: entry.equipmentId,
  category: entry.category,
  plcAddress: entry.plcAddress,
  default: entry.default,
  normal: entry.normal,
  allowed: entry.allowed,
  min: entry.min,
  max: entry.max,
  step: entry.step,
  writable: entry.writable,
  valueType: entry.valueType,
  enumMap: entry.enumMap,
  precision: entry.precision,
  description: entry.description,
}))

export type ControlTagId =
  | 'SP_FEED_VALVE'
  | 'SP_AGITATOR_RPM'
  | 'SP_HOMOGENIZER_RPM'
  | 'SP_REACTOR_TEMP'
  | 'SP_VACUUM_KPA'
  | 'SP_DISCHARGE_VALVE'
  | 'SP_RECYCLE_ENZYME'
  | 'SP_OFFSPEC_RETURN'

export interface ControlSetpoints {
  SP_FEED_VALVE: number
  SP_AGITATOR_RPM: number
  SP_HOMOGENIZER_RPM: number
  SP_REACTOR_TEMP: number
  SP_VACUUM_KPA: number
  SP_DISCHARGE_VALVE: number
  SP_RECYCLE_ENZYME: BinaryEnum
  SP_OFFSPEC_RETURN: BinaryEnum
}

/** Actual executed actuator setpoints after interlock clamping (decoupled from SP and PV). */
export interface EffectiveControls {
  SP_FEED_VALVE: number
  SP_AGITATOR_RPM: number
  SP_HOMOGENIZER_RPM: number
  SP_REACTOR_TEMP: number
  SP_VACUUM_KPA: number
  SP_DISCHARGE_VALVE: number
  SP_RECYCLE_ENZYME: BinaryEnum
  SP_OFFSPEC_RETURN: BinaryEnum
}

export interface RampTask {
  tagId: ControlTagId
  startValue: number
  targetValue: number
  durationSec: number
  elapsedSec: number
  startedAtSimSec: number
}

export interface BatchLedgerSnapshot {
  batchId: string
  elapsedSec: number
  initialAcidValue: number
  currentAcidValue: number
  deacidificationRatePct: number
  dehydratedWaterL: number
  estimatedEnergyKwh: number
  energyNote: string
  lastLi04L: number
}

export type FaultType = 'NONE' | 'LOW_LEVEL_DRY_RUN' | 'VACUUM_LOSS' | 'JACKET_OVERHEAT' | 'OFFSPEC_ACID'

export interface AlarmRecord {
  id: string
  tagId: string
  equipmentId: EquipmentId
  severity: 'warning' | 'critical'
  message: string
  timestamp: number
}

export interface PipeFlows {
  feedOil: number       // 原料油 + 预混液进料 (0..1)
  vacuumExhaust: number // 抽真空脱水气流 (0..1)
  reactorOut: number    // 反应釜出料至一级静置 (0..1)
  stage1Oil: number     // 一级上层油至二级静置 (0..1)
  stage2Oil: number     // 二级上层脱酸油入成品罐 (0..1)
  enzymeCollect: number // 两级锥底甘油-酶汇合入回收罐 (0..1)
  enzymeRecycle: number // 甘油-酶循环套用回流至反应釜 (0..1)
  finishedFill: number  // 成品罐出料灌装 (0..1)
  offspecReturn: number // 复检不合格油回流至一级静置罐 (0..1)
}

export interface PlantSnapshot {
  timestamp: number
  simTimeSec: number
  tags: Record<string, number>
  controls: ControlSetpoints
  effectiveControls: EffectiveControls
  tagQuality: TagQuality
  flows: PipeFlows
  alarms: AlarmRecord[]
  interlocks: {
    dryRunTripped: boolean
    psvRelieving: boolean
    offspecDiverted: boolean
  }
  activeFault: FaultType
  activeRamps: RampTask[]
  batchLedger: BatchLedgerSnapshot
}

export const TAG_MAP: Record<string, TagDefinition> = Object.fromEntries(
  TAG_DEFINITIONS.map((t) => [t.id, t]),
)

export const ALL_PARAM_MAP: Readonly<Record<string, ParamSchemaEntry>> = PARAM_SCHEMA_MAP

export {
  CONTROL_PARAM_LIST,
  ENUM_PARAM_IDS,
  FAULT_ENUM_MAP,
  PARAM_SCHEMA_LIST,
  PARAM_SCHEMA_MAP,
  READ_PARAM_LIST,
}
