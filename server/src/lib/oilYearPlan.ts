import ExcelJS from 'exceljs'
import { db } from '../db/index.js'

/**
 * Yearly oil inspection plan / 年度油品检查计划.
 *
 * Built from the sampling points that carry a last oil change and a cycle
 * (imported from the plan files): the planned dates of a year are the last
 * change plus whole cycles. "Actual" is the oil samples taken in that month on
 * the same point, or on the same machine for the same part name.
 */

export type YearPlanRow = {
  pointId: number
  factory: string
  process: string
  equipmentCode: string
  nameVi: string
  nameZh: string
  component: string | null
  lastChange: string | null
  cycleMonths: number | null
  nextDue: string | null
  /** month (1–12) → planned dates in that month */
  plan: Record<number, string[]>
  /** month (1–12) → sample dates in that month */
  actual: Record<number, string[]>
  /** month (1–12) → the planned check is covered by a sample from 60 days before to 30 days after it */
  done: Record<number, boolean>
  /** oil changed in that month of the year (date in the file) */
  changed: number | null
  overdue: boolean
  noDate: boolean
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const day = (v: unknown): string | null => (v instanceof Date ? iso(v) : v ? String(v).slice(0, 10) : null)

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return iso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))))
}

/** Planned dates inside the year: last change + k cycles (k ≥ 1), or the next due date + k cycles (k ≥ 0). */
export function plannedDates(last: string | null, next: string | null, cycle: number | null, year: number): string[] {
  const from = year + '-01-01'
  const to = year + '-12-31'
  const out: string[] = []
  if (!cycle) {
    if (next && next >= from && next <= to) out.push(next)
    return out
  }
  const anchor = last ?? next
  if (!anchor) return out
  let k = last ? 1 : 0
  for (let guard = 0; guard < 400; guard++, k++) {
    const d = addMonths(anchor, k * cycle)
    if (d > to) break
    if (d >= from) out.push(d)
  }
  return out
}

