/**
 * Static preview mode / 静态预览模式.
 *
 * The deployed preview keeps the exact same React application, but the data
 * source is a JSON snapshot captured from the real PostgreSQL database
 * through the real API. Write operations are disabled and clearly labelled.
 */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true'

type Manifest = { routes: Record<string, string> }

let manifestPromise: Promise<Manifest> | null = null

export function loadManifest(): Promise<Manifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(new URL('demo/manifest.json', document.baseURI).toString())
      .then((response) => {
        if (!response.ok) throw new Error('manifest missing')
        return response.json() as Promise<Manifest>
      })
      .catch(() => ({ routes: {} }))
  }
  return manifestPromise
}

export async function resolvePreviewFile(pathWithQuery: string): Promise<string | null> {
  const manifest = await loadManifest()
  const key = pathWithQuery.replace(/^\//, '')
  if (manifest.routes[key]) return new URL(manifest.routes[key], document.baseURI).toString()
  const withoutQuery = key.split('?')[0]
  if (manifest.routes[withoutQuery]) return new URL(manifest.routes[withoutQuery], document.baseURI).toString()
  return null
}

export async function previewJson<T>(pathWithQuery: string): Promise<T> {
  const file = await resolvePreviewFile(pathWithQuery)
  if (!file) {
    throw new Error(
      'Dữ liệu xem trước không có cho truy vấn này / 预览数据不包含该请求: ' + pathWithQuery
    )
  }
  const response = await fetch(file)
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return (await response.json()) as T
}

export async function previewBlob(pathWithQuery: string): Promise<Blob> {
  const file = await resolvePreviewFile(pathWithQuery)
  if (!file) {
    throw new Error(
      'Tệp xem trước không có cho truy vấn này / 预览文件不包含该请求: ' + pathWithQuery
    )
  }
  const response = await fetch(file)
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return response.blob()
}
