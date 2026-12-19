import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { clientIp } from '../middleware/auth.js'
import { writeAudit } from '../lib/audit.js'
import { PERMISSIONS } from '../lib/permissions.js'
import {
  buildSignals,
  buildVerdict,
  severityOf,
  TRACKED_PARAMETERS,
  type AnalysisSignal,
  type ResultForAnalysis
} from '../lib/analysis.js'
import { classifyValue } from '../lib/status.js'
import { toDateString } from '../lib/datetime.js'

const router = Router()

type Actor = { userId: number | null; userName: string | null }

function actor(req: unknown): Actor {
  const user = (req as { user?: { id: number; username: string } }).user
  return { userId: user?.id ?? null, userName: user?.username ?? null }
}

/** Results of one sample joined with the standard that was applied. */
const RESULTS_WITH_BOUNDS = [
  'SELECT lr.id, lr.sample_id, lr.parameter_code, lr.parameter_name_vi, lr.parameter_name_zh,',
  '  lr.test_value, lr.unit, lr.test_date, lr.standard_id, lr.remarks, lr.report_no,',
  '  lr.standard_lower_limit, lr.standard_upper_limit,',
  '  os.limit_type, os.warn_min, os.warn_max, os.crit_min, os.crit_max, os.test_method',
  'FROM laboratory_results lr',
  'LEFT JOIN oil_standards os ON os.id = lr.standard_id',
  'WHERE lr.sample_id = $1',
  'ORDER BY lr.parameter_code'
].join('\n')

const SAMPLE_LIST = [
  'SELECT s.id AS sample_id, s.sample_code, s.sampling_date, s.status, s.equipment_id,',
  '  e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
  '  om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh,',
  '  d.code AS department_code, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh',
  'FROM oil_samples s',
  'JOIN equipment e ON e.id = s.equipment_id',
  'JOIN departments d ON d.id = e.department_id',
  'JOIN oil_master om ON om.id = s.oil_master_id'
].join('\n')

function toAnalysisResult(row: Record<string, unknown>): ResultForAnalysis & {
  id: number
  remarks: string | null
  reportNo: string | null
  testDate: string | null
  limitType: string | null
  testMethod: string | null
} {
  return {
    id: Number(row.id),
    parameterCode: String(row.parameter_code),
    parameterNameVi: String(row.parameter_name_vi),
    parameterNameZh: String(row.parameter_name_zh),
    testValue: row.test_value === null ? null : Number(row.test_value),
    unit: row.unit === null ? null : String(row.unit),
    limitMin: row.standard_lower_limit === null ? null : Number(row.standard_lower_limit),
    limitMax: row.standard_upper_limit === null ? null : Number(row.standard_upper_limit),
    warnMin: row.warn_min === null ? null : Number(row.warn_min),
    warnMax: row.warn_max === null ? null : Number(row.warn_max),
    critMin: row.crit_min === null ? null : Number(row.crit_min),
    critMax: row.crit_max === null ? null : Number(row.crit_max),
    remarks: row.remarks === null ? null : String(row.remarks),
    reportNo: row.report_no === null ? null : String(row.report_no),
    testDate: row.test_date === null ? null : String(row.test_date),
    limitType: row.limit_type === null ? null : String(row.limit_type),
    testMethod: row.test_method === null ? null : String(row.test_method)
  }
}

/** Previous measurement of the same parameter on the same equipment. */
async function previousValues(equipmentId: number, sampleId: number, date: string): Promise<Record<string, number | null>> {
  const rows = await db.query(
    [
      'SELECT lr.parameter_code, lr.test_value',
      'FROM laboratory_results lr',
      'JOIN oil_samples s ON s.id = lr.sample_id',
      'WHERE s.equipment_id = $1 AND s.id <> $2 AND s.sampling_date < $3',
      'ORDER BY s.sampling_date DESC, lr.id DESC'
    ].join('\n'),
    [equipmentId, sampleId, date]
  )
  const values: Record<string, number | null> = {}
  const seen = new Set<string>()
  for (const row of rows) {
    const code = String(row.parameter_code)
    if (seen.has(code)) continue
    seen.add(code)
    values[code] = row.test_value === null ? null : Number(row.test_value)
  }
  return values
}

function summarise(signals: AnalysisSignal[]) {
  return {
    red: signals.filter((signal) => signal.severity === 'RED').length,
    orange: signals.filter((signal) => signal.severity === 'ORANGE').length,
    yellow: signals.filter((signal) => signal.severity === 'YELLOW').length
  }
}

