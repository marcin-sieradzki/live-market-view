// The exits journey (spec #45, ADR 0019): the built app on the recorded Feed (ADR 0008). On a
// desktop, a Stop-loss is pulled out of the "+ SL" chip on the entry label and saved from the edit
// card; dragged past the Mid price it turns the card's Save off and Esc puts it back; once the
// Mid price is past Breakeven it is dragged there and "Stop-loss to breakeven" sets it, and the
// Positions tab shows each. On a phone, exits typed in % go with the Order, the unit is kept
// across a reload, a long press on the Stop-loss line opens the card as a sheet and a plain drag
// pans. Exits 1 on any failure.
// Needs a browser, so it runs on Marcin's computer and is not part of `npm run check`.
// `npm run journey:exits` builds first. SHOTS=<dir> also saves screenshots there.
// The functions passed to page.evaluate run in the page.
/* global document, window, CanvasRenderingContext2D */
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from 'vite'

const SHOTS = process.env.SHOTS
const MARKET = 'ETH-USD'

// Breakeven is about 0.1% past a taker's entry (two 0.05% fees), so the journey buys near the
// recorded minute's low and waits for the rise after it. The Feed loops, so the low comes again.
const trades = []
for (const line of readFileSync(new URL('../fixtures/coinbase-60s.ndjson', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean)) {
  const message = JSON.parse(line.slice(line.indexOf('\t') + 1))
  if (message.channel !== 'market_trades') continue
  for (const event of message.events) {
    if (event.type !== 'update') continue
    for (const trade of event.trades ?? [])
      if (trade.product_id === MARKET) trades.push(Number(trade.price))
  }
}
const low = Math.min(...trades)
const highAfter = Math.max(...trades.slice(trades.indexOf(low)))
const BUY_BELOW = low * 1.0001
if (highAfter < BUY_BELOW * 1.0013) {
  console.error(
    `The recorded minute is too flat for this journey: ${MARKET} rises from ${low} to ${highAfter}, under the 0.13% a taker needs to pass Breakeven.`,
  )
  process.exit(1)
}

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

async function open(context, width, height) {
  const page = await context.newPage()
  await page.setViewportSize({ width, height })
  // Where the chart last drew each of the Position's labels and chips: the left edge, the
  // middle height and the width of its text, in CSS px on the canvas, and when.
  await page.addInitScript(() => {
    const drawn = (window.__exitLabels = {})
    const fillText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
      const name = /^(Long|Short|Take-profit|Stop-loss|\+ TP|\+ SL)\b/.exec(text)?.[1]
      if (name) {
        const key = name === 'Long' || name === 'Short' ? 'entry' : name
        drawn[key] = { x, y, w: this.measureText(text).width, text, at: performance.now() }
      }
      return fillText.call(this, text, x, y, ...rest)
    }
  })
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${base}?feed=fixture`)
  await page.waitForFunction(
    () => document.querySelector('header [data-state]')?.textContent === 'live',
  )
  await page.waitForSelector('[data-position]', { state: 'attached' })
  await page.locator(`[role=tab][data-ticker="${MARKET}"]`).click()
  return { page, errors }
}

const canvas = (page) => page.getByRole('img', { name: /^Candlestick chart/ })

/** A label or chip the chart drew within the last half second, as a point on the page; else null. */
async function label(page, name) {
  const box = await canvas(page).boundingBox()
  const drawn = await page.evaluate((name) => {
    const one = window.__exitLabels[name]
    return one && performance.now() - one.at < 500 ? one : null
  }, name)
  return drawn && { x: box.x + drawn.x + drawn.w / 2, y: box.y + drawn.y, text: drawn.text }
}

async function waitForLabel(page, name) {
  for (let i = 0; i < 50; i += 1) {
    const found = await label(page, name)
    if (found) return found
    await page.waitForTimeout(100)
  }
  return null
}

const row = `[data-position="${MARKET}"]`
const cell = (page, part) => page.locator(`${row} [data-part="${part}"]`).textContent()
const number = (text) => Number(text.replace(/[,$]/g, ''))
const card = (page) => page.locator('[data-exit-card]')
const cardField = (page, name) => card(page).getByLabel(name)

/** Waits for the recorded minute's low, so the rise after it carries the Mid price past Breakeven. */
async function waitForLow(page) {
  await page.waitForFunction(
    ([market, below]) => {
      const text = document.querySelector(
        `[role=tab][data-ticker="${market}"] [data-ticker-part=price]`,
      )?.textContent
      const price = Number(text?.replace(/[,$]/g, ''))
      return price > 0 && price <= below
    },
    [MARKET, BUY_BELOW],
    { timeout: 150_000 },
  )
}

/** The chart's box on the page, with the height of its price area (above the volume strip). */
async function plot(page) {
  const box = await canvas(page).boundingBox()
  const plotH = box.height - 22
  return { ...box, priceH: plotH - Math.round(plotH * 0.17) - 10 }
}

/** A mouse drag in steps, so the chart sees it move. */
async function drag(page, from, toY) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 8; i += 1)
    await page.mouse.move(from.x + 3, from.y + ((toY - from.y) * i) / 8)
  await page.mouse.up()
}

// Desktop: the chip, the card, the amber case and Breakeven.
{
  const context = await browser.newContext({ deviceScaleFactor: 1, colorScheme: 'dark' })
  const { page, errors } = await open(context, 1280, 800)
  await waitForLow(page)
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('b')
  await page.keyboard.type('250')
  await page.keyboard.press('Enter')
  await page.locator(`${row}:not([hidden])`).waitFor({ timeout: 5000 })
  await page.keyboard.press('Escape')
  const entry = number(await cell(page, 'entry'))

  const chip = await waitForLabel(page, '+ SL')
  check(
    chip !== null && (await label(page, '+ TP')) !== null,
    'desktop: + TP and + SL chips on the entry label',
  )
  await page.mouse.move(chip.x, chip.y)
  check(
    (await canvas(page).evaluate((c) => c.style.cursor)) === 'row-resize',
    'desktop: the cursor changes over a chip',
  )
  // Dropped just above the bottom of the price area: under every Candle, so under the Mid price.
  const area = await plot(page)
  await drag(page, chip, area.y + area.priceH - 8)
  await card(page).waitFor({ timeout: 2000 })
  const pulled = await cardField(page, 'Stop-loss').inputValue()
  check(number(pulled) < entry, `desktop: the card opens with the dropped price (${pulled})`)
  check((await cell(page, 'sl')) === '—', 'desktop: nothing is set until Save')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/exits-card.png` })
  await page.keyboard.press('Enter')
  await card(page).waitFor({ state: 'hidden', timeout: 2000 })
  check(
    (await cell(page, 'sl')) === pulled,
    'desktop: Enter saves it, and the Positions tab shows it',
  )
  check((await waitForLabel(page, 'Stop-loss')) !== null, 'desktop: the Stop-loss is a line now')
  await page.waitForTimeout(600)
  check((await label(page, '+ SL')) === null, 'desktop: its chip is gone')

  // Past the Mid price: amber, Save off, and Esc puts the line back.
  const line = await waitForLabel(page, 'Stop-loss')
  // The top of the price area is above every Candle, so above the Mid price.
  await drag(page, line, area.y + 8)
  await card(page).waitFor({ timeout: 2000 })
  await page.waitForTimeout(200)
  check(
    await card(page).locator('[data-exit-save]').isDisabled(),
    'desktop: Save is off past the Mid price',
  )
  check(
    /below the Mid price/.test(await card(page).locator('[data-exit-problem]').textContent()),
    'desktop: the card says why',
  )
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/exits-amber.png` })
  await page.keyboard.press('Escape')
  await card(page).waitFor({ state: 'hidden', timeout: 2000 })
  check((await cell(page, 'sl')) === pulled, 'desktop: Esc puts the Stop-loss back')

  // A click that does not move opens the card too.
  const again = await waitForLabel(page, 'Stop-loss')
  await page.mouse.click(again.x, again.y)
  await card(page).waitFor({ timeout: 2000 })
  check(
    (await cardField(page, 'Stop-loss').inputValue()) === pulled,
    'desktop: a click on the line opens the card',
  )
  await page.keyboard.press('Escape')

  // A press off the lines is the chart's own: it opens nothing.
  const off = (await waitForLabel(page, 'entry')).y - 40
  await page.mouse.move(area.x + 200, off)
  await page.mouse.down()
  await page.mouse.move(area.x + 320, off, { steps: 6 })
  await page.mouse.up()
  check((await card(page).count()) === 0, 'desktop: a drag off the lines opens nothing')
  await page.getByRole('button', { name: 'Latest' }).click()

  // Breakeven: offered in the Edit form once the Mid price is past it.
  await page.getByRole('button', { name: `Edit the ${MARKET} Take-profit and Stop-loss` }).click()
  const offer = page.locator('[data-paper-panel] [data-breakeven]')
  check(
    await offer.isHidden(),
    'desktop: Stop-loss to breakeven is not offered before the Mid price passes it',
  )
  await offer.waitFor({ state: 'visible', timeout: 150_000 })
  await page.keyboard.press('Escape')
  // Two fees of 0.05% on a taker's entry: Breakeven is the entry times 1.0005 over 0.9995.
  const breakeven = (entry * 1.0005) / 0.9995
  const from = await waitForLabel(page, 'Stop-loss')
  const at = await label(page, 'entry')
  const perDollar = (from.y - at.y) / (entry - number(pulled))
  await drag(page, from, at.y - (breakeven - entry) * perDollar)
  await card(page).waitFor({ timeout: 2000 })
  const dropped = number(await cardField(page, 'Stop-loss').inputValue())
  check(
    Math.abs(dropped - breakeven) < 3 / perDollar,
    `desktop: the Stop-loss is dragged to Breakeven (${dropped} for ${breakeven.toFixed(2)})`,
  )
  await card(page).getByRole('button', { name: 'Stop-loss to breakeven' }).click()
  await card(page).waitFor({ state: 'hidden', timeout: 2000 })
  const set = number(await cell(page, 'sl'))
  check(
    set > entry && Math.abs(set - breakeven) <= 0.02,
    `desktop: the Positions tab shows the Stop-loss at Breakeven (${set})`,
  )
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/exits-breakeven.png` })
  check(errors.length === 0, `desktop: no console errors ${errors.join(' | ')}`)
  await context.close()
}

