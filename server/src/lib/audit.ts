import { db } from '../db/index.js'

export type AuditInput = {
  entityType: string
  entityId?: string | number | null
  action: string
  fieldName?: string | null
  oldValue?: unknown
  newValue?: unknown
  userId?: number | null
  userName?: string | null
  ipAddress?: string | null
}

function toText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

export async function writeAudit(input: AuditInput): Promise<void> {
  try {
    await db.query(
      'INSERT INTO audit_logs (entity_type, entity_id, action, field_name, old_value, new_value, user_id, user_name, ip_address) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [
        input.entityType,
        input.entityId === null || input.entityId === undefined ? null : String(input.entityId),
        input.action,
        input.fieldName ?? null,
        toText(input.oldValue),
        toText(input.newValue),
        input.userId ?? null,
        input.userName ?? null,
        input.ipAddress ?? null
      ]
    )
  } catch (err) {
    console.error('[audit] failed to write audit log', err)
  }
}
