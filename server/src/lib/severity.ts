/** Severity of one result: 0 in standard, 1 no standard, 2 warning band, 3 out of limit, 4 out of critical. */
export const SEVERITY_SQL = [
  'CASE',
  '  WHEN lr.test_value IS NULL THEN 1',
  '  WHEN os.id IS NULL OR (os.limit_min IS NULL AND os.limit_max IS NULL) THEN 1',
  '  WHEN (os.crit_max IS NOT NULL AND lr.test_value > os.crit_max) OR (os.crit_min IS NOT NULL AND lr.test_value < os.crit_min) THEN 4',
  '  WHEN (os.limit_max IS NOT NULL AND lr.test_value > os.limit_max) OR (os.limit_min IS NOT NULL AND lr.test_value < os.limit_min) THEN 3',
  '  WHEN (os.warn_max IS NOT NULL AND lr.test_value > os.warn_max) OR (os.warn_min IS NOT NULL AND lr.test_value < os.warn_min) THEN 2',
  '  ELSE 0 END'
].join('\n')