/**
 * GET /api/analysis - overall oil condition of the plant.
 * Every number comes from the real measurement tables.
 */
router.get(
  '/',
  requirePermission(PERMISSIONS.ANALYSIS_VIEW),
  asyncHandler(async (req, res) => {
    const query = req.query as Record<string, string | undefined>
    const limit = Math.min(Number(query.limit ?? 120), 500)
    const sampleRows = await db.query(
      SAMPLE_LIST + ' ORDER BY s.sampling_date DESC, s.id DESC LIMIT ' + limit
    )
    const sampleIds = sampleRows.map((row) => Number(row.sample_id))
    if (!sampleIds.length) {
      res.json({
        kpi: {
          samplesAnalyzed: 0,
          green: 0,
          yellow: 0,
          orange: 0,
          red: 0,
          pendingStandard: 0,
          equipmentCount: 0,
          equipmentAtRisk: 0,
          openAbnormalties: 0,
          criticalOpenAbnormalties: 0
        },
        bySeverity: [],
        signals: []
      })
      return
    }

    const resultRows = await db.query(
      RESULTS_WITH_BOUNDS.replace('WHERE lr.sample_id = $1', 'WHERE lr.sample_id = ANY($1)'),
      [sampleIds]
    )
    const resultsBySample = new Map<number, ReturnType<typeof toAnalysisResult>[]>()
    for (const row of resultRows) {
      const parsed = toAnalysisResult(row)
      const sampleId = Number(row.sample_id)
      const list = resultsBySample.get(sampleId) ?? []
      list.push(parsed)
      resultsBySample.set(sampleId, list)
    }

    const previousCache = new Map<number, Record<string, number | null>>()
    const equipmentMap = new Map<number, {
      equipmentId: number
      equipmentCode: string
      equipmentNameVi: string
      equipmentNameZh: string
      departmentCode: string
      departmentNameVi: string
      departmentNameZh: string
      worst: 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'PENDING_STANDARD'
      samples: number
      lastSamplingDate: string | null
      parameters: string[]
    }>()

    let green = 0
    let yellow = 0
    let orange = 0
    let red = 0
    let pendingStandard = 0
    const allSignals: Array<{
      sampleId: number
      sampleCode: string
      samplingDate: string
      equipmentCode: string
      equipmentNameVi: string
      equipmentNameZh: string
      oilCode: string
      condition: string
      signal: AnalysisSignal
    }> = []

    for (const sample of sampleRows) {
      const sampleId = Number(sample.sample_id)
      const results = resultsBySample.get(sampleId) ?? []
      if (!results.length) continue

      const previous = previousCache.get(sampleId) ?? (await previousValues(
        Number(sample.equipment_id),
        sampleId,
        toDateString(sample.sampling_date) ?? ''
      ))
      previousCache.set(sampleId, previous)

      const analysisResults: ResultForAnalysis[] = results.map((item) => ({
        parameterCode: item.parameterCode,
        parameterNameVi: item.parameterNameVi,
        parameterNameZh: item.parameterNameZh,
        testValue: item.testValue,
        unit: item.unit,
        limitMin: item.limitMin,
        limitMax: item.limitMax,
        warnMin: item.warnMin,
        warnMax: item.warnMax,
        critMin: item.critMin,
        critMax: item.critMax
      }))
      const signals = buildSignals(analysisResults, previous)
      const pending = results.filter(
        (item) => item.limitMin === null && item.limitMax === null
      ).length
      const verdict = buildVerdict(signals, pending)

      if (verdict.condition === 'GREEN') green += 1
      else if (verdict.condition === 'YELLOW') yellow += 1
      else if (verdict.condition === 'ORANGE') orange += 1
      else if (verdict.condition === 'RED') red += 1
      else pendingStandard += 1

      const entry = equipmentMap.get(Number(sample.equipment_id)) ?? {
        equipmentId: Number(sample.equipment_id),
        equipmentCode: String(sample.equipment_code),
        equipmentNameVi: String(sample.equipment_name_vi),
        equipmentNameZh: String(sample.equipment_name_zh),
        departmentCode: String(sample.department_code),
        departmentNameVi: String(sample.department_name_vi),
        departmentNameZh: String(sample.department_name_zh),
        worst: 'GREEN' as 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'PENDING_STANDARD',
        samples: 0,
        lastSamplingDate: null as string | null,
        parameters: [] as string[]
      }
      entry.samples += 1
      if (!entry.lastSamplingDate || (toDateString(sample.sampling_date) ?? '') > entry.lastSamplingDate) {
        entry.lastSamplingDate = toDateString(sample.sampling_date) ?? ''
      }
      const rank: Record<string, number> = { GREEN: 0, PENDING_STANDARD: 0, YELLOW: 1, ORANGE: 2, RED: 3 }
      if (rank[verdict.condition] > rank[entry.worst]) entry.worst = verdict.condition
      signals.forEach((signal) => {
        if (!entry.parameters.includes(signal.parameterCode)) entry.parameters.push(signal.parameterCode)
        allSignals.push({
          sampleId,
          sampleCode: String(sample.sample_code),
          samplingDate: toDateString(sample.sampling_date) ?? '',
          equipmentCode: String(sample.equipment_code),
          equipmentNameVi: String(sample.equipment_name_vi),
          equipmentNameZh: String(sample.equipment_name_zh),
          oilCode: String(sample.oil_code),
          condition: verdict.condition,
          signal
        })
      })
      equipmentMap.set(Number(sample.equipment_id), entry)
    }

    const abnormalityRows = await db.query(
      [
        "SELECT COUNT(*)::int AS total,",
        "  COUNT(*) FILTER (WHERE status <> 'CLOSED')::int AS open,",
        "  COUNT(*) FILTER (WHERE status <> 'CLOSED' AND severity = 'RED')::int AS critical",
        'FROM abnormality_records'
      ].join('\n')
    )

    const bySeverity = Array.from(equipmentMap.values())
      .sort((a, b) => {
        const rank: Record<string, number> = { GREEN: 0, PENDING_STANDARD: 0, YELLOW: 1, ORANGE: 2, RED: 3 }
        return rank[b.worst] - rank[a.worst] || (b.lastSamplingDate ?? '').localeCompare(a.lastSamplingDate ?? '')
      })
      .slice(0, 40)

    res.json({
      kpi: {
        samplesAnalyzed: green + yellow + orange + red + pendingStandard,
        green,
        yellow,
        orange,
        red,
        pendingStandard,
        equipmentCount: equipmentMap.size,
        equipmentAtRisk: Array.from(equipmentMap.values()).filter((item) => item.worst === 'ORANGE' || item.worst === 'RED').length,
        openAbnormalties: Number(abnormalityRows[0]?.open ?? 0),
        criticalOpenAbnormalties: Number(abnormalityRows[0]?.critical ?? 0)
      },
      bySeverity,
      signals: allSignals.slice(0, 40),
      trackedParameters: TRACKED_PARAMETERS
    })
  })
)

