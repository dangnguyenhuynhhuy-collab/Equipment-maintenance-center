import { db } from './index.js'
import { hashPassword } from '../lib/password.js'
import { ensureBootstrapAdmin } from './migrate.js'
import { type RoleCode } from '../lib/permissions.js'
import { config } from '../config.js'
import { seedMaintenance } from './seedMaintenance.js'

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

function mulberry32(seedValue: number) {
  let a = seedValue >>> 0
  return function random(): number {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rnd = mulberry32(20261206)

function pick<T>(list: T[]): T {
  return list[Math.floor(rnd() * list.length) % list.length]
}

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits)
  return Math.round(value * factor) / factor
}

async function insertMany(table: string, columns: string[], rows: unknown[][], chunk = 200): Promise<void> {
  if (!rows.length) return
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk)
    const values: unknown[] = []
    const tuples = slice.map((row) => {
      const placeholders = row.map((value) => {
        values.push(value)
        return '$' + values.length
      })
      return '(' + placeholders.join(', ') + ')'
    })
    await db.query(
      'INSERT INTO ' + table + ' (' + columns.join(', ') + ') VALUES ' + tuples.join(', '),
      values
    )
  }
}

type ParamSpec = {
  code: string
  name_vi: string
  name_zh: string
  unit: string
  nominal: number
  drift: number
  noise: number
  limitMin?: number | null
  limitMax?: number | null
  warnMin?: number | null
  warnMax?: number | null
  critMin?: number | null
  critMax?: number | null
  method: string
}

type OilSpec = {
  code: string
  name_vi: string
  name_zh: string
  brand: string
  oil_type: string
  iso_vg: string
  viscosity_grade: string
  manufacturer: string
  standard_viscosity: number | null
  reference_temperature: number | null
  water_limit: number | null
  nas_limit: number | null
  tan_limit: number | null
  params: ParamSpec[]
}

/* ------------------------------------------------------------------ */
/* master data                                                        */
/* ------------------------------------------------------------------ */

