import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { config } from '../config.js'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { SQL_CONDITION_EXPRESSION } from '../lib/status.js'
import { buildCsv, buildWorkbook } from '../lib/excel.js'

const router = Router()

type Actor = { userId: number | null; userName: string | null }

function actor(req: unknown): Actor {
  const user = (req as { user?: { id: number; username: string } }).user
  return { userId: user?.id ?? null, userName: user?.username ?? null }
}

const RESULT_QUERY = [
  'SELECT lr.id, lr.sample_id, lr.test_date, lr.parameter_code, lr.parameter_name_vi,',
  '  lr.parameter_name_zh, lr.test_value, lr.unit, lr.standard_id, lr.standard_lower_limit,',
  '  lr.standard_upper_limit, lr.laboratory, lr.report_no, lr.remarks, lr.created_at, lr.updated_at,',
  '  ' + SQL_CONDITION_EXPRESSION + ' AS condition_status,',
  '  s.sample_code, s.sampling_date,',
  '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
  '  om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh',
  'FROM laboratory_results lr',
  'JOIN oil_samples s ON s.id = lr.sample_id',
  'JOIN equipment e ON e.id = s.equipment_id',
  'JOIN oil_master om ON om.id = s.oil_master_id',
  'LEFT JOIN oil_standards os ON os.id = lr.standard_id'
].join('\n')

/**
 * Shared filter builder for the result list and the export endpoint.
 * The same clauses are used for the rows and for the summary counters.
 */
function buildResultWhere(query: Record<string, string | undefined>): {
  whereSql: string
  params: unknown[]
} {
  const params: unknown[] = []
  const where: string[] = []
  const add = (sql: string, value: unknown) => {
    params.push(value)
    where.push(sql.replace('?', '$' + params.length))
  }
  if (query.sampleId) add('lr.sample_id = ?', Number(query.sampleId))
  if (query.parameterCode) add('lr.parameter_code = ?', query.parameterCode)
  if (query.equipmentId) add('s.equipment_id = ?', Number(query.equipmentId))
  if (query.oilMasterId) add('s.oil_master_id = ?', Number(query.oilMasterId))
  if (query.from) add('lr.test_date >= ?::date', query.from)
  if (query.to) add('lr.test_date <= ?::date', query.to)
  if (query.condition) {
    const statusFilter: Record<string, string> = {
      GREEN: SQL_CONDITION_EXPRESSION + " = 'GREEN'",
      YELLOW: SQL_CONDITION_EXPRESSION + " = 'YELLOW'",
      ORANGE: SQL_CONDITION_EXPRESSION + " = 'ORANGE'",
      RED: SQL_CONDITION_EXPRESSION + " = 'RED'",
      PENDING_STANDARD: SQL_CONDITION_EXPRESSION + " = 'PENDING_STANDARD'"
    }
    const clause = statusFilter[query.condition]
    if (clause) where.push(clause)
  }
  return { whereSql: where.length ? 'WHERE ' + where.join(' AND ') : '', params }
}

