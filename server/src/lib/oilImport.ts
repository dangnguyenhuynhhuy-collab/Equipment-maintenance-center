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
  if (/压出|挤出|ép đùn|chuẩn bị/i.test(text)) return 'PREP'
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
  // "VG320" has no word boundary before the number, so only digits around it are excluded
  const m = text.match(/(?:^|[^0-9.])(32|46|68|100|150|220|320|460|680)(?![0-9])/)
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
  oil: (t) => t.includes('油品'),
  conclusion: (t) => t.includes('结论')
}

const PLAN_RULES: Record<string, (t: string) => boolean> = {
  process: (t) => t.includes('工序'),
  equipment: (t) => t.includes('设备名称'),
  part: (t) => t.includes('大部件'),
  mid: (t) => t.includes('中部件'),
  small: (t) => t.includes('小部件'),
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
  const planMid = new Map<string, string>()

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
        } else if (texts[3] && texts[4] && /^\d+(?:\.\d+)?\s*(个月|年|tháng|năm)$/i.test(texts[8] ?? '')) {
          // a plan sheet whose title rows were lost: same columns as the plan layout
          // (STT, 工序, 设备名称, 大部件, 中部件, 小部件, 加油时间, 换油周期), read from this row on
          kind = 'PLAN'
          col = { process: 2, equipment: 3, part: 4, mid: 5, small: 6, fill: 7, cycle: 8 }
        }
        if (kind !== 'PLAN' || col.process !== 2 || texts.join('|').includes('换油周期')) return
      }
      const at = (k: string) => (col[k] === undefined ? null : cells[col[k]!])
      const tx = (k: string) => clean(cellText(at(k)))

      if (kind === 'RESULT') {
        const code = tx('point')
        const visc = toNumber(at('visc'))
        if (!code || visc === null) return
        // example rows of the blank template
        if (/^VD-\d+$/i.test(code)) return
        const issues: string[] = []
        const region = tx('region')
        const range = parseRange(tx('range'))
        let oil = oilFromRange(range) ?? oilFromText(tx('oil'), 'GEAR') ?? oilFromText(sheet, 'GEAR')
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
          oil, oilProduct: tx('oil').slice(0, 200) || null, fillDate, testDate, values, viscRange: range, conclusion, notes: null, issues
        })
        count++
      } else if (kind === 'PLAN') {
        const code = tx('equipment')
        const part = tx('part')
        const proc = tx('process')
        // a machine is a code (letter + digits) or, on a row that names its factory and process, a line name
        if (!code || !part || (!/[A-Za-z]\d/.test(code) && !/TBR|PCR/i.test(proc))) return
        // example rows of the blank template
        if (/^VD-\d+$/i.test(code)) return
        const issues: string[] = []
        if (proc) lastProcess = proc
        const equipmentCode = normCode(code)
        const pos = pointName(part)
        const midText = tx('mid')
        const kindText = midText + ' ' + tx('small') + ' ' + part
        const component = /液压|thủy lực|油箱/i.test(kindText) ? 'HYDRAULIC' : /减速|hộp số|齿轮|hộp giảm tốc/i.test(kindText) ? 'GEARBOX' : 'OTHER'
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
        planMid.set(rowNo + '|' + sheet, midText)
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
  // one machine section (大部件) listed with several parts (中部件): the part joins the name
  const groups = new Map<string, PlanRow[]>()
  for (const p of out.plan) {
    const k = p.equipmentCode + '|' + p.pointVi + '|' + (p.pointZh ?? '')
    groups.set(k, [...(groups.get(k) ?? []), p])
  }
  for (const rows of groups.values()) {
    if (rows.length < 2) continue
    const mids = rows.map((p) => planMid.get(p.rowNo + '|' + p.sheet) ?? '')
    if (new Set(mids).size < 2) continue
    rows.forEach((p, i) => {
      const m = pointName(mids[i])
      if (!mids[i]) return
      p.pointVi = (p.pointVi + ' - ' + m.vi).slice(0, 200)
      p.pointZh = ((p.pointZh ?? '') + (m.zh ?? '')).slice(0, 200) || null
      p.key = hash(['PLAN', p.equipmentCode, p.pointVi, p.pointZh ?? ''].join('|'))
      p.issues = p.issues.filter((x) => !x.startsWith('Trùng'))
    })
  }
  return out
}

const AREAS = ['TBR Luyện su 密炼', 'TBR Ép đùn 压出', 'TBR Thành hình 成型', 'TBR Lưu hóa 硫化', 'PCR Luyện su 密炼', 'PCR Ép đùn 压出', 'PCR Thành hình 成型', 'PCR Lưu hóa 硫化']
const OILS = ['Dầu thủy lực VG32 液压油', 'Dầu thủy lực VG46 液压油', 'Dầu thủy lực VG68 液压油', 'Dầu hộp số VG150 齿轮油', 'Dầu hộp số VG220 齿轮油', 'Dầu hộp số VG320 齿轮油', 'Dầu hộp số VG460 齿轮油', 'Dầu hộp số VG680 齿轮油']

/**
 * Blank template for oil results and the oil change plan / 油品检测结果及换油计划模板.
 * Headers carry the same Chinese keywords as the team's files, so the same import reads it.
 * The example rows use made-up codes (VD-…) and are skipped on import.
 */
