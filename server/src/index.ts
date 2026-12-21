import express from 'express'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.js'
import { db } from './db/index.js'
import { runMigration, ensureBootstrapAdmin, ensureRoles, flagDefaultPasswords } from './db/migrate.js'
import { runSeed } from './db/seed.js'
import { requireAuth, requireCsrf } from './middleware/auth.js'
import { errorHandler, notFound } from './middleware/error.js'
import { securityHeaders } from './middleware/security.js'
import authRoutes from './routes/auth.routes.js'
import metaRoutes from './routes/meta.routes.js'
import dashboardRoutes from './routes/dashboard.routes.js'
import masterDataRoutes from './routes/masterdata.routes.js'
import importExportRoutes from './routes/importexport.routes.js'
import reportRoutes from './routes/report.routes.js'
import adminRoutes from './routes/admin.routes.js'
import testPlanRoutes from './routes/testplan.routes.js'
import sampleRoutes from './routes/sample.routes.js'
import resultRoutes from './routes/result.routes.js'
import analysisRoutes from './routes/analysis.routes.js'
import abnormalityRoutes from './routes/abnormality.routes.js'
import trendRoutes from './routes/trend.routes.js'
import vibrationRoutes from './routes/vibration.routes.js'
import conditionRoutes from './routes/condition.routes.js'
import maintenanceRoutes from './routes/maintenance.routes.js'
import bulkDeleteRoutes from './routes/bulkDelete.routes.js'
import oilImportRoutes from './routes/oilImport.routes.js'
import maintenanceReportRoutes from './routes/maintenanceReport.routes.js'
import { seedMaintenance } from './db/seedMaintenance.js'
import { ensureStandardSet } from './lib/oilStandards.js'
import { demoRemoved, purgeDemoDataOnce } from './lib/demoPurge.js'

async function bootstrap(): Promise<void> {
  const app = express()

  app.set('trust proxy', config.trustProxy)
  app.disable('x-powered-by')
  app.use(securityHeaders)
  app.use(express.json({ limit: '8mb' }))
  app.use(express.urlencoded({ extended: true }))
  app.use(cookieParser())
  app.use(
    cors({
      origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
      credentials: true
    })
  )

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'oil-analysis-center', time: new Date().toISOString() })
  })

  app.use('/api/auth', authRoutes)
  // lists users, equipment and departments: never public
  app.use('/api/meta', requireAuth, requireCsrf, metaRoutes)

  // everything below requires an authenticated session
  app.use('/api/dashboard', requireAuth, requireCsrf, dashboardRoutes)
  app.use('/api/master-data', requireAuth, requireCsrf, masterDataRoutes)
  app.use('/api/master-data', requireAuth, requireCsrf, importExportRoutes)
  app.use('/api/admin', requireAuth, requireCsrf, adminRoutes)
  app.use('/api/test-plans', requireAuth, requireCsrf, testPlanRoutes)
  app.use('/api/samples', requireAuth, requireCsrf, sampleRoutes)
  app.use('/api/results', requireAuth, requireCsrf, resultRoutes)
  app.use('/api/analysis', requireAuth, requireCsrf, analysisRoutes)
  app.use('/api/abnormalities', requireAuth, requireCsrf, abnormalityRoutes)
  app.use('/api/trends', requireAuth, requireCsrf, trendRoutes)
  app.use('/api/reports', requireAuth, requireCsrf, reportRoutes)
  app.use('/api/vibration', requireAuth, requireCsrf, vibrationRoutes)
  app.use('/api/condition', requireAuth, requireCsrf, conditionRoutes)
  app.use('/api/oil-import', requireAuth, requireCsrf, oilImportRoutes)
  app.use('/api/maintenance/report', requireAuth, requireCsrf, maintenanceReportRoutes)
  app.use('/api/maintenance', requireAuth, requireCsrf, maintenanceRoutes)
  app.use('/api/bulk-delete', requireAuth, requireCsrf, bulkDeleteRoutes)

  app.use('/api', notFound)

  // serve the built SPA when it exists (production single-port deployment)
  if (fs.existsSync(path.join(config.web.distDir, 'index.html'))) {
    app.use(express.static(config.web.distDir))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next()
        return
      }
      res.sendFile(path.join(config.web.distDir, 'index.html'))
    })
  }

  app.use(errorHandler)

  if (config.db.autoMigrate) {
    await runMigration()
  } else {
    await ensureRoles()
  }
  // once the DEMO data has been removed it is never seeded again
  if (config.db.autoSeed && config.db.seedDemoData && !(await demoRemoved())) {
    await runSeed()
    // maintenance DEMO rows are added separately so older databases get them too
    await seedMaintenance()
  }
  // an empty database always owns a usable administrator
  await ensureBootstrapAdmin()
  // accounts still using a published password must change it at next login
  await flagDefaultPasswords()
  // DEMO data is removed once, at the first start of this version
  await purgeDemoDataOnce()
  // oil standards 46 / 220 / 320, written once per database
  await ensureStandardSet()
  if (config.isProduction && !config.session.cookieSecure) {
    console.warn('[security] COOKIE_SECURE=false in production: enable it once the site is served over HTTPS')
  }
  if (config.allowDefaultPasswords) {
    console.warn('[security] ALLOW_DEFAULT_PASSWORDS=true: default passwords are accepted (development only)')
  }
  // expired sessions are removed every hour
  setInterval(() => {
    db.query('DELETE FROM sessions WHERE expires_at < now()').catch((err) =>
      console.error('[db] session cleanup failed', err)
    )
  }, 60 * 60 * 1000).unref()

  app.listen(config.port, () => {
    console.log('[server] EQUIPMENT MAINTENANCE CENTER API listening on http://localhost:' + config.port)
    console.log('[server] database: ' + db.engine)
  })
}

bootstrap().catch((err) => {
  console.error('[server] fatal error during bootstrap', err)
  process.exit(1)
})
