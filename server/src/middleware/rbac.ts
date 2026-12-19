import type { NextFunction, Request, Response } from 'express'
import { writeAudit } from '../lib/audit.js'
import { clientIp } from './auth.js'

/**
 * Server side authorisation guard. UI level hiding is only a convenience,
 * the real enforcement happens here on every API call.
 */
/**
 * Accepts the request when the user owns at least one of the listed
 * permissions. Used by the import endpoints where every data type has its
 * own permission (oil master, equipment, test plan, laboratory result).
 */
export function requireAnyPermission(permissions: string[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập / 请先登录' })
        return
      }
      if (!permissions.some((permission) => req.user!.permissions.includes(permission))) {
        await writeAudit({
          entityType: 'permission',
          entityId: String(req.user.id),
          action: 'ACCESS_DENIED',
          fieldName: permissions.join('|'),
          userId: req.user.id,
          userName: req.user.username,
          ipAddress: clientIp(req)
        })
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Không có quyền thực hiện thao tác này / 无权执行此操作',
          requiredPermissions: permissions
        })
        return
      }
      next()
    } catch (err) {
      next(err)
    }
  }
}

export function requirePermission(permission: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập / 请先登录' })
        return
      }
      if (!req.user.permissions.includes(permission)) {
        await writeAudit({
          entityType: 'permission',
          entityId: String(req.user.id),
          action: 'ACCESS_DENIED',
          fieldName: permission,
          userId: req.user.id,
          userName: req.user.username,
          ipAddress: clientIp(req)
        })
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Không có quyền thực hiện thao tác này / 无权执行此操作',
          requiredPermission: permission
        })
        return
      }
      next()
    } catch (err) {
      next(err)
    }
  }
}
