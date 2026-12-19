/**
 * Phase 3 API test / Phase 3 接口测试
 * Test Plan -> Sample Management -> Laboratory Results
 * Run: node scripts/test-phase3.cjs
 */
const ExcelJS = require('exceljs')
const fs = require('fs')
const path = require('path')

const BASE = 'http://localhost:3001'
let cookie = ''
let csrf = ''
let pass = 0
let fail = 0

async function call(method, url, body, isForm) {
  const headers = { Accept: 'application/json' }
  if (cookie) headers.Cookie = cookie
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf
  let payload
  if (isForm) payload = body
  else if (body !== undefined) payload = JSON.stringify(body)
  const res = await fetch(BASE + url, { method, headers, body: payload, redirect: 'manual' })
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  const ct = res.headers.get('content-type') || ''
  let data
  if (ct.includes('application/json')) data = await res.json()
  else data = Buffer.from(await res.arrayBuffer())
  return { status: res.status, data, headers: res.headers }
}

function ok(label, cond, extra) {
  if (cond) {
    pass += 1
    console.log('PASS - ' + label)
  } else {
    fail += 1
    console.log('FAIL - ' + label + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 300) : ''))
  }
}

const created = { plans: [], samples: [], results: [], attachments: [] }

async function cleanup() {
  // the RBAC checks at the end of the run log in with other roles,
  // so the cleanup needs an administrator session again
  const session = await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  csrf = session.data.csrfToken
  for (const id of created.results) await call('DELETE', '/api/results/' + id)
  // remove every result that belongs to the test samples (imported rows included)
  for (const sampleId of created.samples) {
    const list = await call('GET', '/api/results?sampleId=' + sampleId)
    if (list.data && Array.isArray(list.data.items)) {
      for (const row of list.data.items) await call('DELETE', '/api/results/' + row.id)
    }
  }
  for (const id of created.attachments) await call('DELETE', '/api/samples/attachments/' + id)
  for (const id of created.samples) await call('DELETE', '/api/samples/' + id)
  for (const id of created.plans) await call('DELETE', '/api/test-plans/' + id)
  // plans created through the Excel import are not part of the API tracking
  const planList = await call('GET', '/api/test-plans?pageSize=500')
  if (planList.data && Array.isArray(planList.data.items)) {
    for (const plan of planList.data.items.filter((p) => String(p.planCode).startsWith('PLAN-IMP-'))) {
      await call('DELETE', '/api/test-plans/' + plan.id)
    }
  }
  console.log('\ncleanup done')
}

