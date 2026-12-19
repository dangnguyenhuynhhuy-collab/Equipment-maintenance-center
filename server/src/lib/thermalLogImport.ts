import ExcelJS from 'exceljs'
import crypto from 'node:crypto'
import { cellRaw, cellText, clean } from './breakdownImport.js'

/**
 * Reader for the weekly thermal imaging record (热成像检测记录表) used by every section:
 *   sheet 1 概述  – one line per week: scope, high / medium findings
 *   sheet 2 记录表 – one row per week (没有故障) or per finding (equipment, place, temperature, fix ...)
 *   sheet 3 热成像图片 – photos under "图片编号" label rows
 *   optional 年度热成像检测计划 – yearly plan, 计划 / 实际 rows with a mark per week
 * Columns are found by header keywords, so moved columns still work.
 */

export type InspectionRow = {
  week: number
  date: string | null
  status: 'DONE' | 'NOT_DONE'
  scope: string | null
  inspector: string | null
  highCount: number | null
  midCount: number | null
  note: string | null
}

export type FindingRow = {
  key: string
  week: number
  rowNo: number
  equipmentCode: string | null
  equipment: string
  location: string | null
  temperature: number | null
  detectedOn: string | null
  photoBefore: string | null
  suggestion: string | null
  plannedFix: string | null
  doneOn: string | null
  recheckTemp: number | null
  recheckText: string | null
  photoAfter: string | null
  repairNote: string | null
  cause: string | null
}

export type ImageRow = { label: string; ext: '.jpg' | '.png'; mime: string; size: number; hash: string; buffer: Buffer }

export type PlanItemRow = {
  key: string
  department: string | null
  location: string
  part: string
  cycleText: string | null
  cycleWeeks: number | null
  inspector: string | null
  plannedWeeks: number[]
  doneWeeks: number[]
}

export type ThermalLogPreview = {
  fileName: string
  year: number
  areaGuess: string
  inspector: string | null
  inspections: InspectionRow[]
  findings: FindingRow[]
  images: ImageRow[]
  imageWeek: number | null
  plan: PlanItemRow[]
  planMarksFound: boolean
  skippedImages: number
  issues: string[]
}

const norm = (s: string) => clean(s).toLowerCase()
const CODE = /\b([A-Z]{1,3}[0-9]{2,4}[A-Z]?)\b/
const pad = (n: number) => String(n).padStart(2, '0')

function rowTexts(ws: ExcelJS.Worksheet, r: number, maxCol = 80): string[] {
  const row = ws.getRow(r)
  const out: string[] = []
  for (let c = 1; c <= Math.min(maxCol, Math.max(ws.columnCount, 1)); c++) out.push(clean(cellText(row.getCell(c).value)))
  return out
}

function weekOf(text: string): number | null {
  const m = text.match(/第\s*0*(\d{1,2})\s*周/) ?? text.match(/tu[aầ]n\s*0*(\d{1,2})/i) ?? text.match(/^w(?:eek)?\s*0*(\d{1,2})$/i)
  if (!m) return null
  const w = Number(m[1])
  return w >= 1 && w <= 53 ? w : null
}

/** ISO week number of a yyyy-mm-dd date. */
export function isoWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - start.getTime()) / 86400000 + 1) / 7)
}

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const t = new Date(Date.UTC(y, m - 1, d))
  if (t.getUTCMonth() !== m - 1) return null
  return y + '-' + pad(m) + '-' + pad(d)
}

/**
 * Dates come as real dates, 2026-01-02, 02-01-2026, 30./1 or 26/2 (no year).
 * When day and month could be swapped, the reading closest to the stated week wins.
 */
function readDate(raw: unknown, year: number, week: number | null): string | null {
  const v = cellRaw(raw)
  if (v instanceof Date) {
    const iso = v.toISOString().slice(0, 10)
    const [y, m, d] = iso.split('-').map(Number)
    const alt = d <= 12 && d !== m ? validDate(y, d, m) : null
    if (alt && week && Math.abs(isoWeek(alt) - week) < Math.abs(isoWeek(iso) - week)) return alt
    return iso
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10)
  }
  const s = clean(cellText(v))
  if (!s) return null
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]))
  m = s.match(/^(\d{1,2})[-/.]+(\d{1,2})(?:[-/.]+(\d{2,4}))?$/)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  let y = m[3] ? Number(m[3]) : year
  if (y < 100) y += 2000
  const dm = validDate(y, b, a)
  const md = validDate(y, a, b)
  if (dm && md && week) return Math.abs(isoWeek(md) - week) < Math.abs(isoWeek(dm) - week) ? md : dm
  return dm ?? md
}

