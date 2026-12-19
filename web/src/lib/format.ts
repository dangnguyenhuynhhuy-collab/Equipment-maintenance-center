export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return value.toLocaleString('vi-VN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  })
}

export function formatMonth(value: string): string {
  const parts = value.split('-')
  if (parts.length < 2) return value
  return parts[1] + '/' + parts[0].slice(2)
}

export const STATUS_COLORS: Record<string, string> = {
  GREEN: '#16a34a',
  YELLOW: '#eab308',
  ORANGE: '#f97316',
  RED: '#dc2626',
  PENDING: '#94a3b8',
  PENDING_STANDARD: '#8b5cf6'
}
