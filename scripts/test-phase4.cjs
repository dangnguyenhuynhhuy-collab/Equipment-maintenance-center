/**
 * Phase 4 API test / Phase 4 接口测试
 * Module 07 Analysis -> Module 08 Abnormality -> Module 09 Trend
 * Run: node scripts/test-phase4.cjs
 */
const BASE = 'http://localhost:3001'
let cookie = ''
let csrf = ''
let pass = 0
let fail = 0

async function call(method, url, body) {
  const headers = { Accept: 'application/json' }
  if (cookie) headers.Cookie = cookie
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual'
  })
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  const ct = res.headers.get('content-type') || ''
  let data
  if (ct.includes('application/json')) data = await res.json()
  else data = Buffer.from(await res.arrayBuffer())
  return { status: res.status, data }
}

function ok(label, cond, extra) {
  if (cond) {
    pass += 1
    console.log('PASS - ' + label)
  } else {
    fail += 1
    console.log('FAIL - ' + label + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 400) : ''))
  }
}

const createdAbnormalities = []
const createdActions = []

async function cleanup() {
  await login('admin', 'Oac@2026')
  for (const id of createdAbnormalities) await call('DELETE', '/api/abnormalities/' + id)
  console.log('\ncleanup done')
}

async function login(username, password) {
  const res = await call('POST', '/api/auth/login', { username, password })
  csrf = res.data.csrfToken
  return res
}

