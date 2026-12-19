import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { z } from 'zod'
import { db } from '../db/index.js'
import { config } from '../config.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { SEVERITY_SQL } from '../lib/severity.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp } from '../middleware/auth.js'

/**
 * Condition of gearboxes and hydraulic stations / 齿轮箱与液压站状态.
 * Combines, per measuring point, three signals that are all THỰC TẾ / 实际:
 *   - vibration velocity (mm/s) graded by the confirmed 振动烈度 standard,
 *   - thermal imaging temperature (°C) against thermal_limits (provisional until confirmed),
 *   - the latest oil sample of the linked equipment.
 * The overall level is the worst of the signals; nothing is estimated or filled in.
 */
const router = Router()

export const CONDITION_COMPONENTS = ['GEARBOX', 'HYDRAULIC'] as const
export type Level = 'OK' | 'WATCH' | 'WARN' | 'CRIT'
const RANK: Record<Level, number> = { OK: 0, WATCH: 1, WARN: 2, CRIT: 3 }

const iso = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return value ? String(value).slice(0, 10) : ''
}
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
export const vibGrade = (v: number | null): string | null => (v === null ? null : v < 2.25 ? 'A' : v <= 5.6 ? 'B' : v <= 14 ? 'C' : 'D')

export type ThermalLimit = { component: string; warnC: number; critC: number; confirmed: boolean; updatedAt: string | null }

export async function thermalLimits(): Promise<Record<string, ThermalLimit>> {
  const rows = await db.query('SELECT component, warn_c, crit_c, confirmed, updated_at FROM thermal_limits')
  const out: Record<string, ThermalLimit> = {}
  for (const r of rows) {
    out[String(r.component)] = {
      component: String(r.component),
      warnC: Number(r.warn_c),
      critC: Number(r.crit_c),
      confirmed: Boolean(r.confirmed),
      updatedAt: r.updated_at ? new Date(r.updated_at as string).toISOString() : null
    }
  }
  return out
}

export const thermalLevel = (temp: number | null, limit: ThermalLimit | undefined): Level | null =>
  temp === null || !limit ? null : temp >= limit.critC ? 'CRIT' : temp >= limit.warnC ? 'WARN' : 'OK'

/**
 * Hint from the direction with the largest velocity. Only a pointer for the
 * inspection: an overall velocity value cannot identify a gear fault by itself
 * (that needs a spectrum / acceleration measurement).
 */
function directionHint(h: number | null, v: number | null, a: number | null, max: number | null) {
  if (max === null || max < 2.25) return null
  const list = [
    { d: 'H', x: h ?? 0 },
    { d: 'V', x: v ?? 0 },
    { d: 'A', x: a ?? 0 }
  ].sort((p, q) => q.x - p.x)
  if (list[1].x > 0 && list[0].x < list[1].x * 1.25) return null
  const hints: Record<string, { vi: string; zh: string }> = {
    H: { vi: 'Rung ngang (H) trội: kiểm tra mất cân bằng, độ rơ ổ bi, bánh răng mòn lệch', zh: '水平方向(H)偏大：检查不平衡、轴承间隙、齿轮偏磨' },
    V: { vi: 'Rung đứng (V) trội: kiểm tra lỏng bu lông chân đế, nền móng, khung đỡ', zh: '竖直方向(V)偏大：检查地脚螺栓松动、基础、支架' },
    A: { vi: 'Rung dọc trục (A) trội: kiểm tra đồng tâm khớp nối, lực dọc trục, ổ chặn', zh: '轴向(A)偏大：检查联轴器对中、轴向力、止推轴承' }
  }
  return { direction: list[0].d, ...hints[list[0].d] }
}

/** Least-squares slope of the monthly maximum (mm/s per month), from 3 readings or more. */
function slopePerMonth(series: { date: string; max: number }[]): number | null {
  if (series.length < 3) return null
  const xs = series.map((p) => {
    const [y, m, d] = p.date.split('-').map(Number)
    return y * 12 + m + (d - 1) / 30
  })
  const ys = series.map((p) => p.max)
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length
  const my = ys.reduce((s, y) => s + y, 0) / ys.length
  const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  if (den === 0) return null
  return Math.round((xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / den) * 100) / 100
}

export type ConditionPoint = Awaited<ReturnType<typeof buildCondition>>['points'][number]

