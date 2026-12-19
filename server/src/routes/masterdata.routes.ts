import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'

const router = Router()

/** PostgreSQL DATE -> ISO calendar string (YYYY-MM-DD). */
function fmtDate(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

const pageSchema = z.object({
  q: z.string().trim().optional(),
  oilType: z.string().trim().optional(),
  factoryId: z.coerce.number().int().positive().optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  equipmentId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50)
})

/** Oil master catalogue / 油品基础资料 */
router.get(
  '/oil-master',
  requirePermission(PERMISSIONS.OIL_MASTER_VIEW),
  asyncHandler(async (req, res) => {
    const q = pageSchema.parse(req.query)
    const params: unknown[] = []
    const where: string[] = []
    if (q.q) {
      params.push('%' + q.q.toLowerCase() + '%')
      where.push('(lower(om.code) LIKE $' + params.length + " OR lower(om.name_vi) LIKE $" + params.length + " OR lower(om.name_zh) LIKE $" + params.length + ' OR lower(om.brand) LIKE $' + params.length + ')')
    }
    if (q.oilType) {
      params.push(q.oilType)
      where.push('om.oil_type = $' + params.length)
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''

    const rows = await db.query(
      [
        'SELECT om.id, om.code, om.name_vi, om.name_zh, om.brand, om.oil_type, om.iso_vg, om.viscosity_grade,',
        '  om.manufacturer, om.standard_viscosity, om.reference_temperature, om.water_limit, om.nas_limit,',
        '  om.tan_limit, om.notes, om.is_demo, om.created_at, om.updated_at,',
        '  (SELECT COUNT(*)::int FROM oil_standards os WHERE os.oil_master_id = om.id) AS standard_count,',
        '  (SELECT COUNT(*)::int FROM equipment e WHERE e.oil_master_id = om.id) AS equipment_count',
        'FROM oil_master om ' + whereSql + ' ORDER BY om.code',
        'LIMIT ' + q.pageSize + ' OFFSET ' + (q.page - 1) * q.pageSize
      ].join('\n'),
      params
    )
    const countRows = await db.query(
      'SELECT COUNT(*)::int AS c FROM oil_master om ' + whereSql,
      params
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        code: String(row.code),
        nameVi: String(row.name_vi),
        nameZh: String(row.name_zh),
        brand: row.brand,
        oilType: String(row.oil_type),
        isoVg: row.iso_vg,
        viscosityGrade: row.viscosity_grade,
        manufacturer: row.manufacturer,
        standardViscosity: row.standard_viscosity === null ? null : Number(row.standard_viscosity),
        referenceTemperature: row.reference_temperature === null ? null : Number(row.reference_temperature),
        waterLimit: row.water_limit === null ? null : Number(row.water_limit),
        nasLimit: row.nas_limit === null ? null : Number(row.nas_limit),
        tanLimit: row.tan_limit === null ? null : Number(row.tan_limit),
        notes: row.notes,
        isDemo: Boolean(row.is_demo),
        standardCount: Number(row.standard_count),
        equipmentCount: Number(row.equipment_count),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      })),
      total: Number(countRows[0]?.c ?? 0),
      page: q.page,
      pageSize: q.pageSize
    })
  })
)

/** Detection standards of one oil / 检测标准 */
router.get(
  '/oil-master/:id/standards',
  requirePermission(PERMISSIONS.STANDARD_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query(
      [
        'SELECT id, parameter_code, parameter_name_vi, parameter_name_zh, unit, limit_type,',
        '  limit_min, limit_max, warn_min, warn_max, crit_min, crit_max, test_method, is_active',
        'FROM oil_standards WHERE oil_master_id = $1 ORDER BY parameter_code'
      ].join('\n'),
      [id]
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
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
        isActive: Boolean(row.is_active)
      }))
    })
  })
)