const OIL_SPECS: OilSpec[] = [
  {
    code: 'HYD-320',
    name_vi: 'Dầu thủy lực ISO VG 320',
    name_zh: '液压油 ISO VG 320',
    brand: 'Shell Tellus S2 MX 320',
    oil_type: 'HYDRAULIC_OIL',
    iso_vg: '320',
    viscosity_grade: 'ISO VG 320',
    manufacturer: 'Shell',
    standard_viscosity: 320,
    reference_temperature: 40,
    water_limit: 0.05,
    nas_limit: 19,
    tan_limit: 1.5,
    params: [
      { code: 'VISCOSITY_40', name_vi: 'Độ nhớt động ở 40°C', name_zh: '40°C 运动粘度', unit: 'mm²/s', nominal: 320, drift: 10.6667, noise: 1.8, limitMin: 305, limitMax: 335, warnMin: 312, warnMax: 328, critMin: 298, critMax: 340, method: 'ASTM D445' },
      { code: 'VISCOSITY_100', name_vi: 'Độ nhớt động ở 100°C', name_zh: '100°C 运动粘度', unit: 'mm²/s', nominal: 32, drift: 1.3333, noise: 0.25, limitMin: 30, limitMax: 34, warnMin: 31, warnMax: 33, critMin: 29, critMax: 35, method: 'ASTM D445' },
      { code: 'VI', name_vi: 'Chỉ số độ nhớt (VI)', name_zh: '粘度指数 VI', unit: '-', nominal: 98, drift: 6.6667, noise: 1.2, limitMin: 88, limitMax: 108, warnMin: 93, warnMax: 104, critMin: 82, critMax: 112, method: 'ASTM D2270' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.012, drift: 0.024, noise: 0.004, limitMax: 0.05, warnMax: 0.03, critMax: 0.09, method: 'ASTM D6304' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.55, drift: 0.6, noise: 0.06, limitMax: 1.5, warnMax: 1, critMax: 2, method: 'ASTM D664' },
      { code: 'TBN', name_vi: 'Chỉ số bazơ (TBN)', name_zh: '总碱值 TBN', unit: 'mgKOH/g', nominal: 1.35, drift: 0.4667, noise: 0.05, limitMin: 0.8, warnMin: 1, critMin: 0.6, method: 'ASTM D2896' },
      { code: 'FLASH_POINT', name_vi: 'Nhiệt độ bắt cháy mở', name_zh: '闪点', unit: '°C', nominal: 236, drift: 21.3333, noise: 2.5, limitMin: 200, warnMin: 220, critMin: 190, method: 'ASTM D92' },
      { code: 'DENSITY_15', name_vi: 'Khối lượng riêng ở 15°C', name_zh: '15°C 密度', unit: 'g/cm³', nominal: 0.885, drift: 0.012, noise: 0.0009, limitMin: 0.87, limitMax: 0.9, warnMin: 0.876, warnMax: 0.894, critMin: 0.865, critMax: 0.905, method: 'ASTM D4052' },
      { code: 'NAS', name_vi: 'Mã độ sạch NAS', name_zh: 'NAS 清洁度等级', unit: '-', nominal: 17, drift: 1.3333, noise: 0.4, limitMax: 19, warnMax: 18, critMax: 21, method: 'ISO 4406' },
      { code: 'ISO4406_18', name_vi: 'ISO 4406 (≥4µm)', name_zh: 'ISO 4406 (≥4μm)', unit: '-', nominal: 14, drift: 1.3333, noise: 0.3, limitMax: 16, warnMax: 15, critMax: 18, method: 'ISO 4406' },
      { code: 'OXIDATION', name_vi: 'Độ oxy hóa', name_zh: '氧化安定性', unit: 'abs/cm', nominal: 10, drift: 4.0, noise: 1.2, limitMax: 15, warnMax: 13, critMax: 20, method: 'ASTM D3352' },
      { code: 'WEAR_FE', name_vi: 'Kim loại mòn Fe', name_zh: '磨损金属 Fe', unit: 'ppm', nominal: 3, drift: 4.0, noise: 0.9, limitMax: 10, warnMax: 6, critMax: 15, method: 'ASTM D5185' }
    ]
  },
  {
    code: 'GEAR-220',
    name_vi: 'Dầu hộp số ISO VG 220',
    name_zh: '齿轮油 ISO VG 220',
    brand: 'Shell Spirax S5 220',
    oil_type: 'GEAR_OIL',
    iso_vg: '220',
    viscosity_grade: 'ISO VG 220',
    manufacturer: 'Shell',
    standard_viscosity: 220,
    reference_temperature: 40,
    water_limit: 0.05,
    nas_limit: 19,
    tan_limit: 2,
    params: [
      { code: 'VISCOSITY_40', name_vi: 'Độ nhớt động ở 40°C', name_zh: '40°C 运动粘度', unit: 'mm²/s', nominal: 220, drift: 8.0, noise: 1.4, limitMin: 210, limitMax: 230, warnMin: 214, warnMax: 226, critMin: 204, critMax: 232, method: 'ASTM D445' },
      { code: 'VISCOSITY_100', name_vi: 'Độ nhớt động ở 100°C', name_zh: '100°C 运动粘度', unit: 'mm²/s', nominal: 19.4, drift: 1.0667, noise: 0.2, limitMin: 18, limitMax: 21, warnMin: 18.6, warnMax: 20.4, critMin: 17.2, critMax: 21.8, method: 'ASTM D445' },
      { code: 'VI', name_vi: 'Chỉ số độ nhớt (VI)', name_zh: '粘度指数 VI', unit: '-', nominal: 96, drift: 8.0, noise: 1.1, limitMin: 85, limitMax: 106, warnMin: 90, warnMax: 102, critMin: 80, critMax: 110, method: 'ASTM D2270' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.015, drift: 0.02, noise: 0.005, limitMax: 0.05, warnMax: 0.03, critMax: 0.1, method: 'ASTM D6304' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.7, drift: 0.9333, noise: 0.08, limitMax: 2, warnMax: 1.4, critMax: 2.6, method: 'ASTM D664' },
      { code: 'FLASH_POINT', name_vi: 'Nhiệt độ bắt cháy mở', name_zh: '闪点', unit: '°C', nominal: 244, drift: 21.3333, noise: 3, limitMin: 210, warnMin: 228, critMin: 198, method: 'ASTM D92' },
      { code: 'NAS', name_vi: 'Mã độ sạch NAS', name_zh: 'NAS 清洁度等级', unit: '-', nominal: 17, drift: 1.3333, noise: 0.4, limitMax: 19, warnMax: 18, critMax: 21, method: 'ISO 4406' },
      { code: 'ISO4406_18', name_vi: 'ISO 4406 (≥4µm)', name_zh: 'ISO 4406 (≥4μm)', unit: '-', nominal: 13, drift: 2.6667, noise: 0.3, limitMax: 16, warnMax: 15, critMax: 18, method: 'ISO 4406' },
      { code: 'OXIDATION', name_vi: 'Độ oxy hóa', name_zh: '氧化安定性', unit: 'abs/cm', nominal: 9, drift: 4.0, noise: 1.3, limitMax: 15, warnMax: 12, critMax: 20, method: 'ASTM D3352' },
      { code: 'WEAR_FE', name_vi: 'Kim loại mòn Fe', name_zh: '磨损金属 Fe', unit: 'ppm', nominal: 4, drift: 4.0, noise: 1, limitMax: 12, warnMax: 7, critMax: 18, method: 'ASTM D5185' }
    ]
  },
  {
    code: 'GEAR-68',
    name_vi: 'Dầu hộp số ISO VG 68',
    name_zh: '齿轮油 ISO VG 68',
    brand: 'Shell Spirax S2 GX 68',
    oil_type: 'GEAR_OIL',
    iso_vg: '68',
    viscosity_grade: 'ISO VG 68',
    manufacturer: 'Shell',
    standard_viscosity: 68,
    reference_temperature: 40,
    water_limit: 0.05,
    nas_limit: 18,
    tan_limit: 2,
    params: [
      { code: 'VISCOSITY_40', name_vi: 'Độ nhớt động ở 40°C', name_zh: '40°C 运动粘度', unit: 'mm²/s', nominal: 68, drift: 3.3333, noise: 0.8, limitMin: 64, limitMax: 72, warnMin: 65.5, warnMax: 70.5, critMin: 62, critMax: 73, method: 'ASTM D445' },
      { code: 'VI', name_vi: 'Chỉ số độ nhớt (VI)', name_zh: '粘度指数 VI', unit: '-', nominal: 97, drift: 9.3333, noise: 1.2, limitMin: 85, limitMax: 108, warnMin: 90, warnMax: 104, critMin: 80, critMax: 112, method: 'ASTM D2270' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.01, drift: 0.0267, noise: 0.004, limitMax: 0.05, warnMax: 0.03, critMax: 0.09, method: 'ASTM D6304' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.8, drift: 0.8, noise: 0.09, limitMax: 2, warnMax: 1.4, critMax: 2.6, method: 'ASTM D664' },
      { code: 'NAS', name_vi: 'Mã độ sạch NAS', name_zh: 'NAS 清洁度等级', unit: '-', nominal: 16, drift: 1.3333, noise: 0.4, limitMax: 18, warnMax: 17, critMax: 20, method: 'ISO 4406' },
      { code: 'WEAR_FE', name_vi: 'Kim loại mòn Fe', name_zh: '磨损金属 Fe', unit: 'ppm', nominal: 5, drift: 4.0, noise: 1.1, limitMax: 14, warnMax: 8, critMax: 20, method: 'ASTM D5185' }
    ]
  },
  {
    code: 'COMP-100',
    name_vi: 'Dầu nén 100',
    name_zh: '压缩机油 ISO VG 100',
    brand: 'Atlas Copco GA 100',
    oil_type: 'COMPRESSOR_OIL',
    iso_vg: '100',
    viscosity_grade: 'ISO VG 100',
    manufacturer: 'Atlas Copco',
    standard_viscosity: 100,
    reference_temperature: 40,
    water_limit: 0.05,
    nas_limit: 17,
    tan_limit: 1,
    params: [
      { code: 'VISCOSITY_40', name_vi: 'Độ nhớt động ở 40°C', name_zh: '40°C 运动粘度', unit: 'mm²/s', nominal: 100, drift: 4.0, noise: 1, limitMin: 95, limitMax: 106, warnMin: 97, warnMax: 104, critMin: 92, critMax: 108, method: 'ASTM D445' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.012, drift: 0.0173, noise: 0.004, limitMax: 0.05, warnMax: 0.025, critMax: 0.08, method: 'ASTM D6304' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.35, drift: 0.4667, noise: 0.05, limitMax: 1, warnMax: 0.7, critMax: 1.5, method: 'ASTM D664' },
      { code: 'SOX', name_vi: 'Nhiệt độ đầu bình quyển (SOX)', name_zh: '旋转器出口温度', unit: '°C', nominal: 78, drift: 10.6667, noise: 1.8, limitMax: 95, warnMax: 86, critMax: 105, method: 'ISO 1217' },
      { code: 'SLUDGE', name_vi: 'Độ lắng cặn', name_zh: '油泥含量', unit: 'mg/L', nominal: 40, drift: 53.3333, noise: 8, limitMax: 120, warnMax: 80, critMax: 180, method: 'ASTM D802' },
      { code: 'NAS', name_vi: 'Mã độ sạch NAS', name_zh: 'NAS 清洁度等级', unit: '-', nominal: 15, drift: 1.3333, noise: 0.4, limitMax: 17, warnMax: 16, critMax: 19, method: 'ISO 4406' }
    ]
  },
  {
    code: 'TURB-68',
    name_vi: 'Dầu tuabin ISO VG 68',
    name_zh: '汽轮机油 ISO VG 68',
    brand: 'Mobil DTE Oil BB',
    oil_type: 'TURBINE_OIL',
    iso_vg: '68',
    viscosity_grade: 'ISO VG 68',
    manufacturer: 'ExxonMobil',
    standard_viscosity: 68,
    reference_temperature: 40,
    water_limit: 0.05,
    nas_limit: 16,
    tan_limit: 0.3,
    params: [
      { code: 'VISCOSITY_40', name_vi: 'Độ nhớt động ở 40°C', name_zh: '40°C 运动粘度', unit: 'mm²/s', nominal: 68, drift: 2.6667, noise: 0.6, limitMin: 65, limitMax: 71, warnMin: 66, warnMax: 70, critMin: 63, critMax: 72, method: 'ASTM D445' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.008, drift: 0.016, noise: 0.003, limitMax: 0.05, warnMax: 0.02, critMax: 0.07, method: 'ASTM D6304' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.12, drift: 0.1067, noise: 0.02, limitMax: 0.3, warnMax: 0.2, critMax: 0.45, method: 'ASTM D664' },
      { code: 'TBN', name_vi: 'Chỉ số bazơ (TBN)', name_zh: '总碱值 TBN', unit: 'mgKOH/g', nominal: 0.75, drift: 0.2667, noise: 0.03, limitMin: 0.4, warnMin: 0.55, critMin: 0.3, method: 'ASTM D2896' },
      { code: 'NAS', name_vi: 'Mã độ sạch NAS', name_zh: 'NAS 清洁度等级', unit: '-', nominal: 14, drift: 1.3333, noise: 0.3, limitMax: 16, warnMax: 15, critMax: 18, method: 'ISO 4406' },
      { code: 'OXIDATION', name_vi: 'Độ oxy hóa', name_zh: '氧化安定性', unit: 'abs/cm', nominal: 5, drift: 5.3333, noise: 0.9, limitMax: 12, warnMax: 9, critMax: 16, method: 'ASTM D3352' }
    ]
  },
  {
    code: 'CIRC-460',
    name_vi: 'Dầu tuần hoàn ISO VG 460',
    name_zh: '循环油 ISO VG 460',
    brand: 'Shell Omala S4 GX 460',
    oil_type: 'CIRCULATING_OIL',
    iso_vg: '460',
    viscosity_grade: 'ISO VG 460',
    manufacturer: 'Shell',
    standard_viscosity: 460,
    reference_temperature: 40,
    water_limit: 0.1,
    nas_limit: 19,
    tan_limit: 1.5,
    params: [
      { code: 'VISCOSITY_40', name_vi: 'Độ nhớt động ở 40°C', name_zh: '40°C 运动粘度', unit: 'mm²/s', nominal: 460, drift: 20.0, noise: 2.6, limitMin: 435, limitMax: 485, warnMin: 445, warnMax: 475, critMin: 425, critMax: 495, method: 'ASTM D445' },
      { code: 'VI', name_vi: 'Chỉ số độ nhớt (VI)', name_zh: '粘度指数 VI', unit: '-', nominal: 95, drift: 6.6667, noise: 1.3, limitMin: 85, limitMax: 107, warnMin: 90, warnMax: 103, critMin: 80, critMax: 111, method: 'ASTM D2270' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.02, drift: 0.04, noise: 0.006, limitMax: 0.1, warnMax: 0.05, critMax: 0.16, method: 'ASTM D6304' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.6, drift: 0.6, noise: 0.07, limitMax: 1.5, warnMax: 1.05, critMax: 2.1, method: 'ASTM D664' },
      { code: 'NAS', name_vi: 'Mã độ sạch NAS', name_zh: 'NAS 清洁度等级', unit: '-', nominal: 17, drift: 1.3333, noise: 0.4, limitMax: 19, warnMax: 18, critMax: 21, method: 'ISO 4406' },
      { code: 'OXIDATION', name_vi: 'Độ oxy hóa', name_zh: '氧化安定性', unit: 'abs/cm', nominal: 9, drift: 4.0, noise: 1.4, limitMax: 15, warnMax: 12, critMax: 20, method: 'ASTM D3352' },
      { code: 'WEAR_FE', name_vi: 'Kim loại mòn Fe', name_zh: '磨损金属 Fe', unit: 'ppm', nominal: 4, drift: 5.3333, noise: 1, limitMax: 12, warnMax: 8, critMax: 18, method: 'ASTM D5185' }
    ]
  },
  {
    code: 'GREASE-LI',
    name_vi: 'Mỡ bôi trơn cầu chủng Lithium NLGI 2',
    name_zh: '锂基润滑脂 NLGI 2',
    brand: 'Shell Gadus S2 V1000 2',
    oil_type: 'GREASE',
    iso_vg: '-',
    viscosity_grade: 'NLGI 2',
    manufacturer: 'Shell',
    standard_viscosity: null,
    reference_temperature: null,
    water_limit: 0.1,
    nas_limit: null,
    tan_limit: 0.5,
    params: [
      { code: 'CONSISTENCY', name_vi: 'Độ đặc (NLGI)', name_zh: '稠度 NLGI', unit: '-', nominal: 2, drift: 0.4, noise: 0.08, limitMin: 1.5, limitMax: 2.5, warnMin: 1.7, warnMax: 2.3, critMin: 1.3, critMax: 2.7, method: 'ASTM D217' },
      { code: 'PENETRATION_60', name_vi: 'Độ kim thâm 60g', name_zh: '60g 针入度', unit: '1/10 mm', nominal: 265, drift: 40.0, noise: 5, limitMin: 220, limitMax: 295, warnMin: 235, warnMax: 285, critMin: 200, critMax: 310, method: 'ASTM D217' },
      { code: 'DROP_POINT', name_vi: 'Nhiệt độ nhỏ giọt', name_zh: '滴点', unit: '°C', nominal: 198, drift: 21.3333, noise: 3, limitMin: 170, warnMin: 182, critMin: 160, method: 'ASTM D6184' },
      { code: 'WATER', name_vi: 'Hàm lượng nước', name_zh: '水分含量', unit: '%', nominal: 0.04, drift: 0.04, noise: 0.008, limitMax: 0.1, warnMax: 0.07, critMax: 0.2, method: 'ASTM D2215' },
      { code: 'TAN', name_vi: 'Chỉ số acid (TAN)', name_zh: '总酸值 TAN', unit: 'mgKOH/g', nominal: 0.2, drift: 0.2, noise: 0.03, limitMax: 0.5, warnMax: 0.35, critMax: 0.8, method: 'ASTM D664' }
    ]
  }
]