export async function buildCondition(filter: { departmentId?: number; component?: string } = {}) {
  const params: unknown[] = [CONDITION_COMPONENTS]
  const scope: string[] = ['vp.is_active', 'vp.component = ANY($1::text[])']
  if (filter.departmentId) {
    params.push(filter.departmentId)
    scope.push('vp.department_id = $' + params.length)
  }
  if (filter.component) {
    params.push(filter.component)
    scope.push('vp.component = $' + params.length)
  }
  const points = await db.query(
    [
      'WITH oil AS (',
      '  SELECT DISTINCT ON (s.equipment_id) s.equipment_id, s.sample_code, s.sampling_date,',
      '    (SELECT MAX(' + SEVERITY_SQL + ') FROM laboratory_results lr LEFT JOIN oil_standards os ON os.id = lr.standard_id WHERE lr.sample_id = s.id) AS sev',
      '  FROM oil_samples s ORDER BY s.equipment_id, s.sampling_date DESC, s.id DESC',
      '), th AS (',
      '  SELECT DISTINCT ON (point_id) point_id, id, measured_date, temp_max, temp_ambient FROM thermal_readings',
      '  ORDER BY point_id, measured_date DESC',
      ')',
      'SELECT vp.id, vp.code, vp.machine_code, vp.machine_name_vi, vp.machine_name_zh, vp.position, vp.component,',
      '  vp.equipment_id, d.id AS department_id, d.name_vi AS department_vi, d.name_zh AS department_zh,',
      '  e.code AS equipment_code, e.name_vi AS equipment_vi, e.name_zh AS equipment_zh,',
      '  oil.sample_code AS oil_sample_code, oil.sampling_date AS oil_date, oil.sev AS oil_sev,',
      '  th.id AS th_id, th.measured_date AS th_date, th.temp_max, th.temp_ambient,',
      "  (SELECT COUNT(*)::int FROM abnormality_records ab WHERE ab.status <> 'CLOSED' AND (ab.vibration_point_id = vp.id",
      "     OR (ab.source_type = 'OIL' AND vp.equipment_id IS NOT NULL AND ab.equipment_id = vp.equipment_id))) AS open_abn",
      'FROM vibration_points vp',
      'JOIN departments d ON d.id = vp.department_id',
      'LEFT JOIN equipment e ON e.id = vp.equipment_id',
      'LEFT JOIN oil ON oil.equipment_id = vp.equipment_id',
      'LEFT JOIN th ON th.point_id = vp.id',
      'WHERE ' + scope.join(' AND '),
      'ORDER BY vp.machine_code, vp.code'
    ].join('\n'),
    params
  )
  const ids = points.map((p) => Number(p.id))
  // last 6 readings of every point, newest first
  const readings = ids.length
    ? await db.query(
        [
          'SELECT point_id, measured_date, value_h, value_v, value_a, value_max FROM (',
          '  SELECT r.*, ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY measured_date DESC) AS rn',
          '  FROM vibration_readings r WHERE point_id = ANY($1::int[]) AND value_max IS NOT NULL',
          ') x WHERE rn <= 6 ORDER BY point_id, measured_date'
        ].join('\n'),
        [ids]
      )
    : []
  const byPoint = new Map<number, typeof readings>()
  for (const r of readings) {
    const list = byPoint.get(Number(r.point_id)) ?? []
    list.push(r)
    byPoint.set(Number(r.point_id), list)
  }
  const limits = await thermalLimits()

  const out = points.map((p) => {
    const list = byPoint.get(Number(p.id)) ?? []
    const series = list.map((r) => ({ date: iso(r.measured_date), max: Number(r.value_max) }))
    const last = list.length ? list[list.length - 1] : null
    const prev = list.length > 1 ? list[list.length - 2] : null
    const max = last ? num(last.value_max) : null
    const prevMax = prev ? num(prev.value_max) : null
    const changePct = max !== null && prevMax !== null && prevMax > 0 ? Math.round(((max - prevMax) / prevMax) * 1000) / 10 : null
    const grade = vibGrade(max)
    const rising = changePct !== null && changePct >= 50 && max !== null && max >= 1
    const vibLevel: Level | null = grade === null ? null : grade === 'D' ? 'CRIT' : grade === 'C' ? 'WARN' : rising ? 'WATCH' : 'OK'

    const sev = num(p.oil_sev)
    const oilStatus = p.oil_sample_code ? (sev === null ? 'PENDING' : sev >= 3 ? 'FAIL' : sev === 2 ? 'WARNING' : sev === 1 ? 'NO_STANDARD' : 'PASS') : null
    const oilLevel: Level | null = oilStatus === 'FAIL' ? 'CRIT' : oilStatus === 'WARNING' ? 'WARN' : oilStatus === 'PASS' ? 'OK' : null

    const temp = num(p.temp_max)
    const limit = limits[String(p.component)]
    const thLevel = thermalLevel(temp, limit)

    const levels = [vibLevel, oilLevel, thLevel].filter((x): x is Level => x !== null)
    const level: Level | null = levels.length ? levels.reduce((w, x) => (RANK[x] > RANK[w] ? x : w), 'OK' as Level) : null
    const abnormalSignals = levels.filter((x) => RANK[x] >= RANK.WARN).length
    return {
      id: Number(p.id),
      code: String(p.code),
      machineCode: String(p.machine_code),
      machineVi: String(p.machine_name_vi ?? ''),
      machineZh: String(p.machine_name_zh ?? ''),
      position: String(p.position),
      component: String(p.component),
      departmentId: Number(p.department_id),
      departmentVi: String(p.department_vi),
      departmentZh: String(p.department_zh),
      equipmentId: p.equipment_id === null ? null : Number(p.equipment_id),
      equipmentCode: p.equipment_code ? String(p.equipment_code) : null,
      equipmentVi: p.equipment_vi ? String(p.equipment_vi) : null,
      equipmentZh: p.equipment_zh ? String(p.equipment_zh) : null,
      vibration: last
        ? {
            date: iso(last.measured_date),
            h: num(last.value_h),
            v: num(last.value_v),
            a: num(last.value_a),
            max,
            grade,
            prevMax,
            changePct,
            rising,
            slope: slopePerMonth(series),
            series,
            hint: directionHint(num(last.value_h), num(last.value_v), num(last.value_a), max),
            level: vibLevel
          }
        : null,
      thermal: temp !== null
        ? {
            id: Number(p.th_id),
            date: iso(p.th_date),
            tempMax: temp,
            tempAmbient: num(p.temp_ambient),
            rise: num(p.temp_ambient) === null ? null : Math.round((temp - Number(p.temp_ambient)) * 10) / 10,
            level: thLevel
          }
        : null,
      oil: oilStatus ? { sampleCode: String(p.oil_sample_code), date: iso(p.oil_date), status: oilStatus, level: oilLevel } : null,
      level,
      abnormalSignals,
      openAbnormalities: Number(p.open_abn)
    }
  })
  const count = (lv: Level) => out.filter((p) => p.level === lv).length
  return {
    limits: Object.values(limits),
    summary: {
      points: out.length,
      gearbox: out.filter((p) => p.component === 'GEARBOX').length,
      hydraulic: out.filter((p) => p.component === 'HYDRAULIC').length,
      ok: count('OK'),
      watch: count('WATCH'),
      warn: count('WARN'),
      crit: count('CRIT'),
      noData: out.filter((p) => p.level === null).length,
      multiSignal: out.filter((p) => p.abnormalSignals >= 2).length,
      withThermal: out.filter((p) => p.thermal).length,
      linkedToOil: out.filter((p) => p.equipmentId !== null).length
    },
    points: out,
    sources: [
      'Rung: vận tốc rung mm/s THỰC TẾ / 实际 (vibration_readings), cấp A/B/C/D theo 振动烈度 đã xác nhận; mức "Theo dõi" = tăng ≥ 50 % so với lần đo trước và ≥ 1 mm/s',
      'Độ dốc = hồi quy tuyến tính giá trị max của tối đa 6 lần đo gần nhất (mm/s mỗi tháng), cần ≥ 3 lần đo',
      'Nhiệt: nhiệt độ max ảnh nhiệt °C THỰC TẾ / 实际 (thermal_readings), so với ngưỡng trong thermal_limits',
      'Dầu: mẫu gần nhất của thiết bị dầu đã gắn (oil_samples, laboratory_results)',
      'Mức tổng = mức xấu nhất trong 3 tín hiệu: Bình thường < Theo dõi < Cần kiểm tra < Nguy cơ cao',
      'Gợi ý theo hướng rung chỉ để định hướng kiểm tra; chẩn đoán lỗi bánh răng cần đo phổ / gia tốc'
    ]
  }
}

