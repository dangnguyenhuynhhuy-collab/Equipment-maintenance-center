import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import crypto from 'node:crypto'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requireAnyPermission, requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { buildCsv, buildWorkbook, readSheetRows } from '../lib/excel.js'

const router = Router()

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }
})

type FieldType = 'text' | 'number' | 'int' | 'date' | 'ref'

type ImportField = {
  header: string
  key: string
  column: string
  type: FieldType
  required?: boolean
  refTable?: string
  refLabel?: string
  /** Unknown reference values are left blank instead of failing the row. */
  softRef?: boolean
}

type PreparedRow = { columns: Record<string, unknown> } | { error: string }

type ImportContext = {
  userId: number
  userName: string
}

type ImportEntity = {
  key: string
  sheet: string
  table: string
  codeColumn: string
  fields: ImportField[]
  /** Optional per row resolution: validates the row and builds the insert columns. */
  prepare?: (payload: Record<string, unknown>, ctx: ImportContext) => Promise<PreparedRow>
  /** Optional identity used for duplicate detection instead of the code column. */
  duplicateKey?: (payload: Record<string, unknown>) => string | null
  /** Optional preload of the existing identities (defaults to the code column). */
  loadExistingKeys?: () => Promise<Set<string>>
  /** Optional example row used by the downloadable template. */
  example?: Record<string, unknown>
}

const OIL_MASTER_FIELDS: ImportField[] = [
  { header: 'Oil ID (Mã dầu)', key: 'code', column: 'code', type: 'text', required: true },
  { header: 'Oil Name VI', key: 'name_vi', column: 'name_vi', type: 'text', required: true },
  { header: '油品名称', key: 'name_zh', column: 'name_zh', type: 'text', required: true },
  { header: 'Brand', key: 'brand', column: 'brand', type: 'text' },
  { header: 'Oil Type', key: 'oil_type', column: 'oil_type', type: 'text', required: true },
  { header: 'ISO VG', key: 'iso_vg', column: 'iso_vg', type: 'text' },
  { header: 'Viscosity Grade', key: 'viscosity_grade', column: 'viscosity_grade', type: 'text' },
  { header: 'Manufacturer', key: 'manufacturer', column: 'manufacturer', type: 'text' },
  { header: 'Applicable Equipment', key: 'applicable_equipment', column: 'applicable_equipment', type: 'text' },
  { header: 'Department Code', key: 'department_code', column: 'department_id', type: 'ref', refTable: 'departments', refLabel: 'Phân xưởng / 车间' },
  { header: 'Standard Viscosity', key: 'standard_viscosity', column: 'standard_viscosity', type: 'number' },
  { header: 'Reference Temperature', key: 'reference_temperature', column: 'reference_temperature', type: 'number' },
  { header: 'Water Limit (%)', key: 'water_limit', column: 'water_limit', type: 'number' },
  { header: 'NAS Limit', key: 'nas_limit', column: 'nas_limit', type: 'int' },
  { header: 'TAN Limit', key: 'tan_limit', column: 'tan_limit', type: 'number' },
  { header: 'Notes', key: 'notes', column: 'notes', type: 'text' }
]

const EQUIPMENT_FIELDS: ImportField[] = [
  { header: 'Equipment ID', key: 'code', column: 'code', type: 'text', required: true },
  { header: 'Equipment Name VI', key: 'name_vi', column: 'name_vi', type: 'text', required: true },
  { header: '设备名称', key: 'name_zh', column: 'name_zh', type: 'text', required: true },
  { header: 'Factory Code', key: 'factory_code', column: 'factory_id', type: 'ref', refTable: 'factories', refLabel: 'Nhà máy / 工厂', required: true },
  { header: 'Department Code', key: 'department_code', column: 'department_id', type: 'ref', refTable: 'departments', refLabel: 'Phân xưởng / 车间', required: true },
  { header: 'Production Line Code', key: 'line_code', column: 'line_id', type: 'ref', refTable: 'production_lines', refLabel: 'Dây chuyền / 生产线' },
  { header: 'Equipment Type', key: 'equipment_type', column: 'equipment_type', type: 'text' },
  { header: 'Oil Code', key: 'oil_code', column: 'oil_master_id', type: 'ref', refTable: 'oil_master', refLabel: 'Loại dầu / 油品' },
  { header: 'Lubrication Point', key: 'lubrication_point', column: 'lubrication_point', type: 'text' },
  { header: 'Oil Capacity (L)', key: 'oil_capacity_l', column: 'oil_capacity_l', type: 'number' },
  { header: 'Oil Change Date', key: 'oil_change_date', column: 'oil_change_date', type: 'date' },
  { header: 'Status', key: 'status', column: 'status', type: 'text' },
  { header: 'Notes', key: 'notes', column: 'notes', type: 'text' }
]

