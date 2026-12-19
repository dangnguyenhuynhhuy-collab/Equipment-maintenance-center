import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { z } from 'zod'
import { db } from '../db/index.js'
import { config } from '../config.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp } from '../middleware/auth.js'
import { parseBreakdownWorkbook, splitBilingual } from '../lib/breakdownImport.js'
import { buildThermalPointTemplate, parseThermalPointWorkbook } from '../lib/thermalPointImport.js'

/**
 * Equipment maintenance / 设备保全:
 *  - thermal imaging per production process (mixing, extrusion, building, curing)
 *  - breakdowns and the MTTR / MTBF indicators
 */
const router = Router()

export const PROCESSES = ['MIXING', 'EXTRUSION', 'BUILDING', 'CURING'] as const
export const THERMAL_COMPONENTS = ['ELECTRICAL', 'MOTOR', 'GEARBOX', 'BEARING', 'HYDRAULIC', 'OTHER'] as const
export type Level = 'OK' | 'WARN' | 'CRIT'

const fail = (status: number, message: string) => Object.assign(new Error(message), { status, expose: true })
const iso = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10))
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
const todayIso = (): string => {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
export const levelOf = (temp: number | null, warn: number, crit: number): Level | null =>
  temp === null ? null : temp >= crit ? 'CRIT' : temp >= warn ? 'WARN' : 'OK'

const optText = (max: number) =>
  z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(max).nullable())
const optNum = (min: number, max: number) =>
  z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(min).max(max).nullable())
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không hợp lệ / 日期无效')
const monthStr = z.string().regex(/^\d{4}-\d{2}$/, 'Tháng không hợp lệ / 月份无效')

async function audit(req: Parameters<typeof clientIp>[0], entityType: string, entityId: number, action: string, field: string, oldValue: string | null, newValue: string | null) {
  await writeAudit({
    entityType,
    entityId,
    action,
    fieldName: field,
    oldValue,
    newValue,
    userId: req.user!.id,
    userName: req.user!.username,
    ipAddress: clientIp(req)
  })
}

/* ================================ thermal ================================ */

const IMAGE_ENTITY = 'process_thermal_reading'
const IMAGE_DIR = path.join(config.uploadsDir, 'process-thermal')
fs.mkdirSync(IMAGE_DIR, { recursive: true })
const MAX_IMAGES = 6
const IMAGE_TYPES: Array<{ ext: string; mime: string; magic: (b: Buffer) => boolean }> = [
  { ext: '.jpg', mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.png', mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) }
]
const imageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, IMAGE_DIR),
    filename: (_req, _file, cb) => cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.img')
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: MAX_IMAGES }
})
const insideImageDir = (file: string): boolean => path.resolve(file).startsWith(path.resolve(IMAGE_DIR) + path.sep)

function sniffImage(file: string) {
  const fd = fs.openSync(file, 'r')
  try {
    const head = Buffer.alloc(8)
    fs.readSync(fd, head, 0, 8, 0)
    return IMAGE_TYPES.find((t) => t.magic(head)) ?? null
  } finally {
    fs.closeSync(fd)
  }
}

async function removeImages(where: string, params: unknown[]): Promise<void> {
  const images = await db.query('SELECT id, file_path FROM attachments WHERE entity_type = $1 AND ' + where, [IMAGE_ENTITY, ...params])
  for (const img of images) {
    const file = String(img.file_path)
    if (insideImageDir(file)) fs.rmSync(path.resolve(file), { force: true })
  }
  if (images.length) await db.query('DELETE FROM attachments WHERE id = ANY($1::int[])', [images.map((i) => Number(i.id))])
}

