const { chromium } = require('playwright')
const path = require('path')
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const ok = (label, cond, extra) => console.log((cond ? 'PASS' : 'FAIL') + ' - ' + label + (extra !== undefined ? ' :: ' + String(extra).slice(0, 160) : ''))

const BASE = 'http://localhost:3001'
let session = { cookie: '', csrf: '' }

async function apiCall(method, url, body) {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  if (session.cookie) headers.Cookie = session.cookie
  if (session.csrf && method !== 'GET') headers['X-CSRF-Token'] = session.csrf
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  if (setCookie.length) session.cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  let data = null
  try {
    data = await res.json()
  } catch (err) {
    data = null
  }
  return { status: res.status, data }
}

/** Removes every leftover of a previous run so the test is repeatable. */
async function resetLeftovers() {
  const login = await apiCall('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  session.csrf = login.data.csrfToken
  const points = await apiCall('GET', '/api/master-data/sampling-points')
  for (const point of points.data.items || []) {
    if (String(point.code).startsWith('UI-')) {
      await apiCall('DELETE', '/api/master-data/sampling-points/' + point.id)
    }
  }
  const oils = await apiCall('GET', '/api/master-data/oil-master?pageSize=200')
  for (const oil of oils.data.items || []) {
    if (!String(oil.code).startsWith('UI-')) continue
    const stds = await apiCall('GET', '/api/master-data/oil-master/' + oil.id + '/standards')
    for (const std of stds.data.items || []) {
      await apiCall('DELETE', '/api/master-data/oil-master/standards/' + std.id)
    }
    await apiCall('DELETE', '/api/master-data/oil-master/' + oil.id)
  }
}

;(async () => {
  await resetLeftovers()
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('http://localhost:3001/login', { waitUntil: 'networkidle' })
  await page.fill('#username', 'admin')
  await page.fill('#password', 'Oac@2026')
  await page.click('button[type=submit]')
  await page.waitForURL('**/dashboard', { timeout: 15000 })

  // ---------- oil master ----------
  await page.click('a[href="/oil-master"]')
  await page.waitForTimeout(1500)
  const before = await page.locator('tbody tr').count()
  await page.click('button:has-text("Thêm mới")')
  await page.waitForTimeout(700)
  await page.fill('#field-code', 'UI-TEST-01')
  await page.fill('#field-nameVi', 'Dầu tạo từ giao diện')
  await page.fill('#field-nameZh', '界面创建的油品')
  await page.fill('#field-brand', 'TestBrand')
  await page.selectOption('#field-oilType', 'HYDRAULIC_OIL')
  await page.fill('#field-isoVg', '68')
  await page.fill('#field-standardViscosity', '68')
  await page.fill('#field-nasLimit', '18')
  await page.screenshot({ path: path.join(OUT, '12-oil-master-form.png'), fullPage: false })
  await page.click('[data-testid=oil-save]')
  await page.waitForTimeout(1800)
  const after = await page.locator('tbody tr').count()
  ok('oil master created via UI', after === before + 1, { before, after })

  const row = page.locator('tbody tr', { hasText: 'UI-TEST-01' }).first()
  await row.locator('button:has-text("Sửa")').click()
  await page.waitForTimeout(700)
  await page.fill('#field-brand', 'UpdatedBrand')
  await page.click('[data-testid=oil-save]')
  await page.waitForTimeout(1600)
  ok('oil master edited via UI', (await page.locator('tbody tr', { hasText: 'UpdatedBrand' }).count()) > 0)

  // standards
  await row.locator('button:has-text("Tiêu chuẩn")').click()
  await page.waitForTimeout(1200)
  await page.fill('#field-parameterCode', 'VISCOSITY_40')
  await page.fill('#field-parameterNameVi', 'Độ nhớt động ở 40°C')
  await page.fill('#field-parameterNameZh', '40°C 运动粘度')
  await page.fill('#field-unit', 'mm²/s')
  await page.fill('#field-limitMin', '64')
  await page.fill('#field-limitMax', '72')
  await page.fill('#field-warnMin', '66')
  await page.fill('#field-warnMax', '70')
  await page.screenshot({ path: path.join(OUT, '13-standards-panel.png'), fullPage: false })
  await page.click('[data-testid=standard-save]')
  await page.waitForTimeout(1800)
  ok('standard created via UI', (await page.locator('table:has-text("VISCOSITY_40") tbody tr').count()) > 0)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)

  // ---------- equipment sampling point ----------
  await page.click('a[href="/equipment"]')
  await page.waitForTimeout(1600)
  const eqRow = page.locator('tbody tr').first()
  await eqRow.locator('button:has-text("Điểm lấy mẫu")').click()
  await page.waitForTimeout(1300)
  await page.fill('#field-code', 'UI-PT-01')
  await page.fill('#field-nameVi', 'Bể trộn kiểm thử')
  await page.fill('#field-nameZh', '测试混炼槽')
  await page.fill('#field-location', 'Bể số 9')
  await page.click('[data-testid=point-save]')
  await page.waitForTimeout(1800)
  ok('sampling point created via UI', (await page.locator('table:has-text("UI-PT-01") tbody tr').count()) > 0)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)

  // ---------- import wizard ----------
  await page.click('a[href="/oil-master"]')
  await page.waitForTimeout(1400)
  await page.click('button:has-text("Nhập Excel")')
  await page.waitForTimeout(800)
  await page.setInputFiles('#import-file', path.join(__dirname, '..', 'docs', 'ui-import-sample.xlsx'))
  await page.click('[data-testid=import-preview]')
  await page.waitForTimeout(2200)
  ok('import preview rendered', (await page.locator('text=Hợp lệ').count()) > 0)
  await page.screenshot({ path: path.join(OUT, '14-import-preview.png'), fullPage: false })
  const commitBtn = page.locator('[data-testid=import-commit]')
  ok('commit button shows valid count', /1/.test(await commitBtn.innerText()), await commitBtn.innerText())
  await commitBtn.click()
  await page.waitForTimeout(2200)
  ok('imported row visible in table', (await page.locator('tbody tr', { hasText: 'UI-IMP-01' }).count()) > 0)

  // ---------- delete with confirmation ----------
  const target = page.locator('tbody tr', { hasText: 'UI-IMP-01' }).first()
  await target.locator('button:has-text("Xoá")').click()
  await page.waitForTimeout(800)
  await page.screenshot({ path: path.join(OUT, '16-delete-confirm.png'), fullPage: false })
  await page.click('[data-testid=confirm-ok]')
  await page.waitForTimeout(1500)
  ok('row deleted with confirmation', (await page.locator('tbody tr', { hasText: 'UI-IMP-01' }).count()) === 0)

  await resetLeftovers()
  await page.screenshot({ path: path.join(OUT, '15-oil-master-vi.png'), fullPage: true })

  console.log('PAGE ERRORS:', errors.length ? JSON.stringify(errors) : 'none')
  await browser.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
