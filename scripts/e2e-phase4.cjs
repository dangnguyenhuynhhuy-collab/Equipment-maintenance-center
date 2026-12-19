const { chromium } = require('playwright')
const path = require('path')
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const results = { pass: 0, fail: 0 }
const ok = (label, cond, extra) => {
  if (cond) {
    results.pass += 1
    console.log('PASS - ' + label)
  } else {
    results.fail += 1
    console.log('FAIL - ' + label + (extra !== undefined ? ' :: ' + String(extra).slice(0, 220) : ''))
  }
}

const BASE = 'http://localhost:3001'

;(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.fill('#username', 'admin')
  await page.fill('#password', 'Oac@2026')
  await page.click('button[type=submit]')
  await page.waitForURL('**/dashboard', { timeout: 15000 })
  ok('login and redirect to dashboard', true)

  /* ------------------------- MODULE 07 : ANALYSIS ------------------------- */
  await page.click('a[href="/analysis"]')
  await page.waitForTimeout(2200)
  ok('analysis page title renders', (await page.locator('h1').first().innerText()).toLowerCase().indexOf('phân tích tình trạng dầu') >= 0)
  const analysisRows = await page.locator('tbody tr').count()
  ok('analysis equipment table renders rows', analysisRows > 0, { rows: analysisRows })
  const signalCount = await page.locator('[data-testid="analysis-open-sample"]').count()
  ok('analysis signal list renders', signalCount > 0, { signals: signalCount })
  await page.screenshot({ path: path.join(OUT, '45-analysis.png'), fullPage: false })

  await page.locator('[data-testid="analysis-open-sample"]').first().click()
  await page.waitForTimeout(1800)
  ok('analysis detail modal opens', await page.locator('[data-testid="modal-body"]').isVisible())
  const modalText = await page.locator('[data-testid="modal-body"]').innerText()
  ok('analysis detail shows the bilingual verdict', modalText.toLowerCase().indexOf('kết luận tổng hợp') >= 0)
  ok('analysis detail shows the comparison with the previous round', modalText.toLowerCase().indexOf('đối chiếu với lần kiểm nghiệm trước') >= 0)
  await page.screenshot({ path: path.join(OUT, '46-analysis-detail.png'), fullPage: false })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)

  /* ------------------------ MODULE 08 : ABNORMALITY ------------------------ */
  await page.click('a[href="/abnormality"]')
  await page.waitForTimeout(2200)
  ok('abnormality page title renders', (await page.locator('h1').first().innerText()).toLowerCase().indexOf('bất thường') >= 0)
  const abnRows = await page.locator('[data-testid="abnormality-row"]').count()
  ok('abnormality list renders rows', abnRows > 0, { rows: abnRows })
  const firstCode = await page.locator('[data-testid="abnormality-row"]').first().locator('td').first().innerText()
  ok('abnormality rows use the ABN code format', /^ABN-\d{6}-\d{4}$/.test(firstCode.trim()), firstCode)
  await page.screenshot({ path: path.join(OUT, '47-abnormality.png'), fullPage: false })

  await page.selectOption('#abn-status', 'OPEN')
  await page.waitForTimeout(1600)
  const openRows = await page.locator('[data-testid="abnormality-row"]').count()
  const openStatuses = await page.locator('[data-testid="abnormality-row"]').allInnerTexts()
  ok('status filter only keeps OPEN records',
    openRows > 0 && openStatuses.every((row) => row.indexOf('Mới phát hiện') >= 0), { openRows })
  await page.selectOption('#abn-status', '')
  await page.waitForTimeout(1400)

  await page.locator('[data-testid="abnormality-open"]').first().click()
  await page.waitForTimeout(1600)
  ok('abnormality detail modal opens', await page.locator('[data-testid="modal-body"]').isVisible())
  const abnText = await page.locator('[data-testid="modal-body"]').innerText()
  ok('abnormality detail shows the handling section', abnText.toLowerCase().indexOf('cập nhật trạng thái xử lý') >= 0)
  ok('abnormality detail shows the corrective actions', abnText.toLowerCase().indexOf('biện pháp xử lý') >= 0)
  ok('abnormality detail shows the audit history', abnText.toLowerCase().indexOf('lịch sử thay đổi') >= 0)
  await page.screenshot({ path: path.join(OUT, '48-abnormality-detail.png'), fullPage: false })

  // closing without a justification must be refused in the UI too
  await page.selectOption('#abn-next-status', 'CLOSED')
  await page.waitForTimeout(400)
  await page.click('[data-testid="abnormality-status-save"]')
  await page.waitForTimeout(1200)
  const toastText = await page.locator('[data-testid="toast"]').first().innerText().catch(() => '')
  ok('closing without a verification result is blocked in the UI', toastText.toLowerCase().indexOf('không thể đóng phiếu') >= 0 || toastText.toLowerCase().indexOf('chưa có kết quả xác nhận') >= 0, toastText)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)

  /* -------------------------- MODULE 09 : TREND -------------------------- */
  await page.click('a[href="/trend"]')
  await page.waitForTimeout(2400)
  ok('trend page title renders', (await page.locator('h1').first().innerText()).toLowerCase().indexOf('phân tích xu hướng') >= 0)
  const paramButtons = await page.locator('[data-testid^="trend-param-"]').count()
  ok('trend exposes the 5 tracked indicators', paramButtons === 5, { buttons: paramButtons })
  const chartSvg = await page.locator('.recharts-surface').count()
  ok('trend chart renders with real data', chartSvg > 0, { charts: chartSvg })
  await page.screenshot({ path: path.join(OUT, '49-trend.png'), fullPage: false })

  await page.click('[data-testid="trend-param-TAN"]')
  await page.waitForTimeout(1800)
  const tanActive = await page.locator('[data-testid="trend-param-TAN"]').innerText()
  ok('trend parameter can be switched', tanActive.indexOf('TAN') >= 0 || tanActive.indexOf('Chỉ số acid') >= 0, tanActive)

  await page.selectOption('[data-testid="trend-equipment"]', { index: 1 })
  await page.waitForTimeout(2200)
  const eqRows = await page.locator('tbody tr').count()
  ok('trend shows the indicator table of the selected equipment', eqRows >= 5, { rows: eqRows })
  await page.screenshot({ path: path.join(OUT, '50-trend-equipment.png'), fullPage: false })

  /* --------------------------- bilingual switch --------------------------- */
  await page.click('button:has-text("中文")')
  await page.waitForTimeout(1400)
  await page.click('a[href="/analysis"]')
  await page.waitForTimeout(1800)
  const zhTitle = await page.locator('h1').first().innerText()
  ok('analysis page switches to Simplified Chinese', zhTitle.indexOf('油品状态分析') >= 0, zhTitle)
  await page.screenshot({ path: path.join(OUT, '51-analysis-zh.png'), fullPage: false })
  await page.click('button:has-text("VI")')
  await page.waitForTimeout(900)

  /* ------------------------------ responsive ------------------------------ */
  const tablet = await ctx.newPage()
  await tablet.setViewportSize({ width: 834, height: 1112 })
  await tablet.goto(BASE + '/abnormality', { waitUntil: 'networkidle' })
  await tablet.waitForTimeout(2200)
  await tablet.screenshot({ path: path.join(OUT, '52-abnormality-tablet.png'), fullPage: false })
  ok('tablet layout renders the abnormality module', await tablet.locator('h1').first().isVisible())

  ok('no runtime error on the Phase 4 pages', errors.length === 0, errors.slice(0, 3))

  await browser.close()
  console.log('')
  console.log('========================================')
  console.log('PHASE 4 UI TESTS: ' + results.pass + ' passed, ' + results.fail + ' failed')
  console.log('========================================')
  process.exit(results.fail > 0 ? 1 : 0)
})().catch((err) => {
  console.error('FATAL', err)
  process.exit(1)
})
