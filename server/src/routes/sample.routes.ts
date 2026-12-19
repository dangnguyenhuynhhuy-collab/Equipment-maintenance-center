import { Router } from 'express'
import { z } from 'zod'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { db } from '../db/index.js'
import { config } from '../config.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { generateSampleCode } from '../lib/sampleCode.js'
import { buildCsv, buildWorkbook } from '../lib/excel.js'

const router = Router()

const SAMPLE_STATUSES = ['REGISTERED', 'SUBMITTED', 'IN_LAB', 'ANALYZED', 'REJECTED'] as const
const UPLOAD_DIR = config.uploadsDir

fs.mkdirSync(UPLOAD_DIR, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')
      cb(null, Date.now() + '-' + safe)
    }
  }),
  limits: { fileSize: 12 * 1024 * 1024 }
})

type Actor = { userId: number | null; userName: string | null }

function actor(req: unknown): Actor {
  const user = (req as { user?: { id: number; username: string } }).user
  return { userId: user?.id ?? null, userName: user?.username ?? null }
}

const sampleBody = z.object({
  testPlanId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  samplingDate: z.string().trim().min(8).max(10),
  equipmentId: z.coerce.number().int().positive(),
  samplingPointId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  oilMasterId: z.coerce.number().int().positive(),
  oilBrand: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(120).nullable()),
  oilType: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(60).nullable()),
  operatingHours: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().nullable()),
  oilReplacementDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  samplingPerson: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(120).nullable()),
  laboratory: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(160).nullable()),
  submissionDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  status: z.enum(SAMPLE_STATUSES).default('REGISTERED'),
  notes: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(2000).nullable())
})

const LIST_QUERY = [
  'SELECT s.id, s.sample_code, s.sampling_date, s.status, s.sampling_person, s.laboratory,',
  '  s.submission_date, s.operating_hours, s.oil_brand, s.oil_type, s.notes, s.is_demo,',
  '  s.test_plan_id, s.created_at, s.updated_at,',
  '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
  '  d.code AS department_code, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
  '  f.code AS factory_code, f.name_vi AS factory_name_vi, f.name_zh AS factory_name_zh,',
  '  om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh,',
  '  sp.code AS point_code, sp.name_vi AS point_name_vi,',
  '  tp.plan_code,',
  '  (SELECT COUNT(*)::int FROM laboratory_results lr WHERE lr.sample_id = s.id) AS result_count,',
  "  (SELECT COUNT(*)::int FROM attachments a WHERE a.entity_type = 'oil_samples' AND a.entity_id = s.id) AS attachment_count",
  'FROM oil_samples s',
  'JOIN equipment e ON e.id = s.equipment_id',
  'JOIN departments d ON d.id = e.department_id',
  'JOIN factories f ON f.id = e.factory_id',
  'JOIN oil_master om ON om.id = s.oil_master_id',
  'LEFT JOIN sampling_points sp ON sp.id = s.sampling_point_id',
  'LEFT JOIN test_plans tp ON tp.id = s.test_plan_id'
].join('\n')