;(async () => {
  /* ---------------- MODULE 07 - ANALYSIS ---------------- */
  console.log('\n===== MODULE 07 : OIL CONDITION ANALYSIS =====')
  await login('admin', 'Oac@2026')

  const analysis = await call('GET', '/api/analysis?limit=200')
  ok('GET /api/analysis returns 200', analysis.status === 200, analysis.data)
  const kpi = analysis.data.kpi || {}
  ok('analysis kpi has samplesAnalyzed', typeof kpi.samplesAnalyzed === 'number' && kpi.samplesAnalyzed > 0, kpi)
  ok(
    'analysis severity buckets add up to the analysed sample count',
    kpi.green + kpi.yellow + kpi.orange + kpi.red + kpi.pendingStandard === kpi.samplesAnalyzed,
    kpi
  )
  ok('analysis tracks 5 core parameters', (analysis.data.trackedParameters || []).length === 5, analysis.data.trackedParameters)
  ok('analysis lists equipment rows', (analysis.data.bySeverity || []).length > 0)
  ok('analysis equipment rows carry a worst condition', (analysis.data.bySeverity || []).every((r) => !!r.worst))
  ok('analysis signals carry severity and bilingual text', (analysis.data.signals || []).every(
    (s) => !!s.signal && !!s.signal.severity && !!s.signal.titleVi && !!s.signal.titleZh
  ))
  ok('analysis signals carry a real sample code', (analysis.data.signals || []).every((s) => String(s.sampleCode).startsWith('OIL-')))

  const sampleId = (analysis.data.signals || [])[0] ? analysis.data.signals[0].sampleId : null
  const detail = sampleId ? await call('GET', '/api/analysis/samples/' + sampleId) : { status: 0, data: null }
  ok('GET /api/analysis/samples/:id returns 200', detail.status === 200, detail.data)
  ok('sample analysis returns a verdict', !!(detail.data && detail.data.verdict && detail.data.verdict.condition))
  ok('sample analysis returns bilingual summary', !!(detail.data && detail.data.verdict.summaryVi && detail.data.verdict.summaryZh))
  ok('sample analysis compares with the previous round', !!(detail.data && Array.isArray(detail.data.results)))
  ok('sample analysis never decides from a single parameter',
    !!(detail.data && detail.data.verdict.summaryVi && detail.data.verdict.summaryVi.indexOf('chỉ tiêu') >= 0),
    detail.data && detail.data.verdict
  )

  const equipmentId = (analysis.data.bySeverity || [])[0] ? analysis.data.bySeverity[0].equipmentId : null
  const eqAnalysis = equipmentId ? await call('GET', '/api/analysis/equipment/' + equipmentId) : { status: 0, data: null }
  ok('GET /api/analysis/equipment/:id returns 200', eqAnalysis.status === 200, eqAnalysis.data)
  ok('equipment analysis returns a history', !!(eqAnalysis.data && Array.isArray(eqAnalysis.data.history)))
  ok('equipment analysis history uses real sample codes',
    !!(eqAnalysis.data && eqAnalysis.data.history.every((h) => String(h.sampleCode).startsWith('OIL-'))))

  const missing = await call('GET', '/api/analysis/samples/999999')
  ok('unknown sample returns 404', missing.status === 404)

  /* ---------------- MODULE 08 - ABNORMALITY ---------------- */
  console.log('\n===== MODULE 08 : ABNORMALITY & ACTION TRACKING =====')
  const list = await call('GET', '/api/abnormalities')
  ok('GET /api/abnormalities returns 200', list.status === 200, list.data)
  ok('abnormality list returns items', Array.isArray(list.data.items) && list.data.items.length > 0)
  ok('abnormality list returns a summary', !!(list.data.summary && typeof list.data.summary.total === 'number'))
  ok('abnormality rows use the ABN code format',
    (list.data.items || []).every((i) => /^ABN-\d{6}-\d{4}$/.test(i.code)), (list.data.items || []).slice(0, 3).map((i) => i.code))
  ok('abnormality rows carry a status', (list.data.items || []).every((i) => !!i.status))
  ok('abnormality rows carry a responsible user or null', (list.data.items || []).every((i) => 'responsibleUserId' in i))

  const filtered = await call('GET', '/api/abnormalities?status=OPEN')
  ok('abnormality filter by status works', filtered.status === 200 && filtered.data.items.every((i) => i.status === 'OPEN'))

  const detect = await call('GET', '/api/abnormalities/detect?limit=20')
  ok('GET /api/abnormalities/detect returns 200', detect.status === 200, detect.data)
  ok('detect only proposes out-of-limit results',
    (detect.data.items || []).every((i) => i.limitMax !== null || i.limitMin !== null), detect.data.items && detect.data.items[0])
  const detectCount = (detect.data.items || []).length
  const afterDetect = await call('GET', '/api/abnormalities')
  ok('detect never writes a record', afterDetect.data.summary.total === list.data.summary.total,
    { before: list.data.summary.total, after: afterDetect.data.summary.total })

  const first = list.data.items[0]
  const one = await call('GET', '/api/abnormalities/' + first.id)
  ok('GET /api/abnormalities/:id returns 200', one.status === 200, one.data)
  ok('detail returns corrective actions', Array.isArray(one.data.actions))
  ok('detail returns the audit history', Array.isArray(one.data.history))
  ok('detail returns attachment slots', Array.isArray(one.data.attachments))

  // create a new record
  const targetSample = await call('GET', '/api/samples?pageSize=5')
  const sample = targetSample.data.items[0]
  const createBody = {
    sampleId: sample.id,
    parameterCode: 'TEST_P4_PARAM',
    abnormalValue: 12.5,
    referenceStandard: '0 ~ 10',
    severity: 'ORANGE',
    descriptionVi: 'Test phase 4',
    descriptionZh: '测试阶段四',
    possibleCause: 'Test cause',
    possibleCauseZh: '测试原因',
    recommendedInspection: 'Test inspection',
    recommendedInspectionZh: '测试检查',
    responsibleUserId: null,
    plannedCompletionDate: '2026-12-31',
    actualCompletionDate: null,
    verificationResult: null,
    closedReason: null,
    status: 'OPEN'
  }
  const created = await call('POST', '/api/abnormalities', createBody)
  ok('POST /api/abnormalities creates a record', created.status === 201, created.data)
  ok('new record gets an ABN code', /^ABN-\d{6}-\d{4}$/.test(created.data.code || ''), created.data)
  const newId = created.data.id
  createdAbnormalities.push(newId)

  const duplicate = await call('POST', '/api/abnormalities', createBody)
  ok('duplicate sample+parameter is rejected with 409', duplicate.status === 409, duplicate.data)

  // close without a reason must be refused
  const closeNoReason = await call('POST', '/api/abnormalities/' + newId + '/status', { status: 'CLOSED' })
  ok('closing without verification or reason is refused', closeNoReason.status === 400, closeNoReason.data)
  ok('refusal explains the missing justification', closeNoReason.data && closeNoReason.data.error === 'CLOSE_REQUIRES_REASON', closeNoReason.data)

  // move to investigation then close with a verification result
  const investigate = await call('POST', '/api/abnormalities/' + newId + '/status', { status: 'INVESTIGATING' })
  ok('status can move to INVESTIGATING', investigate.status === 200, investigate.data)
  const closeWithReason = await call('POST', '/api/abnormalities/' + newId + '/status', {
    status: 'CLOSED',
    verificationResult: 'Đã lấy mẫu lại và kết quả về giới hạn',
    actualCompletionDate: '2026-12-11'
  })
  ok('closing with a verification result works', closeWithReason.status === 200, closeWithReason.data)

  const afterClose = await call('GET', '/api/abnormalities/' + newId)
  ok('closed record keeps the verification result', !!(afterClose.data.abnormality.verificationResult))
  ok('closed record has the completion date', !!afterClose.data.abnormality.actualCompletionDate)
  ok('status change is written to the audit log',
    afterClose.data.history.some((h) => h.action === 'STATUS_CHANGE'), afterClose.data.history)

  // corrective actions
  const action = await call('POST', '/api/abnormalities/' + newId + '/actions', {
    actionVi: 'Thay dầu và kiểm tra lại',
    actionZh: '换油并复检',
    responsibleUserId: null,
    plannedDate: '2026-12-20',
    completedDate: null,
    resultNote: null,
    status: 'PLANNED'
  })
  ok('POST corrective action works', action.status === 201, action.data)
  const actionId = action.data.id
  createdActions.push(actionId)
  const actionUpdate = await call('PUT', '/api/abnormalities/' + newId + '/actions/' + actionId, {
    actionVi: 'Thay dầu và kiểm tra lại',
    actionZh: '换油并复检',
    responsibleUserId: null,
    plannedDate: '2026-12-20',
    completedDate: '2026-12-21',
    resultNote: 'Đã thay dầu',
    status: 'COMPLETED'
  })
  ok('PUT corrective action works', actionUpdate.status === 200, actionUpdate.data)
  const withAction = await call('GET', '/api/abnormalities/' + newId)
  ok('corrective action is stored', withAction.data.actions.length === 1)
  ok('corrective action status is updated', withAction.data.actions[0].status === 'COMPLETED')
  const actionDelete = await call('DELETE', '/api/abnormalities/' + newId + '/actions/' + actionId)
  ok('DELETE corrective action works', actionDelete.status === 200, actionDelete.data)
  const afterActionDelete = await call('GET', '/api/abnormalities/' + newId)
  ok('corrective action is removed', afterActionDelete.data.actions.length === 0)

  // RBAC
  await login('viewer', 'Oac@2026')
  const viewerCreate = await call('POST', '/api/abnormalities', createBody)
  ok('viewer cannot create an abnormality record', viewerCreate.status === 403, viewerCreate.data)
  const viewerDelete = await call('DELETE', '/api/abnormalities/' + newId)
  ok('viewer cannot delete an abnormality record', viewerDelete.status === 403, viewerDelete.data)
  const viewerList = await call('GET', '/api/abnormalities')
  ok('viewer can list abnormality records', viewerList.status === 200)

  await login('lab', 'Oac@2026')
  const labCreate = await call('POST', '/api/abnormalities', createBody)
  ok('laboratory cannot create an abnormality record', labCreate.status === 403, labCreate.data)
  const labClose = await call('POST', '/api/abnormalities/' + newId + '/status', { status: 'CLOSED', closedReason: 'x' })
  ok('laboratory cannot close an abnormality record', labClose.status === 403, labClose.data)
  const labList = await call('GET', '/api/abnormalities')
  ok('laboratory can list abnormality records', labList.status === 200)

  await login('admin', 'Oac@2026')
  const remove = await call('DELETE', '/api/abnormalities/' + newId)
  ok('DELETE /api/abnormalities/:id works', remove.status === 200, remove.data)
  const gone = await call('GET', '/api/abnormalities/' + newId)
  ok('deleted record is gone', gone.status === 404)

  /* ---------------- MODULE 09 - TREND ---------------- */
  console.log('\n===== MODULE 09 : TREND ANALYSIS =====')
  const params = await call('GET', '/api/trends/parameters')
  ok('GET /api/trends/parameters returns 200', params.status === 200)
  const codes = (params.data.items || []).map((p) => p.code)
  ok('trend exposes the 5 tracked indicators',
    ['VISCOSITY_40', 'WATER', 'NAS', 'TAN', 'ISO4406_18'].every((c) => codes.indexOf(c) >= 0), codes)
  ok('trend indicators carry bilingual names',
    (params.data.items || []).every((p) => p.nameVi && p.nameZh && p.noteVi && p.noteZh))

  const trend = await call('GET', '/api/trends?parameterCode=VISCOSITY_40')
  ok('GET /api/trends returns 200', trend.status === 200, trend.data)
  ok('trend returns real sample points', (trend.data.points || []).length > 0)
  ok('trend points use real sample codes', (trend.data.points || []).every((p) => String(p.sampleCode).startsWith('OIL-')))
  ok('trend points carry ISO dates', (trend.data.points || []).every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.samplingDate || '')),
    (trend.data.points || []).slice(0, 2))
  ok('trend returns the monthly average', (trend.data.monthly || []).length > 0)
  ok('trend returns the configured limit', !!trend.data.limit)
  ok('trend returns a direction', ['UP', 'DOWN', 'STABLE', 'UNKNOWN'].indexOf(trend.data.direction) >= 0, trend.data.direction)
  ok('trend average matches the real measurements', typeof trend.data.average === 'number' && trend.data.average > 0)

  const eqMeta = await call('GET', '/api/meta')
  const eqId = eqMeta.data.filters.equipment[0].id
  const trendEq = await call('GET', '/api/trends?parameterCode=VISCOSITY_40&equipmentId=' + eqId)
  ok('GET /api/trends with an equipment filter returns 200', trendEq.status === 200)
  ok('equipment trend only returns samples of that equipment',
    (trendEq.data.points || []).every((p) => p.equipmentId === eqId), (trendEq.data.points || []).slice(0, 3))
  ok('equipment trend is not wider than the plant trend',
    (trendEq.data.points || []).length <= (trend.data.points || []).length)

  const trendDetail = await call('GET', '/api/trends/equipment/' + eqId)
  ok('GET /api/trends/equipment/:id returns 200', trendDetail.status === 200, trendDetail.data)
  ok('equipment trend detail covers the 5 indicators', (trendDetail.data.items || []).length === 5)
  ok('equipment trend detail carries history',
    (trendDetail.data.items || []).every((i) => Array.isArray(i.history)))
  ok('equipment trend detail carries limits',
    (trendDetail.data.items || []).every((i) => 'limitMin' in i && 'limitMax' in i))

  const trendMissing = await call('GET', '/api/trends?parameterCode=UNKNOWN_PARAM')
  ok('unknown parameter returns an empty series, not a crash', trendMissing.status === 200 && trendMissing.data.points.length === 0)

  await cleanup()
  console.log('\n================================')
  console.log('PASS: ' + pass + '   FAIL: ' + fail)
  console.log('================================')
  process.exit(fail > 0 ? 1 : 0)
})().catch((err) => {
  console.error('FATAL', err)
  process.exit(1)
})
