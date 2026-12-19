/**
 * Condition classification rules / 油品状态判定规则.
 * Shared by the dashboard aggregation, the analysis module and the
 * abnormality detection service. Rules:
 *   RED    - value exceeds the configured critical limit
 *   ORANGE - value exceeds the configured normal limit
 *   YELLOW - value inside the warning band (close to a limit)
 *   GREEN  - value inside all configured limits
 *   PENDING_STANDARD - no standard configured for the parameter
 */
export const CONDITION_STATUS = {
  GREEN: 'GREEN',
  YELLOW: 'YELLOW',
  ORANGE: 'ORANGE',
  RED: 'RED',
  PENDING_STANDARD: 'PENDING_STANDARD'
} as const

export type ConditionStatus = (typeof CONDITION_STATUS)[keyof typeof CONDITION_STATUS]

export const SEVERITY_RANK: Record<string, number> = {
  GREEN: 0,
  YELLOW: 1,
  PENDING_STANDARD: 0,
  ORANGE: 2,
  RED: 3
}

export type StandardBounds = {
  limitMin?: number | null
  limitMax?: number | null
  warnMin?: number | null
  warnMax?: number | null
  critMin?: number | null
  critMax?: number | null
}

export function classifyValue(value: number | null | undefined, bounds: StandardBounds): ConditionStatus {
  if (value === null || value === undefined) return CONDITION_STATUS.PENDING_STANDARD
  const { limitMin, limitMax, warnMin, warnMax, critMin, critMax } = bounds
  const hasLimit =
    (limitMin !== null && limitMin !== undefined) || (limitMax !== null && limitMax !== undefined)
  if (!hasLimit) return CONDITION_STATUS.PENDING_STANDARD
  if (critMax !== null && critMax !== undefined && value > critMax) return CONDITION_STATUS.RED
  if (critMin !== null && critMin !== undefined && value < critMin) return CONDITION_STATUS.RED
  if (limitMax !== null && limitMax !== undefined && value > limitMax) return CONDITION_STATUS.ORANGE
  if (limitMin !== null && limitMin !== undefined && value < limitMin) return CONDITION_STATUS.ORANGE
  if (warnMax !== null && warnMax !== undefined && value > warnMax) return CONDITION_STATUS.YELLOW
  if (warnMin !== null && warnMin !== undefined && value < warnMin) return CONDITION_STATUS.YELLOW
  return CONDITION_STATUS.GREEN
}

export const SQL_CONDITION_EXPRESSION = [
  'CASE',
  "WHEN lr.test_value IS NULL THEN 'PENDING_STANDARD'",
  'WHEN (os.crit_max IS NOT NULL AND lr.test_value > os.crit_max)',
  '  OR (os.crit_min IS NOT NULL AND lr.test_value < os.crit_min) THEN ' + "'RED'",
  'WHEN (os.limit_max IS NOT NULL AND lr.test_value > os.limit_max)',
  '  OR (os.limit_min IS NOT NULL AND lr.test_value < os.limit_min) THEN ' + "'ORANGE'",
  'WHEN (os.warn_max IS NOT NULL AND lr.test_value > os.warn_max)',
  '  OR (os.warn_min IS NOT NULL AND lr.test_value < os.warn_min) THEN ' + "'YELLOW'",
  'WHEN os.limit_min IS NULL AND os.limit_max IS NULL THEN ' + "'PENDING_STANDARD'",
  "ELSE 'GREEN' END"
].join('\n')