type EquipmentSpec = {
  code: string
  name_vi: string
  name_zh: string
  type: string
  oil: string
  dept: string
  capacity: number
  points: Array<{ code: string; name_vi: string; name_zh: string; location: string }>
}

const EQUIPMENT_SPECS: EquipmentSpec[] = [
  { code: 'PCR-MIX-01', name_vi: 'Máy trộn cao su 01', name_zh: '混炼机 01', type: 'MIXER', oil: 'CIRC-460', dept: 'PCR-MIX', capacity: 3200, points: [{ code: 'PCR-MIX-01-P1', name_vi: 'Bể trộn', name_zh: '混炼槽', location: 'Bể trộn số 1' }] },
  { code: 'PCR-MIX-02', name_vi: 'Máy trộn cao su 02', name_zh: '混炼机 02', type: 'MIXER', oil: 'CIRC-460', dept: 'PCR-MIX', capacity: 3200, points: [{ code: 'PCR-MIX-02-P1', name_vi: 'Bể trộn', name_zh: '混炼槽', location: 'Bể trộn số 2' }] },
  { code: 'PCR-EXP-01', name_vi: 'Máy đùn 01', name_zh: '挤出机 01', type: 'EXTRUDER', oil: 'GEAR-220', dept: 'PCR-MIX', capacity: 600, points: [{ code: 'PCR-EXP-01-P1', name_vi: 'Hộp số trục chính', name_zh: '主机传动箱', location: 'Hộp số trục A' }] },
  { code: 'PCR-EXP-02', name_vi: 'Máy đùn 02', name_zh: '挤出机 02', type: 'EXTRUDER', oil: 'GEAR-220', dept: 'PCR-MIX', capacity: 600, points: [{ code: 'PCR-EXP-02-P1', name_vi: 'Hộp số trục chính', name_zh: '主机传动箱', location: 'Hộp số trục A' }] },
  { code: 'PCR-CUR-01', name_vi: 'Máy ép lưu hóa 01', name_zh: '硫化机 01', type: 'CURE_PRESS', oil: 'HYD-320', dept: 'PCR-VULC', capacity: 1200, points: [{ code: 'PCR-CUR-01-P1', name_vi: 'Bể tĩnh thủy lực', name_zh: '液压站油箱', location: 'Bể tĩnh chính' }, { code: 'PCR-CUR-01-P2', name_vi: 'Hộp số van', name_zh: '阀箱', location: 'Van xuất' }] },
  { code: 'PCR-CUR-02', name_vi: 'Máy ép lưu hóa 02', name_zh: '硫化机 02', type: 'CURE_PRESS', oil: 'HYD-320', dept: 'PCR-VULC', capacity: 1200, points: [{ code: 'PCR-CUR-02-P1', name_vi: 'Bể tĩnh thủy lực', name_zh: '液压站油箱', location: 'Bể tĩnh chính' }] },
  { code: 'PCR-CUR-03', name_vi: 'Máy ép lưu hóa 03', name_zh: '硫化机 03', type: 'CURE_PRESS', oil: 'HYD-320', dept: 'PCR-VULC', capacity: 1200, points: [{ code: 'PCR-CUR-03-P1', name_vi: 'Bể tĩnh thủy lực', name_zh: '液压站油箱', location: 'Bể tĩnh chính' }] },
  { code: 'PCR-FIN-01', name_vi: 'Máy hoàn thiện 01', name_zh: '终炼机 01', type: 'FINISHER', oil: 'GEAR-68', dept: 'PCR-VULC', capacity: 260, points: [{ code: 'PCR-FIN-01-P1', name_vi: 'Hộp số trục', name_zh: '传动轴箱', location: 'Hộp số A' }] },
  { code: 'PCR-CAL-01', name_vi: 'Máy cán 01', name_zh: '压延机 01', type: 'CALENDER', oil: 'CIRC-460', dept: 'PCR-PREP', capacity: 1800, points: [{ code: 'PCR-CAL-01-P1', name_vi: 'Bể trục', name_zh: '辊筒油箱', location: 'Bể trục số 1' }] },
  { code: 'PCR-UTL-01', name_vi: 'Trạm khí nén 01', name_zh: '空压站 01', type: 'COMPRESSOR', oil: 'COMP-100', dept: 'PCR-TECH', capacity: 400, points: [{ code: 'PCR-UTL-01-P1', name_vi: 'Bể dầu nén', name_zh: '压缩机油箱', location: 'Bể chính' }] },
  { code: 'PCR-GRS-01', name_vi: 'Cục trục chính máy ép 01', name_zh: '硫化机主轴承 01', type: 'BEARING', oil: 'GREASE-LI', dept: 'PCR-VULC', capacity: 12, points: [{ code: 'PCR-GRS-01-P1', name_vi: 'Vòng bi lăn', name_zh: '滚动轴承', location: 'Trục chính' }] },
  { code: 'TBR-MIX-01', name_vi: 'Máy trộn cao su 01', name_zh: '混炼机 01', type: 'MIXER', oil: 'CIRC-460', dept: 'TBR-MIX', capacity: 4000, points: [{ code: 'TBR-MIX-01-P1', name_vi: 'Bể trộn', name_zh: '混炼槽', location: 'Bể trộn số 1' }] },
  { code: 'TBR-MIX-02', name_vi: 'Máy trộn cao su 02', name_zh: '混炼机 02', type: 'MIXER', oil: 'CIRC-460', dept: 'TBR-MIX', capacity: 4000, points: [{ code: 'TBR-MIX-02-P1', name_vi: 'Bể trộn', name_zh: '混炼槽', location: 'Bể trộn số 2' }] },
  { code: 'TBR-EXP-01', name_vi: 'Máy đùn 01', name_zh: '挤出机 01', type: 'EXTRUDER', oil: 'GEAR-220', dept: 'TBR-MIX', capacity: 900, points: [{ code: 'TBR-EXP-01-P1', name_vi: 'Hộp số trục chính', name_zh: '主机传动箱', location: 'Hộp số trục A' }] },
  { code: 'TBR-EXP-02', name_vi: 'Máy đùn 02', name_zh: '挤出机 02', type: 'EXTRUDER', oil: 'GEAR-220', dept: 'TBR-MIX', capacity: 900, points: [{ code: 'TBR-EXP-02-P1', name_vi: 'Hộp số trục chính', name_zh: '主机传动箱', location: 'Hộp số trục A' }] },
  { code: 'TBR-CUR-01', name_vi: 'Máy ép lưu hóa 01', name_zh: '硫化机 01', type: 'CURE_PRESS', oil: 'HYD-320', dept: 'TBR-VULC', capacity: 1600, points: [{ code: 'TBR-CUR-01-P1', name_vi: 'Bể tĩnh thủy lực', name_zh: '液压站油箱', location: 'Bể tĩnh chính' }, { code: 'TBR-CUR-01-P2', name_vi: 'Hộp số van', name_zh: '阀箱', location: 'Van xuất' }] },
  { code: 'TBR-CUR-02', name_vi: 'Máy ép lưu hóa 02', name_zh: '硫化机 02', type: 'CURE_PRESS', oil: 'HYD-320', dept: 'TBR-VULC', capacity: 1600, points: [{ code: 'TBR-CUR-02-P1', name_vi: 'Bể tĩnh thủy lực', name_zh: '液压站油箱', location: 'Bể tĩnh chính' }] },
  { code: 'TBR-FIN-01', name_vi: 'Máy hoàn thiện 01', name_zh: '终炼机 01', type: 'FINISHER', oil: 'GEAR-68', dept: 'TBR-VULC', capacity: 320, points: [{ code: 'TBR-FIN-01-P1', name_vi: 'Hộp số trục', name_zh: '传动轴箱', location: 'Hộp số A' }] },
  { code: 'TBR-CAL-01', name_vi: 'Máy cán 01', name_zh: '压延机 01', type: 'CALENDER', oil: 'CIRC-460', dept: 'TBR-PREP', capacity: 2200, points: [{ code: 'TBR-CAL-01-P1', name_vi: 'Bể trục', name_zh: '辊筒油箱', location: 'Bể trục số 1' }] },
  { code: 'TBR-UTL-01', name_vi: 'Trạm khí nén 01', name_zh: '空压站 01', type: 'COMPRESSOR', oil: 'COMP-100', dept: 'TBR-TECH', capacity: 600, points: [{ code: 'TBR-UTL-01-P1', name_vi: 'Bể dầu nén', name_zh: '压缩机油箱', location: 'Bể chính' }] },
  { code: 'TBR-CHL-01', name_vi: 'Hệ thống làm mát 01', name_zh: '冷却系统 01', type: 'CHILLER', oil: 'TURB-68', dept: 'TBR-TECH', capacity: 900, points: [{ code: 'TBR-CHL-01-P1', name_vi: 'Bể tuabin', name_zh: '汽轮机油箱', location: 'Bể tuabin chính' }] },
  { code: 'TBR-GRS-01', name_vi: 'Cục trục chính máy ép 01', name_zh: '硫化机主轴承 01', type: 'BEARING', oil: 'GREASE-LI', dept: 'TBR-VULC', capacity: 12, points: [{ code: 'TBR-GRS-01-P1', name_vi: 'Vòng bi lăn', name_zh: '滚动轴承', location: 'Trục chính' }] }
]