const TEST_PLAN_FIELDS: ImportField[] = [
  { header: 'Plan ID', key: 'code', column: 'plan_code', type: 'text', required: true },
  { header: 'Period Type', key: 'period_type', column: 'period_type', type: 'text' },
  { header: 'Period Start', key: 'period_start', column: 'period_start', type: 'date' },
  { header: 'Period End', key: 'period_end', column: 'period_end', type: 'date' },
  { header: 'Sampling Date', key: 'sampling_date', column: 'sampling_date', type: 'date', required: true },
  { header: 'Factory Code', key: 'factory_code', column: 'factory_id', type: 'ref', refTable: 'factories', refLabel: 'Nhà máy / 工厂', required: true },
  { header: 'Department Code', key: 'department_code', column: 'department_id', type: 'ref', refTable: 'departments', refLabel: 'Phân xưởng / 车间', required: true },
  { header: 'Equipment Code', key: 'equipment_code', column: 'equipment_id', type: 'ref', refTable: 'equipment', refLabel: 'Thiết bị / 设备', required: true },
  { header: 'Oil Code', key: 'oil_code', column: 'oil_master_id', type: 'ref', refTable: 'oil_master', refLabel: 'Loại dầu / 油品', required: true },
  { header: 'Sampling Point Code', key: 'point_code', column: 'sampling_point_id', type: 'ref', refTable: 'sampling_points', refLabel: 'Điểm lấy mẫu / 取样点' },
  { header: 'Responsible Person', key: 'responsible_user', column: 'responsible_user_id', type: 'ref', refTable: 'users', refLabel: 'Người phụ trách / 负责人', softRef: true },
  { header: 'Planned Test Date', key: 'planned_test_date', column: 'planned_test_date', type: 'date', required: true },
  { header: 'Actual Sampling Date', key: 'actual_sampling_date', column: 'actual_sampling_date', type: 'date' },
  { header: 'Test Status', key: 'status', column: 'status', type: 'text' },
  { header: 'Notes', key: 'notes', column: 'notes', type: 'text' }
]

const RESULT_FIELDS: ImportField[] = [
  { header: 'Sample Code', key: 'sample_id', column: 'sample_id', type: 'ref', refTable: 'oil_samples', refLabel: 'Mã mẫu / 样品编号', required: true },
  { header: 'Test Date', key: 'test_date', column: 'test_date', type: 'date', required: true },
  { header: 'Parameter Code', key: 'parameter_code', column: 'parameter_code', type: 'text', required: true },
  { header: 'Test Value', key: 'test_value', column: 'test_value', type: 'number', required: true },
  { header: 'Unit', key: 'unit', column: 'unit', type: 'text' },
  { header: 'Laboratory', key: 'laboratory', column: 'laboratory', type: 'text' },
  { header: 'Report No', key: 'report_no', column: 'report_no', type: 'text' },
  { header: 'Remarks', key: 'remarks', column: 'remarks', type: 'text' }
]

