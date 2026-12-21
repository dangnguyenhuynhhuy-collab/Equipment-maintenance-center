import ExcelJS from 'exceljs'
import { cellRaw, cellText, clean, splitBilingual } from './breakdownImport.js'

/**
 * Bulk import of process thermal points and readings / 工序测温点及测温记录批量导入.
 * Template: sheet "Điểm đo 测温点" (one point per row) and sheet "Kết quả đo 测温记录"
 * (one reading per point and date). Columns are found by header keywords.
 */

export type Process = 'MIXING' | 'EXTRUSION' | 'BUILDING' | 'CURING'
export type Component = 'ELECTRICAL' | 'MOTOR' | 'GEARBOX' | 'BEARING' | 'HYDRAULIC' | 'OTHER'

export const DEFAULT_LIMITS: Record<Component, { warn: number; crit: number }> = {
  ELECTRICAL: { warn: 70, crit: 90 },
  MOTOR: { warn: 80, crit: 95 },
  GEARBOX: { warn: 75, crit: 90 },
  BEARING: { warn: 70, crit: 85 },
  HYDRAULIC: { warn: 60, crit: 75 },
  OTHER: { warn: 70, crit: 90 }
}

export type PointRow = {
  rowNo: number
  code: string
  process: Process
  component: Component
  nameVi: string
  nameZh: string
  equipmentCode: string | null
  area: string | null
  warnC: number
  critC: number
  notes: string | null
  defaultLimits: boolean
}
export type ReadingRow = { rowNo: number; code: string; date: string; tempMax: number; tempAmbient: number | null; note: string | null }
export type PointImport = { points: PointRow[]; readings: ReadingRow[]; issues: string[] }

const PROCESS_LABEL: Record<Process, string> = { MIXING: 'Luyện su 密炼', EXTRUSION: 'Ép đùn 压出', BUILDING: 'Thành hình 成型', CURING: 'Lưu hóa 硫化' }
const COMPONENT_LABEL: Record<Component, string> = {
  ELECTRICAL: 'Đấu nối điện 电气接点', MOTOR: 'Thân động cơ 电机本体', GEARBOX: 'Hộp giảm tốc 减速机',
  BEARING: 'Ổ trục 轴承', HYDRAULIC: 'Thủy lực 液压', OTHER: 'Khác 其他'
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

export function toProcess(text: string): Process | null {
  const t = fold(clean(text))
  if (!t) return null
  if (/mixing|luyen|tron|密炼|炼胶|混炼/.test(t)) return 'MIXING'
  if (/extru|ep dun|dun|压出|挤出|压延/.test(t)) return 'EXTRUSION'
  if (/build|thanh hinh|成型/.test(t)) return 'BUILDING'
  if (/curing|luu hoa|硫化/.test(t)) return 'CURING'
  return null
}

export function toComponent(text: string): Component | null {
  const t = fold(clean(text))
  if (!t) return null
  if (/electric|dien|tu |dau noi|电|接点|接线|柜/.test(t) && !/dong co|电机/.test(t)) return 'ELECTRICAL'
  if (/motor|dong co|电机|马达/.test(t)) return 'MOTOR'
  if (/gear|hop so|giam toc|减速/.test(t)) return 'GEARBOX'
  if (/bearing|o truc|vong bi|o bi|轴承/.test(t)) return 'BEARING'
  if (/hydraul|thuy luc|液压/.test(t)) return 'HYDRAULIC'
  if (/other|khac|其他/.test(t)) return 'OTHER'
  return null
}

function toNum(raw: unknown): number | null {
  const v = cellRaw(raw)
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const m = clean(cellText(v)).replace(',', '.').match(/^(-?\d+(?:\.\d+)?)\s*(?:°?\s*C|℃)?$/i)
  return m ? Number(m[1]) : null
}

function toDate(raw: unknown): string | null {
  const v = cellRaw(raw)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10)
  const s = clean(cellText(v))
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  let y: number, mo: number, d: number
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3] } else {
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/)
    if (!m) return null
    d = +m[1]; mo = +m[2]; y = +m[3] < 100 ? +m[3] + 2000 : +m[3]
  }
  const t = new Date(Date.UTC(y, mo - 1, d))
  if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null
  return t.toISOString().slice(0, 10)
}