/** Equipment and sampling points / 设备与取样点 */
router.get(
  '/equipment',
  requirePermission(PERMISSIONS.EQUIPMENT_VIEW),
  asyncHandler(async (req, res) => {
    const q = pageSchema.parse(req.query)
    const params: unknown[] = []
    const where: string[] = []
    if (q.q) {
      params.push('%' + q.q.toLowerCase() + '%')
      where.push('(lower(e.code) LIKE $' + params.length + ' OR lower(e.name_vi) LIKE $' + params.length + ' OR lower(e.name_zh) LIKE $' + params.length + ')')
    }
    if (q.factoryId) {
      params.push(q.factoryId)
      where.push('e.factory_id = $' + params.length)
    }
    if (q.departmentId) {
      params.push(q.departmentId)
      where.push('e.department_id = $' + params.length)
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''

    const rows = await db.query(
      [
        'SELECT e.id, e.code, e.name_vi, e.name_zh, e.equipment_type, e.status, e.lubrication_point,',
        '  e.oil_capacity_l, e.oil_change_date, e.last_sampling_date, e.next_sampling_date, e.is_demo,',
        '  f.code AS factory_code, f.name_vi AS factory_name_vi, f.name_zh AS factory_name_zh,',
        '  d.code AS department_code, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
        '  pl.code AS line_code, pl.name_vi AS line_name_vi,',
        '  om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh, om.oil_type,',
        '  (SELECT COUNT(*)::int FROM sampling_points sp WHERE sp.equipment_id = e.id) AS sampling_point_count,',
        '  (SELECT MAX(s.sampling_date) FROM oil_samples s WHERE s.equipment_id = e.id) AS last_sample_date',
        'FROM equipment e',
        'JOIN factories f ON f.id = e.factory_id',
        'JOIN departments d ON d.id = e.department_id',
        'LEFT JOIN production_lines pl ON pl.id = e.line_id',
        'LEFT JOIN oil_master om ON om.id = e.oil_master_id',
        whereSql + ' ORDER BY e.code',
        'LIMIT ' + q.pageSize + ' OFFSET ' + (q.page - 1) * q.pageSize
      ].join('\n'),
      params
    )
    const countRows = await db.query('SELECT COUNT(*)::int AS c FROM equipment e ' + whereSql, params)
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        code: String(row.code),
        nameVi: String(row.name_vi),
        nameZh: String(row.name_zh),
        equipmentType: row.equipment_type,
        status: String(row.status),
        lubricationPoint: row.lubrication_point,
        oilCapacity: row.oil_capacity_l === null ? null : Number(row.oil_capacity_l),
        oilChangeDate: fmtDate(row.oil_change_date),
        lastSamplingDate: fmtDate(row.last_sampling_date),
        nextSamplingDate: fmtDate(row.next_sampling_date),
        isDemo: Boolean(row.is_demo),
        factoryCode: String(row.factory_code),
        factoryNameVi: String(row.factory_name_vi),
        factoryNameZh: String(row.factory_name_zh),
        departmentCode: String(row.department_code),
        departmentNameVi: String(row.department_name_vi),
        departmentNameZh: String(row.department_name_zh),
        lineCode: row.line_code,
        lineNameVi: row.line_name_vi,
        oilCode: row.oil_code,
        oilNameVi: row.oil_name_vi,
        oilNameZh: row.oil_name_zh,
        oilType: row.oil_type,
        samplingPointCount: Number(row.sampling_point_count),
        lastSampleDate: fmtDate(row.last_sample_date)
      })),
      total: Number(countRows[0]?.c ?? 0),
      page: q.page,
      pageSize: q.pageSize
    })
  })
)

router.get(
  '/sampling-points',
  requirePermission(PERMISSIONS.EQUIPMENT_VIEW),
  asyncHandler(async (req, res) => {
    const q = pageSchema.parse(req.query)
    const params: unknown[] = []
    const where: string[] = []
    if (q.equipmentId) {
      params.push(q.equipmentId)
      where.push('sp.equipment_id = $' + params.length)
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const rows = await db.query(
      [
        'SELECT sp.id, sp.code, sp.name_vi, sp.name_zh, sp.location, sp.is_active,',
        '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh',
        'FROM sampling_points sp',
        'JOIN equipment e ON e.id = sp.equipment_id',
        whereSql + ' ORDER BY sp.code'
      ].join('\n'),
      params
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        code: String(row.code),
        nameVi: String(row.name_vi),
        nameZh: String(row.name_zh),
        location: row.location,
        isActive: Boolean(row.is_active),
        equipmentCode: String(row.equipment_code),
        equipmentNameVi: String(row.equipment_name_vi),
        equipmentNameZh: String(row.equipment_name_zh)
      }))
    })
  })
)

/* ------------------------------------------------------------------ */
/* Write operations / 写入操作                                          */
/* ------------------------------------------------------------------ */

