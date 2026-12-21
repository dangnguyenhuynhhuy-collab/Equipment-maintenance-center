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
import { buildThermalPointTemplate, buildThermalReadingTemplate, parseThermalPointWorkbook } from '../lib/thermalPointImport.js'

/**
 * Equipment maintenance / 设备保全:
 *  - thermal imaging per production process (mixing, extrusion, building, curing)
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

export async function removeImages(where: string, params: unknown[]): Promise<void> {
  const images = await db.query('SELECT id, file_path FROM attachments WHERE entity_type = $1 AND ' + where, [IMAGE_ENTITY, ...params])
  for (const img of images) {
    const file = String(img.file_path)
    if (insideImageDir(file)) fs.rmSync(path.resolve(file), { force: true })
  }
  if (images.length) await db.query('DELETE FROM attachments WHERE id = ANY($1::int[])', [images.map((i) => Number(i.id))])
}

/** Latest reading of every active point with its level, change and image count. */
export async function buildThermalOverview(filter: { process?: string; area?: string } = {}) {
  const params: unknown[] = []
  let where = 'p.is_active = TRUE'
  if (filter.process) {
    params.push(filter.process)
    where += ' AND p.process = $' + params.length
  }
  if (filter.area) {
    params.push(filter.area)
    where += ' AND p.area = $' + params.length
  }
  const rows = await db.query(
    [
      'SELECT p.id, p.code, p.process, p.component, p.name_vi, p.name_zh, p.warn_c, p.crit_c, p.notes, p.area, p.machine_code,',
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
      area: r.area ? String(r.area) : null,
      machineCode: r.machine_code ? String(r.machine_code) : r.equipment_code ? String(r.equipment_code) : null,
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

const overviewQuery = z.object({ process: z.enum(PROCESSES).optional(), area: z.string().max(120).optional() })

router.get(
  '/thermal/overview',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = overviewQuery.parse(req.query)
    const areas = await db.query("SELECT area, COUNT(*)::int AS points FROM process_thermal_points WHERE is_active = TRUE AND area IS NOT NULL AND area <> '' GROUP BY area ORDER BY area")
    const demo = await db.query('SELECT COUNT(*)::int AS c FROM process_thermal_points WHERE is_demo = TRUE AND is_active = TRUE')
    res.json({ ...(await buildThermalOverview(q)), areas: areas.map((a) => ({ area: String(a.area), points: Number(a.points) })), demoPoints: Number(demo[0].c) })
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

/** Removes the DEMO points with their readings and images / 删除演示测点. */
router.delete(
  '/thermal/demo',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const demo = await db.query('SELECT id FROM process_thermal_points WHERE is_demo = TRUE')
    const ids = demo.map((d) => Number(d.id))
    if (ids.length) {
      await removeImages('entity_id IN (SELECT id FROM process_thermal_readings WHERE point_id = ANY($2::int[]))', [ids])
      await db.query('DELETE FROM process_thermal_points WHERE id = ANY($1::int[])', [ids])
      await audit(req, 'process_thermal_points', 0, 'DELETE', 'demo', String(ids.length), null)
    }
    res.json({ removed: ids.length })
  })
)

router.get(
  '/thermal/import/reading-template',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = z.object({ area: z.string().max(120).optional(), date: dateStr.optional() }).parse(req.query)
    const params: unknown[] = []
    let where = 'p.is_active = TRUE AND p.is_demo = FALSE'
    if (q.area) {
      params.push(q.area)
      where += ' AND p.area = $1'
    }
    const rows = await db.query(
      [
        'SELECT p.code, p.area, p.machine_code, p.name_vi, p.name_zh, p.warn_c, p.crit_c, cur.temp_max AS last_temp, cur.measured_date AS last_date',
        'FROM process_thermal_points p',
        'LEFT JOIN LATERAL (SELECT temp_max, measured_date FROM process_thermal_readings r WHERE r.point_id = p.id ORDER BY r.measured_date DESC LIMIT 1) cur ON TRUE',
        'WHERE ' + where,
        'ORDER BY p.area NULLS LAST, p.machine_code NULLS LAST, p.code'
      ].join('\n'),
      params
    )
    if (!rows.length) throw fail(400, 'Chưa có điểm đo nào' + (q.area ? ' trong khu vực này' : '') + '. Hãy nhập điểm đo trước / 暂无测温点，请先导入测温点')
    const buf = await buildThermalReadingTemplate(
      rows.map((r) => ({
        code: String(r.code), area: r.area ? String(r.area) : null, machineCode: r.machine_code ? String(r.machine_code) : null,
        nameVi: String(r.name_vi), nameZh: String(r.name_zh), warnC: Number(r.warn_c), critC: Number(r.crit_c),
        lastTemp: num(r.last_temp), lastDate: r.last_date ? String(r.last_date instanceof Date ? r.last_date.toISOString().slice(0, 10) : r.last_date).slice(0, 10) : null
      })),
      q.date ?? todayIso(),
      q.area ?? null
    )
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="mau-ket-qua-do-nhiet.xlsx"')
    res.send(buf)
  })
)

