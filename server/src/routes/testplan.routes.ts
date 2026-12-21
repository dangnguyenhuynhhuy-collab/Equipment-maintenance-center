import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { buildCsv, buildWorkbook } from '../lib/excel.js'
import { generatePlanCode } from '../lib/planCode.js'

const router = Router()

const PLAN_STATUSES = ['PLANNED', 'SAMPLING', 'SUBMITTED', 'TESTING', 'COMPLETED', 'OVERDUE'] as const
const PERIOD_TYPES = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'] as const

const planBody = z.object({
  planCode: z.string().trim().max(40).optional().nullable(),
  periodType: z.enum(PERIOD_TYPES).default('MONTHLY'),
  periodStart: z.string().trim().min(8).max(10),
  periodEnd: z.string().trim().min(8).max(10),
  samplingDate: z.string().trim().min(8).max(10),
  factoryId: z.coerce.number().int().positive(),
  departmentId: z.coerce.number().int().positive(),
  equipmentId: z.coerce.number().int().positive(),
  oilMasterId: z.coerce.number().int().positive(),
  samplingPointId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  responsibleUserId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  plannedTestDate: z.string().trim().min(8).max(10),
  actualSamplingDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  status: z.enum(PLAN_STATUSES).default('PLANNED'),
  notes: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(2000).nullable())
})

type Actor = { userId: number | null; userName: string | null }

function actor(req: unknown): Actor {
  const user = (req as { user?: { id: number; username: string } }).user
  return { userId: user?.id ?? null, userName: user?.username ?? null }
}

/** Effective status marks a plan as OVERDUE when its test date has passed. */
const EFFECTIVE_STATUS = [
  "CASE WHEN tp.status <> 'COMPLETED' AND tp.planned_test_date < CURRENT_DATE",
  "  THEN 'OVERDUE' ELSE tp.status END"
].join(' ')

const listQuery = [
  'SELECT tp.id, tp.plan_code, tp.period_type, tp.period_start, tp.period_end, tp.sampling_date,',
  '  tp.planned_test_date, tp.actual_sampling_date, tp.status, tp.notes, tp.is_demo, tp.created_at,',
  '  ' + EFFECTIVE_STATUS + ' AS effective_status,',
  '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
  '  f.code AS factory_code, f.name_vi AS factory_name_vi, f.name_zh AS factory_name_zh,',
  '  d.code AS department_code, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
  '  om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh,',
  '  sp.code AS point_code, sp.name_vi AS point_name_vi,',
  '  tp.responsible_user_id, u.full_name AS responsible_name,',
  '  (SELECT COUNT(*)::int FROM oil_samples s WHERE s.test_plan_id = tp.id) AS sample_count',
  'FROM test_plans tp',
  'JOIN equipment e ON e.id = tp.equipment_id',
  'JOIN factories f ON f.id = tp.factory_id',
  'JOIN departments d ON d.id = tp.department_id',
  'JOIN oil_master om ON om.id = tp.oil_master_id',
  'LEFT JOIN sampling_points sp ON sp.id = tp.sampling_point_id',
  'LEFT JOIN users u ON u.id = tp.responsible_user_id'
].join('\n')