export async function buildOilTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const head = (ws: ExcelJS.Worksheet, titles: string[], widths: number[]) => {
    ws.addRow(titles)
    const h = ws.getRow(1)
    h.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } }
    h.alignment = { wrapText: true, vertical: 'middle' }
    h.height = 34
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  }
  const list = (items: string[]) => '"' + items.join(',') + '"'

  const res = wb.addWorksheet('Kết quả kiểm dầu 检测结果')
  head(res, ['Khu vực 区域', 'Mã máy 取样点', 'Vị trí lấy dầu 取油部位', 'Loại dầu 油品', 'Ngày châm dầu 加油时间', 'Ngày kiểm tra 检测时间',
    'Độ nhớt 40°C (mm²/s) 运动粘度', 'Khoảng độ nhớt đạt 粘度达标范围', 'Axit TAN (mgKOH/g) 酸值', 'Nước (%) 水分', 'Điểm chớp cháy (°C) 闪点', 'Kết luận 结论'],
  [20, 14, 26, 26, 14, 14, 16, 16, 14, 11, 14, 12])
  res.addRow(['TBR Luyện su 密炼', 'VD-01', 'Hộp giảm tốc 减速机', 'Dầu hộp số VG220 齿轮油', new Date(Date.UTC(2026, 0, 5)), new Date(Date.UTC(2026, 5, 10)), 221.5, '198-242', 0.12, 0.02, 230, '合格'])
  res.addRow(['PCR Lưu hóa 硫化', 'VD-02', 'Thùng dầu thủy lực 液压油箱', 'Dầu thủy lực VG46 液压油', '', new Date(Date.UTC(2026, 5, 10)), 45.8, '41.4-50.6', 0.08, '', 220, '合格'])
  for (let r = 2; r <= 1000; r++) {
    res.getCell(r, 1).dataValidation = { type: 'list', allowBlank: true, formulae: [list(AREAS)] }
    res.getCell(r, 4).dataValidation = { type: 'list', allowBlank: true, formulae: [list(OILS)] }
    res.getCell(r, 12).dataValidation = { type: 'list', allowBlank: true, formulae: ['"合格,不合格"'] }
  }
  res.getColumn(5).numFmt = 'dd/mm/yyyy'
  res.getColumn(6).numFmt = 'dd/mm/yyyy'

  const plan = wb.addWorksheet('Kế hoạch thay dầu 换油计划')
  head(plan, ['Công đoạn 工序', 'Mã thiết bị 设备名称', 'Bộ phận 大部件', 'Loại 中部件', 'Ngày thay dầu gần nhất 加油时间', 'Chu kỳ 换油周期'], [20, 16, 30, 20, 18, 14])
  plan.addRow(['TBR Luyện su 密炼', 'VD-01', 'Hộp giảm tốc trục chính 主减速机', 'Hộp giảm tốc 减速机', new Date(Date.UTC(2026, 0, 5)), '12 tháng'])
  plan.addRow(['PCR Lưu hóa 硫化', 'VD-02', 'Trạm thủy lực 液压站', 'Thủy lực 液压', new Date(Date.UTC(2026, 2, 1)), '6 tháng'])
  for (let r = 2; r <= 1000; r++) {
    plan.getCell(r, 1).dataValidation = { type: 'list', allowBlank: true, formulae: [list(AREAS)] }
    plan.getCell(r, 4).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Hộp giảm tốc 减速机,Thủy lực 液压,Khác 其他"'] }
    plan.getCell(r, 6).dataValidation = { type: 'list', allowBlank: true, formulae: ['"3 tháng,6 tháng,12 tháng,24 tháng"'] }
  }
  plan.getColumn(5).numFmt = 'dd/mm/yyyy'

  const guide = wb.addWorksheet('Hướng dẫn 说明')
  guide.getColumn(1).width = 120
  for (const line of [
    'Hai dòng mã VD-01, VD-02 là ví dụ, app tự bỏ qua khi nhập. Bạn có thể xoá hoặc ghi đè lên chúng.',
    'Sheet "Kết quả kiểm dầu": mỗi dòng một mẫu dầu. Bắt buộc có Mã máy, Ngày kiểm tra và Độ nhớt.',
    'Loại dầu hoặc Khoảng độ nhớt đạt: điền một trong hai để app biết cấp dầu (VG). Ngày ghi dạng ngày/tháng/năm.',
    'Khu vực: chọn TBR hoặc PCR và công đoạn trong danh sách. Máy chưa có trong app sẽ được tạo mới khi nhập.',
    'Sheet "Kế hoạch thay dầu": mỗi dòng một bộ phận cần thay dầu, app tự tính ngày thay kế tiếp theo chu kỳ.',
    'Không cần điền cả hai sheet: có sheet nào thì app nhập sheet đó. Nhập trong app ở trang Nhập file kiểm dầu.',
    '示例行（VD-01、VD-02）导入时自动跳过。检测结果表每行一个油样，必填设备、检测日期和运动粘度；换油计划表每行一个部件。'
  ]) guide.addRow([line])
  return Buffer.from(await wb.xlsx.writeBuffer())
}
