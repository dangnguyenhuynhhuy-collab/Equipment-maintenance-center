const fs = require('fs')
const path = require('path')

const BASE = process.env.OAC_API || 'http://localhost:3001'
const OUT = path.join(__dirname, '..', 'web', 'public', 'demo')
let cookie = ''

async function call(method, url, body) {
  const headers = { Accept: 'application/json' }
  if (cookie) headers.Cookie = cookie
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ')
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('json')) return { status: res.status, data: await res.json() }
  const buf = Buffer.from(await res.arrayBuffer())
  return { status: res.status, buffer: buf }
}

const writeJson = (name, data) => {
  fs.mkdirSync(path.join(OUT, 'downloads'), { recursive: true })
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 1))
  console.log('  saved', name)
}

;(async () => {
  const login = await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  if (login.status !== 200) throw new Error('login failed: ' + login.status)
  console.log('logged in, capturing snapshot...')

  const routes = {}

  const me = await call('GET', '/api/auth/me')
  // never publish a live session token in the static preview
  const meSnapshot = { ...me.data, csrfToken: 'static-preview' }
  writeJson('auth-me.json', meSnapshot)
  routes['auth/me'] = 'demo/auth-me.json'

  const meta = await call('GET', '/api/meta')
  writeJson('meta.json', meta.data)
  routes['meta'] = 'demo/meta.json'

  const dash = await call('GET', '/api/dashboard/summary')
  writeJson('dashboard-summary.json', dash.data)
  routes['dashboard/summary'] = 'demo/dashboard-summary.json'

  const oils = await call('GET', '/api/master-data/oil-master?pageSize=200')
  writeJson('oil-master.json', oils.data)
  routes['master-data/oil-master'] = 'demo/oil-master.json'

  for (const oil of oils.data.items) {
    const stds = await call('GET', '/api/master-data/oil-master/' + oil.id + '/standards')
    writeJson('standards-' + oil.id + '.json', stds.data)
    routes['master-data/oil-master/' + oil.id + '/standards'] = 'demo/standards-' + oil.id + '.json'
  }

  const eq = await call('GET', '/api/master-data/equipment?pageSize=200')
  writeJson('equipment.json', eq.data)
  routes['master-data/equipment'] = 'demo/equipment.json'

  const points = await call('GET', '/api/master-data/sampling-points')
  writeJson('sampling-points.json', points.data)
  routes['master-data/sampling-points'] = 'demo/sampling-points.json'

  const plans = await call('GET', '/api/test-plans')
  writeJson('test-plans.json', plans.data)
  routes['test-plans'] = 'demo/test-plans.json'

  const samples = await call('GET', '/api/samples')
  writeJson('samples.json', samples.data)
  routes['samples'] = 'demo/samples.json'

  const results = await call('GET', '/api/results')
  writeJson('results.json', results.data)
  routes['results'] = 'demo/results.json'

  const users = await call('GET', '/api/admin/users')
  writeJson('admin-users.json', users.data)
  routes['admin/users'] = 'demo/admin-users.json'

  const roles = await call('GET', '/api/admin/roles')
  writeJson('admin-roles.json', roles.data)
  routes['admin/roles'] = 'demo/admin-roles.json'

  const audit = await call('GET', '/api/admin/audit-logs?limit=120')
  writeJson('admin-audit-logs.json', audit.data)
  routes['admin/audit-logs'] = 'demo/admin-audit-logs.json'

  const settings = await call('GET', '/api/admin/settings')
  writeJson('admin-settings.json', settings.data)
  routes['admin/settings'] = 'demo/admin-settings.json'

  /* ------------------- Phase 4 : analysis / abnormality / trend ------------------- */
  const analysis = await call('GET', '/api/analysis')
  writeJson('analysis.json', analysis.data)
  routes['analysis'] = 'demo/analysis.json'

  const abnormalities = await call('GET', '/api/abnormalities')
  writeJson('abnormalities.json', abnormalities.data)
  routes['abnormalities'] = 'demo/abnormalities.json'

  const detected = await call('GET', '/api/abnormalities/detect?limit=60')
  writeJson('abnormalities-detect.json', detected.data)
  routes['abnormalities/detect'] = 'demo/abnormalities-detect.json'

  for (const item of (abnormalities.data.items || []).slice(0, 12)) {
    const detail = await call('GET', '/api/abnormalities/' + item.id)
    writeJson('abnormality-' + item.id + '.json', detail.data)
    routes['abnormalities/' + item.id] = 'demo/abnormality-' + item.id + '.json'
  }

  const trendParams = await call('GET', '/api/trends/parameters')
  writeJson('trend-parameters.json', trendParams.data)
  routes['trends/parameters'] = 'demo/trend-parameters.json'

  for (const param of trendParams.data.items || []) {
    const series = await call('GET', '/api/trends?parameterCode=' + param.code)
    writeJson('trend-' + param.code + '.json', series.data)
    routes['trends?parameterCode=' + param.code] = 'demo/trend-' + param.code + '.json'
  }

  for (const equipment of (eq.data.items || []).slice(0, 3)) {
    const detail = await call('GET', '/api/trends/equipment/' + equipment.id)
    writeJson('trend-equipment-' + equipment.id + '.json', detail.data)
    routes['trends/equipment/' + equipment.id] = 'demo/trend-equipment-' + equipment.id + '.json'
    for (const param of trendParams.data.items || []) {
      const series = await call('GET', '/api/trends?parameterCode=' + param.code + '&equipmentId=' + equipment.id)
      writeJson('trend-' + param.code + '-eq' + equipment.id + '.json', series.data)
      routes['trends?parameterCode=' + param.code + '&equipmentId=' + equipment.id] =
        'demo/trend-' + param.code + '-eq' + equipment.id + '.json'
    }
  }

  for (const signal of (analysis.data.signals || []).slice(0, 12)) {
    const detail = await call('GET', '/api/analysis/samples/' + signal.sampleId)
    writeJson('analysis-sample-' + signal.sampleId + '.json', detail.data)
    routes['analysis/samples/' + signal.sampleId] = 'demo/analysis-sample-' + signal.sampleId + '.json'
  }

  // parameter sheet of the samples, used by the result entry form
  for (const sample of (samples.data.items || []).slice(0, 15)) {
    const params = await call('GET', '/api/results/parameters?sampleId=' + sample.id)
    writeJson('result-parameters-' + sample.id + '.json', params.data)
    routes['results/parameters?sampleId=' + sample.id] = 'demo/result-parameters-' + sample.id + '.json'
  }

  // downloadable exports
  const downloads = [
    ['/api/master-data/oil-master/export?format=xlsx', 'oac-oil-master.xlsx', 'master-data/oil-master/export?format=xlsx'],
    ['/api/master-data/oil-master/export?format=csv', 'oac-oil-master.csv', 'master-data/oil-master/export?format=csv'],
    ['/api/master-data/equipment/export?format=xlsx', 'oac-equipment.xlsx', 'master-data/equipment/export?format=xlsx'],
    ['/api/master-data/oil-master/standards/export?format=xlsx', 'oac-standards.xlsx', 'master-data/oil-master/standards/export?format=xlsx'],
    ['/api/test-plans/export?format=xlsx', 'oac-test-plan.xlsx', 'test-plans/export?format=xlsx'],
    ['/api/test-plans/export?format=csv', 'oac-test-plan.csv', 'test-plans/export?format=csv'],
    ['/api/samples/export?format=xlsx', 'oac-samples.xlsx', 'samples/export?format=xlsx'],
    ['/api/results/export?format=csv', 'oac-results.csv', 'results/export?format=csv'],
    ['/api/results/export?format=xlsx', 'oac-results.xlsx', 'results/export?format=xlsx'],
    ['/api/master-data/import/template/test_plan', 'oac-template-test-plan.xlsx', 'master-data/import/template/test_plan'],
    ['/api/master-data/import/template/result', 'oac-template-result.xlsx', 'master-data/import/template/result']
  ]

  // ---- Vibration, oil-point temperature, gearbox condition / 振动、油样点温度、齿轮箱状态 ----
  await (async () => {
    for (const [url, name, key] of [
      ['/api/vibration/overview', 'vibration-overview.json', 'vibration/overview'],
      ['/api/condition', 'condition.json', 'condition'],
      ['/api/condition/thermal/overview', 'condition-thermal-overview.json', 'condition/thermal/overview']
    ]) {
      const res = await call('GET', url)
      if (res.status === 200) { writeJson(name, res.data); routes[key] = 'demo/' + name } else console.log('  SKIP', url, res.status)
    }
  })()

  // ---- Equipment maintenance modules / 设备保全模块 ----
  const today = new Date()
  const ym = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
  const months = []
  for (let i = 0; i < 6; i++) months.push(ym(new Date(today.getFullYear(), today.getMonth() - i, 1)))
  const save = async (url, name, key) => {
    const res = await call('GET', url)
    if (res.status !== 200) { console.log('  SKIP', url, res.status); return null }
    writeJson(name, res.data)
    routes[key] = 'demo/' + name
    return res.data
  }
  const overview = await save('/api/maintenance/thermal/overview', 'mt-thermal-overview.json', 'maintenance/thermal/overview')
  for (const pr of ['MIXING', 'EXTRUSION', 'BUILDING', 'CURING']) {
    await save('/api/maintenance/thermal/overview?process=' + pr, 'mt-thermal-overview-' + pr + '.json', 'maintenance/thermal/overview?process=' + pr)
  }
  const imageIds = new Set()
  for (const p of (overview && overview.points) || []) {
    if (p.latest && p.latest.imageId) imageIds.add(p.latest.imageId)
    const detail = await save('/api/maintenance/thermal/points/' + p.id, 'mt-thermal-point-' + p.id + '.json', 'maintenance/thermal/points/' + p.id)
    for (const r of (detail && detail.readings) || []) for (const img of r.images || []) imageIds.add(img.id)
  }
  await save('/api/maintenance/equipment-options', 'mt-equipment-options.json', 'maintenance/equipment-options')
  await save('/api/maintenance/kpi?months=2', 'mt-kpi-2.json', 'maintenance/kpi?months=2')
  for (const m of months) {
    await save('/api/maintenance/breakdowns?month=' + m, 'mt-breakdowns-' + m + '.json', 'maintenance/breakdowns?month=' + m)
    await save('/api/maintenance/kpi?month=' + m + '&months=6', 'mt-kpi-' + m + '.json', 'maintenance/kpi?month=' + m + '&months=6')
    const rep = await save('/api/maintenance/report/monthly?month=' + m, 'mt-report-' + m + '.json', 'maintenance/report/monthly?month=' + m)
    for (const t of (rep && rep.thermal) || []) if (t.imageId) imageIds.add(t.imageId)
  }
  fs.mkdirSync(path.join(OUT, 'images'), { recursive: true })
  for (const id of imageIds) {
    const res = await call('GET', '/api/maintenance/thermal/images/' + id)
    if (res.status === 200 && res.buffer) fs.writeFileSync(path.join(OUT, 'images', id + '.png'), res.buffer)
  }
  console.log('  saved', imageIds.size, 'thermal images')
  for (const lang of ['bi', 'vi', 'zh']) {
    downloads.push(['/api/maintenance/report/monthly.xlsx?month=' + months[0] + '&lang=' + lang, 'bao-cao-bao-tri-' + months[0] + '-' + lang + '.xlsx', 'maintenance/report/monthly.xlsx?month=' + months[0] + '&lang=' + lang])
  }

  fs.mkdirSync(path.join(OUT, 'downloads'), { recursive: true })
  for (const [url, name, key] of downloads) {
    const res = await call('GET', url)
    if (res.status === 200 && res.buffer) {
      fs.writeFileSync(path.join(OUT, 'downloads', name), res.buffer)
      routes[key] = 'demo/downloads/' + name
      console.log('  saved downloads/' + name, res.buffer.length + ' bytes')
    } else {
      console.log('  SKIP download', url, res.status)
    }
  }

  fs.writeFileSync(
    path.join(OUT, 'manifest.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        source: 'EQUIPMENT MAINTENANCE CENTER - live PostgreSQL (PGlite) snapshot',
        notice:
          'DEMO DATA snapshot for read-only preview. Chinese/Vietnamese production data is not included.',
        routes
      },
      null,
      1
    )
  )
  console.log('manifest written with', Object.keys(routes).length, 'routes')
})().catch((e) => { console.error('SNAPSHOT FAILED:', e.message); process.exit(1) })
