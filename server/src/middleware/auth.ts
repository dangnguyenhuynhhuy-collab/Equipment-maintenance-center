import type { NextFunction, Request, Response } from 'express'
import crypto from 'node:crypto'
import { db } from '../db/index.js'
import { config } from '../config.js'

export type AuthUser = {
  id: number
  username: string
  fullName: string
  roleId: number
  roleCode: string
  permissions: string[]
  language: string
  sessionId: string
  csrfToken: string
  mustChangePassword: boolean
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser
      clientIp?: string
    }
  }
}

export const SESSION_COOKIE = config.session.cookieName

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

export function readCookie(req: Request, name: string): string | undefined {
  const cookies = (req as unknown as { cookies?: Record<string, string> }).cookies
  return cookies ? cookies[name] : undefined
}

async function loadUserFromSession(token: string): Promise<AuthUser | null> {
  const rows = await db.query(
    'SELECT u.id, u.username, u.full_name, u.role_id, r.code AS role_code, r.permissions, u.language, u.must_change_password, s.id AS session_id, s.csrf_token FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active = TRUE',
    [hashToken(token)]
  )
  const row = rows[0]
  if (!row) return null
  const permissions = Array.isArray(row.permissions) ? (row.permissions as string[]) : []
  return {
    id: Number(row.id),
    username: String(row.username),
    fullName: String(row.full_name),
    roleId: Number(row.role_id),
    roleCode: String(row.role_code),
    permissions,
    language: String(row.language || 'vi'),
    sessionId: String(row.session_id),
    csrfToken: String(row.csrf_token),
    mustChangePassword: Boolean(row.must_change_password)
  }
}

// the only endpoints an account may call while it must change its password
const PASSWORD_CHANGE_ALLOWED = ['/api/auth/me', '/api/auth/change-password', '/api/auth/language']

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = readCookie(req, SESSION_COOKIE)
    if (!token) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập / 请先登录' })
      return
    }
    const user = await loadUserFromSession(token)
    if (!user) {
      res.clearCookie(SESSION_COOKIE, { path: '/' })
      res.status(401).json({ error: 'SESSION_EXPIRED', message: 'Phiên đăng nhập đã hết hạn / 会话已过期' })
      return
    }
    req.user = user
    if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.includes(req.originalUrl.split('?')[0])) {
      res.status(403).json({
        error: 'PASSWORD_CHANGE_REQUIRED',
        message: 'Vui lòng đổi mật khẩu trước khi tiếp tục / 请先修改密码'
      })
      return
    }
    next()
  } catch (err) {
    next(err)
  }
}

/** Double submit CSRF protection for every mutating request. */
export async function requireCsrf(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      next()
      return
    }
    const header = req.header(config.session.csrfHeader) || ''
    if (!req.user || header !== req.user.csrfToken) {
      res.status(403).json({ error: 'CSRF_FAILED', message: 'Kiểm tra bảo mật CSRF thất bại / CSRF 校验失败' })
      return
    }
    next()
  } catch (err) {
    next(err)
  }
}

/**
 * Client address for audit logs and login limits. Uses req.ip, which Express
 * derives from X-Forwarded-For only for the number of proxies configured in
 * TRUST_PROXY, so a client cannot forge its address with the header.
 */
export function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || ''
}