/** Latest reading of every active point with its level, change and image count. */
export async function buildThermalOverview(filter: { process?: string } = {}) {
  const params: unknown[] = []
  let where = 'p.is_active = TRUE'
  if (filter.process) {
    params.push(filter.process)
    where += ' AND p.process = $' + params.length
  }
  const rows = await db.query(
    [
      'SELECT p.id, p.code, p.process, p.component, p.name_vi, p.name_zh, p.warn_c, p.crit_c, p.notes,',
      '  e.code AS equipment_code, e.name_vi AS equipment_vi, e.name_zh AS equipment_zh, p.equipment_id,',
      '  cur.id AS cur_id, cur.measured_date AS cur_date, cur.temp_max AS cur_temp, cur.temp_ambient AS cur_ambient,',
      '  prev.measured_date AS prev_date, prev.temp_max AS prev_temp,',
      '  (SELECT COUNT(*)::int FROM process_thermal_readings r WHERE r.point_id = p.id) AS readings,',
      "  (SELECT COUNT(*)::int FROM attachments a JOIN process_thermal_readings r ON r.id = a.entity_id WHERE a.entity_type = 'process_thermal_reading' AND r.point_id = p.id) AS images,",
      "  (SELECT a.id FROM attachments a WHERE a.entity_type = 'process_thermal_reading' AND a.entity_id = cur.id ORDER BY a.id DESC LIMIT 1) AS cur_image",
      'FROM process_thermal_points p',
      'LEFT JOIN equipment e ON e.id = p.equipment_id',
      'LEFT JOIN LATERAL (SELECT * FROM process_thermal_readings r WHERE r.point_id = p.id ORDER BY r.measured_date DESC LIMIT 1) cur ON TRUE',
      'LEFT JOIN LATERAL (SELECT * FROM process_thermal_readings r WHERE r.point_id = p.id AND r.measured_date < cur.measured_date ORDER BY r.measured_date DESC LIMIT 1) prev ON TRUE',
      'WHERE ' + where,
      'ORDER BY p.process, p.code'
    ].join('\n'),
    params
  )
  const points = rows.map((r) => {
    const warn = Number(r.warn_c)
    const crit = Number(r.crit_c)
    const temp = num(r.cur_temp)
    const ambient = num(r.cur_ambient)
    const prev = num(r.prev_temp)
    return {
      id: Number(r.id),
      code: String(r.code),
      process: String(r.process),
      component: String(r.component),
      nameVi: String(r.name_vi),
      nameZh: String(r.name_zh),
      warnC: warn,
      critC: crit,
      notes: r.notes ? String(r.notes) : null,
      equipmentId: num(r.equipment_id),
      equipmentCode: r.equipment_code ? String(r.equipment_code) : null,
      equipmentVi: r.equipment_vi ? String(r.equipment_vi) : null,
      equipmentZh: r.equipment_zh ? String(r.equipment_zh) : null,
      latest:
        r.cur_id === null
          ? null
          : {
              id: Number(r.cur_id),
              date: iso(r.cur_date),
              tempMax: temp as number,
              tempAmbient: ambient,
              rise: ambient === null || temp === null ? null : Math.round((temp - ambient) * 10) / 10,
              level: levelOf(temp, warn, crit),
              imageId: num(r.cur_image)
            },
      previous: r.prev_date ? { date: iso(r.prev_date), tempMax: prev as number } : null,
      change: temp !== null && prev !== null ? Math.round((temp - prev) * 10) / 10 : null,
      readings: Number(r.readings),
      images: Number(r.images)
    }
  })
  const byProcess = PROCESSES.map((process) => {
    const list = points.filter((p) => p.process === process)
    return {
      process,
      points: list.length,
      measured: list.filter((p) => p.latest).length,
      warn: list.filter((p) => p.latest?.level === 'WARN').length,
      crit: list.filter((p) => p.latest?.level === 'CRIT').length
    }
  })
  return {
    summary: {
      points: points.length,
      measured: points.filter((p) => p.latest).length,
      notMeasured: points.filter((p) => !p.latest).length,
      ok: points.filter((p) => p.latest?.level === 'OK').length,
      warn: points.filter((p) => p.latest?.level === 'WARN').length,
      crit: points.filter((p) => p.latest?.level === 'CRIT').length
    },
    byProcess,
    points,
    sources: [
      'process_thermal_points / process_thermal_readings: ' + points.length + ' điểm đo / 测温点',
      'Mức: ≥ ngưỡng nguy hiểm = Nguy hiểm, ≥ ngưỡng cảnh báo = Cảnh báo (ngưỡng riêng từng điểm) / 等级按各测点阈值判断'
    ]
  }
}

const overviewQuery = z.object({ process: z.enum(PROCESSES).optional() })

router.get(
  '/thermal/overview',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = overviewQuery.parse(req.query)
    res.json(await buildThermalOverview(q))
  })
)

async function readingHistory(pointId: number) {
  const rows = await db.query(
    [
      'SELECT r.id, r.measured_date, r.temp_max, r.temp_ambient, r.note, u.full_name AS entered_by,',
      "  COALESCE((SELECT json_agg(json_build_object('id', a.id, 'name', a.file_name) ORDER BY a.id) FROM attachments a WHERE a.entity_type = 'process_thermal_reading' AND a.entity_id = r.id), '[]'::json) AS images",
      'FROM process_thermal_readings r LEFT JOIN users u ON u.id = r.entered_by',
      'WHERE r.point_id = $1 ORDER BY r.measured_date'
    ].join('\n'),
    [pointId]
  )
  return rows.map((r) => {
    const raw = typeof r.images === 'string' ? JSON.parse(r.images) : r.images
    return {
      id: Number(r.id),
      date: iso(r.measured_date),
      tempMax: Number(r.temp_max),
      tempAmbient: num(r.temp_ambient),
      note: r.note ? String(r.note) : null,
      enteredBy: r.entered_by ? String(r.entered_by) : null,
      images: (Array.isArray(raw) ? raw : []).map((i: { id: number; name: string }) => ({ id: Number(i.id), name: String(i.name) }))
    }
  })
}

router.get(
  '/thermal/points/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const overview = await buildThermalOverview()
    const point = overview.points.find((p) => p.id === id)
    if (!point) throw fail(404, 'Không tìm thấy điểm đo / 未找到测温点')
    res.json({ point, readings: await readingHistory(id) })
  })
)

const pointBody = z
  .object({
    code: z.string().trim().min(1).max(40),
    process: z.enum(PROCESSES),
    component: z.enum(THERMAL_COMPONENTS),
    nameVi: z.string().trim().min(1).max(200),
    nameZh: z.string().trim().min(1).max(200),
    equipmentId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
    warnC: z.coerce.number().min(0).max(400),
    critC: z.coerce.number().min(0).max(400),
    notes: optText(500)
  })
  .refine((b) => b.critC > b.warnC, { message: 'Ngưỡng nguy hiểm phải lớn hơn ngưỡng cảnh báo / 危险阈值须大于警告阈值', path: ['critC'] })

