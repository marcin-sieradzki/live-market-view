// The phone sheet and keyboard journey (ticket #28, ADR 0017): the built app on the recorded Feed
// (ADR 0008). B and S focus the ticket on Buy or Sell, Enter in the size field places the Order,
// Esc leaves, and no key alone trades; below 768 px Buy and Sell above the status bar open the
// ticket as a full-width sheet, the Positions panel sits under the chart and nothing scrolls
// sideways; at every width each Position's Edit and Close stay in view. Exits 1 on any failure.
// Needs a browser, so it runs on Marcin's computer and is not part of `npm run check`.
// `npm run journey` builds first. SHOTS=<dir> also saves screenshots there.
// The functions passed to page.evaluate run in the page.
/* global document, window, CanvasRenderingContext2D */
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

async function open(width, height, theme) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme: theme,
    hasTouch: width < 768,
  })
  // Each Position or Order line's text, where the chart last drew it: the x it was drawn at,
  // less half or all of its width when centred or right-aligned (the left edge on the canvas).
  await page.addInitScript(() => {
    const drawn = (window.__lineTexts = new Map())
    const fillText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
      if (/^(Long|Short|Take-profit|Stop-loss|Liquidation|ENTRY|TP|SL|LIQ)\b/.test(text)) {
        const width = this.measureText(text).width
        const shift = { center: width / 2, right: width, end: width }[this.textAlign] ?? 0
        drawn.set(text, Math.round(x - shift))
      }
      return fillText.call(this, text, x, y, ...rest)
    }
  })
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  // Each page is a fresh browser context, so it starts from an empty Paper account.
  await page.goto(`${base}?feed=fixture`)
  await page.waitForFunction(
    () => document.querySelector('header [data-state]')?.textContent === 'live',
  )
  await page.waitForSelector('[data-position]', { state: 'attached' })
  await page.waitForTimeout(1500)
  return { page, errors }
}

const insideTicket = (page) =>
  page.evaluate(() => Boolean(document.activeElement?.closest('[data-ticket]')))
const focusedLabel = (page) =>
  page.evaluate(() => document.activeElement?.labels?.[0]?.textContent ?? '')
const checkedSide = (page) =>
  page.evaluate(
    () =>
      document.querySelector('[data-ticket] [role=radio][aria-checked=true]')?.textContent ?? '',
  )
const positions = (page) =>
  page.evaluate(() => document.querySelectorAll('[data-position]:not([hidden])').length)

/** Every shown row's buttons (a Position's by default) lie inside the panel and the window. */
async function actionsInView(page, rows = '[data-position]') {
  return page.evaluate((rows) => {
    const panel = document.querySelector('[data-paper-panel]')?.getBoundingClientRect()
    const buttons = [...document.querySelectorAll(`${rows}:not([hidden]) button`)]
    if (!panel || buttons.length === 0) return false
    return buttons.every((button) => {
      const box = button.getBoundingClientRect()
      return (
        box.width > 0 &&
        box.left >= panel.left &&
        box.right <= panel.right &&
        box.right <= window.innerWidth
      )
    })
  }, rows)
}

const noSideScroll = (page) =>
  page.evaluate(() => {
    const scroller = document.querySelector('[data-paper-panel] [role=tabpanel]')
    return (
      document.documentElement.scrollWidth <= window.innerWidth &&
      (!scroller || scroller.scrollWidth <= scroller.clientWidth)
    )
  })

