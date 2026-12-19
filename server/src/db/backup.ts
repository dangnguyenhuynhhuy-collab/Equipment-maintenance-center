import fs from 'node:fs'
import path from 'node:path'
import { db } from './index.js'
import { config } from '../config.js'

/**
 * Creates a logical backup of every business table as JSON.
 * Physical backup = copy of the PGlite data directory (see scripts/backup.sh).
 */
const TABLES = [
  'roles', 'users', 'factories', 'departments', 'production_lines', 'equipment',
  'sampling_points', 'oil_master', 'oil_standards', 'test_plans', 'oil_samples',
  'laboratory_results', 'result_revisions', 'abnormality_records', 'corrective_actions',
  'attachments', 'audit_logs', 'ai_analysis_history', 'system_settings',
  'vibration_points', 'vibration_readings', 'thermal_readings', 'thermal_limits'
]

/**
 * Note: the embedded PostgreSQL engine (PGlite) allows a single process per
 * data directory. When the API server is running, trigger the backup through
 * the authenticated endpoint GET /api/admin/backup instead of this CLI.
 */
export async function createBackup(targetDir?: string): Promise<string> {
  const dir = targetDir || path.resolve(config.db.dataDir, '..', '..', 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(dir, 'oac-backup-' + stamp + '.json')
  const dump: Record<string, unknown[]> = {}
  for (const table of TABLES) {
    dump[table] = await db.query('SELECT * FROM ' + table)
  }
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), tables: dump }, null, 2))
  console.log('[db] backup written to ' + file)
  return file
}

if (process.argv[1] && process.argv[1].endsWith('backup.ts')) {
  createBackup()
    .then(async () => {
      await db.close()
      process.exit(0)
    })
    .catch(async (err) => {
      console.error('[db] backup failed', err)
      await db.close().catch(() => undefined)
      process.exit(1)
    })
}
