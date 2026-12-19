const { chromium } = require('playwright')
const URL = process.env.OAC_LIVE_URL || 'https://tl6al640jxj64.space.mcode.io'
;(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } })
  const failed = []
  page.on('requestfailed', (r) => failed.push(r.url().slice(0, 120) + ' :: ' + (r.failure()?.errorText ?? '')))
  page.on('response', (r) => { if (r.status() >= 400) failed.push('HTTP ' + r.status() + ' ' + r.url().slice(0, 120)) })
  await page.goto(URL + '/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(2000)
  await page.click('a[href="/equipment"]')
  await page.waitForTimeout(2500)
  const rows = await page.locator('tbody tr').count()
  console.log('equipment rows:', rows)
  const body = await page.locator('main').innerText()
  console.log('MAIN TEXT SNIPPET:', body.replace(/\n+/g, ' | ').slice(0, 300))
  console.log('FAILED REQUESTS:', failed.length ? JSON.stringify(failed.slice(0, 8), null, 1) : 'none')
  await browser.close()
})().catch((e) => { console.error('ERR', e.message); process.exit(1) })