const filterSchema = z.object({
  departmentId: z.coerce.number().int().positive().optional(),
  component: z.enum(CONDITION_COMPONENTS).optional()
})

router.get(
  '/',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (req, res) => {
    res.json(await buildCondition(filterSchema.parse(req.query)))
  })
)

/**
 * Month by month picture of the gearbox / hydraulic points: grade tally of the
 * latest reading of each point in the month, mean and largest velocity, and the
 * thermal readings of the month.
 */
router.get(
  '/monthly',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (req, res) => {
    const f = filterSchema.parse(req.query)
    const params: unknown[] = [f.component ? [f.component] : CONDITION_COMPONENTS]
    let dept = ''
    if (f.departmentId) {
      params.push(f.departmentId)
      dept = ' AND vp.department_id = $2'
    }
    const vib = await db.query(
      [
        'WITH m AS (',
        "  SELECT DISTINCT ON (r.point_id, to_char(r.measured_date, 'YYYY-MM')) to_char(r.measured_date, 'YYYY-MM') AS month, r.value_max",
        '  FROM vibration_readings r JOIN vibration_points vp ON vp.id = r.point_id',
        '  WHERE vp.is_active AND vp.component = ANY($1::text[]) AND r.value_max IS NOT NULL' + dept,
        "  ORDER BY r.point_id, to_char(r.measured_date, 'YYYY-MM'), r.measured_date DESC",
        ')',
        'SELECT month, COUNT(*)::int AS measured, AVG(value_max) AS avg_max, MAX(value_max) AS top,',
        '  COUNT(*) FILTER (WHERE value_max < 2.25)::int AS a, COUNT(*) FILTER (WHERE value_max >= 2.25 AND value_max <= 5.6)::int AS b,',
        '  COUNT(*) FILTER (WHERE value_max > 5.6 AND value_max <= 14)::int AS c, COUNT(*) FILTER (WHERE value_max > 14)::int AS d',
        'FROM m GROUP BY month ORDER BY month'
      ].join('\n'),
      params
    )
    const th = await db.query(
      [
        "SELECT to_char(t.measured_date, 'YYYY-MM') AS month, COUNT(*)::int AS n, AVG(t.temp_max) AS avg_t, MAX(t.temp_max) AS max_t",
        'FROM thermal_readings t JOIN vibration_points vp ON vp.id = t.point_id',
        'WHERE vp.component = ANY($1::text[])' + dept,
        'GROUP BY 1 ORDER BY 1'
      ].join('\n'),
      params
    )
    const thermal = new Map(th.map((r) => [String(r.month), r]))
    const months = [...new Set([...vib.map((r) => String(r.month)), ...th.map((r) => String(r.month))])].sort()
    const round = (x: unknown, d: number) => (x === null || x === undefined ? null : Math.round(Number(x) * 10 ** d) / 10 ** d)
    res.json({
      items: months.map((month) => {
        const v = vib.find((r) => String(r.month) === month)
        const t = thermal.get(month)
        return {
          month,
          measured: v ? Number(v.measured) : 0,
          avgMax: v ? round(v.avg_max, 3) : null,
          top: v ? round(v.top, 3) : null,
          A: v ? Number(v.a) : 0,
          B: v ? Number(v.b) : 0,
          C: v ? Number(v.c) : 0,
          D: v ? Number(v.d) : 0,
          thermalCount: t ? Number(t.n) : 0,
          avgTemp: t ? round(t.avg_t, 1) : null,
          maxTemp: t ? round(t.max_t, 1) : null
        }
      })
    })
  })
)