router.post(
  '/thermal/points',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const b = pointBody.parse(req.body)
    const dup = await db.query('SELECT id FROM process_thermal_points WHERE code = $1', [b.code])
    if (dup.length) throw fail(409, 'Mã điểm đo đã tồn tại / 测温点编号已存在')
    const rows = await db.query(
      'INSERT INTO process_thermal_points (code, process, component, name_vi, name_zh, equipment_id, warn_c, crit_c, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
      [b.code, b.process, b.component, b.nameVi, b.nameZh, b.equipmentId, b.warnC, b.critC, b.notes]
    )
    const id = Number(rows[0].id)
    await audit(req, 'process_thermal_points', id, 'CREATE', 'code', null, b.code)
    res.status(201).json({ id })
  })
)

router.put(
  '/thermal/points/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const b = pointBody.parse(req.body)
    const old = await db.query('SELECT code, warn_c, crit_c FROM process_thermal_points WHERE id = $1', [id])
    if (!old.length) throw fail(404, 'Không tìm thấy điểm đo / 未找到测温点')
    const dup = await db.query('SELECT id FROM process_thermal_points WHERE code = $1 AND id <> $2', [b.code, id])
    if (dup.length) throw fail(409, 'Mã điểm đo đã tồn tại / 测温点编号已存在')
    await db.query(
      'UPDATE process_thermal_points SET code=$1, process=$2, component=$3, name_vi=$4, name_zh=$5, equipment_id=$6, warn_c=$7, crit_c=$8, notes=$9, updated_at=now() WHERE id=$10',
      [b.code, b.process, b.component, b.nameVi, b.nameZh, b.equipmentId, b.warnC, b.critC, b.notes, id]
    )
    await audit(req, 'process_thermal_points', id, 'UPDATE', 'limits', Number(old[0].warn_c) + '/' + Number(old[0].crit_c), b.warnC + '/' + b.critC)
    res.json({ ok: true })
  })
)

/** Points are deactivated, never deleted, so their history stays in the reports. */
router.delete(
  '/thermal/points/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const old = await db.query('SELECT code FROM process_thermal_points WHERE id = $1 AND is_active = TRUE', [id])
    if (!old.length) throw fail(404, 'Không tìm thấy điểm đo / 未找到测温点')
    await db.query('UPDATE process_thermal_points SET is_active = FALSE, updated_at = now() WHERE id = $1', [id])
    await audit(req, 'process_thermal_points', id, 'DEACTIVATE', 'is_active', 'true', 'false')
    res.json({ ok: true })
  })
)

/* -------- bulk import of points and readings from Excel / 测温点及记录批量导入 -------- */

const xlsxUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } })

async function readPointFile(file?: Express.Multer.File) {
  if (!file) throw fail(400, 'Chưa chọn file / 未选择文件')
  if (file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
    throw fail(400, 'File phải là Excel .xlsx (file .xls cũ hãy mở bằng Excel rồi lưu lại dạng .xlsx) / 请上传 .xlsx 文件')
  }
  try {
    return await parseThermalPointWorkbook(file.buffer)
  } catch (err) {
    throw fail(400, 'Không đọc được file Excel / 无法读取 Excel 文件: ' + (err instanceof Error ? err.message : String(err)))
  }
}

router.get(
  '/thermal/import/template',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (_req, res) => {
    const buf = await buildThermalPointTemplate()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-diem-do-nhiet.xlsx"')
    res.send(buf)
  })
)

router.post(
  '/thermal/import/preview',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  xlsxUpload.single('file'),
  asyncHandler(async (req, res) => {
    const p = await readPointFile(req.file)
    const existing = await db.query('SELECT code FROM process_thermal_points WHERE code = ANY($1::text[])', [[...p.points.map((x) => x.code), ...p.readings.map((x) => x.code)]])
    const known = new Set(existing.map((r) => String(r.code)))
    const eq = p.points.some((x) => x.equipmentCode)
      ? new Set((await db.query('SELECT UPPER(code) AS code FROM equipment WHERE UPPER(code) = ANY($1::text[])', [p.points.map((x) => x.equipmentCode).filter(Boolean)])).map((r) => String(r.code)))
      : new Set<string>()
    const inFile = new Set(p.points.map((x) => x.code))
    const issues = [...p.issues]
    const missingEq = [...new Set(p.points.filter((x) => x.equipmentCode && !eq.has(x.equipmentCode)).map((x) => x.equipmentCode as string))]
    if (missingEq.length) {
      issues.push(missingEq.length + ' mã thiết bị chưa có trong Danh mục thiết bị (' + missingEq.slice(0, 8).join(', ') + (missingEq.length > 8 ? ', …' : '') +
        '): điểm vẫn được tạo, chưa liên kết thiết bị / ' + missingEq.length + ' 个设备编号未在设备目录中，测点照常创建但不关联')
    }
    const orphan = p.readings.filter((r) => !inFile.has(r.code) && !known.has(r.code))
    for (const r of orphan) issues.push('Kết quả dòng ' + r.rowNo + ': chưa có điểm đo mã ' + r.code + ', bỏ qua / 测点不存在，跳过')
    res.json({
      points: p.points.map((x) => ({ ...x, exists: known.has(x.code), equipmentFound: x.equipmentCode ? eq.has(x.equipmentCode) : null })),
      readings: p.readings.filter((r) => inFile.has(r.code) || known.has(r.code)),
      issues
    })
  })
)