router.get(
  '/',
  requirePermission(PERMISSIONS.SAMPLE_VIEW),
  asyncHandler(async (req, res) => {
    const params: unknown[] = []
    const where: string[] = []
    const add = (sql: string, value: unknown) => {
      params.push(value)
      where.push(sql.replace('?', '$' + params.length))
    }
    const query = req.query as Record<string, string | undefined>
    if (query.from) add('s.sampling_date >= ?::date', query.from)
    if (query.to) add('s.sampling_date <= ?::date', query.to)
    if (query.status) add('s.status = ?', query.status)
    if (query.factoryId) add('e.factory_id = ?', Number(query.factoryId))
    if (query.departmentId) add('e.department_id = ?', Number(query.departmentId))
    if (query.equipmentId) add('s.equipment_id = ?', Number(query.equipmentId))
    if (query.oilMasterId) add('s.oil_master_id = ?', Number(query.oilMasterId))
    if (query.planId) add('s.test_plan_id = ?', Number(query.planId))
    if (query.q) {
      params.push('%' + query.q.toLowerCase() + '%')
      where.push('(lower(s.sample_code) LIKE $' + params.length + ' OR lower(e.code) LIKE $' + params.length + ')')
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const rows = await db.query(
      LIST_QUERY + ' ' + whereSql + ' ORDER BY s.sampling_date DESC, s.id DESC LIMIT 500',
      params
    )
    const counts = await db.query(
      [
        'SELECT COUNT(*)::int AS total,',
        "  COUNT(*) FILTER (WHERE s.status = 'REGISTERED')::int AS registered,",
        "  COUNT(*) FILTER (WHERE s.status = 'SUBMITTED')::int AS submitted,",
        "  COUNT(*) FILTER (WHERE s.status = 'IN_LAB')::int AS in_lab,",
        "  COUNT(*) FILTER (WHERE s.status = 'ANALYZED')::int AS analyzed",
        'FROM oil_samples s JOIN equipment e ON e.id = s.equipment_id ' + whereSql
      ].join('\n'),
      params
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        sampleCode: String(row.sample_code),
        samplingDate: row.sampling_date,
        status: String(row.status),
        samplingPerson: row.sampling_person,
        laboratory: row.laboratory,
        submissionDate: row.submission_date,
        operatingHours: row.operating_hours === null ? null : Number(row.operating_hours),
        oilBrand: row.oil_brand,
        oilType: row.oil_type,
        notes: row.notes,
        isDemo: Boolean(row.is_demo),
        planCode: row.plan_code,
        planId: row.test_plan_id === null ? null : Number(row.test_plan_id),
        resultCount: Number(row.result_count),
        attachmentCount: Number(row.attachment_count),
        equipmentCode: String(row.equipment_code),
        equipmentNameVi: String(row.equipment_name_vi),
        equipmentNameZh: String(row.equipment_name_zh),
        departmentCode: String(row.department_code),
        departmentNameVi: String(row.department_name_vi),
        departmentNameZh: String(row.department_name_zh),
        factoryCode: String(row.factory_code),
        factoryNameVi: String(row.factory_name_vi),
        factoryNameZh: String(row.factory_name_zh),
        oilCode: String(row.oil_code),
        oilNameVi: String(row.oil_name_vi),
        oilNameZh: String(row.oil_name_zh),
        pointCode: row.point_code,
        pointNameVi: row.point_name_vi
      })),
      summary: {
        total: Number(counts[0]?.total ?? 0),
        registered: Number(counts[0]?.registered ?? 0),
        submitted: Number(counts[0]?.submitted ?? 0),
        inLab: Number(counts[0]?.in_lab ?? 0),
        analyzed: Number(counts[0]?.analyzed ?? 0)
      }
    })
  })
)

/** Attachment download (declared before /:id so it is not captured by it). */
router.get(
  '/attachments/:id',
  requirePermission(PERMISSIONS.SAMPLE_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT * FROM attachments WHERE id = $1', [id])
    if (!rows.length || !fs.existsSync(String(rows[0].file_path))) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy tệp đính kèm / 未找到附件' })
      return
    }
    res.setHeader('Content-Type', String(rows[0].mime_type ?? 'application/octet-stream'))
    res.setHeader('Content-Disposition', 'attachment; filename="' + String(rows[0].file_name).replace(/"/g, '') + '"')
    res.sendFile(path.resolve(String(rows[0].file_path)))
  })
)

const SAMPLE_EXPORT_COLUMNS = [
  { header: 'Sample Code', key: 'sample_code' },
  { header: 'Sampling Date', key: 'sampling_date' },
  { header: 'Status', key: 'status' },
  { header: 'Equipment Code', key: 'equipment_code' },
  { header: 'Equipment Name VI', key: 'equipment_name_vi' },
  { header: '设备名称', key: 'equipment_name_zh' },
  { header: 'Department', key: 'department_name_vi' },
  { header: 'Factory', key: 'factory_name_vi' },
  { header: 'Oil Code', key: 'oil_code' },
  { header: 'Oil Name VI', key: 'oil_name_vi' },
  { header: '油品名称', key: 'oil_name_zh' },
  { header: 'Sampling Point', key: 'point_code' },
  { header: 'Sampling Person', key: 'sampling_person' },
  { header: 'Laboratory', key: 'laboratory' },
  { header: 'Submission Date', key: 'submission_date' },
  { header: 'Operating Hours', key: 'operating_hours' },
  { header: 'Oil Brand', key: 'oil_brand' },
  { header: 'Oil Type', key: 'oil_type' },
  { header: 'Test Results', key: 'result_count' },
  { header: 'Plan Code', key: 'plan_code' },
  { header: 'Notes', key: 'notes' }
]

/** Export of the sample register (declared before /:id so it is not captured). */
router.get(
  '/export',
  requirePermission(PERMISSIONS.SAMPLE_EXPORT),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'xlsx')
    const rows = await db.query(LIST_QUERY + ' ORDER BY s.sampling_date DESC, s.id DESC LIMIT 5000')
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="oac-samples.csv"')
      res.send(buildCsv(SAMPLE_EXPORT_COLUMNS, rows as unknown as Array<Record<string, unknown>>))
      return
    }
    const buffer = await buildWorkbook([
      {
        name: 'Samples',
        columns: SAMPLE_EXPORT_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: 20 })),
        rows: rows as unknown as Array<Record<string, unknown>>
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-samples.xlsx"')
    res.send(buffer)
  })
)