router.get(
  '/',
  requirePermission(PERMISSIONS.RESULT_VIEW),
  asyncHandler(async (req, res) => {
    const { whereSql, params } = buildResultWhere(req.query as Record<string, string | undefined>)
    const rows = await db.query(
      RESULT_QUERY + ' ' + whereSql + ' ORDER BY lr.test_date DESC, lr.id DESC LIMIT 1000',
      params
    )
    const counts = await db.query(
      [
        'SELECT COUNT(*)::int AS total,',
        '  COUNT(*) FILTER (WHERE ' + SQL_CONDITION_EXPRESSION + " = 'GREEN')::int AS green,",
        '  COUNT(*) FILTER (WHERE ' + SQL_CONDITION_EXPRESSION + " = 'YELLOW')::int AS yellow,",
        '  COUNT(*) FILTER (WHERE ' + SQL_CONDITION_EXPRESSION + " = 'ORANGE')::int AS orange,",
        '  COUNT(*) FILTER (WHERE ' + SQL_CONDITION_EXPRESSION + " = 'RED')::int AS red,",
        '  COUNT(*) FILTER (WHERE os.id IS NULL)::int AS pending_standard',
        'FROM laboratory_results lr',
        'JOIN oil_samples s ON s.id = lr.sample_id',
        'LEFT JOIN oil_standards os ON os.id = lr.standard_id ' + whereSql
      ].join('\n'),
      params
    )
    // laboratory report PDF of each sample (newest upload wins)
    const sampleIds = [...new Set(rows.map((row) => Number(row.sample_id)))]
    const files = new Map<number, { id: number; fileName: string }>()
    if (sampleIds.length) {
      const att = await db.query(
        'SELECT DISTINCT ON (entity_id) id, entity_id, file_name FROM attachments WHERE entity_type = $1 AND entity_id = ANY($2::int[]) ORDER BY entity_id, id DESC',
        [REPORT_ENTITY, sampleIds]
      )
      for (const a of att) files.set(Number(a.entity_id), { id: Number(a.id), fileName: String(a.file_name) })
    }
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        sampleId: Number(row.sample_id),
        sampleCode: String(row.sample_code),
        samplingDate: row.sampling_date,
        testDate: row.test_date,
        parameterCode: String(row.parameter_code),
        parameterNameVi: String(row.parameter_name_vi),
        parameterNameZh: String(row.parameter_name_zh),
        testValue: row.test_value === null ? null : Number(row.test_value),
        unit: row.unit,
        conditionStatus: String(row.condition_status),
        standardLowerLimit: row.standard_lower_limit === null ? null : Number(row.standard_lower_limit),
        standardUpperLimit: row.standard_upper_limit === null ? null : Number(row.standard_upper_limit),
        laboratory: row.laboratory,
        reportNo: row.report_no,
        reportFile: files.get(Number(row.sample_id)) ?? null,
        remarks: row.remarks,
        equipmentCode: String(row.equipment_code),
        equipmentNameVi: String(row.equipment_name_vi),
        oilCode: String(row.oil_code),
        oilNameVi: String(row.oil_name_vi),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      })),
      summary: {
        total: Number(counts[0]?.total ?? 0),
        green: Number(counts[0]?.green ?? 0),
        yellow: Number(counts[0]?.yellow ?? 0),
        orange: Number(counts[0]?.orange ?? 0),
        red: Number(counts[0]?.red ?? 0),
        pendingStandard: Number(counts[0]?.pending_standard ?? 0)
      }
    })
  })
)

/* ------------------------ laboratory report PDF ------------------------
 * One PDF per sample (the report the laboratory issues for the whole sample).
 * Uploading also writes the report number on every result of the sample.
 */
const REPORT_ENTITY = 'oil_sample_report'
const REPORT_DIR = path.join(config.uploadsDir, 'lab-reports')
fs.mkdirSync(REPORT_DIR, { recursive: true })
const reportUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, REPORT_DIR),
    filename: (_req, _file, cb) => cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.pdf')
  }),
  limits: { fileSize: 20 * 1024 * 1024 }
})

const isPdf = (file: string): boolean => {
  const fd = fs.openSync(file, 'r')
  try {
    const head = Buffer.alloc(5)
    fs.readSync(fd, head, 0, 5, 0)
    return head.toString('latin1') === '%PDF-'
  } finally {
    fs.closeSync(fd)
  }
}

const insideReportDir = (file: string): boolean => path.resolve(file).startsWith(path.resolve(REPORT_DIR) + path.sep)

