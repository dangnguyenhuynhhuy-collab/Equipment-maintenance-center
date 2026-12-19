const { chromium } = require('playwright')
const path = require('path')
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const ok = (l, c, e) => console.log((c ? 'PASS' : 'FAIL') + ' - ' + l + (e !== undefined ? ' :: ' + String(e).slice(0, 140) : ''))
;(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })

  await page.goto('http://localhost:4173/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(2500)
  ok('redirected to dashboard', page.url().includes('/dashboard'), page.url())
  const banner = await page.locator('text=/BẢN XEM TRƯỚC TĨNH|静态预览版/').count()
  ok('preview banner visible', banner > 0)
  const kpi = await page.locator('.grid .card').allInnerTexts()
  ok('KPI cards rendered from snapshot', kpi.length >= 8, kpi[0]?.replace(/\n/g, ' | '))
  const charts = await page.locator('.recharts-surface').count()
  ok('charts rendered', charts > 6, charts)
  await page.screenshot({ path: path.join(OUT, '20-preview-dashboard.png'), fullPage: false })

  // navigation through the SPA
  await page.click('a[href="/oil-master"]')
  await page.waitForTimeout(1500)
  ok('oil master rows from snapshot', (await page.locator('tbody tr').count()) === 7)
  const addBtn = await page.locator('button:has-text("Thêm mới")').count()
  ok('write buttons hidden in preview', addBtn === 0, addBtn)
  await page.click('button:has-text("Tiêu chuẩn")')
  await page.waitForTimeout(1200)
  ok('standards panel from snapshot', (await page.locator('table tbody tr').count()) > 3)
  await page.screenshot({ path: path.join(OUT, '21-preview-oil-master.png'), fullPage: false })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)

  await page.click('a[href="/equipment"]')
  await page.waitForTimeout(1500)
  ok('equipment rows from snapshot', (await page.locator('tbody tr').count()) === 22)
  await page.screenshot({ path: path.join(OUT, '22-preview-equipment.png'), fullPage: false })

  // phase 3 pages
  await page.click('a[href="/test-plan"]')
  await page.waitForTimeout(1700)
  const planRows = await page.locator('tbody tr').count()
  ok('test plan rows from snapshot', planRows > 0, planRows)
  const planAdd = await page.locator('button:has-text("Thêm mới")').count()
  ok('test plan write buttons hidden in preview', planAdd === 0, planAdd)
  await page.screenshot({ path: path.join(OUT, '28-preview-test-plan.png'), fullPage: false })

  await page.click('a[href="/samples"]')
  await page.waitForTimeout(1700)
  ok('sample rows from snapshot', (await page.locator('tbody tr').count()) > 0)
  await page.screenshot({ path: path.join(OUT, '29-preview-samples.png'), fullPage: false })

  await page.click('a[href="/results"]')
  await page.waitForTimeout(1900)
  ok('laboratory result rows from snapshot', (await page.locator('tbody tr').count()) > 0)
  const resultEntry = await page.locator('button:has-text("Nhập kết quả")').count()
  ok('result entry button hidden in preview', resultEntry === 0, resultEntry)
  await page.screenshot({ path: path.join(OUT, '42-preview-results.png'), fullPage: false })

  // export download works from static files
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
    page.click('button:has-text("Xuất Excel")')
  ])
  ok('xlsx download works in preview', Boolean(download), download ? download.suggestedFilename() : 'no download')

  // phase 4 pages
  await page.click('button:has-text("VI")')
  await page.waitForTimeout(800)
  await page.click('a[href="/analysis"]')
  await page.waitForTimeout(2200)
  ok('analysis equipment rows from snapshot', (await page.locator('tbody tr').count()) > 0)
  ok('analysis signals from snapshot', (await page.locator('[data-testid="analysis-open-sample"]').count()) > 0)
  await page.screenshot({ path: path.join(OUT, '53-preview-analysis.png'), fullPage: false })

  await page.click('a[href="/abnormality"]')
  await page.waitForTimeout(2200)
  ok('abnormality rows from snapshot', (await page.locator('[data-testid="abnormality-row"]').count()) > 0)
  const abnWrite = await page.locator('button:has-text("Tạo phiếu bất thường")').count()
  ok('abnormality write buttons hidden in preview', abnWrite === 0, abnWrite)
  await page.screenshot({ path: path.join(OUT, '54-preview-abnormality.png'), fullPage: false })

  await page.click('a[href="/trend"]')
  await page.waitForTimeout(2400)
  ok('trend chart from snapshot', (await page.locator('.recharts-surface').count()) > 0)
  ok('trend parameters from snapshot', (await page.locator('[data-testid^="trend-param-"]').count()) === 5)
  await page.screenshot({ path: path.join(OUT, '55-preview-trend.png'), fullPage: false })

  // language switch
  await page.click('button:has-text("中文")')
  await page.waitForTimeout(1200)
  ok('chinese switch works', (await page.locator('text=油品基础资料').count()) > 0)
  await page.screenshot({ path: path.join(OUT, '23-preview-zh.png'), fullPage: false })

  // mobile
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
  const mp = await m.newPage()
  await mp.goto('http://localhost:4173/', { waitUntil: 'networkidle' })
  await mp.waitForTimeout(2500)
  await mp.screenshot({ path: path.join(OUT, '24-preview-mobile.png'), fullPage: false })
  ok('mobile preview renders', (await mp.locator('.recharts-surface').count()) > 0)

  console.log('ERRORS:', errors.length ? JSON.stringify(errors.slice(0, 6)) : 'none')
  await browser.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