router.get(
  '/',
  requirePermission(PERMISSIONS.PLAN_VIEW),
  asyncHandler(async (req, res) => {
    const params: unknown[] = []
    const where: string[] = []
    const add = (sql: string, value: unknown) => {
      params.push(value)
      where.push(sql.replace('?', '$' + params.length))
    }

    const query = req.query as Record<string, string | undefined>
    if (query.from) add('tp.sampling_date >= ?::date', query.from)
    if (query.to) add('tp.sampling_date <= ?::date', query.to)
    if (query.factoryId) add('tp.factory_id = ?', Number(query.factoryId))
    if (query.departmentId) add('tp.department_id = ?', Number(query.departmentId))
    if (query.equipmentId) add('tp.equipment_id = ?', Number(query.equipmentId))
    if (query.oilMasterId) add('tp.oil_master_id = ?', Number(query.oilMasterId))
    if (query.periodType) add('tp.period_type = ?', query.periodType)
    if (query.status) {
      if (query.status === 'OVERDUE') {
        where.push("(tp.status <> 'COMPLETED' AND tp.planned_test_date < CURRENT_DATE)")
      } else {
        add('tp.status = ?', query.status)
      }
    }
    if (query.q) {
      params.push('%' + query.q.toLowerCase() + '%')
      where.push('(lower(tp.plan_code) LIKE $' + params.length + ' OR lower(e.code) LIKE $' + params.length + ')')
    }

    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const rows = await db.query(
      listQuery + ' ' + whereSql + ' ORDER BY tp.sampling_date DESC, tp.id DESC LIMIT 500',
      params
    )
    const counts = await db.query(
      [
        'SELECT COUNT(*)::int AS total,',
        "  COUNT(*) FILTER (WHERE tp.status = 'COMPLETED')::int AS completed,",
        "  COUNT(*) FILTER (WHERE tp.status <> 'COMPLETED' AND tp.planned_test_date < CURRENT_DATE)::int AS overdue,",
        "  COUNT(*) FILTER (WHERE tp.status IN ('PLANNED','SAMPLING','SUBMITTED','TESTING'))::int AS in_progress",
        'FROM test_plans tp JOIN equipment e ON e.id = tp.equipment_id ' + whereSql
      ].join('\n'),
      params
    )

    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        planCode: String(row.plan_code),
        periodType: String(row.period_type),
        periodStart: row.period_start,
        periodEnd: row.period_end,
        samplingDate: row.sampling_date,
        plannedTestDate: row.planned_test_date,
        actualSamplingDate: row.actual_sampling_date,
        status: String(row.status),
        effectiveStatus: String(row.effective_status),
        notes: row.notes,
        isDemo: Boolean(row.is_demo),
        sampleCount: Number(row.sample_count),
        equipmentCode: String(row.equipment_code),
        equipmentNameVi: String(row.equipment_name_vi),
        equipmentNameZh: String(row.equipment_name_zh),
        factoryCode: String(row.factory_code),
        factoryNameVi: String(row.factory_name_vi),
        factoryNameZh: String(row.factory_name_zh),
        departmentCode: String(row.department_code),
        departmentNameVi: String(row.department_name_vi),
        departmentNameZh: String(row.department_name_zh),
        oilCode: String(row.oil_code),
        oilNameVi: String(row.oil_name_vi),
        oilNameZh: String(row.oil_name_zh),
        pointCode: row.point_code,
        pointNameVi: row.point_name_vi,
        responsibleUserId: row.responsible_user_id === null ? null : Number(row.responsible_user_id),
        responsibleName: row.responsible_name
      })),
      summary: {
        total: Number(counts[0]?.total ?? 0),
        completed: Number(counts[0]?.completed ?? 0),
        overdue: Number(counts[0]?.overdue ?? 0),
        inProgress: Number(counts[0]?.in_progress ?? 0)
      }
    })
  })
)

router.post(
  '/',
  requirePermission(PERMISSIONS.PLAN_EDIT),
  asyncHandler(async (req, res) => {
    const body = planBody.parse(req.body)
    const equipment = await db.query(
      'SELECT id, factory_id, department_id, oil_master_id FROM equipment WHERE id = $1',
      [body.equipmentId]
    )
    if (!equipment.length) {
      res.status(400).json({ error: 'INVALID_EQUIPMENT', message: 'Thiết bị không tồn tại / 设备不存在' })
      return
    }
    if (Number(equipment[0].factory_id) !== body.factoryId || Number(equipment[0].department_id) !== body.departmentId) {
      res.status(400).json({
        error: 'EQUIPMENT_MISMATCH',
        message: 'Thiết bị không thuộc nhà máy / phân xưởng đã chọn / 设备不属于所选工厂或车间'
      })
      return
    }
    if (equipment[0].oil_master_id && Number(equipment[0].oil_master_id) !== body.oilMasterId) {
      res.status(400).json({
        error: 'OIL_MISMATCH',
        message: 'Loại dầu không khớp với dầu đang sử dụng của thiết bị / 油品与设备使用油品不一致'
      })
      return
    }

    const planCode = body.planCode?.trim() || (await generatePlanCode())
    const clash = await db.query('SELECT id FROM test_plans WHERE lower(plan_code) = lower($1)', [planCode])
    if (clash.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã kế hoạch đã tồn tại / 计划编号已存在' })
      return
    }

    const rows = await db.query(
      'INSERT INTO test_plans (plan_code, period_type, period_start, period_end, sampling_date, factory_id, department_id, equipment_id, oil_master_id, sampling_point_id, responsible_user_id, planned_test_date, actual_sampling_date, status, notes, is_demo, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,FALSE, now()) RETURNING id',
      [
        planCode, body.periodType, body.periodStart, body.periodEnd, body.samplingDate, body.factoryId,
        body.departmentId, body.equipmentId, body.oilMasterId, body.samplingPointId,
        body.responsibleUserId, body.plannedTestDate, body.actualSamplingDate, body.status, body.notes
      ]
    )
    const id = Number(rows[0].id)
    const who = actor(req)
    await writeAudit({
      entityType: 'test_plan', entityId: id, action: 'CREATE', fieldName: 'plan_code',
      oldValue: null, newValue: planCode, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id, planCode })
  })
)

