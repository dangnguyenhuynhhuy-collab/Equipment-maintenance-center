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
import { parseThermalLogWorkbook, type ThermalLogPreview } from '../lib/thermalLogImport.js'

/**
 * Weekly thermal imaging record per area / 热成像检测记录:
 * imported from the sections' own Excel form (概述, 记录表, 热成像图片, 年度计划).
 */
const router = Router()

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } })
const IMAGE_ENTITY = 'thermal_inspection'
const IMAGE_DIR = path.join(config.uploadsDir, 'thermal-log')
fs.mkdirSync(IMAGE_DIR, { recursive: true })
const insideImageDir = (file: string): boolean => path.resolve(file).startsWith(path.resolve(IMAGE_DIR) + path.sep)

function fail(status: number, message: string): Error {
  const e = new Error(message) as Error & { status: number; expose: boolean }
  e.status = status
  e.expose = true
  return e
}

const iso = (v: unknown): string | null => {
  if (!v) return null
  if (v instanceof Date) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0')
  return String(v).slice(0, 10)
}
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

async function readFile(req: Express.Request): Promise<ThermalLogPreview> {
  const file = req.file
  if (!file) throw fail(400, 'Chưa chọn file / 未选择文件')
  if (file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
    throw fail(400, 'File phải là Excel .xlsx (file .xls cũ hãy mở bằng Excel rồi lưu lại dạng .xlsx) / 请上传 .xlsx 文件')
  }
  const bodyName = typeof (req as { body?: { fileName?: unknown } }).body?.fileName === 'string' ? String((req as { body: { fileName: string } }).body.fileName) : ''
  const fileName = (bodyName || Buffer.from(file.originalname, 'latin1').toString('utf8')).slice(0, 200)
  try {
    return await parseThermalLogWorkbook(file.buffer, { fileName })
  } catch (err) {
    throw fail(400, 'Không đọc được file Excel / 无法读取 Excel 文件: ' + (err instanceof Error ? err.message : String(err)))
  }
}

router.post(
  '/import/preview',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const p = await readFile(req)
    const known = p.findings.length
      ? new Set((await db.query('SELECT import_key FROM thermal_findings WHERE import_key = ANY($1::text[])', [p.findings.map((f) => f.key)])).map((r) => String(r.import_key)))
      : new Set<string>()
    res.json({
      fileName: p.fileName,
      year: p.year,
      areaGuess: p.areaGuess,
      inspector: p.inspector,
      inspections: p.inspections,
      findings: p.findings.map((f) => ({ ...f, alreadyImported: known.has(f.key) })),
      images: p.images.map((i) => ({ label: i.label, size: i.size })),
      imageWeek: p.imageWeek,
      plan: p.plan,
      planMarksFound: p.planMarksFound,
      issues: p.issues
    })
  })
)

