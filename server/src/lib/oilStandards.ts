import { db } from '../db/index.js'

/**
 * Oil acceptance standards by grade / 按油品等级的检测标准.
 *
 * "limit" columns are the maximum allowed values of the lubrication team's
 * standard sheet (标准): viscosity 40 °C ±10 % of the ISO VG grade, TAN ≤ 0.5 mgKOH/g,
 * flash point ≥ 200 °C, water ≤ 500 mg/kg (0.05 %) for hydraulic oil and ≤ 0.5 % for
 * gear oil as written in the monthly result sheets.
 *
 * Cleanliness: NAS 1638 has been inactive for new designs since 2001 and is replaced by
 * SAE AS4059; suppliers still report NAS classes, so the limit stays in NAS. Hydraulic
 * stations with gear / vane pumps at low and medium pressure target ISO 4406 20/18/15
 * (≈ NAS 9), high pressure 19/17/14 (≈ NAS 8): warning above NAS 8, limit NAS 9,
 * serious above NAS 11. Gear oils are not judged on cleanliness.
 *
 * warn / crit bands are proposals that the team can change on the oil master page.
 * Status rule (lib/status.ts): > warn = YELLOW, > limit = ORANGE, > crit = RED.
 */

export type ParamCode = 'VISCOSITY_40' | 'TAN' | 'WATER' | 'FLASH_POINT' | 'NAS'

export const PARAMS: Record<ParamCode, { vi: string; zh: string; unit: string; method: string | null }> = {
  VISCOSITY_40: { vi: 'Độ nhớt động học ở 40°C', zh: '40°C 运动粘度', unit: 'mm²/s', method: 'ASTM D445' },
  TAN: { vi: 'Chỉ số axit (TAN)', zh: '酸值 (TAN)', unit: 'mgKOH/g', method: 'ASTM D664' },
  WATER: { vi: 'Hàm lượng nước', zh: '水分', unit: '%', method: null },
  FLASH_POINT: { vi: 'Điểm chớp cháy', zh: '闪点', unit: '°C', method: 'ASTM D92' },
  NAS: { vi: 'Độ sạch NAS 1638', zh: 'NAS 1638 清洁度', unit: 'cấp / 级', method: 'NAS 1638 (thay thế: SAE AS4059, ISO 4406)' }
}

/** code, limitMin, limitMax, warnMin, warnMax, critMin, critMax */
export type StandardRow = [ParamCode, number | null, number | null, number | null, number | null, number | null, number | null]

const round = (n: number) => Math.round(n * 100) / 100

export function standardsFor(grade: number, hydraulic: boolean): StandardRow[] {
  const water = hydraulic ? 0.05 : 0.5
  const rows: StandardRow[] = [
    ['VISCOSITY_40', round(grade * 0.9), round(grade * 1.1), round(grade * 0.93), round(grade * 1.07), round(grade * 0.85), round(grade * 1.15)],
    ['TAN', null, 0.5, null, 0.45, null, 0.8],
    // hydraulic: standard value ≤ 100 mg/kg (0.01 %) is the warning, 500 mg/kg the limit
    ['WATER', null, water, null, hydraulic ? 0.01 : 0.2, null, water * 2],
    ['FLASH_POINT', 200, null, 210, null, 180, null]
  ]
  if (hydraulic) rows.push(['NAS', null, 9, null, 8, null, 11])
  return rows
}

/** The three grades used in the plant: hydraulic 46, gear 220 and 320. */
export const STANDARD_SET = [
  { code: 'HYD-VG46', grade: 46, hydraulic: true },
  { code: 'GEAR-VG220', grade: 220, hydraulic: false },
  { code: 'GEAR-VG320', grade: 320, hydraulic: false }
] as const

const NOTE =
  'Tiêu chuẩn theo sheet 标准 của bộ phận: độ nhớt ±10%, TAN ≤ 0,5, chớp cháy ≥ 200 °C, nước ≤ 0,05% (thủy lực) / ≤ 0,5% (bánh răng); ' +
  'NAS ≤ 9 (thủy lực, theo NAS 1638 / tương đương ISO 4406 20/18/15). Mức cảnh báo và nguy hiểm là đề xuất, sửa được. / ' +
  '按部门标准表；预警与危险值为建议值，可修改。'

type Query = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>