const PLAN_STATUS_SET = new Set(['PLANNED', 'SAMPLING', 'SUBMITTED', 'TESTING', 'COMPLETED', 'OVERDUE'])
const PERIOD_TYPE_SET = new Set(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'])

/** Validates a plan row and builds the columns written into test_plans. */
async function prepareTestPlan(payload: Record<string, unknown>): Promise<PreparedRow> {
  const status = String(payload.status ?? 'PLANNED').trim().toUpperCase()
  if (!PLAN_STATUS_SET.has(status)) {
    return { error: 'Trạng thái kế hoạch không hợp lệ: ' + status + ' / 计划状态无效' }
  }
  const periodType = String(payload.period_type ?? 'MONTHLY').trim().toUpperCase()
  if (!PERIOD_TYPE_SET.has(periodType)) {
    return { error: 'Loại kỳ không hợp lệ: ' + periodType + ' / 周期类型无效' }
  }
  const equipment = await db.query(
    'SELECT id, factory_id, department_id, oil_master_id FROM equipment WHERE id = $1',
    [Number(payload.equipment_code)]
  )
  if (!equipment.length) {
    return { error: 'Thiết bị không tồn tại / 设备不存在' }
  }
  if (
    Number(equipment[0].factory_id) !== Number(payload.factory_code) ||
    Number(equipment[0].department_id) !== Number(payload.department_code)
  ) {
    return { error: 'Thiết bị không thuộc nhà máy / phân xưởng đã chọn / 设备不属于所选工厂或车间' }
  }
  if (payload.point_code) {
    // A machine can have several oil points (gear box + hydraulic), so the
    // point decides the oil; it only has to belong to this machine.
    const point = await db.query('SELECT equipment_id FROM sampling_points WHERE id = $1', [Number(payload.point_code)])
    if (!point.length || Number(point[0].equipment_id) !== Number(equipment[0].id)) {
      return { error: 'Điểm lấy mẫu không thuộc thiết bị này / 取样点不属于该设备' }
    }
  } else if (equipment[0].oil_master_id && Number(equipment[0].oil_master_id) !== Number(payload.oil_code)) {
    return { error: 'Loại dầu không khớp với dầu đang sử dụng của thiết bị / 油品与设备使用油品不一致' }
  }
  return {
    columns: {
      plan_code: String(payload.code ?? ''),
      period_type: periodType,
      period_start: payload.period_start ?? null,
      period_end: payload.period_end ?? null,
      sampling_date: payload.sampling_date ?? null,
      factory_id: Number(payload.factory_code),
      department_id: Number(payload.department_code),
      equipment_id: Number(payload.equipment_code),
      oil_master_id: Number(payload.oil_code),
      sampling_point_id: payload.point_code ?? null,
      responsible_user_id: payload.responsible_user ?? null,
      planned_test_date: payload.planned_test_date ?? null,
      actual_sampling_date: payload.actual_sampling_date ?? null,
      status,
      notes: payload.notes ?? null,
      is_demo: false
    }
  }
}

/**
 * Resolves the standard configured for the oil of the sample so the imported
 * row is classified with exactly the same rules as a manual entry.
 */
async function prepareResult(payload: Record<string, unknown>, ctx: ImportContext): Promise<PreparedRow> {
  const sampleId = Number(payload.sample_id)
  const sample = await db.query('SELECT id, oil_master_id FROM oil_samples WHERE id = $1', [sampleId])
  if (!sample.length) {
    return { error: 'Không tìm thấy mẫu dầu / 未找到油样' }
  }
  const standards = await db.query(
    [
      'SELECT id, parameter_code, parameter_name_vi, parameter_name_zh, unit, limit_min, limit_max',
      'FROM oil_standards',
      'WHERE oil_master_id = $1 AND parameter_code = $2 AND is_active = TRUE'
    ].join('\n'),
    [Number(sample[0].oil_master_id), String(payload.parameter_code)]
  )
  if (!standards.length) {
    return {
      error:
        'Chỉ tiêu ' + String(payload.parameter_code) + ' chưa được cấu hình cho loại dầu này / 该油品尚未配置此参数'
    }
  }
  const standard = standards[0]
  return {
    columns: {
      sample_id: sampleId,
      test_date: payload.test_date ?? null,
      parameter_code: String(standard.parameter_code),
      parameter_name_vi: String(standard.parameter_name_vi),
      parameter_name_zh: String(standard.parameter_name_zh),
      test_value: payload.test_value ?? null,
      unit: payload.unit ?? standard.unit ?? null,
      standard_id: Number(standard.id),
      standard_lower_limit: standard.limit_min ?? null,
      standard_upper_limit: standard.limit_max ?? null,
      laboratory: payload.laboratory ?? null,
      report_no: payload.report_no ?? null,
      remarks: payload.remarks ?? null,
      entered_by: ctx.userId
    }
  }
}

const ENTITIES: Record<string, ImportEntity> = {
  oil_master: {
    key: 'oil_master',
    sheet: 'Oil Master',
    table: 'oil_master',
    codeColumn: 'code',
    fields: OIL_MASTER_FIELDS
  },
  equipment: {
    key: 'equipment',
    sheet: 'Equipment',
    table: 'equipment',
    codeColumn: 'code',
    fields: EQUIPMENT_FIELDS
  },
  test_plan: {
    key: 'test_plan',
    sheet: 'Test Plan',
    table: 'test_plans',
    codeColumn: 'plan_code',
    fields: TEST_PLAN_FIELDS,
    prepare: prepareTestPlan,
    example: {
      code: 'PLAN-2026-0001',
      period_type: 'MONTHLY',
      period_start: '2026-01-01',
      period_end: '2026-01-31',
      sampling_date: '2026-01-15',
      factory_code: 'PCR',
      department_code: 'PCR-MIX',
      equipment_code: 'PCR-MX-001',
      oil_code: 'HYD-68',
      point_code: 'SP-CR-001',
      responsible_user: 'rcl',
      planned_test_date: '2026-01-17',
      actual_sampling_date: '',
      status: 'PLANNED',
      notes: ''
    }
  },
  result: {
    key: 'result',
    sheet: 'Laboratory Results',
    table: 'laboratory_results',
    codeColumn: 'id',
    fields: RESULT_FIELDS,
    prepare: prepareResult,
    duplicateKey: (payload) =>
      String(payload.sample_id_code ?? '').toLowerCase() + '|' + String(payload.parameter_code ?? '').toLowerCase(),
    loadExistingKeys: async () => {
      const rows = await db.query(
        "SELECT lower(s.sample_code) || '|' || lower(lr.parameter_code) AS key FROM laboratory_results lr JOIN oil_samples s ON s.id = lr.sample_id"
      )
      return new Set(rows.map((row) => String(row.key)))
    },
    example: {
      sample_id: 'OIL-2026-0001',
      test_date: '2026-01-17',
      parameter_code: 'VISC40',
      test_value: '68.5',
      unit: 'mm2/s',
      laboratory: 'LAB-01',
      report_no: 'LR-2026-0001',
      remarks: ''
    }
  }
}

const ENTITY_PERMISSIONS: Record<string, string> = {
  oil_master: PERMISSIONS.OIL_MASTER_IMPORT,
  equipment: PERMISSIONS.EQUIPMENT_EDIT,
  test_plan: PERMISSIONS.PLAN_IMPORT,
  result: PERMISSIONS.RESULT_IMPORT
}

/** Every permission that unlocks at least one import data type. */
const IMPORT_PERMISSIONS = [
  PERMISSIONS.OIL_MASTER_IMPORT,
  PERMISSIONS.EQUIPMENT_EDIT,
  PERMISSIONS.PLAN_IMPORT,
  PERMISSIONS.RESULT_IMPORT
]

type RowStatus = 'VALID' | 'ERROR' | 'DUPLICATE'
type RowError = { field: string; message: string }

function parseNumber(raw: string): number | null {
  if (raw === '') return null
  const value = Number(raw.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

function isValidDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false
  const parsed = new Date(raw + 'T00:00:00Z')
  return !Number.isNaN(parsed.getTime())
}

/** Lookup key for a display name: case, spaces and dashes are ignored. */
function nameKey(value: string): string {
  return value.toLowerCase().replace(/[\s\-_·–—]+/g, '')
}

async function loadRefMaps(): Promise<Record<string, Map<string, number>>> {
  const tables = ['departments', 'factories', 'production_lines', 'oil_master', 'equipment', 'sampling_points']
  const maps: Record<string, Map<string, number>> = {}
  for (const table of tables) {
    const rows = await db.query('SELECT id, code FROM ' + table)
    maps[table] = new Map(rows.map((row) => [String(row.code).toLowerCase(), Number(row.id)]))
  }
  // a factory or workshop can also be written by its display name, e.g. "TBR - 密炼";
  // names are compared without spaces or dashes
  for (const table of ['factories', 'departments']) {
    const named = await db.query('SELECT id, name_vi, name_zh FROM ' + table)
    for (const row of named) {
      for (const name of [row.name_vi, row.name_zh]) {
        const key = nameKey(String(name ?? ''))
        if (key && !maps[table].has(key)) maps[table].set(key, Number(row.id))
      }
    }
  }
  const samples = await db.query('SELECT id, sample_code FROM oil_samples')
  maps['oil_samples'] = new Map(samples.map((row) => [String(row.sample_code).toLowerCase(), Number(row.id)]))
  const users = await db.query('SELECT id, username FROM users')
  maps['users'] = new Map(users.map((row) => [String(row.username).toLowerCase(), Number(row.id)]))
  return maps
}

/**
 * Step 1 - parse + validate + stage the uploaded workbook.
 * Nothing is written to the business tables until the user confirms.
 */
router.post(
  '/import/preview',
  requireAnyPermission(IMPORT_PERMISSIONS),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const entityKey = String(req.body?.entity ?? '')
    const entity = ENTITIES[entityKey]
    if (!entity) {
      res.status(400).json({ error: 'UNKNOWN_ENTITY', message: 'Loại dữ liệu import không hợp lệ / 无效的导入类型' })
      return
    }
    const permission = ENTITY_PERMISSIONS[entityKey]
    if (!req.user?.permissions.includes(permission)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Không có quyền import loại dữ liệu này / 无权导入该数据类型' })
      return
    }
    if (!req.file) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Chưa chọn tệp Excel / 未选择 Excel 文件' })
      return
    }

    let rows: string[][]
    try {
      rows = await readSheetRows(req.file.buffer)
    } catch {
      res.status(400).json({ error: 'INVALID_FILE', message: 'Không đọc được tệp Excel / 无法读取 Excel 文件' })
      return
    }
    if (rows.length < 2) {
      res.status(400).json({ error: 'EMPTY_FILE', message: 'Tệp không có dữ liệu / 文件没有数据' })
      return
    }

    const header = rows[0].map((cell) => cell.trim())
    const headerIndex = new Map<string, number>()
    header.forEach((cell, index) => headerIndex.set(cell.toLowerCase(), index))

    const missing = entity.fields
      .filter((field) => field.required)
      .filter((field) => !headerIndex.has(field.header.toLowerCase()))
    if (missing.length) {
      res.status(400).json({
        error: 'MISSING_COLUMNS',
        message: 'Tệp thiếu cột bắt buộc / 文件缺少必需列',
        missing: missing.map((field) => field.header)
      })
      return
    }

    const refMaps = await loadRefMaps()
    const existing = entity.loadExistingKeys
      ? await entity.loadExistingKeys()
      : new Set(
          (
            await db.query('SELECT lower(' + entity.codeColumn + ') AS code FROM ' + entity.table)
          ).map((row) => String(row.code).toLowerCase())
        )
    const seenInFile = new Set<string>()
    const ctx: ImportContext = { userId: req.user!.id, userName: req.user!.username }

    const staged: Array<{
      rowIndex: number
      payload: Record<string, unknown>
      status: RowStatus
      errors: RowError[]
    }> = []

    for (let index = 1; index < rows.length; index++) {
      const cells = rows[index]
      if (!cells || cells.every((cell) => cell === '')) continue
      const errors: RowError[] = []
      const payload: Record<string, unknown> = {}
      let code = ''

      for (const field of entity.fields) {
        const columnIndex = headerIndex.get(field.header.toLowerCase())
        const raw = columnIndex === undefined ? '' : (cells[columnIndex] ?? '').trim()

        if (field.key === 'code') code = raw

        if (field.required && raw === '') {
          errors.push({ field: field.header, message: 'Thiếu giá trị bắt buộc / 必填项为空' })
          continue
        }
        if (raw === '') {
          payload[field.key] = null
          continue
        }
        if (field.type === 'number' || field.type === 'int') {
          const value = parseNumber(raw)
          if (value === null) {
            errors.push({ field: field.header, message: 'Giá trị số không hợp lệ / 数值无效' })
            continue
          }
          if (field.type === 'int' && !Number.isInteger(value)) {
            errors.push({ field: field.header, message: 'Giá trị phải là số nguyên / 必须为整数' })
            continue
          }
          payload[field.key] = value
          continue
        }
        if (field.type === 'date') {
          if (!isValidDate(raw)) {
            errors.push({ field: field.header, message: 'Ngày không hợp lệ (YYYY-MM-DD) / 日期格式无效' })
            continue
          }
          payload[field.key] = raw
          continue
        }
        if (field.type === 'ref') {
          const map = refMaps[field.refTable ?? '']
          const id = map?.get(raw.toLowerCase()) ?? map?.get(nameKey(raw))
          if (!id && field.softRef) {
            // e.g. an account name from another system: keep the row, leave the person blank
            payload[field.key] = null
            continue
          }
          if (!id) {
            errors.push({ field: field.header, message: (field.refLabel ?? 'Danh mục') + ' không tồn tại: ' + raw + ' / 引用不存在' })
            continue
          }
          payload[field.key] = id
          payload[field.key + '_code'] = raw
          continue
        }
        payload[field.key] = raw
      }

      const signature = entity.duplicateKey
        ? entity.duplicateKey(payload)
        : String(payload.code ?? code).toLowerCase()

      let status: RowStatus = 'VALID'
      if (errors.length) {
        status = 'ERROR'
      } else if (entity.prepare) {
        const prepared = await entity.prepare(payload, ctx)
        if ('error' in prepared) {
          status = 'ERROR'
          errors.push({ field: 'row', message: prepared.error })
        } else {
          payload.__columns = prepared.columns
        }
      }

      if (status !== 'ERROR' && signature) {
        if (existing.has(signature) || seenInFile.has(signature)) {
          status = 'DUPLICATE'
          errors.push({
            field: 'code',
            message: 'Mã đã tồn tại trong hệ thống hoặc trong tệp, sẽ được bỏ qua / 编码已存在，将被跳过'
          })
        } else {
          seenInFile.add(signature)
        }
      }

      staged.push({ rowIndex: index, payload, status, errors })
    }

    const batchId = 'IMP-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase()
    const validRows = staged.filter((row) => row.status === 'VALID').length
    const errorRows = staged.filter((row) => row.status === 'ERROR').length
    const duplicateRows = staged.filter((row) => row.status === 'DUPLICATE').length

    await db.query(
      'INSERT INTO import_batches (batch_id, entity_type, file_name, total_rows, valid_rows, error_rows, duplicate_rows, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [batchId, entityKey, req.file.originalname ?? 'upload.xlsx', staged.length, validRows, errorRows, duplicateRows, 'PREVIEW', req.user!.id]
    )
    for (const row of staged) {
      await db.query(
        'INSERT INTO import_staging (batch_id, row_index, payload, status, errors) VALUES ($1,$2,$3,$4,$5)',
        [batchId, row.rowIndex, JSON.stringify(row.payload), row.status, JSON.stringify(row.errors)]
      )
    }

    res.json({
      batchId,
      entity: entityKey,
      fileName: req.file.originalname ?? 'upload.xlsx',
      totalRows: staged.length,
      validRows,
      errorRows,
      duplicateRows,
      columns: entity.fields.map((field) => ({ header: field.header, key: field.key })),
      rows: staged.map((row) => {
        const display: Record<string, unknown> = {}
        entity.fields.forEach((field) => {
          if (field.type === 'ref') {
            display[field.key] = row.payload[field.key + '_code'] ?? row.payload[field.key]
            return
          }
          display[field.key] = row.payload[field.key] ?? null
        })
        return {
          rowIndex: row.rowIndex,
          status: row.status,
          data: display,
          errors: row.errors
        }
      })
    })
  })
)

