import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'

const router = Router()

/** PostgreSQL DATE -> ISO calendar string (YYYY-MM-DD). */
function fmtDate(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

const filterSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  factoryId: z.coerce.number().int().positive().optional(),
  departmentId: z.coerce.number().int().positive().optional(),
  oilMasterId: z.coerce.number().int().positive().optional(),
  equipmentId: z.coerce.number().int().positive().optional(),
  status: z.enum(['GREEN', 'YELLOW', 'ORANGE', 'RED', 'PENDING']).optional()
})

type Scope = { sampleWhere: string; sampleParams: unknown[]; planWhere: string; planParams: unknown[]; statusWhere: string }

/**
 * Builds the filter conditions used by every dashboard query.
 * Sample scope (date / factory / department / oil / equipment) is applied on
 * oil_samples, the plan scope on test_plans and the condition status filter
 * on the aggregated sample status.
 */
function buildScope(query: Record<string, unknown>): Scope {
  const parsed = filterSchema.parse(query)
  const sampleParams: unknown[] = []
  const conditions: string[] = []

  const addSample = (sql: string, value: unknown) => {
    sampleParams.push(value)
    conditions.push(sql.replace('?', '$' + sampleParams.length))
  }

  if (parsed.from) addSample('s.sampling_date >= ?::date', parsed.from)
  if (parsed.to) addSample('s.sampling_date <= ?::date', parsed.to)
  if (parsed.factoryId) addSample('e.factory_id = ?', parsed.factoryId)
  if (parsed.departmentId) addSample('e.department_id = ?', parsed.departmentId)
  if (parsed.oilMasterId) addSample('s.oil_master_id = ?', parsed.oilMasterId)
  if (parsed.equipmentId) addSample('s.equipment_id = ?', parsed.equipmentId)

  const planParams: unknown[] = []
  const planConditions: string[] = []
  const addPlan = (sql: string, value: unknown) => {
    planParams.push(value)
    planConditions.push(sql.replace('?', '$' + planParams.length))
  }
  if (parsed.from) addPlan('tp.sampling_date >= ?::date', parsed.from)
  if (parsed.to) addPlan('tp.sampling_date <= ?::date', parsed.to)
  if (parsed.factoryId) addPlan('tp.factory_id = ?', parsed.factoryId)
  if (parsed.departmentId) addPlan('tp.department_id = ?', parsed.departmentId)
  if (parsed.oilMasterId) addPlan('tp.oil_master_id = ?', parsed.oilMasterId)
  if (parsed.equipmentId) addPlan('tp.equipment_id = ?', parsed.equipmentId)

  let statusWhere = ''
  switch (parsed.status) {
    case 'GREEN':
      statusWhere = 'AND sev = 0 AND result_count > 0'
      break
    case 'YELLOW':
      statusWhere = 'AND sev = 2'
      break
    case 'ORANGE':
      statusWhere = 'AND sev = 3'
      break
    case 'RED':
      statusWhere = 'AND sev = 4'
      break
    case 'PENDING':
      statusWhere = 'AND result_count = 0'
      break
    default:
      statusWhere = ''
  }

  return {
    sampleWhere: conditions.length ? conditions.join(' AND ') : 'TRUE',
    sampleParams,
    planWhere: planConditions.length ? planConditions.join(' AND ') : 'TRUE',
    planParams,
    statusWhere
  }
}

