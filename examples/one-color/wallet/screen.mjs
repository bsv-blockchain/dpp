import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export async function checkScreen(page, wallets) {
  page.setDefaultTimeout(12000)
  const result = []
  const dialog = page.getByRole('dialog')
  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
  const click = async (name, parent) => { await button(name, parent).click() }
  const decide = async (...decisions) => {
    for (const name of decisions) {
      await button(name, dialog).waitFor()
      assert.match(await dialog.innerText(), /Public fields only/)
      assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1), true)
      await click(name, dialog)
    }
  }
  const ready = async (ok = true) => {
    await page.waitForFunction(() => !document.getElementById('passport').disabled)
    const message = page.locator('#message')
    assert.equal(await message.getAttribute('class') === 'error', !ok, await message.textContent())
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const action = async (...decisions) => {
    await page.locator('#action').click()
    await decide(...decisions)
    await ready(decisions.at(-1) !== 'Decline')
  }
  const select = async name => {
    await page.locator('#passport').selectOption(name)
    await ready()
  }
  const details = async index => {
    const node = page.locator('.panel details').nth(index)
    await node.locator('summary').click()
    return JSON.parse(await node.locator('pre').innerText())
  }
  async function inspect() {
    const which = await page.locator('#passport').inputValue()
    const { view } = await (await wallets.get(which)).read()
    await click('Product')
    assert.equal(await page.locator('.panel dd').count(), Object.keys(view.product).length)
    assert.deepEqual(await details(0), view.product)
    assert.equal((await details(1)).recordId, view.recordId)
    await click('History')
    assert.equal(await page.locator('.panel details').count(), view.history.length)
    const entries = []
    for (let i = 0; i < view.history.length; i++) entries.unshift(await details(i))
    assert.deepEqual(entries, JSON.parse(JSON.stringify(view.history)))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    result.push(hash(JSON.stringify(entries)))
    await click('Product')
  }
  async function photo() {
    const image = dialog.locator('img')
    await image.evaluate(img => img.decode())
    const value = hash(await image.getAttribute('src'))
    result.push(value)
    await click('Close', dialog)
    return value
  }
  await decide('Accept direct issue', 'Fund direct issue', 'Receive passport')
  await ready()
  await inspect()
  await click('Select fields')
  assert(await button('Preview selection', dialog).isDisabled())
  await dialog.getByLabel('Serial Number', { exact: true }).check()
  await click('Preview selection', dialog)
  const selected = JSON.parse(await dialog.locator('pre').innerText())
  assert.deepEqual(selected.fields, { serialNumber: 'BIKE-12' })
  const download = page.waitForEvent('download')
  await click('Save JSON locally', dialog)
  const saved = await download
  assert.deepEqual(JSON.parse(await readFile(await saved.path(), 'utf8')), selected)
  await saved.delete()
  await click('Product photograph')
  const initial = await photo()
  await click('Place hold')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await ready(false)
  assert.match(await page.locator('#message').innerText(), /Cancelled/)
  await action('Decline')
  await action('Place hold')
  await action('Release hold')
  await action('Accept transfer', 'Transfer passport', 'Decline')
  assert.match(await page.locator('#message').innerText(), /Resume receipt/)
  await action('Receive passport')
  await inspect()
  await click('Evidence')
  const buttons = page.locator('.attachment')
  await click('Open', buttons.nth(0))
  assert.equal(await photo(), initial)
  await click('Open', buttons.nth(1))
  assert.notEqual(await photo(), initial)
  const { inspection, delivery } = await (await wallets.get('direct')).read()
  const expected = [delivery.report, JSON.parse(inspection.claim), JSON.parse(inspection.source),
    { anchor: inspection.anchor, proof: inspection.proof }]
  for (const [index, entry] of expected.entries()) {
    const content = await details(index)
    assert.deepEqual(content, JSON.parse(JSON.stringify(entry)))
    result.push(hash(JSON.stringify(content)))
  }
  await click('Open report')
  await dialog.locator('img').waitFor()
  assert.match(await dialog.innerText(), /rear wheel/)
  await photo()
  assert.equal(await page.getByText(/rear wheel/).count(), 0)
  await action('Retire passport')
  assert.equal(await button('Open report').count(), 0)
  assert.equal(await page.locator('#action').count(), 0)
  await click('Restore provider')
  await ready()
  await inspect()
  await select('managed')
  await action('Place hold')
  await action('Release hold')
  await action('Accept personal custody', 'Release managed custody', 'Receive in personal wallet')
  await action('Place hold')
  await inspect()
  await select('correct')
  await action('Approve delegated correction')
  await inspect()
  await select('recover')
  await action('Accept restricted passport', 'Transfer with holds', 'Receive with holds')
  await inspect()
  return result
}

export async function checkPaired([web, desktop, mobile], wallet) {
  const ready = page => page.waitForFunction(() => !document.getElementById('passport').disabled)
  async function refresh(page, status) {
    await page.locator('#sync').click()
    await ready(page)
    assert.equal(await page.locator('.state').innerText(), status)
  }
  async function approve(page, ...decisions) {
    await page.locator('#action').click()
    const dialog = page.getByRole('dialog')
    for (const name of decisions) {
      const accept = dialog.getByRole('button', { name, exact: true })
      await accept.waitFor()
      assert((await dialog.innerText()).includes(page === web ? 'passports.example' : 'wallet.example'))
      await accept.click()
    }
    await ready(page)
    assert.equal(await page.locator('#message').textContent(), '')
  }

  await approve(web, 'Place hold')
  // This window still shows a button for the spent output.
  assert.equal(await desktop.locator('#action').innerText(), 'Place hold')
  await desktop.locator('#action').click()
  await ready(desktop)
  assert.match(await desktop.locator('#message').innerText(), /Action unavailable/)
  assert.equal(wallet.test.counts().spent, 1)
  await refresh(mobile, 'Inactive')
  await approve(desktop, 'Release hold')
  await refresh(mobile, 'Active')
  await approve(mobile, 'Accept transfer', 'Transfer passport', 'Receive passport')
  await refresh(web, 'Active')
  assert.equal(await web.locator('#action').innerText(), 'Retire passport')
  await web.getByRole('button', { name: 'Evidence' }).click()
  await web.getByRole('button', { name: 'Open report' }).click()
  await web.getByRole('dialog').locator('img').waitFor()
  await web.getByRole('button', { name: 'Close' }).click()
  await refresh(desktop, 'Active')
  await approve(desktop, 'Retire passport')
  for (const page of [web, mobile]) {
    await refresh(page, 'Archived')
    assert.equal(await page.locator('#action').count(), 0)
  }
  assert.deepEqual(wallet.test.counts(), { spent: 4, sent: 4, credited: 1 })
}
