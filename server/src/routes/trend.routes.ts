import { Router } from 'express'
import { z } from 'zod'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'
import { TRACKED_PARAMETERS, trendDirection } from '../lib/analysis.js'
import { toDateString } from '../lib/datetime.js'

const router = Router()

/** The five indicators the master prompt requires on the trend page. */
router.get(
  '/parameters',
  requirePermission(PERMISSIONS.TREND_VIEW),
  asyncHandler(async (_req, res) => {
    res.json({ items: TRACKED_PARAMETERS })
  })
)

const BASE_FROM = [
  'FROM laboratory_results lr',
  'JOIN oil_samples s ON s.id = lr.sample_id',
  'JOIN equipment e ON e.id = s.equipment_id',
  'LEFT JOIN oil_master om ON om.id = s.oil_master_id'
].join('\n')

/**
 * GET /api/trends - time series of one indicator.
 * With an equipment selected the real measurements of every sample are
 * returned, otherwise the monthly average of the real measurements.
 */
router.get(
  '/',
  requirePermission(PERMISSIONS.TREND_VIEW),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      parameterCode: z.string().trim().min(1).max(60),
      equipmentId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
      oilMasterId: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()),
      from: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable()),
      to: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.string().trim().max(10).nullable())
    })
    const query = schema.parse(req.query)
    const params: unknown[] = [query.parameterCode]
    const where: string[] = ['lr.parameter_code = $1', 'lr.test_value IS NOT NULL']
    if (query.equipmentId) {
      params.push(query.equipmentId)
      where.push('s.equipment_id = $' + params.length)
    }
    if (query.oilMasterId) {
      params.push(query.oilMasterId)
      where.push('s.oil_master_id = $' + params.length)
    }
    if (query.from) {
      params.push(query.from)
      where.push('s.sampling_date >= $' + params.length + '::date')
    }
    if (query.to) {
      params.push(query.to)
      where.push('s.sampling_date <= $' + params.length + '::date')
    }
    const whereSql = 'WHERE ' + where.join(' AND ')

    const sampleRows = await db.query(
      [
        'SELECT s.id AS sample_id, s.sample_code, s.sampling_date, s.equipment_id,',
        '  e.code AS equipment_code, lr.test_value, lr.unit,',
        '  lr.standard_lower_limit, lr.standard_upper_limit',
        BASE_FROM,
        whereSql,
        'ORDER BY s.sampling_date ASC, lr.id ASC',
        'LIMIT 2000'
      ].join('\n'),
      params
    )

    const points = sampleRows.map((row) => ({
      sampleId: Number(row.sample_id),
      sampleCode: String(row.sample_code),
      samplingDate: toDateString(row.sampling_date),
      equipmentId: Number(row.equipment_id),
      equipmentCode: String(row.equipment_code),
      value: row.test_value === null ? null : Number(row.test_value),
      unit: row.unit === null ? null : String(row.unit),
      limitMin: row.standard_lower_limit === null ? null : Number(row.standard_lower_limit),
      limitMax: row.standard_upper_limit === null ? null : Number(row.standard_upper_limit)
    }))

    const monthlyRows = await db.query(
      [
        "SELECT to_char(s.sampling_date, 'YYYY-MM') AS month,",
        '  AVG(lr.test_value)::numeric AS avg_value,',
        '  MIN(lr.test_value)::numeric AS min_value,',
        '  MAX(lr.test_value)::numeric AS max_value,',
        '  COUNT(*)::int AS sample_count',
        BASE_FROM,
        whereSql,
        'GROUP BY 1 ORDER BY 1'
      ].join('\n'),
      params
    )
    const monthly = monthlyRows.map((row) => ({
      month: String(row.month),
      average: row.avg_value === null ? null : Math.round(Number(row.avg_value) * 10000) / 10000,
      min: row.min_value === null ? null : Math.round(Number(row.min_value) * 10000) / 10000,
      max: row.max_value === null ? null : Math.round(Number(row.max_value) * 10000) / 10000,
      sampleCount: Number(row.sample_count)
    }))

    const limitRows = await db.query(
      [
        'SELECT os.limit_min, os.limit_max, os.warn_max, os.crit_max, os.unit',
        'FROM oil_standards os',
        'JOIN oil_master om ON om.id = os.oil_master_id',
        query.oilMasterId ? 'WHERE os.oil_master_id = $1 AND os.parameter_code = $2 AND os.is_active = TRUE' : 'WHERE os.parameter_code = $1 AND os.is_active = TRUE',
        'LIMIT 1'
      ].join('\n'),
      query.oilMasterId ? [query.oilMasterId, query.parameterCode] : [query.parameterCode]
    )
    const limit = limitRows.length
      ? {
          limitMin: limitRows[0].limit_min === null ? null : Number(limitRows[0].limit_min),
          limitMax: limitRows[0].limit_max === null ? null : Number(limitRows[0].limit_max),
          warnMax: limitRows[0].warn_max === null ? null : Number(limitRows[0].warn_max),
          critMax: limitRows[0].crit_max === null ? null : Number(limitRows[0].crit_max)
        }
      : { limitMin: null, limitMax: null, warnMax: null, critMax: null }

    const values = points.map((point) => point.value).filter((value): value is number => value !== null)
    const average = values.length
      ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10000) / 10000
      : null
    const latest = values.length ? values[values.length - 1] : null
    const previous = values.length > 1 ? values[values.length - 2] : null

    res.json({
      parameterCode: query.parameterCode,
      points,
      monthly,
      average,
      limit,
      latest,
      previous,
      direction: trendDirection(latest, previous),
      sampleCount: points.length
    })
  })
)