/**
 * Thermal imaging page: every gearbox / hydraulic point with its latest and
 * previous temperature reading. Points never measured are listed too, so the
 * page shows what is still to be measured.
 */
router.get(
  '/thermal/overview',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (req, res) => {
    const f = filterSchema.parse(req.query)
    const params: unknown[] = [f.component ? [f.component] : CONDITION_COMPONENTS]
    let dept = ''
    if (f.departmentId) {
      params.push(f.departmentId)
      dept = ' AND vp.department_id = $2'
    }
    const rows = await db.query(
      [
        'WITH t AS (',
        '  SELECT r.*, ROW_NUMBER() OVER (PARTITION BY point_id ORDER BY measured_date DESC) AS rn,',
        '    COUNT(*) OVER (PARTITION BY point_id) AS n FROM thermal_readings r',
        ')',
        'SELECT vp.id, vp.code, vp.machine_code, vp.machine_name_vi, vp.machine_name_zh, vp.position, vp.component,',
        '  d.name_vi AS department_vi, d.name_zh AS department_zh, e.code AS equipment_code,',
        '  cur.id AS cur_id, cur.measured_date AS cur_date, cur.temp_max AS cur_t, cur.temp_ambient AS cur_amb, cur.n,',
        "  (SELECT a.id FROM attachments a WHERE a.entity_type = 'thermal_reading' AND a.entity_id = cur.id ORDER BY a.id DESC LIMIT 1) AS image_id,",
        '  prv.measured_date AS prv_date, prv.temp_max AS prv_t,',
        "  (SELECT COUNT(*)::int FROM abnormality_records ab WHERE ab.status <> 'CLOSED' AND ab.vibration_point_id = vp.id AND ab.source_type = 'THERMAL') AS open_abn",
        'FROM vibration_points vp',
        'JOIN departments d ON d.id = vp.department_id',
        'LEFT JOIN equipment e ON e.id = vp.equipment_id',
        'LEFT JOIN t cur ON cur.point_id = vp.id AND cur.rn = 1',
        'LEFT JOIN t prv ON prv.point_id = vp.id AND prv.rn = 2',
        'WHERE vp.is_active AND vp.component = ANY($1::text[])' + dept,
        'ORDER BY vp.machine_code, vp.code'
      ].join('\n'),
      params
    )
    const limits = await thermalLimits()
    const points = rows.map((r) => {
      const temp = num(r.cur_t)
      const prev = num(r.prv_t)
      const amb = num(r.cur_amb)
      return {
        id: Number(r.id),
        code: String(r.code),
        machineCode: String(r.machine_code),
        machineVi: String(r.machine_name_vi ?? ''),
        machineZh: String(r.machine_name_zh ?? ''),
        position: String(r.position),
        component: String(r.component),
        departmentVi: String(r.department_vi),
        departmentZh: String(r.department_zh),
        equipmentCode: r.equipment_code ? String(r.equipment_code) : null,
        latest: temp === null
          ? null
          : {
              id: Number(r.cur_id),
              date: iso(r.cur_date),
              tempMax: temp,
              tempAmbient: amb,
              rise: amb === null ? null : Math.round((temp - amb) * 10) / 10,
              imageId: r.image_id === null ? null : Number(r.image_id),
              level: thermalLevel(temp, limits[String(r.component)])
            },
        previous: prev === null ? null : { date: iso(r.prv_date), tempMax: prev },
        change: temp !== null && prev !== null ? Math.round((temp - prev) * 10) / 10 : null,
        readings: r.n === null ? 0 : Number(r.n),
        openAbnormalities: Number(r.open_abn)
      }
    })
    const measured = points.filter((p) => p.latest)
    res.json({
      limits: Object.values(limits),
      summary: {
        points: points.length,
        measured: measured.length,
        notMeasured: points.length - measured.length,
        ok: measured.filter((p) => p.latest!.level === 'OK').length,
        warn: measured.filter((p) => p.latest!.level === 'WARN').length,
        crit: measured.filter((p) => p.latest!.level === 'CRIT').length
      },
      points,
      sources: [
        'Nhiệt độ max ảnh nhiệt °C, THỰC TẾ / 实际, nhập tay tại điểm lấy mẫu dầu (bảng thermal_readings)',
        'Mức: Cảnh báo khi ≥ ngưỡng cảnh báo, Nguy hiểm khi ≥ ngưỡng nguy hiểm (bảng thermal_limits)',
        'Chênh lệch = lần đo gần nhất − lần đo trước (°C); tăng so với môi trường = nhiệt độ max − nhiệt độ môi trường'
      ]
    })
  })
)

