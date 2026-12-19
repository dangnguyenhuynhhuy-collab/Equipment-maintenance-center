const { chromium } = require('playwright')
const path = require('path')
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const URL = process.env.OAC_LIVE_URL || 'https://tl6al640jxj64.space.mcode.io'
const ok = (l, c, e) => console.log((c ? 'PASS' : 'FAIL') + ' - ' + l + (e !== undefined ? ' :: ' + String(e).slice(0, 140) : ''))
;(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })

  await page.goto(URL + '/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(3000)
  ok('live site redirects to dashboard', page.url().includes('/dashboard'), page.url())
  ok('preview banner visible', (await page.locator('text=/BẢN XEM TRƯỚC TĨNH/').count()) > 0)
  ok('KPI from real database snapshot', (await page.locator('.grid .card').count()) >= 8)
  ok('charts rendered', (await page.locator('.recharts-surface').count()) > 6, await page.locator('.recharts-surface').count())
  await page.screenshot({ path: path.join(OUT, '25-live-site.png'), fullPage: false })

  await page.click('a[href="/oil-master"]')
  await page.waitForTimeout(1800)
  ok('oil master data loads', (await page.locator('tbody tr').count()) === 7)
  await page.screenshot({ path: path.join(OUT, '26-live-oil-master.png'), fullPage: false })

  await page.click('a[href="/equipment"]')
  await page.waitForTimeout(1800)
  ok('equipment data loads', (await page.locator('tbody tr').count()) === 22)

  await page.click('a[href="/test-plan"]')
  await page.waitForTimeout(1800)
  ok('test plan data loads', (await page.locator('tbody tr').count()) > 0, await page.locator('tbody tr').count())
  await page.screenshot({ path: path.join(OUT, '43-live-test-plan.png'), fullPage: false })

  await page.click('a[href="/samples"]')
  await page.waitForTimeout(1800)
  ok('sample data loads', (await page.locator('tbody tr').count()) > 0, await page.locator('tbody tr').count())

  await page.click('a[href="/results"]')
  await page.waitForTimeout(2000)
  ok('laboratory result data loads', (await page.locator('tbody tr').count()) > 0, await page.locator('tbody tr').count())
  await page.screenshot({ path: path.join(OUT, '44-live-results.png'), fullPage: false })

  await page.click('a[href="/admin"]')
  await page.waitForTimeout(1500)
  ok('admin page loads', (await page.locator('tbody tr').count()) >= 4)

  // mobile
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
  const mp = await m.newPage()
  await mp.goto(URL + '/', { waitUntil: 'networkidle' })
  await mp.waitForTimeout(3000)
  ok('mobile live view renders', (await mp.locator('.recharts-surface').count()) > 0)
  await mp.screenshot({ path: path.join(OUT, '27-live-mobile.png'), fullPage: false })

  console.log('ERRORS:', errors.length ? JSON.stringify(errors.slice(0, 5)) : 'none')
  await browser.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