router.post(
  '/thermal/import/commit',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  xlsxUpload.single('file'),
  asyncHandler(async (req, res) => {
    const p = await readPointFile(req.file)
    const userId = req.user!.id
    const out = { created: 0, updated: 0, readings: 0, skipped: 0 }
    await db.transaction(async (tx) => {
      const ids = new Map<string, number>()
      for (const x of p.points) {
        const eq = x.equipmentCode ? await tx.query('SELECT id FROM equipment WHERE UPPER(code) = $1', [x.equipmentCode]) : []
        const equipmentId = eq.length ? Number(eq[0].id) : null
        const old = await tx.query('SELECT id FROM process_thermal_points WHERE code = $1', [x.code])
        if (old.length) {
          await tx.query(
            'UPDATE process_thermal_points SET process=$2, component=$3, name_vi=$4, name_zh=$5, equipment_id=COALESCE($6, equipment_id), warn_c=$7, crit_c=$8, notes=COALESCE($9, notes), is_active=TRUE, updated_at=now() WHERE id=$1',
            [Number(old[0].id), x.process, x.component, x.nameVi, x.nameZh, equipmentId, x.warnC, x.critC, x.notes]
          )
          ids.set(x.code, Number(old[0].id))
          out.updated++
        } else {
          const rows = await tx.query(
            'INSERT INTO process_thermal_points (code, process, component, name_vi, name_zh, equipment_id, warn_c, crit_c, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
            [x.code, x.process, x.component, x.nameVi, x.nameZh, equipmentId, x.warnC, x.critC, x.notes]
          )
          ids.set(x.code, Number(rows[0].id))
          out.created++
        }
      }
      for (const r of p.readings) {
        let pointId = ids.get(r.code)
        if (!pointId) {
          const row = await tx.query('SELECT id FROM process_thermal_points WHERE code = $1', [r.code])
          if (!row.length) { out.skipped++; continue }
          pointId = Number(row[0].id)
          ids.set(r.code, pointId)
        }
        await tx.query(
          [
            'INSERT INTO process_thermal_readings (point_id, measured_date, temp_max, temp_ambient, note, entered_by) VALUES ($1,$2::date,$3,$4,$5,$6)',
            'ON CONFLICT (point_id, measured_date) DO UPDATE SET temp_max = EXCLUDED.temp_max, temp_ambient = COALESCE(EXCLUDED.temp_ambient, process_thermal_readings.temp_ambient),',
            '  note = COALESCE(EXCLUDED.note, process_thermal_readings.note), entered_by = EXCLUDED.entered_by, updated_at = now()'
          ].join('\n'),
          [pointId, r.date, r.tempMax, r.tempAmbient, r.note, userId]
        )
        out.readings++
      }
    })
    await audit(req, 'process_thermal_points', 0, 'IMPORT', 'file', null, JSON.stringify(out))
    res.status(201).json(out)
  })
)

const readingBody = z.object({
  measuredDate: dateStr,
  tempMax: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(-30).max(400).nullable()),
  tempAmbient: optNum(-30, 80),
  note: optText(500)
})

/**
 * Saves the reading of one date (insert or update) and appends the uploaded
 * images. A temperature is required for a new date; images alone can be
 * added to a date that already has a reading.
 */
router.post(
  '/thermal/points/:id/readings',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  imageUpload.array('images', MAX_IMAGES),
  asyncHandler(async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? []
    const drop = () => files.forEach((f) => fs.rmSync(f.path, { force: true }))
    try {
      const pointId = z.coerce.number().int().positive().parse(req.params.id)
      const b = readingBody.parse(req.body)
      if (b.measuredDate > todayIso()) throw fail(400, 'Ngày đo ở tương lai / 测量日期不能晚于今天')
      const point = await db.query('SELECT id FROM process_thermal_points WHERE id = $1 AND is_active = TRUE', [pointId])
      if (!point.length) throw fail(404, 'Không tìm thấy điểm đo / 未找到测温点')
      const types = files.map((f) => sniffImage(f.path))
      if (types.some((t) => !t)) throw fail(400, 'Ảnh nhiệt phải là JPG hoặc PNG / 热成像图片须为 JPG 或 PNG')

      const existing = await db.query('SELECT id, temp_max FROM process_thermal_readings WHERE point_id = $1 AND measured_date = $2::date', [pointId, b.measuredDate])
      let readingId: number
      if (b.tempMax === null) {
        if (!existing.length) throw fail(400, 'Nhập nhiệt độ max cho ngày đo mới / 新测量日期须填写最高温度')
        if (!files.length) throw fail(400, 'Nhập nhiệt độ hoặc chọn ảnh / 请填写温度或选择图片')
        readingId = Number(existing[0].id)
      } else {
        const rows = await db.query(
          [
            'INSERT INTO process_thermal_readings (point_id, measured_date, temp_max, temp_ambient, note, entered_by)',
            'VALUES ($1, $2::date, $3, $4, $5, $6)',
            'ON CONFLICT (point_id, measured_date) DO UPDATE SET temp_max = EXCLUDED.temp_max, temp_ambient = EXCLUDED.temp_ambient,',
            '  note = COALESCE(EXCLUDED.note, process_thermal_readings.note), entered_by = EXCLUDED.entered_by, updated_at = now()',
            'RETURNING id'
          ].join('\n'),
          [pointId, b.measuredDate, b.tempMax, b.tempAmbient, b.note, req.user!.id]
        )
        readingId = Number(rows[0].id)
      }
      const count = await db.query('SELECT COUNT(*)::int AS c FROM attachments WHERE entity_type = $1 AND entity_id = $2', [IMAGE_ENTITY, readingId])
      if (Number(count[0].c) + files.length > MAX_IMAGES) throw fail(400, 'Mỗi lần đo tối đa ' + MAX_IMAGES + ' ảnh / 每次测量最多 ' + MAX_IMAGES + ' 张图片')
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        const type = types[i]!
        const finalPath = file.path.replace(/\.img$/, type.ext)
        fs.renameSync(file.path, finalPath)
        file.path = finalPath
        const name = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200)
        await db.query(
          'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [IMAGE_ENTITY, readingId, name, finalPath, type.mime, file.size, req.user!.id]
        )
      }
      await audit(
        req, 'process_thermal_readings', readingId, existing.length ? 'UPDATE' : 'CREATE', 'temp_max',
        existing.length ? String(Number(existing[0].temp_max)) : null,
        b.measuredDate + ' ' + (b.tempMax ?? Number(existing[0]?.temp_max)) + '°C' + (files.length ? ' +' + files.length + ' image' : '')
      )
      res.status(201).json({ id: readingId })
    } catch (err) {
      drop()
      throw err
    }
  })
)

