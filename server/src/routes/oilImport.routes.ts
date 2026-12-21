import { Router } from 'express'
import crypto from 'node:crypto'
import multer from 'multer'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requireAnyPermission, requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp } from '../middleware/auth.js'
import { buildOilTemplate, parseOilWorkbook, type OilKey, type Process } from '../lib/oilImport.js'
import { PARAMS, applyStandardSet, upsertOilWithStandards, type ParamCode } from '../lib/oilStandards.js'
import { buildTestPlanYear, buildYearPlan, buildYearPlanWorkbook, hasTestPlans } from '../lib/oilYearPlan.js'

/**
 * Import of the lubrication team's own oil files / 润滑油文件导入:
 * monthly laboratory results, supplier analysis and the oil change plan.
 * Read and preview first, then write; nothing is overwritten.
 */
const router = Router()

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } })

function fail(status: number, message: string): Error {
  const e = new Error(message) as Error & { status: number; expose: boolean }
  e.status = status
  e.expose = true
  return e
}

const IMPORT_PERMS = [PERMISSIONS.RESULT_IMPORT, PERMISSIONS.PLAN_IMPORT]

/** Blank Excel template to fill in and import back / 空白模板. */
router.get(
  '/template',
  requireAnyPermission(IMPORT_PERMS),
  asyncHandler(async (_req, res) => {
    const buf = await buildOilTemplate()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-kiem-dau.xlsx"')
    res.send(buf)
  })
)

router.post(
  '/preview',
  requireAnyPermission(IMPORT_PERMS),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const file = req.file
    if (!file) throw fail(400, 'Chưa chọn file / 未选择文件')
    if (file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
      throw fail(400, 'File phải là Excel .xlsx (file .xls cũ hãy mở bằng Excel rồi lưu lại dạng .xlsx) / 请上传 .xlsx 文件')
    }
    const q = z
      .object({
        fileName: z.string().max(255).optional(),
        supplierDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('').transform(() => undefined))
      })
      .parse(req.body ?? {})
    // multer gives the original name in latin1
    const name = q.fileName || Buffer.from(file.originalname, 'latin1').toString('utf8')
    let preview
    try {
      preview = await parseOilWorkbook(file.buffer, { fileName: name, supplierDate: q.supplierDate })
    } catch {
      throw fail(400, 'Không đọc được file Excel này / 无法读取该 Excel 文件')
    }
    if (!preview.results.length && !preview.plan.length) {
      throw fail(400, 'Không nhận ra mẫu file: cần bảng kết quả kiểm dầu, kế hoạch thay dầu hoặc kết quả nhà cung ứng / 无法识别文件格式')
    }
    const keys = preview.results.map((r) => r.key)
    const have = keys.length ? await db.query('SELECT import_key FROM oil_samples WHERE import_key = ANY($1::text[])', [keys]) : []
    const haveSet = new Set(have.map((r) => String(r.import_key)))
    res.json({
      fileName: name,
      ...preview,
      results: preview.results.map((r) => ({ ...r, alreadyImported: haveSet.has(r.key) }))
    })
  })
)

const PROCESS_NAMES: Record<Process, { vi: string; zh: string }> = {
  MIX: { vi: 'Luyện su', zh: '密炼' },
  PREP: { vi: 'Ép đùn - chuẩn bị', zh: '压出' },
  BLD: { vi: 'Thành hình', zh: '成型' },
  VULC: { vi: 'Lưu hóa', zh: '硫化' }
}

const oilKey = z.object({ code: z.string().regex(/^(GEAR|HYD)-VG\d{2,3}$/), kind: z.enum(['GEAR', 'HYD']), grade: z.number().int().min(10).max(1000) })
const proc = z.enum(['MIX', 'PREP', 'BLD', 'VULC'])
const fac = z.enum(['TBR', 'PCR'])
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const resultRow = z.object({
  key: z.string().regex(/^[0-9a-f]{24}$/),
  source: z.enum(['LAB', 'SUPPLIER']),
  factory: fac,
  process: proc,
  equipmentCode: z.string().trim().min(1).max(40),
  pointVi: z.string().trim().min(1).max(200),
  pointZh: z.string().trim().max(200).nullable(),
  oil: oilKey,
  oilProduct: z.string().max(200).nullable(),
  fillDate: day.nullable(),
  testDate: day,
  values: z.record(z.enum(['VISCOSITY_40', 'TAN', 'WATER', 'FLASH_POINT', 'NAS']), z.number().nullable()),
  conclusion: z.string().max(60).nullable(),
  notes: z.string().max(500).nullable()
})

