import type { NextFunction, Request, Response } from 'express'
import { ZodError } from 'zod'

export function notFound(req: Request, res: Response): void {
  res.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy tài nguyên / 未找到资源' })
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: 'Dữ liệu không hợp lệ / 数据校验失败',
      issues: err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }))
    })
    return
  }
  // a route can show its own bilingual message to the user by setting expose: true
  const e = err as { status?: number; expose?: boolean; message?: string; code?: string } | null
  if (e?.expose && (e.status === 400 || e.status === 404 || e.status === 409) && e.message) {
    res.status(e.status).json({ error: e.status === 404 ? 'NOT_FOUND' : e.status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message: e.message })
    return
  }
  if (e?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'File quá lớn / 文件过大' })
    return
  }
  // errors raised by body-parser (invalid JSON, body too large)
  const status = (err as { status?: number; type?: string } | null)?.status
  if (status === 400 || status === 413) {
    res.status(status).json({
      error: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
      message:
        status === 413
          ? 'Dữ liệu gửi lên quá lớn / 请求数据过大'
          : 'Yêu cầu không hợp lệ / 请求格式错误'
    })
    return
  }
  // the detail stays in the server log only: never expose SQL or stack
  // traces to the browser
  console.error('[error]', req.method, req.originalUrl, err instanceof Error ? err.stack || err.message : err)
  res.status(500).json({
    error: 'INTERNAL_ERROR',
    message: 'Lỗi hệ thống, vui lòng thử lại / 系统错误，请重试'
  })
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}
