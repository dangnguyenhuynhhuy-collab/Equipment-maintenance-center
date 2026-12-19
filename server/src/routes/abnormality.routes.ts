import { Router } from 'express'
import { z } from 'zod'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { db } from '../db/index.js'
import { config } from '../config.js'
import { asyncHandler } from '../middleware/error.js'
import { requireAnyPermission, requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { toDateString, toTimestamp } from '../lib/datetime.js'
import { CONDITION_COMPONENTS, detectConditionAbnormalities } from './condition.routes.js'

const router = Router()

export const ABNORMALITY_STATUSES = [
  'OPEN',
  'INVESTIGATING',
  'ACTION_IN_PROGRESS',
  'PENDING_VERIFICATION',
  'CLOSED'
] as const

export const ACTION_STATUSES = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const

const UPLOAD_DIR = path.join(config.uploadsDir, 'abnormality')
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

async function nextAbnormalityCode(): Promise<string> {
  const now = new Date()
  const prefix = 'ABN-' + String(now.getFullYear()) + String(now.getMonth() + 1).padStart(2, '0') + '-'
  const rows = await db.query(
    'SELECT code FROM abnormality_records WHERE code LIKE $1 ORDER BY code DESC LIMIT 1',
    [prefix + '%']
  )
  let sequence = 1
  if (rows.length) {
    const parsed = Number(String(rows[0].code).slice(prefix.length))
    if (Number.isFinite(parsed) && parsed > 0) sequence = parsed + 1
  }
  return prefix + String(sequence).padStart(4, '0')
}

const LIST_QUERY = [
  'SELECT ab.id, ab.code, ab.sample_id, ab.equipment_id, ab.parameter_code, ab.abnormal_value,',
  '  ab.reference_standard, ab.severity, ab.description_vi, ab.description_zh,',
  '  ab.possible_cause, ab.possible_cause_zh, ab.recommended_inspection, ab.recommended_inspection_zh,',
  '  ab.responsible_user_id, ab.planned_completion_date, ab.actual_completion_date,',
  '  ab.verification_result, ab.closed_reason, ab.status, ab.is_demo, ab.created_at, ab.updated_at,',
  '  ab.source_type, ab.vibration_point_id, ab.measured_date,',
  '  vp.code AS point_code, vp.position AS point_position, vp.component AS point_component,',
  '  COALESCE(s.sample_code, vp.code) AS sample_code, COALESCE(s.sampling_date, ab.measured_date) AS sampling_date,',
  "  COALESCE(e.code, vp.machine_code) AS equipment_code,",
  "  COALESCE(e.name_vi, vp.machine_name_vi) || CASE WHEN vp.id IS NULL THEN '' ELSE ' · ' || vp.position END AS equipment_name_vi,",
  "  COALESCE(e.name_zh, vp.machine_name_zh) || CASE WHEN vp.id IS NULL THEN '' ELSE ' · ' || vp.position END AS equipment_name_zh,",
  '  d.code AS department_code, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
  '  om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh,',
  '  u.full_name AS responsible_name,',
  '  (SELECT COUNT(*)::int FROM corrective_actions ca WHERE ca.abnormality_id = ab.id) AS action_count,',
  "  (SELECT COUNT(*)::int FROM attachments at WHERE at.entity_type = 'abnormality_records' AND at.entity_id = ab.id) AS attachment_count",
  'FROM abnormality_records ab',
  'LEFT JOIN oil_samples s ON s.id = ab.sample_id',
  'LEFT JOIN vibration_points vp ON vp.id = ab.vibration_point_id',
  'LEFT JOIN equipment e ON e.id = ab.equipment_id',
  'LEFT JOIN departments d ON d.id = COALESCE(e.department_id, vp.department_id)',
  'LEFT JOIN oil_master om ON om.id = s.oil_master_id',
  'LEFT JOIN users u ON u.id = ab.responsible_user_id'
].join('\n')

const SOURCE_TYPES = ['OIL', 'VIBRATION', 'THERMAL'] as const
const CONDITION_PARAMETERS: Record<string, string> = { VIB_VELOCITY: 'VIBRATION', VIB_RISE: 'VIBRATION', THERMAL_TEMP: 'THERMAL' }

const abnormalBody = z.object({
  sourceType: z.enum(SOURCE_TYPES).default('OIL'),
  sampleId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  vibrationPointId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()).optional(),
  measuredDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()).optional(),
  parameterCode: z.string().trim().min(1).max(60),
  abnormalValue: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().nullable()),
  referenceStandard: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(300).nullable()),
  severity: z.enum(['YELLOW', 'ORANGE', 'RED']).default('ORANGE'),
  descriptionVi: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  descriptionZh: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  possibleCause: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  possibleCauseZh: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  recommendedInspection: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  recommendedInspectionZh: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  responsibleUserId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  plannedCompletionDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  actualCompletionDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  verificationResult: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  closedReason: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  status: z.enum(ABNORMALITY_STATUSES).default('OPEN'),
  notes: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(2000).nullable())
})

function mapRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    code: String(row.code),
    sourceType: String(row.source_type ?? 'OIL'),
    vibrationPointId: row.vibration_point_id === null || row.vibration_point_id === undefined ? null : Number(row.vibration_point_id),
    pointPosition: row.point_position ? String(row.point_position) : null,
    pointComponent: row.point_component ? String(row.point_component) : null,
    sampleId: row.sample_id === null ? null : Number(row.sample_id),
    sampleCode: String(row.sample_code ?? ''),
    samplingDate: toDateString(row.sampling_date),
    equipmentId: row.equipment_id === null ? null : Number(row.equipment_id),
    equipmentCode: String(row.equipment_code ?? ''),
    equipmentNameVi: String(row.equipment_name_vi ?? ''),
    equipmentNameZh: String(row.equipment_name_zh ?? ''),
    departmentCode: String(row.department_code ?? ''),
    departmentNameVi: String(row.department_name_vi ?? ''),
    departmentNameZh: String(row.department_name_zh ?? ''),
    oilCode: String(row.oil_code ?? ''),
    oilNameVi: String(row.oil_name_vi ?? ''),
    oilNameZh: String(row.oil_name_zh ?? ''),
    parameterCode: String(row.parameter_code),
    abnormalValue: row.abnormal_value === null ? null : Number(row.abnormal_value),
    referenceStandard: row.reference_standard,
    severity: String(row.severity),
    descriptionVi: row.description_vi,
    descriptionZh: row.description_zh,
    possibleCause: row.possible_cause,
    possibleCauseZh: row.possible_cause_zh,
    recommendedInspection: row.recommended_inspection,
    recommendedInspectionZh: row.recommended_inspection_zh,
    responsibleUserId: row.responsible_user_id === null ? null : Number(row.responsible_user_id),
    responsibleName: row.responsible_name,
    plannedCompletionDate: toDateString(row.planned_completion_date),
    actualCompletionDate: toDateString(row.actual_completion_date),
    verificationResult: row.verification_result,
    closedReason: row.closed_reason,
    status: String(row.status),
    isDemo: Boolean(row.is_demo),
    actionCount: Number(row.action_count),
    attachmentCount: Number(row.attachment_count),
    createdAt: toTimestamp(row.created_at),
    updatedAt: toTimestamp(row.updated_at)
  }
}