const planRow = z.object({
  key: z.string().regex(/^[0-9a-f]{24}$/),
  factory: fac,
  process: proc,
  equipmentCode: z.string().trim().min(1).max(40),
  pointVi: z.string().trim().min(1).max(200),
  pointZh: z.string().trim().max(200).nullable(),
  component: z.enum(['GEARBOX', 'HYDRAULIC', 'OTHER']),
  lastChange: day.nullable(),
  cycleMonths: z.number().int().min(1).max(240).nullable(),
  nextDue: day.nullable()
})

const commitBody = z.object({
  fileName: z.string().max(255).optional(),
  results: z.array(resultRow).max(5000).default([]),
  plan: z.array(planRow).max(5000).default([])
})


router.post(
  '/commit',
  requireAnyPermission(IMPORT_PERMS),
  asyncHandler(async (req, res) => {
    const body = commitBody.parse(req.body)
    const userId = req.user!.id
    const cache = new Map<string, number>()
    const once = async (k: string, fn: () => Promise<number>) => {
      if (cache.has(k)) return cache.get(k)!
      const v = await fn()
      cache.set(k, v)
      return v
    }
    const created = { equipment: 0, points: 0, oils: 0, samples: 0, results: 0, plan: 0, skipped: 0, plansCompleted: 0 }

    const factoryId = (code: 'TBR' | 'PCR') =>
      once('f:' + code, async () => {
        const r = await db.query('SELECT id FROM factories WHERE code = $1', [code])
        if (r.length) return Number(r[0].id)
        const ins = await db.query('INSERT INTO factories (code, name_vi, name_zh) VALUES ($1,$2,$3) RETURNING id', [code, code, code])
        return Number(ins[0].id)
      })
    const departmentId = (f: 'TBR' | 'PCR', p: Process) =>
      once('d:' + f + p, async () => {
        const code = f + '-' + p
        const r = await db.query('SELECT id FROM departments WHERE code = $1', [code])
        if (r.length) return Number(r[0].id)
        const n = PROCESS_NAMES[p]
        const ins = await db.query('INSERT INTO departments (code, name_vi, name_zh, factory_id) VALUES ($1,$2,$3,$4) RETURNING id', [code, f + ' ' + n.vi, f + ' ' + n.zh, await factoryId(f)])
        return Number(ins[0].id)
      })
    const oilId = (oil: OilKey) =>
      once('o:' + oil.code, async () => {
        const r = await db.query('SELECT id FROM oil_master WHERE code = $1', [oil.code])
        if (r.length) return Number(r[0].id)
        const id = await upsertOilWithStandards((sql, params) => db.query(sql, params as unknown[]), oil.code, oil.grade, oil.kind === 'HYD', false)
        created.oils++
        return id
      })
    const equipmentId = (code: string, f: 'TBR' | 'PCR', p: Process, oil: OilKey | null) =>
      once('e:' + code.toUpperCase(), async () => {
        const r = await db.query('SELECT id FROM equipment WHERE UPPER(code) = UPPER($1)', [code])
        if (r.length) return Number(r[0].id)
        const ins = await db.query(
          'INSERT INTO equipment (code, name_vi, name_zh, factory_id, department_id, oil_master_id, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
          [code, code, code, await factoryId(f), await departmentId(f, p), oil ? await oilId(oil) : null, 'ACTIVE']
        )
        created.equipment++
        return Number(ins[0].id)
      })
    const pointId = (eqId: number, eqCode: string, vi: string, zh: string | null) =>
      once('p:' + eqId + '|' + vi + '|' + (zh ?? ''), async () => {
        const r = await db.query('SELECT id FROM sampling_points WHERE equipment_id = $1 AND name_vi = $2 AND name_zh = $3', [eqId, vi, zh ?? vi])
        if (r.length) return Number(r[0].id)
        const code = eqCode + '-' + crypto.createHash('sha1').update(vi + '|' + (zh ?? '')).digest('hex').slice(0, 5).toUpperCase()
        const ins = await db.query(
          'INSERT INTO sampling_points (code, name_vi, name_zh, equipment_id) VALUES ($1,$2,$3,$4) ON CONFLICT (code) DO UPDATE SET updated_at = now() RETURNING id',
          [code, vi, zh ?? vi, eqId]
        )
        created.points++
        return Number(ins[0].id)
      })

    for (const r of body.results) {
      const dup = await db.query('SELECT 1 FROM oil_samples WHERE import_key = $1', [r.key])
      if (dup.length) { created.skipped++; continue }
      const eq = await equipmentId(r.equipmentCode, r.factory, r.process, r.oil)
      const pt = await pointId(eq, r.equipmentCode, r.pointVi, r.pointZh)
      const oid = await oilId(r.oil)
      const sampleCode = 'OIL-' + r.testDate.replace(/-/g, '') + '-' + r.key.slice(0, 6).toUpperCase()
      const lab = r.source === 'SUPPLIER' ? 'Nhà cung ứng / 供应商' : 'Phòng thí nghiệm / 化验室'
      const s = await db.query(
        [
          'INSERT INTO oil_samples (sample_code, sampling_date, equipment_id, sampling_point_id, oil_master_id, oil_brand, oil_type,',
          '  oil_replacement_date, laboratory, submission_date, status, notes, import_key, source)',
          "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,'ANALYZED',$10,$11,$12) RETURNING id"
        ].join('\n'),
        [sampleCode, r.testDate, eq, pt, oid, r.oilProduct, r.oil.kind === 'HYD' ? 'HYDRAULIC_OIL' : 'GEAR_OIL', r.fillDate, lab,
          [r.conclusion ? 'Kết luận trong file: ' + r.conclusion : '', r.notes ?? ''].filter(Boolean).join(' · ') || null, r.key, r.source]
      )
      const sampleId = Number(s[0].id)
      created.samples++
      // close the matching test plan: same sampling point, not yet linked, planned within 45 days before or after the test date
      const plan = await db.query(
        [
          'SELECT tp.id FROM test_plans tp',
          'WHERE tp.sampling_point_id = $1 AND tp.status <> $3',
          '  AND NOT EXISTS (SELECT 1 FROM oil_samples x WHERE x.test_plan_id = tp.id)',
          "  AND tp.sampling_date BETWEEN $2::date - INTERVAL '45 days' AND $2::date + INTERVAL '45 days'",
          'ORDER BY abs(tp.sampling_date - $2::date) LIMIT 1'
        ].join('\n'),
        [pt, r.testDate, 'COMPLETED']
      )
      if (plan.length) {
        await db.query('UPDATE oil_samples SET test_plan_id = $1 WHERE id = $2', [Number(plan[0].id), sampleId])
        await db.query(
          "UPDATE test_plans SET status = 'COMPLETED', actual_sampling_date = $2, updated_at = now() WHERE id = $1",
          [Number(plan[0].id), r.testDate]
        )
        created.plansCompleted++
      }
      for (const [code, value] of Object.entries(r.values)) {
        if (value === null || value === undefined) continue
        const st = await db.query('SELECT id, limit_min, limit_max FROM oil_standards WHERE oil_master_id = $1 AND parameter_code = $2 AND is_active = TRUE', [oid, code])
        const p = PARAMS[code as ParamCode]
        await db.query(
          'INSERT INTO laboratory_results (sample_id, test_date, parameter_code, parameter_name_vi, parameter_name_zh, test_value, unit, standard_id, standard_lower_limit, standard_upper_limit, laboratory, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
          [sampleId, r.testDate, code, p.vi, p.zh, value, p.unit, st.length ? Number(st[0].id) : null, st.length ? st[0].limit_min : null, st.length ? st[0].limit_max : null, lab, userId]
        )
        created.results++
      }
      await db.query(
        'UPDATE equipment SET last_sampling_date = GREATEST(COALESCE(last_sampling_date, $2::date), $2::date), updated_at = now() WHERE id = $1',
        [eq, r.testDate]
      )
    }

    for (const p of body.plan) {
      const eq = await equipmentId(p.equipmentCode, p.factory, p.process, null)
      const pt = await pointId(eq, p.equipmentCode, p.pointVi, p.pointZh)
      await db.query(
        'UPDATE sampling_points SET component = $2, last_oil_change = $3, change_cycle_months = $4, next_oil_change = $5, plan_note = $6, updated_at = now() WHERE id = $1',
        [pt, p.component, p.lastChange, p.cycleMonths, p.nextDue, body.fileName ? 'Từ file ' + body.fileName.slice(0, 120) : null]
      )
      created.plan++
    }

    await writeAudit({
      entityType: 'oil_import', entityId: 0, action: 'IMPORT', fieldName: 'file',
      oldValue: null, newValue: JSON.stringify(created).slice(0, 500),
      userId, userName: req.user!.username, ipAddress: clientIp(req)
    })
    res.json(created)
  })
)

