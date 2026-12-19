import { Router } from 'express'
import ExcelJS from 'exceljs'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { buildVibrationOverview } from './vibration.routes.js'
import { config } from '../config.js'
import { buildKpi, levelOf, listBreakdowns, PROCESSES, sectionStats, todayIso, type Level } from './maintenance.routes.js'

/**
 * Monthly maintenance report / 设备保全月报 (Vietnamese and Chinese side by side).
 * Every figure is read from the database at the time of the request.
 */
const router = Router()

export const PROCESS_LABEL: Record<string, { vi: string; zh: string }> = {
  MIXING: { vi: 'Luyện su', zh: '密炼' },
  EXTRUSION: { vi: 'Ép đùn', zh: '挤出' },
  BUILDING: { vi: 'Thành hình', zh: '成型' },
  CURING: { vi: 'Lưu hóa', zh: '硫化' }
}
export const COMPONENT_LABEL: Record<string, { vi: string; zh: string }> = {
  ELECTRICAL: { vi: 'Đấu nối điện', zh: '电气接点' },
  MOTOR: { vi: 'Thân động cơ', zh: '电机本体' },
  GEARBOX: { vi: 'Hộp giảm tốc', zh: '减速机' },
  BEARING: { vi: 'Ổ trục', zh: '轴承' },
  HYDRAULIC: { vi: 'Thủy lực', zh: '液压' },
  OTHER: { vi: 'Khác', zh: '其他' }
}
/** Suggested action per finding; the engineer still decides. */
const ACTION: Record<string, Record<'WARN' | 'CRIT', [string, string]>> = {
  ELECTRICAL: {
    CRIT: ['Cắt điện, siết lại đầu cốt, thay thiết bị đóng cắt nếu cần', '断电紧固接线端子，必要时更换开关'],
    WARN: ['Siết lại đấu nối ở lần dừng máy gần nhất', '下次停机时紧固接线']
  },
  MECH: {
    CRIT: ['Kiểm tra bôi trơn và tải, chuẩn bị phụ tùng thay thế', '检查润滑及负载，准备备件'],
    WARN: ['Chụp ảnh nhiệt lại sau 1 tuần để so sánh', '1周后复拍热像对比']
  },
  VIB: {
    CRIT: ['Dừng máy kiểm tra ổ trục, độ đồng tâm, bu lông chân đế', '停机检查轴承、对中及地脚螺栓'],
    WARN: ['Tăng tần suất đo rung, kiểm tra bôi trơn', '提高振动检测频次，检查润滑']
  }
}

const iso = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10))
const monthEnd = (month: string): string => {
  const [y, m] = month.split('-').map(Number)
  return month + '-' + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')
}

