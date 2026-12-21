import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const serverRoot = path.resolve(__dirname, '..')

function loadDotEnv() {
  const candidates = [
    path.resolve(serverRoot, '.env'),
    path.resolve(serverRoot, '..', '.env')
  ]
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue
    const raw = fs.readFileSync(file, 'utf8')
    for (const line of raw.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const idx = trimmed.indexOf('=')
      if (idx === -1) continue
      const key = trimmed.slice(0, idx).trim()
      const value = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '')
      if (!(key in process.env)) process.env[key] = value
    }
  }
}

loadDotEnv()

const bool = (value: string | undefined, fallback: boolean) => {
  if (value === undefined) return fallback
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT || 3001),
  // time zone of the plant: month boundaries of breakdowns and KPI
  plantTz: process.env.PLANT_TZ || 'Asia/Ho_Chi_Minh',
  // number of reverse proxies in front of the app (Caddy / Nginx / platform).
  // 0 = the app is reached directly, X-Forwarded-For is then ignored.
  trustProxy: Number(process.env.TRUST_PROXY ?? 1),
  // development only: lets the test scripts keep the published demo password.
  // When false, every account still using a published default password must
  // change it before it can use the system.
  allowDefaultPasswords: bool(process.env.ALLOW_DEFAULT_PASSWORDS, false),
  db: {
    // pglite = embedded PostgreSQL (default, no server needed)
    // postgres = a real PostgreSQL server (production)
    driver: (process.env.DB_DRIVER === 'postgres' ? 'postgres' : 'pglite') as 'pglite' | 'postgres',
    url: process.env.DATABASE_URL || '',
    ssl: bool(process.env.DATABASE_SSL, false),
    dataDir: path.resolve(serverRoot, process.env.PGDATA_DIR || './data/pgdata'),
    autoMigrate: bool(process.env.DB_AUTO_MIGRATE, true),
    autoSeed: bool(process.env.DB_AUTO_SEED, true),
    seedDemoData: bool(process.env.SEED_DEMO_DATA, false)
  },
  uploadsDir: path.resolve(serverRoot, process.env.UPLOADS_DIR || './data/uploads'),
  session: {
    ttlHours: Number(process.env.SESSION_TTL_HOURS || 12),
    cookieSecure: bool(process.env.COOKIE_SECURE, false),
    cookieName: 'oac_session',
    csrfHeader: 'x-csrf-token'
  },
  web: {
    distDir: path.resolve(serverRoot, '..', 'web', 'dist')
  }
}

export type AppConfig = typeof config
