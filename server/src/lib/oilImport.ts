import crypto from 'node:crypto'
import ExcelJS from 'exceljs'
import { cellRaw, cellText, clean, splitBilingual, toNumber } from './breakdownImport.js'

/**
 * Oil files of the lubrication team / 润滑油相关文件导入.
 *
 * Three layouts are recognised by their header row, whatever the sheet:
 *  - RESULT   monthly laboratory results (取样点 / 检测时间 / 运动粘度 / 酸值 / 水分 / 闪点)
 *  - PLAN     oil check / change plan (设备名称 / 加油时间 / 换油周期)
 *  - SUPPLIER supplier analysis (设备代码 / 油况 / NAS 清洁度 / 拟议措施)
 *
 * Machines, sampling points and oil grades are taken from the rows; the
 * write side creates what does not exist yet.
 */

export type Process = 'MIX' | 'PREP' | 'BLD' | 'VULC'

export type OilKey = { code: string; kind: 'GEAR' | 'HYD'; grade: number }

export type ResultRow = {
  key: string
  sheet: string
  rowNo: number
  source: 'LAB' | 'SUPPLIER'
  factory: 'TBR' | 'PCR'
  process: Process
  equipmentCode: string
  pointVi: string
  pointZh: string | null
  oil: OilKey | null
  oilProduct: string | null
  fillDate: string | null
  testDate: string | null
  values: Record<string, number | null>
  viscRange: [number, number] | null
  conclusion: string | null
  notes: string | null
  issues: string[]
}

export type PlanRow = {
  key: string
  sheet: string
  rowNo: number
  factory: 'TBR' | 'PCR'
  process: Process
  equipmentCode: string
  pointVi: string
  pointZh: string | null
  component: 'GEARBOX' | 'HYDRAULIC' | 'OTHER'
  lastChange: string | null
  cycleMonths: number | null
  nextDue: string | null
  issues: string[]
}

export type OilPreview = {
  fileMonth: string | null
  sheets: { name: string; kind: 'RESULT' | 'PLAN' | 'SUPPLIER' | null; rows: number }[]
  results: ResultRow[]
  plan: PlanRow[]
}

/** Name of a point: a text mixing both languages several times is kept whole in both. */
function pointName(text: string): { vi: string; zh: string | null } {
  const sp = splitBilingual(text)
  if (sp.zh && /[A-Za-zÀ-ỹ]{3,}/.test(sp.zh)) {
    const whole = clean(text)
    return { vi: whole, zh: whole }
  }
  return sp
}

const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 24)
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return y + '-' + pad(m) + '-' + pad(d)
}

/** Equipment code as written in the sheets: trimmed, upper case, single spaces. */
export function normCode(text: string): string {
  return clean(text).toUpperCase().replace(/\s*-\s*/g, '-')
}

export function processOf(text: string, code: string): Process {
  if (/密炼|luyện/i.test(text)) return 'MIX'
  if (/硫化|lưu hóa|lưu hoá/i.test(text)) return 'VULC'
  if (/成型|thành hình/i.test(text)) return 'BLD'
  if (/压出|ép đùn|chuẩn bị/i.test(text)) return 'PREP'
  const c = code.trim().toUpperCase()
  if (c.startsWith('A')) return 'MIX'
  if (c.startsWith('K')) return 'VULC'
  if (c.startsWith('H')) return 'BLD'
  return 'PREP'
}

function factoryOf(...texts: string[]): 'TBR' | 'PCR' {
  for (const t of texts) {
    if (/PCR/i.test(t)) return 'PCR'
    if (/TBR/i.test(t)) return 'TBR'
  }
  return 'TBR'
}

function oilFromRange(range: [number, number] | null): OilKey | null {
  if (!range) return null
  const mid = (range[0] + range[1]) / 2
  const grades = [32, 46, 68, 100, 150, 220, 320, 460, 680]
  const grade = grades.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a))
  const kind = grade <= 100 ? 'HYD' : 'GEAR'
  return { code: (kind === 'HYD' ? 'HYD-VG' : 'GEAR-VG') + grade, kind, grade }
}