export async function buildMonthlyReport(month: string) {
  const from = month + '-01'
  const to = monthEnd(month)

  // --- thermal: latest reading of each point inside the month -----------------
  const thRows = await db.query(
    [
      'SELECT p.id, p.code, p.process, p.component, p.name_vi, p.name_zh, p.warn_c, p.crit_c,',
      '  r.id AS reading_id, r.measured_date, r.temp_max,',
      '  (SELECT r2.temp_max FROM process_thermal_readings r2 WHERE r2.point_id = p.id AND r2.measured_date < r.measured_date ORDER BY r2.measured_date DESC LIMIT 1) AS prev_temp,',
      "  (SELECT a.id FROM attachments a WHERE a.entity_type = 'process_thermal_reading' AND a.entity_id = r.id ORDER BY a.id DESC LIMIT 1) AS image_id",
      'FROM process_thermal_points p',
      'LEFT JOIN LATERAL (SELECT * FROM process_thermal_readings x WHERE x.point_id = p.id AND x.measured_date BETWEEN $1::date AND $2::date ORDER BY x.measured_date DESC LIMIT 1) r ON TRUE',
      'WHERE p.is_active = TRUE ORDER BY p.process, p.code'
    ].join('\n'),
    [from, to]
  )
  const thermal = thRows.map((r) => {
    const temp = r.temp_max === null ? null : Number(r.temp_max)
    const prev = r.prev_temp === null || r.prev_temp === undefined ? null : Number(r.prev_temp)
    const level: Level | null = levelOf(temp, Number(r.warn_c), Number(r.crit_c))
    const act = level && level !== 'OK' ? ACTION[String(r.component) === 'ELECTRICAL' ? 'ELECTRICAL' : 'MECH'][level] : null
    return {
      id: Number(r.id),
      code: String(r.code),
      process: String(r.process),
      component: String(r.component),
      nameVi: String(r.name_vi),
      nameZh: String(r.name_zh),
      warnC: Number(r.warn_c),
      critC: Number(r.crit_c),
      date: r.measured_date ? iso(r.measured_date) : null,
      tempMax: temp,
      change: temp !== null && prev !== null ? Math.round((temp - prev) * 10) / 10 : null,
      level,
      imageId: r.image_id === null || r.image_id === undefined ? null : Number(r.image_id),
      actionVi: act ? act[0] : null,
      actionZh: act ? act[1] : null
    }
  })
  const byProcess = PROCESSES.map((p) => {
    const list = thermal.filter((t) => t.process === p)
    return {
      process: p,
      vi: PROCESS_LABEL[p].vi,
      zh: PROCESS_LABEL[p].zh,
      points: list.length,
      measured: list.filter((t) => t.tempMax !== null).length,
      warn: list.filter((t) => t.level === 'WARN').length,
      crit: list.filter((t) => t.level === 'CRIT').length
    }
  })

  // --- vibration (existing module): points graded C or D this month ---------
  const vib = await buildVibrationOverview({ month })
  const vibration = vib.points
    .filter((p) => p.grade === 'C' || p.grade === 'D')
    .sort((a, b) => (b.max ?? 0) - (a.max ?? 0))
    .map((p) => {
      const act = ACTION.VIB[p.grade === 'D' ? 'CRIT' : 'WARN']
      return {
        machineCode: p.machineCode,
        machineVi: p.machineVi,
        machineZh: p.machineZh,
        position: p.position,
        date: p.date,
        max: p.max,
        grade: p.grade,
        changePct: p.changePct,
        actionVi: act[0],
        actionZh: act[1]
      }
    })

  // --- breakdowns and KPI -----------------------------------------------------
  const breakdowns = await listBreakdowns(month)
  const sections = await sectionStats(month)
  const kpi = await buildKpi(month, 6)
  const cur = kpi.months[kpi.months.length - 1]

  // --- plan for next month (generated from the findings) ----------------------
  const plan: Array<{ vi: string; zh: string }> = []
  thermal
    .filter((t) => t.level === 'CRIT' || t.level === 'WARN')
    .sort((a, b) => (a.level === 'CRIT' ? 0 : 1) - (b.level === 'CRIT' ? 0 : 1))
    .forEach((t) => plan.push({ vi: t.code + ' ' + t.nameVi + ': ' + t.actionVi, zh: t.code + ' ' + t.nameZh + '：' + t.actionZh }))
  vibration.forEach((v) => plan.push({ vi: v.machineCode + ' · ' + v.position + ': ' + v.actionVi, zh: v.machineCode + ' · ' + v.position + '：' + v.actionZh }))
  breakdowns
    .filter((b) => !b.endedAt)
    .forEach((b) => plan.push({ vi: b.equipmentCode + ': xử lý dứt điểm sự cố ' + b.code, zh: b.equipmentCode + '：彻底处理故障 ' + b.code }))

  return {
    month,
    generatedAt: new Date().toISOString(),
    summary: {
      thermalPoints: thermal.length,
      thermalMeasured: thermal.filter((t) => t.tempMax !== null).length,
      thermalWarn: thermal.filter((t) => t.level === 'WARN').length,
      thermalCrit: thermal.filter((t) => t.level === 'CRIT').length,
      vibrationMeasured: vib.summary.measured,
      vibrationC: vibration.filter((v) => v.grade === 'C').length,
      vibrationD: vibration.filter((v) => v.grade === 'D').length,
      breakdowns: cur.breakdowns,
      repairHours: cur.repairHours,
      mttr: cur.mttr,
      mtbf: cur.mtbf
    },
    byProcess,
    thermal,
    vibration,
    breakdowns,
    sections,
    kpi: kpi.months,
    plan,
    sources: [
      'Ảnh nhiệt: lần đo gần nhất trong tháng của từng điểm (process_thermal_readings) · 红外热像：各测点当月最近一次测量',
      'Rung động: cấp C/D của tháng (vibration_readings, A < 2.25 · B ≤ 5.6 · C ≤ 14 · D > 14 mm/s) · 振动：当月 C/D 级测点',
      ...kpi.sources
    ]
  }
}