router.post(
  '/samples/:sampleId/report',
  requirePermission(PERMISSIONS.RESULT_EDIT),
  reportUpload.single('file'),
  asyncHandler(async (req, res) => {
    const file = req.file
    const drop = () => file && fs.rmSync(file.path, { force: true })
    const sampleId = Number(req.params.sampleId)
    const reportNo = typeof req.body?.reportNo === 'string' ? req.body.reportNo.trim().slice(0, 80) : ''
    if (!Number.isInteger(sampleId) || sampleId <= 0) {
      drop()
      res.status(400).json({ error: 'BAD_REQUEST', message: 'Mẫu không hợp lệ / 样品无效' })
      return
    }
    if (!file) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Chưa chọn file PDF / 未选择 PDF 文件' })
      return
    }
    if (!isPdf(file.path)) {
      drop()
      res.status(400).json({ error: 'NOT_PDF', message: 'File không phải PDF / 文件不是 PDF 格式' })
      return
    }
    const sample = await db.query('SELECT id FROM oil_samples WHERE id = $1', [sampleId])
    if (!sample.length) {
      drop()
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu / 未找到样品' })
      return
    }
    // multer decodes the original name as latin1
    const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200)
    const rows = await db.query(
      'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [REPORT_ENTITY, sampleId, fileName, file.path, 'application/pdf', file.size, req.user!.id]
    )
    if (reportNo) {
      await db.query('UPDATE laboratory_results SET report_no = $1, updated_at = now() WHERE sample_id = $2', [reportNo, sampleId])
    }
    await writeAudit({
      entityType: 'oil_samples',
      entityId: sampleId,
      action: 'LAB_REPORT_UPLOAD',
      fieldName: 'report_no',
      oldValue: null,
      newValue: (reportNo || '—') + ' · ' + fileName,
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id), fileName, reportNo: reportNo || null })
  })
)

router.get(
  '/reports/:attachmentId',
  requirePermission(PERMISSIONS.RESULT_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.attachmentId)
    const rows = await db.query('SELECT file_name, file_path FROM attachments WHERE id = $1 AND entity_type = $2', [id, REPORT_ENTITY])
    // only files inside the report folder are ever served
    if (!rows.length || !insideReportDir(String(rows[0].file_path)) || !fs.existsSync(String(rows[0].file_path))) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy file phiếu kết quả / 未找到报告文件' })
      return
    }
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', "inline; filename=\"report.pdf\"; filename*=UTF-8''" + encodeURIComponent(String(rows[0].file_name)))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.sendFile(path.resolve(String(rows[0].file_path)))
  })
)

router.delete(
  '/reports/:attachmentId',
  requirePermission(PERMISSIONS.RESULT_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.attachmentId)
    const rows = await db.query('SELECT entity_id, file_name, file_path FROM attachments WHERE id = $1 AND entity_type = $2', [id, REPORT_ENTITY])
    if (!rows.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy file phiếu kết quả / 未找到报告文件' })
      return
    }
    await db.query('DELETE FROM attachments WHERE id = $1', [id])
    if (insideReportDir(String(rows[0].file_path))) fs.rmSync(path.resolve(String(rows[0].file_path)), { force: true })
    await writeAudit({
      entityType: 'oil_samples',
      entityId: Number(rows[0].entity_id),
      action: 'LAB_REPORT_DELETE',
      fieldName: 'file_name',
      oldValue: String(rows[0].file_name),
      newValue: null,
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true })
  })
)

/**
 * Parameter catalogue for the entry form: every parameter configured in the
 * oil standards of the sample, with the value already measured (if any).
 */
router.get(
  '/parameters',
  requirePermission(PERMISSIONS.RESULT_VIEW),
  asyncHandler(async (req, res) => {
    const sampleId = z.coerce.number().int().positive().parse(req.query.sampleId)
    const sample = await db.query('SELECT id, oil_master_id FROM oil_samples WHERE id = $1', [sampleId])
    if (!sample.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }
    const standards = await db.query(
      [
        'SELECT os.id, os.parameter_code, os.parameter_name_vi, os.parameter_name_zh, os.unit,',
        '  os.limit_type, os.limit_min, os.limit_max, os.warn_min, os.warn_max, os.crit_min, os.crit_max,',
        '  os.test_method,',
        '  lr.id AS result_id, lr.test_value, lr.remarks, lr.test_date, lr.report_no',
        'FROM oil_standards os',
        'LEFT JOIN laboratory_results lr ON lr.standard_id = os.id AND lr.sample_id = $1',
        'WHERE os.oil_master_id = $2 AND os.is_active = TRUE',
        'ORDER BY os.parameter_code'
      ].join('\n'),
      [sampleId, Number(sample[0].oil_master_id)]
    )
    res.json({
      items: standards.map((row) => ({
        standardId: Number(row.id),
        parameterCode: String(row.parameter_code),
        parameterNameVi: String(row.parameter_name_vi),
        parameterNameZh: String(row.parameter_name_zh),
        unit: row.unit,
        limitType: String(row.limit_type),
        limitMin: row.limit_min === null ? null : Number(row.limit_min),
        limitMax: row.limit_max === null ? null : Number(row.limit_max),
        warnMin: row.warn_min === null ? null : Number(row.warn_min),
        warnMax: row.warn_max === null ? null : Number(row.warn_max),
        critMin: row.crit_min === null ? null : Number(row.crit_min),
        critMax: row.crit_max === null ? null : Number(row.crit_max),
        testMethod: row.test_method,
        resultId: row.result_id === null ? null : Number(row.result_id),
        testValue: row.test_value === null ? null : Number(row.test_value),
        remarks: row.remarks,
        testDate: row.test_date,
        reportNo: row.report_no
      }))
    })
  })
)