/** Writes the oil standard set 46 / 220 / 320 again (overwrites their limits) / 重新写入 46/220/320 油品标准. */
router.post(
  '/standards/apply',
  requirePermission(PERMISSIONS.OIL_MASTER_EDIT),
  asyncHandler(async (req, res) => {
    const out = await applyStandardSet()
    await writeAudit({
      entityType: 'oil_standards', entityId: 0, action: 'UPDATE', fieldName: 'standard_set',
      oldValue: null, newValue: out.oils.join(', '),
      userId: req.user!.id, userName: req.user!.username, ipAddress: clientIp(req)
    })
    res.json(out)
  })
)

const yearQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()),
  factory: z.enum(['TBR', 'PCR']).optional().or(z.literal('').transform(() => undefined))
})

/** The grid follows the sampling plan when the year has one, else the oil change cycle. */
async function planSource(raw: unknown, year: number, factory?: string): Promise<'plan' | 'cycle'> {
  if (raw === 'plan' || raw === 'cycle') return raw
  return (await hasTestPlans(year, factory)) ? 'plan' : 'cycle'
}

/** Yearly inspection plan, month by month / 年度油品检查计划. */
router.get(
  '/plan/year',
  requirePermission(PERMISSIONS.PLAN_VIEW),
  asyncHandler(async (req, res) => {
    const q = yearQuery.parse(req.query)
    const source = await planSource(req.query.source, q.year, q.factory)
    res.json({ year: q.year, source, rows: source === 'plan' ? await buildTestPlanYear(q.year, q.factory) : await buildYearPlan(q.year, q.factory) })
  })
)