router.get(
  '/:id',
  requirePermission(PERMISSIONS.SAMPLE_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query(LIST_QUERY + ' WHERE s.id = $1', [id])
    if (!rows.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }
    const row = rows[0]
    const results = await db.query(
      [
        'SELECT lr.id, lr.parameter_code, lr.parameter_name_vi, lr.parameter_name_zh, lr.test_value,',
        '  lr.unit, lr.test_date, lr.report_no, lr.remarks, lr.laboratory, lr.standard_id,',
        '  lr.standard_lower_limit, lr.standard_upper_limit',
        'FROM laboratory_results lr WHERE lr.sample_id = $1 ORDER BY lr.parameter_code'
      ].join('\n'),
      [id]
    )
    const attachments = await db.query(
      "SELECT id, file_name, mime_type, size_bytes, created_at FROM attachments WHERE entity_type = 'oil_samples' AND entity_id = $1",
      [id]
    )
    const history = await db.query(
      "SELECT action, field_name, old_value, new_value, user_name, created_at FROM audit_logs WHERE entity_type = 'oil_samples' AND entity_id = $1 ORDER BY id DESC LIMIT 30",
      [String(id)]
    )
    res.json({
      sample: {
        id: Number(row.id),
        sampleCode: String(row.sample_code),
        samplingDate: row.sampling_date,
        status: String(row.status),
        samplingPerson: row.sampling_person,
        laboratory: row.laboratory,
        submissionDate: row.submission_date,
        operatingHours: row.operating_hours === null ? null : Number(row.operating_hours),
        oilBrand: row.oil_brand,
        oilType: row.oil_type,
        notes: row.notes,
        isDemo: Boolean(row.is_demo),
        planCode: row.plan_code,
        equipmentCode: String(row.equipment_code),
        equipmentNameVi: String(row.equipment_name_vi),
        equipmentNameZh: String(row.equipment_name_zh),
        departmentCode: String(row.department_code),
        departmentNameVi: String(row.department_name_vi),
        departmentNameZh: String(row.department_name_zh),
        factoryCode: String(row.factory_code),
        oilCode: String(row.oil_code),
        oilNameVi: String(row.oil_name_vi),
        oilNameZh: String(row.oil_name_zh),
        pointCode: row.point_code
      },
      results: results.map((result) => ({
        id: Number(result.id),
        parameterCode: String(result.parameter_code),
        parameterNameVi: String(result.parameter_name_vi),
        parameterNameZh: String(result.parameter_name_zh),
        testValue: result.test_value === null ? null : Number(result.test_value),
        unit: result.unit,
        testDate: result.test_date,
        reportNo: result.report_no,
        remarks: result.remarks,
        standardLowerLimit: result.standard_lower_limit === null ? null : Number(result.standard_lower_limit),
        standardUpperLimit: result.standard_upper_limit === null ? null : Number(result.standard_upper_limit)
      })),
      attachments: attachments.map((attachment) => ({
        id: Number(attachment.id),
        fileName: String(attachment.file_name),
        mimeType: attachment.mime_type,
        sizeBytes: attachment.size_bytes === null ? null : Number(attachment.size_bytes),
        createdAt: attachment.created_at,
        downloadUrl: '/api/samples/attachments/' + attachment.id
      })),
      history: history.map((entry) => ({
        action: String(entry.action),
        fieldName: entry.field_name,
        oldValue: entry.old_value,
        newValue: entry.new_value,
        userName: entry.user_name,
        createdAt: entry.created_at
      }))
    })
  })
)