// Phone: exits in %, the unit kept, the long press and the sheet.
{
  const context = await browser.newContext({
    deviceScaleFactor: 1,
    colorScheme: 'light',
    hasTouch: true,
  })
  const { page, errors } = await open(context, 360, 800)
  const unit = () =>
    page.evaluate(
      () =>
        document.querySelector(
          '[aria-label="Take-profit and Stop-loss typed as"] [role=radio][aria-checked=true]',
        )?.textContent ?? '',
    )
  await page.getByRole('button', { name: 'Buy / Long' }).tap()
  const sheet = page.locator('dialog[data-ticket][open]')
  await sheet.getByRole('radio', { name: '%', exact: true }).tap()
  await sheet.getByLabel('Size').fill('250')
  await sheet.getByLabel('Stop-loss').fill('-1')
  await page.waitForFunction(
    () => /·/.test(document.querySelector('[data-estimate="sl-hint"]')?.textContent ?? ''),
    null,
    { timeout: 5000 },
  )
  const hint = await sheet.locator('[data-estimate="sl-hint"]').textContent()
  check(/^[\d,.]+ · -\$\d/.test(hint), `phone: a Stop-loss in % shows its price and P&L (${hint})`)
  await sheet.getByLabel('Size').press('Enter')
  await page.locator(`${row}:not([hidden])`).waitFor({ state: 'attached', timeout: 5000 })
  await page.keyboard.press('Escape')
  const entry = number(await cell(page, 'entry'))
  const stop = number(await cell(page, 'sl'))
  check(
    Math.abs(stop / entry - 0.99) < 0.0005,
    `phone: the Position's Stop-loss is 1% under its entry (${stop} for ${entry})`,
  )

  // A long press on the line opens the card as a sheet; a plain drag pans.
  await canvas(page).scrollIntoViewIfNeeded()
  const touch = await context.newCDPSession(page)
  const finger = (type, points) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  const line = await waitForLabel(page, 'Stop-loss')
  check(line !== null, 'phone: the Stop-loss line is on the chart')
  await finger('touchStart', [{ x: line.x, y: line.y }])
  for (let i = 1; i <= 6; i += 1) {
    await finger('touchMove', [{ x: line.x + i * 12, y: line.y }])
    await page.waitForTimeout(16)
  }
  await finger('touchEnd', [])
  await page.waitForTimeout(700)
  check(
    (await card(page).count()) === 0,
    'phone: a plain drag on the line opens nothing: the chart pans',
  )
  await page.getByRole('button', { name: 'Latest' }).tap()
  const held = await waitForLabel(page, 'Stop-loss')
  await finger('touchStart', [{ x: held.x, y: held.y }])
  await page.waitForTimeout(700)
  await finger('touchEnd', [])
  await page.locator('dialog[data-exit-card][open]').waitFor({ timeout: 2000 })
  const box = await card(page).boundingBox()
  check(
    box.width === 360 && Math.round(box.y + box.height) === 800,
    'phone: a long press opens the card as a sheet across the bottom',
  )
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/exits-sheet.png` })
  await card(page).getByRole('button', { name: 'Remove both' }).tap()
  await card(page).waitFor({ state: 'hidden', timeout: 2000 })
  check((await cell(page, 'sl')) === '—', 'phone: Remove both clears the exits')

  await page.reload()
  await page.waitForFunction(
    () => document.querySelector('header [data-state]')?.textContent === 'live',
  )
  await page.getByRole('button', { name: 'Buy / Long' }).tap()
  await page.locator('dialog[data-ticket][open]').waitFor()
  check((await unit()) === '%', 'phone: the unit is kept across a reload')
  check(errors.length === 0, `phone: no console errors ${errors.join(' | ')}`)
  await context.close()
}

await browser.close()
await server.close()
if (failures.length > 0) {
  console.error(`\n${failures.length} failure(s):\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('\nThe exits journey passed.')