const text = (raw: unknown) => clean(cellText(cellRaw(raw)))

type Header = { row: number; cols: Record<string, number> }

function findHeader(ws: ExcelJS.Worksheet, rules: Array<[string, RegExp]>, need: string[]): Header | null {
  for (let r = 1; r <= Math.min(ws.rowCount, 15); r++) {
    const cols: Record<string, number> = {}
    const row = ws.getRow(r)
    for (let c = 1; c <= Math.min(Math.max(ws.columnCount, 1), 30); c++) {
      const h = fold(text(row.getCell(c).value))
      if (!h) continue
      const hit = rules.find(([key, re]) => cols[key] === undefined && re.test(h))
      if (hit) cols[hit[0]] = c
    }
    if (need.every((k) => cols[k] !== undefined)) return { row: r, cols }
  }
  return null
}

const POINT_RULES: Array<[string, RegExp]> = [
  ['code', /ma diem|测点编号|测温点编号|point code|^ma$/],
  ['process', /cong doan|工序|process/],
  ['area', /khu vuc|区域|^khoa|科室|area/],
  ['component', /loai diem|loai|类型|部位类型|component/],
  ['equipment', /thiet bi|设备|equipment/],
  ['nameZh', /tieng trung|中文|名称.*中|zh/],
  ['nameVi', /ten diem|tieng viet|名称|name/],
  ['warn', /canh bao|警告|预警|warn/],
  ['crit', /nguy hiem|危险|crit/],
  ['notes', /ghi chu|备注|note/]
]
const READING_RULES: Array<[string, RegExp]> = [
  ['code', /ma diem|测点编号|测温点编号|point code/],
  ['date', /ngay|日期|date/],
  ['ambient', /moi truong|环境|ambient/],
  ['temp', /nhiet do|温度|temp|max/],
  ['note', /ghi chu|备注|note/]
]

