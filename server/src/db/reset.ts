import fs from 'node:fs'
import { config } from '../config.js'

/**
 * Destructive reset: removes the local database directory so the next
 * start recreates an empty schema. Only allowed in development.
 */
if (config.isProduction) {
  console.error('[db] reset is disabled in production')
  process.exit(1)
}

const dir = config.db.dataDir
if (fs.existsSync(dir)) {
  fs.rmSync(dir, { recursive: true, force: true })
  console.log('[db] removed database directory: ' + dir)
} else {
  console.log('[db] nothing to remove at ' + dir)
}
