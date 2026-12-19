import { db } from '../db/index.js'

export type SampleCodeFormat = {
  prefix: string
  year: string
  sequence: string
  separator: string
}

const DEFAULT_FORMAT: SampleCodeFormat = { prefix: 'OIL', year: 'YYYY', sequence: '0000', separator: '-' }

export async function loadSampleCodeFormat(): Promise<SampleCodeFormat> {
  const rows = await db.query("SELECT value FROM system_settings WHERE key = 'sample_code_format'")
  const raw = rows[0]?.value
  if (raw && typeof raw === 'object') {
    const format = raw as Partial<SampleCodeFormat>
    return {
      prefix: format.prefix ?? DEFAULT_FORMAT.prefix,
      year: format.year ?? DEFAULT_FORMAT.year,
      sequence: format.sequence ?? DEFAULT_FORMAT.sequence,
      separator: format.separator ?? DEFAULT_FORMAT.separator
    }
  }
  return DEFAULT_FORMAT
}

/**
 * Generates the next sample code, e.g. OIL-2026-0001.
 * The sequence is derived from the highest existing code of the same year so
 * codes stay unique even if rows are deleted in between.
 */
export async function generateSampleCode(format?: SampleCodeFormat): Promise<string> {
  const config = format ?? (await loadSampleCodeFormat())
  const year = config.year === 'YYYY' ? new Date().getFullYear() : config.year
  const prefix = config.prefix + config.separator + year + config.separator

  const rows = await db.query(
    'SELECT sample_code FROM oil_samples WHERE sample_code LIKE $1 ORDER BY sample_code DESC LIMIT 1',
    [prefix + '%']
  )
  let sequence = 1
  if (rows.length) {
    const tail = String(rows[0].sample_code).slice(prefix.length)
    const parsed = Number(tail)
    if (Number.isFinite(parsed)) sequence = parsed + 1
  }
  return prefix + String(sequence).padStart(config.sequence.length, '0')
}
