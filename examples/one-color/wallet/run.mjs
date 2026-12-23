// A disposable host for the local interaction tests. Only these three files
// can load. The window is part of the trusted simulator, never a remote app.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { publicExcerpt } from '../../../packages/dpp-protocol/experimental/oneColor/owner.ts'
import { startInstruction, startManaged, startOwner } from './session.ts'

const testing = process.argv.includes('--test')
const reviewIssue = testing || process.argv.includes('--issue')
const files = ['index.html', 'wallet.css', 'wallet.js'].map(name => new URL(name, import.meta.url).href)
const [entry] = files
const viewports = {
  desktop: { width: 1280, height: 900 },
  mobile: { width: 390, height: 844 },
  web: { width: 1024, height: 820 },
}

async function windowFor(browser, surface, wallets, errors, shared) {
  const context = await browser.newContext({
    viewport: viewports[surface], hasTouch: surface === 'mobile', isMobile: surface === 'mobile',
    offline: true, serviceWorkers: 'block',
  })
  const page = await context.newPage()
  const confirm = review => page.evaluate(value => window.reviewInWallet(value), review)
  async function open(which) {
    if (which === 'direct') return startOwner(surface, reviewIssue && !shared ? confirm : undefined, shared)
    if (shared) throw new Error('unpaired-passport')
    if (which === 'managed') return startManaged(surface)
    if (which === 'correct' || which === 'recover') return startInstruction(surface, which)
    throw new Error('unknown-wallet')
  }
  page.on('pageerror', error => errors.push(error.message))
  await context.route('**/*', r => files.includes(r.request().url()) ? r.continue() : r.abort())
  await page.addInitScript(values => Object.assign(window, values), { surface, shared })
  await page.exposeBinding('passport', async ({ page: source, frame }, verb, which, at, arg) => {
    if (source !== page || frame !== page.mainFrame() || frame.url() !== entry) throw new Error('unknown-origin')
    if (!wallets.has(which) && verb === 'read') {
      const opening = open(which)
      wallets.set(which, opening)
      try { await opening } catch (error) {
        wallets.delete(which)
        throw error
      }
    }
    const wallet = await wallets.get(which)
    if (!wallet) throw new Error('open-wallet-first')
    if (verb === 'read') return wallet.read()
    if (verb === 'act') return wallet.act(at, arg, confirm, surface)
    if (verb === 'document' && wallet.document) return wallet.document(at)
    if (verb === 'restore' && wallet.recover) return wallet.recover()
    if (verb === 'preview' && Array.isArray(arg)) {
      if (wallet.preview) return wallet.preview(at, arg)
      const { view } = wallet.read()
      if (view.recordId === at) return publicExcerpt(view, arg)
    }
    throw new Error('unknown-request')
  })
  await page.goto(entry)
  return page
}

async function exercise(browser, surface) {
  const shared = surface === 'paired'
  const wallets = new Map()
  const errors = []
  const pages = []
  try {
    for (const name of shared ? ['web', 'desktop', 'mobile'] : [surface]) {
      const page = await windowFor(browser, name, wallets, errors, shared)
      pages.push(page)
      if (shared) {
        await page.waitForFunction(() => !document.getElementById('passport').disabled)
        await page.locator('h1').waitFor()
      }
    }
    if (!testing) return await Promise.all(pages.map(p => p.waitForEvent('close', { timeout: 0 })))
    const { checkScreen, checkPaired } = await import('./screen.mjs')
    const result = shared ? await checkPaired(pages, await wallets.get('direct')) : await checkScreen(pages[0], wallets)
    assert.deepEqual(errors, [])
    console.log('Passed ' + surface)
    return result
  } catch (error) {
    if (errors.length) console.error(errors)
    throw error
  } finally {
    for (const page of pages) await page.context().close()
    for (const ready of wallets.values()) await (await ready)?.close?.()
  }
}

const browser = await chromium.launch({ headless: testing })
try {
  if (testing) {
    const web = await exercise(browser, 'web')
    for (const surface of ['desktop', 'mobile']) {
      assert.deepEqual(await exercise(browser, surface), web)
    }
    console.log('All three layouts gave the same signed histories, public data, evidence and receipt.')
    await exercise(browser, 'paired')
  } else {
    const surface = ['paired', 'mobile', 'web'].find(name => process.argv.includes('--' + name)) ?? 'desktop'
    await exercise(browser, surface)
  }
} finally {
  await browser.close()
}