const CTE = [
  'WITH fs AS (',
  '  SELECT s.id, s.sample_code, s.sampling_date, s.equipment_id, s.oil_master_id, s.status AS sample_status,',
  '         e.code AS equipment_code, e.name_vi AS equipment_name_vi, e.name_zh AS equipment_name_zh,',
  '         e.department_id, e.factory_id,',
  '         d.code AS department_code, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh,',
  '         f.code AS factory_code, f.name_vi AS factory_name_vi, f.name_zh AS factory_name_zh,',
  '         om.code AS oil_code, om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh, om.oil_type, om.is_demo AS oil_is_demo',
  '    FROM oil_samples s',
  '    JOIN equipment e ON e.id = s.equipment_id',
  '    JOIN departments d ON d.id = e.department_id',
  '    JOIN factories f ON f.id = e.factory_id',
  '    JOIN oil_master om ON om.id = s.oil_master_id',
  '   WHERE __WHERE__',
  '), rc AS (',
  '  SELECT lr.sample_id,',
  '         COUNT(*)::int AS result_count,',
  '         COALESCE(MAX(CASE',
  '           WHEN lr.test_value IS NULL THEN 0',
  '           WHEN (os.crit_max IS NOT NULL AND lr.test_value > os.crit_max) THEN 4',
  '           WHEN (os.crit_min IS NOT NULL AND lr.test_value < os.crit_min) THEN 4',
  '           WHEN (os.limit_max IS NOT NULL AND lr.test_value > os.limit_max) THEN 3',
  '           WHEN (os.limit_min IS NOT NULL AND lr.test_value < os.limit_min) THEN 3',
  '           WHEN (os.warn_max IS NOT NULL AND lr.test_value > os.warn_max) THEN 2',
  '           WHEN (os.warn_min IS NOT NULL AND lr.test_value < os.warn_min) THEN 2',
  '           WHEN os.limit_min IS NULL AND os.limit_max IS NULL THEN 1',
  '           ELSE 0 END), 0) AS sev,',
  '         SUM(CASE WHEN os.id IS NULL OR (os.limit_min IS NULL AND os.limit_max IS NULL) THEN 1 ELSE 0 END)::int AS pending_standard_count,',
  "         MAX(CASE WHEN lr.parameter_code = 'VISCOSITY_40' THEN lr.test_value END) AS viscosity_40,",
  "         MAX(CASE WHEN lr.parameter_code = 'WATER' THEN lr.test_value END) AS water,",
  "         MAX(CASE WHEN lr.parameter_code = 'NAS' THEN lr.test_value END) AS nas,",
  "         MAX(CASE WHEN lr.parameter_code = 'TAN' THEN lr.test_value END) AS tan",
  '    FROM laboratory_results lr',
  '    JOIN fs ON fs.id = lr.sample_id',
  '    LEFT JOIN oil_standards os ON os.id = lr.standard_id',
  '   GROUP BY lr.sample_id',
  '), ss AS (',
  '  SELECT fs.*, COALESCE(rc.result_count, 0) AS result_count, COALESCE(rc.sev, -1) AS sev,',
  '         COALESCE(rc.pending_standard_count, 0) AS pending_standard_count,',
  '         rc.viscosity_40, rc.water, rc.nas, rc.tan',
  '    FROM fs LEFT JOIN rc ON rc.sample_id = fs.id',
  ')'
].join('\n')

const buildCte = (sampleWhere: string) => CTE.replace('__WHERE__', sampleWhere)