const valuesSchema = z.array(
  z.object({
    parameterCode: z.string().trim().min(1).max(60),
    testValue: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().nullable()),
    remarks: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(500).nullable())
  })
)

/** Saves the measurement results of one sample (create + update in one call). */
router.post(
  '/',
  requirePermission(PERMISSIONS.RESULT_ENTER),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      sampleId: z.coerce.number().int().positive(),
      testDate: z.string().trim().min(8).max(10),
      laboratory: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(160).nullable()),
      reportNo: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(80).nullable()),
      values: valuesSchema
    })
    const body = schema.parse(req.body)
    const sample = await db.query('SELECT id, oil_master_id, status FROM oil_samples WHERE id = $1', [body.sampleId])
    if (!sample.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }

    const standards = await db.query(
      'SELECT id, parameter_code, parameter_name_vi, parameter_name_zh, unit, limit_min, limit_max FROM oil_standards WHERE oil_master_id = $1',
      [Number(sample[0].oil_master_id)]
    )
    const standardByCode = new Map(standards.map((row) => [String(row.parameter_code), row]))

    const existing = await db.query(
      'SELECT id, parameter_code, test_value, remarks FROM laboratory_results WHERE sample_id = $1',
      [body.sampleId]
    )
    const existingByCode = new Map(existing.map((row) => [String(row.parameter_code), row]))

    const who = actor(req)
    let created = 0
    let updated = 0
    const errors: Array<{ parameterCode: string; message: string }> = []

    for (const value of body.values) {
      const standard = standardByCode.get(value.parameterCode)
      if (!standard) {
        errors.push({
          parameterCode: value.parameterCode,
          message: 'Chỉ tiêu chưa được cấu hình cho loại dầu này / 该油品尚未配置此参数'
        })
        continue
      }
      const previous = existingByCode.get(value.parameterCode)
      if (previous) {
        const oldValue = previous.test_value === null ? null : Number(previous.test_value)
        const newValue = value.testValue
        if (oldValue === newValue && String(previous.remarks ?? '') === String(value.remarks ?? '')) continue
        await db.query(
          'UPDATE laboratory_results SET test_value=$1, remarks=$2, test_date=$3, laboratory=$4, report_no=$5, updated_at=now() WHERE id=$6',
          [newValue, value.remarks, body.testDate, body.laboratory, body.reportNo, Number(previous.id)]
        )
        await db.query(
          'INSERT INTO result_revisions (result_id, old_value, new_value, old_remark, new_remark, changed_by, changed_at, note) VALUES ($1,$2,$3,$4,$5,$6, now(), $7)',
          [
            Number(previous.id), oldValue, newValue, previous.remarks, value.remarks,
            req.user!.id, 'Cập nhật kết quả từ phiếu nhập kết quả / 从结果录入表更新'
          ]
        )
        await writeAudit({
          entityType: 'laboratory_result', entityId: Number(previous.id), action: 'UPDATE',
          fieldName: 'test_value', oldValue, newValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
        })
        updated += 1
      } else {
        const rows = await db.query(
          'INSERT INTO laboratory_results (sample_id, test_date, parameter_code, parameter_name_vi, parameter_name_zh, test_value, unit, standard_id, standard_lower_limit, standard_upper_limit, laboratory, report_no, remarks, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id',
          [
            body.sampleId, body.testDate, value.parameterCode, standard.parameter_name_vi,
            standard.parameter_name_zh, value.testValue, standard.unit, Number(standard.id),
            standard.limit_min, standard.limit_max, body.laboratory, body.reportNo, value.remarks, req.user!.id
          ]
        )
        await writeAudit({
          entityType: 'laboratory_result', entityId: Number(rows[0].id), action: 'CREATE',
          fieldName: 'test_value', oldValue: null, newValue: value.testValue,
          userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
        })
        created += 1
      }
    }

    if (created + updated > 0 && sample[0].status !== 'ANALYZED') {
      await db.query('UPDATE oil_samples SET status = $1, updated_at = now() WHERE id = $2', ['ANALYZED', body.sampleId])
      await writeAudit({
        entityType: 'oil_samples', entityId: body.sampleId, action: 'STATUS_CHANGE', fieldName: 'status',
        oldValue: sample[0].status, newValue: 'ANALYZED', userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
      })
    }

    res.json({ ok: true, created, updated, errors })
  })
)