const FACTORIES = [
  { code: 'PCR', name_vi: 'Nhà máy lốp xe du lịch (PCR)', name_zh: '乘用车轮胎工厂 (PCR)', address: 'Khu công nghiệp số 1, Hải Phòng' },
  { code: 'TBR', name_vi: 'Nhà máy lốp xe tải (TBR)', name_zh: '卡客车轮胎工厂 (TBR)', address: 'Khu công nghiệp số 2, Hải Phòng' }
]

const DEPARTMENTS = [
  { code: 'PCR-MIX', factory: 'PCR', name_vi: 'Phân xưởng trộn cao su', name_zh: 'PCR 混炼车间' },
  { code: 'PCR-VULC', factory: 'PCR', name_vi: 'Phân xưởng lưu hóa', name_zh: 'PCR 硫化车间' },
  { code: 'PCR-PREP', factory: 'PCR', name_vi: 'Phân xưởng chuẩn bị nguyên liệu', name_zh: 'PCR 原材料车间' },
  { code: 'PCR-TECH', factory: 'PCR', name_vi: 'Bộ phận kỹ thuật - RCL', name_zh: 'PCR 工艺技术部 (RCL)' },
  { code: 'TBR-MIX', factory: 'TBR', name_vi: 'Phân xưởng trộn cao su', name_zh: 'TBR 混炼车间' },
  { code: 'TBR-VULC', factory: 'TBR', name_vi: 'Phân xưởng lưu hóa', name_zh: 'TBR 硫化车间' },
  { code: 'TBR-PREP', factory: 'TBR', name_vi: 'Phân xưởng chuẩn bị nguyên liệu', name_zh: 'TBR 原材料车间' },
  { code: 'TBR-TECH', factory: 'TBR', name_vi: 'Bộ phận kỹ thuật - RCL', name_zh: 'TBR 工艺技术部 (RCL)' }
]