router.post(
  '/import/commit',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const p = await readFile(req)
    const body = z.object({
      area: z.string().trim().min(1).max(120),
      year: z.coerce.number().int().min(2000).max(2100).optional()
    }).parse(req.body)
    const area = body.area
    const year = body.year ?? p.year
    const userId = req.user!.id
    const written: string[] = []
    const out = { weeks: 0, findings: 0, skipped: 0, images: 0, plan: 0 }

    await db.transaction(async (tx) => {
      const ids = new Map<number, number>()
      for (const i of p.inspections) {
        const rows = await tx.query(
          [
            'INSERT INTO thermal_inspections (area, year, week, inspected_on, status, scope, inspector, high_count, mid_count, note, source)',
            'VALUES ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11)',
            'ON CONFLICT (area, year, week) DO UPDATE SET',
            '  inspected_on = COALESCE(EXCLUDED.inspected_on, thermal_inspections.inspected_on), status = EXCLUDED.status,',
            '  scope = COALESCE(EXCLUDED.scope, thermal_inspections.scope), inspector = COALESCE(EXCLUDED.inspector, thermal_inspections.inspector),',
            '  high_count = COALESCE(EXCLUDED.high_count, thermal_inspections.high_count), mid_count = COALESCE(EXCLUDED.mid_count, thermal_inspections.mid_count),',
            '  note = COALESCE(EXCLUDED.note, thermal_inspections.note), source = EXCLUDED.source, updated_at = now()',
            'RETURNING id'
          ].join('\n'),
          [area, year, i.week, i.date, i.status, i.scope, i.inspector, i.highCount, i.midCount, i.note, p.fileName]
        )
        ids.set(i.week, Number(rows[0].id))
        out.weeks++
      }
      for (const f of p.findings) {
        let inspectionId = ids.get(f.week)
        if (!inspectionId) {
          const rows = await tx.query(
            'INSERT INTO thermal_inspections (area, year, week, inspected_on, source) VALUES ($1,$2,$3,$4::date,$5) ON CONFLICT (area, year, week) DO UPDATE SET updated_at = now() RETURNING id',
            [area, year, f.week, f.detectedOn, p.fileName]
          )
          inspectionId = Number(rows[0].id)
          ids.set(f.week, inspectionId)
        }
        const rows = await tx.query(
          [
            'INSERT INTO thermal_findings (inspection_id, equipment_code, equipment, location, temperature, detected_on, photo_before, suggestion,',
            '  planned_fix, done_on, recheck_temp, recheck_text, photo_after, repair_note, cause, import_key)',
            'VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10::date,$11,$12,$13,$14,$15,$16)',
            'ON CONFLICT (import_key) WHERE import_key IS NOT NULL DO NOTHING RETURNING id'
          ].join('\n'),
          [inspectionId, f.equipmentCode, f.equipment, f.location, f.temperature, f.detectedOn, f.photoBefore, f.suggestion,
            f.plannedFix, f.doneOn, f.recheckTemp, f.recheckText, f.photoAfter, f.repairNote, f.cause, f.key]
        )
        if (rows.length) out.findings++
        else out.skipped++
      }
      if (p.images.length && p.imageWeek) {
        const inspectionId = ids.get(p.imageWeek)
        if (inspectionId) {
          const have = await tx.query('SELECT file_name, size_bytes FROM attachments WHERE entity_type = $1 AND entity_id = $2', [IMAGE_ENTITY, inspectionId])
          const seen = new Set(have.map((h) => String(h.file_name) + '|' + Number(h.size_bytes)))
          for (const img of p.images) {
            const name = img.label.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 60) + img.ext
            if (seen.has(name + '|' + img.size)) continue
            const file = path.join(IMAGE_DIR, Date.now() + '-' + img.hash.slice(0, 10) + img.ext)
            fs.writeFileSync(file, img.buffer)
            written.push(file)
            await tx.query(
              'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
              [IMAGE_ENTITY, inspectionId, name, file, img.mime, img.size, userId]
            )
            out.images++
          }
        }
      }
      for (const it of p.plan) {
        await tx.query(
          [
            'INSERT INTO thermal_plan_items (area, year, department, location, part, cycle_text, cycle_weeks, inspector, planned_weeks, done_weeks, import_key)',
            'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::int[],$10::int[],$11)',
            'ON CONFLICT (import_key) DO UPDATE SET cycle_text = EXCLUDED.cycle_text, cycle_weeks = EXCLUDED.cycle_weeks, inspector = EXCLUDED.inspector,',
            '  planned_weeks = EXCLUDED.planned_weeks, done_weeks = EXCLUDED.done_weeks, area = EXCLUDED.area, updated_at = now()'
          ].join('\n'),
          [area, year, it.department, it.location, it.part, it.cycleText, it.cycleWeeks, it.inspector, it.plannedWeeks, it.doneWeeks, it.key + '|' + area]
        )
        out.plan++
      }
    }).catch((err) => {
      for (const f of written) fs.rmSync(f, { force: true })
      throw err
    })

    await writeAudit({
      entityType: 'thermal_inspections', entityId: 0, action: 'IMPORT', fieldName: 'file',
      oldValue: null, newValue: JSON.stringify({ file: p.fileName, area, year, ...out }).slice(0, 500),
      userId, userName: req.user!.username, ipAddress: clientIp(req)
    })
    res.status(201).json(out)
  })
)