/* ------------------------------ thermal limits ------------------------------ */

router.get(
  '/thermal/limits',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (_req, res) => {
    res.json({ items: Object.values(await thermalLimits()) })
  })
)

router.put(
  '/thermal/limits',
  requirePermission(PERMISSIONS.VIBRATION_IMPORT),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        items: z
          .array(
            z
              .object({
                component: z.enum(CONDITION_COMPONENTS),
                warnC: z.coerce.number().min(0).max(300),
                critC: z.coerce.number().min(0).max(300),
                confirmed: z.boolean()
              })
              .refine((x) => x.critC > x.warnC, { message: 'Ngưỡng nguy hiểm phải lớn hơn ngưỡng cảnh báo / 危险值须大于警告值' })
          )
          .min(1)
      })
      .parse(req.body)
    const before = await thermalLimits()
    for (const item of body.items) {
      await db.query(
        'UPDATE thermal_limits SET warn_c = $1, crit_c = $2, confirmed = $3, updated_by = $4, updated_at = now() WHERE component = $5',
        [item.warnC, item.critC, item.confirmed, req.user!.id, item.component]
      )
      const old = before[item.component]
      await writeAudit({
        entityType: 'thermal_limits',
        entityId: 0,
        action: 'UPDATE',
        fieldName: item.component,
        oldValue: old ? old.warnC + '/' + old.critC + (old.confirmed ? ' confirmed' : '') : null,
        newValue: item.warnC + '/' + item.critC + (item.confirmed ? ' confirmed' : ''),
        userId: req.user!.id,
        userName: req.user!.username,
        ipAddress: clientIp(req)
      })
    }
    res.json({ items: Object.values(await thermalLimits()) })
  })
)

