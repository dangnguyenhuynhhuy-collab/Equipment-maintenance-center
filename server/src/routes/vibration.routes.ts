import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { SEVERITY_SQL } from '../lib/severity.js'
import { parseVibrationWorkbook, type VibGroup } from '../lib/vibrationWorkbook.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp } from '../middleware/auth.js'
import { thermalHistory, thermalLimits } from './condition.routes.js'

/**
 * Vibration monitoring / 振动检测.
 * Values are vibration velocity (mm/s, THỰC TẾ / 实际). One point is one measuring
 * position measured in 3 directions; its grade uses the largest of the three.
 * Grades follow the confirmed department standard (振动烈度):
 *   A 优良 v < 2.25 · B 合格 2.25 ≤ v ≤ 5.6 · C 尚合格 5.6 < v ≤ 14 · D 不合格 v > 14
 */
const router = Router()

export const GRADE_SQL = (col: string): string =>
  `CASE WHEN ${col} < 2.25 THEN 'A' WHEN ${col} <= 5.6 THEN 'B' WHEN ${col} <= 14 THEN 'C' ELSE 'D' END`

export const GRADES = [
  { grade: 'A', vi: 'Tốt', zh: '优良', range: 'v < 2.25' },
  { grade: 'B', vi: 'Đạt', zh: '合格', range: '2.25 ≤ v ≤ 5.6' },
  { grade: 'C', vi: 'Tạm đạt', zh: '尚合格', range: '5.6 < v ≤ 14' },
  { grade: 'D', vi: 'Không đạt', zh: '不合格', range: 'v > 14' }
]

const COMPONENTS = ['GEARBOX', 'HYDRAULIC', 'MOTOR', 'BEARING', 'OTHER'] as const

const iso = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))

const overviewSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  factoryId: z.coerce.number().int().positive().optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  component: z.enum(COMPONENTS).optional()
})

export type VibrationQuery = z.infer<typeof overviewSchema>

function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: month + '-01', to: month + '-' + String(last).padStart(2, '0') }
}

function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 2, 1))
  return d.toISOString().slice(0, 7)
}

/** Months that have readings, newest first. */
export async function vibrationMonths(): Promise<string[]> {
  const rows = await db.query("SELECT DISTINCT to_char(measured_date, 'YYYY-MM') AS m FROM vibration_readings ORDER BY m DESC")
  return rows.map((r) => String(r.m))
}

/**
 * Every point in scope with its reading of the month, the reading of the
 * previous month and, for points linked to oil equipment, the latest oil sample
 * taken up to the end of the month.
 */
