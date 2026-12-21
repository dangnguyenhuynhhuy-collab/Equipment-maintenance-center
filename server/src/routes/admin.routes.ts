import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { createBackup } from '../db/backup.js'
import { db } from '../db/index.js'
import { asyncHandler } from '../middleware/error.js'
import { requirePermission } from '../middleware/rbac.js'
import { PERMISSIONS, ROLE_META } from '../lib/permissions.js'
import { hashPasswordAsync, validatePasswordPolicy } from '../lib/password.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp } from '../middleware/auth.js'

const router = Router()

router.get(
  '/users',
  requirePermission(PERMISSIONS.ADMIN_USERS),
  asyncHandler(async (_req, res) => {
    const rows = await db.query(
      [
        'SELECT u.id, u.username, u.full_name, u.email, u.language, u.is_active, u.is_demo, u.must_change_password, u.last_login_at,',
        '  u.created_at, r.code AS role_code, r.name_vi AS role_name_vi, r.name_zh AS role_name_zh,',
        '  u.department_id, d.name_vi AS department_name_vi, d.name_zh AS department_name_zh',
        'FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN departments d ON d.id = u.department_id ORDER BY u.id'
      ].join('\n')
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        username: String(row.username),
        fullName: String(row.full_name),
        email: row.email,
        language: String(row.language),
        isActive: Boolean(row.is_active),
        isDemo: Boolean(row.is_demo),
        mustChangePassword: Boolean(row.must_change_password),
        lastLoginAt: row.last_login_at,
        createdAt: row.created_at,
        roleCode: String(row.role_code),
        roleNameVi: String(row.role_name_vi),
        roleNameZh: String(row.role_name_zh),
        departmentId: row.department_id === null || row.department_id === undefined ? null : Number(row.department_id),
        departmentNameVi: row.department_name_vi ?? null,
        departmentNameZh: row.department_name_zh ?? null
      }))
    })
  })
)

const roleCodes = Object.keys(ROLE_META) as [string, ...string[]]

/** null = no department (all areas). Returns false when the id does not exist. */
async function departmentExists(id: number | null | undefined): Promise<boolean> {
  if (id === null || id === undefined) return true
  const rows = await db.query('SELECT id FROM departments WHERE id = $1', [id])
  return rows.length > 0
}

const departmentIdSchema = z.number().int().positive().nullable().optional()

const INVALID_DEPARTMENT = { error: 'INVALID_DEPARTMENT', message: 'Phòng ban không hợp lệ / 部门无效' }

async function roleIdOf(code: string): Promise<number | null> {
  const rows = await db.query('SELECT id FROM roles WHERE code = $1', [code])
  return rows[0] ? Number(rows[0].id) : null
}

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'Chỉ dùng chữ, số, dấu . _ - / 仅允许字母、数字和 . _ -'),
  fullName: z.string().trim().min(1).max(128),
  email: z.string().trim().email().max(128).nullable().optional(),
  roleCode: z.enum(roleCodes),
  language: z.enum(['vi', 'zh']).default('vi'),
  departmentId: departmentIdSchema,
  password: z.string().min(1).max(256)
})

