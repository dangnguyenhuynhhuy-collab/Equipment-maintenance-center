import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { db } from './index.js'
import { config } from '../config.js'

/**
 * DEMO data of the maintenance modules (thermal imaging per process and
 * breakdowns). Every row is marked is_demo = TRUE and the dates are relative to
 * the day of seeding.
 */

function mulberry32(seedValue: number) {
  let a = seedValue >>> 0
  return () => {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const isoDay = (d: Date) => d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0')
const shift = (base: Date, days: number) => {
  const d = new Date(base)
  d.setUTCDate(d.getUTCDate() + days)
  return d
}

/* ------------------------- tiny PNG encoder (RGB) ------------------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const STOPS = [[0, 0, 4], [59, 15, 112], [140, 41, 129], [222, 73, 104], [254, 159, 109], [252, 253, 191]]
function palette(v: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, v)) * (STOPS.length - 1)
  const i = Math.min(STOPS.length - 2, Math.floor(x))
  const f = x - i
  const a = STOPS[i]
  const b = STOPS[i + 1]
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

/** Draws an illustrative thermal picture (ironbow palette, one hot spot, colour scale). */
function thermalPicture(seed: number, peak: number, crit: number, sharp: boolean): Buffer {
  const W = 320
  const H = 240
  const rgb = new Uint8Array(W * H * 3)
  const hx = 90 + (seed * 37) % 140
  const hy = 70 + (seed * 53) % 100
  const bg = 29
  const obj = bg + (peak - bg) * 0.45
  const lo = 24
  const hi = Math.max(peak, crit) + 4
  const [sx, sy] = sharp ? [18, 14] : [34, 26]
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inside = x > 50 && x < 270 && y > 35 && y < 205
      const dx = (x - hx) / sx
      const dy = (y - hy) / sy
      let v = bg + (inside ? obj - bg : 0) + (peak - obj) * Math.exp(-(dx * dx + dy * dy)) + Math.sin(x * 0.21 + y * 0.13) * 0.4
      if (x >= W - 14 && x < W - 6 && y >= 20 && y < H - 20) v = hi - ((y - 20) / (H - 40)) * (hi - lo)
      const onCross = (Math.abs(y - hy) <= 0 && Math.abs(x - hx) <= 10) || (Math.abs(x - hx) <= 0 && Math.abs(y - hy) <= 10)
      const [r, g, b] = onCross ? [255, 255, 255] : palette((v - lo) / (hi - lo))
      const i = (y * W + x) * 3
      rgb[i] = r
      rgb[i + 1] = g
      rgb[i + 2] = b
    }
  }
  return encodePng(W, H, rgb)
}

/* --------------------------------- specs --------------------------------- */