;(async () => {
  const login = await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  csrf = login.data.csrfToken
  ok('login admin', login.status === 200)

  const meta = (await call('GET', '/api/meta')).data
  const oils = (await call('GET', '/api/master-data/oil-master?pageSize=200')).data.items
  const equipment = (await call('GET', '/api/master-data/equipment?pageSize=200')).data.items
  const factoryByCode = new Map(meta.filters.factories.map((f) => [f.code, f]))
  const deptByCode = new Map(meta.filters.departments.map((d) => [d.code, d]))
  const oilByCode = new Map(oils.map((o) => [o.code, o]))
  const eq = equipment[0]
  const factory = factoryByCode.get(eq.factoryCode)
  const department = deptByCode.get(eq.departmentCode)
  const oil = oilByCode.get(eq.oilCode)
  ok('reference data loaded', !!factory && !!department && !!oil && !!eq, {
    eq: eq && eq.code, factory: factory && factory.code, dept: department && department.code, oil: oil && oil.code
  })

  // ---------------- TEST PLAN ----------------
  const planList = await call('GET', '/api/test-plans')
  ok('GET /test-plans returns list + summary', planList.status === 200 && Array.isArray(planList.data.items) && planList.data.summary.total > 0, planList.data.summary)

  const planBody = {
    periodType: 'MONTHLY',
    periodStart: '2026-03-01',
    periodEnd: '2026-03-31',
    samplingDate: '2026-03-15',
    factoryId: factory.id,
    departmentId: department.id,
    equipmentId: eq.id,
    oilMasterId: oil.id,
    samplingPointId: null,
    responsibleUserId: null,
    plannedTestDate: '2026-03-20',
    actualSamplingDate: null,
    status: 'PLANNED',
    notes: 'Phase 3 test plan'
  }
  const planCreate = await call('POST', '/api/test-plans', planBody)
  ok('POST /test-plans creates a plan', planCreate.status === 201 && !!planCreate.data.planCode, planCreate.data)
  const planId = planCreate.data.id
  created.plans.push(planId)

  const planDup = await call('POST', '/api/test-plans', Object.assign({}, planBody, { planCode: planCreate.data.planCode }))
  ok('duplicate plan code rejected (409)', planDup.status === 409, planDup.data)

  const planBad = await call('POST', '/api/test-plans', Object.assign({}, planBody, { equipmentId: equipment[1] ? equipment[1].id : eq.id }))
  ok('plan with mismatched equipment rejected (400)', planBad.status === 400, planBad.data)

  const planUpdate = await call('PUT', '/api/test-plans/' + planId, Object.assign({}, planBody, { status: 'SAMPLING', notes: 'Phase 3 test plan (updated)' }))
  ok('PUT /test-plans/:id updates the plan', planUpdate.status === 200, planUpdate.data)

  const planStatus = await call('POST', '/api/test-plans/' + planId + '/status', { status: 'TESTING' })
  ok('POST /test-plans/:id/status changes status', planStatus.status === 200 && planStatus.data.status === 'TESTING', planStatus.data)

  const planCopy = await call('POST', '/api/test-plans/' + planId + '/copy', {
    periodStart: '2026-04-01', periodEnd: '2026-04-30', samplingDate: '2026-04-15', plannedTestDate: '2026-04-20'
  })
  ok('POST /test-plans/:id/copy duplicates the plan', planCopy.status === 201 && planCopy.data.planCode !== planCreate.data.planCode, planCopy.data)
  created.plans.push(planCopy.data.id)

  const planOverdue = await call('GET', '/api/test-plans?status=OVERDUE')
  ok('GET /test-plans?status=OVERDUE filters correctly', planOverdue.status === 200 && planOverdue.data.items.every((p) => p.effectiveStatus === 'OVERDUE'), {
    count: planOverdue.data.items.length
  })

  const planExport = await call('GET', '/api/test-plans/export?format=csv')
  ok('GET /test-plans/export?format=csv', planExport.status === 200 && planExport.data.length > 100, { status: planExport.status })

  // ---------------- SAMPLE MANAGEMENT ----------------
  const sampleList = await call('GET', '/api/samples')
  ok('GET /samples returns list + summary', sampleList.status === 200 && sampleList.data.summary.total > 0, sampleList.data.summary)

  const sampleCreate = await call('POST', '/api/samples', {
    testPlanId: planId,
    samplingDate: '2026-03-15',
    equipmentId: eq.id,
    samplingPointId: null,
    oilMasterId: oil.id,
    oilBrand: 'TestBrand',
    oilType: oil.oilType,
    operatingHours: 1200,
    oilReplacementDate: '2026-01-01',
    samplingPerson: 'tester',
    laboratory: 'LAB-01',
    submissionDate: '2026-03-16',
    status: 'SUBMITTED',
    notes: 'Phase 3 test sample'
  })
  ok('POST /samples creates a sample with an auto code', sampleCreate.status === 201 && /^OIL-\d{4}-\d{4}$/.test(String(sampleCreate.data.sampleCode)), sampleCreate.data)
  const sampleId = sampleCreate.data.id
  const sampleCode = sampleCreate.data.sampleCode
  created.samples.push(sampleId)

  const sample2 = await call('POST', '/api/samples', {
    testPlanId: null,
    samplingDate: '2026-02-15',
    equipmentId: eq.id,
    samplingPointId: null,
    oilMasterId: oil.id,
    samplingPerson: 'tester',
    laboratory: 'LAB-01',
    status: 'IN_LAB',
    notes: 'Phase 3 previous sample'
  })
  ok('POST /samples creates the second sample (for comparison)', sample2.status === 201, sample2.data)
  const sample2Id = sample2.data.id
  created.samples.push(sample2Id)

  const sampleDetail = await call('GET', '/api/samples/' + sampleId)
  ok('GET /samples/:id returns detail + results + attachments + history',
    sampleDetail.status === 200 && sampleDetail.data.sample.sampleCode === sampleCode && Array.isArray(sampleDetail.data.results) && Array.isArray(sampleDetail.data.history),
    Object.keys(sampleDetail.data || {}))

  const sampleStatus = await call('POST', '/api/samples/' + sampleId + '/status', { status: 'IN_LAB' })
  ok('POST /samples/:id/status changes status', sampleStatus.status === 200 && sampleStatus.data.status === 'IN_LAB', sampleStatus.data)

  // attachment upload
  const tmpFile = path.join('/tmp', 'oac-phase3-attachment.txt')
  fs.writeFileSync(tmpFile, 'Phase 3 attachment content')
  const form = new FormData()
  form.append('file', new Blob([fs.readFileSync(tmpFile)], { type: 'text/plain' }), 'phase3-report.txt')
  const upload = await call('POST', '/api/samples/' + sampleId + '/attachments', form, true)
  ok('POST /samples/:id/attachments uploads a file', upload.status === 201 && !!upload.data.id, upload.data)
  if (upload.data && upload.data.id) created.attachments.push(upload.data.id)
  const attachmentId = upload.data ? upload.data.id : null
  const download = await call('GET', '/api/samples/attachments/' + attachmentId)
  ok('GET /samples/attachments/:id downloads the file', download.status === 200 && download.data.toString().includes('Phase 3 attachment'), { status: download.status })

  const sampleExport = await call('GET', '/api/samples/export?format=xlsx')
  ok('GET /samples/export?format=xlsx', sampleExport.status === 200 && sampleExport.data.length > 1000, { status: sampleExport.status })

  // ---------------- LABORATORY RESULTS ----------------
  const resultList = await call('GET', '/api/results')
  ok('GET /results returns list + condition summary', resultList.status === 200 && resultList.data.summary.total > 0, resultList.data.summary)

  const params = await call('GET', '/api/results/parameters?sampleId=' + sampleId)
  ok('GET /results/parameters returns the configured standard catalogue', params.status === 200 && params.data.items.length > 0, {
    count: params.data.items ? params.data.items.length : 0
  })
  const parameters = params.data.items

  const values = parameters.slice(0, 4).map((p) => ({ parameterCode: p.parameterCode, testValue: 1.234, remarks: 'Phase 3 test' }))
  const saveResults = await call('POST', '/api/results', {
    sampleId: sampleId,
    testDate: '2026-03-18',
    laboratory: 'LAB-01',
    reportNo: 'LR-PHASE3-001',
    values: values
  })
  ok('POST /results saves the measurement values', saveResults.status === 200 && saveResults.data.created === values.length, saveResults.data)
  const resultIds = parameters.slice(0, 4).map((p) => p.resultId).filter(Boolean)
  created.results.push(...resultIds)

  const saveAgain = await call('POST', '/api/results', {
    sampleId: sampleId,
    testDate: '2026-03-18',
    laboratory: 'LAB-01',
    reportNo: 'LR-PHASE3-001',
    values: values.map((v) => ({ parameterCode: v.parameterCode, testValue: 9.876, remarks: 'Phase 3 test updated' }))
  })
  ok('POST /results updates existing rows (upsert)', saveAgain.status === 200 && saveAgain.data.updated === values.length, saveAgain.data)

  const sampleStatusAfter = await call('GET', '/api/samples/' + sampleId)
  ok('sample switches to ANALYZED after the results are saved', sampleStatusAfter.data.sample.status === 'ANALYZED', sampleStatusAfter.data.sample.status)

  const firstResult = (await call('GET', '/api/results?sampleId=' + sampleId)).data.items[0]
  ok('GET /results classifies the condition status', !!firstResult && !!firstResult.conditionStatus, firstResult && firstResult.conditionStatus)

  const editResult = await call('PUT', '/api/results/' + firstResult.id, { testValue: 7.654, remarks: 'Phase 3 manual edit' })
  ok('PUT /results/:id edits a value', editResult.status === 200, editResult.data)

  const revisions = await call('GET', '/api/results/' + firstResult.id + '/revisions')
  ok('GET /results/:id/revisions keeps the edit history', revisions.status === 200 && revisions.data.items.length >= 1, {
    status: revisions.status, count: revisions.data.items ? revisions.data.items.length : 0, body: revisions.data.items ? undefined : revisions.data
  })

  const compare = await call('GET', '/api/results/compare?sampleId=' + sampleId + '&otherSampleId=' + sample2Id)
  ok('GET /results/compare compares two samples', compare.status === 200 && Array.isArray(compare.data.items), compare.data && compare.data.items.length)

  const resultExport = await call('GET', '/api/results/export?format=csv')
  ok('GET /results/export?format=csv', resultExport.status === 200 && resultExport.data.length > 100, { status: resultExport.status })

  const resultFilter = await call('GET', '/api/results?condition=GREEN')
  ok('GET /results?condition=GREEN filters by status', resultFilter.status === 200 && resultFilter.data.items.every((r) => r.conditionStatus === 'GREEN'), {
    count: resultFilter.data.items.length
  })

  // ---------------- EXCEL IMPORT ----------------
  const importSample = await call('GET', '/api/samples/' + sample2Id)
  const importSampleCode = importSample.data.sample.sampleCode
  const importParameters = (await call('GET', '/api/results/parameters?sampleId=' + sample2Id)).data.items
  const importParameter = importParameters[0]
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Laboratory Results')
  sheet.addRow(['Sample Code', 'Test Date', 'Parameter Code', 'Test Value', 'Unit', 'Laboratory', 'Report No', 'Remarks'])
  sheet.addRow([importSampleCode, '2026-03-19', importParameter.parameterCode, 5.432, importParameter.unit || '', 'LAB-01', 'LR-IMP-001', 'imported'])
  sheet.addRow(['OIL-NOT-EXIST-9999', '2026-03-19', importParameter.parameterCode, 1.0, '', 'LAB-01', 'LR-IMP-002', 'bad sample'])
  sheet.addRow([importSampleCode, '2026-03-19', 'PARAM-NOT-CONFIGURED', 1.0, '', 'LAB-01', 'LR-IMP-003', 'bad parameter'])
  const importPath = path.join('/tmp', 'oac-phase3-results.xlsx')
  await workbook.xlsx.writeFile(importPath)

  const importForm = new FormData()
  importForm.append('entity', 'result')
  importForm.append('file', new Blob([fs.readFileSync(importPath)]), 'results.xlsx')
  const preview = await call('POST', '/api/master-data/import/preview', importForm, true)
  ok('POST /import/preview validates the result workbook', preview.status === 200 && preview.data.totalRows === 3, preview.status === 200 ? preview.data : preview.data)
  ok('import preview flags the invalid rows', preview.data.errorRows === 2, preview.data)
  ok('import preview keeps the valid row', preview.data.validRows === 1, preview.data)
  ok('import preview shows the readable sample code', preview.data.rows[0].data.sample_id === importSampleCode, preview.data.rows[0].data)

  const commit = await call('POST', '/api/master-data/import/commit', { batchId: preview.data.batchId, entity: 'result' })
  ok('POST /import/commit writes the validated rows', commit.status === 200 && commit.data.inserted === 1, commit.data)

  const afterImport = await call('GET', '/api/results?sampleId=' + sample2Id)
  const importedRow = afterImport.data.items.find((r) => Number(r.testValue) === 5.432)
  ok('imported value is stored with the resolved standard', !!importedRow && importedRow.standardLowerLimit !== undefined, importedRow)

  // duplicate detection on a second import of the same workbook
  const importForm2 = new FormData()
  importForm2.append('entity', 'result')
  importForm2.append('file', new Blob([fs.readFileSync(importPath)]), 'results.xlsx')
  const preview2 = await call('POST', '/api/master-data/import/preview', importForm2, true)
  ok('import preview detects duplicates and never overwrites', preview2.data.duplicateRows >= 1 && preview2.data.validRows === 0, {
    dup: preview2.data.duplicateRows, valid: preview2.data.validRows
  })

  // plan import
  const planBook = new ExcelJS.Workbook()
  const planSheet = planBook.addWorksheet('Test Plan')
  planSheet.addRow(['Plan ID', 'Period Type', 'Period Start', 'Period End', 'Sampling Date', 'Factory Code', 'Department Code', 'Equipment Code', 'Oil Code', 'Sampling Point Code', 'Responsible Person', 'Planned Test Date', 'Actual Sampling Date', 'Test Status', 'Notes'])
  planSheet.addRow(['PLAN-IMP-3001', 'MONTHLY', '2026-05-01', '2026-05-31', '2026-05-15', factory.code, department.code, eq.code, oil.code, '', '', '2026-05-20', '', 'PLANNED', 'imported plan'])
  planSheet.addRow(['PLAN-IMP-3002', 'MONTHLY', '2026-05-01', '2026-05-31', '2026-05-15', factory.code, department.code, eq.code, oil.code, '', '', '2026-05-20', '', 'PLANNED', ''])
  const planPath = path.join('/tmp', 'oac-phase3-plan.xlsx')
  await planBook.xlsx.writeFile(planPath)
  const planForm = new FormData()
  planForm.append('entity', 'test_plan')
  planForm.append('file', new Blob([fs.readFileSync(planPath)]), 'plan.xlsx')
  const planPreview = await call('POST', '/api/master-data/import/preview', planForm, true)
  ok('POST /import/preview validates the plan workbook', planPreview.status === 200 && planPreview.data.validRows === 2, planPreview.data)
  const planCommit = await call('POST', '/api/master-data/import/commit', { batchId: planPreview.data.batchId, entity: 'test_plan' })
  ok('POST /import/commit writes the plans', planCommit.status === 200 && planCommit.data.inserted === 2, planCommit.data)

  const planTemplate = await call('GET', '/api/master-data/import/template/test_plan')
  ok('GET /import/template/test_plan downloads a template', planTemplate.status === 200 && planTemplate.data.length > 1000, { status: planTemplate.status })

  // ---------------- REFERENTIAL INTEGRITY ----------------
  const deletePlanWithSamples = await call('DELETE', '/api/test-plans/' + planId)
  ok('plan with samples cannot be deleted (409)', deletePlanWithSamples.status === 409 && deletePlanWithSamples.data.blockers, deletePlanWithSamples.data)

  const deleteSampleWithResults = await call('DELETE', '/api/samples/' + sampleId)
  ok('sample with results cannot be deleted (409)', deleteSampleWithResults.status === 409 && deleteSampleWithResults.data.blockers, deleteSampleWithResults.data)

  // ---------------- PERMISSIONS ----------------
  const viewerLogin = await call('POST', '/api/auth/login', { username: 'viewer', password: 'Oac@2026' })
  const viewerCookie = viewerLogin.headers.getSetCookie ? viewerLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') : ''
  const savedCookie = cookie
  const savedCsrf = csrf
  cookie = viewerCookie
  csrf = viewerLogin.data.csrfToken
  const viewerPlan = await call('POST', '/api/test-plans', planBody)
  ok('viewer cannot create a test plan (403)', viewerPlan.status === 403, viewerPlan.data)
  const viewerResults = await call('GET', '/api/results')
  ok('viewer can read the laboratory results', viewerResults.status === 200)
  cookie = savedCookie
  csrf = savedCsrf

  const labLogin = await call('POST', '/api/auth/login', { username: 'lab', password: 'Oac@2026' })
  cookie = labLogin.headers.getSetCookie ? labLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') : ''
  csrf = labLogin.data.csrfToken
  const labPlan = await call('POST', '/api/test-plans', planBody)
  ok('laboratory cannot create a test plan (403)', labPlan.status === 403, labPlan.data)
  const labResult = await call('GET', '/api/results')
  ok('laboratory can read the laboratory results', labResult.status === 200)
  cookie = savedCookie
  csrf = savedCsrf

  const noCsrf = await fetch(BASE + '/api/test-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(planBody)
  })
  ok('mutating request without the CSRF token is rejected (403)', noCsrf.status === 403, noCsrf.status)

  await cleanup()

  console.log('\n========================================')
  console.log('PHASE 3 API TESTS: ' + pass + ' passed, ' + fail + ' failed')
  console.log('========================================')
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('FATAL', err)
  process.exit(1)
})