const optionalNumber = () =>
  z.preprocess(
    (value) => (value === '' || value === null || value === undefined ? null : value),
    z.coerce.number().nullable()
  )

const optionalText = () =>
  z.preprocess(
    (value) => (value === '' || value === null || value === undefined ? null : value),
    z.string().trim().nullable()
  )

const oilMasterBody = z.object({
  code: z.string().trim().min(2).max(40),
  nameVi: z.string().trim().min(2).max(200),
  nameZh: z.string().trim().min(1).max(200),
  brand: optionalText(),
  oilType: z.string().trim().min(2).max(60),
  isoVg: optionalText(),
  viscosityGrade: optionalText(),
  manufacturer: optionalText(),
  applicableEquipment: optionalText(),
  departmentId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  standardViscosity: optionalNumber(),
  referenceTemperature: optionalNumber(),
  waterLimit: optionalNumber(),
  nasLimit: optionalNumber(),
  tanLimit: optionalNumber(),
  notes: optionalText(),
  otherParameters: z.record(z.unknown()).optional().nullable()
})

const standardBody = z
  .object({
    parameterCode: z.string().trim().min(2).max(60),
    parameterNameVi: z.string().trim().min(2).max(200),
    parameterNameZh: z.string().trim().min(1).max(200),
    unit: optionalText(),
    limitType: z.enum(['MIN', 'MAX', 'RANGE', 'MAX_ALLOWABLE', 'MIN_ALLOWABLE']).default('RANGE'),
    limitMin: optionalNumber(),
    limitMax: optionalNumber(),
    warnMin: optionalNumber(),
    warnMax: optionalNumber(),
    critMin: optionalNumber(),
    critMax: optionalNumber(),
    testMethod: optionalText(),
    isActive: z.boolean().optional().default(true)
  })
  .superRefine((data, ctx) => {
    if (data.limitMin === null && data.limitMax === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['limitMax'], message: 'Cần ít nhất một giới hạn cho phép / 至少需要一个允许限值' })
    }
    if (data.limitMin !== null && data.warnMin !== null && data.warnMin < data.limitMin) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['warnMin'], message: 'Ngưỡng cảnh báo phải nằm trong giới hạn cho phép / 预警阈值必须在允许范围内' })
    }
    if (data.limitMax !== null && data.warnMax !== null && data.warnMax > data.limitMax) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['warnMax'], message: 'Ngưỡng cảnh báo phải nằm trong giới hạn cho phép / 预警阈值必须在允许范围内' })
    }
    if (data.critMin !== null && data.limitMin !== null && data.critMin > data.limitMin) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['critMin'], message: 'Giới hạn nghiêm trọng phải ngoài giới hạn cho phép / 严重限值必须超出允许范围' })
    }
    if (data.critMax !== null && data.limitMax !== null && data.critMax < data.limitMax) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['critMax'], message: 'Giới hạn nghiêm trọng phải ngoài giới hạn cho phép / 严重限值必须超出允许范围' })
    }
  })

const equipmentBody = z.object({
  code: z.string().trim().min(2).max(40),
  nameVi: z.string().trim().min(2).max(200),
  nameZh: z.string().trim().min(1).max(200),
  factoryId: z.coerce.number().int().positive(),
  departmentId: z.coerce.number().int().positive(),
  lineId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  equipmentType: optionalText(),
  oilMasterId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
  lubricationPoint: optionalText(),
  oilCapacityL: optionalNumber(),
  oilChangeDate: optionalText(),
  status: z.string().trim().min(2).max(30).default('ACTIVE'),
  manufacturer: optionalText(),
  serialNo: optionalText(),
  notes: optionalText()
})

const samplingPointBody = z.object({
  code: z.string().trim().min(2).max(40),
  nameVi: z.string().trim().min(2).max(200),
  nameZh: z.string().trim().min(1).max(200),
  equipmentId: z.coerce.number().int().positive(),
  location: optionalText(),
  position: optionalText(),
  isActive: z.boolean().optional().default(true)
})

type Actor = { userId: number | null; userName: string | null }

function actor(req: unknown): Actor {
  const user = (req as { user?: { id: number; username: string } }).user
  return { userId: user?.id ?? null, userName: user?.username ?? null }
}

/* ---------------------------- oil master ---------------------------- */

