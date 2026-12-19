const BASE = 'http://localhost:3001'
let cookie = ''
let csrf = ''
async function call(method, url, body) {
  const headers = { Accept: 'application/json' }
  if (cookie) headers.Cookie = cookie
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ')
  let data = null
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) data = await res.json()
  return { status: res.status, data }
}
;(async () => {
  await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  csrf = (await call('GET', '/api/auth/me')).data.csrfToken

  // remove test sampling points
  const points = (await call('GET', '/api/master-data/sampling-points')).data.items
  for (const p of points.filter((x) => x.code.startsWith('UI-') || x.code.startsWith('TEST-'))) {
    const r = await call('DELETE', '/api/master-data/sampling-points/' + p.id)
    console.log('point', p.code, r.status)
  }

  // remove test equipment
  const eq = (await call('GET', '/api/master-data/equipment?pageSize=200')).data.items
  for (const e of eq.filter((x) => x.code.startsWith('TEST-') || x.code.startsWith('UI-'))) {
    const r = await call('DELETE', '/api/master-data/equipment/' + e.id)
    console.log('equipment', e.code, r.status)
  }

  // remove test oils (+ their standards)
  const oils = (await call('GET', '/api/master-data/oil-master?pageSize=200')).data.items
  for (const o of oils.filter((x) => /^(UI-|IMP-|TEST-)/.test(x.code))) {
    const stds = (await call('GET', '/api/master-data/oil-master/' + o.id + '/standards')).data.items
    for (const s of stds) {
      const r = await call('DELETE', '/api/master-data/oil-master/standards/' + s.id)
      console.log('standard', s.parameter_code, r.status)
    }
    const r = await call('DELETE', '/api/master-data/oil-master/' + o.id)
    console.log('oil', o.code, r.status)
  }

  const finalOils = (await call('GET', '/api/master-data/oil-master?pageSize=200')).data
  const finalEq = (await call('GET', '/api/master-data/equipment?pageSize=200')).data
  const finalPoints = (await call('GET', '/api/master-data/sampling-points')).data
  console.log('FINAL oils:', finalOils.total, '| equipment:', finalEq.total, '| points:', finalPoints.items.length)
})().catch((e) => { console.error('CLEANUP ERROR', e.message); process.exit(1) })
