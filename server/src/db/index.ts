import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import { config } from '../config.js'
import type { Pool, PoolClient } from 'pg'

export type QueryRow = Record<string, unknown>

/**
 * Thin PostgreSQL access layer.
 *
 * The whole application talks to PostgreSQL through query() using native
 * $1 placeholders. Two engines are supported:
 *
 *   DB_DRIVER=pglite    (default) embedded PostgreSQL compiled to WASM,
 *                       the data directory lives next to the server
 *   DB_DRIVER=postgres  a real PostgreSQL server (Neon, RDS, self hosted)
 *
 * Switching between them requires no SQL change at all.
 */
class Database {
  private lite: PGlite | null = null
  private connecting: Promise<PGlite> | null = null
  private pool: Pool | null = null

  async init(): Promise<void> {
    if (config.db.driver === 'postgres') {
      await this.getPool()
      return
    }
    await this.getClient()
  }

  private async getClient(): Promise<PGlite> {
    if (this.lite) return this.lite
    if (!this.connecting) {
      this.connecting = (async () => {
        // PGlite creates the leaf directory only, the parents must exist
        fs.mkdirSync(config.db.dataDir, { recursive: true })
        const client = await PGlite.create({ dataDir: config.db.dataDir })
        this.lite = client
        return client
      })()
    }
    return this.connecting
  }

  private async getPool(): Promise<Pool> {
    if (!this.pool) {
      // the driver is loaded lazily so the embedded engine works without it
      const { Pool: PgPool } = await import('pg')
      this.pool = new PgPool({
        connectionString: config.db.url,
        max: Number(process.env.PG_POOL_MAX || 10),
        ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined
      })
    }
    return this.pool
  }

  async query<T extends QueryRow = QueryRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (config.db.driver === 'postgres') {
      const pool = await this.getPool()
      const result = await pool.query(sql, params as never[])
      return result.rows as T[]
    }
    const client = await this.getClient()
    const result = await client.query<T>(sql, params as never[])
    return result.rows
  }

  async exec(sql: string): Promise<void> {
    if (config.db.driver === 'postgres') {
      const pool = await this.getPool()
      await pool.query(sql)
      return
    }
    const client = await this.getClient()
    await client.exec(sql)
  }

  async transaction<T>(
    fn: (tx: { query: <R extends QueryRow = QueryRow>(sql: string, params?: unknown[]) => Promise<R[]> }) => Promise<T>
  ): Promise<T> {
    if (config.db.driver === 'postgres') {
      const pool = await this.getPool()
      const client: PoolClient = await pool.connect()
      try {
        await client.query('BEGIN')
        const out = await fn({
          query: async <R extends QueryRow = QueryRow>(sql: string, params: unknown[] = []) =>
            (await client.query(sql, params as never[])).rows as R[]
        })
        await client.query('COMMIT')
        client.release()
        return out
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined)
        client.release()
        throw err
      }
    }
    const client = await this.getClient()
    await client.exec('BEGIN')
    try {
      const out = await fn({ query: async <R extends QueryRow = QueryRow>(sql: string, params: unknown[] = []) =>
        (await client.query<R>(sql, params as never[])).rows
      })
      await client.exec('COMMIT')
      return out
    } catch (err) {
      await client.exec('ROLLBACK')
      throw err
    }
  }

  async bulkInsert(statements: string[]): Promise<void> {
    if (!statements.length) return
    await this.transaction(async () => {
      for (const statement of statements) {
        await this.exec(statement)
      }
    })
  }

  async close(): Promise<void> {
    if (this.lite) {
      await this.lite.close()
      this.lite = null
      this.connecting = null
    }
    if (this.pool) {
      await this.pool.end()
      this.pool = null
    }
  }

  get engine(): string {
    return config.db.driver === 'postgres'
      ? 'PostgreSQL server (' + maskUrl(config.db.url) + ')'
      : 'PostgreSQL (PGlite embedded engine)'
  }
}

export const db = new Database()

export function maskUrl(url: string): string {
  return url.replace(/:\/\/([^:]+):([^@]+)@/, '://$1:***@')
}

export function escapeLiteral(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'"
}

export function buildInsert(table: string, columns: string[], values: unknown[]): string {
  const cols = columns.map((c) => '"' + c + '"').join(', ')
  const vals = values
    .map((v) => {
      if (v === null || v === undefined) return 'NULL'
      if (typeof v === 'number') return String(v)
      if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
      if (typeof v === 'object') return escapeLiteral(JSON.stringify(v))
      return escapeLiteral(String(v))
    })
    .join(', ')
  return 'INSERT INTO ' + table + ' (' + cols + ') VALUES (' + vals + ')'
}