/**
 * GET /api/analysis/samples/:id - full analysis of one sample:
 * classification, comparison with the previous test round, signals and
 * the recommended extra inspections.
 */
router.get(
  '/samples/:id',
  requirePermission(PERMISSIONS.ANALYSIS_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const sampleRows = await db.query(SAMPLE_LIST + ' WHERE s.id = $1', [id])
    if (!sampleRows.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy mẫu dầu / 未找到油样' })
      return
    }
    const sample = sampleRows[0]
    const results = (await db.query(RESULTS_WITH_BOUNDS, [id])).map(toAnalysisResult)
    const previous = await previousValues(Number(sample.equipment_id), id, toDateString(sample.sampling_date) ?? '')

    const signals = buildSignals(
      results.map((item) => ({
        parameterCode: item.parameterCode,
        parameterNameVi: item.parameterNameVi,
        parameterNameZh: item.parameterNameZh,
        testValue: item.testValue,
        unit: item.unit,
        limitMin: item.limitMin,
        limitMax: item.limitMax,
        warnMin: item.warnMin,
        warnMax: item.warnMax,
        critMin: item.critMin,
        critMax: item.critMax
      })),
      previous
    )
    const pending = results.filter((item) => item.limitMin === null && item.limitMax === null).length
    const verdict = buildVerdict(signals, pending)

    const comparison = results.map((item) => {
      const previousValue = previous[item.parameterCode] ?? null
      const delta = item.testValue === null || previousValue === null ? null : item.testValue - previousValue
      return {
        parameterCode: item.parameterCode,
        parameterNameVi: item.parameterNameVi,
        parameterNameZh: item.parameterNameZh,
        unit: item.unit,
        testValue: item.testValue,
        previousValue,
        delta,
        limitMin: item.limitMin,
        limitMax: item.limitMax,
        condition: classifyValue(item.testValue, {
          limitMin: item.limitMin,
          limitMax: item.limitMax,
          warnMin: item.warnMin,
          warnMax: item.warnMax,
          critMin: item.critMin,
          critMax: item.critMax
        }),
        previousCondition: classifyValue(previousValue, {
          limitMin: item.limitMin,
          limitMax: item.limitMax,
          warnMin: item.warnMin,
          warnMax: item.warnMax,
          critMin: item.critMin,
          critMax: item.critMax
        })
      }
    })

    res.json({
      sample: {
        id: Number(sample.sample_id),
        sampleCode: String(sample.sample_code),
        samplingDate: toDateString(sample.sampling_date) ?? '',
        equipmentCode: String(sample.equipment_code),
        equipmentNameVi: String(sample.equipment_name_vi),
        equipmentNameZh: String(sample.equipment_name_zh),
        departmentCode: String(sample.department_code),
        departmentNameVi: String(sample.department_name_vi),
        departmentNameZh: String(sample.department_name_zh),
        oilCode: String(sample.oil_code),
        oilNameVi: String(sample.oil_name_vi),
        oilNameZh: String(sample.oil_name_zh)
      },
      verdict,
      signals,
      results: comparison
    })
  })
)