export async function parseThermalPointWorkbook(buffer: Buffer): Promise<PointImport> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const points: PointRow[] = []
  const readings: ReadingRow[] = []
  const issues: string[] = []
  const seen = new Set<string>()
  const seenReading = new Set<string>()
  let blankTemp = 0

  wb.eachSheet((ws) => {
    const ph = findHeader(ws, POINT_RULES, ['code', 'process', 'nameVi'])
    if (ph) {
      const g = (row: ExcelJS.Row, k: string) => (ph.cols[k] ? row.getCell(ph.cols[k]).value : null)
      for (let r = ph.row + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r)
        const code = text(g(row, 'code')).toUpperCase()
        if (!code) continue
        const where = ws.name + ' · dòng ' + r + ' (' + code + ')'
        if (seen.has(code)) { issues.push(where + ': mã điểm bị lặp, bỏ dòng sau / 编号重复'); continue }
        const process = toProcess(text(g(row, 'process')))
        if (!process) { issues.push(where + ': không nhận ra công đoạn "' + text(g(row, 'process')) + '" / 无法识别工序'); continue }
        const compText = text(g(row, 'component'))
        const component = toComponent(compText) ?? 'OTHER'
        if (compText && !toComponent(compText)) issues.push(where + ': loại điểm "' + compText + '" chưa rõ, tạm để Khác / 类型未识别，暂为其他')
        let nameVi = text(g(row, 'nameVi'))
        let nameZh = text(g(row, 'nameZh'))
        if (!ph.cols.nameZh || !nameZh) {
          const at = nameVi.search(/[\u3400-\u9fff]/)
          if (at > 0) { nameZh = clean(nameVi.slice(at)); nameVi = clean(nameVi.slice(0, at)) }
          else if (at === 0) { const split = splitBilingual(nameVi); if (split.zh) { nameVi = split.vi || nameVi; nameZh = split.zh } }
        }
        if (!nameVi) { issues.push(where + ': thiếu tên điểm / 缺少名称'); continue }
        if (!nameZh) nameZh = nameVi
        let warn = toNum(g(row, 'warn'))
        let crit = toNum(g(row, 'crit'))
        const defaultLimits = warn === null || crit === null
        if (warn === null) warn = DEFAULT_LIMITS[component].warn
        if (crit === null) crit = DEFAULT_LIMITS[component].crit
        if (crit <= warn) { issues.push(where + ': ngưỡng nguy hiểm phải lớn hơn ngưỡng cảnh báo / 危险阈值须大于警告阈值'); continue }
        if (warn < 0 || crit > 400) { issues.push(where + ': ngưỡng ngoài khoảng 0–400 °C / 阈值超出范围'); continue }
        seen.add(code)
        points.push({
          rowNo: r, code, process, component, nameVi: nameVi.slice(0, 200), nameZh: nameZh.slice(0, 200),
          equipmentCode: text(g(row, 'equipment')).toUpperCase() || null,
          area: (text(g(row, 'area')) || (text(g(row, 'notes')).match(/^(?:TBR|PCR)?\s*设备[一二三四五六七八九十]科/)?.[0] ?? '')).slice(0, 120) || null,
          warnC: warn, critC: crit,
          notes: text(g(row, 'notes')).slice(0, 500) || null, defaultLimits
        })
      }
      return
    }
    const rh = findHeader(ws, READING_RULES, ['code', 'date', 'temp'])
    if (!rh) return
    const g = (row: ExcelJS.Row, k: string) => (rh.cols[k] ? row.getCell(rh.cols[k]).value : null)
    for (let r = rh.row + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r)
      const code = text(g(row, 'code')).toUpperCase()
      if (!code) continue
      const where = ws.name + ' · dòng ' + r + ' (' + code + ')'
      const temp = toNum(g(row, 'temp'))
      if (temp === null && !text(g(row, 'temp'))) { blankTemp++; continue }
      const date = toDate(g(row, 'date'))
      if (!date) { issues.push(where + ': không đọc được ngày đo / 无法识别日期'); continue }
      if (temp === null) { issues.push(where + ': không đọc được nhiệt độ "' + text(g(row, 'temp')) + '" / 温度无法识别'); continue }
      if (temp < -30 || temp > 400) { issues.push(where + ': nhiệt độ ngoài khoảng / 温度超出范围'); continue }
      const key = code + '|' + date
      if (seenReading.has(key)) { issues.push(where + ': trùng điểm và ngày đo, lấy dòng sau / 同一测点同一日期重复，取后者') ; const i = readings.findIndex((x) => x.code + '|' + x.date === key); readings.splice(i, 1) }
      seenReading.add(key)
      readings.push({ rowNo: r, code, date, tempMax: temp, tempAmbient: toNum(g(row, 'ambient')), note: text(g(row, 'note')).slice(0, 500) || null })
    }
  })
  if (blankTemp) issues.push(blankTemp + ' dòng chưa điền nhiệt độ, bỏ qua / ' + blankTemp + ' 行未填温度，已跳过')
  if (!points.length && !readings.length && !issues.length) issues.push('Không tìm thấy bảng điểm đo hoặc kết quả đo theo file mẫu / 未找到测温点或测温记录表')
  return { points, readings, issues }
}