/* ----------------------------- thermal readings ----------------------------- */

const IMAGE_ENTITY = 'thermal_reading'
const IMAGE_DIR = path.join(config.uploadsDir, 'thermal')
fs.mkdirSync(IMAGE_DIR, { recursive: true })
const IMAGE_TYPES: Record<string, { ext: string; mime: string; magic: (b: Buffer) => boolean }> = {
  jpg: { ext: '.jpg', mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { ext: '.png', mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) }
}
const imageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, IMAGE_DIR),
    filename: (_req, _file, cb) => cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.img')
  }),
  limits: { fileSize: 10 * 1024 * 1024 }
})
const insideImageDir = (file: string): boolean => path.resolve(file).startsWith(path.resolve(IMAGE_DIR) + path.sep)

function sniffImage(file: string) {
  const fd = fs.openSync(file, 'r')
  try {
    const head = Buffer.alloc(8)
    fs.readSync(fd, head, 0, 8, 0)
    return Object.values(IMAGE_TYPES).find((t) => t.magic(head)) ?? null
  } finally {
    fs.closeSync(fd)
  }
}

const thermalBody = z.object({
  measuredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày đo không hợp lệ / 测量日期无效'),
  tempMax: z.coerce.number().min(-30).max(400),
  tempAmbient: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(-30).max(80).nullable()),
  note: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(500).nullable())
})

router.post(
  '/points/:id/thermal',
  requirePermission(PERMISSIONS.VIBRATION_IMPORT),
  imageUpload.single('image'),
  asyncHandler(async (req, res) => {
    const file = req.file
    const drop = () => file && fs.rmSync(file.path, { force: true })
    try {
      const pointId = z.coerce.number().int().positive().parse(req.params.id)
      const body = thermalBody.parse(req.body)
      if (body.measuredDate > new Date().toISOString().slice(0, 10)) {
        throw Object.assign(new Error('Ngày đo ở tương lai / 测量日期不能晚于今天'), { status: 400, expose: true })
      }
      const point = await db.query('SELECT id, component FROM vibration_points WHERE id = $1', [pointId])
      if (!point.length) throw Object.assign(new Error('Không tìm thấy điểm đo / 未找到测点'), { status: 404, expose: true })
      if (!(CONDITION_COMPONENTS as readonly string[]).includes(String(point[0].component))) {
        throw Object.assign(new Error('Chỉ nhập nhiệt cho hộp số và trạm thủy lực / 仅适用于齿轮箱和液压站'), { status: 400, expose: true })
      }
      let image: (typeof IMAGE_TYPES)[string] | null = null
      if (file) {
        image = sniffImage(file.path)
        if (!image) throw Object.assign(new Error('Ảnh nhiệt phải là JPG hoặc PNG / 热成像图片须为 JPG 或 PNG'), { status: 400, expose: true })
      }
      const rows = await db.query(
        [
          'INSERT INTO thermal_readings (point_id, measured_date, temp_max, temp_ambient, note, entered_by)',
          'VALUES ($1, $2::date, $3, $4, $5, $6)',
          'ON CONFLICT (point_id, measured_date) DO UPDATE SET temp_max = EXCLUDED.temp_max, temp_ambient = EXCLUDED.temp_ambient,',
          '  note = EXCLUDED.note, entered_by = EXCLUDED.entered_by, updated_at = now()',
          'RETURNING id'
        ].join('\n'),
        [pointId, body.measuredDate, body.tempMax, body.tempAmbient, body.note, req.user!.id]
      )
      const readingId = Number(rows[0].id)
      if (file && image) {
        const finalPath = file.path.replace(/\.img$/, image.ext)
        fs.renameSync(file.path, finalPath)
        const name = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200)
        await db.query(
          'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [IMAGE_ENTITY, readingId, name, finalPath, image.mime, file.size, req.user!.id]
        )
      }
      await writeAudit({
        entityType: 'thermal_readings',
        entityId: readingId,
        action: 'UPSERT',
        fieldName: 'temp_max',
        oldValue: null,
        newValue: body.measuredDate + ' ' + body.tempMax + '°C' + (file ? ' +image' : ''),
        userId: req.user!.id,
        userName: req.user!.username,
        ipAddress: clientIp(req)
      })
      res.status(201).json({ id: readingId })
    } catch (err) {
      drop()
      throw err
    }
  })
)