type PointSpec = { code: string; process: string; component: string; vi: string; zh: string; eq: string | null; warn: number; crit: number; start: number; end: number }
const POINTS: PointSpec[] = [
  { code: 'LS-01', process: 'MIXING', component: 'ELECTRICAL', vi: 'Tủ điện máy trộn 01, đấu nối aptomat chính', zh: '混炼机01电柜主开关接线', eq: 'TBR-MIX-01', warn: 70, crit: 90, start: 48, end: 93 },
  { code: 'LS-02', process: 'MIXING', component: 'MOTOR', vi: 'Động cơ chính máy trộn 01', zh: '混炼机01主电机', eq: 'TBR-MIX-01', warn: 80, crit: 95, start: 66, end: 71 },
  { code: 'LS-03', process: 'MIXING', component: 'GEARBOX', vi: 'Hộp giảm tốc máy trộn 02', zh: '混炼机02减速机', eq: 'TBR-MIX-02', warn: 75, crit: 90, start: 61, end: 64 },
  { code: 'LS-04', process: 'MIXING', component: 'BEARING', vi: 'Ổ trục máy trộn PCR 01', zh: 'PCR混炼机01轴承', eq: 'PCR-MIX-01', warn: 70, crit: 85, start: 58, end: 74 },
  { code: 'ED-01', process: 'EXTRUSION', component: 'MOTOR', vi: 'Động cơ máy đùn 01', zh: '挤出机01电机', eq: 'TBR-EXP-01', warn: 80, crit: 95, start: 70, end: 73 },
  { code: 'ED-02', process: 'EXTRUSION', component: 'ELECTRICAL', vi: 'Tủ biến tần máy đùn 01', zh: '挤出机01变频柜', eq: 'TBR-EXP-01', warn: 70, crit: 90, start: 52, end: 55 },
  { code: 'ED-03', process: 'EXTRUSION', component: 'GEARBOX', vi: 'Hộp số máy đùn 02', zh: '挤出机02齿轮箱', eq: 'TBR-EXP-02', warn: 75, crit: 90, start: 63, end: 79 },
  { code: 'TH-01', process: 'BUILDING', component: 'ELECTRICAL', vi: 'Tủ điện máy thành hình 05', zh: '成型机05电柜', eq: null, warn: 70, crit: 90, start: 45, end: 47 },
  { code: 'TH-02', process: 'BUILDING', component: 'MOTOR', vi: 'Động cơ servo trống thành hình 05', zh: '成型机05成型鼓伺服电机', eq: null, warn: 80, crit: 95, start: 60, end: 62 },
  { code: 'TH-03', process: 'BUILDING', component: 'BEARING', vi: 'Ổ trục giá cấp bố máy thành hình 05', zh: '成型机05供料架轴承', eq: null, warn: 70, crit: 85, start: 50, end: 52 },
  { code: 'LH-01', process: 'CURING', component: 'ELECTRICAL', vi: 'Tủ điện máy lưu hóa 01', zh: '硫化机01电柜', eq: 'TBR-CUR-01', warn: 70, crit: 90, start: 55, end: 84 },
  { code: 'LH-02', process: 'CURING', component: 'MOTOR', vi: 'Động cơ bơm trạm thủy lực máy lưu hóa 02', zh: '硫化机02液压站电机', eq: 'TBR-CUR-02', warn: 80, crit: 95, start: 68, end: 70 },
  { code: 'LH-03', process: 'CURING', component: 'HYDRAULIC', vi: 'Van thủy lực điều khiển khuôn máy lưu hóa PCR 01', zh: 'PCR硫化机01模具液压阀', eq: 'PCR-CUR-01', warn: 60, crit: 75, start: 45, end: 48 }
]

const CAUSES: Array<[string, string, string, string]> = [
  ['Kẹt ổ bi động cơ', '电机轴承卡死', 'Thay ổ bi, bổ sung mỡ', '更换轴承并补充润滑脂'],
  ['Rò dầu thủy lực ở van', '阀门液压油泄漏', 'Thay phớt van', '更换阀门密封'],
  ['Đứt dây curoa', '皮带断裂', 'Thay dây curoa mới', '更换新皮带'],
  ['Quá nhiệt tủ điện', '电柜过热', 'Siết lại đấu nối, vệ sinh quạt tủ', '紧固接线并清洁柜扇'],
  ['Hỏng cảm biến nhiệt', '温度传感器故障', 'Thay cảm biến', '更换传感器'],
  ['Rung lớn hộp số', '齿轮箱振动大', 'Căn chỉnh đồng tâm khớp nối', '重新对中联轴器']
]

