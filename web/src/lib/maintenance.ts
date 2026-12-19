import { DEMO_MODE } from './demo'
/** Types and labels of the maintenance modules / 设备保全模块 (thermal per process, breakdowns, monthly report). */

export type Level = 'OK' | 'WARN' | 'CRIT'
export type Bi = { vi: string; zh: string }

export const PROCESSES = ['MIXING', 'EXTRUSION', 'BUILDING', 'CURING'] as const
export const THERMAL_COMPONENTS = ['ELECTRICAL', 'MOTOR', 'GEARBOX', 'BEARING', 'HYDRAULIC', 'OTHER'] as const

export const PROCESS_LABEL: Record<string, Bi> = {
  MIXING: { vi: 'Luyện su', zh: '密炼' },
  EXTRUSION: { vi: 'Ép đùn', zh: '挤出' },
  BUILDING: { vi: 'Thành hình', zh: '成型' },
  CURING: { vi: 'Lưu hóa', zh: '硫化' }
}

export const COMPONENT_LABEL: Record<string, Bi> = {
  ELECTRICAL: { vi: 'Đấu nối điện', zh: '电气接点' },
  MOTOR: { vi: 'Thân động cơ', zh: '电机本体' },
  GEARBOX: { vi: 'Hộp giảm tốc', zh: '减速机' },
  BEARING: { vi: 'Ổ trục', zh: '轴承' },
  HYDRAULIC: { vi: 'Thủy lực', zh: '液压' },
  OTHER: { vi: 'Khác', zh: '其他' }
}

/** Default limits offered when a new point is created; the engineer can change them. */
export const DEFAULT_LIMITS: Record<string, { warn: number; crit: number }> = {
  ELECTRICAL: { warn: 70, crit: 90 },
  MOTOR: { warn: 80, crit: 95 },
  GEARBOX: { warn: 75, crit: 90 },
  BEARING: { warn: 70, crit: 85 },
  HYDRAULIC: { warn: 60, crit: 75 },
  OTHER: { warn: 70, crit: 90 }
}

export const LEVEL: Record<Level, { vi: string; zh: string; cls: string; tile: string; dot: string }> = {
  CRIT: { vi: 'Nguy hiểm', zh: '危险', cls: 'bg-red-50 text-red-700 ring-red-600/20', tile: 'border-red-200 bg-red-50/60', dot: 'bg-red-600' },
  WARN: { vi: 'Cảnh báo', zh: '警告', cls: 'bg-amber-50 text-amber-800 ring-amber-600/30', tile: 'border-amber-200 bg-amber-50/60', dot: 'bg-amber-500' },
  OK: { vi: 'Bình thường', zh: '正常', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', tile: 'border-emerald-200 bg-emerald-50/60', dot: 'bg-emerald-500' }
}
export const LEVEL_RANK: Record<string, number> = { CRIT: 3, WARN: 2, OK: 1 }

export type ThermalPointRow = {
  id: number
  code: string
  process: string
  component: string
  nameVi: string
  nameZh: string
  warnC: number
  critC: number
  notes: string | null
  equipmentId: number | null
  equipmentCode: string | null
  equipmentVi: string | null
  equipmentZh: string | null
  latest: { id: number; date: string; tempMax: number; tempAmbient: number | null; rise: number | null; level: Level | null; imageId: number | null } | null
  previous: { date: string; tempMax: number } | null
  change: number | null
  readings: number
  images: number
}

export type ThermalOverview = {
  summary: { points: number; measured: number; notMeasured: number; ok: number; warn: number; crit: number }
  byProcess: Array<{ process: string; points: number; measured: number; warn: number; crit: number }>
  points: ThermalPointRow[]
  sources: string[]
}

export type ThermalReadingRow = {
  id: number
  date: string
  tempMax: number
  tempAmbient: number | null
  note: string | null
  enteredBy: string | null
  images: Array<{ id: number; name: string }>
}

export type EquipmentOption = { id: number; code: string; nameVi: string; nameZh: string }

export type BreakdownRow = {
  id: number
  code: string
  equipmentId: number | null
  equipmentCode: string
  equipmentVi: string
  equipmentZh: string
  location: string | null
  section: string | null
  note: string | null
  imported: boolean
  startedAt: string
  endedAt: string | null
  repairHours: number | null
  causeVi: string
  causeZh: string | null
  actionVi: string | null
  actionZh: string | null
}

/** mttr in minutes, mtbf in hours */
export type KpiMonth = { month: string; breakdowns: number; repairHours: number; mttr: number | null; mtbf: number | null; mtbfBasis?: 'runtime' | 'equipment' }

export type SectionStat = {
  section: string
  breakdowns: number
  minutes: number
  mttr: number | null
  runtimeHours: number | null
  mtbf: number | null
  reportedCount: number | null
  reportedMinutes: number | null
}

export type ImportPreviewRow = {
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
  alreadyImported: boolean
}

export type ImportPreview = {
  month: string
  sheets: { name: string; rows: number; skipped: number; headerFound: boolean }[]
  rows: ImportPreviewRow[]
  runtime: { month: string; section: string; runtimeHours: number; reportedCount: number | null; reportedMinutes: number | null }[]
  matchedEquipment: number
  distinctMachines: number
  demoBreakdowns: number
}
export type KpiResponse = { equipmentCount: number; months: KpiMonth[]; sources: string[] }

export type MonthlyReport = {
  month: string
  generatedAt: string
  summary: {
    thermalPoints: number
    thermalMeasured: number
    thermalWarn: number
    thermalCrit: number
    vibrationMeasured: number
    vibrationC: number
    vibrationD: number
    breakdowns: number
    repairHours: number
    mttr: number | null
    mtbf: number | null
  }
  byProcess: Array<{ process: string; vi: string; zh: string; points: number; measured: number; warn: number; crit: number }>
  thermal: Array<{
    id: number
    code: string
    process: string
    component: string
    nameVi: string
    nameZh: string
    warnC: number
    critC: number
    date: string | null
    tempMax: number | null
    change: number | null
    level: Level | null
    imageId: number | null
    actionVi: string | null
    actionZh: string | null
  }>
  vibration: Array<{ machineCode: string; machineVi: string; machineZh: string; position: string; date: string | null; max: number | null; grade: string | null; changePct: number | null; actionVi: string; actionZh: string }>
  breakdowns: BreakdownRow[]
  sections: SectionStat[]
  kpi: KpiMonth[]
  plan: Bi[]
  sources: string[]
}

export const thermalImageUrl = (id: number) =>
  DEMO_MODE ? new URL('demo/images/' + id + '.png', document.baseURI).toString() : '/api/maintenance/thermal/images/' + id

export const levelOf = (temp: number | null, warn: number, crit: number): Level | null =>
  temp === null || Number.isNaN(temp) ? null : temp >= crit ? 'CRIT' : temp >= warn ? 'WARN' : 'OK'

export const todayLocal = (): string => {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

export const fmt = (v: number | null | undefined, d = 1): string => (v === null || v === undefined ? '—' : String(Math.round(v * 10 ** d) / 10 ** d))
