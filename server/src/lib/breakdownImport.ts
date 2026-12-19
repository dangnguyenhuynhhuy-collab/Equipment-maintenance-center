import crypto from 'node:crypto'
import ExcelJS from 'exceljs'

/**
 * Breakdown log import / 故障记录批量导入.
 *
 * Reads the monthly MTTR/MTBF workbook kept by each maintenance section
 * (one sheet per section). Every sheet holds a log table whose header row
 * carries a date column, the machine, the failure, the repair, the start
 * and end time. The column order differs between sections, so the columns
 * are located by their header text, never by position.
 *
 * Dates typed as dd/mm in a sheet often end up stored as real dates with
 * day and month swapped (1 Oct becomes 10 Jan) while days above 12 stay as
 * text. The month of the report is therefore used to put every date back
 * in that month.
 */

export type ImportRow = {
  sheet: string
  rowNo: number
  section: string
  date: string
  startedAt: string
  endedAt: string | null
  minutes: number | null
  assetCode: string | null
  assetName: string | null
  location: string | null
  causeVi: string
  causeZh: string | null
  actionVi: string | null
  actionZh: string | null
  note: string | null
  importKey: string
  issues: string[]
}

export type RuntimeRow = {
  month: string
  section: string
  runtimeHours: number
  reportedCount: number | null
  reportedMinutes: number | null
}

export type ImportPreview = {
  month: string
  sheets: { name: string; rows: number; skipped: number; headerFound: boolean }[]
  rows: ImportRow[]
  runtime: RuntimeRow[]
}

type ColumnMap = {
  date?: number
  name?: number
  location?: number
  fault?: number
  action?: number
  start?: number
  end?: number
  minutes?: number
  note?: number
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/
const CODE = /^[A-Za-z]{1,4}\d{3,5}[A-Za-z]?$/

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    if ('result' in v) return cellText(v.result)
    if ('richText' in v && Array.isArray(v.richText)) return (v.richText as { text: string }[]).map((t) => t.text).join('')
    if ('text' in v) return String(v.text)
    if ('error' in v) return ''
    return ''
  }
  return String(value)
}

export function cellRaw(value: unknown): unknown {
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const v = value as Record<string, unknown>
    if ('result' in v) return v.result
    if ('richText' in v || 'text' in v) return cellText(value)
    if ('error' in v) return null
  }
  return value
}

export const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

/** "塑料齿轮缠胶 Su quấn nhông nhựa" -> { zh: "塑料齿轮缠胶", vi: "Su quấn nhông nhựa" } */
export function splitBilingual(text: string): { vi: string; zh: string | null } {
  const t = clean(text)
  if (!t) return { vi: '', zh: null }
  let last = -1
  for (let i = 0; i < t.length; i++) if (CJK.test(t[i])) last = i
  if (last < 0) return { vi: t, zh: null }
  let cut = last + 1
  while (cut < t.length && !/\s/.test(t[cut])) cut++
  const zh = t.slice(0, cut).trim()
  const vi = t.slice(cut).trim().replace(/^[“"]+|[”"]+$/g, '').trim()
  return { vi: vi || zh, zh }
}

function mapHeader(cells: string[]): ColumnMap | null {
  const map: ColumnMap = {}
  cells.forEach((raw, i) => {
    const h = clean(raw)
    if (!h) return
    const l = h.toLowerCase()
    if (map.date === undefined && (h.includes('日期') || l.includes('ngày tháng'))) map.date = i
    else if (map.name === undefined && (h.includes('设备名称') || l.includes('tên thiết bị'))) map.name = i
    else if (map.location === undefined && (h.includes('故障部位') || l.includes('vị trí sự cố'))) map.location = i
    else if (map.start === undefined && (h.includes('开始时间') || l.includes('thời gian bắt đầu'))) map.start = i
    else if (map.end === undefined && (h.includes('结束时间') || l.includes('thời gian kết thúc'))) map.end = i
    else if (map.action === undefined && (h.includes('维修方法') || h.includes('解决措施') || l.includes('phương pháp') || l.includes('biện pháp'))) map.action = i
    else if (map.minutes === undefined && (h.includes('总时间') || h.includes('故障时间') || l.includes('tổng time'))) map.minutes = i
    else if (map.fault === undefined && (h.includes('故障描述') || l.includes('mô tả sự cố') || /^故障\s*sự cố/i.test(h))) map.fault = i
    else if (map.note === undefined && l.includes('ghi chú')) map.note = i
  })
  return map.date !== undefined && map.start !== undefined ? map : null
}