router.post(
  '/oil-master',
  requirePermission(PERMISSIONS.OIL_MASTER_EDIT),
  asyncHandler(async (req, res) => {
    const body = oilMasterBody.parse(req.body)
    const existing = await db.query('SELECT id FROM oil_master WHERE lower(code) = lower($1)', [body.code])
    if (existing.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã dầu đã tồn tại / 油品编码已存在' })
      return
    }
    const rows = await db.query(
      'INSERT INTO oil_master (code, name_vi, name_zh, brand, oil_type, iso_vg, viscosity_grade, manufacturer, applicable_equipment, department_id, standard_viscosity, reference_temperature, water_limit, nas_limit, tan_limit, other_parameters, notes, is_demo, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,FALSE, now()) RETURNING id',
      [
        body.code, body.nameVi, body.nameZh, body.brand, body.oilType, body.isoVg, body.viscosityGrade,
        body.manufacturer, body.applicableEquipment, body.departmentId, body.standardViscosity,
        body.referenceTemperature, body.waterLimit, body.nasLimit, body.tanLimit,
        JSON.stringify(body.otherParameters ?? {}), body.notes
      ]
    )
    const id = Number(rows[0].id)
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_master', entityId: id, action: 'CREATE', fieldName: 'code',
      oldValue: null, newValue: body.code, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id, code: body.code })
  })
)

router.put(
  '/oil-master/:id',
  requirePermission(PERMISSIONS.OIL_MASTER_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = oilMasterBody.parse(req.body)
    const current = await db.query('SELECT * FROM oil_master WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy loại dầu / 未找到该油品' })
      return
    }
    const clash = await db.query('SELECT id FROM oil_master WHERE lower(code) = lower($1) AND id <> $2', [body.code, id])
    if (clash.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã dầu đã tồn tại / 油品编码已存在' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      'UPDATE oil_master SET code=$1, name_vi=$2, name_zh=$3, brand=$4, oil_type=$5, iso_vg=$6, viscosity_grade=$7, manufacturer=$8, applicable_equipment=$9, department_id=$10, standard_viscosity=$11, reference_temperature=$12, water_limit=$13, nas_limit=$14, tan_limit=$15, other_parameters=$16, notes=$17, updated_at=now() WHERE id=$18',
      [
        body.code, body.nameVi, body.nameZh, body.brand, body.oilType, body.isoVg, body.viscosityGrade,
        body.manufacturer, body.applicableEquipment, body.departmentId, body.standardViscosity,
        body.referenceTemperature, body.waterLimit, body.nasLimit, body.tanLimit,
        JSON.stringify(body.otherParameters ?? {}), body.notes, id
      ]
    )
    const who = actor(req)
    const tracked: Array<[string, unknown, unknown]> = [
      ['code', before.code, body.code],
      ['name_vi', before.name_vi, body.nameVi],
      ['name_zh', before.name_zh, body.nameZh],
      ['brand', before.brand, body.brand],
      ['oil_type', before.oil_type, body.oilType],
      ['standard_viscosity', before.standard_viscosity, body.standardViscosity],
      ['water_limit', before.water_limit, body.waterLimit],
      ['nas_limit', before.nas_limit, body.nasLimit],
      ['tan_limit', before.tan_limit, body.tanLimit]
    ]
    for (const [field, oldValue, newValue] of tracked) {
      if (String(oldValue ?? '') === String(newValue ?? '')) continue
      await writeAudit({
        entityType: 'oil_master', entityId: id, action: 'UPDATE', fieldName: field,
        oldValue, newValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
      })
    }
    res.json({ id, code: body.code })
  })
)

