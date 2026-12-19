const { chromium } = require('playwright')
const path = require('path')
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const ok = (label, cond, extra) =>
  console.log((cond ? 'PASS' : 'FAIL') + ' - ' + label + (extra !== undefined ? ' :: ' + String(extra).slice(0, 200) : ''))

const BASE = 'http://localhost:3001'
const PLAN_CODE = 'PLAN-UI-3001'

let session = { cookie: '', csrf: '' }

async function apiLogin() {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Oac@2026' })
  })
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  session.cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  const body = await res.json()
  session.csrf = body.csrfToken
}

async function apiCall(method, url, body) {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  if (session.cookie) headers.Cookie = session.cookie
  if (session.csrf && method !== 'GET') headers['X-CSRF-Token'] = session.csrf
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  let data = null
  try {
    data = await res.json()
  } catch (err) {
    data = null
  }
  return { status: res.status, data }
}

;(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await apiLogin()

  // remove any leftover from a previous run so the test is repeatable
  const leftovers = await apiCall('GET', '/api/samples')
  for (const sample of (leftovers.data.items || []).filter((s) => s.samplingPerson === 'UI Tester')) {
    const results = await apiCall('GET', '/api/results?sampleId=' + sample.id)
    for (const result of (results.data.items || [])) {
      await apiCall('DELETE', '/api/results/' + result.id)
    }
    await apiCall('DELETE', '/api/samples/' + sample.id)
  }
  const leftoverPlans = await apiCall('GET', '/api/test-plans')
  for (const plan of (leftoverPlans.data.items || []).filter(
    (p) => p.planCode === PLAN_CODE || (p.notes || '').indexOf(PLAN_CODE) >= 0
  )) {
    await apiCall('DELETE', '/api/test-plans/' + plan.id)
  }

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.fill('#username', 'admin')
  await page.fill('#password', 'Oac@2026')
  await page.click('button[type=submit]')
  await page.waitForURL('**/dashboard', { timeout: 15000 })
  ok('login and redirect to dashboard', true)

  // ---------------- TEST PLAN ----------------
  await page.click('a[href="/test-plan"]')
  await page.waitForTimeout(1800)
  const planRows = await page.locator('tbody tr').count()
  ok('test plan list renders', planRows > 0, { rows: planRows })
  await page.screenshot({ path: path.join(OUT, '30-test-plan.png'), fullPage: false })

  await page.click('button:has-text("Thêm mới")')
  await page.waitForTimeout(800)
  await page.fill('#field-planCode', PLAN_CODE)
  await page.selectOption('#field-periodType', 'MONTHLY')
  await page.fill('#field-periodStart', '2027-01-01')
  await page.fill('#field-periodEnd', '2027-01-31')
  await page.fill('#field-samplingDate', '2027-01-15')
  await page.selectOption('#field-factoryId', { index: 1 })
  await page.waitForTimeout(600)
  await page.selectOption('#field-departmentId', { index: 1 })
  await page.waitForTimeout(600)
  await page.selectOption('#field-equipmentId', { index: 1 })
  await page.waitForTimeout(600)
  await page.fill('#field-plannedTestDate', '2027-01-20')
  await page.fill('#field-notes', 'UI Phase 3 test plan')
  await page.screenshot({ path: path.join(OUT, '31-test-plan-form.png'), fullPage: false })
  await page.click('[data-testid=plan-save]')
  await page.waitForTimeout(2200)
  const planRow = page.locator('tbody tr', { hasText: PLAN_CODE }).first()
  ok('test plan created through the UI', (await planRow.count()) > 0)

  const rowsBeforeCopy = await page.locator('tbody tr').count()
  await planRow.locator('button:has-text("Sao chép")').click()
  await page.waitForTimeout(900)
  await page.fill('input[id="field-periodStart"]', '2027-02-01')
  await page.fill('input[id="field-periodEnd"]', '2027-02-28')
  await page.fill('input[id="field-samplingDate"]', '2027-02-15')
  await page.fill('input[id="field-plannedTestDate"]', '2027-02-20')
  await page.click('[data-testid=plan-copy]')
  await page.waitForTimeout(2200)
  const rowsAfterCopy = await page.locator('tbody tr').count()
  ok('test plan copied through the UI', rowsAfterCopy === rowsBeforeCopy + 1, { rowsBeforeCopy, rowsAfterCopy })

  await page.locator('tbody tr', { hasText: PLAN_CODE }).first().locator('button:has-text("Đổi trạng thái")').click()
  await page.waitForTimeout(800)
  await page.selectOption('#plan-status-value', 'TESTING')
  await page.click('[data-testid=plan-status]')
  await page.waitForTimeout(1900)
  const testingRow = page.locator('tbody tr', { hasText: PLAN_CODE }).first()
  ok('test plan status changed through the UI', (await testingRow.locator('text=Đang kiểm nghiệm').count()) > 0)

  // ---------------- SAMPLE MANAGEMENT ----------------
  await page.click('a[href="/samples"]')
  await page.waitForTimeout(1800)
  const sampleRows = await page.locator('tbody tr').count()
  ok('sample list renders', sampleRows > 0, { rows: sampleRows })
  await page.screenshot({ path: path.join(OUT, '32-samples.png'), fullPage: false })

  await page.click('button:has-text("Thêm mới")')
  await page.waitForTimeout(800)
  await page.fill('#field-samplingDate', '2027-01-15')
  await page.selectOption('#field-equipmentId', { index: 1 })
  await page.waitForTimeout(600)
  await page.fill('#field-samplingPerson', 'UI Tester')
  await page.fill('#field-laboratory', 'LAB-UI')
  await page.fill('#field-operatingHours', '1500')
  await page.screenshot({ path: path.join(OUT, '33-sample-form.png'), fullPage: false })
  await page.click('[data-testid=sample-save]')
  await page.waitForTimeout(2200)
  ok('sample created through the UI', (await page.locator('tbody tr', { hasText: 'LAB-UI' }).count()) > 0)
  const sampleCode = (await page.locator('tbody tr', { hasText: 'LAB-UI' }).first().locator('td').first().innerText()).trim()
  ok('sample code follows the configured format', /^OIL-\d{4}-\d{4}/.test(sampleCode), sampleCode)

  await page.locator('tbody tr', { hasText: 'LAB-UI' }).first().locator('[data-testid=sample-detail]').click()
  await page.waitForTimeout(1600)
  ok('sample detail modal opens', (await page.locator('[data-testid=modal-body]').count()) > 0)
  await page.screenshot({ path: path.join(OUT, '34-sample-detail.png'), fullPage: false })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)

  // ---------------- LABORATORY RESULTS ----------------
  await page.click('a[href="/results"]')
  await page.waitForTimeout(2000)
  const resultRows = await page.locator('tbody tr').count()
  ok('laboratory result list renders', resultRows > 0, { rows: resultRows })
  await page.screenshot({ path: path.join(OUT, '35-results.png'), fullPage: false })

  await page.click('[data-testid=result-entry-open]')
  await page.waitForTimeout(1000)
  const sampleSelect = page.locator('#entry-sample')
  const options = await sampleSelect.locator('option').allTextContents()
  const targetIndex = options.findIndex((text) => text.indexOf(sampleCode) >= 0)
  ok('sample selectable in the result entry form', targetIndex > 0, { sampleCode, options: options.length })
  await sampleSelect.selectOption({ index: targetIndex })
  await page.waitForTimeout(2000)
  const parameterInputs = await page.locator('[data-testid^=value-]').count()
  ok('parameter catalogue loaded for the sample', parameterInputs > 0, { parameters: parameterInputs })
  await page.fill('#entry-lab', 'LAB-UI')
  await page.fill('#entry-report', 'LR-UI-001')
  await page.screenshot({ path: path.join(OUT, '36-result-entry.png'), fullPage: false })
  if (parameterInputs > 0) {
    await page.locator('[data-testid^=value-]').first().fill('12.345')
  }
  await page.click('[data-testid=result-entry-save]')
  await page.waitForTimeout(2300)
  const savedRow = page.locator('tbody tr', { hasText: sampleCode }).first()
  const savedText = await savedRow.innerText()
  ok('result saved through the UI', savedText.indexOf('12,345') >= 0 || savedText.indexOf('12.345') >= 0, savedText.slice(0, 120))

  await savedRow.locator('button:text-is("Sửa")').click()
  await page.waitForTimeout(800)
  await page.fill('#edit-value', '13.456')
  await page.click('[data-testid=result-save]')
  await page.waitForTimeout(2100)
  const editedText = await page.locator('tbody tr', { hasText: sampleCode }).first().innerText()
  ok('result edited through the UI', editedText.indexOf('13,456') >= 0 || editedText.indexOf('13.456') >= 0, editedText.slice(0, 120))

  await page.locator('tbody tr', { hasText: sampleCode }).first().locator('[data-testid=result-revisions]').click()
  await page.waitForTimeout(1600)
  const revisionRows = await page.locator('[data-testid=modal-body] tbody tr').count()
  ok('revision history is shown in the UI', revisionRows > 0, { rows: revisionRows })
  await page.screenshot({ path: path.join(OUT, '37-result-revisions.png'), fullPage: false })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)

  await page.click('button:has-text("So sánh hai lần kiểm nghiệm")')
  await page.waitForTimeout(1000)
  await page.selectOption('#compare-current', { index: 1 })
  await page.selectOption('#compare-other', { index: 2 })
  await page.click('[data-testid=result-compare]')
  await page.waitForTimeout(1900)
  const compareRows = await page.locator('[data-testid=modal-body] tbody tr').count()
  ok('comparison table renders', compareRows > 0, { rows: compareRows })
  await page.screenshot({ path: path.join(OUT, '38-result-compare.png'), fullPage: false })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)

  // ---------------- IMPORT DIALOG ----------------
  await page.click('button:has-text("Nhập Excel")')
  await page.waitForTimeout(1000)
  ok('import dialog opens with the template button', (await page.locator('button:has-text("Tải mẫu")').count()) > 0)
  await page.screenshot({ path: path.join(OUT, '39-import-dialog.png'), fullPage: false })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)

  // ---------------- BILINGUAL SWITCH ----------------
  await page.click('button:has-text("中文")')
  await page.waitForTimeout(1600)
  const zhHeading = await page.locator('h1').first().innerText()
  ok('interface switches to Simplified Chinese', zhHeading.indexOf('检测结果') >= 0, zhHeading)
  await page.screenshot({ path: path.join(OUT, '40-results-zh.png'), fullPage: false })
  await page.click('button:text-is("VI")')
  await page.waitForTimeout(1300)
  const viHeading = await page.locator('h1').first().innerText()
  ok('interface switches back to Vietnamese', viHeading.indexOf('Kết quả') >= 0, viHeading)

  // ---------------- RESPONSIVE ----------------
  await page.setViewportSize({ width: 820, height: 1100 })
  await page.waitForTimeout(1000)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  ok('tablet layout does not overflow horizontally', overflow <= 2, { overflow })
  await page.screenshot({ path: path.join(OUT, '41-results-tablet.png'), fullPage: false })
  await page.setViewportSize({ width: 1440, height: 950 })

  ok('no javascript runtime error', errors.length === 0, errors.slice(0, 3).join(' | '))

  // ---------------- CLEANUP ----------------
  const samples = await apiCall('GET', '/api/samples')
  for (const sample of (samples.data.items || []).filter((s) => s.samplingPerson === 'UI Tester')) {
    const results = await apiCall('GET', '/api/results?sampleId=' + sample.id)
    for (const result of (results.data.items || [])) {
      await apiCall('DELETE', '/api/results/' + result.id)
    }
    await apiCall('DELETE', '/api/samples/' + sample.id)
    console.log('removed sample', sample.sampleCode)
  }
  const plans = await apiCall('GET', '/api/test-plans')
  for (const plan of (plans.data.items || []).filter(
    (p) => p.planCode === PLAN_CODE || (p.notes || '').indexOf(PLAN_CODE) >= 0
  )) {
    await apiCall('DELETE', '/api/test-plans/' + plan.id)
    console.log('removed plan', plan.planCode)
  }

  await browser.close()
})().catch((err) => {
  console.error('FATAL', err)
  process.exit(1)
})