/**
 * GET /api/analysis/equipment/:id - condition history of one equipment.
 */
router.get(
  '/equipment/:id',
  requirePermission(PERMISSIONS.ANALYSIS_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const equipment = await db.query(
      [
        'SELECT e.id, e.code, e.name_vi, e.name_zh, d.name_vi AS department_name_vi,',
        '  d.name_zh AS department_name_zh, om.code AS oil_code, om.name_vi AS oil_name_vi,',
        '  om.name_zh AS oil_name_zh',
        'FROM equipment e',
        'JOIN departments d ON d.id = e.department_id',
        'LEFT JOIN oil_master om ON om.id = e.oil_master_id',
        'WHERE e.id = $1'
      ].join('\n'),
      [id]
    )
    if (!equipment.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy thiết bị / 未找到设备' })
      return
    }
    const sampleRows = await db.query(
      SAMPLE_LIST + ' WHERE s.equipment_id = $1 ORDER BY s.sampling_date DESC, s.id DESC LIMIT 40',
      [id]
    )
    const sampleIds = sampleRows.map((row) => Number(row.sample_id))
    const resultRows = sampleIds.length
      ? await db.query(
          RESULTS_WITH_BOUNDS.replace('WHERE lr.sample_id = $1', 'WHERE lr.sample_id = ANY($1)'),
          [sampleIds]
        )
      : []
    const bySample = new Map<number, ReturnType<typeof toAnalysisResult>[]>()
    for (const row of resultRows) {
      const sampleId = Number(row.sample_id)
      const list = bySample.get(sampleId) ?? []
      list.push(toAnalysisResult(row))
      bySample.set(sampleId, list)
    }

    const history = []
    for (const sample of sampleRows) {
      const sampleId = Number(sample.sample_id)
      const results = bySample.get(sampleId) ?? []
      if (!results.length) continue
      const previous = await previousValues(id, sampleId, toDateString(sample.sampling_date) ?? '')
      const signals = buildSignals(
        results.map((item) => ({
          parameterCode: item.parameterCode,
          parameterNameVi: item.parameterNameVi,
          parameterNameZh: item.parameterNameZh,
          testValue: item.testValue,
          unit: item.unit,
          limitMin: item.limitMin,
          limitMax: item.limitMax,
          warnMin: item.warnMin,
          warnMax: item.warnMax,
          critMin: item.critMin,
          critMax: item.critMax
        })),
        previous
      )
      const pending = results.filter((item) => item.limitMin === null && item.limitMax === null).length
      const verdict = buildVerdict(signals, pending)
      history.push({
        sampleId,
        sampleCode: String(sample.sample_code),
        samplingDate: toDateString(sample.sampling_date) ?? '',
        condition: verdict.condition,
        signalCount: verdict.signalCount,
        signals: signals.slice(0, 3)
      })
    }

    res.json({
      equipment: {
        id: Number(equipment[0].id),
        code: String(equipment[0].code),
        nameVi: String(equipment[0].name_vi),
        nameZh: String(equipment[0].name_zh),
        departmentNameVi: String(equipment[0].department_name_vi),
        departmentNameZh: String(equipment[0].department_name_zh),
        oilCode: equipment[0].oil_code === null ? null : String(equipment[0].oil_code),
        oilNameVi: equipment[0].oil_name_vi === null ? null : String(equipment[0].oil_name_vi),
        oilNameZh: equipment[0].oil_name_zh === null ? null : String(equipment[0].oil_name_zh)
      },
      history,
      summary: summarise(history.flatMap((item) => item.signals))
    })
  })
)

export default router
