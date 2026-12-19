import { Router } from 'express'
import { z } from 'zod'
import ExcelJS from 'exceljs'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { SEVERITY_SQL } from '../lib/severity.js'
import { buildVibrationOverview, GRADE_SQL } from './vibration.routes.js'

/**
 * Report Center / 报表中心.
 * One bilingual period report (month or year) built only from stored data:
 *   - samples and results: THỰC TẾ / 实际 (oil_samples, laboratory_results)
 *   - sampling plans:      KẾ HOẠCH / 计划 (test_plans)
 * A result is out of standard when the value is outside the configured
 * limit / critical bounds of its oil_standards row (same rule as the dashboard).
 */
const router = Router()

const querySchema = z.object({
  period: z.enum(['month', 'year']).default('month'),
  value: z.string().regex(/^\d{4}(-\d{2})?$/),
  factoryId: z.coerce.number().int().positive().optional(),
  departmentId: z.coerce.number().int().positive().optional()
})

type ReportQuery = z.infer<typeof querySchema>

const iso = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))

function periodBounds(q: ReportQuery): { from: string; to: string; label: string } {
  if (q.period === 'year') {
    const year = q.value.slice(0, 4)
    return { from: year + '-01-01', to: year + '-12-31', label: year }
  }
  if (!/^\d{4}-\d{2}$/.test(q.value)) throw Object.assign(new Error('INVALID_PERIOD'), { status: 400 })
  const [y, m] = q.value.split('-').map(Number)
  if (m < 1 || m > 12) throw Object.assign(new Error('INVALID_PERIOD'), { status: 400 })
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: q.value + '-01', to: q.value + '-' + String(last).padStart(2, '0'), label: q.value }
}

export { SEVERITY_SQL }

export type ReportData = Awaited<ReturnType<typeof buildReport>>