export async function buildVibrationOverview(q: VibrationQuery & { month: string }) {
  const { from, to } = monthBounds(q.month)
  const prev = monthBounds(previousMonth(q.month))
  const params: unknown[] = [from, to, prev.from, prev.to]
  const scope: string[] = []
  if (q.factoryId) {
    params.push(q.factoryId)
    scope.push('vp.factory_id = $' + params.length)
  }
  if (q.departmentId) {
    params.push(q.departmentId)
    scope.push('vp.department_id = $' + params.length)
  }
  if (q.component) {
    params.push(q.component)
    scope.push('vp.component = $' + params.length)
  }
  const rows = await db.query(
    [
      'WITH cur AS (',
      '  SELECT DISTINCT ON (point_id) point_id, measured_date, value_h, value_v, value_a, value_max, source',
      '  FROM vibration_readings WHERE measured_date BETWEEN $1::date AND $2::date',
      '  ORDER BY point_id, measured_date DESC',
      '), prv AS (',
      '  SELECT DISTINCT ON (point_id) point_id, measured_date, value_max',
      '  FROM vibration_readings WHERE measured_date BETWEEN $3::date AND $4::date',
      '  ORDER BY point_id, measured_date DESC',
      '), oil AS (',
      '  SELECT DISTINCT ON (s.equipment_id) s.equipment_id, s.sample_code, s.sampling_date,',
      '    (SELECT MAX(' + SEVERITY_SQL + ') FROM laboratory_results lr LEFT JOIN oil_standards os ON os.id = lr.standard_id WHERE lr.sample_id = s.id) AS sev',
      '  FROM oil_samples s WHERE s.sampling_date <= $2::date',
      '  ORDER BY s.equipment_id, s.sampling_date DESC, s.id DESC',
      ')',
      'SELECT vp.id, vp.code, vp.machine_code, vp.machine_name_vi, vp.machine_name_zh, vp.position, vp.component,',
      '  d.id AS department_id, d.name_vi AS department_vi, d.name_zh AS department_zh,',
      '  e.code AS equipment_code, e.name_vi AS equipment_vi, e.name_zh AS equipment_zh,',
      '  cur.measured_date, cur.value_h, cur.value_v, cur.value_a, cur.value_max, cur.source,',
      '  prv.value_max AS prev_max, prv.measured_date AS prev_date,',
      '  oil.sample_code AS oil_sample_code, oil.sampling_date AS oil_sampling_date, oil.sev AS oil_sev',
      'FROM vibration_points vp',
      'JOIN departments d ON d.id = vp.department_id',
      'LEFT JOIN equipment e ON e.id = vp.equipment_id',
      'LEFT JOIN cur ON cur.point_id = vp.id',
      'LEFT JOIN prv ON prv.point_id = vp.id',
      'LEFT JOIN oil ON oil.equipment_id = vp.equipment_id',
      'WHERE vp.is_active' + (scope.length ? ' AND ' + scope.join(' AND ') : ''),
      'ORDER BY vp.machine_code, vp.code'
    ].join('\n'),
    params
  )

  const grade = (v: number | null): string | null => (v === null ? null : v < 2.25 ? 'A' : v <= 5.6 ? 'B' : v <= 14 ? 'C' : 'D')
  const points = rows.map((r) => {
    const max = num(r.value_max)
    const prevMax = num(r.prev_max)
    const sev = num(r.oil_sev)
    return {
      id: Number(r.id),
      code: String(r.code),
      machineCode: String(r.machine_code),
      machineVi: String(r.machine_name_vi ?? ''),
      machineZh: String(r.machine_name_zh ?? ''),
      departmentVi: String(r.department_vi),
      departmentZh: String(r.department_zh),
      position: String(r.position),
      component: String(r.component),
      equipmentCode: r.equipment_code ? String(r.equipment_code) : null,
      equipmentVi: r.equipment_vi ? String(r.equipment_vi) : null,
      equipmentZh: r.equipment_zh ? String(r.equipment_zh) : null,
      date: iso(r.measured_date) || null,
      h: num(r.value_h),
      v: num(r.value_v),
      a: num(r.value_a),
      max,
      grade: grade(max),
      prevMax,
      prevGrade: grade(prevMax),
      // change against the previous month, only when both readings exist
      changePct: max !== null && prevMax !== null && prevMax > 0 ? Math.round(((max - prevMax) / prevMax) * 1000) / 10 : null,
      source: r.source ? String(r.source) : null,
      oil: r.oil_sample_code
        ? { sampleCode: String(r.oil_sample_code), date: iso(r.oil_sampling_date), status: sev === null ? 'PENDING' : sev >= 3 ? 'FAIL' : sev === 2 ? 'WARNING' : sev === 1 ? 'NO_STANDARD' : 'PASS' }
        : null
    }
  })
  const measured = points.filter((p) => p.max !== null)
  const tally = (list: typeof points) => ({
    A: list.filter((p) => p.grade === 'A').length,
    B: list.filter((p) => p.grade === 'B').length,
    C: list.filter((p) => p.grade === 'C').length,
    D: list.filter((p) => p.grade === 'D').length
  })
  return {
    month: q.month,
    previousMonth: previousMonth(q.month),
    grades: GRADES,
    summary: {
      points: points.length,
      measured: measured.length,
      notMeasured: points.length - measured.length,
      ...tally(measured),
      linkedToOil: points.filter((p) => p.equipmentCode).length,
      // jump of 50 % or more against last month while still graded A/B: early warning
      rising: measured.filter((p) => p.changePct !== null && p.changePct >= 50 && p.max !== null && p.max >= 1).length
    },
    points,
    sources: [
      'Giá trị: vận tốc rung (mm/s), THỰC TẾ / 实际, bảng vibration_readings (nhập từ file đo rung hằng tháng)',
      'Cấp rung = giá trị lớn nhất của 3 hướng H/V/A; A < 2.25 · B 2.25–5.6 · C 5.6–14 · D > 14 (tiêu chuẩn 振动烈度 đã xác nhận)',
      'Thay đổi % = (tháng này − tháng trước) / tháng trước × 100; "tăng mạnh" = tăng ≥ 50 % và giá trị ≥ 1 mm/s',
      'Dầu: mẫu gần nhất của thiết bị dầu đã gắn, lấy đến hết tháng báo cáo (oil_samples, laboratory_results)'
    ]
  }
}