/** Creates or updates one oil and its standards; existing limits are overwritten. */
export async function upsertOilWithStandards(q: Query, code: string, grade: number, hydraulic: boolean, overwrite: boolean): Promise<number> {
  const found = await q('SELECT id FROM oil_master WHERE code = $1', [code])
  let id: number
  if (found.length) {
    id = Number(found[0].id)
    if (overwrite) {
      await q('UPDATE oil_master SET standard_viscosity = $2, reference_temperature = 40, water_limit = $3, nas_limit = $4, tan_limit = 0.5, notes = $5, updated_at = now() WHERE id = $1',
        [id, grade, hydraulic ? 0.05 : 0.5, hydraulic ? 9 : null, NOTE])
    }
  } else {
    const ins = await q(
      'INSERT INTO oil_master (code, name_vi, name_zh, oil_type, iso_vg, viscosity_grade, standard_viscosity, reference_temperature, water_limit, nas_limit, tan_limit, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,40,$8,$9,0.5,$10) RETURNING id',
      [code, (hydraulic ? 'Dầu thủy lực VG ' : 'Dầu bánh răng VG ') + grade, grade + (hydraulic ? '号液压油' : '号齿轮油'),
        hydraulic ? 'HYDRAULIC_OIL' : 'GEAR_OIL', 'VG' + grade, 'ISO VG ' + grade, grade, hydraulic ? 0.05 : 0.5, hydraulic ? 9 : null, NOTE]
    )
    id = Number(ins[0].id)
  }
  for (const [p, lmin, lmax, wmin, wmax, cmin, cmax] of standardsFor(grade, hydraulic)) {
    const meta = PARAMS[p]
    const type = lmin !== null && lmax !== null ? 'RANGE' : lmax !== null ? 'MAX' : 'MIN'
    await q(
      [
        'INSERT INTO oil_standards (oil_master_id, parameter_code, parameter_name_vi, parameter_name_zh, unit, limit_type, limit_min, limit_max, warn_min, warn_max, crit_min, crit_max, test_method, is_active, notes)',
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE,$14)',
        overwrite
          ? 'ON CONFLICT (oil_master_id, parameter_code) DO UPDATE SET unit=EXCLUDED.unit, limit_type=EXCLUDED.limit_type, limit_min=EXCLUDED.limit_min, limit_max=EXCLUDED.limit_max, warn_min=EXCLUDED.warn_min, warn_max=EXCLUDED.warn_max, crit_min=EXCLUDED.crit_min, crit_max=EXCLUDED.crit_max, test_method=EXCLUDED.test_method, is_active=TRUE, notes=EXCLUDED.notes, updated_at=now()'
          : 'ON CONFLICT (oil_master_id, parameter_code) DO NOTHING'
      ].join('\n'),
      [id, p, meta.vi, meta.zh, meta.unit, type, lmin, lmax, wmin, wmax, cmin, cmax, meta.method, 'Theo bộ tiêu chuẩn dầu VG' + grade]
    )
  }
  if (overwrite && !hydraulic) {
    // gear oil: cleanliness is not judged
    await q("UPDATE oil_standards SET is_active = FALSE, updated_at = now() WHERE oil_master_id = $1 AND parameter_code = 'NAS'", [id])
  }
  return id
}

/** Writes the 46 / 220 / 320 set. Results already entered keep their values; their status follows the new limits. */
export async function applyStandardSet(): Promise<{ oils: string[] }> {
  const q: Query = (sql, params) => db.query(sql, params as unknown[])
  for (const s of STANDARD_SET) await upsertOilWithStandards(q, s.code, s.grade, s.hydraulic, true)
  // keep the stored limits of past results in line with the standard they point to
  await db.query(
    [
      'UPDATE laboratory_results lr SET standard_lower_limit = os.limit_min, standard_upper_limit = os.limit_max',
      'FROM oil_standards os JOIN oil_master om ON om.id = os.oil_master_id',
      'WHERE lr.standard_id = os.id AND om.code = ANY($1::text[])'
    ].join('\n'),
    [STANDARD_SET.map((s) => s.code)]
  )
  return { oils: STANDARD_SET.map((s) => s.code) }
}

const SETTING_KEY = 'oil_standard_set'
const SETTING_VERSION = 1

/** Applies the set once on a database that has not had it yet (first start of this version). */
export async function ensureStandardSet(): Promise<void> {
  const rows = await db.query('SELECT value FROM system_settings WHERE key = $1', [SETTING_KEY])
  const raw = rows[0]?.value
  const v = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (v && Number((v as { version?: number }).version) >= SETTING_VERSION) return
  await applyStandardSet()
  await db.query(
    "INSERT INTO system_settings (key, value, description) VALUES ($1, $2, 'Bộ tiêu chuẩn dầu 46/220/320 / 油品标准') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    [SETTING_KEY, JSON.stringify({ version: SETTING_VERSION, appliedAt: new Date().toISOString() })]
  )
  console.log('[db] oil standard set 46 / 220 / 320 applied')
}
