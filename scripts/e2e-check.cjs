const { chromium } = require('playwright')
const fs = require('fs')
const path = require('path')

const BASE = process.env.OAC_BASE || 'http://localhost:3001'
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()

  const consoleErrors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + err.message))

  // 1. login page
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.screenshot({ path: path.join(OUT, '01-login-vi.png'), fullPage: true })
  console.log('LOGIN TITLE:', await page.title())

  // 2. wrong password -> error message
  await page.fill('#username', 'admin')
  await page.fill('#password', 'wrong-password')
  await page.click('button[type=submit]')
  await page.waitForTimeout(1200)
  const errVisible = await page.locator('text=/Tên đăng nhập hoặc mật khẩu không đúng|用户名或密码错误/').count()
  console.log('INVALID LOGIN ERROR SHOWN:', errVisible > 0)

  // 3. real login
  await page.fill('#password', 'Oac@2026')
  await page.click('button[type=submit]')
  await page.waitForURL('**/dashboard', { timeout: 15000 })
  await page.waitForTimeout(2500)
  console.log('DASHBOARD URL:', page.url())

  const kpiValues = await page.locator('.card').first().innerText()
  console.log('FIRST CARD:', kpiValues.replace(/\n/g, ' | ').slice(0, 160))

  await page.screenshot({ path: path.join(OUT, '02-dashboard-vi.png'), fullPage: true })

  // 4. switch to Chinese
  await page.click('button:has-text("中文")')
  await page.waitForTimeout(1800)
  const zhHeading = await page.locator('h1').first().innerText()
  console.log('ZH HEADING:', zhHeading)
  await page.screenshot({ path: path.join(OUT, '03-dashboard-zh.png'), fullPage: true })

  // 5. back to Vietnamese and check master data page
  await page.click('button:has-text("VI")')
  await page.waitForTimeout(1200)
  await page.click('a[href="/oil-master"]')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(OUT, '04-oil-master-vi.png'), fullPage: true })
  const oilRows = await page.locator('tbody tr').count()
  console.log('OIL MASTER ROWS:', oilRows)

  // 6. equipment page
  await page.click('a[href="/equipment"]')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(OUT, '05-equipment-vi.png'), fullPage: true })
  console.log('EQUIPMENT ROWS:', await page.locator('tbody tr').count())

  // 7. admin page
  await page.click('a[href="/admin"]')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(OUT, '06-admin-vi.png'), fullPage: true })
  console.log('ADMIN ROWS:', await page.locator('tbody tr').count())

  // 8. filter interaction: choose status RED
  await page.click('a[href="/dashboard"]')
  await page.waitForTimeout(1500)
  await page.selectOption('#f-status', 'RED')
  await page.waitForTimeout(2000)
  const redCards = await page.locator('.card').first().innerText()
  console.log('RED FILTER FIRST CARD:', redCards.replace(/\n/g, ' | ').slice(0, 140))
  await page.selectOption('#f-status', '')
  await page.waitForTimeout(1500)

  // 9. mobile viewport
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
  const mpage = await mobile.newPage()
  await mpage.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await mpage.fill('#username', 'rcl')
  await mpage.fill('#password', 'Oac@2026')
  await mpage.click('button[type=submit]')
  await mpage.waitForURL('**/dashboard', { timeout: 15000 })
  await mpage.waitForTimeout(2500)
  await mpage.screenshot({ path: path.join(OUT, '07-dashboard-mobile.png'), fullPage: true })
  console.log('MOBILE DASHBOARD OK')

  // 10. viewer role: admin module must be hidden
  const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const vpage = await viewerCtx.newPage()
  await vpage.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await vpage.fill('#username', 'viewer')
  await vpage.fill('#password', 'Oac@2026')
  await vpage.click('button[type=submit]')
  await vpage.waitForURL('**/dashboard', { timeout: 15000 })
  await vpage.waitForTimeout(2000)
  const adminLinkCount = await vpage.locator('a[href="/admin"]').count()
  console.log('VIEWER SEES ADMIN LINK:', adminLinkCount > 0)
  await vpage.screenshot({ path: path.join(OUT, '08-viewer-dashboard.png'), fullPage: true })

  console.log('CONSOLE ERRORS:', consoleErrors.length ? JSON.stringify(consoleErrors.slice(0, 8)) : 'none')
  await browser.close()
})().catch((err) => {
  console.error('E2E FAILED:', err.message)
  process.exit(1)
})
