const { chromium } = require('playwright')
const path = require('path')
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
;(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('http://localhost:3001/login', { waitUntil: 'networkidle' })
  await page.fill('#username', 'admin')
  await page.fill('#password', 'Oac@2026')
  await page.click('button[type=submit]')
  await page.waitForURL('**/dashboard', { timeout: 15000 })
  await page.waitForTimeout(2500)

  // KPI values
  const kpis = await page.locator('.grid .card').allInnerTexts()
  console.log('KPI CARDS:', kpis.length)
  kpis.slice(0, 8).forEach((k) => console.log('  -', k.replace(/\n/g, ' | ')))

  // charts rendered?
  const svgCount = await page.locator('.recharts-surface').count()
  console.log('RECHARTS SURFACES:', svgCount)

  // scroll to trends + recent samples table
  await page.locator('text=Kết quả kiểm nghiệm theo tháng').scrollIntoViewIfNeeded()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: path.join(OUT, '10-dashboard-charts.png'), fullPage: false })
  const table = page.locator('table').last()
  await table.scrollIntoViewIfNeeded()
  await page.waitForTimeout(800)
  await page.screenshot({ path: path.join(OUT, '11-recent-samples-table.png'), fullPage: false })
  const firstRow = await page.locator('table tbody tr').first().innerText()
  console.log('SAMPLE ROW:', firstRow.replace(/\n/g, ' | '))

  // dates must render as YYYY-MM-DD
  console.log('DATE FORMAT OK:', /\d{4}-\d{2}-\d{2}/.test(firstRow))

  // equipment page dates
  await page.click('a[href="/equipment"]')
  await page.waitForTimeout(1500)
  const eqRow = await page.locator('table tbody tr').first().innerText()
  console.log('EQUIPMENT ROW:', eqRow.replace(/\n/g, ' | '))

  console.log('PAGE ERRORS:', errors.length ? JSON.stringify(errors) : 'none')
  await browser.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