router.delete(
  '/thermal/readings/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT measured_date, temp_max FROM process_thermal_readings WHERE id = $1', [id])
    if (!rows.length) throw fail(404, 'Không tìm thấy lần đo / 未找到测温记录')
    await removeImages('entity_id = $2', [id])
    await db.query('DELETE FROM process_thermal_readings WHERE id = $1', [id])
    await audit(req, 'process_thermal_readings', id, 'DELETE', 'temp_max', iso(rows[0].measured_date) + ' ' + Number(rows[0].temp_max) + '°C', null)
    res.json({ ok: true })
  })
)

router.delete(
  '/thermal/images/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT entity_id, file_name FROM attachments WHERE id = $1 AND entity_type = $2', [id, IMAGE_ENTITY])
    if (!rows.length) throw fail(404, 'Không tìm thấy ảnh / 未找到图片')
    await removeImages('id = $2', [id])
    await audit(req, 'process_thermal_readings', Number(rows[0].entity_id), 'DELETE_IMAGE', 'image', String(rows[0].file_name), null)
    res.json({ ok: true })
  })
)

router.get(
  '/thermal/images/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT file_path, mime_type FROM attachments WHERE id = $1 AND entity_type = $2', [id, IMAGE_ENTITY])
    if (!rows.length || !insideImageDir(String(rows[0].file_path)) || !fs.existsSync(String(rows[0].file_path))) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy ảnh nhiệt / 未找到热成像图片' })
      return
    }
    res.setHeader('Content-Type', String(rows[0].mime_type))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.sendFile(path.resolve(String(rows[0].file_path)))
  })
)

/* ================================ breakdowns ================================ */

const hours = (from: unknown, to: unknown): number | null =>
  to === null || to === undefined ? null : Math.round(((new Date(String(to)).getTime() - new Date(String(from)).getTime()) / 3600000) * 100) / 100

/** SQL condition: column falls in the month (plant time zone). Pushes 2 params. */
function monthWhere(column: string, params: unknown[], month: string): string {
  params.push(month + '-01', config.plantTz)
  const a = '$' + (params.length - 1)
  const tz = '$' + params.length
  return '(' + column + ' >= (' + a + "::timestamp AT TIME ZONE " + tz + ') AND ' + column + ' < ((' + a + "::timestamp + INTERVAL '1 month') AT TIME ZONE " + tz + '))'
}

export async function listBreakdowns(month?: string) {
  const params: unknown[] = []
  const where = month ? monthWhere('b.started_at', params, month) : 'TRUE'
  const rows = await db.query(
    [
      'SELECT b.*, COALESCE(e.code, b.asset_code) AS eq_code, e.name_vi AS eq_vi, e.name_zh AS eq_zh',
      'FROM breakdowns b LEFT JOIN equipment e ON e.id = b.equipment_id',
      'WHERE ' + where,
      'ORDER BY b.started_at DESC LIMIT 2000'
    ].join('\n'),
    params
  )
  return rows.map((r) => {
    const asset = r.asset_name ? splitBilingual(String(r.asset_name)) : null
    return {
    id: Number(r.id),
    code: String(r.code),
    equipmentId: r.equipment_id === null ? null : Number(r.equipment_id),
    equipmentCode: r.eq_code ? String(r.eq_code) : '',
    equipmentVi: r.eq_vi ? String(r.eq_vi) : asset ? asset.vi : '',
    equipmentZh: r.eq_zh ? String(r.eq_zh) : asset ? asset.zh ?? asset.vi : '',
    location: r.location ? String(r.location) : null,
    section: r.section ? String(r.section) : null,
    note: r.note ? String(r.note) : null,
    imported: r.import_key !== null && r.import_key !== undefined,
    startedAt: new Date(String(r.started_at)).toISOString(),
    endedAt: r.ended_at ? new Date(String(r.ended_at)).toISOString() : null,
    repairHours: hours(r.started_at, r.ended_at),
    causeVi: String(r.cause_vi),
    causeZh: r.cause_zh ? String(r.cause_zh) : null,
    actionVi: r.action_vi ? String(r.action_vi) : null,
    actionZh: r.action_zh ? String(r.action_zh) : null
    }
  })
}