const RESULT_EXPORT_COLUMNS = [
  { header: 'Sample Code', key: 'sample_code' },
  { header: 'Sampling Date', key: 'sampling_date' },
  { header: 'Test Date', key: 'test_date' },
  { header: 'Parameter Code', key: 'parameter_code' },
  { header: 'Parameter VI', key: 'parameter_name_vi' },
  { header: '参数名称', key: 'parameter_name_zh' },
  { header: 'Test Value', key: 'test_value' },
  { header: 'Unit', key: 'unit' },
  { header: 'Condition', key: 'condition_status' },
  { header: 'Lower Limit', key: 'standard_lower_limit' },
  { header: 'Upper Limit', key: 'standard_upper_limit' },
  { header: 'Laboratory', key: 'laboratory' },
  { header: 'Report No', key: 'report_no' },
  { header: 'Equipment Code', key: 'equipment_code' },
  { header: 'Oil Code', key: 'oil_code' },
  { header: 'Remarks', key: 'remarks' }
]

/** Export of the laboratory results (declared before /:id so it is not captured). */
router.get(
  '/export',
  requirePermission(PERMISSIONS.RESULT_EXPORT),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'xlsx')
    const { whereSql, params } = buildResultWhere(req.query as Record<string, string | undefined>)
    const rows = await db.query(
      RESULT_QUERY + ' ' + whereSql + ' ORDER BY lr.test_date DESC, lr.id DESC LIMIT 10000',
      params
    )
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="oac-results.csv"')
      res.send(buildCsv(RESULT_EXPORT_COLUMNS, rows as unknown as Array<Record<string, unknown>>))
      return
    }
    const buffer = await buildWorkbook([
      {
        name: 'Laboratory Results',
        columns: RESULT_EXPORT_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: 20 })),
        rows: rows as unknown as Array<Record<string, unknown>>
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-results.xlsx"')
    res.send(buffer)
  })
)

router.put(
  '/:id',
  requirePermission(PERMISSIONS.RESULT_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const schema = z.object({
      testValue: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().nullable()),
      remarks: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(500).nullable()),
      testDate: z.string().trim().min(8).max(10).optional()
    })
    const body = schema.parse(req.body)
    const current = await db.query('SELECT * FROM laboratory_results WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy kết quả / 未找到检测结果' })
      return
    }
    const before = current[0] as Record<string, unknown>
    const oldValue = before.test_value === null ? null : Number(before.test_value)
    await db.query(
      'UPDATE laboratory_results SET test_value=$1, remarks=$2, test_date=COALESCE($3, test_date), updated_at=now() WHERE id=$4',
      [body.testValue, body.remarks, body.testDate ?? null, id]
    )
    await db.query(
      'INSERT INTO result_revisions (result_id, old_value, new_value, old_remark, new_remark, changed_by, changed_at, note) VALUES ($1,$2,$3,$4,$5,$6, now(), $7)',
      [id, oldValue, body.testValue, before.remarks, body.remarks, req.user!.id, 'Chỉnh sửa thủ công / 手工修改']
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'laboratory_result', entityId: id, action: 'UPDATE', fieldName: 'test_value',
      oldValue, newValue: body.testValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id, oldValue, newValue: body.testValue })
  })
)

