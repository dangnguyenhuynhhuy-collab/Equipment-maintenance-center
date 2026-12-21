import { Router, type Request } from 'express'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { removeImages } from './maintenance.routes.js'

/**
 * Bulk delete of imported data, so a wrong or changed file can be cleared and
 * imported again. Every kind takes an optional date range and a factory / area
 * filter; dryRun only counts what would go.
 */
const router = Router()

const dateStr = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional())
const body = z.object({
  from: dateStr,
  to: dateStr,
  factoryId: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().positive().optional()),
  area: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().trim().max(120).optional()),
  dryRun: z.boolean().default(false)
})
type Body = z.infer<typeof body>

type Kind = {
  permission: string
  /** SQL that selects the ids to delete, with its parameters */
  select: (b: Body) => { sql: string; params: unknown[] }
  remove: (ids: number[]) => Promise<void>
}

function range(column: string, b: Body, params: unknown[], where: string[]) {
  if (b.from) { params.push(b.from); where.push(column + ' >= $' + params.length + '::date') }
  if (b.to) { params.push(b.to); where.push(column + ' <= $' + params.length + '::date') }
}

const KINDS: Record<string, Kind> = {
  // oil samples with their lab results and the abnormalities raised from them
  'oil-results': {
    permission: PERMISSIONS.SAMPLE_DELETE,
    select: (b) => {
      const params: unknown[] = []
      const where: string[] = ['TRUE']
      range('s.sampling_date', b, params, where)
      if (b.factoryId) { params.push(b.factoryId); where.push('e.factory_id = $' + params.length) }
      return { sql: 'SELECT s.id FROM oil_samples s JOIN equipment e ON e.id = s.equipment_id WHERE ' + where.join(' AND '), params }
    },
    remove: async (ids) => {
      await db.query('DELETE FROM abnormality_records WHERE sample_id = ANY($1::int[])', [ids])
      await db.query('DELETE FROM oil_samples WHERE id = ANY($1::int[])', [ids])
    }
  },
  // the oil change plan kept on each sampling point (last change, cycle, next due)
  'oil-plan': {
    permission: PERMISSIONS.OIL_MASTER_EDIT,
    select: (b) => {
      const params: unknown[] = []
      const where: string[] = ['(sp.last_oil_change IS NOT NULL OR sp.next_oil_change IS NOT NULL OR sp.change_cycle_months IS NOT NULL)']
      range('COALESCE(sp.next_oil_change, sp.last_oil_change)', b, params, where)
      if (b.factoryId) { params.push(b.factoryId); where.push('e.factory_id = $' + params.length) }
      return { sql: 'SELECT sp.id FROM sampling_points sp JOIN equipment e ON e.id = sp.equipment_id WHERE ' + where.join(' AND '), params }
    },
    remove: async (ids) => {
      await db.query(
        'UPDATE sampling_points SET last_oil_change = NULL, change_cycle_months = NULL, next_oil_change = NULL, plan_note = NULL, updated_at = now() WHERE id = ANY($1::int[])',
        [ids]
      )
    }
  },
  // process thermal readings (the temperatures entered per date)
  'thermal-readings': {
    permission: PERMISSIONS.MAINTENANCE_EDIT,
    select: (b) => {
      const params: unknown[] = []
      const where: string[] = ['TRUE']
      range('r.measured_date', b, params, where)
      if (b.area) { params.push(b.area); where.push('p.area = $' + params.length) }
      return { sql: 'SELECT r.id FROM process_thermal_readings r JOIN process_thermal_points p ON p.id = r.point_id WHERE ' + where.join(' AND '), params }
    },
    remove: async (ids) => {
      await removeImages('entity_id = ANY($2::int[])', [ids])
      await db.query('DELETE FROM process_thermal_readings WHERE id = ANY($1::int[])', [ids])
    }
  },
  // fixed process thermal points of an area, with all their readings
  'thermal-points': {
    permission: PERMISSIONS.MAINTENANCE_EDIT,
    select: (b) => {
      const params: unknown[] = []
      const where: string[] = ['TRUE']
      if (b.area) { params.push(b.area); where.push('p.area = $' + params.length) }
      return { sql: 'SELECT p.id FROM process_thermal_points p WHERE ' + where.join(' AND '), params }
    },
    remove: async (ids) => {
      await removeImages('entity_id IN (SELECT id FROM process_thermal_readings WHERE point_id = ANY($2::int[]))', [ids])
      await db.query('DELETE FROM process_thermal_points WHERE id = ANY($1::int[])', [ids])
    }
  },
  // vibration readings and the vibration abnormalities of the same dates
  vibration: {
    permission: PERMISSIONS.VIBRATION_IMPORT,
    select: (b) => {
      const params: unknown[] = []
      const where: string[] = ['TRUE']
      range('r.measured_date', b, params, where)
      if (b.factoryId) { params.push(b.factoryId); where.push('vp.factory_id = $' + params.length) }
      return { sql: 'SELECT r.id FROM vibration_readings r JOIN vibration_points vp ON vp.id = r.point_id WHERE ' + where.join(' AND '), params }
    },
    remove: async (ids) => {
      await db.query(
        "DELETE FROM abnormality_records ab USING vibration_readings r WHERE r.id = ANY($1::int[]) AND ab.source_type = 'VIBRATION' AND ab.vibration_point_id = r.point_id AND ab.measured_date = r.measured_date",
        [ids]
      )
      await db.query('DELETE FROM vibration_readings WHERE id = ANY($1::int[])', [ids])
    }
  }
}

function allowed(req: Request, permission: string): boolean {
  return Boolean(req.user?.permissions.includes(permission))
}

router.post(
  '/:kind',
  requirePermission(PERMISSIONS.DASHBOARD_VIEW),
  asyncHandler(async (req, res) => {
    const kind = KINDS[String(req.params.kind)]
    if (!kind) {
      res.status(400).json({ error: 'UNKNOWN_KIND', message: 'Loại dữ liệu không hợp lệ / 无效的数据类型' })
      return
    }
    if (!allowed(req, kind.permission)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Không có quyền xoá loại dữ liệu này / 无权删除该数据' })
      return
    }
    const b = body.parse(req.body ?? {})
    const { sql, params } = kind.select(b)
    const ids = (await db.query(sql, params)).map((r) => Number(r.id))
    if (b.dryRun) {
      res.json({ count: ids.length })
      return
    }
    if (ids.length) await kind.remove(ids)
    await writeAudit({
      entityType: 'bulk_delete',
      entityId: null,
      action: 'BULK_DELETE',
      fieldName: String(req.params.kind),
      newValue: 'deleted=' + ids.length + ', from=' + (b.from ?? '-') + ', to=' + (b.to ?? '-') + ', factory=' + (b.factoryId ?? 'all') + ', area=' + (b.area ?? 'all'),
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ deleted: ids.length })
  })
)

export default router