async function buildReport(q: ReportQuery) {
  const { from, to, label } = periodBounds(q)
  const params: unknown[] = [from, to]
  const scope: string[] = []
  if (q.factoryId) {
    params.push(q.factoryId)
    scope.push('e.factory_id = $' + params.length)
  }
  if (q.departmentId) {
    params.push(q.departmentId)
    scope.push('e.department_id = $' + params.length)
  }
  const scopeSql = scope.length ? ' AND ' + scope.join(' AND ') : ''

  // --- samples with their results ------------------------------------
  const resultRows = await db.query(
    [
      'SELECT s.id AS sample_id, s.sample_code, s.sampling_date, s.notes,',
      '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
      '  d.id AS department_id, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
      '  f.code AS factory_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh,',
      '  lr.parameter_code, lr.parameter_name_vi, lr.parameter_name_zh, lr.test_value, lr.unit,',
      '  os.limit_min, os.limit_max, ' + SEVERITY_SQL + ' AS sev',
      'FROM oil_samples s',
      'JOIN equipment e ON e.id = s.equipment_id',
      'JOIN departments d ON d.id = e.department_id',
      'JOIN factories f ON f.id = e.factory_id',
      'JOIN oil_master om ON om.id = s.oil_master_id',
      'LEFT JOIN laboratory_results lr ON lr.sample_id = s.id',
      'LEFT JOIN oil_standards os ON os.id = lr.standard_id',
      'WHERE s.sampling_date BETWEEN $1::date AND $2::date' + scopeSql,
      'ORDER BY s.sampling_date, s.sample_code, lr.parameter_code'
    ].join('\n'),
    params
  )

  type Sample = {
    sampleCode: string
    samplingDate: string
    month: string
    factoryCode: string
    departmentId: number
    departmentVi: string
    departmentZh: string
    equipmentCode: string
    equipmentVi: string
    equipmentZh: string
    oilVi: string
    oilZh: string
    values: Record<string, number | null>
    status: 'PASS' | 'WARNING' | 'FAIL' | 'PENDING'
    deviations: Array<{ parameterVi: string; parameterZh: string; value: number; unit: string; limit: string }>
    fileConclusion: string
  }
  const samples = new Map<number, Sample>()
  for (const r of resultRows) {
    const id = Number(r.sample_id)
    let s = samples.get(id)
    if (!s) {
      const notes = String(r.notes ?? '')
      const concl = /Kết luận trong file[^:]*:\s*([^\n]*)/.exec(notes)
      s = {
        sampleCode: String(r.sample_code),
        samplingDate: iso(r.sampling_date),
        month: iso(r.sampling_date).slice(0, 7),
        factoryCode: String(r.factory_code),
        departmentId: Number(r.department_id),
        departmentVi: String(r.department_name_vi),
        departmentZh: String(r.department_name_zh),
        equipmentCode: String(r.equipment_code),
        equipmentVi: String(r.equipment_name_vi),
        equipmentZh: String(r.equipment_name_zh),
        oilVi: String(r.oil_name_vi),
        oilZh: String(r.oil_name_zh),
        values: {},
        status: 'PENDING',
        deviations: [],
        fileConclusion: concl ? concl[1].trim() : ''
      }
      samples.set(id, s)
    }
    if (r.parameter_code === null || r.parameter_code === undefined) continue
    s.values[String(r.parameter_code)] = num(r.test_value)
    const sev = Number(r.sev)
    if (sev >= 3 && r.test_value !== null) {
      const min = num(r.limit_min)
      const max = num(r.limit_max)
      const limit = min !== null && max !== null ? min + ' – ' + max : max !== null ? '≤ ' + max : min !== null ? '≥ ' + min : ''
      s.deviations.push({
        parameterVi: String(r.parameter_name_vi),
        parameterZh: String(r.parameter_name_zh),
        value: Number(r.test_value),
        unit: String(r.unit ?? ''),
        limit
      })
    }
    const rank = { PENDING: -1, PASS: 0, WARNING: 2, FAIL: 3 } as const
    const next = sev >= 3 ? 'FAIL' : sev === 2 ? 'WARNING' : sev === 0 ? 'PASS' : 'PENDING'
    if (rank[next] > rank[s.status]) s.status = next
  }
  const sampleList = [...samples.values()]

  // --- plans ----------------------------------------------------------------
  const planRows = await db.query(
    [
      'SELECT tp.plan_code, tp.period_start, tp.planned_test_date, tp.status, tp.actual_sampling_date,',
      '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
      '  d.id AS department_id, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
      '  om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh',
      'FROM test_plans tp',
      'JOIN equipment e ON e.id = tp.equipment_id',
      'JOIN departments d ON d.id = tp.department_id',
      'JOIN oil_master om ON om.id = tp.oil_master_id',
      'WHERE COALESCE(tp.period_start, tp.sampling_date) BETWEEN $1::date AND $2::date' + scopeSql,
      'ORDER BY d.code, tp.planned_test_date, e.code'
    ].join('\n'),
    params
  )
  const today = new Date().toISOString().slice(0, 10)
  const plans = planRows.map((p) => {
    const due = iso(p.planned_test_date)
    const done = p.status === 'COMPLETED'
    return {
      planCode: String(p.plan_code),
      month: iso(p.period_start).slice(0, 7),
      dueDate: due,
      state: done ? 'DONE' : due && due < today ? 'OVERDUE' : 'OPEN',
      departmentId: Number(p.department_id),
      departmentVi: String(p.department_name_vi),
      departmentZh: String(p.department_name_zh),
      equipmentCode: String(p.equipment_code),
      equipmentVi: String(p.equipment_name_vi),
      equipmentZh: String(p.equipment_name_zh),
      oilVi: String(p.oil_name_vi),
      oilZh: String(p.oil_name_zh)
    }
  })

  // --- aggregates ---------------------------------------------------------
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null)
  const tally = (list: Sample[], planList: typeof plans) => {
    const tested = list.filter((s) => s.status !== 'PENDING').length
    const pass = list.filter((s) => s.status === 'PASS').length
    const fail = list.filter((s) => s.status === 'FAIL').length
    const warning = list.filter((s) => s.status === 'WARNING').length
    const planDone = planList.filter((p) => p.state === 'DONE').length
    const planOverdue = planList.filter((p) => p.state === 'OVERDUE').length
    return {
      samples: list.length,
      tested,
      pass,
      warning,
      fail,
      pending: list.length - tested,
      passRate: pct(pass, tested),
      fileMarkedPassButFail: list.filter((s) => s.status === 'FAIL' && /合格|đạt/i.test(s.fileConclusion) && !/不合格|không đạt/i.test(s.fileConclusion)).length,
      plans: planList.length,
      plansDone: planDone,
      plansOverdue: planOverdue,
      plansOpen: planList.length - planDone - planOverdue,
      planRate: pct(planDone, planList.length)
    }
  }

  const deptIds = new Map<number, { vi: string; zh: string }>()
  sampleList.forEach((s) => deptIds.set(s.departmentId, { vi: s.departmentVi, zh: s.departmentZh }))
  plans.forEach((p) => deptIds.set(p.departmentId, { vi: p.departmentVi, zh: p.departmentZh }))
  const byDepartment = [...deptIds.entries()]
    .map(([id, name]) => ({
      departmentVi: name.vi,
      departmentZh: name.zh,
      ...tally(sampleList.filter((s) => s.departmentId === id), plans.filter((p) => p.departmentId === id))
    }))
    .sort((a, b) => a.departmentVi.localeCompare(b.departmentVi))

  const months = new Set<string>()
  if (q.period === 'year') for (let m = 1; m <= 12; m += 1) months.add(label + '-' + String(m).padStart(2, '0'))
  else months.add(label)
  const byMonth = [...months].map((month) => ({
    month,
    ...tally(sampleList.filter((s) => s.month === month), plans.filter((p) => p.month === month))
  }))

  const scopeNames = await db.query(
    'SELECT (SELECT name_vi FROM factories WHERE id = $1) AS f_vi, (SELECT name_zh FROM factories WHERE id = $1) AS f_zh, ' +
      '(SELECT name_vi FROM departments WHERE id = $2) AS d_vi, (SELECT name_zh FROM departments WHERE id = $2) AS d_zh',
    [q.factoryId ?? null, q.departmentId ?? null]
  )
  const names = scopeNames[0] ?? {}

  return {
    period: { type: q.period, label, from, to },
    scope: {
      factoryVi: names.f_vi ? String(names.f_vi) : 'Tất cả',
      factoryZh: names.f_zh ? String(names.f_zh) : '全部',
      departmentVi: names.d_vi ? String(names.d_vi) : 'Tất cả',
      departmentZh: names.d_zh ? String(names.d_zh) : '全部'
    },
    generatedAt: new Date().toISOString(),
    summary: tally(sampleList, plans),
    byMonth,
    byDepartment,
    abnormalSamples: sampleList.filter((s) => s.status === 'FAIL' || s.status === 'WARNING'),
    samples: sampleList,
    overduePlans: plans.filter((p) => p.state === 'OVERDUE'),
    vibration: await buildVibrationSection(q, from, to),
    sources: [
      { vi: 'Mẫu và kết quả (THỰC TẾ): bảng oil_samples, laboratory_results, lọc theo ngày lấy mẫu', zh: '样品与结果（实际）：oil_samples、laboratory_results，按取样日期筛选' },
      { vi: 'Kế hoạch (KẾ HOẠCH): bảng test_plans, lọc theo tháng kế hoạch', zh: '计划（计划）：test_plans，按计划月份筛选' },
      { vi: 'Tỷ lệ đạt = số mẫu đạt / số mẫu đã có kết quả × 100', zh: '合格率 = 合格样品数 / 已出结果样品数 × 100' },
      { vi: 'Tỷ lệ hoàn thành kế hoạch = kế hoạch đã hoàn thành / tổng kế hoạch × 100', zh: '计划完成率 = 已完成计划 / 计划总数 × 100' },
      { vi: 'Mẫu không đạt: ít nhất một chỉ tiêu ngoài giới hạn trong bảng tiêu chuẩn (oil_standards)', zh: '不合格样品：至少一项指标超出标准表（oil_standards）限值' },
      { vi: 'Quá hạn: kế hoạch chưa hoàn thành và đã qua hạn kiểm tra', zh: '逾期：计划未完成且已过检测期限' },
      { vi: 'Rung động (THỰC TẾ): bảng vibration_readings, vận tốc mm/s; cấp của vị trí = giá trị lớn nhất 3 hướng H/V/A; A < 2.25 · B 2.25–5.6 · C 5.6–14 · D > 14', zh: '振动（实际）：vibration_readings，速度 mm/s；部位等级取 H/V/A 三向最大值；A < 2.25 · B 2.25–5.6 · C 5.6–14 · D > 14' },
      { vi: 'Vị trí rung cần chú ý: cấp C/D, hoặc tăng ≥ 50 % so tháng trước và ≥ 1 mm/s', zh: '需关注振动部位：C/D 级，或较上月上升 ≥ 50 % 且 ≥ 1 mm/s' }
    ]
  }
}

