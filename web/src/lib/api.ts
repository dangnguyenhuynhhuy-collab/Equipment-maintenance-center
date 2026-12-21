import { DEMO_MODE, previewBlob, previewJson } from './demo'

export class ApiError extends Error {
  status: number
  payload: unknown

  constructor(status: number, message: string, payload?: unknown) {
    super(message)
    this.status = status
    this.payload = payload
  }
}

let csrfToken: string | null = null

export function setCsrfToken(token: string | null): void {
  csrfToken = token
}

export function getCsrfToken(): string | null {
  return csrfToken
}

type Query = Record<string, string | number | undefined | null>

export function buildQuery(query?: Query): string {
  if (!query) return ''
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.append(key, String(value))
  })
  const text = params.toString()
  return text ? '?' + text : ''
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; query?: Query } = {}
): Promise<T> {
  const method = options.method ?? 'GET'

  if (DEMO_MODE) {
    if (method !== 'GET' && method !== 'HEAD') {
      throw new ApiError(405, 'Chế độ xem trước chỉ đọc / 预览模式为只读，无法写入数据')
    }
    return previewJson<T>(path + buildQuery(options.query))
  }

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && method !== 'HEAD' && csrfToken) headers['X-CSRF-Token'] = csrfToken

  const response = await fetch('/api' + path + buildQuery(options.query), {
    method,
    headers,
    credentials: 'include',
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  })

  const text = await response.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = text
    }
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'message' in payload
        ? String((payload as { message: unknown }).message)
        : 'HTTP ' + response.status
    throw new ApiError(response.status, message, payload)
  }

  return payload as T
}

/** POST with multipart/form-data (Excel upload). */
export async function apiUpload<T>(path: string, body: unknown): Promise<T> {
  if (DEMO_MODE) {
    throw new ApiError(405, 'Chế độ xem trước chỉ đọc / 预览模式为只读，无法写入数据')
  }
  const headers: Record<string, string> = { Accept: 'application/json' }
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  if (!isForm) headers['Content-Type'] = 'application/json'
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken

  const response = await fetch('/api' + path, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: isForm ? (body as FormData) : JSON.stringify(body)
  })

  const text = await response.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = text
    }
  }
  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'message' in payload
        ? String((payload as { message: unknown }).message)
        : 'HTTP ' + response.status
    throw new ApiError(response.status, message, payload)
  }
  return payload as T
}

/** Download a generated file (xlsx / csv) using the authenticated session. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const response = DEMO_MODE
    ? await previewBlob(path)
    : await (async () => {
        const res = await fetch('/api' + path, { credentials: 'include' })
        if (!res.ok) {
          // show the server's own reason (e.g. no points yet) instead of a bare failure
          let message = 'Tải file không được (mã ' + res.status + ') / 下载失败'
          try {
            const body = (await res.json()) as { message?: string }
            if (body?.message) message = body.message
          } catch {
            // not JSON
          }
          throw new ApiError(res.status, message)
        }
        return res.blob()
      })()
  const blob = response
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