function temp(raw: unknown): number | null {
  const v = cellRaw(raw)
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const m = clean(cellText(v)).replace(',', '.').match(/^(-?\d+(?:\.\d+)?)\s*(?:°?\s*C|℃)?$/i)
  return m ? Number(m[1]) : null
}

const text = (raw: unknown) => clean(cellText(cellRaw(raw))) || null

function hashKey(parts: unknown[]): string {
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 20)
}

function guessYear(workbook: ExcelJS.Workbook, fileName: string): number {
  const counts = new Map<number, number>()
  const add = (s: string) => {
    for (const m of s.matchAll(/(20[2-3]\d)\s*年?/g)) counts.set(Number(m[1]), (counts.get(Number(m[1])) ?? 0) + 1)
  }
  add(fileName)
  workbook.eachSheet((ws) => {
    for (let r = 1; r <= Math.min(ws.rowCount, 40); r++) add(rowTexts(ws, r, 12).join(' '))
  })
  let best = new Date().getFullYear()
  let n = 0
  for (const [y, c] of counts) if (c > n) { best = y; n = c }
  return best
}

export function guessArea(all: string, fileName: string, department: string | null): string {
  if (department) return department
  const t = all + ' ' + fileName
  if (/锅炉|lò hơi|boiler/i.test(t)) return 'Lò hơi 锅炉房'
  if (/堆垛机|RGV|分拣|仓库|kho/i.test(t)) return 'Thiết bị kho 仓库设备'
  const m = fileName.match(/thi[eế]t\s*b[iị]\s*(\d)/i) ?? t.match(/设备([一二三四五六])科/)
  if (m) {
    const n = /\d/.test(m[1]) ? Number(m[1]) : '一二三四五六'.indexOf(m[1]) + 1
    return 'Thiết bị ' + n + ' 设备' + '一二三四五六'[n - 1] + '科'
  }
  return 'Khu vực chưa đặt tên'
}

/* ------------------------------- sheet 1: 概述 ------------------------------- */

function readSummary(ws: ExcelJS.Worksheet, year: number, out: Map<number, InspectionRow>): string | null {
  let inspector: string | null = null
  for (let r = 1; r <= ws.rowCount; r++) {
    const line = rowTexts(ws, r, 12).filter(Boolean).join(' ')
    if (!line) continue
    const who = line.match(/记录人\s*[:：]\s*([^\s:：]{2,12})/)
    if (who && !inspector) inspector = who[1]
    const m = line.match(/第\s*0*(\d{1,2})\s*周\s*(?:检测|检查)?范围\s*[:：]?\s*(.*)$/)
    if (!m) continue
    const week = Number(m[1])
    if (week < 1 || week > 53) continue
    const body = clean(m[2])
    const notDone = /未检测|停产|không kiểm/i.test(body)
    const high = body.match(/高\s*”?\s*(\d+)\s*项/)
    const mid = body.match(/中\s*”?\s*(\d+)\s*项/)
    const scope = clean(body.replace(/[，,]?\s*(?:控制柜异常|发现问题).*$/, '')) || null
    const prev = out.get(week)
    out.set(week, {
      week,
      date: prev?.date ?? null,
      status: notDone ? 'NOT_DONE' : prev?.status ?? 'DONE',
      scope: scope ?? prev?.scope ?? null,
      inspector: inspector ?? prev?.inspector ?? null,
      highCount: high ? Number(high[1]) : prev?.highCount ?? null,
      midCount: mid ? Number(mid[1]) : prev?.midCount ?? null,
      note: notDone ? body : prev?.note ?? null
    })
  }
  void year
  return inspector
}

/* ------------------------------ sheet 2: 记录表 ------------------------------ */

type Cols = Partial<Record<'week' | 'equipment' | 'location' | 'date' | 'temp' | 'photoBefore' | 'suggestion' | 'planned' | 'done' | 'recheck' | 'photoAfter' | 'repair' | 'cause', number>>

