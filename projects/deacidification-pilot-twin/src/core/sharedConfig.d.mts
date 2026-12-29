import type {
  AlarmRecord,
  BinaryEnum,
  ControlSetpoints,
  ControlTagId,
  EffectiveControls,
  EquipmentId,
  FaultType,
  TagCategory,
} from './tags'

export type ParamValueType = 'number' | 'enum'

export interface SharedParamEntry {
  readonly id: string
  readonly label: string
  readonly unit: string
  readonly default: number
  readonly normal: readonly [number, number]
  readonly allowed: readonly [number, number]
  readonly equipmentId: EquipmentId
  readonly category: TagCategory
  readonly plcAddress: string
  readonly min: number
  readonly max: number
  readonly lowAlarm?: number
  readonly highAlarm?: number
  readonly step?: number
  readonly writable: boolean
  readonly valueType: ParamValueType
  readonly enumMap?: Readonly<Record<number, string>>
  readonly precision: number
  readonly description: string
}

export interface SharedValidationResult {
  ok: boolean
  level: 'ok' | 'normal_warning' | 'allowed_error'
  clampedValue: number
  message?: string
  risks: string[]
}

export interface SharedInterlockResult {
  dryRunTripped: boolean
  psvRelieving: boolean
  offspecDiverted: boolean
  effectiveHomogenizerRpm: number
  effectiveFeedValve: number
  effectiveControls: EffectiveControls
  alarms: AlarmRecord[]
}

export declare const INTERLOCK_THRESHOLDS: {
  readonly DRY_RUN_LEVEL_LOW: 25
  readonly DRY_RUN_LEVEL_RESET: 30
  readonly OVERHEAT_TEMP: 78
  readonly PSV_OPEN_PRESSURE: 30
  readonly VACUUM_LOSS_PRESSURE: -30
  readonly ACID_SPEC_MAX: 2
  readonly MOISTURE_HIGH: 1.2
}

export declare const FAULT_ENUM_MAP: Readonly<Record<FaultType, string>>
export declare const ENUM_PARAM_IDS: readonly string[]
export declare const PARAM_SCHEMA_LIST: readonly SharedParamEntry[]
export declare const PARAM_SCHEMA_MAP: Readonly<Record<string, SharedParamEntry>>
export declare const READ_PARAM_LIST: readonly SharedParamEntry[]
export declare const CONTROL_PARAM_LIST: readonly SharedParamEntry[]

export declare function isEnumParam(id: string): boolean
export declare function toBinaryEnum(value: unknown): BinaryEnum
export declare function clampParamValue(id: string, value: number): number
export declare function createDefaultControls(): ControlSetpoints
export declare function createDefaultTags(): Record<string, number>
export declare function validateControlValue(
  id: ControlTagId | string,
  rawValue: number,
  contextControls?: ControlSetpoints,
): SharedValidationResult
export declare function evaluateInterlocks(
  tags: Record<string, number>,
  controls: ControlSetpoints,
  prevDryRunTripped: boolean,
  now?: number,
): SharedInterlockResult