router.get(
  '/breakdowns',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = z.object({ month: monthStr.optional() }).parse(req.query)
    res.json({ items: await listBreakdowns(q.month) })
  })
)

/** Per section of the month: breakdowns, minutes, MTTR (min), MTBF (h) from planned running hours. */
export async function sectionStats(month: string) {
  const params: unknown[] = []
  const where = monthWhere('started_at', params, month)
  const rows = await db.query(
    [
      "SELECT COALESCE(section, '') AS section, COUNT(*)::int AS n,",
      '  COUNT(*) FILTER (WHERE ended_at IS NOT NULL)::int AS closed,',
      '  COALESCE(SUM(EXTRACT(EPOCH FROM (ended_at - started_at)) / 60) FILTER (WHERE ended_at IS NOT NULL), 0)::float AS minutes',
      'FROM breakdowns WHERE ' + where + ' GROUP BY 1 ORDER BY 1'
    ].join('\n'),
    params
  )
  const plan = await db.query('SELECT section, runtime_hours::float AS h, reported_count, reported_minutes::float AS rm FROM breakdown_runtime WHERE month = $1', [month])
  const planBy = new Map(plan.map((p) => [String(p.section), p]))
  const num = '一二三四五六七八九十'
  const key = (t: string) => t.replace(/[一二三四五六七八九十]/g, (c) => String(num.indexOf(c) + 1).padStart(2, '0'))
  rows.sort((a, b) => key(String(a.section)).localeCompare(key(String(b.section))))
  return rows
    .filter((r) => r.section !== '' || rows.length === 1)
    .map((r) => {
      const n = Number(r.n)
      const closed = Number(r.closed)
      const minutes = Math.round(Number(r.minutes))
      const p = planBy.get(String(r.section))
      const runtime = p ? Number(p.h) : null
      return {
        section: String(r.section) || '—',
        breakdowns: n,
        minutes,
        mttr: closed ? Math.round((minutes / closed) * 10) / 10 : null,
        runtimeHours: runtime,
        mtbf: runtime && n ? Math.round((runtime / n) * 10) / 10 : null,
        reportedCount: p && p.reported_count !== null ? Number(p.reported_count) : null,
        reportedMinutes: p && p.rm !== null ? Number(p.rm) : null
      }
    })
}

router.get(
  '/breakdowns/sections',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = z.object({ month: monthStr }).parse(req.query)
    res.json({ items: await sectionStats(q.month) })
  })
)

const breakdownBody = z
  .object({
    equipmentId: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
    startedAt: z.string().datetime({ offset: true }),
    endedAt: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.string().datetime({ offset: true }).nullable()),
    causeVi: z.string().trim().min(1).max(500),
    causeZh: optText(500),
    actionVi: optText(500),
    actionZh: optText(500)
  })
  .refine((b) => !b.endedAt || Date.parse(b.endedAt) >= Date.parse(b.startedAt), {
    message: 'Thời điểm kết thúc phải sau thời điểm bắt đầu / 结束时间须晚于开始时间',
    path: ['endedAt']
  })

async function nextBreakdownCode(startedAt: string): Promise<string> {
  const ym = startedAt.slice(0, 7).replace('-', '')
  const rows = await db.query("SELECT COUNT(*)::int AS c FROM breakdowns WHERE code LIKE $1", ['BD-' + ym + '-%'])
  let n = Number(rows[0].c) + 1
  for (;;) {
    const code = 'BD-' + ym + '-' + String(n).padStart(3, '0')
    const dup = await db.query('SELECT 1 FROM breakdowns WHERE code = $1', [code])
    if (!dup.length) return code
    n++
  }
}

router.post(
  '/breakdowns',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const b = breakdownBody.parse(req.body)
    if (!b.equipmentId) throw fail(400, 'Hãy chọn thiết bị / 请选择设备')
    if (Date.parse(b.startedAt) > Date.now()) throw fail(400, 'Thời điểm bắt đầu ở tương lai / 开始时间不能晚于现在')
    const code = await nextBreakdownCode(b.startedAt)
    const rows = await db.query(
      'INSERT INTO breakdowns (code, equipment_id, started_at, ended_at, cause_vi, cause_zh, action_vi, action_zh, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
      [code, b.equipmentId, b.startedAt, b.endedAt, b.causeVi, b.causeZh, b.actionVi, b.actionZh, req.user!.id]
    )
    const id = Number(rows[0].id)
    await audit(req, 'breakdowns', id, 'CREATE', 'code', null, code)
    res.status(201).json({ id, code })
  })
)

router.put(
  '/breakdowns/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const b = breakdownBody.parse(req.body)
    const old = await db.query('SELECT ended_at, asset_code FROM breakdowns WHERE id = $1', [id])
    if (!old.length) throw fail(404, 'Không tìm thấy sự cố / 未找到故障记录')
    if (!b.equipmentId && !old[0].asset_code) throw fail(400, 'Hãy chọn thiết bị / 请选择设备')
    await db.query(
      'UPDATE breakdowns SET equipment_id=$1, started_at=$2, ended_at=$3, cause_vi=$4, cause_zh=$5, action_vi=$6, action_zh=$7, updated_at=now() WHERE id=$8',
      [b.equipmentId, b.startedAt, b.endedAt, b.causeVi, b.causeZh, b.actionVi, b.actionZh, id]
    )
    await audit(req, 'breakdowns', id, 'UPDATE', 'ended_at', old[0].ended_at ? String(old[0].ended_at) : null, b.endedAt)
    res.json({ ok: true })
  })
)