/** Creates an account with a temporary password, changed at first login. */
router.post(
  '/users',
  requirePermission(PERMISSIONS.ADMIN_USERS),
  asyncHandler(async (req, res) => {
    const body = createUserSchema.parse(req.body)
    const policyError = validatePasswordPolicy(body.password, body.username)
    if (policyError) {
      res.status(400).json({ error: 'WEAK_PASSWORD', message: policyError })
      return
    }
    const existing = await db.query('SELECT id FROM users WHERE lower(username) = lower($1)', [body.username])
    if (existing.length) {
      res.status(409).json({ error: 'DUPLICATE', message: 'Tên đăng nhập đã tồn tại / 用户名已存在' })
      return
    }
    const roleId = await roleIdOf(body.roleCode)
    if (!roleId) {
      res.status(400).json({ error: 'INVALID_ROLE', message: 'Vai trò không hợp lệ / 角色无效' })
      return
    }
    if (!(await departmentExists(body.departmentId))) {
      res.status(400).json(INVALID_DEPARTMENT)
      return
    }
    const rows = await db.query(
      'INSERT INTO users (username, password_hash, full_name, email, role_id, language, department_id, is_active, is_demo, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,FALSE,TRUE) RETURNING id',
      [body.username, await hashPasswordAsync(body.password), body.fullName, body.email ?? null, roleId, body.language, body.departmentId ?? null]
    )
    const id = Number(rows[0].id)
    await writeAudit({
      entityType: 'user',
      entityId: id,
      action: 'CREATE_USER',
      newValue: body.username + ' (' + body.roleCode + (body.departmentId ? ', department #' + body.departmentId : '') + ')',
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.status(201).json({ ok: true, id })
  })
)

const updateUserSchema = z.object({
  fullName: z.string().trim().min(1).max(128).optional(),
  email: z.string().trim().email().max(128).nullable().optional(),
  roleCode: z.enum(roleCodes).optional(),
  departmentId: departmentIdSchema,
  isActive: z.boolean().optional()
})

router.patch(
  '/users/:id',
  requirePermission(PERMISSIONS.ADMIN_USERS),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'BAD_REQUEST', message: 'ID không hợp lệ / ID 无效' })
      return
    }
    const body = updateUserSchema.parse(req.body)
    const rows = await db.query(
      'SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.department_id, r.code AS role_code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1',
      [id]
    )
    const target = rows[0]
    if (!target) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy tài khoản / 未找到账号' })
      return
    }
    const isSelf = id === req.user!.id
    if (isSelf && (body.isActive === false || (body.roleCode && body.roleCode !== 'ADMIN'))) {
      res.status(400).json({
        error: 'SELF_LOCKOUT',
        message: 'Không thể tự khóa hoặc tự hạ quyền tài khoản đang dùng / 不能停用或降级当前登录账号'
      })
      return
    }
    // never leave the system without an active administrator
    const losesAdmin =
      String(target.role_code) === 'ADMIN' &&
      Boolean(target.is_active) &&
      (body.isActive === false || (body.roleCode !== undefined && body.roleCode !== 'ADMIN'))
    if (losesAdmin) {
      const admins = await db.query(
        "SELECT COUNT(*)::int AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'ADMIN' AND u.is_active = TRUE"
      )
      if (Number(admins[0]?.c ?? 0) <= 1) {
        res.status(400).json({
          error: 'LAST_ADMIN',
          message: 'Phải còn ít nhất một quản trị viên hoạt động / 至少需要保留一个启用的管理员'
        })
        return
      }
    }

    const sets: string[] = []
    const params: unknown[] = []
    const changes: string[] = []
    if (body.fullName !== undefined && body.fullName !== target.full_name) {
      params.push(body.fullName)
      sets.push('full_name = $' + params.length)
      changes.push('fullName')
    }
    if (body.email !== undefined && body.email !== target.email) {
      params.push(body.email)
      sets.push('email = $' + params.length)
      changes.push('email')
    }
    if (body.roleCode !== undefined && body.roleCode !== target.role_code) {
      const roleId = await roleIdOf(body.roleCode)
      if (!roleId) {
        res.status(400).json({ error: 'INVALID_ROLE', message: 'Vai trò không hợp lệ / 角色无效' })
        return
      }
      params.push(roleId)
      sets.push('role_id = $' + params.length)
      changes.push('role: ' + target.role_code + ' -> ' + body.roleCode)
    }
    const currentDepartment = target.department_id === null || target.department_id === undefined ? null : Number(target.department_id)
    if (body.departmentId !== undefined && body.departmentId !== currentDepartment) {
      if (!(await departmentExists(body.departmentId))) {
        res.status(400).json(INVALID_DEPARTMENT)
        return
      }
      params.push(body.departmentId)
      sets.push('department_id = $' + params.length)
      changes.push('department: ' + (currentDepartment ?? '-') + ' -> ' + (body.departmentId ?? '-'))
    }
    if (body.isActive !== undefined && body.isActive !== Boolean(target.is_active)) {
      params.push(body.isActive)
      sets.push('is_active = $' + params.length)
      changes.push('isActive: ' + body.isActive)
    }
    if (!sets.length) {
      res.json({ ok: true, changed: false })
      return
    }
    params.push(id)
    await db.query('UPDATE users SET ' + sets.join(', ') + ', updated_at = now() WHERE id = $' + params.length, params)
    if (body.isActive === false) {
      await db.query('DELETE FROM sessions WHERE user_id = $1', [id])
    }
    await writeAudit({
      entityType: 'user',
      entityId: id,
      action: 'UPDATE_USER',
      newValue: changes.join('; '),
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true, changed: true })
  })
)

/** Sets a temporary password; the user must change it at next login. */
router.post(
  '/users/:id/reset-password',
  requirePermission(PERMISSIONS.ADMIN_USERS),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'BAD_REQUEST', message: 'ID không hợp lệ / ID 无效' })
      return
    }
    const body = z.object({ password: z.string().min(1).max(256) }).parse(req.body)
    const rows = await db.query('SELECT id, username FROM users WHERE id = $1', [id])
    const target = rows[0]
    if (!target) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy tài khoản / 未找到账号' })
      return
    }
    const policyError = validatePasswordPolicy(body.password, String(target.username))
    if (policyError) {
      res.status(400).json({ error: 'WEAK_PASSWORD', message: policyError })
      return
    }
    await db.query(
      'UPDATE users SET password_hash = $1, must_change_password = TRUE, updated_at = now() WHERE id = $2',
      [await hashPasswordAsync(body.password), id]
    )
    // every open session of that account is closed
    await db.query('DELETE FROM sessions WHERE user_id = $1', [id])
    await writeAudit({
      entityType: 'user',
      entityId: id,
      action: 'RESET_PASSWORD',
      fieldName: 'password',
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true })
  })
)

