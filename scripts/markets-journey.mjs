// The Market tabs and picker journey (spec #33, ADR 0018): the built app on the recorded Feed
// (ADR 0008). The picker opens by click and by `/`, finds SOL-USD by `sol` and by `solana`,
// stars a Market that then lists first and survives a reload, opening a fifth tab closes the
// one used longest ago, a Stop-loss in a Market off screen shows a toast whose Show opens it,
// and at 360 px the tabs are one scrolling strip and the picker a full-screen sheet.
// Exits 1 on any failure. Needs a browser, so it runs on Marcin's computer and is not part of
// `npm run check`. `npm run journey:markets` builds first. SHOTS=<dir> also saves screenshots.
// The functions passed to page.evaluate run in the page.
/* global document, window */
import { chromium } from 'playwright'
import { preview } from 'vite'

const SHOTS = process.env.SHOTS
const server = await preview({
  preview: { host: '127.0.0.1', port: 4173, strictPort: false },
  logLevel: 'silent',
})
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch()
const failures = []

function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

async function live(page) {
  await page.waitForFunction(
    () => document.querySelector('header [data-state]')?.textContent === 'live',
  )
  await page.waitForTimeout(1000)
}

async function open(context, width, height) {
  const page = await context.newPage()
  await page.setViewportSize({ width, height })
  await page.goto(`${base}?feed=fixture`)
  await live(page)
  return page
}

const tabNames = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[aria-label="Open Markets"] [role=tab]')].map(
      (tab) => tab.dataset.ticker,
    ),
  )
const picker = (page) => page.getByRole('dialog', { name: 'Markets' })
const rowNames = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=dialog] [data-row]')].map((row) => row.dataset.ticker),
  )

/** Opens a Market from the picker by searching for it and pressing Enter. */
async function pick(page, query) {
  await page.getByRole('button', { name: '+ Market' }).click()
  await picker(page).waitFor()
  await page.getByLabel('Search Markets').fill(query)
  await page.getByLabel('Search Markets').press('Enter')
  await picker(page).waitFor({ state: 'hidden' })
}