router.get(
  '/',
  requirePermission(PERMISSIONS.ABNORMALITY_VIEW),
  asyncHandler(async (req, res) => {
    const params: unknown[] = []
    const where: string[] = []
    const add = (sql: string, value: unknown) => {
      params.push(value)
      where.push(sql.replace('?', '$' + params.length))
    }
    const query = req.query as Record<string, string | undefined>
    if (query.status) add('ab.status = ?', query.status)
    if (query.severity) add('ab.severity = ?', query.severity)
    if (query.equipmentId) add('ab.equipment_id = ?', Number(query.equipmentId))
    if (query.departmentId) add('COALESCE(e.department_id, vp.department_id) = ?', Number(query.departmentId))
    if (query.sourceType) add('ab.source_type = ?', query.sourceType)
    if (query.from) add('ab.created_at >= ?::date', query.from)
    if (query.to) add('ab.created_at <= ?::date', query.to)
    if (query.q) {
      params.push('%' + query.q.toLowerCase() + '%')
      where.push('(lower(ab.code) LIKE $' + params.length + ' OR lower(e.code) LIKE $' + params.length + ' OR lower(vp.code) LIKE $' + params.length + ' OR lower(vp.machine_code) LIKE $' + params.length + ')')
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const rows = await db.query(LIST_QUERY + ' ' + whereSql + ' ORDER BY ab.created_at DESC, ab.id DESC LIMIT 500', params)
    const counts = await db.query(
      [
        'SELECT COUNT(*)::int AS total,',
        "  COUNT(*) FILTER (WHERE ab.status = 'OPEN')::int AS open,",
        "  COUNT(*) FILTER (WHERE ab.status = 'INVESTIGATING')::int AS investigating,",
        "  COUNT(*) FILTER (WHERE ab.status = 'ACTION_IN_PROGRESS')::int AS action_in_progress,",
        "  COUNT(*) FILTER (WHERE ab.status = 'PENDING_VERIFICATION')::int AS pending_verification,",
        "  COUNT(*) FILTER (WHERE ab.status = 'CLOSED')::int AS closed,",
        "  COUNT(*) FILTER (WHERE ab.status <> 'CLOSED' AND ab.severity = 'RED')::int AS critical_open",
        "  , COUNT(*) FILTER (WHERE ab.source_type = 'OIL')::int AS src_oil,",
        "  COUNT(*) FILTER (WHERE ab.source_type = 'VIBRATION')::int AS src_vibration,",
        "  COUNT(*) FILTER (WHERE ab.source_type = 'THERMAL')::int AS src_thermal",
        'FROM abnormality_records ab LEFT JOIN equipment e ON e.id = ab.equipment_id',
        'LEFT JOIN vibration_points vp ON vp.id = ab.vibration_point_id ' + whereSql
      ].join('\n'),
      params
    )
    res.json({
      items: rows.map(mapRow),
      summary: {
        total: Number(counts[0]?.total ?? 0),
        open: Number(counts[0]?.open ?? 0),
        investigating: Number(counts[0]?.investigating ?? 0),
        actionInProgress: Number(counts[0]?.action_in_progress ?? 0),
        pendingVerification: Number(counts[0]?.pending_verification ?? 0),
        closed: Number(counts[0]?.closed ?? 0),
        criticalOpen: Number(counts[0]?.critical_open ?? 0),
        bySource: {
          OIL: Number(counts[0]?.src_oil ?? 0),
          VIBRATION: Number(counts[0]?.src_vibration ?? 0),
          THERMAL: Number(counts[0]?.src_thermal ?? 0)
        }
      }
    })
  })
)

/**
 * Detects abnormal results that are not yet recorded in an abnormality record.
 * Only results outside the configured limit are proposed - nothing is written.
 */
router.get(
  '/detect',
  requirePermission(PERMISSIONS.ABNORMALITY_VIEW),
  asyncHandler(async (req, res) => {
    const query = req.query as Record<string, string | undefined>
    const limit = Math.min(Number(query.limit ?? 50), 200)
    const rows = await db.query(
      [
        'SELECT lr.id AS result_id, lr.sample_id, lr.parameter_code, lr.parameter_name_vi,',
        '  lr.parameter_name_zh, lr.test_value, lr.unit, lr.standard_lower_limit, lr.standard_upper_limit,',
        '  lr.test_date, s.sample_code, s.sampling_date, s.equipment_id,',
        '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
        '  os.limit_type, os.warn_min, os.warn_max, os.crit_min, os.crit_max',
        'FROM laboratory_results lr',
        'JOIN oil_samples s ON s.id = lr.sample_id',
        'JOIN equipment e ON e.id = s.equipment_id',
        'LEFT JOIN oil_standards os ON os.id = lr.standard_id',
        'WHERE lr.test_value IS NOT NULL',
        '  AND (',
        '    (os.crit_max IS NOT NULL AND lr.test_value > os.crit_max)',
        '    OR (os.crit_min IS NOT NULL AND lr.test_value < os.crit_min)',
        '    OR (os.limit_max IS NOT NULL AND lr.test_value > os.limit_max)',
        '    OR (os.limit_min IS NOT NULL AND lr.test_value < os.limit_min)',
        '  )',
        'ORDER BY s.sampling_date DESC, lr.id DESC',
        'LIMIT 2000'
      ].join('\n')
    )
    const existing = await db.query(
      'SELECT sample_id, parameter_code FROM abnormality_records'
    )
    const known = new Set(existing.map((row) => Number(row.sample_id) + ':' + String(row.parameter_code)))
    const items = rows
      .filter((row) => !known.has(Number(row.sample_id) + ':' + String(row.parameter_code)))
      .slice(0, limit)
      .map((row) => {
        const isCritical =
          (row.crit_max !== null && Number(row.test_value) > Number(row.crit_max)) ||
          (row.crit_min !== null && Number(row.test_value) < Number(row.crit_min))
        return {
          key: 'O' + Number(row.result_id),
          sourceType: 'OIL',
          resultId: Number(row.result_id),
          sampleId: Number(row.sample_id),
          sampleCode: String(row.sample_code),
          samplingDate: toDateString(row.sampling_date),
          testDate: toDateString(row.test_date),
          equipmentId: Number(row.equipment_id),
          equipmentCode: String(row.equipment_code),
          equipmentNameVi: String(row.equipment_name_vi),
          equipmentNameZh: String(row.equipment_name_zh),
          parameterCode: String(row.parameter_code),
          parameterNameVi: String(row.parameter_name_vi),
          parameterNameZh: String(row.parameter_name_zh),
          testValue: Number(row.test_value),
          unit: row.unit,
          limitMin: row.standard_lower_limit === null ? null : Number(row.standard_lower_limit),
          limitMax: row.standard_upper_limit === null ? null : Number(row.standard_upper_limit),
          severity: isCritical ? 'RED' : 'ORANGE'
        }
      })
    const condition = (await detectConditionAbnormalities()).map((c) => ({
      key: c.key,
      sourceType: c.sourceType,
      resultId: null,
      sampleId: null,
      sampleCode: c.pointCode,
      samplingDate: c.measuredDate,
      testDate: c.measuredDate,
      equipmentId: null,
      equipmentCode: c.equipmentCode,
      equipmentNameVi: c.equipmentNameVi,
      equipmentNameZh: c.equipmentNameZh,
      parameterCode: c.parameterCode,
      parameterNameVi: c.parameterCode,
      parameterNameZh: c.parameterCode,
      testValue: c.value,
      unit: c.unit,
      limitMin: null,
      limitMax: null,
      severity: c.severity,
      vibrationPointId: c.pointId,
      reference: c.reference,
      descriptionVi: c.descriptionVi,
      descriptionZh: c.descriptionZh,
      recommendedInspection: c.recommendedInspection,
      recommendedInspectionZh: c.recommendedInspectionZh
    }))
    res.json({ items: [...condition, ...items], scannedRows: rows.length })
  })
)

/** Attachment download (registered before /:id). */
router.get(
  '/attachments/:id',
  requirePermission(PERMISSIONS.ABNORMALITY_VIEW),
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

router.get(
  '/:id',
  requirePermission(PERMISSIONS.ABNORMALITY_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query(LIST_QUERY + ' WHERE ab.id = $1', [id])
    if (!rows.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy phiếu bất thường / 未找到异常记录' })
      return
    }
    const actions = await db.query(
      [
        'SELECT ca.id, ca.action_vi, ca.action_zh, ca.responsible_user_id, ca.planned_date,',
        '  ca.completed_date, ca.result_note, ca.status, u.full_name AS responsible_name',
        'FROM corrective_actions ca',
        'LEFT JOIN users u ON u.id = ca.responsible_user_id',
        'WHERE ca.abnormality_id = $1',
        'ORDER BY ca.planned_date NULLS LAST, ca.id'
      ].join('\n'),
      [id]
    )
    const attachments = await db.query(
      "SELECT id, file_name, mime_type, size_bytes, created_at FROM attachments WHERE entity_type = 'abnormality_records' AND entity_id = $1 ORDER BY id DESC",
      [id]
    )
    const history = await db.query(
      "SELECT action, field_name, old_value, new_value, user_name, created_at FROM audit_logs WHERE entity_type = 'abnormality_records' AND entity_id = $1 ORDER BY id DESC LIMIT 30",
      [String(id)]
    )
    res.json({
      abnormality: mapRow(rows[0]),
      actions: actions.map((action) => ({
        id: Number(action.id),
        actionVi: String(action.action_vi),
        actionZh: action.action_zh,
        responsibleUserId: action.responsible_user_id === null ? null : Number(action.responsible_user_id),
        responsibleName: action.responsible_name,
        plannedDate: toDateString(action.planned_date),
        completedDate: toDateString(action.completed_date),
        resultNote: action.result_note,
        status: String(action.status)
      })),
      attachments: attachments.map((attachment) => ({
        id: Number(attachment.id),
        fileName: String(attachment.file_name),
        mimeType: attachment.mime_type,
        sizeBytes: attachment.size_bytes === null ? null : Number(attachment.size_bytes),
        createdAt: toTimestamp(attachment.created_at),
        downloadUrl: '/api/abnormalities/attachments/' + attachment.id
      })),
      history: history.map((entry) => ({
        action: String(entry.action),
        fieldName: entry.field_name,
        oldValue: entry.old_value,
        newValue: entry.new_value,
        userName: entry.user_name,
        createdAt: toTimestamp(entry.created_at)
      }))
    })
  })
)

router.post(
  '/',
  requirePermission(PERMISSIONS.ABNORMALITY_EDIT),
  asyncHandler(async (req, res) => {
    const body = abnormalBody.parse(req.body)
    let equipmentId: number | null = null
    let pointId: number | null = null
    let measuredDate: string | null = null
    if (body.sourceType === 'OIL') {
      const sample = body.sampleId ? await db.query('SELECT id, equipment_id FROM oil_samples WHERE id = $1', [body.sampleId]) : []
      if (!sample.length) {
        res.status(400).json({ error: 'INVALID_SAMPLE', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
        return
      }
      equipmentId = Number(sample[0].equipment_id)
      const duplicate = await db.query(
        'SELECT id FROM abnormality_records WHERE sample_id = $1 AND parameter_code = $2',
        [body.sampleId, body.parameterCode]
      )
      if (duplicate.length) {
        res.status(409).json({
          error: 'DUPLICATE',
          message: 'Phiếu bất thường cho mẫu và chỉ tiêu này đã tồn tại / 该样品该参数的异常记录已存在'
        })
        return
      }
    } else {
      const point = body.vibrationPointId
        ? await db.query('SELECT id, equipment_id, component FROM vibration_points WHERE id = $1', [body.vibrationPointId])
        : []
      if (!point.length || !(CONDITION_COMPONENTS as readonly string[]).includes(String(point[0].component))) {
        res.status(400).json({ error: 'INVALID_POINT', message: 'Không tìm thấy điểm đo hộp số / trạm thủy lực / 未找到齿轮箱或液压站测点' })
        return
      }
      if (CONDITION_PARAMETERS[body.parameterCode] !== body.sourceType || !body.measuredDate) {
        res.status(400).json({ error: 'INVALID_PARAMETER', message: 'Chỉ tiêu hoặc ngày đo không hợp lệ / 参数或测量日期无效' })
        return
      }
      pointId = Number(point[0].id)
      equipmentId = point[0].equipment_id === null ? null : Number(point[0].equipment_id)
      measuredDate = body.measuredDate
      const duplicate = await db.query(
        "SELECT id FROM abnormality_records WHERE vibration_point_id = $1 AND parameter_code = $2 AND (status <> 'CLOSED' OR measured_date = $3::date)",
        [pointId, body.parameterCode, measuredDate]
      )
      if (duplicate.length) {
        res.status(409).json({
          error: 'DUPLICATE',
          message: 'Điểm đo này đã có phiếu bất thường đang mở cho cùng chỉ tiêu / 该测点同一参数已有未关闭的异常记录'
        })
        return
      }
    }
    const code = await nextAbnormalityCode()
    const rows = await db.query(
      [
        'INSERT INTO abnormality_records (code, sample_id, equipment_id, parameter_code, abnormal_value,',
        '  reference_standard, severity, description_vi, description_zh, possible_cause, possible_cause_zh,',
        '  recommended_inspection, recommended_inspection_zh, responsible_user_id, planned_completion_date,',
        '  actual_completion_date, verification_result, closed_reason, status, is_demo, updated_at,',
        '  source_type, vibration_point_id, measured_date)',
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,FALSE, now(), $20, $21, $22::date)',
        'RETURNING id'
      ].join('\n'),
      [
        code,
        body.sourceType === 'OIL' ? body.sampleId : null,
        equipmentId,
        body.parameterCode,
        body.abnormalValue,
        body.referenceStandard,
        body.severity,
        body.descriptionVi,
        body.descriptionZh,
        body.possibleCause,
        body.possibleCauseZh,
        body.recommendedInspection,
        body.recommendedInspectionZh,
        body.responsibleUserId,
        body.plannedCompletionDate,
        body.actualCompletionDate,
        body.verificationResult,
        body.closedReason,
        body.status,
        body.sourceType,
        pointId,
        measuredDate
      ]
    )
    const id = Number(rows[0].id)
    const who = actor(req)
    await writeAudit({
      entityType: 'abnormality_records',
      entityId: id,
      action: 'CREATE',
      fieldName: 'code',
      oldValue: null,
      newValue: code,
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.status(201).json({ id, code })
  })
)

router.put(
  '/:id',
  requirePermission(PERMISSIONS.ABNORMALITY_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = abnormalBody.parse(req.body)
    const current = await db.query('SELECT * FROM abnormality_records WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy phiếu bất thường / 未找到异常记录' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      [
        'UPDATE abnormality_records SET parameter_code=$1, abnormal_value=$2, reference_standard=$3,',
        '  severity=$4, description_vi=$5, description_zh=$6, possible_cause=$7, possible_cause_zh=$8,',
        '  recommended_inspection=$9, recommended_inspection_zh=$10, responsible_user_id=$11,',
        '  planned_completion_date=$12, actual_completion_date=$13, verification_result=$14,',
        '  closed_reason=$15, updated_at=now() WHERE id=$16'
      ].join('\n'),
      [
        body.parameterCode,
        body.abnormalValue,
        body.referenceStandard,
        body.severity,
        body.descriptionVi,
        body.descriptionZh,
        body.possibleCause,
        body.possibleCauseZh,
        body.recommendedInspection,
        body.recommendedInspectionZh,
        body.responsibleUserId,
        body.plannedCompletionDate,
        body.actualCompletionDate,
        body.verificationResult,
        body.closedReason,
        id
      ]
    )
    const who = actor(req)
    const tracked: Array<[string, unknown, unknown]> = [
      ['severity', before.severity, body.severity],
      ['parameter_code', before.parameter_code, body.parameterCode],
      ['possible_cause', before.possible_cause, body.possibleCause],
      ['recommended_inspection', before.recommended_inspection, body.recommendedInspection],
      ['responsible_user_id', before.responsible_user_id, body.responsibleUserId],
      ['verification_result', before.verification_result, body.verificationResult],
      ['closed_reason', before.closed_reason, body.closedReason]
    ]
    for (const [field, oldValue, newValue] of tracked) {
      if (String(oldValue ?? '') === String(newValue ?? '')) continue
      await writeAudit({
        entityType: 'abnormality_records',
        entityId: id,
        action: 'UPDATE',
        fieldName: field,
        oldValue,
        newValue,
        userId: who.userId,
        userName: who.userName,
        ipAddress: clientIp(req)
      })
    }
    res.json({ id })
  })
)

/**
 * Status transition.
 * Closing is only allowed when a verification result or a closing reason was
 * recorded - an abnormality can never disappear without justification.
 */
router.post(
  '/:id/status',
  requireAnyPermission([PERMISSIONS.ABNORMALITY_EDIT, PERMISSIONS.ABNORMALITY_CLOSE]),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const schema = z.object({
      status: z.enum(ABNORMALITY_STATUSES),
      verificationResult: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()).optional(),
      closedReason: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()).optional(),
      actualCompletionDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()).optional(),
      responsibleUserId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()).optional()
    })
    const body = schema.parse(req.body)
    if (body.status === 'CLOSED' && !req.user!.permissions.includes(PERMISSIONS.ABNORMALITY_CLOSE)) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Không có quyền đóng phiếu bất thường / 无权关闭异常记录',
        requiredPermission: PERMISSIONS.ABNORMALITY_CLOSE
      })
      return
    }
    const current = await db.query('SELECT * FROM abnormality_records WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy phiếu bất thường / 未找到异常记录' })
      return
    }
    const before = current[0] as Record<string, unknown>

    const verification = body.verificationResult ?? (before.verification_result as string | null)
    const closedReason = body.closedReason ?? (before.closed_reason as string | null)
    if (body.status === 'CLOSED' && !verification && !closedReason) {
      res.status(400).json({
        error: 'CLOSE_REQUIRES_REASON',
        message:
          'Không thể đóng phiếu khi chưa có kết quả xác nhận hoặc lý do đóng / 未填写验证结果或关闭原因，不能关闭异常单'
      })
      return
    }

    await db.query(
      [
        'UPDATE abnormality_records SET status=$1, verification_result=$2, closed_reason=$3,',
        '  actual_completion_date=COALESCE($4, actual_completion_date),',
        '  responsible_user_id=COALESCE($5, responsible_user_id), updated_at=now() WHERE id=$6'
      ].join('\n'),
      [
        body.status,
        verification,
        closedReason,
        body.actualCompletionDate ?? null,
        body.responsibleUserId ?? null,
        id
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'abnormality_records',
      entityId: id,
      action: 'STATUS_CHANGE',
      fieldName: 'status',
      oldValue: before.status,
      newValue: body.status,
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.json({ id, status: body.status })
  })
)

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.ABNORMALITY_DELETE),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const current = await db.query('SELECT code, status FROM abnormality_records WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy phiếu bất thường / 未找到异常记录' })
      return
    }
    await db.query("DELETE FROM attachments WHERE entity_type = 'abnormality_records' AND entity_id = $1", [id])
    await db.query('DELETE FROM abnormality_records WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'abnormality_records',
      entityId: id,
      action: 'DELETE',
      fieldName: 'code',
      oldValue: current[0].code,
      newValue: null,
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)