/**
 * Step 2 - the user confirms, only validated rows are written.
 * Existing records are never overwritten.
 */
router.post(
  '/import/commit',
  requireAnyPermission(IMPORT_PERMISSIONS),
  asyncHandler(async (req, res) => {
    const schema = z.object({ batchId: z.string().min(4) })
    const body = schema.parse(req.body)
    const entityKey = String(req.body?.entity ?? '')
    const entity = ENTITIES[entityKey]
    if (!entity) {
      res.status(400).json({ error: 'UNKNOWN_ENTITY', message: 'Loại dữ liệu import không hợp lệ / 无效的导入类型' })
      return
    }
    const batch = await db.query('SELECT * FROM import_batches WHERE batch_id = $1', [body.batchId])
    if (!batch.length) {
      res.status(404).json({ error: 'BATCH_NOT_FOUND', message: 'Không tìm thấy phiên import / 未找到导入批次' })
      return
    }
    if (batch[0].status === 'COMMITTED') {
      res.status(409).json({ error: 'ALREADY_COMMITTED', message: 'Phiên import đã được ghi / 该导入批次已提交' })
      return
    }

    const staged = await db.query(
      "SELECT * FROM import_staging WHERE batch_id = $1 AND status = 'VALID' ORDER BY row_index",
      [body.batchId]
    )

    const ctx: ImportContext = { userId: req.user!.id, userName: req.user!.username }
    let inserted = 0
    const failed: Array<{ rowIndex: number; message: string }> = []

    for (const row of staged) {
      const payload = row.payload as Record<string, unknown>
      let columns: Record<string, unknown>
      const prepared = payload.__columns
      if (prepared && typeof prepared === 'object' && !Array.isArray(prepared)) {
        columns = prepared as Record<string, unknown>
      } else if (entity.prepare) {
        const result = await entity.prepare(payload, ctx)
        if ('error' in result) {
          failed.push({ rowIndex: Number(row.row_index), message: result.error })
          continue
        }
        columns = result.columns
      } else {
        columns = {}
        entity.fields.forEach((field) => {
          columns[field.column] = payload[field.key] ?? null
        })
      }
      const columnNames = Object.keys(columns)
      const values = columnNames.map((name) => columns[name])
      try {
        await db.query(
          'INSERT INTO ' + entity.table + ' (' + columnNames.map((c) => '"' + c + '"').join(', ') + ') VALUES (' + columnNames.map((_, i) => '$' + (i + 1)).join(', ') + ')',
          values
        )
        inserted += 1
      } catch (err) {
        failed.push({
          rowIndex: Number(row.row_index),
          message: err instanceof Error ? err.message : 'Lỗi ghi dữ liệu'
        })
      }
    }

    await db.query('UPDATE import_batches SET status = $1, committed_at = now() WHERE batch_id = $2', ['COMMITTED', body.batchId])
    await writeAudit({
      entityType: 'import_batch',
      entityId: body.batchId,
      action: 'IMPORT_COMMIT',
      fieldName: entityKey,
      oldValue: null,
      newValue: 'inserted=' + inserted + ', failed=' + failed.length,
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })

    res.json({ ok: true, batchId: body.batchId, inserted, failed })
  })
)