router.get(
  '/overview',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (req, res) => {
    const q = overviewSchema.parse(req.query)
    const months = await vibrationMonths()
    const month = q.month ?? months[0]
    if (!month) {
      res.json({ months, empty: true })
      return
    }
    const data = await buildVibrationOverview({ ...q, month })
    res.json({ months, ...data })
  })
)

router.get(
  '/points/:id',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const head = await db.query(
      [
        'SELECT vp.code, vp.machine_code, vp.machine_name_vi, vp.machine_name_zh, vp.position, vp.component,',
        '  d.name_vi AS department_vi, d.name_zh AS department_zh, e.id AS equipment_id, e.code AS equipment_code, e.name_vi AS equipment_vi, e.name_zh AS equipment_zh',
        'FROM vibration_points vp JOIN departments d ON d.id = vp.department_id LEFT JOIN equipment e ON e.id = vp.equipment_id',
        'WHERE vp.id = $1'
      ].join('\n'),
      [id]
    )
    if (!head.length) {
      res.status(404).json({ error: 'NOT_FOUND' })
      return
    }
    const readings = await db.query(
      'SELECT measured_date, value_h, value_v, value_a, value_max, ' + GRADE_SQL('value_max') + ' AS grade, source FROM vibration_readings WHERE point_id = $1 ORDER BY measured_date',
      [id]
    )
    const h = head[0]
    let oilSamples: { sampleCode: string; date: string; status: string }[] = []
    if (h.equipment_id) {
      const rows = await db.query(
        [
          'SELECT s.sample_code, s.sampling_date, MAX(' + SEVERITY_SQL + ') AS sev',
          'FROM oil_samples s LEFT JOIN laboratory_results lr ON lr.sample_id = s.id LEFT JOIN oil_standards os ON os.id = lr.standard_id',
          'WHERE s.equipment_id = $1 GROUP BY s.id ORDER BY s.sampling_date'
        ].join('\n'),
        [h.equipment_id]
      )
      oilSamples = rows.map((r) => {
        const sev = num(r.sev)
        return { sampleCode: String(r.sample_code), date: iso(r.sampling_date), status: sev === null ? 'PENDING' : sev >= 3 ? 'FAIL' : sev === 2 ? 'WARNING' : sev === 1 ? 'NO_STANDARD' : 'PASS' }
      })
    }
    res.json({
      code: String(h.code),
      machineCode: String(h.machine_code),
      machineVi: String(h.machine_name_vi ?? ''),
      machineZh: String(h.machine_name_zh ?? ''),
      position: String(h.position),
      component: String(h.component),
      departmentVi: String(h.department_vi),
      departmentZh: String(h.department_zh),
      equipmentCode: h.equipment_code ? String(h.equipment_code) : null,
      equipmentVi: h.equipment_vi ? String(h.equipment_vi) : null,
      equipmentZh: h.equipment_zh ? String(h.equipment_zh) : null,
      readings: readings.map((r) => ({
        date: iso(r.measured_date),
        h: num(r.value_h),
        v: num(r.value_v),
        a: num(r.value_a),
        max: num(r.value_max),
        grade: String(r.grade),
        source: r.source ? String(r.source) : null
      })),
      oilSamples,
      thermal: await thermalHistory(id),
      thermalLimit: (await thermalLimits())[String(h.component)] ?? null
    })
  })
)

// ---------------------------------------------------------------- monthly workbook upload
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } })

/** Department for a machine seen for the first time, from the sheet it is on. */
const DEFAULT_DEPT: [RegExp, string][] = [
  [/炼胶|密炼/, 'TBR-MIX'],
  [/压出|挤出|压延/, 'TBR-PREP'],
  [/成型/, 'TBR-BLD'],
  [/硫化/, 'TBR-VULC']
]
const DEPT_NAMES: Record<string, { vi: string; zh: string }> = {
  'TBR-MIX': { vi: 'TBR Luyện su', zh: 'TBR 密炼' },
  'TBR-PREP': { vi: 'TBR Ép đùn - chuẩn bị', zh: 'TBR 压出' },
  'TBR-BLD': { vi: 'TBR Thành hình', zh: 'TBR 成型' },
  'TBR-VULC': { vi: 'TBR Lưu hóa', zh: 'TBR 硫化' }
}

type Plan = Awaited<ReturnType<typeof planImport>>