/* ------------------------- corrective actions ------------------------- */

const actionBody = z.object({
  actionVi: z.string().trim().min(1).max(1000),
  actionZh: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  responsibleUserId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  plannedDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  completedDate: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
  resultNote: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(1000).nullable()),
  status: z.enum(ACTION_STATUSES).default('PLANNED')
})

router.post(
  '/:id/actions',
  requirePermission(PERMISSIONS.ABNORMALITY_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = actionBody.parse(req.body)
    const abnormality = await db.query('SELECT id FROM abnormality_records WHERE id = $1', [id])
    if (!abnormality.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy phiếu bất thường / 未找到异常记录' })
      return
    }
    const rows = await db.query(
      [
        'INSERT INTO corrective_actions (abnormality_id, action_vi, action_zh, responsible_user_id,',
        '  planned_date, completed_date, result_note, status, updated_at)',
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now()) RETURNING id'
      ].join('\n'),
      [
        id,
        body.actionVi,
        body.actionZh,
        body.responsibleUserId,
        body.plannedDate,
        body.completedDate,
        body.resultNote,
        body.status
      ]
    )
    const actionId = Number(rows[0].id)
    const who = actor(req)
    await writeAudit({
      entityType: 'corrective_actions',
      entityId: actionId,
      action: 'CREATE',
      fieldName: 'abnormality_id',
      oldValue: null,
      newValue: String(id),
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.status(201).json({ id: actionId })
  })
)