/** Download a template workbook for the import screen. */
router.get(
  '/import/template/:entity',
  requireAnyPermission(IMPORT_PERMISSIONS),
  asyncHandler(async (req, res) => {
    const entity = ENTITIES[req.params.entity]
    if (!entity) {
      res.status(404).json({ error: 'UNKNOWN_ENTITY', message: 'Không tìm thấy mẫu import / 未找到导入模板' })
      return
    }
    const example: Record<string, unknown> = {}
    entity.fields.forEach((field) => {
      example[field.key] = entity.example?.[field.key] ?? (field.key === 'code' ? 'SAMPLE-001' : '')
    })
    const buffer = await buildWorkbook([
      {
        name: entity.sheet,
        columns: entity.fields.map((field) => ({ header: field.header, key: field.key, width: 24 })),
        rows: [example]
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-template-' + entity.key + '.xlsx"')
    res.send(buffer)
  })
)

/* ------------------------------ exports ------------------------------ */

const OIL_EXPORT_COLUMNS = [
  { header: 'Oil ID', key: 'code' },
  { header: 'Oil Name VI', key: 'name_vi' },
  { header: '油品名称', key: 'name_zh' },
  { header: 'Brand', key: 'brand' },
  { header: 'Oil Type', key: 'oil_type' },
  { header: 'ISO VG', key: 'iso_vg' },
  { header: 'Viscosity Grade', key: 'viscosity_grade' },
  { header: 'Manufacturer', key: 'manufacturer' },
  { header: 'Applicable Equipment', key: 'applicable_equipment' },
  { header: 'Department', key: 'department_name' },
  { header: 'Standard Viscosity', key: 'standard_viscosity' },
  { header: 'Reference Temperature', key: 'reference_temperature' },
  { header: 'Water Limit (%)', key: 'water_limit' },
  { header: 'NAS Limit', key: 'nas_limit' },
  { header: 'TAN Limit', key: 'tan_limit' },
  { header: 'Standard Count', key: 'standard_count' },
  { header: 'Equipment Count', key: 'equipment_count' },
  { header: 'Notes', key: 'notes' }
]

const EQUIPMENT_EXPORT_COLUMNS = [
  { header: 'Equipment ID', key: 'code' },
  { header: 'Equipment Name VI', key: 'name_vi' },
  { header: '设备名称', key: 'name_zh' },
  { header: 'Factory', key: 'factory_name' },
  { header: 'Department', key: 'department_name' },
  { header: 'Production Line', key: 'line_name' },
  { header: 'Equipment Type', key: 'equipment_type' },
  { header: 'Oil Code', key: 'oil_code' },
  { header: 'Oil Name VI', key: 'oil_name_vi' },
  { header: '油品名称', key: 'oil_name_zh' },
  { header: 'Lubrication Point', key: 'lubrication_point' },
  { header: 'Oil Capacity (L)', key: 'oil_capacity_l' },
  { header: 'Oil Change Date', key: 'oil_change_date' },
  { header: 'Last Sampling Date', key: 'last_sampling_date' },
  { header: 'Next Sampling Date', key: 'next_sampling_date' },
  { header: 'Status', key: 'status' },
  { header: 'Sampling Points', key: 'sampling_point_count' },
  { header: 'Notes', key: 'notes' }
]

router.get(
  '/oil-master/export',
  requirePermission(PERMISSIONS.OIL_MASTER_EXPORT),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'xlsx')
    const rows = await db.query(
      [
        'SELECT om.code, om.name_vi, om.name_zh, om.brand, om.oil_type, om.iso_vg, om.viscosity_grade,',
        '  om.manufacturer, om.applicable_equipment, d.name_vi AS department_name, om.standard_viscosity,',
        '  om.reference_temperature, om.water_limit, om.nas_limit, om.tan_limit, om.notes,',
        '  (SELECT COUNT(*)::int FROM oil_standards os WHERE os.oil_master_id = om.id) AS standard_count,',
        '  (SELECT COUNT(*)::int FROM equipment e WHERE e.oil_master_id = om.id) AS equipment_count',
        'FROM oil_master om LEFT JOIN departments d ON d.id = om.department_id ORDER BY om.code'
      ].join('\n')
    )
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="oac-oil-master.csv"')
      res.send(buildCsv(OIL_EXPORT_COLUMNS, rows as unknown as Array<Record<string, unknown>>))
      return
    }
    const buffer = await buildWorkbook([
      {
        name: 'Oil Master',
        columns: OIL_EXPORT_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: 24 })),
        rows: rows as unknown as Array<Record<string, unknown>>
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-oil-master.xlsx"')
    res.send(buffer)
  })
)