/** Date of the row, put back in the month of the report. */
function normalizeDate(raw: unknown, month: string): { date: string | null; issue?: string } {
  const [ty, tm] = month.split('-').map(Number)
  const fix = (y: number, m: number, d: number) => {
    if (m === tm) return { y, m, d }
    if (d === tm && m >= 1 && m <= 12) return { y, m: tm, d: m }
    return null
  }
  let parts: { y: number; m: number; d: number } | null = null
  let issue: string | undefined
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getUTCFullYear()
    const m = raw.getUTCMonth() + 1
    const d = raw.getUTCDate()
    parts = fix(y, m, d)
    if (!parts) {
      parts = { y, m, d }
      issue = 'Ngày không thuộc tháng ' + tm + ' / 日期不在 ' + tm + ' 月'
    }
  } else if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    return normalizeDate(new Date(Math.round((raw - 25569) * 86400000)), month)
  } else {
    const s = clean(cellText(raw))
    let mt = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
    if (mt) {
      parts = { y: Number(mt[3]), m: Number(mt[2]), d: Number(mt[1]) }
      if (parts.m !== tm) issue = 'Ngày không thuộc tháng ' + tm + ' / 日期不在 ' + tm + ' 月'
    } else if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
      return normalizeDate(new Date(Date.UTC(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3]))), month)
    } else {
      return { date: null }
    }
  }
  if (!parts) return { date: null }
  const check = new Date(Date.UTC(parts.y, parts.m - 1, parts.d))
  if (check.getUTCMonth() !== parts.m - 1) return { date: null }
  const date = parts.y + '-' + String(parts.m).padStart(2, '0') + '-' + String(parts.d).padStart(2, '0')
  if (parts.y !== ty && !issue) issue = 'Năm khác ' + ty + ' / 年份不是 ' + ty
  return { date, issue }
}

/** Minutes after midnight of a time cell. */
function timeMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.getUTCHours() * 60 + raw.getUTCMinutes() + Math.round(raw.getUTCSeconds() / 60)
  if (typeof raw === 'number') {
    const frac = raw - Math.floor(raw)
    return Math.round(frac * 1440) % 1440
  }
  const s = clean(cellText(raw))
  const mt = s.match(/^(\d{1,2})[:h](\d{2})(?::(\d{2}))?/)
  if (!mt) return null
  const h = Number(mt[1])
  const m = Number(mt[2])
  if (h > 23 || m > 59) return null
  return h * 60 + m
}

export function toNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const s = clean(cellText(raw)).replace(',', '.')
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Local date + minutes -> ISO instant, tzOffset as given by Date#getTimezoneOffset (Vietnam = -420). */
function isoAt(date: string, minutes: number, tzOffset: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 0, minutes) + tzOffset * 60000).toISOString()
}

function guessMonth(workbook: ExcelJS.Workbook): string | null {
  const counts = new Map<string, number>()
  workbook.eachSheet((ws) => {
    ws.eachRow((row) => {
      for (const v of (row.values as unknown[]) || []) {
        const s = clean(cellText(cellRaw(v)))
        const mt = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
        if (mt && Number(mt[1]) > 12) {
          const key = mt[3] + '-' + mt[2].padStart(2, '0')
          counts.set(key, (counts.get(key) || 0) + 1)
        }
      }
    })
  })
  let best: string | null = null
  let n = 0
  for (const [k, c] of counts) if (c > n) { best = k; n = c }
  return best
}

/**
 * Planned running time per section and month, from the summary sheet
 * (columns 故障次数 / 故障时间 / 开机时间 under each section name).
 * MTBF of the sections = planned running hours / number of breakdowns.
 */
function parseRuntime(workbook: ExcelJS.Workbook, sections: Set<string>): RuntimeRow[] {
  const out: RuntimeRow[] = []
  workbook.eachSheet((ws) => {
    if (sections.has(clean(ws.name))) return
    let year: number | null = null
    let sectionCols: { col: number; name: string }[] = []
    let groups: { section: string; count?: number; minutes?: number; runtime?: number }[] = []
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells = ((row.values as unknown[]) || []).map((v) => cellRaw(v))
      const texts = cells.map((c) => clean(cellText(c)))
      if (!sectionCols.length) {
        const found = texts.map((t, col) => ({ col, name: t })).filter((x) => sections.has(x.name))
        if (found.length) {
          sectionCols = found
          const y = texts.map((t) => t.match(/^(\d{4})\s*年$/)).find(Boolean)
          if (y) year = Number(y[1])
        }
        return
      }
      if (!groups.length) {
        if (!texts.some((t) => t.includes('开机时间'))) return
        const owner = (col: number) => {
          let best: string | null = null
          for (const sc of sectionCols) if (sc.col <= col) best = sc.name
          return best
        }
        const byName = new Map<string, { section: string; count?: number; minutes?: number; runtime?: number }>()
        texts.forEach((t, col) => {
          const name = owner(col)
          if (!name) return
          const g = byName.get(name) ?? { section: name }
          if (t.includes('开机时间') && g.runtime === undefined) g.runtime = col
          else if (t.includes('故障次数') && g.count === undefined) g.count = col
          else if (t.includes('故障时间') && g.minutes === undefined) g.minutes = col
          byName.set(name, g)
        })
        groups = [...byName.values()].filter((g) => g.runtime !== undefined)
        return
      }
      const label = texts.find((t) => /^\d{1,2}\s*月份?$/.test(t))
      if (!label || !year) return
      const mm = Number(label.match(/\d+/)![0])
      if (mm < 1 || mm > 12) return
      const month = year + '-' + String(mm).padStart(2, '0')
      for (const g of groups) {
        const runtimeMin = toNumber(cells[g.runtime!])
        if (!runtimeMin || runtimeMin <= 0) continue
        out.push({
          month,
          section: g.section,
          runtimeHours: Math.round((runtimeMin / 60) * 100) / 100,
          reportedCount: g.count === undefined ? null : toNumber(cells[g.count]),
          reportedMinutes: g.minutes === undefined ? null : toNumber(cells[g.minutes])
        })
      }
    })
  })
  return out
}