router.delete(
  '/thermal/:id',
  requirePermission(PERMISSIONS.VIBRATION_IMPORT),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT point_id, measured_date, temp_max FROM thermal_readings WHERE id = $1', [id])
    if (!rows.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy lần đo nhiệt / 未找到测温记录' })
      return
    }
    const images = await db.query('SELECT id, file_path FROM attachments WHERE entity_type = $1 AND entity_id = $2', [IMAGE_ENTITY, id])
    for (const img of images) if (insideImageDir(String(img.file_path))) fs.rmSync(path.resolve(String(img.file_path)), { force: true })
    await db.query('DELETE FROM attachments WHERE entity_type = $1 AND entity_id = $2', [IMAGE_ENTITY, id])
    await db.query('DELETE FROM thermal_readings WHERE id = $1', [id])
    await writeAudit({
      entityType: 'thermal_readings',
      entityId: id,
      action: 'DELETE',
      fieldName: 'temp_max',
      oldValue: iso(rows[0].measured_date) + ' ' + Number(rows[0].temp_max) + '°C',
      newValue: null,
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true })
  })
)

router.get(
  '/thermal/images/:id',
  requirePermission(PERMISSIONS.VIBRATION_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const rows = await db.query('SELECT file_path, mime_type FROM attachments WHERE id = $1 AND entity_type = $2', [id, IMAGE_ENTITY])
    if (!rows.length || !insideImageDir(String(rows[0].file_path)) || !fs.existsSync(String(rows[0].file_path))) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy ảnh nhiệt / 未找到热成像图片' })
      return
    }
    res.setHeader('Content-Type', String(rows[0].mime_type))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', 'inline')
    res.sendFile(path.resolve(String(rows[0].file_path)))
  })
)

/** Thermal history of a point with its image ids (used by the point panel and the trend page). */
export async function thermalHistory(pointId: number) {
  const rows = await db.query(
    [
      'SELECT t.id, t.measured_date, t.temp_max, t.temp_ambient, t.note,',
      "  (SELECT a.id FROM attachments a WHERE a.entity_type = 'thermal_reading' AND a.entity_id = t.id ORDER BY a.id DESC LIMIT 1) AS image_id",
      'FROM thermal_readings t WHERE t.point_id = $1 ORDER BY t.measured_date'
    ].join('\n'),
    [pointId]
  )
  return rows.map((r) => ({
    id: Number(r.id),
    date: iso(r.measured_date),
    tempMax: Number(r.temp_max),
    tempAmbient: num(r.temp_ambient),
    note: r.note ? String(r.note) : null,
    imageId: r.image_id === null ? null : Number(r.image_id)
  }))
}

/* ----------------------- abnormality candidates (detect) ---------------------- */

/**
 * Vibration and thermal signals of gearboxes / hydraulic stations that call for
 * an abnormality record: latest grade C/D, a sharp rise, or a temperature at or
 * above the warning limit. Points that already have an open record for the same
 * signal, or any record for the same reading date, are left out.
 */