router.get(
  '/equipment/export',
  requirePermission(PERMISSIONS.EQUIPMENT_VIEW),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'xlsx')
    const rows = await db.query(
      [
        'SELECT e.code, e.name_vi, e.name_zh, f.name_vi AS factory_name, d.name_vi AS department_name,',
        '  pl.name_vi AS line_name, e.equipment_type, om.code AS oil_code, om.name_vi AS oil_name_vi,',
        '  om.name_zh AS oil_name_zh, e.lubrication_point, e.oil_capacity_l, e.oil_change_date,',
        '  e.last_sampling_date, e.next_sampling_date, e.status, e.notes,',
        '  (SELECT COUNT(*)::int FROM sampling_points sp WHERE sp.equipment_id = e.id) AS sampling_point_count',
        'FROM equipment e',
        'JOIN factories f ON f.id = e.factory_id',
        'JOIN departments d ON d.id = e.department_id',
        'LEFT JOIN production_lines pl ON pl.id = e.line_id',
        'LEFT JOIN oil_master om ON om.id = e.oil_master_id',
        'ORDER BY e.code'
      ].join('\n')
    )
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="oac-equipment.csv"')
      res.send(buildCsv(EQUIPMENT_EXPORT_COLUMNS, rows as unknown as Array<Record<string, unknown>>))
      return
    }
    const buffer = await buildWorkbook([
      {
        name: 'Equipment',
        columns: EQUIPMENT_EXPORT_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: 24 })),
        rows: rows as unknown as Array<Record<string, unknown>>
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-equipment.xlsx"')
    res.send(buffer)
  })
)