export async function parseBreakdownWorkbook(buffer: Buffer, opts: { month?: string; tzOffset: number }): Promise<ImportPreview> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
  const month = opts.month || guessMonth(workbook) || new Date().toISOString().slice(0, 7)
  const sheets: ImportPreview['sheets'] = []
  const rows: ImportRow[] = []
  const seen = new Set<string>()

  workbook.eachSheet((ws) => {
    const sheetName = clean(ws.name)
    let map: ColumnMap | null = null
    let count = 0
    let skipped = 0
    ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
      const values = (row.values as unknown[]) || []
      const cells = values.map((v) => cellRaw(v))
      if (!map) {
        map = mapHeader(cells.map((c) => cellText(c)))
        return
      }
      const m = map as ColumnMap
      const at = (i?: number) => (i === undefined ? null : cells[i])
      const txt = (i?: number) => clean(cellText(at(i)))

      const startMin = timeMinutes(at(m.start))
      const rawDate = at(m.date)
      if (startMin === null || rawDate === null || rawDate === undefined || txt(m.date) === '') {
        if (txt(m.date) || txt(m.name) || txt(m.fault)) skipped++
        return
      }
      const nameText = txt(m.name)
      const locText = txt(m.location)
      let assetCode: string | null = null
      let assetName: string | null = nameText || null
      let location: string | null = locText || null
      if (CODE.test(nameText)) {
        assetCode = nameText.toUpperCase()
        assetName = null
      } else if (CODE.test(locText)) {
        assetCode = locText.toUpperCase()
        location = null
      }
      if (!assetCode && !assetName) { skipped++; return }

      const issues: string[] = []
      const nd = normalizeDate(rawDate, month)
      if (!nd.date) { skipped++; return }
      if (nd.issue) issues.push(nd.issue)

      // without a repair column the "location" column holds the failure and the description holds the repair
      let causeText = txt(m.fault)
      let actionText = txt(m.action)
      if (m.action === undefined) {
        actionText = causeText
        causeText = location ?? ''
        location = null
      }
      if (!causeText) causeText = actionText || 'Không ghi nguyên nhân'
      const cause = splitBilingual(causeText)
      const action = actionText ? splitBilingual(actionText) : { vi: '', zh: null }

      const endMin = timeMinutes(at(m.end))
      const reported = toNumber(at(m.minutes))
      // the minutes written in the sheet are what the section reports, so they win over start/end
      let fromTimes: number | null = null
      if (endMin !== null) {
        fromTimes = endMin - startMin
        if (fromTimes < 0) fromTimes += 1440
      }
      const duration = reported !== null && reported >= 0 ? Math.round(reported) : fromTimes
      if (fromTimes !== null && reported !== null && Math.abs(fromTimes - reported) > 1) {
        issues.push('Giờ bắt đầu/kết thúc cho ' + fromTimes + ' phút, file ghi ' + reported + ' phút; app lấy ' + Math.round(reported) + ' phút / 起止时间为 ' + fromTimes + ' 分钟，文件记 ' + reported + ' 分钟')
      }
      const startedAt = isoAt(nd.date, startMin, opts.tzOffset)
      const endedAt = duration === null ? null : isoAt(nd.date, startMin + duration, opts.tzOffset)
      if (Date.parse(startedAt) > Date.now()) issues.push('Thời điểm ở tương lai / 时间晚于现在')

      const keySrc = [sheetName, nd.date, startMin, assetCode ?? assetName, duration ?? '', cause.vi].join('|')
      const importKey = crypto.createHash('sha1').update(keySrc).digest('hex').slice(0, 24)
      if (seen.has(importKey)) issues.push('Trùng một dòng khác trong file / 与文件中另一行重复')
      seen.add(importKey)

      const noteText = txt(m.note)
      rows.push({
        sheet: sheetName,
        rowNo,
        section: sheetName,
        date: nd.date,
        startedAt,
        endedAt,
        minutes: duration,
        assetCode,
        assetName,
        location,
        causeVi: cause.vi.slice(0, 500),
        causeZh: cause.zh ? cause.zh.slice(0, 500) : null,
        actionVi: action.vi ? action.vi.slice(0, 500) : null,
        actionZh: action.zh ? action.zh.slice(0, 500) : null,
        note: noteText && noteText !== String(reported) ? noteText.slice(0, 300) : null,
        importKey,
        issues
      })
      count++
    })
    sheets.push({ name: sheetName, rows: count, skipped, headerFound: map !== null })
  })
  const sections = new Set(sheets.filter((x) => x.headerFound).map((x) => x.name))
  const runtime = parseRuntime(workbook, sections)
  return { month, sheets, rows, runtime }
}