router.post(
  '/',
  requirePermission(PERMISSIONS.SAMPLE_EDIT),
  asyncHandler(async (req, res) => {
    const body = sampleBody.parse(req.body)
    const equipment = await db.query('SELECT id, oil_master_id FROM equipment WHERE id = $1', [body.equipmentId])
    if (!equipment.length) {
      res.status(400).json({ error: 'INVALID_EQUIPMENT', message: 'Thiết bị không tồn tại / 设备不存在' })
      return
    }
    if (body.testPlanId) {
      const plan = await db.query('SELECT id FROM test_plans WHERE id = $1', [body.testPlanId])
      if (!plan.length) {
        res.status(400).json({ error: 'INVALID_PLAN', message: 'Kế hoạch không tồn tại / 计划不存在' })
        return
      }
    }
    const sampleCode = await generateSampleCode()
    const rows = await db.query(
      'INSERT INTO oil_samples (sample_code, test_plan_id, sampling_date, equipment_id, sampling_point_id, oil_master_id, oil_brand, oil_type, operating_hours, oil_replacement_date, sampling_person, laboratory, submission_date, status, is_demo, notes, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,FALSE,$15, now()) RETURNING id',
      [
        sampleCode, body.testPlanId, body.samplingDate, body.equipmentId, body.samplingPointId,
        body.oilMasterId, body.oilBrand, body.oilType, body.operatingHours, body.oilReplacementDate,
        body.samplingPerson, body.laboratory, body.submissionDate, body.status, body.notes
      ]
    )
    const id = Number(rows[0].id)
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_samples', entityId: id, action: 'CREATE', fieldName: 'sample_code',
      oldValue: null, newValue: sampleCode, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id, sampleCode })
  })
)

router.put(
  '/:id',
  requirePermission(PERMISSIONS.SAMPLE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = sampleBody.parse(req.body)
    const current = await db.query('SELECT * FROM oil_samples WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      'UPDATE oil_samples SET test_plan_id=$1, sampling_date=$2, equipment_id=$3, sampling_point_id=$4, oil_master_id=$5, oil_brand=$6, oil_type=$7, operating_hours=$8, oil_replacement_date=$9, sampling_person=$10, laboratory=$11, submission_date=$12, status=$13, notes=$14, updated_at=now() WHERE id=$15',
      [
        body.testPlanId, body.samplingDate, body.equipmentId, body.samplingPointId, body.oilMasterId,
        body.oilBrand, body.oilType, body.operatingHours, body.oilReplacementDate, body.samplingPerson,
        body.laboratory, body.submissionDate, body.status, body.notes, id
      ]
    )
    const who = actor(req)
    const tracked: Array<[string, unknown, unknown]> = [
      ['status', before.status, body.status],
      ['sampling_date', before.sampling_date, body.samplingDate],
      ['laboratory', before.laboratory, body.laboratory],
      ['sampling_person', before.sampling_person, body.samplingPerson],
      ['notes', before.notes, body.notes]
    ]
    for (const [field, oldValue, newValue] of tracked) {
      if (String(oldValue ?? '') === String(newValue ?? '')) continue
      await writeAudit({
        entityType: 'oil_samples', entityId: id, action: 'UPDATE', fieldName: field,
        oldValue, newValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
      })
    }
    res.json({ id, sampleCode: before.sample_code })
  })
)

router.post(
  '/:id/status',
  requirePermission(PERMISSIONS.SAMPLE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const schema = z.object({ status: z.enum(SAMPLE_STATUSES) })
    const body = schema.parse(req.body)
    const current = await db.query('SELECT status FROM oil_samples WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }
    await db.query('UPDATE oil_samples SET status = $1, updated_at = now() WHERE id = $2', [body.status, id])
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_samples', entityId: id, action: 'STATUS_CHANGE', fieldName: 'status',
      oldValue: current[0].status, newValue: body.status, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ id, status: body.status })
  })
)

router.post(
  '/:id/attachments',
  requirePermission(PERMISSIONS.SAMPLE_EDIT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    if (!req.file) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Chưa chọn tệp / 未选择文件' })
      return
    }
    const sample = await db.query('SELECT id FROM oil_samples WHERE id = $1', [id])
    if (!sample.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }
    const rows = await db.query(
      'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [
        'oil_samples', id, req.file.originalname, req.file.path, req.file.mimetype,
        req.file.size, req.user!.id
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_samples', entityId: id, action: 'ATTACHMENT_UPLOAD', fieldName: 'file_name',
      oldValue: null, newValue: req.file.originalname, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id), fileName: req.file.originalname })
  })
)

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.SAMPLE_DELETE),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const results = await db.query('SELECT COUNT(*)::int AS c FROM laboratory_results WHERE sample_id = $1', [id])
    if (Number(results[0].c) > 0) {
      res.status(409).json({
        error: 'REFERENCED',
        message: 'Mẫu đã có kết quả kiểm nghiệm, không thể xoá / 该油样已有检测结果，无法删除',
        blockers: ['laboratory_results:' + results[0].c]
      })
      return
    }
    await db.query('DELETE FROM attachments WHERE entity_type = $1 AND entity_id = $2', ['oil_samples', id])
    await db.query('DELETE FROM oil_samples WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_samples', entityId: id, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)

export default router