router.delete(
  '/oil-master/:id',
  requirePermission(PERMISSIONS.OIL_MASTER_DELETE),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const standards = await db.query('SELECT COUNT(*)::int AS c FROM oil_standards WHERE oil_master_id = $1', [id])
    const equipment = await db.query('SELECT COUNT(*)::int AS c FROM equipment WHERE oil_master_id = $1', [id])
    const samples = await db.query('SELECT COUNT(*)::int AS c FROM oil_samples WHERE oil_master_id = $1', [id])
    const blockers: string[] = []
    if (Number(standards[0].c) > 0) blockers.push('oil_standards:' + standards[0].c)
    if (Number(equipment[0].c) > 0) blockers.push('equipment:' + equipment[0].c)
    if (Number(samples[0].c) > 0) blockers.push('oil_samples:' + samples[0].c)
    if (blockers.length) {
      res.status(409).json({
        error: 'REFERENCED',
        message: 'Không thể xoá vì dữ liệu đang được tham chiếu / 无法删除：数据仍被引用',
        blockers
      })
      return
    }
    await db.query('DELETE FROM oil_master WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_master', entityId: id, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)

/* --------------------------- oil standards --------------------------- */

router.post(
  '/oil-master/:id/standards',
  requirePermission(PERMISSIONS.STANDARD_EDIT),
  asyncHandler(async (req, res) => {
    const oilId = z.coerce.number().int().positive().parse(req.params.id)
    const body = standardBody.parse(req.body)
    const duplicate = await db.query(
      'SELECT id FROM oil_standards WHERE oil_master_id = $1 AND parameter_code = $2',
      [oilId, body.parameterCode]
    )
    if (duplicate.length) {
      res.status(409).json({ error: 'DUPLICATE_PARAMETER', message: 'Chỉ tiêu đã được cấu hình cho loại dầu này / 该油品已配置此参数' })
      return
    }
    const rows = await db.query(
      'INSERT INTO oil_standards (oil_master_id, parameter_code, parameter_name_vi, parameter_name_zh, unit, limit_type, limit_min, limit_max, warn_min, warn_max, crit_min, crit_max, test_method, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id',
      [
        oilId, body.parameterCode, body.parameterNameVi, body.parameterNameZh, body.unit, body.limitType,
        body.limitMin, body.limitMax, body.warnMin, body.warnMax, body.critMin, body.critMax,
        body.testMethod, body.isActive
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_standard', entityId: Number(rows[0].id), action: 'CREATE', fieldName: 'parameter_code',
      oldValue: null, newValue: body.parameterCode, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id) })
  })
)

router.put(
  '/oil-master/standards/:standardId',
  requirePermission(PERMISSIONS.STANDARD_EDIT),
  asyncHandler(async (req, res) => {
    const standardId = z.coerce.number().int().positive().parse(req.params.standardId)
    const body = standardBody.parse(req.body)
    const current = await db.query('SELECT * FROM oil_standards WHERE id = $1', [standardId])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy tiêu chuẩn / 未找到检测标准' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      'UPDATE oil_standards SET parameter_code=$1, parameter_name_vi=$2, parameter_name_zh=$3, unit=$4, limit_type=$5, limit_min=$6, limit_max=$7, warn_min=$8, warn_max=$9, crit_min=$10, crit_max=$11, test_method=$12, is_active=$13, updated_at=now() WHERE id=$14',
      [
        body.parameterCode, body.parameterNameVi, body.parameterNameZh, body.unit, body.limitType,
        body.limitMin, body.limitMax, body.warnMin, body.warnMax, body.critMin, body.critMax,
        body.testMethod, body.isActive, standardId
      ]
    )
    const who = actor(req)
    const tracked: Array<[string, unknown, unknown]> = [
      ['limit_min', before.limit_min, body.limitMin],
      ['limit_max', before.limit_max, body.limitMax],
      ['warn_min', before.warn_min, body.warnMin],
      ['warn_max', before.warn_max, body.warnMax],
      ['crit_min', before.crit_min, body.critMin],
      ['crit_max', before.crit_max, body.critMax]
    ]
    for (const [field, oldValue, newValue] of tracked) {
      if (String(oldValue ?? '') === String(newValue ?? '')) continue
      await writeAudit({
        entityType: 'oil_standard', entityId: standardId, action: 'UPDATE', fieldName: field,
        oldValue, newValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
      })
    }
    res.json({ id: standardId })
  })
)

router.delete(
  '/oil-master/standards/:standardId',
  requirePermission(PERMISSIONS.STANDARD_EDIT),
  asyncHandler(async (req, res) => {
    const standardId = z.coerce.number().int().positive().parse(req.params.standardId)
    const current = await db.query('SELECT * FROM oil_standards WHERE id = $1', [standardId])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy tiêu chuẩn / 未找到检测标准' })
      return
    }
    const used = await db.query('SELECT COUNT(*)::int AS c FROM laboratory_results WHERE standard_id = $1', [standardId])
    if (Number(used[0].c) > 0) {
      res.status(409).json({
        error: 'REFERENCED',
        message: 'Tiêu chuẩn đã được dùng cho kết quả kiểm nghiệm, không thể xoá / 该标准已被检测结果引用，无法删除',
        blockers: ['laboratory_results:' + used[0].c]
      })
      return
    }
    await db.query('DELETE FROM oil_standards WHERE id = $1', [standardId])
    const who = actor(req)
    await writeAudit({
      entityType: 'oil_standard', entityId: standardId, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id: standardId })
  })
)