router.get(
  '/plan/year.xlsx',
  requirePermission(PERMISSIONS.PLAN_VIEW),
  asyncHandler(async (req, res) => {
    const q = yearQuery.parse(req.query)
    const source = await planSource(req.query.source, q.year, q.factory)
    const buf = await buildYearPlanWorkbook(source === 'plan' ? await buildTestPlanYear(q.year, q.factory) : await buildYearPlan(q.year, q.factory), q.year, source)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="ke-hoach-kiem-tra-dau-' + q.year + (q.factory ? '-' + q.factory : '') + '.xlsx"')
    res.send(buf)
  })
)

/** Oil change plan per sampling point / 换油计划. */
router.get(
  '/plan',
  requirePermission(PERMISSIONS.PLAN_VIEW),
  asyncHandler(async (_req, res) => {
    const rows = await db.query(
      [
        'SELECT sp.id, sp.code, sp.name_vi, sp.name_zh, sp.component, sp.last_oil_change, sp.change_cycle_months, sp.next_oil_change, sp.plan_note,',
        '  e.code AS equipment_code, f.code AS factory_code, d.name_vi AS dept_vi, d.name_zh AS dept_zh,',
        '  (SELECT MAX(s.sampling_date) FROM oil_samples s WHERE s.sampling_point_id = sp.id) AS last_test',
        'FROM sampling_points sp JOIN equipment e ON e.id = sp.equipment_id',
        'JOIN factories f ON f.id = e.factory_id JOIN departments d ON d.id = e.department_id',
        'WHERE sp.last_oil_change IS NOT NULL OR sp.next_oil_change IS NOT NULL OR sp.change_cycle_months IS NOT NULL',
        'ORDER BY sp.next_oil_change NULLS LAST, e.code'
      ].join('\n')
    )
    const today = new Date().toISOString().slice(0, 10)
    const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    const d = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null)
    res.json({
      items: rows.map((r) => {
        const next = d(r.next_oil_change)
        return {
          id: Number(r.id),
          code: String(r.code),
          equipmentCode: String(r.equipment_code),
          factory: String(r.factory_code),
          departmentVi: String(r.dept_vi),
          departmentZh: String(r.dept_zh),
          nameVi: String(r.name_vi),
          nameZh: String(r.name_zh),
          component: r.component ? String(r.component) : null,
          lastChange: d(r.last_oil_change),
          cycleMonths: r.change_cycle_months === null ? null : Number(r.change_cycle_months),
          nextDue: next,
          lastTest: d(r.last_test),
          status: !next ? 'UNKNOWN' : next < today ? 'OVERDUE' : next <= soon ? 'SOON' : 'OK',
          note: r.plan_note ? String(r.plan_note) : null
        }
      })
    })
  })
)

export default router