router.post(
  '/thermal/import/preview',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  xlsxUpload.single('file'),
  asyncHandler(async (req, res) => {
    const p = await readPointFile(req.file)
    const existing = await db.query('SELECT code, name_vi, name_zh, warn_c, crit_c FROM process_thermal_points WHERE code = ANY($1::text[])', [[...p.points.map((x) => x.code), ...p.readings.map((x) => x.code)]])
    const known = new Set(existing.map((r) => String(r.code)))
    const info = new Map<string, { nameVi: string; nameZh: string; warnC: number; critC: number }>(
      existing.map((r) => [String(r.code), { nameVi: String(r.name_vi), nameZh: String(r.name_zh), warnC: Number(r.warn_c), critC: Number(r.crit_c) }])
    )
    for (const x of p.points) info.set(x.code, { nameVi: x.nameVi, nameZh: x.nameZh, warnC: x.warnC, critC: x.critC })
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
    const demo = await db.query('SELECT COUNT(*)::int AS c FROM process_thermal_points WHERE is_demo = TRUE')
    res.json({
      demoPoints: Number(demo[0].c),
      points: p.points.map((x) => ({ ...x, exists: known.has(x.code), equipmentFound: x.equipmentCode ? eq.has(x.equipmentCode) : null })),
      readings: p.readings
        .filter((r) => inFile.has(r.code) || known.has(r.code))
        .map((r) => {
          const i = info.get(r.code)
          return { ...r, nameVi: i?.nameVi ?? null, nameZh: i?.nameZh ?? null, warnC: i?.warnC ?? null, critC: i?.critC ?? null }
        }),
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
    const removeDemo = String((req.body as { removeDemo?: unknown } | undefined)?.removeDemo ?? '') === 'true'
    const out = { created: 0, updated: 0, readings: 0, skipped: 0, removedDemo: 0 }
    if (removeDemo) {
      const demo = await db.query('SELECT id FROM process_thermal_points WHERE is_demo = TRUE')
      if (demo.length) {
        const ids = demo.map((d) => Number(d.id))
        await removeImages('entity_id IN (SELECT id FROM process_thermal_readings WHERE point_id = ANY($2::int[]))', [ids])
        await db.query('DELETE FROM process_thermal_points WHERE id = ANY($1::int[])', [ids])
        out.removedDemo = ids.length
      }
    }
    await db.transaction(async (tx) => {
      const ids = new Map<string, number>()
      for (const x of p.points) {
        const eq = x.equipmentCode ? await tx.query('SELECT id FROM equipment WHERE UPPER(code) = $1', [x.equipmentCode]) : []
        const equipmentId = eq.length ? Number(eq[0].id) : null
        const old = await tx.query('SELECT id FROM process_thermal_points WHERE code = $1', [x.code])
        if (old.length) {
          await tx.query(
            'UPDATE process_thermal_points SET process=$2, component=$3, name_vi=$4, name_zh=$5, equipment_id=COALESCE($6, equipment_id), warn_c=$7, crit_c=$8, notes=COALESCE($9, notes), area=COALESCE($10, area), machine_code=COALESCE($11, machine_code), is_active=TRUE, is_demo=FALSE, updated_at=now() WHERE id=$1',
            [Number(old[0].id), x.process, x.component, x.nameVi, x.nameZh, equipmentId, x.warnC, x.critC, x.notes, x.area, x.equipmentCode]
          )
          ids.set(x.code, Number(old[0].id))
          out.updated++
        } else {
          const rows = await tx.query(
            'INSERT INTO process_thermal_points (code, process, component, name_vi, name_zh, equipment_id, warn_c, crit_c, notes, area, machine_code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
            [x.code, x.process, x.component, x.nameVi, x.nameZh, equipmentId, x.warnC, x.critC, x.notes, x.area, x.equipmentCode]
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

export { todayIso }
export default router
