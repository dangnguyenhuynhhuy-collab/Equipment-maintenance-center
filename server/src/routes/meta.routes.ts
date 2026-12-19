import { Router } from 'express'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS } from '../lib/permissions.js'

const router = Router()

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [setting, factories, departments, oils, equipment, oilTypes, users, points] = await Promise.all([
      db.query("SELECT key, value FROM system_settings WHERE key = 'dataset_mode'"),
      db.query('SELECT id, code, name_vi, name_zh FROM factories WHERE is_active = TRUE ORDER BY code'),
      db.query('SELECT id, code, name_vi, name_zh, factory_id FROM departments WHERE is_active = TRUE ORDER BY code'),
      db.query('SELECT id, code, name_vi, name_zh, oil_type FROM oil_master ORDER BY code'),
      db.query('SELECT id, code, name_vi, name_zh, department_id, factory_id, oil_master_id FROM equipment ORDER BY code'),
      db.query('SELECT DISTINCT oil_type FROM oil_master ORDER BY oil_type'),
      db.query('SELECT id, username, full_name FROM users WHERE is_active = TRUE ORDER BY username'),
      db.query('SELECT id, code, name_vi, name_zh, equipment_id FROM sampling_points WHERE is_active = TRUE ORDER BY code')
    ])
    const raw = setting[0]?.value
    let mode = 'EMPTY'
    if (raw && typeof raw === 'object' && (raw as { mode?: string }).mode) {
      mode = String((raw as { mode?: string }).mode)
    }
    res.json({
      system: {
        nameVi: 'EQUIPMENT MAINTENANCE CENTER',
        nameZh: '设备保全管理中心',
        version: '1.0.0-phase3',
        engine: 'PostgreSQL',
        datasetMode: mode,
        languages: ['vi', 'zh']
      },
      filters: {
        factories: factories.map((r) => ({ id: Number(r.id), code: r.code, nameVi: r.name_vi, nameZh: r.name_zh })),
        departments: departments.map((r) => ({
          id: Number(r.id),
          code: r.code,
          nameVi: r.name_vi,
          nameZh: r.name_zh,
          factoryId: Number(r.factory_id)
        })),
        oilMasters: oils.map((r) => ({
          id: Number(r.id),
          code: r.code,
          nameVi: r.name_vi,
          nameZh: r.name_zh,
          oilType: r.oil_type
        })),
        equipment: equipment.map((r) => ({
          id: Number(r.id),
          code: r.code,
          nameVi: r.name_vi,
          nameZh: r.name_zh,
          departmentId: Number(r.department_id),
          factoryId: Number(r.factory_id),
          oilMasterId: r.oil_master_id === null ? null : Number(r.oil_master_id)
        })),
        oilTypes: oilTypes.map((r) => ({ code: String(r.oil_type) })),
        users: users.map((r) => ({
          id: Number(r.id),
          username: String(r.username),
          fullName: String(r.full_name)
        })),
        samplingPoints: points.map((r) => ({
          id: Number(r.id),
          code: String(r.code),
          nameVi: String(r.name_vi),
          nameZh: String(r.name_zh),
          equipmentId: Number(r.equipment_id)
        }))
      }
    })
  })
)

router.get(
  '/facets',
  requirePermission(PERMISSIONS.DASHBOARD_VIEW),
  asyncHandler(async (_req, res) => {
    const rows = await db.query('SELECT id, code, name_vi, name_zh FROM factories ORDER BY code')
    res.json({ factories: rows })
  })
)

export default router