/**
 * Vibration part of the period report (THỰC TẾ / 实际), null when no vibration data exists.
 * Month: grade tally of the month and the positions that need attention
 * (grade C/D, or a rise of 50 % or more against the previous month at ≥ 1 mm/s),
 * each shown with the latest oil sample of the same equipment.
 * Year: grade tally per month (latest reading of each position in the month).
 */
async function buildVibrationSection(q: ReportQuery, from: string, to: string) {
  const has = await db.query('SELECT COUNT(*)::int AS c FROM vibration_readings WHERE measured_date BETWEEN $1::date AND $2::date', [from, to])
  if (!Number(has[0]?.c)) return null
  if (q.period === 'month') {
    const o = await buildVibrationOverview({ month: q.value, factoryId: q.factoryId, departmentId: q.departmentId })
    const attention = o.points
      .filter((p) => p.grade === 'C' || p.grade === 'D' || (p.changePct !== null && p.changePct >= 50 && (p.max ?? 0) >= 1))
      .sort((a, b) => (b.max ?? 0) - (a.max ?? 0))
    return {
      summary: o.summary,
      attention,
      bothAbnormal: attention.filter((p) => p.oil && (p.oil.status === 'FAIL' || p.oil.status === 'WARNING')).length,
      byMonth: [] as { month: string; measured: number; A: number; B: number; C: number; D: number }[]
    }
  }
  const params: unknown[] = [from, to]
  const scope: string[] = []
  if (q.factoryId) {
    params.push(q.factoryId)
    scope.push('vp.factory_id = $' + params.length)
  }
  if (q.departmentId) {
    params.push(q.departmentId)
    scope.push('vp.department_id = $' + params.length)
  }
  const rows = await db.query(
    [
      'SELECT m, COUNT(*)::int AS measured,',
      "  COUNT(*) FILTER (WHERE g = 'A')::int AS a, COUNT(*) FILTER (WHERE g = 'B')::int AS b,",
      "  COUNT(*) FILTER (WHERE g = 'C')::int AS c, COUNT(*) FILTER (WHERE g = 'D')::int AS d",
      'FROM (',
      "  SELECT DISTINCT ON (vr.point_id, to_char(vr.measured_date, 'YYYY-MM')) to_char(vr.measured_date, 'YYYY-MM') AS m, " + GRADE_SQL('vr.value_max') + ' AS g',
      '  FROM vibration_readings vr JOIN vibration_points vp ON vp.id = vr.point_id',
      '  WHERE vr.measured_date BETWEEN $1::date AND $2::date' + (scope.length ? ' AND ' + scope.join(' AND ') : ''),
      "  ORDER BY vr.point_id, to_char(vr.measured_date, 'YYYY-MM'), vr.measured_date DESC",
      ') t GROUP BY m ORDER BY m'
    ].join('\n'),
    params
  )
  return {
    summary: null,
    attention: [],
    bothAbnormal: 0,
    byMonth: rows.map((r) => ({ month: String(r.m), measured: Number(r.measured), A: Number(r.a), B: Number(r.b), C: Number(r.c), D: Number(r.d) }))
  }
}