for (const theme of ['light', 'dark']) {
  const context = await browser.newContext({ colorScheme: theme, deviceScaleFactor: 1 })
  {
    const page = await open(context, 1280, 800)
    check(
      JSON.stringify(await tabNames(page)) === '["BTC-USD","ETH-USD"]',
      `${theme}: a first visit opens BTC-USD and ETH-USD`,
    )

    // By click, then by `/` from the page; `/` in a text field types a slash.
    await page.getByRole('button', { name: '+ Market' }).click()
    check(await picker(page).isVisible(), `${theme}: + Market opens the picker`)
    check(
      await page.evaluate(
        () => document.activeElement?.getAttribute('aria-label') === 'Search Markets',
      ),
      `${theme}: the picker opens in its search field`,
    )
    await page.keyboard.press('Escape')
    check(!(await picker(page).isVisible()), `${theme}: Esc closes the picker`)
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('/')
    check(await picker(page).isVisible(), `${theme}: / opens the picker`)

    // Search by base asset and by name.
    await page.getByLabel('Search Markets').fill('sol')
    check(JSON.stringify(await rowNames(page)) === '["SOL-USD"]', `${theme}: sol finds SOL-USD`)
    await page.getByLabel('Search Markets').fill('solana')
    check(JSON.stringify(await rowNames(page)) === '["SOL-USD"]', `${theme}: solana finds SOL-USD`)

    // Keyboard only: Down to the first row, Enter opens it.
    await page.getByLabel('Search Markets').fill('')
    await page.keyboard.press('ArrowDown')
    const first = await page.evaluate(() => document.activeElement?.dataset.ticker)
    await page.keyboard.press('Enter')
    await picker(page).waitFor({ state: 'hidden' })
    check(
      (await page.getByRole('tab', { selected: true }).getAttribute('data-ticker')) === first,
      `${theme}: Down and Enter open the first row's Market (${first})`,
    )

    // A star lists the Market first, and survives a reload with the tabs and the Market shown.
    await page.keyboard.press('/')
    await page.getByRole('button', { name: 'Star ADA-USD' }).click()
    check((await rowNames(page))[0] === 'ADA-USD', `${theme}: a starred Market lists first`)
    await page.keyboard.press('Escape')
    const before = await tabNames(page)
    const shown = await page.getByRole('tab', { selected: true }).getAttribute('data-ticker')
    await page.reload()
    await live(page)
    check(
      JSON.stringify(await tabNames(page)) === JSON.stringify(before),
      `${theme}: the open tabs survive a reload`,
    )
    check(
      (await page.getByRole('tab', { selected: true }).getAttribute('data-ticker')) === shown,
      `${theme}: the Market on screen survives a reload`,
    )
    await page.keyboard.press('/')
    check((await rowNames(page))[0] === 'ADA-USD', `${theme}: the star survives a reload`)
    await page.keyboard.press('Escape')

    // The cap of 4: a fifth closes the tab used longest ago.
    for (const query of ['xrp', 'link', 'sui']) await pick(page, query)
    const tabs = await tabNames(page)
    check(tabs.length === 4, `${theme}: at most 4 tabs (${tabs.join(', ')})`)
    // ETH-USD was never shown since the first visit (unless Down and Enter opened it).
    const oldest = first === 'ETH-USD' ? 'BTC-USD' : 'ETH-USD'
    check(!tabs.includes(oldest), `${theme}: the fifth closed ${oldest}, used longest ago`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/markets-${theme}-1280.png` })
    await page.close()
  }

  // A Stop-loss in a Market off screen: its toast names it, and Show opens its tab.
  {
    const page = await open(context, 1280, 800)
    await pick(page, 'eth')
    const bid = await page.evaluate(
      () => document.querySelector('[data-side="bids"][data-row="0"] td')?.textContent ?? '',
    )
    await page.getByLabel('Stop-loss').first().fill(bid.replace(/,/g, ''))
    await page.getByLabel('Size', { exact: true }).fill('250')
    await page.getByLabel('Size', { exact: true }).press('Enter')
    await page.waitForSelector('[data-position="ETH-USD"]:not([hidden])', { state: 'attached' })
    await page.getByRole('tab', { name: /^BTC/ }).click()
    const show = page.getByRole('button', { name: 'Show ETH-USD' })
    try {
      await show.waitFor({ timeout: 90_000 })
      check(true, `${theme}: the ETH-USD Stop-loss toast offers Show while BTC-USD is on screen`)
      await show.click()
      check(
        (await page.getByRole('tab', { selected: true }).getAttribute('data-ticker')) === 'ETH-USD',
        `${theme}: Show opens the ETH-USD tab`,
      )
    } catch {
      check(false, `${theme}: no Stop-loss toast within 90 s (Stop-loss at ${bid})`)
    }
    await page.close()
  }

  // A phone: the tabs scroll as one strip, the picker is a full-screen sheet.
  {
    const page = await open(context, 360, 740)
    for (const query of ['sol', 'xrp']) await pick(page, query)
    const strip = await page.evaluate(() => {
      const list = document.querySelector('[aria-label="Open Markets"]')
      const box = list.getBoundingClientRect()
      return {
        scrolls: list.scrollWidth > list.clientWidth,
        inside: box.right <= window.innerWidth,
        page: document.documentElement.scrollWidth <= window.innerWidth,
      }
    })
    check(strip.scrolls && strip.inside, `${theme} 360: the tabs are one scrolling strip`)
    check(strip.page, `${theme} 360: the page does not scroll sideways`)
    await page.getByRole('button', { name: '+ Market' }).click()
    const sheet = await picker(page).boundingBox()
    check(
      sheet.width >= 359 && sheet.height >= 739,
      `${theme} 360: the picker is a full-screen sheet`,
    )
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/markets-${theme}-360.png` })
    await page.close()
  }
  await context.close()
}

await browser.close()
await server.close()
if (failures.length > 0) {
  console.error(`\n${failures.length} failure(s):\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('\nThe Markets journey passed in both themes.')