function findLogHeader(ws: ExcelJS.Worksheet): { row: number; cols: Cols } | null {
  for (let r = 1; r <= Math.min(ws.rowCount, 20); r++) {
    const cells = rowTexts(ws, r, 30).map(norm)
    if (!cells.some((c) => c.includes('周次') || c.startsWith('tuần'))) continue
    const cols: Cols = {}
    cells.forEach((c, i) => {
      const col = i + 1
      if (c.includes('周次')) cols.week = col
      else if (c.includes('设备名称')) cols.equipment = col
      else if (c.includes('故障位置')) cols.location = col
      else if (c.includes('检测时间')) cols.date = col
      else if (c.includes('检测温度')) cols.temp = col
      else if (c.includes('图片编号') && c.includes('前')) cols.photoBefore = col
      else if (c.includes('整改建议')) cols.suggestion = col
      else if (c.includes('计划整改')) cols.planned = col
      else if (c.includes('实际完成')) cols.done = col
      else if (c.includes('复查温度')) cols.recheck = col
      else if (c.includes('图片编号') && c.includes('后')) cols.photoAfter = col
      else if (c.includes('维修过程')) cols.repair = col
      else if (c.includes('故障原因')) cols.cause = col
    })
    if (cols.week && cols.equipment) return { row: r, cols }
  }
  return null
}

function readLog(ws: ExcelJS.Worksheet, year: number, area: string, inspector: string | null, inspections: Map<number, InspectionRow>, findings: FindingRow[], issues: string[]): boolean {
  const head = findLogHeader(ws)
  if (!head) return false
  let everyWeek = false
  const { cols } = head
  if (!inspector) {
    for (let r = 1; r < head.row; r++) {
      const who = rowTexts(ws, r, 12).join(' ').match(/记录人\s*[:：]\s*([^\s:：]{2,12})/)
      if (who) { inspector = who[1]; break }
    }
  }
  const get = (row: ExcelJS.Row, col?: number) => (col ? row.getCell(col).value : null)
  for (let r = head.row + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const week = weekOf(clean(cellText(get(row, cols.week))))
    if (!week) continue
    const equipment = text(get(row, cols.equipment)) ?? ''
    const location = text(get(row, cols.location))
    const date = readDate(get(row, cols.date), year, week)
    const t = temp(get(row, cols.temp))
    const ins = inspections.get(week)
    const base: InspectionRow = ins ?? { week, date: null, status: 'DONE', scope: null, inspector, highCount: null, midCount: null, note: null }
    if (/未检测|停产/.test(equipment + (location ?? ''))) {
      inspections.set(week, { ...base, status: 'NOT_DONE', note: base.note ?? equipment })
      continue
    }
    if (!equipment && !location && !date && t === null) continue // week not reached yet
    if (!base.date && date) base.date = date
    if (!base.inspector) base.inspector = inspector
    inspections.set(week, base)
    if (/^没有故障$|^không có lỗi$|^bình thường$/i.test(equipment)) { everyWeek = true; continue }
    if (/^有故障$/.test(equipment) && !location) continue
    const name = /^有故障$/.test(equipment) ? location ?? '' : equipment
    const place = /^有故障$/.test(equipment) ? null : location
    const code = (name + ' ' + (place ?? '')).match(CODE)?.[1] ?? null
    const recheckRaw = get(row, cols.recheck)
    const doneRaw = get(row, cols.done)
    const doneOn = readDate(doneRaw, year, null)
    const finding: FindingRow = {
      key: hashKey([area, year, week, name, place, t, date]),
      week,
      rowNo: r,
      equipmentCode: code,
      equipment: name,
      location: place,
      temperature: t ?? temp(name.match(/(\d+(?:\.\d+)?)\s*°?\s*C/i)?.[1] ?? null),
      detectedOn: date,
      photoBefore: text(get(row, cols.photoBefore)),
      suggestion: text(get(row, cols.suggestion)),
      plannedFix: text(get(row, cols.planned)),
      doneOn,
      recheckTemp: temp(recheckRaw),
      recheckText: temp(recheckRaw) === null ? text(recheckRaw) : null,
      photoAfter: text(get(row, cols.photoAfter)),
      repairNote: [text(get(row, cols.repair)), !doneOn ? text(doneRaw) : null].filter(Boolean).join(' · ') || null,
      cause: text(get(row, cols.cause))
    }
    if (!date) issues.push('Dòng ' + r + ', tuần ' + week + ': không đọc được ngày phát hiện / 未识别检测日期')
    findings.push(finding)
  }
  return everyWeek
}

/* ---------------------------- sheet 3: 热成像图片 ---------------------------- */