function oilFromText(text: string, fallback: 'GEAR' | 'HYD'): OilKey | null {
  const m = text.match(/\b(32|46|68|100|150|220|320|460|680)\b/)
  if (!m) return null
  const grade = Number(m[1])
  const kind = /gear|齿轮|hộp số|减速/i.test(text) ? 'GEAR' : /tellus|液压|thủy lực|hydraulic|S2 MX/i.test(text) ? 'HYD' : grade <= 100 ? 'HYD' : fallback
  return { code: (kind === 'HYD' ? 'HYD-VG' : 'GEAR-VG') + grade, kind, grade }
}

function parseRange(text: string): [number, number] | null {
  const m = clean(text).replace(/,/g, '.').match(/(\d+(?:\.\d+)?)\s*[–—~-]\s*(\d+(?:\.\d+)?)/)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  return a < b ? [a, b] : null
}

/**
 * Date of a cell. With the month of the file, a real date whose day equals
 * that month and whose month does not is read as day/month swapped, and a
 * year after the current one in that month is read as a typing slip.
 */
function readDate(raw: unknown, fileMonth: number | null, issues: string[], label: string): string | null {
  const thisYear = new Date().getFullYear()
  let y: number, m: number, d: number
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    y = raw.getUTCFullYear(); m = raw.getUTCMonth() + 1; d = raw.getUTCDate()
    if (fileMonth && m !== fileMonth && d === fileMonth) { const t = m; m = d; d = t }
  } else if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    return readDate(new Date(Math.round((raw - 25569) * 86400000)), fileMonth, issues, label)
  } else if (typeof raw === 'number' && raw > 1 && raw < 13) {
    // "4.2026" typed as a number: month.year
    const mm = Math.floor(raw)
    const yy = Math.round((raw - mm) * 10000)
    if (yy >= 2000 && yy <= 2100) {
      const out = iso(yy, mm, 1)
      if (out) issues.push(label + ' chỉ có tháng/năm, lấy ngày 1 / 仅有年月，按1日')
      return out
    }
    return null
  } else {
    const s = clean(cellText(raw))
    if (!s) return null
    let mt = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/)
    if (mt) { d = Number(mt[1]); m = Number(mt[2]); y = Number(mt[3]) }
    else if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
      return readDate(new Date(Date.UTC(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3]))), fileMonth, issues, label)
    } else if ((mt = s.match(/^(\d{1,2})[/.](\d{4})(?:0{3,}\d*)?$/))) {
      const out = iso(Number(mt[2].slice(0, 4)), Number(mt[1]), 1)
      if (out) issues.push(label + ' chỉ có tháng/năm, lấy ngày 1 / 仅有年月，按1日')
      return out
    } else {
      issues.push(label + ' không đọc được: ' + s.slice(0, 20) + ' / 日期无法识别')
      return null
    }
  }
  if (fileMonth && m === fileMonth && y > thisYear) {
    issues.push(label + ' ghi năm ' + y + ', app sửa thành ' + thisYear + ' / 年份 ' + y + ' 改为 ' + thisYear)
    y = thisYear
  }
  const out = iso(y, m, d)
  if (!out) issues.push(label + ' không hợp lệ / 日期无效')
  return out
}

type Col = Record<string, number | undefined>

function findCols(texts: string[], rules: Record<string, (t: string) => boolean>): Col {
  const col: Col = {}
  texts.forEach((raw, i) => {
    const t = clean(raw)
    if (!t) return
    for (const [k, test] of Object.entries(rules)) {
      if (col[k] === undefined && test(t)) { col[k] = i; break }
    }
  })
  return col
}

const RESULT_RULES: Record<string, (t: string) => boolean> = {
  region: (t) => t.includes('区域'),
  point: (t) => t.includes('取样点'),
  position: (t) => t.includes('取油部位'),
  fill: (t) => t.includes('加油时间'),
  test: (t) => t.includes('检测时间'),
  visc: (t) => t.includes('运动粘度'),
  range: (t) => t.includes('粘度达标范围'),
  tanStd: (t) => t.includes('酸值') && t.includes('标准'),
  tan: (t) => t.includes('酸值'),
  waterStd: (t) => t.includes('水分标准'),
  water: (t) => t.includes('水分'),
  flashStd: (t) => t.includes('闪点标准'),
  flash: (t) => t.includes('闪点'),
  conclusion: (t) => t.includes('结论')
}