const LINES = [
  { code: 'PCR-MIX-L1', dept: 'PCR-MIX', name_vi: 'Dây chuyền trộn 1', name_zh: '混炼线 1' },
  { code: 'PCR-MIX-L2', dept: 'PCR-MIX', name_vi: 'Dây chuyền trộn 2', name_zh: '混炼线 2' },
  { code: 'PCR-VULC-L1', dept: 'PCR-VULC', name_vi: 'Dây chuyền lưu hóa 1', name_zh: '硫化线 1' },
  { code: 'PCR-VULC-L2', dept: 'PCR-VULC', name_vi: 'Dây chuyền lưu hóa 2', name_zh: '硫化线 2' },
  { code: 'PCR-PREP-L1', dept: 'PCR-PREP', name_vi: 'Dây chuyền chuẩn bị 1', name_zh: '准备线 1' },
  { code: 'PCR-TECH-L1', dept: 'PCR-TECH', name_vi: 'Dây chuyền kỹ thuật 1', name_zh: '技术线 1' },
  { code: 'TBR-MIX-L1', dept: 'TBR-MIX', name_vi: 'Dây chuyền trộn 1', name_zh: '混炼线 1' },
  { code: 'TBR-MIX-L2', dept: 'TBR-MIX', name_vi: 'Dây chuyền trộn 2', name_zh: '混炼线 2' },
  { code: 'TBR-VULC-L1', dept: 'TBR-VULC', name_vi: 'Dây chuyền lưu hóa 1', name_zh: '硫化线 1' },
  { code: 'TBR-VULC-L2', dept: 'TBR-VULC', name_vi: 'Dây chuyền lưu hóa 2', name_zh: '硫化线 2' },
  { code: 'TBR-PREP-L1', dept: 'TBR-PREP', name_vi: 'Dây chuyền chuẩn bị 1', name_zh: '准备线 1' },
  { code: 'TBR-TECH-L1', dept: 'TBR-TECH', name_vi: 'Dây chuyền kỹ thuật 1', name_zh: '技术线 1' }
]

const USERS = [
  { username: 'admin', full_name: 'Quản trị hệ thống', role: 'ADMIN' as RoleCode, email: 'admin@oac.local', dept: 'PCR-TECH' },
  { username: 'rcl', full_name: 'Nguyễn Minh Tuấn', role: 'RCL_ENGINEER' as RoleCode, email: 'rcl@oac.local', dept: 'PCR-TECH' },
  { username: 'lab', full_name: 'Trương Thị Hồng', role: 'LABORATORY' as RoleCode, email: 'lab@oac.local', dept: 'PCR-TECH' },
  { username: 'viewer', full_name: 'Lê Quốc Bảo', role: 'VIEWER' as RoleCode, email: 'viewer@oac.local', dept: 'TBR-TECH' }
]

export const DEMO_PASSWORD = 'Oac@2026'

/* ------------------------------------------------------------------ */
/* seed                                                               */
/* ------------------------------------------------------------------ */