router.put(
  '/:id',
  requirePermission(PERMISSIONS.PLAN_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = planBody.parse(req.body)
    const current = await db.query('SELECT * FROM test_plans WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy kế hoạch / 未找到检测计划' })
      return
    }
    const planCode = body.planCode?.trim() || String(current[0].plan_code)
    const clash = await db.query('SELECT id FROM test_plans WHERE lower(plan_code) = lower($1) AND id <> $2', [planCode, id])
    if (clash.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã kế hoạch đã tồn tại / 计划编号已存在' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      'UPDATE test_plans SET plan_code=$1, period_type=$2, period_start=$3, period_end=$4, sampling_date=$5, factory_id=$6, department_id=$7, equipment_id=$8, oil_master_id=$9, sampling_point_id=$10, responsible_user_id=$11, planned_test_date=$12, actual_sampling_date=$13, status=$14, notes=$15, updated_at=now() WHERE id=$16',
      [
        planCode, body.periodType, body.periodStart, body.periodEnd, body.samplingDate, body.factoryId,
        body.departmentId, body.equipmentId, body.oilMasterId, body.samplingPointId,
        body.responsibleUserId, body.plannedTestDate, body.actualSamplingDate, body.status, body.notes, id
      ]
    )
    const who = actor(req)
    const tracked: Array<[string, unknown, unknown]> = [
      ['plan_code', before.plan_code, planCode],
      ['period_type', before.period_type, body.periodType],
      ['sampling_date', before.sampling_date, body.samplingDate],
      ['planned_test_date', before.planned_test_date, body.plannedTestDate],
      ['equipment_id', before.equipment_id, body.equipmentId],
      ['status', before.status, body.status]
    ]
    for (const [field, oldValue, newValue] of tracked) {
      if (String(oldValue ?? '') === String(newValue ?? '')) continue
      await writeAudit({
        entityType: 'test_plan', entityId: id, action: 'UPDATE', fieldName: field,
        oldValue, newValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
      })
    }
    res.json({ id, planCode })
  })
)

/** Copies a plan into a new period - the fastest way to build a monthly plan. */
router.post(
  '/:id/copy',
  requirePermission(PERMISSIONS.PLAN_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const schema = z.object({
      periodStart: z.string().trim().min(8).max(10).optional(),
      periodEnd: z.string().trim().min(8).max(10).optional(),
      samplingDate: z.string().trim().min(8).max(10).optional(),
      plannedTestDate: z.string().trim().min(8).max(10).optional()
    })
    const body = schema.parse(req.body ?? {})
    const current = await db.query('SELECT * FROM test_plans WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy kế hoạch / 未找到检测计划' })
      return
    }
    const source = current[0] as Record<string, unknown>
    const planCode = await generatePlanCode()
    const rows = await db.query(
      "INSERT INTO test_plans (plan_code, period_type, period_start, period_end, sampling_date, factory_id, department_id, equipment_id, oil_master_id, sampling_point_id, responsible_user_id, planned_test_date, status, notes, is_demo, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'PLANNED',$13,FALSE, now()) RETURNING id",
      [
        planCode, source.period_type, body.periodStart ?? source.period_start, body.periodEnd ?? source.period_end,
        body.samplingDate ?? source.sampling_date, source.factory_id, source.department_id, source.equipment_id,
        source.oil_master_id, source.sampling_point_id, source.responsible_user_id,
        body.plannedTestDate ?? source.planned_test_date,
        'Copied from ' + source.plan_code + ' / 复制自 ' + source.plan_code
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'test_plan', entityId: Number(rows[0].id), action: 'COPY',
      fieldName: 'source_plan', oldValue: source.plan_code, newValue: planCode,
      userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id), planCode })
  })
)

router.post(
  '/:id/status',
  requirePermission(PERMISSIONS.PLAN_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const schema = z.object({ status: z.enum(PLAN_STATUSES) })
    const body = schema.parse(req.body)
    const current = await db.query('SELECT status FROM test_plans WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy kế hoạch / 未找到检测计划' })
      return
    }
    await db.query('UPDATE test_plans SET status = $1, updated_at = now() WHERE id = $2', [body.status, id])
    const who = actor(req)
    await writeAudit({
      entityType: 'test_plan', entityId: id, action: 'STATUS_CHANGE', fieldName: 'status',
      oldValue: current[0].status, newValue: body.status, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ id, status: body.status })
  })
)

