import {
  CONTROL_PARAM_LIST as SHARED_CONTROL_PARAM_LIST,
  ENUM_PARAM_IDS as SHARED_ENUM_PARAM_IDS,
  FAULT_ENUM_MAP as SHARED_FAULT_ENUM_MAP,
  INTERLOCK_THRESHOLDS as SHARED_INTERLOCK_THRESHOLDS,
  PARAM_SCHEMA_LIST as SHARED_PARAM_SCHEMA_LIST,
  PARAM_SCHEMA_MAP as SHARED_PARAM_SCHEMA_MAP,
  READ_PARAM_LIST as SHARED_READ_PARAM_LIST,
  clampParamValue as sharedClampParamValue,
  createDefaultControls as sharedCreateDefaultControls,
  createDefaultTags as sharedCreateDefaultTags,
  isEnumParam as sharedIsEnumParam,
  toBinaryEnum as sharedToBinaryEnum,
  validateControlValue as sharedValidateControlValue,
  type ParamValueType,
  type SharedParamEntry,
  type SharedValidationResult,
} from './sharedConfig.mjs'
import type { ControlSetpoints, ControlTagId } from './tags'

export type { ParamValueType }
export type ParamSchemaEntry = SharedParamEntry
export type ControlValidationResult = SharedValidationResult

export const INTERLOCK_THRESHOLDS = SHARED_INTERLOCK_THRESHOLDS
export const FAULT_ENUM_MAP = SHARED_FAULT_ENUM_MAP
export const ENUM_PARAM_IDS = SHARED_ENUM_PARAM_IDS
export const PARAM_SCHEMA_LIST: readonly ParamSchemaEntry[] = SHARED_PARAM_SCHEMA_LIST
export const PARAM_SCHEMA_MAP: Readonly<Record<string, ParamSchemaEntry>> = SHARED_PARAM_SCHEMA_MAP
export const READ_PARAM_LIST: readonly ParamSchemaEntry[] = SHARED_READ_PARAM_LIST
export const CONTROL_PARAM_LIST: readonly ParamSchemaEntry[] = SHARED_CONTROL_PARAM_LIST

export const isEnumParam = sharedIsEnumParam
export const toBinaryEnum = sharedToBinaryEnum
export const clampParamValue = sharedClampParamValue
export const createDefaultControls = sharedCreateDefaultControls
export const createDefaultTags = sharedCreateDefaultTags
export const validateControlValue = sharedValidateControlValue

export interface DraftValidationSummary {
  valid: boolean
  hasWarnings: boolean
  errors: Record<string, string>
  warnings: Record<string, string>
  risks: string[]
  perTag: Record<ControlTagId, ControlValidationResult>
}

/** Validate an entire ControlSetpoints draft against allowed and normal bounds. */
export function validateControlDraft(draft: ControlSetpoints): DraftValidationSummary {
  const errors: Record<string, string> = {}
  const warnings: Record<string, string> = {}
  const risks: string[] = []
  const perTag = {} as Record<ControlTagId, ControlValidationResult>

  for (const param of CONTROL_PARAM_LIST) {
    const id = param.id as ControlTagId
    const res = validateControlValue(id, draft[id], draft)
    perTag[id] = res
    if (res.level === 'allowed_error' && res.message) {
      errors[id] = res.message
    } else if (res.level === 'normal_warning' && res.message) {
      warnings[id] = res.message
    }
    for (const risk of res.risks) {
      if (!risks.includes(risk)) risks.push(risk)
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    hasWarnings: Object.keys(warnings).length > 0 || risks.length > 0,
    errors,
    warnings,
    risks,
    perTag,
  }
}

/** Format a tag or control value with enum label or locked decimal precision. */
export function formatParamValue(id: string, value: number, includeUnit = true): string {
  const entry = PARAM_SCHEMA_MAP[id]
  if (!entry) return String(value)
  if (entry.valueType === 'enum') {
    const code = toBinaryEnum(value)
    const label = entry.enumMap?.[code] ?? String(code)
    return `${code} (${label})`
  }
  const formatted = Number.isFinite(value) ? value.toFixed(entry.precision) : '--'
  return includeUnit && entry.unit ? `${formatted} ${entry.unit}` : formatted
}