/**
 * GET /api/trends/equipment/:id - the five tracked indicators of one
 * equipment with the latest value, the previous value, the average and the
 * configured limit.
 */
router.get(
  '/equipment/:id',
  requirePermission(PERMISSIONS.TREND_VIEW),
  asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id)
    const equipment = await db.query(
      [
        'SELECT e.id, e.code, e.name_vi, e.name_zh, om.code AS oil_code,',
        '  om.name_vi AS oil_name_vi, om.name_zh AS oil_name_zh, om.id AS oil_master_id',
        'FROM equipment e',
        'LEFT JOIN oil_master om ON om.id = e.oil_master_id',
        'WHERE e.id = $1'
      ].join('\n'),
      [id]
    )
    if (!equipment.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy thiết bị / 未找到设备' })
      return
    }

    const items = []
    for (const parameter of TRACKED_PARAMETERS) {
      const rows = await db.query(
        [
          'SELECT s.id AS sample_id, s.sample_code, s.sampling_date, lr.test_value, lr.unit,',
          '  lr.standard_lower_limit, lr.standard_upper_limit',
          'FROM laboratory_results lr',
          'JOIN oil_samples s ON s.id = lr.sample_id',
          'WHERE s.equipment_id = $1 AND lr.parameter_code = $2 AND lr.test_value IS NOT NULL',
          'ORDER BY s.sampling_date DESC, lr.id DESC',
          'LIMIT 50'
        ].join('\n'),
        [id, parameter.code]
      )
      const values = rows.map((row) => row.test_value === null ? null : Number(row.test_value)).filter((value): value is number => value !== null)
      const latest = values.length ? values[0] : null
      const previous = values.length > 1 ? values[1] : null
      const average = values.length
        ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10000) / 10000
        : null

      let limitMin: number | null = null
      let limitMax: number | null = null
      if (equipment[0].oil_master_id) {
        const standard = await db.query(
          'SELECT limit_min, limit_max FROM oil_standards WHERE oil_master_id = $1 AND parameter_code = $2 AND is_active = TRUE LIMIT 1',
          [Number(equipment[0].oil_master_id), parameter.code]
        )
        if (standard.length) {
          limitMin = standard[0].limit_min === null ? null : Number(standard[0].limit_min)
          limitMax = standard[0].limit_max === null ? null : Number(standard[0].limit_max)
        }
      }

      items.push({
        parameterCode: parameter.code,
        parameterNameVi: parameter.nameVi,
        parameterNameZh: parameter.nameZh,
        unit: rows.length && rows[0].unit !== null ? String(rows[0].unit) : parameter.unit,
        latest,
        previous,
        average,
        limitMin,
        limitMax,
        direction: trendDirection(latest, previous),
        sampleCount: values.length,
        latestDate: rows.length ? toDateString(rows[0].sampling_date) : null,
        history: rows
          .map((row) => ({
            sampleCode: String(row.sample_code),
            samplingDate: toDateString(row.sampling_date),
            value: row.test_value === null ? null : Number(row.test_value)
          }))
          .reverse()
      })
    }

    res.json({
      equipment: {
        id: Number(equipment[0].id),
        code: String(equipment[0].code),
        nameVi: String(equipment[0].name_vi),
        nameZh: String(equipment[0].name_zh),
        oilCode: equipment[0].oil_code === null ? null : String(equipment[0].oil_code),
        oilNameVi: equipment[0].oil_name_vi === null ? null : String(equipment[0].oil_name_vi),
        oilNameZh: equipment[0].oil_name_zh === null ? null : String(equipment[0].oil_name_zh)
      },
      items
    })
  })
)

export default router