/** Revision history of a result / 修改历史 */
router.get(
  '/:id/revisions',
  requirePermission(PERMISSIONS.RESULT_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query(
      'SELECT rr.id, rr.old_value, rr.new_value, rr.old_remark, rr.new_remark, rr.changed_at, rr.note, u.full_name AS changed_by FROM result_revisions rr LEFT JOIN users u ON u.id = rr.changed_by WHERE rr.result_id = $1 ORDER BY rr.id DESC',
      [id]
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        oldValue: row.old_value === null ? null : Number(row.old_value),
        newValue: row.new_value === null ? null : Number(row.new_value),
        oldRemark: row.old_remark,
        newRemark: row.new_remark,
        changedAt: row.changed_at,
        changedBy: row.changed_by,
        note: row.note
      }))
    })
  })
)

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.RESULT_DELETE),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const current = await db.query('SELECT sample_id FROM laboratory_results WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy kết quả / 未找到检测结果' })
      return
    }
    await db.query('DELETE FROM laboratory_results WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'laboratory_result', entityId: id, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)

/** Compares the results of two samples (e.g. current round vs previous round). */
router.get(
  '/compare',
  requirePermission(PERMISSIONS.RESULT_VIEW),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      sampleId: z.coerce.number().int().positive(),
      otherSampleId: z.coerce.number().int().positive()
    })
    const query = schema.parse(req.query)
    const rows = await db.query(
      [
        'SELECT lr.sample_id, lr.parameter_code, lr.parameter_name_vi, lr.parameter_name_zh, lr.unit,',
        '  lr.test_value, lr.test_date, s.sample_code,',
        '  os.limit_min, os.limit_max,',
        '  ' + SQL_CONDITION_EXPRESSION + ' AS condition_status',
        'FROM laboratory_results lr',
        'JOIN oil_samples s ON s.id = lr.sample_id',
        'LEFT JOIN oil_standards os ON os.id = lr.standard_id',
        'WHERE lr.sample_id IN ($1, $2)',
        'ORDER BY lr.parameter_code'
      ].join('\n'),
      [query.sampleId, query.otherSampleId]
    )

    const bySample = new Map<number, Map<string, (typeof rows)[number]>>()
    const sampleIds = new Map<number, string>()
    rows.forEach((row) => {
      const id = Number(row.sample_id)
      sampleIds.set(id, String(row.sample_code))
      if (!bySample.has(id)) bySample.set(id, new Map())
      bySample.get(id)!.set(String(row.parameter_code), row)
    })

    const parameters = new Set<string>()
    bySample.forEach((map) => map.forEach((_row, key) => parameters.add(key)))

    const items = Array.from(parameters)
      .sort()
      .map((parameterCode) => {
        const current = bySample.get(query.sampleId)?.get(parameterCode)
        const previous = bySample.get(query.otherSampleId)?.get(parameterCode)
        const currentValue = current?.test_value === null || current === undefined ? null : Number(current.test_value)
        const previousValue = previous?.test_value === null || previous === undefined ? null : Number(previous.test_value)
        return {
          parameterCode,
          parameterNameVi: String(current?.parameter_name_vi ?? previous?.parameter_name_vi ?? parameterCode),
          parameterNameZh: String(current?.parameter_name_zh ?? previous?.parameter_name_zh ?? parameterCode),
          unit: current?.unit ?? previous?.unit ?? null,
          limitMin: current?.limit_min === null || current === undefined ? null : Number(current.limit_min),
          limitMax: current?.limit_max === null || current === undefined ? null : Number(current.limit_max),
          currentValue,
          previousValue,
          delta: currentValue !== null && previousValue !== null ? Math.round((currentValue - previousValue) * 10000) / 10000 : null,
          currentStatus: current ? String(current.condition_status) : 'PENDING_STANDARD',
          previousStatus: previous ? String(previous.condition_status) : 'PENDING_STANDARD'
        }
      })

    res.json({
      currentSampleId: query.sampleId,
      otherSampleId: query.otherSampleId,
      currentSampleCode: sampleIds.get(query.sampleId) ?? '',
      otherSampleCode: sampleIds.get(query.otherSampleId) ?? '',
      items
    })
  })
)

export default router
