import {
  INTERLOCK_THRESHOLDS as SHARED_INTERLOCK_THRESHOLDS,
  evaluateInterlocks as sharedEvaluateInterlocks,
  type SharedInterlockResult,
} from './sharedConfig.mjs'
import type { ControlSetpoints } from './tags'

export const INTERLOCK_THRESHOLDS = SHARED_INTERLOCK_THRESHOLDS

export type InterlockResult = SharedInterlockResult

/**
 * Evaluate plant safety interlocks & structured alarms.
 * Delegates directly to src/core/sharedConfig.mjs so LocalSimulator and mock-gateway/server.mjs
 * share 100% identical thresholds, dry-run hysteresis latch, and integer enum checks.
 */
export function evaluateInterlocks(
  tags: Record<string, number>,
  controls: ControlSetpoints,
  prevDryRunTripped: boolean,
  now = Date.now(),
): InterlockResult {
  return sharedEvaluateInterlocks(tags, controls, prevDryRunTripped, now)
}