/** Works out what an upload would change, without writing anything. */
async function planImport(groups: VibGroup[]) {
  const points = await db.query('SELECT id, source_key, machine_key, machine_code, machine_name_vi, machine_name_zh, factory_id, department_id FROM vibration_points WHERE source_key IS NOT NULL')
  const byKey = new Map(points.map((p) => [String(p.source_key), p]))
  const machineByKey = new Map<string, (typeof points)[number]>()
  for (const p of points) if (p.machine_key) machineByKey.set(String(p.machine_key), p)
  const existing = await db.query(
    "SELECT vp.source_key, to_char(vr.measured_date, 'YYYY-MM-DD') AS d, vr.value_max::float8 AS v FROM vibration_readings vr JOIN vibration_points vp ON vp.id = vr.point_id WHERE vp.source_key IS NOT NULL"
  )
  const have = new Map(existing.map((r) => [String(r.source_key) + '|' + String(r.d), Number(r.v)]))
  const months = new Map<string, { readings: number; added: number; changed: number; unchanged: number }>()
  const newPoints: { sheet: string; position: string; component: string; machineKnown: boolean }[] = []
  for (const g of groups) {
    if (!byKey.has(g.sourceKey)) newPoints.push({ sheet: g.sheet, position: g.position, component: g.component, machineKnown: machineByKey.has(g.machineKey) })
    for (const r of g.readings) {
      const m = r.date.slice(0, 7)
      const t = months.get(m) ?? { readings: 0, added: 0, changed: 0, unchanged: 0 }
      t.readings += 1
      const old = have.get(g.sourceKey + '|' + r.date)
      if (old === undefined) t.added += 1
      else if (Math.abs(old - r.max) > 0.00005) t.changed += 1
      else t.unchanged += 1
      months.set(m, t)
    }
  }
  return { byKey, machineByKey, newPoints, months: [...months.entries()].sort().map(([month, t]) => ({ month, ...t })) }
}

function summarize(fileName: string, parsed: Awaited<ReturnType<typeof parseVibrationWorkbook>>, plan: Plan) {
  const latest = plan.months.length ? plan.months[plan.months.length - 1].month : null
  const tally = { A: 0, B: 0, C: 0, D: 0 }
  if (latest) {
    for (const g of parsed.groups) {
      const r = g.readings.filter((x) => x.date.startsWith(latest)).pop()
      if (r) tally[r.max < 2.25 ? 'A' : r.max <= 5.6 ? 'B' : r.max <= 14 ? 'C' : 'D'] += 1
    }
  }
  return {
    fileName,
    sheets: parsed.sheets,
    positions: parsed.groups.length,
    matchedPositions: parsed.groups.length - plan.newPoints.length,
    newPositions: plan.newPoints.length,
    newPoints: plan.newPoints.slice(0, 100),
    newMachines: new Set(parsed.groups.filter((g) => !plan.machineByKey.has(g.machineKey)).map((g) => g.machineKey)).size,
    months: plan.months,
    latestMonth: latest,
    latestTally: tally,
    issues: parsed.issues.slice(0, 200),
    issueCount: parsed.issues.length
  }
}

async function readUpload(req: Express.Request) {
  const file = (req as { file?: Express.Multer.File }).file
  if (!file) throw Object.assign(new Error('Chưa chọn file / 未选择文件'), { status: 400, expose: true })
  if (!/\.xlsx$/i.test(file.originalname)) throw Object.assign(new Error('Chỉ nhận file .xlsx / 仅支持 .xlsx 文件'), { status: 400, expose: true })
  // multer decodes the file name as latin1
  const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8')
  let parsed
  try {
    parsed = await parseVibrationWorkbook(file.buffer, fileName)
  } catch {
    throw Object.assign(new Error('Không đọc được file Excel. Hãy mở file bằng Excel, lưu lại (.xlsx) rồi tải lên lại / 无法读取 Excel 文件，请用 Excel 打开另存为 .xlsx 后重新上传'), { status: 400, expose: true })
  }
  if (!parsed.groups.length) {
    throw Object.assign(new Error('Không tìm thấy sheet số liệu rung (dòng 4 cột A phải là "设备名称/编号") / 未找到振动数据表'), { status: 400, expose: true })
  }
  return { fileName, parsed }
}

router.post(
  '/import/preview',
  requirePermission(PERMISSIONS.VIBRATION_IMPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const { fileName, parsed } = await readUpload(req)
    const plan = await planImport(parsed.groups)
    res.json(summarize(fileName, parsed, plan))
  })
)