router.get(
  '/period',
  requirePermission(PERMISSIONS.REPORT_VIEW),
  asyncHandler(async (req, res) => {
    const q = querySchema.parse(req.query)
    res.json(await buildReport(q))
  })
)

// ---------------------------------------------------------------- Excel
const NAVY = 'FF1F3864'
const STATUS_TEXT: Record<string, string> = {
  PASS: 'Đạt / 合格',
  WARNING: 'Cần theo dõi / 需关注',
  FAIL: 'Không đạt / 不合格',
  PENDING: 'Chưa có kết quả / 待出结果'
}
const fmtPct = (v: number | null) => (v === null ? 'THIẾU DỮ LIỆU / 数据缺失' : v + ' %')

function addTable(ws: ExcelJS.Worksheet, startRow: number, headers: string[], rows: unknown[][], widths?: number[]): number {
  const head = ws.getRow(startRow)
  headers.forEach((h, i) => {
    const cell = head.getCell(i + 1)
    cell.value = h
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }
    cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } }
  })
  head.height = 32
  rows.forEach((values, r) => {
    const row = ws.getRow(startRow + 1 + r)
    values.forEach((v, i) => {
      const cell = row.getCell(i + 1)
      cell.value = v as ExcelJS.CellValue
      cell.alignment = { wrapText: true, vertical: 'top' }
      cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } }
    })
  })
  if (widths) widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
  return startRow + rows.length + 2
}