export async function seedMaintenance(): Promise<void> {
  const existing = await db.query('SELECT (SELECT COUNT(*) FROM process_thermal_points)::int AS p, (SELECT COUNT(*) FROM breakdowns)::int AS b')
  if (Number(existing[0].p) > 0 || Number(existing[0].b) > 0) return
  const eqRows = await db.query('SELECT id, code FROM equipment')
  if (!eqRows.length) return
  const eq: Record<string, number> = {}
  eqRows.forEach((r) => (eq[String(r.code)] = Number(r.id)))
  const userRows = await db.query("SELECT id FROM users WHERE username IN ('rcl', 'admin') ORDER BY username DESC LIMIT 1")
  const userId = userRows.length ? Number(userRows[0].id) : null
  const rnd = mulberry32(20261219)
  const now = new Date()
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))

  // --- thermal points, weekly readings and illustrative images ---------------
  const imageDir = path.join(config.uploadsDir, 'process-thermal')
  fs.mkdirSync(imageDir, { recursive: true })
  let images = 0
  for (const [index, p] of POINTS.entries()) {
    const rows = await db.query(
      'INSERT INTO process_thermal_points (code, process, component, name_vi, name_zh, equipment_id, warn_c, crit_c, is_demo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE) RETURNING id',
      [p.code, p.process, p.component, p.vi, p.zh, p.eq ? eq[p.eq] ?? null : null, p.warn, p.crit]
    )
    const pointId = Number(rows[0].id)
    for (let i = 0; i < 8; i++) {
      const k = i / 7
      const temp = Math.round((p.start + (p.end - p.start) * k * k + (i < 7 ? (rnd() - 0.5) * 2 : 0)) * 10) / 10
      const ambient = Math.round((30 + (rnd() - 0.5) * 3) * 10) / 10
      const date = isoDay(shift(today, (i - 7) * 7 - 1))
      const r = await db.query(
        'INSERT INTO process_thermal_readings (point_id, measured_date, temp_max, temp_ambient, note, entered_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [pointId, date, temp, ambient, i === 7 ? 'DEMO' : null, userId]
      )
      const level = temp >= p.crit ? 2 : temp >= p.warn ? 1 : 0
      // the latest reading of every point has a picture, the two before it too when the point is abnormal
      if (i === 7 || (level > 0 && i >= 5)) {
        const file = path.join(imageDir, 'demo-' + p.code + '-' + date + '.png')
        const png = thermalPicture(index + 3, temp, p.crit, p.component === 'ELECTRICAL')
        fs.writeFileSync(file, png)
        await db.query(
          'INSERT INTO attachments (entity_type, entity_id, file_name, file_path, mime_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          ['process_thermal_reading', Number(r[0].id), 'DEMO-' + p.code + '-' + date + '.png', file, 'image/png', png.length, userId]
        )
        images++
      }
    }
  }

  // --- breakdowns over the last six months (fewer and shorter over time) -----
  const pool = Object.keys(eq).filter((c) => /MIX|EXP|CUR|CAL/.test(c))
  let breakdowns = 0
  for (let m = 5; m >= 0; m--) {
    const count = Math.max(1, 5 - Math.floor((5 - m) * 0.6))
    for (let k = 0; k < count; k++) {
      const day = 2 + Math.floor(rnd() * 25)
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - m, day, 6 + Math.floor(rnd() * 12), Math.floor(rnd() * 60)))
      if (start.getTime() > Date.now()) continue
      const repair = Math.max(0.5, (2 + m * 0.35) * (0.5 + rnd()))
      const open = m === 0 && k === count - 1
      const end = open ? null : new Date(start.getTime() + repair * 3600000)
      const cause = CAUSES[Math.floor(rnd() * CAUSES.length)]
      const ym = isoDay(start).slice(0, 7).replace('-', '')
      breakdowns++
      await db.query(
        'INSERT INTO breakdowns (code, equipment_id, started_at, ended_at, cause_vi, cause_zh, action_vi, action_zh, is_demo, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9)',
        ['BD-' + ym + '-' + String(k + 1).padStart(3, '0'), eq[pool[Math.floor(rnd() * pool.length)]], start.toISOString(), end ? end.toISOString() : null, cause[0], cause[1], open ? null : cause[2], open ? null : cause[3], userId]
      )
    }
  }
  console.log('[seed] DEMO maintenance data: thermal points=' + POINTS.length + ' images=' + images + ' breakdowns=' + breakdowns)
}