function readImages(workbook: ExcelJS.Workbook, ws: ExcelJS.Worksheet, images: ImageRow[]): number {
  const labelRows: Array<{ row: number; labels: Map<number, string> }> = []
  for (let r = 1; r <= ws.rowCount; r++) {
    const cells = rowTexts(ws, r, 40)
    if (!cells.some((c) => c.includes('图片编号'))) continue
    const labels = new Map<number, string>()
    cells.forEach((c, i) => { if (c && !c.includes('图片编号') && c.length <= 20) labels.set(i + 1, c) })
    labelRows.push({ row: r, labels })
  }
  let skipped = 0
  const seen = new Set<string>()
  for (const img of ws.getImages()) {
    const media = workbook.getImage(Number(img.imageId)) as { buffer?: Buffer | ArrayBuffer; extension?: string } | undefined
    if (!media?.buffer) { skipped++; continue }
    const buffer = Buffer.isBuffer(media.buffer) ? media.buffer : Buffer.from(media.buffer as ArrayBuffer)
    const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    if (!isJpg && !isPng) { skipped++; continue }
    const hash = crypto.createHash('sha1').update(buffer).digest('hex')
    if (seen.has(hash)) continue
    seen.add(hash)
    const tl = img.range.tl as { nativeRow?: number; nativeCol?: number; row?: number; col?: number }
    const br = (img.range as { br?: { nativeRow?: number; nativeCol?: number; row?: number; col?: number } }).br
    const row = (tl.nativeRow ?? Math.floor(tl.row ?? 0)) + 1
    const c1 = (tl.nativeCol ?? Math.floor(tl.col ?? 0)) + 1
    const c2 = br ? (br.nativeCol ?? Math.floor(br.col ?? 0)) + 1 : c1
    let label: string | null = null
    const above = labelRows.filter((l) => l.row <= row).pop()
    if (above) {
      for (let c = c1; c <= Math.max(c1, c2 - (c2 > c1 ? 1 : 0)) && !label; c++) label = above.labels.get(c) ?? null
      if (!label) label = above.labels.get(c1 - 1) ?? null
    }
    images.push({ label: label ?? 'Ảnh ' + (images.length + 1), ext: isJpg ? '.jpg' : '.png', mime: isJpg ? 'image/jpeg' : 'image/png', size: buffer.length, hash, buffer })
  }
  return skipped
}

/* ------------------------------ yearly plan sheet ------------------------------ */

function marked(cell: ExcelJS.Cell): boolean {
  if (clean(cellText(cell.value))) return true
  const fill = cell.fill as { type?: string; pattern?: string; fgColor?: { argb?: string; theme?: number } } | undefined
  if (!fill || fill.type !== 'pattern' || !fill.pattern || fill.pattern === 'none') return false
  const argb = fill.fgColor?.argb?.toUpperCase()
  if (argb && /^(FF)?FFFFFF$/.test(argb)) return false
  return Boolean(argb || fill.fgColor?.theme !== undefined)
}

function readPlan(ws: ExcelJS.Worksheet, year: number, plan: PlanItemRow[]): { department: string | null; marks: boolean } {
  let headRow = 0
  let cols: Partial<Record<'dept' | 'location' | 'part' | 'cycle' | 'who' | 'kind', number>> = {}
  for (let r = 1; r <= Math.min(ws.rowCount, 25) && !headRow; r++) {
    const cells = rowTexts(ws, r, 20).map(norm)
    if (!cells.some((c) => c.includes('检测部位'))) continue
    headRow = r
    cells.forEach((c, i) => {
      if (c.includes('科室')) cols.dept = i + 1
      else if (c.includes('位置名称')) cols.location = i + 1
      else if (c.includes('检测部位')) cols.part = i + 1
      else if (c.includes('检查周期') || c.includes('检测周期')) cols.cycle = i + 1
      else if (c.includes('检查人') || c.includes('检测人')) cols.who = i + 1
      else if (c === '计划  ( kế hoạch )' || c.startsWith('计划')) cols.kind = cols.kind ?? i + 1
    })
  }
  if (!headRow || !cols.part) return { department: null, marks: false }
  // week columns: "1 周", "10周" in the header row or the row under it
  const weekCol = new Map<number, number>()
  for (const r of [headRow, headRow + 1]) {
    rowTexts(ws, r, 120).forEach((c, i) => {
      const m = c.match(/^(\d{1,2})\s*周$/)
      if (m) weekCol.set(Number(m[1]), i + 1)
    })
  }
  let dept: string | null = null
  let location = ''
  let cycle: string | null = null
  let who: string | null = null
  let firstDept: string | null = null
  let current: PlanItemRow | null = null
  let marks = false
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const g = (c?: number) => (c ? text(row.getCell(c).value) : null)
    if (g(cols.dept)) { dept = g(cols.dept); firstDept = firstDept ?? dept }
    if (g(cols.location)) location = g(cols.location)!
    if (g(cols.cycle)) cycle = g(cols.cycle)
    if (g(cols.who)) who = g(cols.who)
    const part = g(cols.part)
    const kindText = rowTexts(ws, r, 20).find((c) => /计划|实际|kế hoạch|thực tế/i.test(c)) ?? ''
    const isActual = /实际|thực tế/i.test(kindText)
    if (part) {
      const cw = cycle?.match(/(\d+)\s*周/)
      current = {
        key: hashKey([year, dept, location, part]),
        department: dept, location, part, cycleText: cycle,
        cycleWeeks: cw ? Number(cw[1]) : null, inspector: who, plannedWeeks: [], doneWeeks: []
      }
      plan.push(current)
    }
    if (!current || (!part && !kindText)) continue
    for (const [w, c] of weekCol) {
      if (!marked(row.getCell(c))) continue
      marks = true
      ;(isActual ? current.doneWeeks : current.plannedWeeks).push(w)
    }
  }
  return { department: firstDept, marks }
}

