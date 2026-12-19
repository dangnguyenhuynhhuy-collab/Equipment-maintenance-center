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
  else data = Buffer.from(await res.arrayBuffer())
  return { status: res.status, data }
}
;(async () => {
  await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  csrf = (await call('GET', '/api/auth/me')).data.csrfToken

  const samples = (await call('GET', '/api/samples?pageSize=500')).data.items
  const testSamples = samples.filter((s) => (s.notes || '').includes('Phase 3') || (s.notes || '') === 'imported')
  console.log('test samples found:', testSamples.length, testSamples.map((s) => s.sampleCode).join(','))
  for (const s of testSamples) {
    const results = (await call('GET', '/api/results?sampleId=' + s.id)).data.items
    for (const r of results) {
      const d = await call('DELETE', '/api/results/' + r.id)
      if (d.status !== 200) console.log('  result delete', r.id, d.status, JSON.stringify(d.data).slice(0, 120))
    }
    const d = await call('DELETE', '/api/samples/' + s.id)
    console.log('  sample', s.sampleCode, d.status, d.status !== 200 ? JSON.stringify(d.data).slice(0, 140) : '')
  }

  const plans = (await call('GET', '/api/test-plans')).data.items
  const testPlans = plans.filter(
    (p) =>
      (p.notes || '').includes('Phase 3') ||
      (p.notes || '').includes('imported plan') ||
      (p.notes || '').includes('Copied from') ||
      String(p.planCode).startsWith('PLAN-IMP-') ||
      String(p.planCode).startsWith('PLAN-UI-')
  )
  console.log('test plans found:', testPlans.length, testPlans.map((p) => p.planCode).join(','))
  for (const p of testPlans) {
    const d = await call('DELETE', '/api/test-plans/' + p.id)
    console.log('  plan', p.planCode, d.status, d.status !== 200 ? JSON.stringify(d.data).slice(0, 140) : '')
  }

  const s2 = (await call('GET', '/api/samples')).data.summary
  const p2 = (await call('GET', '/api/test-plans')).data.summary
  const r2 = (await call('GET', '/api/results')).data.summary
  console.log('FINAL samples:', JSON.stringify(s2))
  console.log('FINAL plans:', JSON.stringify(p2))
  console.log('FINAL results:', JSON.stringify(r2))
})().catch((e) => { console.error('CLEANUP ERROR', e.message); process.exit(1) })