router.get(
  '/roles',
  requirePermission(PERMISSIONS.ADMIN_AUDIT),
  asyncHandler(async (_req, res) => {
    const rows = await db.query('SELECT id, code, name_vi, name_zh, description, permissions FROM roles ORDER BY id')
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        code: String(row.code),
        nameVi: String(row.name_vi),
        nameZh: String(row.name_zh),
        description: String(row.description || ''),
        permissionCount: Array.isArray(row.permissions) ? row.permissions.length : 0,
        permissions: Array.isArray(row.permissions) ? row.permissions : [],
        canonical: ROLE_META[String(row.code) as keyof typeof ROLE_META] || null
      }))
    })
  })
)

router.get(
  '/audit-logs',
  requirePermission(PERMISSIONS.ADMIN_AUDIT),
  asyncHandler(async (req, res) => {
    const requested = Math.trunc(Number(req.query.limit))
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 500) : 100
    const rows = await db.query(
      'SELECT id, entity_type, entity_id, action, field_name, old_value, new_value, user_name, ip_address, created_at FROM audit_logs ORDER BY id DESC LIMIT ' + limit
    )
    res.json({
      items: rows.map((row) => ({
        id: Number(row.id),
        entityType: row.entity_type,
        entityId: row.entity_id,
        action: String(row.action),
        fieldName: row.field_name,
        oldValue: row.old_value,
        newValue: row.new_value,
        userName: row.user_name,
        ipAddress: row.ip_address,
        createdAt: row.created_at
      }))
    })
  })
)

router.get(
  '/settings',
  requirePermission(PERMISSIONS.ADMIN_SETTINGS),
  asyncHandler(async (_req, res) => {
    const rows = await db.query('SELECT key, value, description, updated_at FROM system_settings ORDER BY key')
    res.json({
      items: rows.map((row) => ({
        key: String(row.key),
        value: row.value,
        description: row.description,
        updatedAt: row.updated_at
      }))
    })
  })
)

/** Factory display names, so each plant can show its own name. */
router.get(
  '/factories',
  requirePermission(PERMISSIONS.ADMIN_SETTINGS),
  asyncHandler(async (_req, res) => {
    const rows = await db.query('SELECT id, code, name_vi, name_zh FROM factories ORDER BY code')
    res.json({ items: rows.map((r) => ({ id: Number(r.id), code: String(r.code), nameVi: String(r.name_vi), nameZh: String(r.name_zh) })) })
  })
)

const factoryNameSchema = z.object({
  nameVi: z.string().trim().min(1).max(120),
  nameZh: z.string().trim().min(1).max(120)
})

router.patch(
  '/factories/:id',
  requirePermission(PERMISSIONS.ADMIN_SETTINGS),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'BAD_REQUEST', message: 'ID không hợp lệ / ID 无效' })
      return
    }
    const body = factoryNameSchema.parse(req.body)
    const before = await db.query('SELECT name_vi, name_zh FROM factories WHERE id = $1', [id])
    if (!before.length) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy nhà máy / 未找到工厂' })
      return
    }
    await db.query('UPDATE factories SET name_vi = $1, name_zh = $2 WHERE id = $3', [body.nameVi, body.nameZh, id])
    await writeAudit({
      entityType: 'factory',
      entityId: id,
      action: 'RENAME_FACTORY',
      oldValue: before[0].name_vi + ' / ' + before[0].name_zh,
      newValue: body.nameVi + ' / ' + body.nameZh,
      userId: req.user!.id,
      userName: req.user!.username,
      ipAddress: clientIp(req)
    })
    res.json({ ok: true })
  })
)

/**
 * In-process logical backup / 逻辑备份.
 * The backup must run inside the server process: the embedded PostgreSQL
 * engine allows only one writer per data directory, so a separate CLI
 * process would lock the live database.
 */
router.get(
  '/backup',
  requirePermission(PERMISSIONS.ADMIN_BACKUP),
  asyncHandler(async (_req, res) => {
    const file = await createBackup()
    const stat = fs.statSync(file)
    res.json({
      ok: true,
      // file name only: the absolute server path is not exposed
      file: path.basename(file),
      sizeBytes: stat.size,
      createdAt: new Date().toISOString()
    })
  })
)

router.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const rows = await db.query('SELECT COUNT(*)::int AS c FROM oil_samples')
    res.json({
      ok: true,
      database: 'PostgreSQL',
      samples: Number(rows[0]?.c ?? 0),
      timestamp: new Date().toISOString()
    })
  })
)

export default router