function title(ws: ExcelJS.Worksheet, text: string, sub: string) {
  ws.getCell('A1').value = text
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: NAVY } }
  ws.getCell('A2').value = sub
  ws.getCell('A2').font = { italic: true, color: { argb: 'FF555555' } }
}

async function buildWorkbook(data: ReportData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'EQUIPMENT MAINTENANCE CENTER'
  wb.created = new Date()
  const periodVi = data.period.type === 'year' ? 'Năm ' + data.period.label : 'Tháng ' + data.period.label.slice(5) + '/' + data.period.label.slice(0, 4)
  const periodZh = data.period.type === 'year' ? data.period.label + '年' : data.period.label.slice(0, 4) + '年' + Number(data.period.label.slice(5)) + '月'
  const sub =
    'Kỳ / 期间: ' + periodVi + ' / ' + periodZh +
    ' · Xưởng / 工厂: ' + data.scope.factoryVi + ' / ' + data.scope.factoryZh +
    ' · Phân xưởng / 车间: ' + data.scope.departmentVi + ' / ' + data.scope.departmentZh +
    ' · Lập lúc / 生成时间: ' + data.generatedAt.slice(0, 16).replace('T', ' ')
  const s = data.summary

  // 1. summary
  const ws1 = wb.addWorksheet('Tổng hợp 汇总')
  title(ws1, 'BÁO CÁO KIỂM TRA DẦU BÔI TRƠN / 润滑油检测报告', sub)
  let row = addTable(
    ws1,
    4,
    ['Chỉ tiêu / 项目', 'Giá trị / 数值', 'Loại số liệu / 数据类型'],
    [
      ['Số mẫu đã lấy / 取样数', s.samples, 'THỰC TẾ / 实际'],
      ['Số mẫu có kết quả / 已出结果', s.tested, 'THỰC TẾ / 实际'],
      ['Mẫu đạt / 合格', s.pass, 'THỰC TẾ / 实际'],
      ['Mẫu cần theo dõi / 需关注', s.warning, 'THỰC TẾ / 实际'],
      ['Mẫu không đạt / 不合格', s.fail, 'THỰC TẾ / 实际'],
      ['Tỷ lệ đạt / 合格率', fmtPct(s.passRate), 'THỰC TẾ / 实际'],
      ['Mẫu file ghi 合格 nhưng lệch tiêu chuẩn / 文件记合格但超标', s.fileMarkedPassButFail, 'THỰC TẾ / 实际'],
      ['Số kế hoạch lấy mẫu / 计划取样数', s.plans, 'KẾ HOẠCH / 计划'],
      ['Kế hoạch đã hoàn thành / 已完成', s.plansDone, 'THỰC TẾ / 实际'],
      ['Kế hoạch quá hạn / 逾期', s.plansOverdue, 'THỰC TẾ / 实际'],
      ['Tỷ lệ hoàn thành kế hoạch / 计划完成率', fmtPct(s.planRate), 'THỰC TẾ / 实际']
    ],
    [52, 22, 22, 14, 14, 14, 14, 14, 14, 14, 14]
  )
  if (data.period.type === 'year') {
    ws1.getCell('A' + row).value = 'Theo tháng / 按月'
    ws1.getCell('A' + row).font = { bold: true }
    row = addTable(
      ws1,
      row + 1,
      ['Tháng / 月份', 'Mẫu / 样品', 'Đạt / 合格', 'Không đạt / 不合格', 'Tỷ lệ đạt / 合格率', 'Kế hoạch / 计划', 'Hoàn thành / 完成', 'Quá hạn / 逾期', 'Tỷ lệ HT / 完成率'],
      data.byMonth.map((m) => [m.month, m.samples, m.pass, m.fail, fmtPct(m.passRate), m.plans, m.plansDone, m.plansOverdue, fmtPct(m.planRate)])
    )
  }
  ws1.getCell('A' + row).value = 'Nguồn và công thức / 数据来源与公式'
  ws1.getCell('A' + row).font = { bold: true }
  data.sources.forEach((src, i) => {
    ws1.getCell('A' + (row + 1 + i)).value = '• ' + src.vi + ' / ' + src.zh
  })

  // 2. by department
  const ws2 = wb.addWorksheet('Phân xưởng 车间')
  title(ws2, 'THEO PHÂN XƯỞNG / 按车间', sub)
  addTable(
    ws2,
    4,
    ['Phân xưởng / 车间', 'Mẫu / 样品', 'Đạt / 合格', 'Cần theo dõi / 需关注', 'Không đạt / 不合格', 'Tỷ lệ đạt / 合格率', 'Kế hoạch / 计划', 'Hoàn thành / 完成', 'Quá hạn / 逾期', 'Tỷ lệ HT / 完成率'],
    data.byDepartment.map((d) => [d.departmentVi + '\n' + d.departmentZh, d.samples, d.pass, d.warning, d.fail, fmtPct(d.passRate), d.plans, d.plansDone, d.plansOverdue, fmtPct(d.planRate)]),
    [26, 10, 10, 12, 12, 14, 12, 12, 12, 14]
  )

  // 3. abnormal samples
  const ws3 = wb.addWorksheet('Bất thường 异常')
  title(ws3, 'MẪU KHÔNG ĐẠT / CẦN THEO DÕI — 不合格 / 需关注样品', sub)
  addTable(
    ws3,
    4,
    ['Mã mẫu / 样品编号', 'Ngày lấy / 取样日期', 'Phân xưởng / 车间', 'Thiết bị / 设备', 'Loại dầu / 油品', 'Chỉ tiêu lệch / 超标项目', 'Kết luận trong file / 文件结论', 'Trạng thái / 状态'],
    data.abnormalSamples.map((x) => [
      x.sampleCode,
      x.samplingDate,
      x.departmentVi + '\n' + x.departmentZh,
      x.equipmentCode + ' · ' + x.equipmentVi,
      x.oilVi + '\n' + x.oilZh,
      x.deviations.map((d) => d.parameterVi + ' / ' + d.parameterZh + ': ' + d.value + ' ' + d.unit + ' (chuẩn / 标准 ' + d.limit + ')').join('\n'),
      x.fileConclusion,
      STATUS_TEXT[x.status]
    ]),
    [16, 12, 20, 34, 20, 46, 14, 18]
  )

  // 4. all samples
  const ws4 = wb.addWorksheet('Danh sách mẫu 样品')
  title(ws4, 'DANH SÁCH MẪU / 样品清单', sub)
  addTable(
    ws4,
    4,
    ['Mã mẫu / 样品编号', 'Ngày lấy / 取样日期', 'Phân xưởng / 车间', 'Thiết bị / 设备', 'Loại dầu / 油品', 'Độ nhớt 40℃ / 运动粘度 (mm²/s)', 'TAN (mgKOH/g)', 'Nước / 水分 (mg/kg)', 'Chớp cháy / 闪点 (℃)', 'Trạng thái / 状态'],
    data.samples.map((x) => [
      x.sampleCode,
      x.samplingDate,
      x.departmentVi + '\n' + x.departmentZh,
      x.equipmentCode + ' · ' + x.equipmentVi,
      x.oilVi + '\n' + x.oilZh,
      x.values.VISCOSITY_40 ?? '',
      x.values.TAN ?? '',
      x.values.WATER ?? '',
      x.values.FLASH_POINT ?? '',
      STATUS_TEXT[x.status]
    ]),
    [16, 12, 18, 34, 22, 14, 12, 12, 12, 18]
  )

  // 5. overdue plans
  const ws5 = wb.addWorksheet('Quá hạn 逾期')
  title(ws5, 'KẾ HOẠCH CHƯA THỰC HIỆN (QUÁ HẠN) / 逾期未完成计划', sub)
  addTable(
    ws5,
    4,
    ['Mã kế hoạch / 计划编号', 'Tháng / 月份', 'Hạn / 期限', 'Phân xưởng / 车间', 'Thiết bị / 设备', 'Loại dầu / 油品'],
    data.overduePlans.map((p) => [p.planCode, p.month, p.dueDate, p.departmentVi + '\n' + p.departmentZh, p.equipmentCode + ' · ' + p.equipmentVi, p.oilVi + '\n' + p.oilZh]),
    [20, 10, 12, 22, 40, 26]
  )

  // 6. vibration
  const vb = data.vibration
  if (vb) {
    const ws6 = wb.addWorksheet('Rung động 振动')
    title(ws6, 'RUNG ĐỘNG / 振动检测', sub)
    const gradeText: Record<string, string> = { A: 'A · Tốt / 优良', B: 'B · Đạt / 合格', C: 'C · Tạm đạt / 尚合格', D: 'D · Không đạt / 不合格' }
    const oilText: Record<string, string> = { ...STATUS_TEXT, NO_STANDARD: 'Chưa có tiêu chuẩn / 无标准' }
    if (vb.summary) {
      let r6 = addTable(
        ws6,
        4,
        ['Chỉ tiêu / 项目', 'Giá trị / 数值', 'Loại số liệu / 数据类型'],
        [
          ['Vị trí đã đo / 已测部位', vb.summary.measured, 'THỰC TẾ / 实际'],
          ['Chưa đo trong tháng / 本月未测', vb.summary.notMeasured, 'THỰC TẾ / 实际'],
          [gradeText.A, vb.summary.A, 'THỰC TẾ / 实际'],
          [gradeText.B, vb.summary.B, 'THỰC TẾ / 实际'],
          [gradeText.C, vb.summary.C, 'THỰC TẾ / 实际'],
          [gradeText.D, vb.summary.D, 'THỰC TẾ / 实际'],
          ['Tăng ≥ 50 % so tháng trước / 较上月上升 ≥ 50 %', vb.summary.rising, 'THỰC TẾ / 实际'],
          ['Rung cần chú ý và dầu bất thường cùng thiết bị / 振动需关注且同设备油品异常', vb.bothAbnormal, 'THỰC TẾ / 实际']
        ],
        [52, 14, 18]
      )
      r6 += 1
      addTable(
        ws6,
        r6,
        ['Máy / 设备', 'Phân xưởng / 车间', 'Vị trí đo / 检测部位', 'H', 'V', 'A', 'Lớn nhất / 最大值', 'Cấp / 等级', 'Tháng trước / 上月', 'Thay đổi / 变化 %', 'Điểm dầu / 油品点', 'Dầu gần nhất / 最近油样', 'Nguồn / 来源'],
        vb.attention.map((p) => [
          p.machineCode, p.departmentVi + '\n' + p.departmentZh, p.position, p.h, p.v, p.a, p.max, p.grade ? gradeText[p.grade] : '',
          p.prevMax, p.changePct, p.equipmentCode ?? '', p.oil ? p.oil.date + ' · ' + oilText[p.oil.status] : '', p.source ?? ''
        ]),
        [16, 20, 34, 9, 9, 9, 12, 20, 12, 12, 16, 30, 40]
      )
    } else {
      addTable(
        ws6,
        4,
        ['Tháng / 月份', 'Vị trí đã đo / 已测部位', gradeText.A, gradeText.B, gradeText.C, gradeText.D],
        vb.byMonth.map((m) => [m.month, m.measured, m.A, m.B, m.C, m.D]),
        [12, 16, 16, 16, 18, 18]
      )
    }
  }

  return (await wb.xlsx.writeBuffer()) as unknown as Buffer
}

router.get(
  '/period/export',
  requirePermission(PERMISSIONS.REPORT_EXPORT),
  asyncHandler(async (req, res) => {
    const q = querySchema.parse(req.query)
    const data = await buildReport(q)
    const buffer = await buildWorkbook(data)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="bao-cao-dau-' + data.period.label + '.xlsx"')
    res.send(buffer)
  })
)

export default router