export async function runSeed(options?: { force?: boolean }): Promise<void> {
  // the check is on the business data, not on the users: an empty database
  // already owns the bootstrap administrator created by the migration
  const existing = await db.query('SELECT COUNT(*)::int AS c FROM oil_master')
  const businessRows = Number(existing[0]?.c ?? 0)
  if (businessRows > 0 && !options?.force) {
    console.log('[seed] database already contains data, skipping')
    return
  }

  const today = new Date('2026-12-06T08:00:00Z')
  const isoDate = (d: Date) => d.toISOString().slice(0, 10)

  // --- roles (provisioned by the migration, re-read here) --------------
  const roleIds: Record<string, number> = {}
  const roleRows = await db.query('SELECT id, code FROM roles')
  roleRows.forEach((row) => {
    roleIds[String(row.code)] = Number(row.id)
  })

  // --- factories / departments / lines --------------------------------
  const factoryIds: Record<string, number> = {}
  await insertMany(
    'factories',
    ['code', 'name_vi', 'name_zh', 'address'],
    FACTORIES.map((f) => [f.code, f.name_vi, f.name_zh, f.address])
  )
  for (const f of FACTORIES) {
    const rows = await db.query('SELECT id FROM factories WHERE code = $1', [f.code])
    factoryIds[f.code] = Number(rows[0].id)
  }

  const deptIds: Record<string, number> = {}
  await insertMany(
    'departments',
    ['code', 'name_vi', 'name_zh', 'factory_id'],
    DEPARTMENTS.map((d) => [d.code, d.name_vi, d.name_zh, factoryIds[d.factory]])
  )
  for (const d of DEPARTMENTS) {
    const rows = await db.query('SELECT id FROM departments WHERE code = $1', [d.code])
    deptIds[d.code] = Number(rows[0].id)
  }

  const lineIds: Record<string, number> = {}
  await insertMany(
    'production_lines',
    ['code', 'name_vi', 'name_zh', 'department_id'],
    LINES.map((l) => [l.code, l.name_vi, l.name_zh, deptIds[l.dept]])
  )
  for (const l of LINES) {
    const rows = await db.query('SELECT id FROM production_lines WHERE code = $1', [l.code])
    lineIds[l.code] = Number(rows[0].id)
  }

  // --- users ---------------------------------------------------------
  const userIds: Record<string, number> = {}
  const passwordHash = hashPassword(DEMO_PASSWORD)
  for (const u of USERS) {
    const rows = await db.query(
      'INSERT INTO users (username, password_hash, full_name, email, role_id, department_id, language, is_demo) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE) ON CONFLICT (username) DO NOTHING RETURNING id',
      [u.username, passwordHash, u.full_name, u.email, roleIds[u.role], deptIds[u.dept], 'vi']
    )
    if (rows.length) {
      userIds[u.username] = Number(rows[0].id)
      continue
    }
    // the account already exists (bootstrap administrator): keep its password
    const existingUser = await db.query('SELECT id FROM users WHERE username = $1', [u.username])
    userIds[u.username] = Number(existingUser[0].id)
  }

  // --- oil master + standards ----------------------------------------
  const oilIds: Record<string, number> = {}
  const standardIds: Record<string, number> = {}
  for (const oil of OIL_SPECS) {
    const rows = await db.query(
      'INSERT INTO oil_master (code, name_vi, name_zh, brand, oil_type, iso_vg, viscosity_grade, manufacturer, applicable_equipment, standard_viscosity, reference_temperature, water_limit, nas_limit, tan_limit, is_demo, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE,$15) RETURNING id',
      [
        oil.code, oil.name_vi, oil.name_zh, oil.brand, oil.oil_type, oil.iso_vg, oil.viscosity_grade,
        oil.manufacturer, oil.oil_type + ' / ' + oil.oil_type, oil.standard_viscosity,
        oil.reference_temperature, oil.water_limit, oil.nas_limit, oil.tan_limit,
        'DEMO DATA - Tiêu chuẩn minh hoạ dùng để kiểm thử hệ thống, không dùng cho báo cáo thực tế. / DEMO DATA - 仅用于系统演示测试的标准配置。'
      ]
    )
    const oilId = Number(rows[0].id)
    oilIds[oil.code] = oilId
    for (const p of oil.params) {
      const srows = await db.query(
        'INSERT INTO oil_standards (oil_master_id, parameter_code, parameter_name_vi, parameter_name_zh, unit, limit_type, limit_min, limit_max, warn_min, warn_max, crit_min, crit_max, test_method, is_active, approved_by, approved_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE,$14, now()) RETURNING id',
        [
          oilId, p.code, p.name_vi, p.name_zh, p.unit, 'RANGE',
          p.limitMin ?? null, p.limitMax ?? null, p.warnMin ?? null, p.warnMax ?? null,
          p.critMin ?? null, p.critMax ?? null, p.method, userIds['admin']
        ]
      )
      standardIds[oil.code + '.' + p.code] = Number(srows[0].id)
    }
  }

  // --- equipment + sampling points -----------------------------------
  const equipmentIds: Record<string, number> = {}
  const pointIds: Record<string, number> = {}
  for (const e of EQUIPMENT_SPECS) {
    const dept = DEPARTMENTS.find((d) => d.code === e.dept)!
    const factoryCode = e.dept.split('-')[0]
    const linesForDept = LINES.filter((l) => l.dept === e.dept)
    const line = linesForDept[Math.floor(rnd() * linesForDept.length)]
    const rows = await db.query(
      'INSERT INTO equipment (code, name_vi, name_zh, factory_id, department_id, line_id, equipment_type, oil_master_id, lubrication_point, oil_capacity_l, oil_change_date, status, is_demo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,TRUE) RETURNING id',
      [
        e.code, e.name_vi, e.name_zh, factoryIds[factoryCode], deptIds[e.dept], lineIds[line.code],
        e.type, oilIds[e.oil], e.points.length + ' điểm bôi trơn / ' + e.points.length + ' 个润滑点',
        e.capacity, isoDate(new Date('2026-03-10T00:00:00Z')), 'ACTIVE'
      ]
    )
    const equipmentId = Number(rows[0].id)
    equipmentIds[e.code] = equipmentId
    for (const p of e.points) {
      const prows = await db.query(
        'INSERT INTO sampling_points (code, name_vi, name_zh, equipment_id, location) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [p.code, p.name_vi, p.name_zh, equipmentId, p.location]
      )
      pointIds[p.code] = Number(prows[0].id)
    }
  }

  // --- plans, samples, results ---------------------------------------
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
  const planRows: unknown[][] = []
  const sampleRows: unknown[][] = []
  const resultRows: unknown[][] = []
  const sampleMeta: Array<{ sampleCode: string; equipmentCode: string; oilCode: string; pointCode: string; monthIndex: number; degradation: number }> = []

  let sampleCounter = 0
  let planCounter = 0

  for (const e of EQUIPMENT_SPECS) {
    const oilSpec = OIL_SPECS.find((o) => o.code === e.oil)!
    const equipmentId = equipmentIds[e.code]
    const dept = DEPARTMENTS.find((d) => d.code === e.dept)!
    const factoryCode = e.dept.split('-')[0]
    // A quarter of the equipment is modelled as a "problem unit" with a fast
    // degradation rate so the demo data also contains real warning/critical cases.
    const problemUnit = rnd() < 0.25
    const baseDegradation = 0.03 + rnd() * 0.22
    const monthlyRate = problemUnit ? 0.24 + rnd() * 0.14 : 0.05 + rnd() * 0.08

    for (let m = 0; m < months.length; m++) {
      const monthDate = new Date(months[m] + '-08T00:00:00Z')
      const samplingDay = 5 + Math.floor(rnd() * 14)
      const samplingDate = new Date(monthDate.getTime() + samplingDay * 86400000)
      const degradation = Math.max(0.01, baseDegradation + monthlyRate * m + (rnd() - 0.4) * 0.12)
      // occasional water ingress event (contamination by coolant or bad sealing)
      const waterEvent = rnd() < 0.08

      planCounter += 1
      const planCode = 'PLAN-' + months[m].replace('-', '') + '-' + String(planCounter).padStart(4, '0')
      const plannedTestDate = isoDate(new Date(samplingDate.getTime() + 3 * 86400000))
      const point = e.points[Math.floor(rnd() * e.points.length)]
      const planRowsInsert = [
        planCode, 'MONTHLY', months[m] + '-01', isoDate(new Date(monthDate.getTime() + 27 * 86400000)),
        isoDate(samplingDate), factoryIds[factoryCode], deptIds[e.dept], equipmentId, oilIds[e.oil],
        pointIds[point.code], userIds['rcl'], plannedTestDate, isoDate(samplingDate), 'COMPLETED', true
      ]
      planRows.push(planRowsInsert)

      sampleCounter += 1
      const sampleCode = 'OIL-' + months[m].slice(0, 4) + '-' + String(sampleCounter).padStart(4, '0')
      const samplingPerson = pick(['Nguyễn Văn A', 'Trần Văn B', 'Lê Thị C', 'Phạm Văn D'])
      const laboratory = pick(['Phòng thí nghiệm trực thuộc / 中心化验室', 'Lab QH nhà máy / 工厂中心实验室'])
      sampleRows.push([
        sampleCode, null, isoDate(samplingDate), equipmentId, pointIds[point.code], oilIds[e.oil],
        oilSpec.brand, oilSpec.oil_type, Math.round(1200 + rnd() * 6000), isoDate(new Date('2026-03-10T00:00:00Z')),
        samplingPerson, laboratory, isoDate(new Date(samplingDate.getTime() + 1 * 86400000)),
        'ANALYZED', true, 'DEMO DATA - mẫu minh hoạ'
      ])

      for (const p of oilSpec.params) {
        const noise = (rnd() - 0.5) * p.noise
        let value = round(p.nominal + p.drift * degradation + noise, 4)
        if (waterEvent && p.code === 'WATER' && p.limitMax) {
          value = round(p.limitMax * (1.05 + rnd() * 0.95), 4)
        }
        resultRows.push([
          null, isoDate(new Date(samplingDate.getTime() + 3 * 86400000)), p.code, p.name_vi, p.name_zh,
          value, p.unit, standardIds[oilSpec.code + '.' + p.code],
          p.limitMin ?? null, p.limitMax ?? null, laboratory,
          'LR-' + months[m].replace('-', '') + '-' + String(sampleCounter).padStart(4, '0'),
          null, userIds['lab']
        ])
      }
      sampleMeta.push({
        sampleCode,
        equipmentCode: e.code,
        oilCode: e.oil,
        pointCode: point.code,
        monthIndex: m,
        degradation
      })
    }
  }

  await insertMany(
    'test_plans',
    ['plan_code', 'period_type', 'period_start', 'period_end', 'sampling_date', 'factory_id', 'department_id', 'equipment_id', 'oil_master_id', 'sampling_point_id', 'responsible_user_id', 'planned_test_date', 'actual_sampling_date', 'status', 'is_demo'],
    planRows
  )

  // resolve plan ids after insert so samples can reference their plan
  const planIdByCode = new Map<string, number>()
  const planRowsDb = await db.query('SELECT id, plan_code FROM test_plans ORDER BY id')
  planRowsDb.forEach((row) => planIdByCode.set(String(row.plan_code), Number(row.id)))

  // insert samples with resolvable ids
  const samplesWithIds: unknown[][] = []
  for (let i = 0; i < sampleRows.length; i++) {
    const row = [...sampleRows[i]]
    const sampleCode = String(row[0])
    row[1] = planIdByCode.get(String(planRows[i][0])) ?? null
    samplesWithIds.push(row)
  }
  await insertMany(
    'oil_samples',
    ['sample_code', 'test_plan_id', 'sampling_date', 'equipment_id', 'sampling_point_id', 'oil_master_id', 'oil_brand', 'oil_type', 'operating_hours', 'oil_replacement_date', 'sampling_person', 'laboratory', 'submission_date', 'status', 'is_demo', 'notes'],
    samplesWithIds
  )

  const allSamples = await db.query('SELECT id, sample_code FROM oil_samples ORDER BY id')
  const idByCode = new Map<string, number>()
  allSamples.forEach((row) => idByCode.set(String(row.sample_code), Number(row.id)))

  // results need the real sample id -> rebuild by index order
  const resultRowsWithIds: unknown[][] = []
  let resultIndex = 0
  for (const meta of sampleMeta) {
    const oilSpec = OIL_SPECS.find((o) => o.code === meta.oilCode)!
    const sampleId = idByCode.get(meta.sampleCode)
    for (const p of oilSpec.params) {
      const row = [...resultRows[resultIndex]]
      row[0] = sampleId
      resultRowsWithIds.push(row)
      resultIndex += 1
    }
  }
  await insertMany(
    'laboratory_results',
    ['sample_id', 'test_date', 'parameter_code', 'parameter_name_vi', 'parameter_name_zh', 'test_value', 'unit', 'standard_id', 'standard_lower_limit', 'standard_upper_limit', 'laboratory', 'report_no', 'remarks', 'entered_by'],
    resultRowsWithIds
  )

  // --- current month plans (December, in progress) ---------------------
  const currentPlans: unknown[][] = []
  const statuses = ['PLANNED', 'SAMPLING', 'SUBMITTED', 'TESTING', 'OVERDUE']
  for (let i = 0; i < 26; i++) {
    const e = EQUIPMENT_SPECS[i % EQUIPMENT_SPECS.length]
    const oilSpec = OIL_SPECS.find((o) => o.code === e.oil)!
    const dept = DEPARTMENTS.find((d) => d.code === e.dept)!
    const factoryCode = e.dept.split('-')[0]
    const point = e.points[0]
    const status = statuses[i % statuses.length]
    const day = 1 + Math.floor(rnd() * 5)
    const samplingDate = '2026-12-' + String(day).padStart(2, '0')
    planCounter += 1
    const planCode = 'PLAN-202612-' + String(planCounter).padStart(4, '0')
    currentPlans.push([
      planCode, 'MONTHLY', '2026-12-01', '2026-12-31', samplingDate, factoryIds[factoryCode],
      deptIds[e.dept], equipmentIds[e.code], oilIds[e.oil], pointIds[point.code], userIds['rcl'],
      samplingDate, status === 'SAMPLING' || status === 'SUBMITTED' || status === 'TESTING' ? samplingDate : null,
      status, true
    ])
  }
  await insertMany(
    'test_plans',
    ['plan_code', 'period_type', 'period_start', 'period_end', 'sampling_date', 'factory_id', 'department_id', 'equipment_id', 'oil_master_id', 'sampling_point_id', 'responsible_user_id', 'planned_test_date', 'actual_sampling_date', 'status', 'is_demo'],
    currentPlans
  )

  // --- samples waiting for the laboratory result -----------------------
  const pendingSamples: unknown[][] = []
  let pendingCounter = 0
  for (const e of EQUIPMENT_SPECS.slice(0, 8)) {
    const oilSpec = OIL_SPECS.find((o) => o.code === e.oil)!
    const dept = DEPARTMENTS.find((d) => d.code === e.dept)!
    const factoryCode = e.dept.split('-')[0]
    const point = e.points[0]
    pendingCounter += 1
    const day = 1 + (pendingCounter % 5)
    pendingSamples.push([
      'OIL-2026-' + String(900 + pendingCounter).padStart(4, '0'),
      null,
      '2026-12-' + String(day).padStart(2, '0'),
      equipmentIds[e.code],
      pointIds[point.code],
      oilIds[e.oil],
      oilSpec.brand,
      oilSpec.oil_type,
      Math.round(2000 + rnd() * 4000),
      isoDate(new Date('2026-03-10T00:00:00Z')),
      pick(['Nguyễn Văn A', 'Trần Văn B']),
      pick(['Phòng thí nghiệm trực thuộc / 中心化验室']),
      '2026-12-' + String(day).padStart(2, '0'),
      pendingCounter % 3 === 0 ? 'SUBMITTED' : 'REGISTERED',
      true,
      'DEMO DATA - mẫu đang chờ kết quả kiểm nghiệm'
    ])
  }
  await insertMany(
    'oil_samples',
    ['sample_code', 'test_plan_id', 'sampling_date', 'equipment_id', 'sampling_point_id', 'oil_master_id', 'oil_brand', 'oil_type', 'operating_hours', 'oil_replacement_date', 'sampling_person', 'laboratory', 'submission_date', 'status', 'is_demo', 'notes'],
    pendingSamples
  )

  // --- equipment sampling dates ---------------------------------------
  await db.query(
    "UPDATE equipment SET last_sampling_date = '2026-11-30', next_sampling_date = '2026-12-31'"
  )

  // --- abnormalities --------------------------------------------------
  const abnormalRows = await db.query(
    [
      'SELECT s.id AS sample_id, s.equipment_id, lr.parameter_code, lr.test_value, lr.unit,',
      '       os.limit_min, os.limit_max, os.crit_min, os.crit_max',
      '  FROM laboratory_results lr',
      '  JOIN oil_samples s ON s.id = lr.sample_id',
      '  LEFT JOIN oil_standards os ON os.id = lr.standard_id',
      ' WHERE (os.crit_max IS NOT NULL AND lr.test_value > os.crit_max)',
      '    OR (os.crit_min IS NOT NULL AND lr.test_value < os.crit_min)',
      '    OR (os.limit_max IS NOT NULL AND lr.test_value > os.limit_max)',
      '    OR (os.limit_min IS NOT NULL AND lr.test_value < os.limit_min)',
      ' ORDER BY s.id'
    ].join(' ')
  )

  const severityOf = (row: Record<string, unknown>) => {
    const v = Number(row.test_value)
    const critMax = row.crit_max === null ? null : Number(row.crit_max)
    const critMin = row.crit_min === null ? null : Number(row.crit_min)
    const limitMax = row.limit_max === null ? null : Number(row.limit_max)
    const limitMin = row.limit_min === null ? null : Number(row.limit_min)
    if ((critMax !== null && v > critMax) || (critMin !== null && v < critMin)) return 'RED'
    if ((limitMax !== null && v > limitMax) || (limitMin !== null && v < limitMin)) return 'ORANGE'
    return 'YELLOW'
  }

  const causes = [
    { vi: 'Nước xâm nhập từ hệ thống làm mát hoặc phục hồi bể dầu không kín', zh: '冷却系统或油箱补给密封不良导致水分渗入' },
    { vi: 'Nhiễm bẩn rắn từ môi trường sản xuất, cửa bảo trì không vệ sinh', zh: '生产环境固体污染物侵入，维修开口未清洁' },
    { vi: 'Dầu bị oxy hóa do nhiệt độ vượt khuyến nghị của nhà sản xuất', zh: '运行温度超过油品推荐值导致油品氧化' },
    { vi: 'Cánh trộn/đầu đùn mòn, sinh kim loại mòn trong hệ thống', zh: '混炼桨/机头磨损，产生金属磨粒' },
    { vi: 'Tải trọng vận hành vượt thiết kế, thời gian thay dầu không đúng kế hoạch', zh: '运行负荷超出设计，换油周期未按计划执行' }
  ]
  const inspections = [
    { vi: 'Kiểm tra lại bộ lọc, van xả nước và kín khí bể dầu', zh: '检查过滤器、排水阀及油箱密封' },
    { vi: 'Lấy mẫu lại sau 2 tuần và kiểm tra hạt nhiễm bằng phổ tử sắc', zh: '两周后重新取样并用光谱法检查颗粒污染' },
    { vi: 'Đo nhiệt độ vùng làm việc và kiểm tra hệ thống làm mát', zh: '测量工作区域温度并检查冷却系统' },
    { vi: 'Kiểm tra khe hở chi tiết và thay thế linh kiện mòn', zh: '检查配合间隙并更换磨损件' }
  ]

  const abRows: unknown[][] = []
  const abMeta: Array<{ row: unknown[]; severity: string }> = []
  let abCounter = 0
  const seen = new Set<string>()
  for (const row of abnormalRows) {
    const key = String(row.sample_id) + ':' + String(row.parameter_code)
    if (seen.has(key)) continue
    seen.add(key)
    const severity = severityOf(row)
    if (severity === 'YELLOW') continue
    abCounter += 1
    if (abCounter > 26) break
    const cause = pick(causes)
    const inspection = pick(inspections)
    const statusCycle = ['OPEN', 'INVESTIGATING', 'ACTION_IN_PROGRESS', 'PENDING_VERIFICATION', 'CLOSED']
    const status = statusCycle[abCounter % statusCycle.length]
    const code = 'ABN-' + months[abCounter % months.length].replace('-', '') + '-' + String(abCounter).padStart(4, '0')
    const planned = new Date('2026-12-01T00:00:00Z')
    planned.setDate(planned.getDate() + 3 + (abCounter % 20))
    const completed = status === 'CLOSED' ? '2026-11-' + String(1 + (abCounter % 28)).padStart(2, '0') : null
    const description =
      severity === 'RED'
        ? 'Giá trị vượt giới hạn nghiêm trọng, cần xử lý khẩn cấp'
        : 'Giá trị vượt giới hạn cho phép, cần kiểm tra và đánh giá'
    const abRow = [
      code, row.sample_id, row.equipment_id, row.parameter_code, row.test_value,
      'Standard cấu hình theo ' + String(row.parameter_code), severity,
      description, severity === 'RED' ? '结果严重超限，需紧急处理' : '结果超出允许范围，需检查评估',
      cause.vi, cause.zh, inspection.vi, inspection.zh, userIds['rcl'],
      isoDate(planned), completed,
      status === 'CLOSED' ? 'Đã cải thiện và kiểm chứng đạt yêu cầu' : null,
      status === 'CLOSED' ? 'Đã cải thiện và kiểm chứng đạt yêu cầu' : null,
      status, true
    ]
    abRows.push(abRow)
    abMeta.push({ row: abRow, severity })
  }
  await insertMany(
    'abnormality_records',
    ['code', 'sample_id', 'equipment_id', 'parameter_code', 'abnormal_value', 'reference_standard', 'severity', 'description_vi', 'description_zh', 'possible_cause', 'possible_cause_zh', 'recommended_inspection', 'recommended_inspection_zh', 'responsible_user_id', 'planned_completion_date', 'actual_completion_date', 'verification_result', 'closed_reason', 'status', 'is_demo'],
    abRows
  )

  // --- corrective actions ---------------------------------------------
  const allAb = await db.query('SELECT id, status FROM abnormality_records ORDER BY id')
  const caRows = allAb.map((ab, idx) => [
    Number(ab.id),
    'Thay lọc dầu và bổ sung dầu cơ sở đúng cấp độ, kiểm tra lại sau 2 tuần',
    '更换滤芯并补充同牌号基础油，两周后复检',
    userIds['rcl'],
    '2026-12-' + String(3 + (idx % 20)).padStart(2, '0'),
    ab.status === 'CLOSED' ? '2026-11-' + String(1 + (idx % 28)).padStart(2, '0') : null,
    ab.status === 'CLOSED' ? 'Kiểm chứng đạt yêu cầu sau xử lý' : null,
    ab.status === 'CLOSED' ? 'COMPLETED' : 'PLANNED'
  ])
  await insertMany(
    'corrective_actions',
    ['abnormality_id', 'action_vi', 'action_zh', 'responsible_user_id', 'planned_date', 'completed_date', 'result_note', 'status'],
    caRows
  )

  // --- system settings --------------------------------------------------
  await insertMany(
    'system_settings',
    ['key', 'value', 'description'],
    [
      ['dataset_mode', JSON.stringify({ mode: 'DEMO', seededAt: new Date().toISOString() }), 'Chế độ dữ liệu / 数据模式: DEMO hoặc EMPTY'],
      ['sample_code_format', JSON.stringify({ prefix: 'OIL', year: 'YYYY', sequence: '0000', separator: '-' }), 'Định dạng mã mẫu / 样品编码格式'],
      ['plan_code_format', JSON.stringify({ prefix: 'PLAN', period: 'YYYYMM', sequence: '0000', separator: '-' }), 'Định dạng mã kế hoạch / 计划编号格式'],
      ['languages', JSON.stringify(['vi', 'zh']), 'Ngôn ngữ hỗ trợ / 支持语言'],
      ['plan_periods', JSON.stringify(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']), 'Kỳ kế hoạch / 计划周期'],
      ['company_name', JSON.stringify({ vi: 'Công ty TNHH SX Lốp xe', zh: '轮胎制造有限公司' }), 'Tên công ty / 公司名称'],
      ['default_locale', JSON.stringify('vi'), 'Ngôn ngữ mặc định / 默认语言']
    ]
  )

  console.log(
    '[seed] DEMO dataset created: roles=' +
      Object.keys(roleIds).length +
      ' factories=' +
      FACTORIES.length +
      ' equipment=' +
      EQUIPMENT_SPECS.length +
      ' oils=' +
      OIL_SPECS.length +
      ' samples=' +
      sampleRows.length +
      ' results=' +
      resultRows.length +
      ' abnormalities=' +
      abRows.length
  )
}

if (process.argv[1] && process.argv[1].endsWith('seed.ts')) {
  runSeed({ force: process.argv.includes('--force') })
    .then(async () => {
      await seedMaintenance()
      // guarantee an administrator even when the database stayed empty
      await ensureBootstrapAdmin()
      await db.close()
      process.exit(0)
    })
    .catch(async (err) => {
      console.error('[seed] failed', err)
      await db.close().catch(() => undefined)
      process.exit(1)
    })
}