export async function parseThermalLogWorkbook(buffer: Buffer, opts: { fileName: string }): Promise<ThermalLogPreview> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
  const year = guessYear(workbook, opts.fileName)
  const issues: string[] = []
  const inspections = new Map<number, InspectionRow>()
  const findings: FindingRow[] = []
  const images: ImageRow[] = []
  const plan: PlanItemRow[] = []
  let inspector: string | null = null
  let department: string | null = null
  let planMarksFound = false
  let skippedImages = 0
  let imageSheet: ExcelJS.Worksheet | null = null
  let logSheet: ExcelJS.Worksheet | null = null
  let all = ''

  workbook.eachSheet((ws) => {
    const head = Array.from({ length: Math.min(ws.rowCount, 6) }, (_, i) => rowTexts(ws, i + 1, 20).join(' ')).join(' ')
    all += ' ' + head
    if (/年度.*(计划|检测计划)/.test(ws.name + head) && /检测部位/.test(Array.from({ length: Math.min(ws.rowCount, 25) }, (_, i) => rowTexts(ws, i + 1, 20).join(' ')).join(' '))) {
      const p = readPlan(ws, year, plan)
      department = p.department
      planMarksFound = p.marks
    } else if (/记录表-1|概述/.test(ws.name + head)) {
      inspector = readSummary(ws, year, inspections) ?? inspector
      for (const i of inspections.values()) all += ' ' + (i.scope ?? '')
    } else if (/图片/.test(ws.name) || /记录表-3/.test(head)) {
      imageSheet = ws
    } else if (findLogHeader(ws)) {
      logSheet = ws
    }
  })
  const area = guessArea(all, opts.fileName, department)
  const everyWeek = logSheet ? readLog(logSheet, year, area, inspector, inspections, findings, issues) : false
  // when the log has a row for every week, a week with a summary line but no date there has not been checked yet
  if (everyWeek) {
    for (const [w, i] of inspections) if (i.status === 'DONE' && !i.date && !findings.some((f) => f.week === w)) inspections.delete(w)
  }
  if (imageSheet) skippedImages = readImages(workbook, imageSheet, images)

  const list = [...inspections.values()].sort((a, b) => a.week - b.week)
  for (const i of list) {
    const counted = findings.filter((f) => f.week === i.week).length
    if (i.highCount !== null && i.midCount !== null && counted !== i.highCount + i.midCount && (counted || i.highCount + i.midCount)) {
      issues.push('Tuần ' + i.week + ': phần tổng quan ghi ' + (i.highCount + i.midCount) + ' lỗi, bảng ghi chép có ' + counted + ' / 概述与记录表问题数不一致')
    }
  }
  const dated = list.filter((i) => i.date || findings.some((f) => f.week === i.week))
  const fileWeek = opts.fileName.match(/第\s*0*(\d{1,2})\s*周/)?.[1] ?? opts.fileName.match(/tu[aầ]n[\s_-]*0*(\d{1,2})/i)?.[1]
  const imageWeek = images.length ? (fileWeek && inspections.has(Number(fileWeek)) ? Number(fileWeek) : dated.length ? dated[dated.length - 1].week : null) : null
  if (skippedImages) issues.push(skippedImages + ' ảnh không phải JPG/PNG nên không nhập / ' + skippedImages + ' 张图片非 JPG/PNG，未导入')
  if (!list.length && !plan.length) issues.push('Không tìm thấy sheet 概述 / 记录表 / 年度计划 theo mẫu / 未找到对应工作表')

  return { fileName: opts.fileName, year, areaGuess: area, inspector, inspections: list, findings, images, imageWeek, plan, planMarksFound, skippedImages, issues }
}
