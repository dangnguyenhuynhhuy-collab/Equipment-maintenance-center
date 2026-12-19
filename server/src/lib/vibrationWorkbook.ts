import crypto from 'node:crypto'
import ExcelJS from 'exceljs'

/**
 * Reader for the monthly vibration workbook (振动检测记录).
 *
 * Every sheet whose row 4 starts with "设备名称" is a data sheet:
 *   column A   machine name with its code (one letter + 4 digits, e.g. X1234) on the first row of a block
 *   "位置…"    the last header cell containing 位置 is the position column used
 *   dates      the date headers right after that position column, one column per month
 * One inspection position is 3 consecutive rows (H, V, A) with the same name.
 * A row inside a block holding dates instead of a position gives that machine's own measuring dates.
 *
 * Real machine codes never leave this module: callers get hashed keys only.
 */

export type VibIssue = { type: string; where: string; detail: string }

export type VibReading = { date: string; h: number | null; v: number | null; a: number | null; max: number; source: string }

export type VibGroup = {
  sheet: string
  sourceKey: string
  machineKey: string
  machineNameZh: string
  position: string
  component: string
  readings: VibReading[]
}

const CODE = /(?<![A-Z0-9])([A-Z]\d{4})(?!\d)/
const DAY_MS = 86400000
const EXCEL_EPOCH = Date.UTC(1899, 11, 30)

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return (v as { result: unknown }).result
    if ('richText' in v) return (v as { richText: { text: string }[] }).richText.map((r) => r.text).join('')
    if ('text' in v) return (v as { text: unknown }).text
  }
  return v
}

type Ymd = { y: number; m: number; d: number }

function toYmd(v: unknown): Ymd | null {
  if (v instanceof Date) return { y: v.getUTCFullYear(), m: v.getUTCMonth() + 1, d: v.getUTCDate() }
  if (typeof v === 'number' && v > 40000 && v < 80000) {
    const d = new Date(EXCEL_EPOCH + Math.floor(v) * DAY_MS)
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }
  }
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/)
    if (m) return { y: Number(m[3]), m: Number(m[2]), d: Number(m[1]) }
    const iso = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (iso) return { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) }
  }
  return null
}

const isoOf = (x: Ymd) => x.y + '-' + String(x.m).padStart(2, '0') + '-' + String(x.d).padStart(2, '0')
const isDateLike = (v: unknown) => v instanceof Date || (typeof v === 'number' && v > 40000 && v < 80000)

/** Keeps the date when its month is the expected one, else tries day/month swapped. */
function fixMonth(x: Ymd | null, expected: { y: number; m: number } | null, where: string, issues: VibIssue[]): Ymd | null {
  if (!x || !expected) return x
  if (x.m === expected.m && x.y === expected.y) return x
  if (x.d <= 12 && x.d === expected.m && x.y === expected.y) {
    const s = { y: x.y, m: x.d, d: x.m }
    issues.push({ type: 'DATE_DAY_MONTH_SWAPPED', where, detail: isoOf(x) + ' -> ' + isoOf(s) })
    return s
  }
  issues.push({ type: 'DATE_OUT_OF_SEQUENCE', where, detail: isoOf(x) + ' không đúng tháng mong đợi ' + expected.y + '-' + String(expected.m).padStart(2, '0') })
  return x
}

const COMPONENTS: [string, RegExp][] = [
  ['HYDRAULIC', /hydraul|液压/i],
  ['GEARBOX', /gear|reducer|减速/i],
  ['BEARING', /bearing|轴承/i],
  ['MOTOR', /motor|电机/i]
]

export function componentOf(text: string): string {
  for (const [code, rx] of COMPONENTS) if (rx.test(text)) return code
  return 'OTHER'
}

function directionOf(text: string, idx: number): string {
  if (/水平/.test(text)) return 'H'
  if (/竖直|垂直/.test(text)) return 'V'
  if (/轴向/.test(text)) return 'A'
  return ['H', 'V', 'A'][idx] ?? String(idx + 1)
}

export function basePosition(text: string): string {
  let t = text.replace(/\s*[HVA]?\s*(水平|竖直|垂直|轴)向?方?向?\s*$/, '')
  t = t.replace(/[一-鿿]+\s*$/, '')
  t = t.replace(/\s+[HVA]\s*$/, '')
  return t.replace(/\s+/g, ' ').replace(/^[ -]+|[ -]+$/g, '')
}

const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32)
export const machineKeyOf = (machine: string) => hash('vib-machine|' + machine)
const sourceKeyOf = (machine: string, base: string, n: number) => hash('vib-point|' + machine + '|' + base + '|' + n)

const colLetter = (c: number): string => {
  let s = ''
  while (c > 0) {
    const r = (c - 1) % 26
    s = String.fromCharCode(65 + r) + s
    c = Math.floor((c - 1) / 26)
  }
  return s
}