router.get(
  '/',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = z.object({ area: z.string().max(120).optional(), year: z.coerce.number().int().optional() }).parse(req.query)
    const areas = await db.query('SELECT area, year, COUNT(*)::int AS weeks FROM thermal_inspections GROUP BY area, year ORDER BY year DESC, area')
    const years = [...new Set(areas.map((a) => Number(a.year)))]
    const year = q.year ?? years[0] ?? new Date().getFullYear()
    const areaList = [...new Set(areas.filter((a) => Number(a.year) === year).map((a) => String(a.area)))]
    const planAreas = (await db.query('SELECT DISTINCT area FROM thermal_plan_items WHERE year = $1', [year])).map((r) => String(r.area))
    for (const a of planAreas) if (!areaList.includes(a)) areaList.push(a)
    const area = q.area && areaList.includes(q.area) ? q.area : areaList[0] ?? null

    const inspections = area
      ? await db.query(
          [
            'SELECT i.*,',
            "  COALESCE((SELECT json_agg(json_build_object('id', a.id, 'name', a.file_name) ORDER BY a.file_name) FROM attachments a WHERE a.entity_type = $3 AND a.entity_id = i.id), '[]'::json) AS images",
            'FROM thermal_inspections i WHERE i.area = $1 AND i.year = $2 ORDER BY i.week'
          ].join('\n'),
          [area, year, IMAGE_ENTITY]
        )
      : []
    const findings = area
      ? await db.query(
          'SELECT f.*, i.week FROM thermal_findings f JOIN thermal_inspections i ON i.id = f.inspection_id WHERE i.area = $1 AND i.year = $2 ORDER BY (f.done_on IS NULL) DESC, f.detected_on DESC NULLS LAST, f.id DESC',
          [area, year]
        )
      : []
    const plan = area ? await db.query('SELECT * FROM thermal_plan_items WHERE area = $1 AND year = $2 ORDER BY id', [area, year]) : []
    // open findings across all areas, for the summary line
    const openAll = await db.query(
      'SELECT i.area, COUNT(*)::int AS open FROM thermal_findings f JOIN thermal_inspections i ON i.id = f.inspection_id WHERE i.year = $1 AND f.done_on IS NULL GROUP BY i.area',
      [year]
    )

    res.json({
      years: years.length ? years : [year],
      year,
      areas: areaList.map((a) => ({ area: a, open: Number(openAll.find((o) => o.area === a)?.open ?? 0) })),
      area,
      inspections: inspections.map((i) => ({
        id: Number(i.id), week: Number(i.week), date: iso(i.inspected_on), status: String(i.status), scope: i.scope, inspector: i.inspector,
        highCount: num(i.high_count), midCount: num(i.mid_count), note: i.note, images: i.images
      })),
      findings: findings.map((f) => ({
        id: Number(f.id), week: Number(f.week), equipmentCode: f.equipment_code, equipment: f.equipment, location: f.location,
        temperature: num(f.temperature), detectedOn: iso(f.detected_on), photoBefore: f.photo_before, suggestion: f.suggestion,
        plannedFix: f.planned_fix, doneOn: iso(f.done_on), recheckTemp: num(f.recheck_temp), recheckText: f.recheck_text,
        photoAfter: f.photo_after, repairNote: f.repair_note, cause: f.cause
      })),
      plan: plan.map((p) => ({
        id: Number(p.id), department: p.department, location: p.location, part: p.part, cycleText: p.cycle_text,
        cycleWeeks: num(p.cycle_weeks), inspector: p.inspector, plannedWeeks: (p.planned_weeks as number[]).map(Number), doneWeeks: (p.done_weeks as number[]).map(Number)
      }))
    })
  })
)

router.patch(
  '/findings/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_EDIT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const b = z.object({
      doneOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      recheckTemp: z.number().min(-50).max(1500).nullable().optional(),
      repairNote: z.string().trim().max(1000).nullable().optional(),
      cause: z.string().trim().max(500).nullable().optional()
    }).parse(req.body)
    const old = await db.query('SELECT done_on, recheck_temp FROM thermal_findings WHERE id = $1', [id])
    if (!old.length) throw fail(404, 'Không tìm thấy lỗi / 未找到问题记录')
    await db.query(
      'UPDATE thermal_findings SET done_on = $2::date, recheck_temp = COALESCE($3, recheck_temp), repair_note = COALESCE($4, repair_note), cause = COALESCE($5, cause), updated_at = now() WHERE id = $1',
      [id, b.doneOn, b.recheckTemp ?? null, b.repairNote || null, b.cause || null]
    )
    await writeAudit({
      entityType: 'thermal_findings', entityId: id, action: 'UPDATE', fieldName: 'done_on',
      oldValue: iso(old[0].done_on), newValue: b.doneOn, userId: req.user!.id, userName: req.user!.username, ipAddress: clientIp(req)
    })
    res.json({ ok: true })
  })
)

router.get(
  '/images/:id',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT file_path, mime_type FROM attachments WHERE id = $1 AND entity_type = $2', [id, IMAGE_ENTITY])
    if (!rows.length || !insideImageDir(String(rows[0].file_path)) || !fs.existsSync(String(rows[0].file_path))) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy ảnh / 未找到图片' })
      return
    }
    res.setHeader('Content-Type', String(rows[0].mime_type))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.sendFile(path.resolve(String(rows[0].file_path)))
  })
)

export default router