const PLAN_RULES: Record<string, (t: string) => boolean> = {
  process: (t) => t.includes('工序'),
  equipment: (t) => t.includes('设备名称'),
  part: (t) => t.includes('大部件'),
  mid: (t) => t.includes('中部件'),
  fill: (t) => t.includes('加油时间'),
  cycle: (t) => t.includes('换油周期')
}

const SUPPLIER_RULES: Record<string, (t: string) => boolean> = {
  process: (t) => t.includes('程序') || /quy trình/i.test(t),
  equipment: (t) => t.includes('设备代码'),
  location: (t) => t.includes('地点'),
  section: (t) => t.includes('部分'),
  product: (t) => t.includes('石油产品'),
  condition: (t) => t.includes('油况'),
  nas: (t) => /NAS/i.test(t),
  nonconform: (t) => t.includes('不符合'),
  measure: (t) => t.includes('拟议措施'),
  note: (t) => t.includes('笔记')
}

function cycleMonths(text: string): number | null {
  const t = clean(text)
  if (!t) return null
  let m = t.match(/(\d+(?:\.\d+)?)\s*(个月|tháng|month)/i)
  if (m) return Math.round(Number(m[1]))
  m = t.match(/(\d+(?:\.\d+)?)\s*(年|năm|year)/i)
  if (m) return Math.round(Number(m[1]) * 12)
  return null
}

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate()
  return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(Math.min(d, last))
}