/** Blank template with drop-down lists and two example rows of made-up points. */
export async function buildThermalPointTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const head = (ws: ExcelJS.Worksheet, titles: string[], widths: number[]) => {
    ws.addRow(titles)
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } }
    ws.getRow(1).alignment = { wrapText: true, vertical: 'middle' }
    ws.getRow(1).height = 32
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  }
  const pts = wb.addWorksheet('Điểm đo 测温点')
  head(pts, ['Mã điểm 测点编号', 'Công đoạn 工序', 'Khu vực 区域', 'Loại điểm 类型', 'Mã thiết bị 设备编号', 'Tên điểm (tiếng Việt) 名称（越文）', 'Tên điểm (tiếng Trung) 名称（中文）', 'Ngưỡng cảnh báo °C 警告', 'Ngưỡng nguy hiểm °C 危险', 'Ghi chú 备注'],
    [14, 18, 18, 22, 16, 36, 28, 14, 14, 30])
  pts.addRow(['VD-01', PROCESS_LABEL.MIXING, 'Khu vực A', COMPONENT_LABEL.ELECTRICAL, '', 'Tủ điện máy ví dụ, đầu nối nguồn', '示例设备电柜电源接线', 70, 90, 'Dòng ví dụ, xoá trước khi nhập'])
  pts.addRow(['VD-02', PROCESS_LABEL.CURING, 'Khu vực B', COMPONENT_LABEL.GEARBOX, '', 'Hộp giảm tốc máy ví dụ', '示例设备减速机', '', '', 'Bỏ trống ngưỡng thì lấy ngưỡng mặc định theo loại'])
  const procList = '"' + Object.values(PROCESS_LABEL).join(',') + '"'
  const compList = '"' + Object.values(COMPONENT_LABEL).join(',') + '"'
  for (let r = 2; r <= 1000; r++) {
    pts.getCell(r, 2).dataValidation = { type: 'list', allowBlank: true, formulae: [procList] }
    pts.getCell(r, 4).dataValidation = { type: 'list', allowBlank: true, formulae: [compList] }
  }
  const rd = wb.addWorksheet('Kết quả đo 测温记录')
  head(rd, ['Mã điểm 测点编号', 'Ngày đo 测量日期', 'Nhiệt độ max °C 最高温度', 'Nhiệt độ môi trường °C 环境温度', 'Ghi chú 备注'], [14, 14, 16, 18, 36])
  rd.addRow(['VD-01', new Date(Date.UTC(2026, 0, 5)), 58.4, 32, 'Dòng ví dụ, xoá trước khi nhập'])
  rd.getColumn(2).numFmt = 'dd/mm/yyyy'
  const guide = wb.addWorksheet('Hướng dẫn 说明')
  guide.getColumn(1).width = 110
  for (const line of [
    'Sheet "Điểm đo": mỗi dòng một điểm đo. Mã điểm đã có trong app sẽ được cập nhật tên, công đoạn, loại và ngưỡng.',
    'Công đoạn: Luyện su, Ép đùn, Thành hình, Lưu hóa (hoặc 密炼, 压出, 成型, 硫化).',
    'Loại điểm: Đấu nối điện, Thân động cơ, Hộp giảm tốc, Ổ trục, Thủy lực, Khác. Bỏ trống ngưỡng thì app lấy ngưỡng mặc định theo loại.',
    'Khu vực: nhóm điểm đo khi nhập kết quả hằng tuần (vd một khoa hay một xưởng).',
    'Mã thiết bị: không bắt buộc; nếu trùng mã thiết bị trong Danh mục thiết bị thì app tự liên kết.',
    'Sheet "Kết quả đo": mỗi dòng một lần đo của một điểm trong một ngày. Đo lại cùng ngày thì app cập nhật số mới.',
    'Nhập kết quả hằng tuần: trong app bấm "Nhập kết quả từ Excel" để tải file mẫu có sẵn các điểm đo của khu vực, chỉ cần điền nhiệt độ.',
    '“测温点”表：每行一个测温点，已有编号将更新。“测温记录”表：每行一个测点一天的测量值，同日重复则更新。'
  ]) guide.addRow([line])
  return Buffer.from(await wb.xlsx.writeBuffer())
}

export type TemplatePoint = { code: string; area: string | null; machineCode: string | null; nameVi: string; nameZh: string; warnC: number; critC: number; lastTemp: number | null; lastDate: string | null }

/**
 * Result sheet for one round / 测温结果录入模板: the fixed points of an area are listed,
 * the inspector only fills the temperature (and ambient / note if any), then imports the file back.
 * Built from the points stored in the app, so it holds no data of its own.
 */