/* ------------------------------ equipment ------------------------------ */

router.post(
  '/equipment',
  requirePermission(PERMISSIONS.EQUIPMENT_EDIT),
  asyncHandler(async (req, res) => {
    const body = equipmentBody.parse(req.body)
    const existing = await db.query('SELECT id FROM equipment WHERE lower(code) = lower($1)', [body.code])
    if (existing.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã thiết bị đã tồn tại / 设备编号已存在' })
      return
    }
    const dept = await db.query('SELECT factory_id FROM departments WHERE id = $1', [body.departmentId])
    if (!dept.length) {
      res.status(400).json({ error: 'INVALID_DEPARTMENT', message: 'Phân xưởng không tồn tại / 车间不存在' })
      return
    }
    if (Number(dept[0].factory_id) !== body.factoryId) {
      res.status(400).json({ error: 'FACTORY_MISMATCH', message: 'Phân xưởng không thuộc nhà máy đã chọn / 车间不属于所选工厂' })
      return
    }
    const rows = await db.query(
      'INSERT INTO equipment (code, name_vi, name_zh, factory_id, department_id, line_id, equipment_type, oil_master_id, lubrication_point, oil_capacity_l, oil_change_date, status, manufacturer, serial_no, notes, is_demo, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,FALSE, now()) RETURNING id',
      [
        body.code, body.nameVi, body.nameZh, body.factoryId, body.departmentId, body.lineId,
        body.equipmentType, body.oilMasterId, body.lubricationPoint, body.oilCapacityL,
        body.oilChangeDate, body.status, body.manufacturer, body.serialNo, body.notes
      ]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'equipment', entityId: Number(rows[0].id), action: 'CREATE', fieldName: 'code',
      oldValue: null, newValue: body.code, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id), code: body.code })
  })
)

router.put(
  '/equipment/:id',
  requirePermission(PERMISSIONS.EQUIPMENT_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = equipmentBody.parse(req.body)
    const current = await db.query('SELECT * FROM equipment WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy thiết bị / 未找到设备' })
      return
    }
    const clash = await db.query('SELECT id FROM equipment WHERE lower(code) = lower($1) AND id <> $2', [body.code, id])
    if (clash.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã thiết bị đã tồn tại / 设备编号已存在' })
      return
    }
    const dept = await db.query('SELECT factory_id FROM departments WHERE id = $1', [body.departmentId])
    if (!dept.length || Number(dept[0].factory_id) !== body.factoryId) {
      res.status(400).json({ error: 'FACTORY_MISMATCH', message: 'Phân xưởng không thuộc nhà máy đã chọn / 车间不属于所选工厂' })
      return
    }
    const before = current[0] as Record<string, unknown>
    await db.query(
      'UPDATE equipment SET code=$1, name_vi=$2, name_zh=$3, factory_id=$4, department_id=$5, line_id=$6, equipment_type=$7, oil_master_id=$8, lubrication_point=$9, oil_capacity_l=$10, oil_change_date=$11, status=$12, manufacturer=$13, serial_no=$14, notes=$15, updated_at=now() WHERE id=$16',
      [
        body.code, body.nameVi, body.nameZh, body.factoryId, body.departmentId, body.lineId,
        body.equipmentType, body.oilMasterId, body.lubricationPoint, body.oilCapacityL,
        body.oilChangeDate, body.status, body.manufacturer, body.serialNo, body.notes, id
      ]
    )
    const who = actor(req)
    const tracked: Array<[string, unknown, unknown]> = [
      ['code', before.code, body.code],
      ['name_vi', before.name_vi, body.nameVi],
      ['factory_id', before.factory_id, body.factoryId],
      ['department_id', before.department_id, body.departmentId],
      ['oil_master_id', before.oil_master_id, body.oilMasterId],
      ['status', before.status, body.status]
    ]
    for (const [field, oldValue, newValue] of tracked) {
      if (String(oldValue ?? '') === String(newValue ?? '')) continue
      await writeAudit({
        entityType: 'equipment', entityId: id, action: 'UPDATE', fieldName: field,
        oldValue, newValue, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
      })
    }
    res.json({ id, code: body.code })
  })
)