router.delete(
  '/breakdowns/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const old = await db.query('SELECT code FROM breakdowns WHERE id = $1', [id])
    if (!old.length) throw fail(404, 'Không tìm thấy sự cố / 未找到故障记录')
    await db.query('DELETE FROM breakdowns WHERE id = $1', [id])
    await audit(req, 'breakdowns', id, 'DELETE', 'code', String(old[0].code), null)
    res.json({ ok: true })
  })
)

/* ================================ import ================================= */

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 }
})

router.post(
  '/breakdowns/import/preview',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  importUpload.single('file'),
  asyncHandler(async (req, res) => {
    const file = req.file
    if (!file) throw fail(400, 'Chưa chọn file / 未选择文件')
    // .xlsx is a zip archive
    if (file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
      throw fail(400, 'File phải là Excel .xlsx (file .xls cũ hãy mở bằng Excel rồi lưu lại dạng .xlsx) / 请上传 .xlsx 文件')
    }
    const q = z
      .object({ month: monthStr.optional().or(z.literal('').transform(() => undefined)), tzOffset: z.coerce.number().int().min(-840).max(840).default(-420) })
      .parse(req.body ?? {})
    let preview
    try {
      preview = await parseBreakdownWorkbook(file.buffer, { month: q.month, tzOffset: q.tzOffset })
    } catch {
      throw fail(400, 'Không đọc được file Excel này / 无法读取该 Excel 文件')
    }
    if (!preview.rows.length) {
      throw fail(400, 'Không tìm thấy bảng sự cố (cột Ngày tháng, Thời gian bắt đầu...) trong file / 文件中未找到故障记录表')
    }
    const keys = preview.rows.map((r) => r.importKey)
    const existing = await db.query('SELECT import_key FROM breakdowns WHERE import_key = ANY($1::text[])', [keys])
    const have = new Set(existing.map((r) => String(r.import_key)))
    const codes = [...new Set(preview.rows.map((r) => r.assetCode).filter(Boolean))] as string[]
    const eq = codes.length ? await db.query('SELECT UPPER(code) AS code FROM equipment WHERE UPPER(code) = ANY($1::text[])', [codes]) : []
    const demo = await db.query('SELECT COUNT(*)::int AS c FROM breakdowns WHERE is_demo = TRUE')
    res.json({
      ...preview,
      demoBreakdowns: Number(demo[0].c),
      rows: preview.rows.map((r) => ({ ...r, alreadyImported: have.has(r.importKey) })),
      matchedEquipment: eq.length,
      distinctMachines: codes.length
    })
  })
)

const importRow = z.object({
  section: z.string().trim().min(1).max(60),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }).nullable(),
  assetCode: z.string().trim().max(30).nullable(),
  assetName: z.string().trim().max(200).nullable(),
  location: z.string().trim().max(200).nullable(),
  causeVi: z.string().trim().min(1).max(500),
  causeZh: z.string().trim().max(500).nullable(),
  actionVi: z.string().trim().max(500).nullable(),
  actionZh: z.string().trim().max(500).nullable(),
  note: z.string().trim().max(300).nullable(),
  importKey: z.string().regex(/^[0-9a-f]{24}$/)
})

const importBody = z.object({
  removeDemo: z.boolean().default(false),
  rows: z.array(importRow).min(1).max(5000),
  runtime: z
    .array(
      z.object({
        month: monthStr,
        section: z.string().trim().min(1).max(60),
        runtimeHours: z.number().positive().max(10000000),
        reportedCount: z.number().int().nonnegative().nullable(),
        reportedMinutes: z.number().nonnegative().nullable()
      })
    )
    .max(500)
    .default([])
})

router.post(
  '/breakdowns/import/commit',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const body = importBody.parse(req.body)
    let removedDemo = 0
    if (body.removeDemo) {
      const del = await db.query('DELETE FROM breakdowns WHERE is_demo = TRUE RETURNING id')
      removedDemo = del.length
    }
    const eqRows = await db.query("SELECT id, UPPER(code) AS code FROM equipment WHERE status <> 'RETIRED'")
    const eqByCode = new Map(eqRows.map((r) => [String(r.code), Number(r.id)]))
    const counters = new Map<string, number>()
    const nextCode = async (startedAt: string) => {
      const ym = startedAt.slice(0, 7).replace('-', '')
      if (!counters.has(ym)) {
        const r = await db.query("SELECT COALESCE(MAX(CAST(SUBSTRING(code FROM 11) AS INTEGER)), 0)::int AS m FROM breakdowns WHERE code ~ $1", ['^BD-' + ym + '-[0-9]+$'])
        counters.set(ym, Number(r[0].m))
      }
      const n = counters.get(ym)! + 1
      counters.set(ym, n)
      return 'BD-' + ym + '-' + String(n).padStart(3, '0')
    }
    let inserted = 0
    let skipped = 0
    for (const r of body.rows) {
      if (r.endedAt && Date.parse(r.endedAt) < Date.parse(r.startedAt)) { skipped++; continue }
      const dup = await db.query('SELECT 1 FROM breakdowns WHERE import_key = $1', [r.importKey])
      if (dup.length) { skipped++; continue }
      // the code is fixed from the local date of the start
      const local = new Date(Date.parse(r.startedAt)).toLocaleString('sv-SE', { timeZone: config.plantTz })
      const code = await nextCode(local)
      await db.query(
        [
          'INSERT INTO breakdowns (code, equipment_id, started_at, ended_at, cause_vi, cause_zh, action_vi, action_zh,',
          '  asset_code, asset_name, location, section, note, import_key, entered_by)',
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)'
        ].join('\n'),
        [
          code, r.assetCode ? eqByCode.get(r.assetCode.toUpperCase()) ?? null : null, r.startedAt, r.endedAt,
          r.causeVi, r.causeZh, r.actionVi, r.actionZh, r.assetCode, r.assetName, r.location, r.section, r.note,
          r.importKey, req.user!.id
        ]
      )
      inserted++
    }
    for (const p of body.runtime) {
      await db.query(
        [
          'INSERT INTO breakdown_runtime (month, section, runtime_hours, reported_count, reported_minutes) VALUES ($1,$2,$3,$4,$5)',
          'ON CONFLICT (month, section) DO UPDATE SET runtime_hours = EXCLUDED.runtime_hours,',
          '  reported_count = EXCLUDED.reported_count, reported_minutes = EXCLUDED.reported_minutes, updated_at = now()'
        ].join('\n'),
        [p.month, p.section, p.runtimeHours, p.reportedCount, p.reportedMinutes]
      )
    }
    await audit(req, 'breakdowns', 0, 'IMPORT', 'rows', null, inserted + ' inserted, ' + skipped + ' skipped, ' + body.runtime.length + ' runtime, ' + removedDemo + ' demo removed')
    res.json({ inserted, skipped, runtime: body.runtime.length, removedDemo })
  })
)