export async function parseOilWorkbook(buffer: Buffer, opts: { fileName?: string; supplierDate?: string }): Promise<OilPreview> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const fm = (opts.fileName ?? '').match(/(\d{1,2})\s*月/)
  const fileMonthNum = fm && Number(fm[1]) >= 1 && Number(fm[1]) <= 12 ? Number(fm[1]) : null
  const today = new Date().toISOString().slice(0, 10)
  const out: OilPreview = {
    fileMonth: fileMonthNum ? new Date().getFullYear() + '-' + pad(fileMonthNum) : null,
    sheets: [],
    results: [],
    plan: []
  }
  const seen = new Set<string>()

  wb.eachSheet((ws) => {
    const sheet = clean(ws.name)
    let kind: 'RESULT' | 'PLAN' | 'SUPPLIER' | null = null
    let col: Col = {}
    let count = 0
    let lastProcess = ''
    ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
      const cells = ((row.values as unknown[]) || []).map((v) => cellRaw(v))
      const texts = cells.map((c) => clean(cellText(c)))
      if (!kind) {
        const joined = texts.join('|')
        if (joined.includes('取样点') && joined.includes('检测时间')) {
          kind = 'RESULT'
          col = findCols(texts, RESULT_RULES)
          // the region column is sometimes headed with a second 报告编号
          if (col.region === undefined) {
            const idx = texts.map((t, i) => (t.includes('报告编号') ? i : -1)).filter((i) => i >= 0)
            if (idx.length > 1) col.region = idx[1]
          }
        } else if (joined.includes('换油周期')) {
          kind = 'PLAN'
          col = findCols(texts, PLAN_RULES)
        } else if (joined.includes('设备代码') && /NAS/i.test(joined)) {
          kind = 'SUPPLIER'
          col = findCols(texts, SUPPLIER_RULES)
        }
        return
      }
      const at = (k: string) => (col[k] === undefined ? null : cells[col[k]!])
      const tx = (k: string) => clean(cellText(at(k)))

      if (kind === 'RESULT') {
        const code = tx('point')
        const visc = toNumber(at('visc'))
        if (!code || visc === null) return
        const issues: string[] = []
        const region = tx('region')
        const range = parseRange(tx('range'))
        let oil = oilFromRange(range) ?? oilFromText(sheet, 'GEAR')
        // a range written for another grade (320 oil measured against 198–242) follows the measurement
        if (oil && range && Math.abs(visc - oil.grade) / oil.grade > 0.2) {
          const byValue = oilFromRange([visc * 0.9, visc * 1.1])
          if (byValue && byValue.code !== oil.code) {
            issues.push('Khoảng độ nhớt ghi trong file (' + range[0] + '–' + range[1] + ') là của dầu VG' + oil.grade + ', số đo ' + visc + ' là dầu VG' + byValue.grade + '; app tính theo VG' + byValue.grade + ' / 粘度范围与实测不符，按 VG' + byValue.grade + ' 计算')
            oil = byValue
          }
        }
        if (!oil) issues.push('Không xác định được loại dầu / 无法识别油品')
        const pos = pointName(tx('position') || 'Điểm lấy mẫu')
        const testDate = readDate(at('test'), fileMonthNum, issues, 'Ngày kiểm tra')
        const fillDate = readDate(at('fill'), null, [], 'Ngày châm dầu')
        if (!testDate) { issues.push('Thiếu ngày kiểm tra / 缺少检测时间') }
        if (testDate && testDate > today) issues.push('Ngày kiểm tra ở tương lai / 检测时间晚于今天')
        const values: Record<string, number | null> = {
          VISCOSITY_40: visc,
          TAN: toNumber(at('tan')),
          WATER: toNumber(at('water')),
          FLASH_POINT: toNumber(at('flash'))
        }
        const conclusion = tx('conclusion') || null
        if (testDate && out.fileMonth && testDate.slice(5, 7) !== out.fileMonth.slice(5, 7)) {
          issues.push('Ngày kiểm tra ' + testDate + ' không thuộc tháng của file / 检测时间不在文件月份')
        }
        const lim = oil ? [oil.grade * 0.9, oil.grade * 1.1] : range
        if (lim && (visc < lim[0] - 0.5 || visc > lim[1] + 0.5)) {
          issues.push('Độ nhớt ' + visc + ' ngoài khoảng ' + Math.round(lim[0] * 10) / 10 + '–' + Math.round(lim[1] * 10) / 10 + (conclusion === '合格' ? ' nhưng file ghi 合格' : '') + ' / 粘度超出范围')
        }
        if (values.TAN !== null && values.TAN > 0.5) issues.push('TAN ' + values.TAN + ' > 0.5' + (conclusion === '合格' ? ' nhưng file ghi 合格' : '') + ' / 酸值超标')
        const equipmentCode = normCode(code)
        const key = hash(['LAB', equipmentCode, pos.vi, oil?.code ?? '', visc, values.TAN, values.FLASH_POINT].join('|'))
        if (seen.has(key)) issues.push('Trùng một dòng khác (cùng máy, cùng số đo) / 与另一行重复')
        seen.add(key)
        out.results.push({
          key, sheet, rowNo, source: 'LAB',
          factory: factoryOf(region, sheet, opts.fileName ?? ''),
          process: processOf(region, equipmentCode),
          equipmentCode, pointVi: pos.vi.slice(0, 200), pointZh: pos.zh ? pos.zh.slice(0, 200) : null,
          oil, oilProduct: null, fillDate, testDate, values, viscRange: range, conclusion, notes: null, issues
        })
        count++
      } else if (kind === 'PLAN') {
        const code = tx('equipment')
        const part = tx('part')
        if (!code || !part || !/[A-Za-z]\d/.test(code)) return
        const issues: string[] = []
        const proc = tx('process')
        if (proc) lastProcess = proc
        const equipmentCode = normCode(code)
        const pos = pointName(part)
        const midText = tx('mid')
        const component = /液压|thủy lực/i.test(midText + part) ? 'HYDRAULIC' : /减速|hộp số|齿轮/i.test(midText + part) ? 'GEARBOX' : 'OTHER'
        const fillRaw = at('fill')
        const dateIssues: string[] = []
        const date = readDate(fillRaw, null, dateIssues, 'Ngày thay dầu')
        issues.push(...dateIssues)
        let cycle = cycleMonths(tx('cycle'))
        let lastChange: string | null = null
        let nextDue: string | null = null
        if (date && date > today) {
          nextDue = date
          issues.push('Ngày trong file ở tương lai, app hiểu là ngày thay dầu kế tiếp / 日期在未来，视为下次换油日期')
        } else {
          lastChange = date
        }
        if (cycle === null && lastChange) {
          cycle = component === 'HYDRAULIC' ? 6 : 12
          issues.push('File không ghi chu kỳ, app tạm lấy ' + cycle + ' tháng / 未填周期，暂按 ' + cycle + ' 个月')
        }
        if (lastChange && cycle) nextDue = addMonths(lastChange, cycle)
        if (!date) issues.push('Chưa có ngày thay dầu / 未填换油日期')
        const key = hash(['PLAN', equipmentCode, pos.vi, pos.zh ?? ''].join('|'))
        if (seen.has(key)) issues.push('Trùng một dòng khác / 与另一行重复')
        seen.add(key)
        out.plan.push({
          key, sheet, rowNo,
          factory: factoryOf(proc, lastProcess, opts.fileName ?? ''),
          process: processOf(proc, equipmentCode),
          equipmentCode, pointVi: pos.vi.slice(0, 200), pointZh: pos.zh ? pos.zh.slice(0, 200) : null,
          component, lastChange, cycleMonths: cycle, nextDue, issues
        })
        count++
      } else if (kind === 'SUPPLIER') {
        const code = tx('equipment')
        if (!code || !/[A-Za-z]\d/.test(code)) return
        const issues: string[] = []
        const equipmentCode = normCode(code)
        const location = tx('location')
        const product = tx('product')
        const condition = tx('condition')
        const nasText = tx('nas')
        const nasMatch = nasText.match(/NAS\s*(\d{1,2})/i)
        const waterMatch = condition.match(/(\d+(?:[.,]\d+)?)\s*%/)
        const levelMatch = condition.match(/Cấp độ\s*(\d)/i)
        const pos = pointName(location || 'Điểm lấy mẫu')
        const oil = oilFromText(product, /hộp số|减速/i.test(location) ? 'GEAR' : 'HYD')
        if (!oil) issues.push('Không xác định được loại dầu / 无法识别油品')
        const testDate = opts.supplierDate || today
        const measure = splitBilingual(tx('measure'))
        const nonconform = splitBilingual(tx('nonconform'))
        const notes = [
          levelMatch ? 'Cấp độ ' + levelMatch[1] : '',
          nonconform.vi ? 'Không đạt: ' + nonconform.vi : '',
          measure.vi ? 'Đề xuất: ' + measure.vi : '',
          product ? 'Dầu: ' + product.slice(0, 80) : ''
        ].filter(Boolean).join(' · ')
        const values: Record<string, number | null> = {
          NAS: nasMatch ? Number(nasMatch[1]) : null,
          WATER: waterMatch ? Number(waterMatch[1].replace(',', '.')) : null
        }
        const key = hash(['SUP', equipmentCode, pos.vi, product, nasText, condition.slice(0, 120), testDate].join('|'))
        if (seen.has(key)) issues.push('Trùng một dòng khác / 与另一行重复')
        seen.add(key)
        out.results.push({
          key, sheet, rowNo, source: 'SUPPLIER',
          factory: factoryOf(tx('section'), opts.fileName ?? ''),
          process: processOf(tx('process') + ' ' + tx('section'), equipmentCode),
          equipmentCode, pointVi: pos.vi.slice(0, 200), pointZh: pos.zh ? pos.zh.slice(0, 200) : null,
          oil, oilProduct: product.slice(0, 200) || null, fillDate: null, testDate, values, viscRange: null,
          conclusion: levelMatch ? 'Cấp độ ' + levelMatch[1] : null, notes: notes.slice(0, 500) || null, issues
        })
        count++
      }
    })
    out.sheets.push({ name: sheet, kind, rows: count })
  })
  return out
}