export async function detectConditionAbnormalities() {
  const cond = await buildCondition()
  const existing = await db.query(
    "SELECT vibration_point_id, parameter_code, measured_date, status FROM abnormality_records WHERE vibration_point_id IS NOT NULL"
  )
  const taken = (pointId: number, param: string, date: string) =>
    existing.some(
      (r) =>
        Number(r.vibration_point_id) === pointId &&
        String(r.parameter_code) === param &&
        (String(r.status) !== 'CLOSED' || iso(r.measured_date) === date)
    )
  const limits = await thermalLimits()
  const items: {
    key: string
    sourceType: 'VIBRATION' | 'THERMAL'
    pointId: number
    pointCode: string
    position: string
    component: string
    equipmentCode: string
    equipmentNameVi: string
    equipmentNameZh: string
    measuredDate: string
    parameterCode: string
    value: number
    unit: string
    reference: string
    severity: 'YELLOW' | 'ORANGE' | 'RED'
    descriptionVi: string
    descriptionZh: string
    recommendedInspection: string | null
    recommendedInspectionZh: string | null
  }[] = []
  for (const p of cond.points) {
    const eqCode = p.equipmentCode ?? p.machineCode
    const eqVi = (p.equipmentVi ?? p.machineVi) + ' · ' + p.position
    const eqZh = (p.equipmentZh ?? p.machineZh) + ' · ' + p.position
    const vib = p.vibration
    // one vibration proposal per point: grade C/D wins over a sharp rise
    const vibParam = vib && vib.max !== null ? (vib.grade === 'C' || vib.grade === 'D' ? 'VIB_VELOCITY' : vib.rising ? 'VIB_RISE' : null) : null
    if (vib && vib.max !== null && vibParam === 'VIB_VELOCITY' && !taken(p.id, 'VIB_VELOCITY', vib.date)) {
      items.push({
        key: 'V' + p.id + vib.date,
        sourceType: 'VIBRATION',
        pointId: p.id,
        pointCode: p.code,
        position: p.position,
        component: p.component,
        equipmentCode: eqCode,
        equipmentNameVi: eqVi,
        equipmentNameZh: eqZh,
        measuredDate: vib.date,
        parameterCode: 'VIB_VELOCITY',
        value: vib.max,
        unit: 'mm/s',
        reference: vib.grade === 'D' ? 'Cấp D 不合格: > 14 mm/s' : 'Cấp C 尚合格: 5.6 – 14 mm/s',
        severity: vib.grade === 'D' ? 'RED' : 'ORANGE',
        descriptionVi: 'Rung động cấp ' + vib.grade + ': ' + vib.max + ' mm/s (H ' + (vib.h ?? '—') + ' / V ' + (vib.v ?? '—') + ' / A ' + (vib.a ?? '—') + ')',
        descriptionZh: '振动等级 ' + vib.grade + '：' + vib.max + ' mm/s（H ' + (vib.h ?? '—') + ' / V ' + (vib.v ?? '—') + ' / A ' + (vib.a ?? '—') + '）',
        recommendedInspection: vib.hint?.vi ?? null,
        recommendedInspectionZh: vib.hint?.zh ?? null
      })
    } else if (vib && vib.max !== null && vibParam === 'VIB_RISE' && !taken(p.id, 'VIB_RISE', vib.date)) {
      items.push({
        key: 'R' + p.id + vib.date,
        sourceType: 'VIBRATION',
        pointId: p.id,
        pointCode: p.code,
        position: p.position,
        component: p.component,
        equipmentCode: eqCode,
        equipmentNameVi: eqVi,
        equipmentNameZh: eqZh,
        measuredDate: vib.date,
        parameterCode: 'VIB_RISE',
        value: vib.max,
        unit: 'mm/s',
        reference: 'Tăng ≥ 50 % và ≥ 1 mm/s 增幅 ≥ 50 % 且 ≥ 1 mm/s',
        severity: 'YELLOW',
        descriptionVi: 'Rung tăng mạnh: ' + vib.prevMax + ' → ' + vib.max + ' mm/s (+' + vib.changePct + ' %)',
        descriptionZh: '振动明显上升：' + vib.prevMax + ' → ' + vib.max + ' mm/s（+' + vib.changePct + ' %）',
        recommendedInspection: vib.hint?.vi ?? null,
        recommendedInspectionZh: vib.hint?.zh ?? null
      })
    }
    const th = p.thermal
    const lim = limits[p.component]
    if (th && lim && (th.level === 'WARN' || th.level === 'CRIT') && !taken(p.id, 'THERMAL_TEMP', th.date)) {
      items.push({
        key: 'T' + p.id + th.date,
        sourceType: 'THERMAL',
        pointId: p.id,
        pointCode: p.code,
        position: p.position,
        component: p.component,
        equipmentCode: eqCode,
        equipmentNameVi: eqVi,
        equipmentNameZh: eqZh,
        measuredDate: th.date,
        parameterCode: 'THERMAL_TEMP',
        value: th.tempMax,
        unit: '°C',
        reference: 'Cảnh báo 警告 ≥ ' + lim.warnC + ' °C · Nguy hiểm 危险 ≥ ' + lim.critC + ' °C' + (lim.confirmed ? '' : ' (CẦN XÁC NHẬN / 待确认)'),
        severity: th.level === 'CRIT' ? 'RED' : 'ORANGE',
        descriptionVi: 'Nhiệt độ ảnh nhiệt ' + th.tempMax + ' °C' + (th.tempAmbient !== null ? ' (môi trường ' + th.tempAmbient + ' °C)' : ''),
        descriptionZh: '热成像温度 ' + th.tempMax + ' °C' + (th.tempAmbient !== null ? '（环境 ' + th.tempAmbient + ' °C）' : ''),
        recommendedInspection: 'Kiểm tra mức dầu, bộ làm mát / quạt, tải và ổ bi; đối chiếu với kết quả dầu',
        recommendedInspectionZh: '检查油位、冷却器/风扇、负荷及轴承；对照油品检测结果'
      })
    }
  }
  const rank = { RED: 0, ORANGE: 1, YELLOW: 2 }
  return items.sort((a, b) => rank[a.severity] - rank[b.severity])
}

export default router