/** ISO instant -> 'YYYY-MM-DD HH:MM' in plant time. */
const local = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: config.plantTz }).slice(0, 16)

const query = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Tháng không hợp lệ / 月份无效').optional(),
  lang: z.enum(['bi', 'vi', 'zh']).optional()
})

router.get(
  '/monthly',
  requirePermission(PERMISSIONS.MAINTENANCE_VIEW),
  asyncHandler(async (req, res) => {
    const q = query.parse(req.query)
    res.json(await buildMonthlyReport(q.month ?? todayIso().slice(0, 7)))
  })
)

/** The same report as an Excel workbook, one sheet per section. */
router.get(
  '/monthly.xlsx',
  requirePermission(PERMISSIONS.REPORT_EXPORT),
  asyncHandler(async (req, res) => {
    const q = query.parse(req.query)
    const month = q.month ?? todayIso().slice(0, 7)
    const lang = q.lang ?? 'bi'
    const r = await buildMonthlyReport(month)
    const T = (vi: string, zh: string) => (lang === 'vi' ? vi : lang === 'zh' ? zh : vi + ' / ' + zh)
    // sheet names: no / allowed and at most 31 characters
    const N = (vi: string, zh: string) => (lang === 'vi' ? vi : lang === 'zh' ? zh : vi + ' ' + zh).slice(0, 31)
    const wb = new ExcelJS.Workbook()
    wb.creator = 'EQUIPMENT MAINTENANCE CENTER'
    wb.created = new Date()
    const head = (ws: ExcelJS.Worksheet) => {
      const row = ws.getRow(1)
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }
      row.alignment = { vertical: 'middle', wrapText: true }
      row.height = 30
      ws.views = [{ state: 'frozen', ySplit: 1 }]
    }
    const sheet = (name: string, cols: Array<[string, string, number]>, rows: unknown[][]) => {
      const ws = wb.addWorksheet(name)
      ws.columns = cols.map(([vi, zh, width]) => ({ header: T(vi, zh), width }))
      rows.forEach((row) => ws.addRow(row))
      ws.eachRow((row, i) => {
        if (i > 1) row.alignment = { vertical: 'top', wrapText: true }
      })
      head(ws)
      return ws
    }
    const s = r.summary
    const fmt = (v: number | null, unit = '') => (v === null ? '—' : String(v) + unit)
    sheet(N('Tổng quan', '概况'), [['Chỉ tiêu', '指标', 44], ['Giá trị', '数值', 18]], [
      [T('Tháng', '月份'), month],
      [T('Điểm ảnh nhiệt đã đo / tổng', '已测热像点 / 总数'), s.thermalMeasured + ' / ' + s.thermalPoints],
      [T('Điểm nhiệt cảnh báo', '热像警告'), s.thermalWarn],
      [T('Điểm nhiệt nguy hiểm', '热像危险'), s.thermalCrit],
      [T('Điểm rung cấp C / D', '振动 C / D 级'), s.vibrationC + ' / ' + s.vibrationD],
      [T('Số sự cố', '故障次数'), s.breakdowns],
      [T('Giờ sửa chữa', '维修小时'), s.repairHours],
      [T('MTTR (phút)', 'MTTR（分钟）'), fmt(s.mttr)],
      ['MTBF (h)', fmt(s.mtbf)]
    ])
    sheet(N('Ảnh nhiệt', '红外热像'), [
      ['Công đoạn', '工序', 14], ['Mã', '编号', 10], ['Điểm đo', '测温点', 40], ['Loại', '类型', 16], ['Ngày', '日期', 12],
      ['Nhiệt độ (°C)', '温度 (°C)', 12], ['Ngưỡng (°C)', '阈值 (°C)', 12], ['Thay đổi (°C)', '变化 (°C)', 12], ['Mức', '等级', 12], ['Đề xuất', '建议', 46]
    ], r.thermal.map((t) => [
      T(PROCESS_LABEL[t.process].vi, PROCESS_LABEL[t.process].zh), t.code, T(t.nameVi, t.nameZh),
      T(COMPONENT_LABEL[t.component].vi, COMPONENT_LABEL[t.component].zh), t.date ?? '—', t.tempMax ?? '—', t.warnC + ' / ' + t.critC,
      t.change ?? '—', t.level ? T({ OK: 'Bình thường', WARN: 'Cảnh báo', CRIT: 'Nguy hiểm' }[t.level], { OK: '正常', WARN: '警告', CRIT: '危险' }[t.level]) : T('Chưa đo', '未测'),
      t.actionVi ? T(t.actionVi, t.actionZh ?? '') : ''
    ]))
    sheet(N('Rung động', '振动'), [
      ['Máy', '设备', 18], ['Vị trí', '部位', 22], ['Ngày', '日期', 12], ['Max (mm/s)', '最大值 (mm/s)', 14], ['Cấp', '等级', 8], ['Thay đổi %', '变化 %', 12], ['Đề xuất', '建议', 46]
    ], r.vibration.map((v) => [v.machineCode, v.position, v.date ?? '', v.max, v.grade, v.changePct ?? '—', T(v.actionVi, v.actionZh)]))
    if (r.sections.length > 1 || (r.sections[0] && r.sections[0].section !== '—')) {
      sheet(N('Theo khoa', '按科室'), [
        ['Khoa', '科室', 14], ['Sự cố', '故障次数', 10], ['Phút sửa', '故障时间 (min)', 14], ['MTTR (phút)', 'MTTR (min)', 12],
        ['Giờ chạy kế hoạch', '计划开动时间 (h)', 18], ['MTBF (h)', 'MTBF (h)', 12]
      ], r.sections.map((x) => [x.section, x.breakdowns, x.minutes, x.mttr ?? '—', x.runtimeHours ?? '—', x.mtbf ?? '—']))
    }
    sheet(N('Sự cố', '故障'), [
      ['Mã', '编号', 16], ['Khoa', '科室', 12], ['Thiết bị', '设备', 16], ['Bắt đầu', '开始', 18], ['Kết thúc', '结束', 18], ['Giờ sửa', '维修小时', 10], ['Nguyên nhân', '原因', 36], ['Xử lý', '处理', 36]
    ], r.breakdowns.map((b) => [b.code, b.section ?? '', b.equipmentCode, local(b.startedAt), b.endedAt ? local(b.endedAt) : '—', b.repairHours ?? '—', T(b.causeVi, b.causeZh ?? b.causeVi), b.actionVi ? T(b.actionVi, b.actionZh ?? b.actionVi) : '']))
    sheet('KPI', [['Tháng', '月份', 10], ['Sự cố', '故障', 10], ['Giờ sửa', '维修小时', 12], ['MTTR (phút)', 'MTTR (min)', 12], ['MTBF (h)', 'MTBF (h)', 12]],
      r.kpi.map((k) => [k.month, k.breakdowns, k.repairHours, k.mttr ?? '—', k.mtbf ?? '—']))
    sheet(N('Kế hoạch tháng tới', '下月计划'), [['STT', '序号', 6], ['Nội dung', '内容', 90]], r.plan.map((p, i) => [i + 1, T(p.vi, p.zh)]))
    sheet(N('Nguồn số liệu', '数据来源'), [['Ghi chú', '说明', 110]], r.sources.map((x) => [x]))

    const buffer = await wb.xlsx.writeBuffer()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="maintenance-report-' + month + '.xlsx"')
    res.send(Buffer.from(buffer as ArrayBuffer))
  })
)

export default router