/* =================================== KPI =================================== */

const monthList = (end: string, count: number): string[] => {
  const [y, m] = end.split('-').map(Number)
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1))
    return d.toISOString().slice(0, 7)
  })
}

/**
 * Monthly indicators:
 *  MTTR = repair hours of the closed breakdowns / number of closed breakdowns
 *  MTBF = (equipment in service × hours of the month − downtime) / number of breakdowns
 */
export async function buildKpi(endMonth: string, count: number) {
  const months = monthList(endMonth, count)
  const eqRows = await db.query("SELECT COUNT(*)::int AS c FROM equipment WHERE status = 'ACTIVE'")
  const equipmentCount = Number(eqRows[0].c)
  const out = []
  for (const month of months) {
    const params: unknown[] = []
    const where = monthWhere('started_at', params, month)
    const bd = await db.query(
      [
        'SELECT COUNT(*)::int AS n,',
        '  COUNT(*) FILTER (WHERE ended_at IS NOT NULL)::int AS closed,',
        '  COALESCE(SUM(EXTRACT(EPOCH FROM (ended_at - started_at)) / 3600) FILTER (WHERE ended_at IS NOT NULL), 0)::float AS repair_h',
        'FROM breakdowns WHERE ' + where
      ].join('\n'),
      params
    )
    const plan = await db.query('SELECT COALESCE(SUM(runtime_hours), 0)::float AS h, COUNT(*)::int AS c FROM breakdown_runtime WHERE month = $1', [month])
    const runtimeHours = Number(plan[0].h)
    const [y, m] = month.split('-').map(Number)
    const monthHours = new Date(Date.UTC(y, m, 0)).getUTCDate() * 24
    const n = Number(bd[0].n)
    const closed = Number(bd[0].closed)
    const repair = Number(bd[0].repair_h)
    const basis = runtimeHours > 0 ? 'runtime' : 'equipment'
    out.push({
      month,
      breakdowns: n,
      repairHours: Math.round(repair * 10) / 10,
      // minutes, as in the sections' MTTR standard (MTTR < 30 / 46 min)
      mttr: closed ? Math.round(((repair * 60) / closed) * 10) / 10 : null,
      mtbf: n ? Math.round(((basis === 'runtime' ? runtimeHours : equipmentCount * monthHours - repair) / n) * 10) / 10 : null,
      mtbfBasis: basis as 'runtime' | 'equipment'
    })
  }
  return {
    equipmentCount,
    months: out,
    sources: [
      'MTTR (phút) = tổng phút sửa của sự cố đã xử lý xong / số sự cố đó · MTTR（分钟）= 已完成故障维修分钟 / 故障数',
      'MTBF (giờ) = giờ máy chạy kế hoạch trong file nhập / số sự cố; tháng chưa có file thì lấy số thiết bị đang chạy × giờ trong tháng · MTBF（小时）= 导入文件计划开动小时 / 故障数；无文件时按在用设备数 × 当月小时'
    ]
  }
}

router.get(
  '/kpi',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = z.object({ month: monthStr.optional(), months: z.coerce.number().int().min(1).max(24).optional() }).parse(req.query)
    res.json(await buildKpi(q.month ?? todayIso().slice(0, 7), q.months ?? 6))
  })
)

/* ================================ equipment ================================ */

/** Light equipment list for the selects of the maintenance forms. */
router.get(
  '/equipment-options',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (_req, res) => {
    const rows = await db.query(
      "SELECT e.id, e.code, e.name_vi, e.name_zh FROM equipment e WHERE e.status <> 'RETIRED' ORDER BY e.code"
    )
    res.json({ items: rows.map((r) => ({ id: Number(r.id), code: String(r.code), nameVi: String(r.name_vi), nameZh: String(r.name_zh) })) })
  })
)

export { todayIso, monthList }
export default router