router.delete(
  '/equipment/:id',
  requirePermission(PERMISSIONS.EQUIPMENT_DELETE),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const samples = await db.query('SELECT COUNT(*)::int AS c FROM oil_samples WHERE equipment_id = $1', [id])
    const plans = await db.query('SELECT COUNT(*)::int AS c FROM test_plans WHERE equipment_id = $1', [id])
    const blockers: string[] = []
    if (Number(samples[0].c) > 0) blockers.push('oil_samples:' + samples[0].c)
    if (Number(plans[0].c) > 0) blockers.push('test_plans:' + plans[0].c)
    if (blockers.length) {
      res.status(409).json({
        error: 'REFERENCED',
        message: 'Không thể xoá vì thiết bị đã có lịch sử kiểm nghiệm / 无法删除：设备已有检测历史',
        blockers
      })
      return
    }
    await db.query('DELETE FROM equipment WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'equipment', entityId: id, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)

/* --------------------------- sampling points --------------------------- */

router.post(
  '/sampling-points',
  requirePermission(PERMISSIONS.EQUIPMENT_EDIT),
  asyncHandler(async (req, res) => {
    const body = samplingPointBody.parse(req.body)
    const existing = await db.query('SELECT id FROM sampling_points WHERE lower(code) = lower($1)', [body.code])
    if (existing.length) {
      res.status(409).json({ error: 'DUPLICATE_CODE', message: 'Mã điểm lấy mẫu đã tồn tại / 取样点编号已存在' })
      return
    }
    const rows = await db.query(
      'INSERT INTO sampling_points (code, name_vi, name_zh, equipment_id, location, position, is_active, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now()) RETURNING id',
      [body.code, body.nameVi, body.nameZh, body.equipmentId, body.location, body.position, body.isActive]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'sampling_point', entityId: Number(rows[0].id), action: 'CREATE', fieldName: 'code',
      oldValue: null, newValue: body.code, userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.status(201).json({ id: Number(rows[0].id), code: body.code })
  })
)

router.put(
  '/sampling-points/:id',
  requirePermission(PERMISSIONS.EQUIPMENT_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const body = samplingPointBody.parse(req.body)
    const current = await db.query('SELECT * FROM sampling_points WHERE id = $1', [id])
    if (!current.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy điểm lấy mẫu / 未找到取样点' })
      return
    }
    await db.query(
      'UPDATE sampling_points SET code=$1, name_vi=$2, name_zh=$3, equipment_id=$4, location=$5, position=$6, is_active=$7, updated_at=now() WHERE id=$8',
      [body.code, body.nameVi, body.nameZh, body.equipmentId, body.location, body.position, body.isActive, id]
    )
    const who = actor(req)
    await writeAudit({
      entityType: 'sampling_point', entityId: id, action: 'UPDATE', fieldName: 'code',
      oldValue: (current[0] as Record<string, unknown>).code, newValue: body.code,
      userId: who.userId, userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ id, code: body.code })
  })
)

router.delete(
  '/sampling-points/:id',
  requirePermission(PERMISSIONS.EQUIPMENT_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const used = await db.query('SELECT COUNT(*)::int AS c FROM oil_samples WHERE sampling_point_id = $1', [id])
    const plans = await db.query('SELECT COUNT(*)::int AS c FROM test_plans WHERE sampling_point_id = $1', [id])
    const blockers: string[] = []
    if (Number(used[0].c) > 0) blockers.push('oil_samples:' + used[0].c)
    if (Number(plans[0].c) > 0) blockers.push('test_plans:' + plans[0].c)
    if (blockers.length) {
      res.status(409).json({
        error: 'REFERENCED',
        message: 'Không thể xoá vì điểm lấy mẫu đã được sử dụng / 无法删除：取样点已被引用',
        blockers
      })
      return
    }
    await db.query('DELETE FROM sampling_points WHERE id = $1', [id])
    const who = actor(req)
    await writeAudit({
      entityType: 'sampling_point', entityId: id, action: 'DELETE', userId: who.userId,
      userName: who.userName, ipAddress: clientIp(req)
    })
    res.json({ ok: true, id })
  })
)


export default router