export async function parseVibrationWorkbook(buffer: Buffer, fileName: string) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const issues: VibIssue[] = []
  const groups: VibGroup[] = []
  const sheets: string[] = []

  for (const ws of wb.worksheets) {
    const head = ws.getRow(4)
    const a4 = String(cellValue(head.getCell(1).value) ?? '')
    if (!a4.includes('设备名称')) continue
    // last header cell with 位置 = position column of the newest block
    let posCol = 0
    for (let c = 1; c <= ws.columnCount; c++) {
      const v = cellValue(head.getCell(c).value)
      if (typeof v === 'string' && v.includes('位置')) posCol = c
    }
    if (!posCol) continue
    const dateCols: number[] = []
    for (let c = posCol + 1; c <= ws.columnCount; c++) {
      const v = cellValue(head.getCell(c).value)
      if (toYmd(v)) dateCols.push(c)
      else break
    }
    if (!dateCols.length) continue
    sheets.push(ws.name)
    const where = (cell: string) => fileName + ' / sheet ' + ws.name + ' / ' + cell

    // header dates, checked month by month
    const headDates: (Ymd | null)[] = []
    dateCols.forEach((c, i) => {
      const raw = toYmd(cellValue(head.getCell(c).value))
      const prev = headDates[i - 1]
      const expected = prev ? (prev.m === 12 ? { y: prev.y + 1, m: 1 } : { y: prev.y, m: prev.m + 1 }) : null
      headDates.push(fixMonth(raw, expected, where('tiêu đề cột ' + colLetter(c)), issues))
    })

    type Block = { machine: string; name: string; rows: { r: number; pos: string; vals: unknown[] }[]; dates: unknown[] | null }
    const blocks: Block[] = []
    let cur: Block | null = null
    for (let r = 5; r <= ws.rowCount; r++) {
      const row = ws.getRow(r)
      const aCell = row.getCell(1)
      // a merged machine cell repeats its value on every row: only its first cell opens a block
      const isSlave = aCell.isMerged && aCell.master.address !== aCell.address
      const a = isSlave ? null : cellValue(aCell.value)
      if (typeof a === 'string') {
        const m = a.toUpperCase().match(CODE)
        if (m) {
          cur = { machine: m[1], name: a.replace(/[A-Z]\d{4}/gi, '').trim(), rows: [], dates: null }
          blocks.push(cur)
        }
      }
      if (!cur) continue
      const posCell = row.getCell(posCol)
      let pos = posCell.isMerged && posCell.master.address !== posCell.address ? cellValue(posCell.master.value) : cellValue(posCell.value)
      if (!(typeof pos === 'string' && pos.trim()) && posCol !== 2) {
        const b = cellValue(row.getCell(2).value)
        pos = typeof b === 'string' ? b : null
      }
      const vals = dateCols.map((c) => cellValue(row.getCell(c).value))
      if (typeof pos === 'string' && pos.includes('位置')) continue
      if (typeof pos === 'string' && pos.trim()) cur.rows.push({ r, pos: pos.trim(), vals })
      else if (vals.some(isDateLike)) cur.dates = vals
    }

    for (const b of blocks) {
      const dates = [...headDates]
      if (b.dates) {
        b.dates.forEach((v, i) => {
          const h = headDates[i]
          const d = fixMonth(toYmd(v), h ? { y: h.y, m: h.m } : null, where('dòng ngày đo riêng của máy'), issues)
          if (d) dates[i] = d
        })
      }
      // one inspection position = up to 3 consecutive rows with the same base name
      const gs: { base: string; rows: Block['rows'] }[] = []
      for (const row of b.rows) {
        const base = basePosition(row.pos)
        const last = gs[gs.length - 1]
        if (last && last.base === base && last.rows.length < 3) last.rows.push(row)
        else gs.push({ base, rows: [row] })
      }
      const seen = new Map<string, number>()
      for (const g of gs) {
        const n = seen.get(g.base) ?? 0
        seen.set(g.base, n + 1)
        const r0 = g.rows[0].r
        const rN = g.rows[g.rows.length - 1].r
        if (g.rows.length !== 3) issues.push({ type: 'DIRECTIONS_NOT_3', where: where('dòng ' + r0), detail: g.base + ': ' + g.rows.length + ' dòng hướng đo' })
        const readings: VibReading[] = []
        dateCols.forEach((c, i) => {
          const dirs: Record<string, number> = {}
          g.rows.forEach((row, k) => {
            const v = row.vals[i]
            if (typeof v === 'number' && v >= 0 && v < 1000) dirs[directionOf(row.pos, k)] = Math.round(v * 10000) / 10000
            else if (v !== null && v !== undefined && v !== '' && !isDateLike(v)) {
              issues.push({ type: 'VALUE_UNREADABLE', where: where('ô ' + colLetter(c) + row.r), detail: String(v).slice(0, 60) })
            }
          })
          const d = dates[i]
          const values = Object.values(dirs)
          if (values.length && d) {
            readings.push({
              date: isoOf(d),
              h: dirs.H ?? null,
              v: dirs.V ?? null,
              a: dirs.A ?? null,
              max: Math.max(...values),
              source: where('ô ' + colLetter(c) + r0 + ':' + colLetter(c) + rN)
            })
          }
        })
        if (!readings.length) continue
        groups.push({
          sheet: ws.name,
          sourceKey: sourceKeyOf(b.machine, g.base, n),
          machineKey: machineKeyOf(b.machine),
          machineNameZh: b.name,
          position: g.base,
          component: componentOf(g.base),
          readings
        })
      }
    }
  }
  return { sheets, groups, issues }
}
