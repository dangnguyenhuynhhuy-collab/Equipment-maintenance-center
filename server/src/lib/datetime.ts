/**
 * Date helpers / 日期工具.
 *
 * PostgreSQL returns DATE columns as a JavaScript Date object (the embedded
 * PGlite engine and the `pg` driver both do that). The API always exposes
 * plain ISO dates so the frontend never has to guess the format.
 */

export function toDateString(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString().slice(0, 10)
  }
  const text = String(value)
  if (!text) return null
  return text.slice(0, 10)
}

export function toTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString()
  }
  const text = String(value)
  return text ? text : null
}