/**
 * Bulk delete, so a changed plan can be cleared and imported again.
 * Plans that already have oil samples are kept. dryRun only counts.
 */
const bulkDeleteBody = z.object({
  from: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  to: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  factoryId: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().positive().optional()),
  dryRun: z.boolean().default(false)
})

router.post(
  '/bulk-delete',
  requirePermission(PERMISSIONS.PLAN_DELETE),
  asyncHandler(async (req, res) => {
    const body = bulkDeleteBody.parse(req.body ?? {})
    const params: unknown[] = []
    const where: string[] = []
    if (body.from) { params.push(body.from); where.push('tp.sampling_date >= $' + params.length + '::date') }
    if (body.to) { params.push(body.to); where.push('tp.sampling_date <= $' + params.length + '::date') }
    if (body.factoryId) { params.push(body.factoryId); where.push('tp.factory_id = $' + params.length) }
    const whereSql = where.length ? ' AND ' + where.join(' AND ') : ''
    const hasSamples = 'EXISTS (SELECT 1 FROM oil_samples s WHERE s.test_plan_id = tp.id)'
    const counts = await db.query(
      'SELECT COUNT(*) FILTER (WHERE NOT ' + hasSamples + ')::int AS deletable, COUNT(*) FILTER (WHERE ' + hasSamples + ')::int AS kept FROM test_plans tp WHERE TRUE' + whereSql,
      params
    )
    const deletable = Number(counts[0].deletable)
    const kept = Number(counts[0].kept)
    if (body.dryRun) {
      res.json({ deletable, kept })
      return
    }
    await db.query('DELETE FROM test_plans tp WHERE NOT ' + hasSamples + whereSql, params)
    const who = actor(req)
    await writeAudit({
      entityType: 'test_plan', entityId: null, action: 'BULK_DELETE',
      newValue: 'deleted=' + deletable + ', kept=' + kept + ', from=' + (body.from ?? '-') + ', to=' + (body.to ?? '-') + ', factory=' + (body.factoryId ?? 'all'),
      userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ deleted: deletable, kept })
  })
)

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.PLAN_DELETE),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const samples = await db.query('SELECT COUNT(*)::int AS c FROM oil_samples WHERE test_plan_id = $1', [id])
    if (Number(samples[0].c) > 0) {
      res.status(409).json({
        error: 'REFERENCED',
        message: 'Kế hoạch đã có mẫu dầu, không thể xoá / 该计划已关联油样，无法删除',
        blockers: ['oil_samples:' + samples[0].c]
      })
      return
    }
    await db.query('DELETE FROM test_plans WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'test_plan', entityId: id, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)

const EXPORT_COLUMNS = [
  { header: 'Plan Code', key: 'plan_code' },
  { header: 'Period Type', key: 'period_type' },
  { header: 'Period Start', key: 'period_start' },
  { header: 'Period End', key: 'period_end' },
  { header: 'Sampling Date', key: 'sampling_date' },
  { header: 'Planned Test Date', key: 'planned_test_date' },
  { header: 'Actual Sampling Date', key: 'actual_sampling_date' },
  { header: 'Status', key: 'effective_status' },
  { header: 'Factory', key: 'factory_name' },
  { header: 'Department', key: 'department_name' },
  { header: 'Equipment', key: 'equipment_code' },
  { header: 'Equipment Name', key: 'equipment_name' },
  { header: 'Oil Code', key: 'oil_code' },
  { header: 'Sampling Point', key: 'point_code' },
  { header: 'Responsible', key: 'responsible_name' },
  { header: 'Samples', key: 'sample_count' }
]

router.get(
  '/export',
  requirePermission(PERMISSIONS.PLAN_EXPORT),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'xlsx')
    const rows = await db.query(
      listQuery + ' ORDER BY tp.sampling_date DESC, tp.id DESC LIMIT 2000'
    )
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="oac-test-plan.csv"')
      res.send(buildCsv(EXPORT_COLUMNS, rows as unknown as Array<Record<string, unknown>>))
      return
    }
    const buffer = await buildWorkbook([
      {
        name: 'Test Plan',
        columns: EXPORT_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: 20 })),
        rows: rows as unknown as Array<Record<string, unknown>>
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-test-plan.xlsx"')
    res.send(buffer)
  })
)

export default router