router.post(
  '/import/commit',
  requirePermission(PERMISSIONS.VIBRATION_IMPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const { fileName, parsed } = await readUpload(req)
    const plan = await planImport(parsed.groups)
    let created = 0
    let written = 0
    await db.transaction(async (tx) => {
      // the factory and the departments a new machine goes to are created when missing
      let factoryRows = await tx.query("SELECT id FROM factories WHERE code = 'TBR'")
      if (!factoryRows.length) factoryRows = await tx.query("INSERT INTO factories (code, name_vi, name_zh) VALUES ('TBR','TBR','TBR') RETURNING id")
      const factoryId = Number(factoryRows[0].id)
      const depts = await tx.query('SELECT id, code FROM departments')
      const deptId = new Map(depts.map((d) => [String(d.code), Number(d.id)]))
      const createdByKey = new Map<string, number>()
      const ensureDept = async (code: string): Promise<number> => {
        const known = deptId.get(code)
        if (known) return known
        const n = DEPT_NAMES[code] ?? { vi: code, zh: code }
        const ins = await tx.query('INSERT INTO departments (code, name_vi, name_zh, factory_id) VALUES ($1,$2,$3,$4) RETURNING id', [code, n.vi, n.zh, factoryId])
        deptId.set(code, Number(ins[0].id))
        return Number(ins[0].id)
      }
      const machines = new Map<string, { code: string; vi: string; zh: string; factoryId: number; departmentId: number }>()
      for (const [k, p] of plan.machineByKey) {
        machines.set(k, { code: String(p.machine_code), vi: String(p.machine_name_vi ?? ''), zh: String(p.machine_name_zh ?? ''), factoryId: Number(p.factory_id), departmentId: Number(p.department_id) })
      }
      for (const g of parsed.groups) {
        let pointId = (plan.byKey.get(g.sourceKey)?.id as number | undefined) ?? createdByKey.get(g.sourceKey)
        if (!pointId) {
          let m = machines.get(g.machineKey)
          if (!m) {
            const dcode = DEFAULT_DEPT.find(([rx]) => rx.test(g.sheet))?.[1] ?? 'TBR-PREP'
            const n = await tx.query("SELECT COUNT(DISTINCT machine_code)::int AS c FROM vibration_points WHERE machine_code LIKE $1", [dcode + '-M%'])
            m = { code: dcode + '-M' + String(Number(n[0].c) + 1).padStart(2, '0'), vi: g.machineNameZh, zh: g.machineNameZh, factoryId, departmentId: await ensureDept(dcode) }
            machines.set(g.machineKey, m)
          }
          const seq = await tx.query('SELECT COUNT(*)::int AS c FROM vibration_points WHERE machine_code = $1', [m.code])
          const rows = await tx.query(
            'INSERT INTO vibration_points (code, machine_code, machine_name_vi, machine_name_zh, factory_id, department_id, position, component, source_key, machine_key, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
            [m.code + '-P' + String(Number(seq[0].c) + 1).padStart(2, '0'), m.code, m.vi, m.zh, m.factoryId, m.departmentId, g.position, g.component, g.sourceKey, g.machineKey,
              'Tạo từ file ' + fileName + '; chưa gắn điểm dầu / 未关联油品点']
          )
          pointId = Number(rows[0].id)
          createdByKey.set(g.sourceKey, pointId)
          created += 1
        }
        for (const r of g.readings) {
          await tx.query(
            [
              'INSERT INTO vibration_readings (point_id, measured_date, value_h, value_v, value_a, value_max, source) VALUES ($1,$2,$3,$4,$5,$6,$7)',
              'ON CONFLICT (point_id, measured_date) DO UPDATE SET value_h = EXCLUDED.value_h, value_v = EXCLUDED.value_v, value_a = EXCLUDED.value_a,',
              '  value_max = EXCLUDED.value_max, source = EXCLUDED.source'
            ].join('\n'),
            [pointId, r.date, r.h, r.v, r.a, r.max, r.source]
          )
          written += 1
        }
      }
    })
    const summary = summarize(fileName, parsed, plan)
    await writeAudit({
      entityType: 'vibration_import',
      entityId: fileName,
      action: 'IMPORT_COMMIT',
      fieldName: 'vibration_readings',
      oldValue: null,
      newValue: 'positions=' + parsed.groups.length + ', new=' + created + ', readings=' + written + ', months=' + summary.months.map((m) => m.month).join(' '),
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true, createdPoints: created, writtenReadings: written, ...summary })
  })
)

export default router