router.put(
  '/:id/actions/:actionId',
  requirePermission(PERMISSIONS.ABNORMALITY_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const actionId = z.coerce.number().int().positive().parse(req.params.actionId)
    const body = actionBody.parse(req.body)
    const current = await db.query('SELECT * FROM corrective_actions WHERE id = $1 AND abnormality_id = $2', [actionId, id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy biện pháp / 未找到纠正措施' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      [
        'UPDATE corrective_actions SET action_vi=$1, action_zh=$2, responsible_user_id=$3,',
        '  planned_date=$4, completed_date=$5, result_note=$6, status=$7, updated_at=now() WHERE id=$8'
      ].join('\n'),
      [
        body.actionVi,
        body.actionZh,
        body.responsibleUserId,
        body.plannedDate,
        body.completedDate,
        body.resultNote,
        body.status,
        actionId
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'corrective_actions',
      entityId: actionId,
      action: 'UPDATE',
      fieldName: 'status',
      oldValue: before.status,
      newValue: body.status,
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.json({ id: actionId })
  })
)

router.delete(
  '/:id/actions/:actionId',
  requirePermission(PERMISSIONS.ABNORMALITY_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const actionId = z.coerce.number().int().positive().parse(req.params.actionId)
    const current = await db.query('SELECT id FROM corrective_actions WHERE id = $1 AND abnormality_id = $2', [actionId, id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy biện pháp / 未找到纠正措施' })
      return
    }
    await db.query('DELETE FROM corrective_actions WHERE id = $1', [actionId])
    const who = actor(req)
    await writeAudit({
      entityType: 'corrective_actions',
      entityId: actionId,
      action: 'DELETE',
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true, id: actionId })
  })
)

/* --------------------------- attachments ------------------------------ */

router.post(
  '/:id/attachments',
  requirePermission(PERMISSIONS.ABNORMALITY_EDIT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    if (!req.file) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Chưa chọn tệp / 未选择文件' })
      return
    }
    const abnormality = await db.query('SELECT id FROM abnormality_records WHERE id = $1', [id])
    if (!abnormality.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy phiếu bất thường / 未找到异常记录' })
      return
    }
    const phase = String(req.body?.phase ?? 'AFTER')
    const rows = await db.query(
      'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [
        'abnormality_records',
        id,
        req.file.originalname,
        req.file.path,
        req.file.mimetype,
        req.file.size,
        req.user!.id
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'abnormality_records',
      entityId: id,
      action: 'ATTACHMENT_UPLOAD',
      fieldName: 'file_name',
      oldValue: null,
      newValue: phase + ':' + req.file.originalname,
      userId: who.userId,
      userName: who.userName,
      ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id), fileName: req.file.originalname })
  })
)

export default router