const shift = (d: string, days: number) => iso(new Date(Date.parse(d + 'T00:00:00Z') + days * 86400000))
const norm = (s: string) => s.replace(/[\s()（）#·.,:;-]/g, '').toLowerCase()

export async function buildYearPlan(year: number, factory?: string): Promise<YearPlanRow[]> {
  const params: unknown[] = []
  let where = '(sp.last_oil_change IS NOT NULL OR sp.next_oil_change IS NOT NULL OR sp.change_cycle_months IS NOT NULL)'
  if (factory) {
    params.push(factory)
    where += ' AND f.code = $1'
  }
  const points = await db.query(
    [
      'SELECT sp.id, sp.equipment_id, sp.name_vi, sp.name_zh, sp.component, sp.last_oil_change, sp.change_cycle_months, sp.next_oil_change,',
      '  e.code AS equipment_code, f.code AS factory_code, d.code AS department_code',
      'FROM sampling_points sp JOIN equipment e ON e.id = sp.equipment_id',
      'JOIN factories f ON f.id = e.factory_id JOIN departments d ON d.id = e.department_id',
      'WHERE ' + where,
      'ORDER BY f.code, d.code, e.code, sp.id'
    ].join('\n'),
    params
  )
  if (!points.length) return []
  const samples = await db.query(
    [
      'SELECT s.sampling_date, s.equipment_id, s.sampling_point_id, sp.name_zh, sp.name_vi',
      'FROM oil_samples s LEFT JOIN sampling_points sp ON sp.id = s.sampling_point_id',
      'WHERE s.sampling_date >= $1::date AND s.sampling_date <= $2::date AND s.equipment_id = ANY($3::int[])'
    ].join('\n'),
    [year + '-01-01', year + '-12-31', [...new Set(points.map((p) => Number(p.equipment_id)))]]
  )
  const samplesAll = await db.query(
    [
      'SELECT s.sampling_date, s.equipment_id, s.sampling_point_id, sp.name_zh, sp.name_vi',
      'FROM oil_samples s LEFT JOIN sampling_points sp ON sp.id = s.sampling_point_id',
      'WHERE s.sampling_date >= $1::date AND s.sampling_date <= $2::date AND s.equipment_id = ANY($3::int[])'
    ].join('\n'),
    [(year - 1) + '-11-01', (year + 1) + '-01-31', [...new Set(points.map((p) => Number(p.equipment_id)))]]
  )
  const today = iso(new Date())
  // a Chinese part name shared by several points of one machine (1#…4#) only matches through the Vietnamese name
  const zhCount = new Map<string, number>()
  for (const p of points) {
    const k = p.equipment_id + '|' + norm(String(p.name_zh ?? ''))
    zhCount.set(k, (zhCount.get(k) ?? 0) + 1)
  }
  return points.map((p) => {
    const last = day(p.last_oil_change)
    const next = day(p.next_oil_change)
    const cycle = p.change_cycle_months === null ? null : Number(p.change_cycle_months)
    const plan: Record<number, string[]> = {}
    for (const d of plannedDates(last, next, cycle, year)) (plan[Number(d.slice(5, 7))] ??= []).push(d)
    const zh = norm(String(p.name_zh ?? ''))
    const vi = norm(String(p.name_vi ?? ''))
    const actual: Record<number, string[]> = {}
    for (const s of samples) {
      if (Number(s.equipment_id) !== Number(p.equipment_id)) continue
      const zhUnique = (zhCount.get(p.equipment_id + '|' + zh) ?? 0) === 1
      const same = Number(s.sampling_point_id) === Number(p.id) ||
        (vi && norm(String(s.name_vi ?? '')) === vi) || (zh && zhUnique && norm(String(s.name_zh ?? '')) === zh)
      if (!same) continue
      const d = day(s.sampling_date)!
      ;(actual[Number(d.slice(5, 7))] ??= []).push(d)
    }
    // all samples of this point, any year, to judge the planned checks near the year's edges
    const mine = samplesAll.filter((s) => Number(s.equipment_id) === Number(p.equipment_id) && (Number(s.sampling_point_id) === Number(p.id) ||
      (vi && norm(String(s.name_vi ?? '')) === vi) || (zh && (zhCount.get(p.equipment_id + '|' + zh) ?? 0) === 1 && norm(String(s.name_zh ?? '')) === zh))).map((s) => day(s.sampling_date)!)
    const done: Record<number, boolean> = {}
    for (const [m, ds] of Object.entries(plan)) {
      done[Number(m)] = ds.every((d) => mine.some((x) => x >= shift(d, -60) && x <= shift(d, 30)))
    }
    const dueNow = next && next < today
    return {
      pointId: Number(p.id),
      factory: String(p.factory_code),
      process: String(p.department_code),
      equipmentCode: String(p.equipment_code),
      nameVi: String(p.name_vi),
      nameZh: String(p.name_zh),
      component: p.component ? String(p.component) : null,
      lastChange: last,
      cycleMonths: cycle,
      nextDue: next,
      plan,
      actual,
      done,
      changed: last && last.startsWith(String(year)) ? Number(last.slice(5, 7)) : null,
      overdue: Boolean(dueNow),
      noDate: !last && !next
    }
  })
}

/** Does the year have imported / created test plans (Kế hoạch lấy mẫu dầu)? */
export async function hasTestPlans(year: number, factory?: string): Promise<boolean> {
  const params: unknown[] = [year + '-01-01', year + '-12-31']
  let where = 'tp.sampling_date BETWEEN $1::date AND $2::date'
  if (factory) { params.push(factory); where += ' AND f.code = $3' }
  const r = await db.query('SELECT 1 FROM test_plans tp JOIN factories f ON f.id = tp.factory_id WHERE ' + where + ' LIMIT 1', params)
  return r.length > 0
}

/**
 * The same month grid, but the planned months come from the sampling plan
 * (test_plans) instead of the oil change cycle. A month counts as done when
 * its plan is completed or a sample of that point was taken in that month.
 */
export async function buildTestPlanYear(year: number, factory?: string): Promise<YearPlanRow[]> {
  const params: unknown[] = [year + '-01-01', year + '-12-31']
  let where = 'tp.sampling_date BETWEEN $1::date AND $2::date AND tp.sampling_point_id IS NOT NULL'
  if (factory) { params.push(factory); where += ' AND f.code = $3' }
  const plans = await db.query(
    [
      'SELECT tp.sampling_point_id AS point_id, tp.sampling_date, tp.status, tp.actual_sampling_date,',
      '  sp.name_vi, sp.name_zh, sp.component, sp.last_oil_change, sp.change_cycle_months, sp.next_oil_change,',
      '  e.id AS equipment_id, e.code AS equipment_code, f.code AS factory_code, d.code AS department_code',
      'FROM test_plans tp JOIN sampling_points sp ON sp.id = tp.sampling_point_id',
      'JOIN equipment e ON e.id = tp.equipment_id JOIN factories f ON f.id = tp.factory_id JOIN departments d ON d.id = tp.department_id',
      'WHERE ' + where,
      'ORDER BY f.code, d.code, e.code, sp.id, tp.sampling_date'
    ].join('\n'),
    params
  )
  if (!plans.length) return []
  const pointIds = [...new Set(plans.map((p) => Number(p.point_id)))]
  const samples = await db.query(
    'SELECT sampling_point_id, sampling_date FROM oil_samples WHERE sampling_point_id = ANY($1::int[]) AND sampling_date BETWEEN $2::date AND $3::date',
    [pointIds, year + '-01-01', year + '-12-31']
  )
  const rows = new Map<number, YearPlanRow>()
  const today = iso(new Date())
  for (const p of plans) {
    const id = Number(p.point_id)
    let r = rows.get(id)
    if (!r) {
      const last = day(p.last_oil_change)
      const next = day(p.next_oil_change)
      r = {
        pointId: id, factory: String(p.factory_code), process: String(p.department_code), equipmentCode: String(p.equipment_code),
        nameVi: String(p.name_vi), nameZh: String(p.name_zh), component: p.component ? String(p.component) : null,
        lastChange: last, cycleMonths: p.change_cycle_months === null ? null : Number(p.change_cycle_months), nextDue: next,
        plan: {}, actual: {}, done: {}, changed: last && last.startsWith(String(year)) ? Number(last.slice(5, 7)) : null,
        overdue: false, noDate: false
      }
      rows.set(id, r)
    }
    const d = day(p.sampling_date)!
    const m = Number(d.slice(5, 7))
    ;(r.plan[m] ??= []).push(d)
    if (String(p.status) === 'COMPLETED') r.done[m] = true
  }
  for (const s of samples) {
    const r = rows.get(Number(s.sampling_point_id))
    if (!r) continue
    const d = day(s.sampling_date)!
    const m = Number(d.slice(5, 7))
    ;(r.actual[m] ??= []).push(d)
    if (r.plan[m]) r.done[m] = true
  }
  for (const r of rows.values()) {
    for (const m of Object.keys(r.plan).map(Number)) if (!r.done[m]) r.done[m] = false
    r.overdue = Object.entries(r.plan).some(([m, ds]) => !r.done[Number(m)] && ds.some((x) => x < today))
  }
  return [...rows.values()]
}

const PROCESS_ZH: Record<string, string> = { MIX: '密炼', PREP: '压出', BLD: '成型', VULC: '硫化' }

/** Workbook in the layout of the plan files: two rows per point (计划 / 实际), one column per month. */
export async function buildYearPlanWorkbook(rows: YearPlanRow[], year: number, source: 'plan' | 'cycle' = 'cycle'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Kế hoạch ' + year + ' 计划')
  ws.addRow(['Kế hoạch kiểm tra dầu năm ' + year + ' / ' + year + '年油品检查计划'])
  ws.getRow(1).font = { bold: true, size: 14 }
  const head = ['STT', 'Công đoạn 工序', 'Máy 设备', 'Bộ phận 部件', 'Loại 类型', 'Thay dầu gần nhất 加油时间', 'Chu kỳ 换油周期', '', ...Array.from({ length: 12 }, (_, i) => 'T' + (i + 1) + ' ' + (i + 1) + '月')]
  ws.addRow(head)
  const h = ws.getRow(2)
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }
  h.height = 32
  head.forEach((_, i) => { h.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } } })
  ;[5, 16, 12, 40, 12, 14, 10, 12, ...Array(12).fill(7)].forEach((w, i) => { ws.getColumn(i + 1).width = w })
  ws.views = [{ state: 'frozen', ySplit: 2, xSplit: 3 }]
  const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
  const comp = (c: string | null) => (c === 'HYDRAULIC' ? 'Thủy lực 液压' : c === 'GEARBOX' ? 'Hộp số 减速机' : 'Khác 其他')
  rows.forEach((r, i) => {
    const [f, pr] = r.process.split('-')
    const name = r.nameVi === r.nameZh ? r.nameVi : r.nameZh + ' ' + r.nameVi
    const planRow = ws.addRow([i + 1, (f ?? r.factory) + ' - ' + (PROCESS_ZH[pr] ?? pr ?? ''), r.equipmentCode, name, comp(r.component),
      r.lastChange ? new Date(r.lastChange + 'T00:00:00Z') : '', r.cycleMonths ? r.cycleMonths + ' tháng' : '', 'Kế hoạch 计划'])
    const actRow = ws.addRow(['', '', '', '', '', '', '', 'Thực tế 实际'])
    planRow.getCell(6).numFmt = 'dd/mm/yyyy'
    for (let m = 1; m <= 12; m++) {
      const c = 8 + m
      const p = r.plan[m]
      if (p?.length) {
        planRow.getCell(c).value = p.map((d) => d.slice(8, 10)).join(',')
        planRow.getCell(c).fill = fill('FFBFDBFE')
      }
      const a = r.actual[m]
      if (a?.length) {
        actRow.getCell(c).value = '✓' + a.map((d) => d.slice(8, 10)).join(',')
        actRow.getCell(c).fill = fill('FFBBF7D0')
      }
      if (p?.length && r.done[m]) planRow.getCell(c).fill = fill('FFBBF7D0')
      else if (p?.length && p[0] < iso(new Date())) planRow.getCell(c).fill = fill('FFFECACA')
      if (r.changed === m) planRow.getCell(c).note = 'Thay dầu ' + r.lastChange
      for (const row of [planRow, actRow]) row.getCell(c).alignment = { horizontal: 'center' }
    }
    for (let c = 1; c <= 7; c++) ws.mergeCells(planRow.number, c, actRow.number, c)
    planRow.getCell(4).alignment = { wrapText: true, vertical: 'middle' }
  })
  const g = wb.addWorksheet('Ghi chú 说明')
  g.getColumn(1).width = 110
  for (const line of [
    source === 'plan' ? 'Hàng Kế hoạch: tháng lấy mẫu theo kế hoạch lấy mẫu dầu (số là ngày). Xanh lá: kế hoạch đã hoàn thành hoặc đã có mẫu trong tháng. Đỏ: đã qua ngày mà chưa có mẫu.' : '',
    'Hàng Kế hoạch: tháng đến hạn kiểm tra theo chu kỳ (số là ngày). Xanh dương: chưa đến hạn. Xanh lá: đã có mẫu dầu trong khoảng 60 ngày trước đến 30 ngày sau ngày đến hạn. Đỏ: đã qua hạn mà chưa có mẫu.',
    'Hàng Thực tế: ✓ và ngày của các mẫu dầu đã lấy trong tháng.',
    'Ngày đến hạn = lần thay dầu gần nhất + chu kỳ. Điểm chưa có ngày thay dầu thì chưa tính được kế hoạch.',
    '计划行：蓝色未到期；绿色到期前60天至到期后30天内已取样；红色已过期未取样。实际行：当月取样日期。'
  ]) if (line) g.addRow([line])
  return Buffer.from(await wb.xlsx.writeBuffer())
}
