import { db } from '../db/index.js'

export type PlanCodeFormat = {
  prefix: string
  period: string
  sequence: string
  separator: string
}

const DEFAULT_FORMAT: PlanCodeFormat = { prefix: 'PLAN', period: 'YYYYMM', sequence: '0000', separator: '-' }

export async function loadPlanCodeFormat(): Promise<PlanCodeFormat> {
  const rows = await db.query("SELECT value FROM system_settings WHERE key = 'plan_code_format'")
  const raw = rows[0]?.value
  if (raw && typeof raw === 'object') {
    const format = raw as Partial<PlanCodeFormat>
    return {
      prefix: format.prefix ?? DEFAULT_FORMAT.prefix,
      period: format.period ?? DEFAULT_FORMAT.period,
      sequence: format.sequence ?? DEFAULT_FORMAT.sequence,
      separator: format.separator ?? DEFAULT_FORMAT.separator
    }
  }
  return DEFAULT_FORMAT
}

/**
 * Generates the next plan code, e.g. PLAN-202612-0159.
 * The sequence continues from the highest code of the same period so the
 * numbering stays stable even when rows are deleted in between.
 */
export async function generatePlanCode(format?: PlanCodeFormat): Promise<string> {
  const config = format ?? (await loadPlanCodeFormat())
  const now = new Date()
  const year = String(now.getFullYear())
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const period = config.period === 'YYYYMM' ? year + month : config.period === 'YYYY' ? year : config.period
  const prefix = config.prefix + config.separator + period + config.separator

  const rows = await db.query(
    'SELECT plan_code FROM test_plans WHERE plan_code LIKE $1 ORDER BY plan_code DESC LIMIT 1',
    [prefix + '%']
  )
  let sequence = 1
  if (rows.length) {
    const tail = String(rows[0].plan_code).slice(prefix.length)
    const parsed = Number(tail)
    if (Number.isFinite(parsed) && parsed > 0) sequence = parsed + 1
  }
  return prefix + String(sequence).padStart(config.sequence.length, '0')
}
