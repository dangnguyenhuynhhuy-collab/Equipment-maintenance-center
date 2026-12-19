/**
 * Form helpers: the UI works with strings, the API expects typed values.
 */
export function toNumber(value: string | undefined): number | null {
  if (value === undefined || value === null) return null
  const trimmed = String(value).trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

export function toBoolean(value: string | undefined): boolean {
  return value === 'true' || value === '1'
}

export function toPayload(
  values: Record<string, string | number | null | undefined>,
  numericFields: string[] = [],
  booleanFields: string[] = []
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  Object.entries(values).forEach(([key, raw]) => {
    const value = raw === null || raw === undefined ? '' : String(raw)
    if (numericFields.includes(key)) {
      payload[key] = toNumber(value)
      return
    }
    if (booleanFields.includes(key)) {
      payload[key] = toBoolean(value)
      return
    }
    payload[key] = value === '' ? null : value
  })
  return payload
}

export function initialValues(
  fields: Array<{ name: string }>,
  source?: Record<string, unknown> | null
): Record<string, string> {
  const values: Record<string, string> = {}
  fields.forEach((field) => {
    const raw = source?.[field.name]
    values[field.name] = raw === null || raw === undefined ? '' : String(raw)
  })
  return values
}