export async function buildThermalReadingTemplate(points: TemplatePoint[], date: string, areaLabel: string | null): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Kết quả đo 测温记录')
  const titles = ['Mã điểm 测点编号', 'Khu vực 区域', 'Máy 机台', 'Vị trí đo 测量位置', 'Cảnh báo °C 警告', 'Nguy hiểm °C 危险', 'Lần trước 上次',
    'Ngày đo 测量日期', 'Nhiệt độ max °C 最高温度', 'Nhiệt độ môi trường °C 环境温度', 'Ghi chú 备注']
  ws.addRow(titles)
  const h = ws.getRow(1)
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h.alignment = { wrapText: true, vertical: 'middle' }
  h.height = 34
  titles.forEach((_, i) => {
    h.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i >= 7 ? 'FF0F766E' : 'FF1F3A5F' } }
  })
  ;[14, 16, 12, 44, 10, 10, 18, 13, 14, 16, 30].forEach((w, i) => { ws.getColumn(i + 1).width = w })
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 1 }]
  const [y, m, d] = date.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  const input: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF8DC' } }
  points.forEach((p, i) => {
    const r = ws.addRow([
      p.code, p.area ?? '', p.machineCode ?? '', p.nameVi === p.nameZh ? p.nameVi : p.nameVi + ' / ' + p.nameZh, p.warnC, p.critC,
      p.lastTemp !== null ? p.lastTemp + ' °C · ' + (p.lastDate ?? '') : '', day, null, null, ''
    ])
    r.getCell(8).numFmt = 'dd/mm/yyyy'
    for (const c of [8, 9, 10, 11]) r.getCell(c).fill = input
    for (const c of [9, 10]) {
      r.getCell(c).numFmt = '0.0'
      r.getCell(c).dataValidation = { type: 'decimal', operator: 'between', allowBlank: true, formulae: [-30, 400], showErrorMessage: true, errorTitle: 'Nhiệt độ', error: 'Nhập số từ -30 đến 400 / 请输入 -30 至 400 的数字' }
    }
    r.getCell(4).alignment = { wrapText: true, vertical: 'top' }
    void i
  })
  const last = points.length + 1
  if (points.length) {
    ws.addConditionalFormatting({
      ref: 'I2:I' + last,
      rules: [
        { type: 'expression', priority: 1, formulae: ['AND(ISNUMBER(I2),I2>=F2)'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFCA5A5' } }, font: { bold: true, color: { argb: 'FF991B1B' } } } },
        { type: 'expression', priority: 2, formulae: ['AND(ISNUMBER(I2),I2>=E2)'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFDE68A' } }, font: { color: { argb: 'FF92400E' } } } }
      ]
    })
    ws.autoFilter = { from: 'A1', to: 'K' + last }
  }
  const guide = wb.addWorksheet('Hướng dẫn 说明')
  guide.getColumn(1).width = 110
  for (const line of [
    'File kết quả đo nhiệt' + (areaLabel ? ' · khu vực ' + areaLabel : ' · tất cả khu vực') + ' · ' + points.length + ' điểm đo.',
    'Chỉ điền các cột nền vàng: Ngày đo, Nhiệt độ max, Nhiệt độ môi trường (nếu có), Ghi chú. Không sửa cột Mã điểm.',
    'Dòng để trống nhiệt độ sẽ được bỏ qua khi nhập. Ô nhiệt độ tự tô vàng khi vượt ngưỡng cảnh báo, tô đỏ khi vượt ngưỡng nguy hiểm.',
    'Điền xong: trong app vào Ảnh nhiệt theo công đoạn > Nhập kết quả từ Excel > chọn file này. Đo lại cùng ngày thì số mới thay số cũ.',
    '只填写黄色列：测量日期、最高温度、环境温度（可选）、备注；请勿修改测点编号。温度留空的行导入时跳过。',
    '填写完成后，在系统“各工序红外热像 > 从 Excel 导入测温结果”中选择本文件导入。'
  ]) guide.addRow([line])
  return Buffer.from(await wb.xlsx.writeBuffer())
}
