import ExcelJS from 'exceljs'

export type SheetSpec = {
  name: string
  columns: Array<{ header: string; key: string; width?: number }>
  rows: Array<Record<string, unknown>>
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1F3864' }
}

/** Builds an .xlsx buffer from sheet definitions. */
export async function buildWorkbook(sheets: SheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'EQUIPMENT MAINTENANCE CENTER'
  workbook.created = new Date()

  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name)
    worksheet.columns = sheet.columns.map((column) => ({
      header: column.header,
      key: column.key,
      width: column.width ?? 22
    }))
    worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    worksheet.getRow(1).fill = HEADER_FILL
    worksheet.getRow(1).alignment = { vertical: 'middle', horizontal: 'center' }
    worksheet.getRow(1).height = 22
    sheet.rows.forEach((row) => worksheet.addRow(row))
    worksheet.getRow(1).eachCell((cell) => {
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFB4C6E7' } } }
    })
    worksheet.views = [{ state: 'frozen', ySplit: 1 }]
  }

  const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer
  return buffer
}

/** Reads the first worksheet of an xlsx file into an array of string rows. */
export async function readSheetRows(input: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(input as unknown as ExcelJS.Buffer)
  const worksheet = workbook.worksheets[0]
  if (!worksheet) return []

  const rows: string[][] = []
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values as unknown[]
    const mapped = values.slice(1).map((value) => cellToString(value))
    rows.push(mapped)
  })
  return rows
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const record = value as { text?: string; result?: unknown; hyperlink?: string }
    if (record.text !== undefined) return String(record.text).trim()
    if (record.result !== undefined) return String(record.result).trim()
    if (record.hyperlink !== undefined) return String(record.hyperlink).trim()
    return JSON.stringify(value)
  }
  return String(value).trim()
}

/** Converts rows to CSV with a UTF-8 BOM so Excel opens Vietnamese/Chinese correctly. */
export function buildCsv(columns: Array<{ header: string; key: string }>, rows: Array<Record<string, unknown>>): string {
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return ''
    const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value)
    if (/[",\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"'
    return text
  }
  const lines = [columns.map((column) => escape(column.header)).join(',')]
  rows.forEach((row) => {
    lines.push(columns.map((column) => escape(row[column.key])).join(','))
  })
  return '\uFEFF' + lines.join('\n')
}