router.get(
  '/summary',
  requirePermission(PERMISSIONS.DASHBOARD_VIEW),
  asyncHandler(async (req, res) => {
    const scope = buildScope(req.query as Record<string, unknown>)

    const summaryRows = await db.query(
      buildCte(scope.sampleWhere) +
        [
          'SELECT',
          '  COUNT(*)::int AS total_samples,',
          '  COUNT(*) FILTER (WHERE result_count = 0)::int AS pending_results,',
          '  COUNT(*) FILTER (WHERE sev = 0 AND result_count > 0)::int AS passed,',
          '  COUNT(*) FILTER (WHERE sev = 2)::int AS attention,',
          '  COUNT(*) FILTER (WHERE sev = 3)::int AS warning,',
          '  COUNT(*) FILTER (WHERE sev = 4)::int AS critical,',
          '  COUNT(*) FILTER (WHERE pending_standard_count > 0)::int AS pending_standard_samples,',
          '  COUNT(DISTINCT equipment_id)::int AS equipment_count,',
          '  COUNT(DISTINCT equipment_id) FILTER (WHERE sev >= 3)::int AS equipment_with_abnormal,',
          '  COUNT(DISTINCT department_id)::int AS department_count',
          'FROM ss WHERE TRUE ' + scope.statusWhere
        ].join('\n'),
      scope.sampleParams
    )

    const planRows = await db.query(
      [
        'SELECT COUNT(*)::int AS total_plans,',
        "  COUNT(*) FILTER (WHERE tp.status = 'COMPLETED')::int AS completed_plans,",
        "  COUNT(*) FILTER (WHERE tp.status = 'OVERDUE')::int AS overdue_plans,",
        "  COUNT(*) FILTER (WHERE tp.status = 'PLANNED')::int AS planned_plans,",
        "  COUNT(*) FILTER (WHERE tp.status IN ('SAMPLING','SUBMITTED','TESTING'))::int AS in_progress_plans",
        'FROM test_plans tp WHERE ' + scope.planWhere
      ].join('\n'),
      scope.planParams
    )

    const abnormalityRows = await db.query(
      [
        "SELECT COUNT(*) FILTER (WHERE ar.status <> 'CLOSED')::int AS open_abnormalities,",
        "  COUNT(*) FILTER (WHERE ar.status = 'CLOSED')::int AS closed_abnormalities,",
        "  COUNT(*) FILTER (WHERE ar.severity = 'RED' AND ar.status <> 'CLOSED')::int AS critical_open",
        'FROM abnormality_records ar',
        'WHERE EXISTS (',
        '  SELECT 1 FROM oil_samples s',
        '  JOIN equipment e ON e.id = s.equipment_id',
        '  WHERE s.equipment_id = ar.equipment_id AND ' + scope.sampleWhere,
        ')'
      ].join('\n'),
      scope.sampleParams
    )

    const monthlyRows = await db.query(
      buildCte(scope.sampleWhere) +
        [
          "SELECT to_char(sampling_date, 'YYYY-MM') AS month,",
          '  COUNT(*)::int AS total,',
          '  COUNT(*) FILTER (WHERE sev = 0 AND result_count > 0)::int AS green,',
          '  COUNT(*) FILTER (WHERE sev = 2)::int AS yellow,',
          '  COUNT(*) FILTER (WHERE sev = 3)::int AS orange,',
          '  COUNT(*) FILTER (WHERE sev = 4)::int AS red,',
          '  COUNT(*) FILTER (WHERE result_count = 0)::int AS pending',
          'FROM ss WHERE TRUE ' + scope.statusWhere,
          'GROUP BY 1 ORDER BY 1'
        ].join('\n'),
      scope.sampleParams
    )

    const byDepartment = await db.query(
      buildCte(scope.sampleWhere) +
        [
          'SELECT department_code,',
          '  MAX(department_name_vi) AS department_name_vi,',
          '  MAX(department_name_zh) AS department_name_zh,',
          '  MAX(factory_code) AS factory_code,',
          '  COUNT(*)::int AS total,',
          '  COUNT(*) FILTER (WHERE sev = 0 AND result_count > 0)::int AS passed,',
          '  COUNT(*) FILTER (WHERE sev IN (2,3,4))::int AS attention,',
          '  COUNT(*) FILTER (WHERE sev >= 3)::int AS abnormal,',
          '  COUNT(*) FILTER (WHERE result_count = 0)::int AS pending',
          'FROM ss WHERE TRUE ' + scope.statusWhere,
          'GROUP BY 1 ORDER BY 1'
        ].join('\n'),
      scope.sampleParams
    )

    const byOilType = await db.query(
      buildCte(scope.sampleWhere) +
        [
          'SELECT oil_type,',
          '  MAX(oil_code) AS oil_code,',
          '  MAX(oil_name_vi) AS oil_name_vi,',
          '  MAX(oil_name_zh) AS oil_name_zh,',
          '  COUNT(*)::int AS total,',
          '  COUNT(*) FILTER (WHERE sev = 0 AND result_count > 0)::int AS passed,',
          '  COUNT(*) FILTER (WHERE sev IN (2,3,4))::int AS attention,',
          '  ROUND(100.0 * COUNT(*) FILTER (WHERE sev = 0 AND result_count > 0) / NULLIF(COUNT(*) - COUNT(*) FILTER (WHERE result_count = 0), 0), 1) AS pass_rate,',
          '  AVG(nas)::float8 AS avg_nas,',
          '  AVG(viscosity_40)::float8 AS avg_viscosity',
          'FROM ss WHERE TRUE ' + scope.statusWhere,
          'GROUP BY 1 ORDER BY 1'
        ].join('\n'),
      scope.sampleParams
    )

    const trendRows = await db.query(
      buildCte(scope.sampleWhere) +
        [
          "SELECT to_char(sampling_date, 'YYYY-MM') AS month,",
          '  AVG(viscosity_40)::float8 AS viscosity,',
          '  COUNT(viscosity_40)::int AS viscosity_samples,',
          '  AVG(water)::float8 AS water,',
          '  COUNT(water)::int AS water_samples,',
          '  AVG(nas)::float8 AS nas,',
          '  COUNT(nas)::int AS nas_samples,',
          '  AVG(tan)::float8 AS tan,',
          '  COUNT(tan)::int AS tan_samples',
          'FROM ss WHERE TRUE ' + scope.statusWhere,
          'GROUP BY 1 ORDER BY 1'
        ].join('\n'),
      scope.sampleParams
    )

    const limitRows = await db.query(
      [
        'SELECT os.parameter_code,',
        '  MIN(os.limit_min)::float8 AS limit_min,',
        '  MAX(os.limit_max)::float8 AS limit_max,',
        '  MIN(os.warn_max)::float8 AS warn_max',
        'FROM oil_standards os',
        'JOIN oil_master om ON om.id = os.oil_master_id',
        'WHERE os.is_active = TRUE',
        'GROUP BY 1'
      ].join('\n')
    )

    const recentRows = await db.query(
      buildCte(scope.sampleWhere) +
        [
          'SELECT sample_code, sampling_date, equipment_code, equipment_name_vi, equipment_name_zh,',
          '  department_code, department_name_vi, department_name_zh, oil_code, oil_name_vi, oil_name_zh,',
          '  result_count, sev, viscosity_40, water, nas, tan',
          'FROM ss WHERE TRUE ' + scope.statusWhere,
          'ORDER BY sampling_date DESC, sample_code DESC',
          'LIMIT 12'
        ].join('\n'),
      scope.sampleParams
    )

    const summary = summaryRows[0] as Record<string, number>
    const plans = planRows[0] as Record<string, number>
    const abnormal = abnormalityRows[0] as Record<string, number>

    const evaluated = Number(summary.total_samples) - Number(summary.pending_results)
    const passRate = evaluated > 0 ? (Number(summary.passed) / evaluated) * 100 : 0
    const planTotal = Number(plans.total_plans)
    const completionRate = planTotal > 0 ? (Number(plans.completed_plans) / planTotal) * 100 : 0

    res.json({
      kpi: {
        totalSamples: Number(summary.total_samples ?? 0),
        passed: Number(summary.passed ?? 0),
        attention: Number(summary.attention ?? 0),
        warning: Number(summary.warning ?? 0),
        critical: Number(summary.critical ?? 0),
        pendingResults: Number(summary.pending_results ?? 0),
        pendingStandardSamples: Number(summary.pending_standard_samples ?? 0),
        passRate: Math.round(passRate * 10) / 10,
        equipmentCount: Number(summary.equipment_count ?? 0),
        equipmentWithAbnormal: Number(summary.equipment_with_abnormal ?? 0),
        departmentCount: Number(summary.department_count ?? 0),
        openAbnormalities: Number(abnormal?.open_abnormalities ?? 0),
        closedAbnormalities: Number(abnormal?.closed_abnormalities ?? 0),
        criticalOpenAbnormalities: Number(abnormal?.critical_open ?? 0),
        planTotal,
        plansCompleted: Number(plans.completed_plans ?? 0),
        plansOverdue: Number(plans.overdue_plans ?? 0),
        plansPlanned: Number(plans.planned_plans ?? 0),
        plansInProgress: Number(plans.in_progress_plans ?? 0),
        planCompletionRate: Math.round(completionRate * 10) / 10
      },
      monthly: monthlyRows.map((row) => ({
        month: String(row.month),
        total: Number(row.total),
        green: Number(row.green),
        yellow: Number(row.yellow),
        orange: Number(row.orange),
        red: Number(row.red),
        pending: Number(row.pending)
      })),
      byDepartment: byDepartment.map((row) => ({
        code: String(row.department_code),
        nameVi: String(row.department_name_vi),
        nameZh: String(row.department_name_zh),
        factoryCode: String(row.factory_code),
        total: Number(row.total),
        passed: Number(row.passed),
        attention: Number(row.attention),
        abnormal: Number(row.abnormal),
        pending: Number(row.pending),
        passRate:
          Number(row.total) - Number(row.pending) > 0
            ? Math.round((Number(row.passed) / (Number(row.total) - Number(row.pending))) * 1000) / 10
            : 0
      })),
      byOilType: byOilType.map((row) => ({
        oilType: String(row.oil_type),
        oilCode: String(row.oil_code),
        nameVi: String(row.oil_name_vi),
        nameZh: String(row.oil_name_zh),
        total: Number(row.total),
        passed: Number(row.passed),
        attention: Number(row.attention),
        passRate: row.pass_rate === null ? 0 : Number(row.pass_rate),
        avgNas: row.avg_nas === null ? null : Math.round(Number(row.avg_nas) * 100) / 100,
        avgViscosity: row.avg_viscosity === null ? null : Math.round(Number(row.avg_viscosity) * 100) / 100
      })),
      trends: trendRows.map((row) => ({
        month: String(row.month),
        viscosity: row.viscosity === null ? null : Math.round(Number(row.viscosity) * 100) / 100,
        viscositySamples: Number(row.viscosity_samples),
        water: row.water === null ? null : Math.round(Number(row.water) * 10000) / 10000,
        waterSamples: Number(row.water_samples),
        nas: row.nas === null ? null : Math.round(Number(row.nas) * 100) / 100,
        nasSamples: Number(row.nas_samples),
        tan: row.tan === null ? null : Math.round(Number(row.tan) * 100) / 100,
        tanSamples: Number(row.tan_samples)
      })),
      standardLimits: limitRows.map((row) => ({
        parameterCode: String(row.parameter_code),
        limitMin: row.limit_min === null ? null : Number(row.limit_min),
        limitMax: row.limit_max === null ? null : Number(row.limit_max),
        warnMax: row.warn_max === null ? null : Number(row.warn_max)
      })),
      recentSamples: recentRows.map((row) => ({
        sampleCode: String(row.sample_code),
        samplingDate: fmtDate(row.sampling_date),
        equipmentCode: String(row.equipment_code),
        equipmentNameVi: String(row.equipment_name_vi),
        equipmentNameZh: String(row.equipment_name_zh),
        departmentCode: String(row.department_code),
        departmentNameVi: String(row.department_name_vi),
        departmentNameZh: String(row.department_name_zh),
        oilCode: String(row.oil_code),
        oilNameVi: String(row.oil_name_vi),
        oilNameZh: String(row.oil_name_zh),
        resultCount: Number(row.result_count),
        severity: Number(row.sev),
        status:
          Number(row.sev) === -1
            ? 'PENDING'
            : Number(row.sev) === 0
              ? 'GREEN'
              : Number(row.sev) === 1
                ? 'PENDING_STANDARD'
                : Number(row.sev) === 2
                  ? 'YELLOW'
                  : Number(row.sev) === 3
                    ? 'ORANGE'
                    : 'RED',
        viscosity: row.viscosity_40 === null ? null : Number(row.viscosity_40),
        water: row.water === null ? null : Number(row.water),
        nas: row.nas === null ? null : Number(row.nas),
        tan: row.tan === null ? null : Number(row.tan)
      }))
    })
  })
)

export default router