for (const theme of ['light', 'dark']) {
  // Desktop: the keyboard journey.
  {
    const { page, errors } = await open(1280, 800, theme)
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('b')
    check(await insideTicket(page), `${theme} 1280: B focuses the ticket`)
    check((await focusedLabel(page)) === 'Size', `${theme} 1280: B lands in the size field`)
    check((await checkedSide(page)).startsWith('Buy'), `${theme} 1280: B picks Buy`)
    await page.keyboard.press('Escape')
    check(!(await insideTicket(page)), `${theme} 1280: Esc leaves the ticket`)
    const before = await positions(page)
    await page.keyboard.press('s')
    check((await checkedSide(page)).startsWith('Sell'), `${theme} 1280: S picks Sell`)
    check((await positions(page)) === before, `${theme} 1280: S alone places nothing`)
    await page.keyboard.type('250')
    check(
      (await page.evaluate(() => document.activeElement?.value)) === '250',
      `${theme} 1280: typing S inside the size field is not a shortcut`,
    )
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[data-position]:not([hidden])'),
      null,
      {
        timeout: 5000,
      },
    )
    check((await positions(page)) === 1, `${theme} 1280: Enter in the size field places the Order`)
    await page.keyboard.press('Escape')
    check(!(await insideTicket(page)), `${theme} 1280: Esc leaves after placing`)
    check(await actionsInView(page), `${theme} 1280: Edit and Close in view`)
    check(await noSideScroll(page), `${theme} 1280: the panel does not scroll sideways`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${theme}-1280.png` })
    // The Position's lines sit where they sat once the pointer hovers the chart (crosshair on).
    const lineTexts = () => page.evaluate(() => Object.fromEntries(window.__lineTexts))
    await page.mouse.move(5, 5)
    await page.waitForTimeout(300)
    const unhovered = await lineTexts()
    const chart = await page.getByRole('img', { name: /^Candlestick chart/ }).boundingBox()
    await page.mouse.move(chart.x + chart.width / 2, chart.y + chart.height / 3)
    await page.waitForTimeout(300)
    const hovered = await lineTexts()
    check(
      Object.keys(unhovered).some((text) => text.startsWith('Long') || text.startsWith('Short')) &&
        JSON.stringify(hovered) === JSON.stringify(unhovered),
      `${theme} 1280: hovering the chart leaves the line labels and tags in place ${JSON.stringify({ unhovered, hovered })}`,
    )
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${theme}-1280-hover.png` })
    await page.mouse.move(5, 5)
    // A resting limit Order, far below the market, for the Orders tab.
    await page.getByRole('radio', { name: 'Limit' }).click()
    await page.getByRole('radio', { name: /^Buy/ }).click()
    await page.getByLabel('Limit price').fill('40000')
    await page.getByLabel('Size', { exact: true }).fill('100')
    await page.getByLabel('Size', { exact: true }).press('Enter')
    await page.getByRole('tab', { name: /^Orders/ }).click()
    await page.waitForSelector('[data-order-slot]:not([hidden])', { timeout: 5000 })
    // The same account at the widths between the phone and lg, and on wide screens.
    for (const width of [965, 800, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(400)
      check(await actionsInView(page, '[data-order-slot]'), `${theme} ${width}: Cancel in view`)
      check(await noSideScroll(page), `${theme} ${width}: Orders do not scroll sideways`)
      if (SHOTS)
        await page.screenshot({ path: `${SHOTS}/${theme}-${width}-orders.png`, fullPage: true })
      await page.getByRole('tab', { name: /^History/ }).click()
      await page.waitForTimeout(200)
      check(await noSideScroll(page), `${theme} ${width}: History does not scroll sideways`)
      await page.getByRole('tab', { name: /^Positions/ }).click()
      await page.waitForTimeout(200)
      check(await actionsInView(page), `${theme} ${width}: Edit and Close in view`)
      check(await noSideScroll(page), `${theme} ${width}: nothing scrolls sideways`)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${theme}-${width}.png`, fullPage: true })
      await page.getByRole('tab', { name: /^Orders/ }).click()
    }
    check(errors.length === 0, `${theme} desktop: no console errors ${errors.join(' | ')}`)
    await page.close()
  }

  // Phone: the sheet.
  {
    const { page, errors } = await open(360, 740, theme)
    check(await noSideScroll(page), `${theme} 360: no horizontal scroll`)
    const box = (selector) =>
      page.evaluate((s) => {
        const r = document.querySelector(s)?.getBoundingClientRect()
        return r ? { top: r.top, bottom: r.bottom, width: r.width } : null
      }, selector)
    const bar = await box('[data-trade-bar]')
    const status = await box('footer[aria-label=Performance]')
    check(
      Boolean(bar && status && bar.bottom <= status.top + 1 && status.bottom <= 741),
      `${theme} 360: Buy and Sell sit just above the status bar`,
    )
    const chart = await box('[data-chart-panel]')
    const panel = await box('[data-paper-panel]')
    const side = await box('[data-book-panel]')
    check(
      Boolean(chart && panel && side && panel.top > chart.top && panel.top < side.top),
      `${theme} 360: the Positions panel sits under the chart`,
    )
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${theme}-360.png` })
    await page.locator('[data-trade-bar]').getByRole('button', { name: /^Sell/ }).tap()
    await page.waitForSelector('dialog[open]')
    const sheet = await box('dialog[open]')
    check(sheet?.width === 360, `${theme} 360: the sheet is full width`)
    check((await checkedSide(page)).startsWith('Sell'), `${theme} 360: Sell opens it on Sell`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${theme}-360-sheet.png` })
    await page.getByLabel('Size', { exact: true }).fill('300')
    await page.getByLabel('Size', { exact: true }).press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[data-position]:not([hidden])'),
      null,
      {
        timeout: 5000,
      },
    )
    check((await positions(page)) === 1, `${theme} 360: Enter in the sheet places the Order`)
    await page.keyboard.press('Escape')
    check((await page.locator('dialog[open]').count()) === 0, `${theme} 360: Esc closes the sheet`)
    check(await actionsInView(page), `${theme} 360: Edit and Close in view`)
    check(await noSideScroll(page), `${theme} 360: no horizontal scroll with a Position`)
    await page.keyboard.press('b')
    check(
      (await page.locator('dialog[open]').count()) === 1 && (await focusedLabel(page)) === 'Size',
      `${theme} 360: B opens the sheet in the size field`,
    )
    await page.keyboard.press('Escape')
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${theme}-360-position.png`, fullPage: true })
    check(errors.length === 0, `${theme} phone: no console errors ${errors.join(' | ')}`)
    await page.close()
  }
}

await browser.close()
await server.close()
if (failures.length > 0) {
  console.error(`\n${failures.length} failure(s):\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('\nThe trading journey passed.')
