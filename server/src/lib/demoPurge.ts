import fs from 'node:fs'
import path from 'node:path'
import { db } from '../db/index.js'
import { config } from '../config.js'

/**
 * Removes the DEMO data / 删除演示数据: every row marked is_demo and what hangs on it
 * (samples, results, plans, abnormalities on demo machines or demo oils, demo thermal
 * points with their images, demo breakdowns). Real rows are never marked is_demo.
 * Demo accounts other than administrators are switched off, not deleted, so the
 * audit trail keeps its names; administrators keep working.
 */
export async function purgeDemoData(): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  const count = (k: string, rows: unknown[]) => { out[k] = rows.length }

  // image files of demo thermal points, removed after the rows
  const files = await db.query(
    "SELECT a.file_path FROM attachments a JOIN process_thermal_readings r ON r.id = a.entity_id JOIN process_thermal_points p ON p.id = r.point_id WHERE a.entity_type = 'process_thermal_reading' AND p.is_demo = TRUE"
  )

  await db.transaction(async (tx) => {
    const demoEq = 'SELECT id FROM equipment WHERE is_demo = TRUE'
    const demoOil = 'SELECT id FROM oil_master WHERE is_demo = TRUE'
    const demoSamples = 'SELECT id FROM oil_samples WHERE is_demo = TRUE OR equipment_id IN (' + demoEq + ') OR oil_master_id IN (' + demoOil + ')'

    const ab = await tx.query(
      'DELETE FROM abnormality_records WHERE is_demo = TRUE OR equipment_id IN (' + demoEq + ') OR sample_id IN (' + demoSamples + ') RETURNING id'
    )
    count('abnormalities', ab)
    if (ab.length) {
      await tx.query("DELETE FROM attachments WHERE entity_type = 'abnormality_records' AND entity_id = ANY($1::int[])", [ab.map((r) => Number(r.id))])
    }
    count('samples', await tx.query('DELETE FROM oil_samples WHERE id IN (' + demoSamples + ') RETURNING id'))
    count('plans', await tx.query('DELETE FROM test_plans WHERE is_demo = TRUE OR equipment_id IN (' + demoEq + ') OR oil_master_id IN (' + demoOil + ') RETURNING id'))
    await tx.query(
      "DELETE FROM attachments WHERE entity_type = 'process_thermal_reading' AND entity_id IN (SELECT r.id FROM process_thermal_readings r JOIN process_thermal_points p ON p.id = r.point_id WHERE p.is_demo = TRUE)"
    )
    count('thermalPoints', await tx.query('DELETE FROM process_thermal_points WHERE is_demo = TRUE RETURNING id'))
    count('breakdowns', await tx.query('DELETE FROM breakdowns WHERE is_demo = TRUE OR equipment_id IN (' + demoEq + ') RETURNING id'))
    await tx.query('UPDATE equipment SET oil_master_id = NULL WHERE is_demo = FALSE AND oil_master_id IN (' + demoOil + ')')
    count('equipment', await tx.query('DELETE FROM equipment WHERE is_demo = TRUE RETURNING id'))
    count('oils', await tx.query('DELETE FROM oil_master WHERE is_demo = TRUE RETURNING id'))
    // demo production lines left without machines
    count('lines', await tx.query('DELETE FROM production_lines pl WHERE NOT EXISTS (SELECT 1 FROM equipment e WHERE e.line_id = pl.id) RETURNING id'))
    const users = await tx.query(
      "UPDATE users u SET is_active = FALSE, updated_at = now() FROM roles r WHERE r.id = u.role_id AND u.is_demo = TRUE AND r.code <> 'ADMIN' AND u.is_active = TRUE RETURNING u.id"
    )
    count('accountsOff', users)
    if (users.length) await tx.query('DELETE FROM sessions WHERE user_id = ANY($1::int[])', [users.map((r) => Number(r.id))])
    await tx.query("UPDATE users u SET is_demo = FALSE FROM roles r WHERE r.id = u.role_id AND u.is_demo = TRUE AND r.code = 'ADMIN'")
    await tx.query(
      "INSERT INTO system_settings (key, value, description) VALUES ('dataset_mode', $1, 'Chế độ dữ liệu / 数据模式') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
      [JSON.stringify({ mode: 'EMPTY', demoRemovedAt: new Date().toISOString() })]
    )
  })

  const root = path.resolve(config.uploadsDir)
  for (const f of files) {
    const full = path.resolve(root, String(f.file_path))
    if (full.startsWith(root + path.sep)) fs.rm(full, { force: true }, () => undefined)
  }
  return out
}

const KEY = 'demo_removed'

export async function demoRemoved(): Promise<boolean> {
  const rows = await db.query('SELECT 1 FROM system_settings WHERE key = $1', [KEY])
  return rows.length > 0
}

/** Runs once per database: the DEMO data is removed at the first start of this version. */
export async function purgeDemoDataOnce(): Promise<void> {
  if (await demoRemoved()) return
  const out = await purgeDemoData()
  await db.query(
    "INSERT INTO system_settings (key, value, description) VALUES ($1, $2, 'Đã xoá dữ liệu DEMO / 已删除演示数据') ON CONFLICT (key) DO NOTHING",
    [KEY, JSON.stringify({ at: new Date().toISOString(), ...out })]
  )
  const total = Object.values(out).reduce((a, b) => a + b, 0)
  if (total) console.log('[db] DEMO data removed: ' + JSON.stringify(out))
}