router.get(
  '/oil-master/standards/export',
  requirePermission(PERMISSIONS.STANDARD_VIEW),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'xlsx')
    const rows = await db.query(
      [
        'SELECT om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh,',
        '  os.parameter_code, os.parameter_name_vi, os.parameter_name_zh, os.unit, os.limit_type,',
        '  os.limit_min, os.limit_max, os.warn_min, os.warn_max, os.crit_min, os.crit_max, os.test_method',
        'FROM oil_standards os JOIN oil_master om ON om.id = os.oil_master_id ORDER BY om.code, os.parameter_code'
      ].join('\n')
    )
    const columns = [
      { header: 'Oil Code', key: 'oil_code' },
      { header: 'Oil Name VI', key: 'oil_name_vi' },
      { header: '油品名称', key: 'oil_name_zh' },
      { header: 'Parameter', key: 'parameter_code' },
      { header: 'Parameter VI', key: 'parameter_name_vi' },
      { header: '参数名称', key: 'parameter_name_zh' },
      { header: 'Unit', key: 'unit' },
      { header: 'Limit Type', key: 'limit_type' },
      { header: 'Limit Min', key: 'limit_min' },
      { header: 'Limit Max', key: 'limit_max' },
      { header: 'Warn Min', key: 'warn_min' },
      { header: 'Warn Max', key: 'warn_max' },
      { header: 'Crit Min', key: 'crit_min' },
      { header: 'Crit Max', key: 'crit_max' },
      { header: 'Test Method', key: 'test_method' }
    ]
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="oac-standards.csv"')
      res.send(buildCsv(columns, rows as unknown as Array<Record<string, unknown>>))
      return
    }
    const buffer = await buildWorkbook([
      {
        name: 'Standards',
        columns: columns.map((column) => ({ header: column.header, key: column.key, width: 22 })),
        rows: rows as unknown as Array<Record<string, unknown>>
      }
    ])
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="oac-standards.xlsx"')
    res.send(buffer)
  })
)

export default router
