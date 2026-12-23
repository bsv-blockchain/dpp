// Offline browser rehearsal of the packed kit. Intercept every request before
// opening a page, including the desktop SDK's loopback requests.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { startOwner } from '../session.ts'
import { hash, json } from '../handover/integrity.mjs'
import { steps, surfaces } from './field.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' } } })
const root = values.out ? resolve(values.out) : mkdtempSync(join(tmpdir(), 'device-practice-'))
if (values.out) mkdirSync(root, { mode: 0o700 })
const trial = join(root, 'practice')
const origin = 'https://devices.example'
const tools = join(root, 'package/physical')
const api = {
  waitForAuthentication: { authenticated: true },
  getNetwork: { network: 'testnet' },
  getPublicKey: { publicKey: '036360e856310ce5d294e8be33fc807077dc56ac80d95d9cd4ddbd21325eff73f7' },
  getVersion: { version: 'demo-1.0.0; brc207-color=4;' },
}
const calls = ['waitForAuthentication', 'getNetwork', 'getPublicKey', 'waitForAuthentication',
  'getNetwork', 'getPublicKey', 'getVersion', 'getNetwork']

function cli(name, args, input, code = 0) {
  const run = spawnSync(process.execPath, [join(tools, name + '.mjs'), ...args], { input, encoding: 'utf8' })
  assert.equal(run.status, code, run.stderr.slice(0, 600))
  return run.stdout
}

async function browserCheck(browser, device, scenario) {
  const mobile = device === 'mobile'
  const context = await browser.newContext({
    serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 },
  })
  try {
    const requests = [], unexpected = []
    const replies = structuredClone(api)
    if (scenario === 'mainnet') replies.getNetwork.network = 'mainnet'
    if (scenario === 'version') replies.getVersion.version += ' more=unavailable;'
    const mime = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
      '.html': 'text/html', '.json': 'application/manifest+json' }
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const name = url.pathname.slice(1) || 'index.html'
      if (url.origin === origin && request.method() === 'GET' &&
          ['index.html', 'style.css', 'manifest.json', 'config.mjs', 'probe.mjs', 'app.mjs', 'sdk/bundle.js'].includes(name)) {
        return route.fulfill({ path: join(trial, 'site', name), contentType: mime[extname(name)] })
      }
      if (!mobile && url.origin === 'https://localhost:2121' && Object.hasOwn(api, name) &&
          ['POST', 'OPTIONS'].includes(request.method())) {
        const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'content-type',
          'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Private-Network': 'true' }
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
        requests.push([name, request.postDataJSON(), request.headers().origin])
        return route.fulfill({ headers, json: replies[name] })
      }
      unexpected.push(request.url())
      return route.abort()
    })
    if (mobile && scenario !== 'unavailable') await context.addInitScript(responses => {
      window.calls = []
      window.CWI = Object.fromEntries(Object.entries(responses).map(([name, result]) => [
        name, async (args, host) => {
          window.calls.push([name, args, host])
          return result
        },
      ]))
    }, replies)
    const page = await context.newPage()
    page.on('pageerror', error => unexpected.push(error.message))
    page.setDefaultTimeout(5000)
    await page.goto(origin + (scenario === 'address' ? '/?trial=other' : '/'))
    const recorded = () => mobile ? page.evaluate(() => window.calls ?? []) : requests
    assert.deepEqual(await recorded(), [])
    assert(await page.locator('#start').isDisabled())
    assert.equal(await page.locator('#mode').innerText(), 'Rehearsal')
    const selection = page.locator('input[value=' + device + ']')
    if (scenario === 'address') {
      assert(await selection.isDisabled())
      assert.equal(await page.locator('#status').innerText(), 'Check unavailable')
      assert.deepEqual(unexpected, [])
      return
    }
    assert.deepEqual(unexpected, [])
    await selection.check()
    await page.locator('#start').click()
    if (!['unavailable', 'mainnet'].includes(scenario)) {
      await page.locator('#again:visible, #save:visible').first().waitFor()
      assert(await page.locator('#again').isVisible(), await page.locator('#message').innerText())
      if (scenario === 'changed') await page.evaluate(() => { window.CWI = {} })
      await page.locator(scenario === 'cancelled' ? '#cancel' : '#again').click()
    }
    await page.locator('#save').waitFor()
    await page.locator('summary').click()
    const text = await page.locator('pre').innerText()
    assert(!text.includes(api.getPublicKey.publicKey) && !text.includes('demo-1.0.0'))
    const receipt = JSON.parse(text)
    assert.equal(receipt.outcome, scenario)
    assert.equal(receipt.dpp, 'untested')
    assert.equal(receipt.colour, scenario === 'ready' ? 'revision-4' : 'unconfirmed')
    const limit = { cancelled: 3, changed: 3, mainnet: 2, unavailable: 0, version: 7 }[scenario] ?? calls.length
    assert.deepEqual(await recorded(), calls.slice(0, limit).map(name => [
      name, name === 'getPublicKey' ? { identityKey: true } : {}, mobile ? new URL(origin).hostname : origin,
    ]))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (scenario === 'ready') {
      const pending = page.waitForEvent('download')
      await page.locator('#save').click()
      const download = await pending
      assert.equal(download.suggestedFilename(), device + '.json')
      const path = join(trial, device + '.json')
      await download.saveAs(path)
      assert.deepEqual(json(path), receipt)
    }
    await page.locator('#restart').click()
    assert.equal(await page.locator('pre').textContent(), '')
    assert(await page.locator('#start').isDisabled())
    assert.deepEqual(unexpected, [])
  } finally { await context.close() }
}

async function journey(surface) {
  const approve = async () => 'approve'
  const session = await startOwner(surface, approve)
  try {
    let previous
    for (const step of steps) {
      if (previous) await session.act(previous, step, approve)
      if (step === 'hold') {
        await assert.rejects(session.act(previous, step, approve), /refresh-required/)
        assert.equal(session.test.counts().spent, 1)
      }
      const { view } = await session.read()
      const args = ['--trial=' + trial, '--surface=' + surface, '--step=' + step]
      cli('capture', args, JSON.stringify(view))
      const stamp = readFileSync(join(trial, 'views', surface + '-' + step + '.json'), 'utf8')
      assert(!stamp.includes(view.recordId) && !stamp.includes(view.issuer))
      if (step === 'issue') cli('capture', args, JSON.stringify(view), 1)
      previous = view.recordId
    }
    assert.deepEqual(session.test.counts(), { spent: 4, sent: 4, credited: 1 })
  } finally { await session.close() }
}

try {
  const archive = join(root, 'dpp-1color-physical-1.0.0-preview.1.tgz')
  execFileSync(process.execPath, [join(import.meta.dirname, 'assemble.mjs'), '--out=' + root])
  execFileSync('tar', ['-xzf', archive, '-C', root])
  cli('prepare', ['--origin=' + origin, '--out=' + trial])
  const browser = await chromium.launch()
  try {
    for (const device of ['desktop', 'mobile']) {
      const scenarios = device === 'desktop' ? ['ready', 'mainnet', 'cancelled', 'address'] :
        ['ready', 'unavailable', 'changed', 'version']
      for (const scenario of scenarios) {
        await browserCheck(browser, device, scenario)
        console.log('Intercepted', device, scenario)
      }
    }
  } finally { await browser.close() }

  for (const surface of surfaces) await journey(surface)
  const report = JSON.parse(cli('check', ['--trial=' + trial, '--out=' + join(root, 'assessment.json')], null, 2))
  assert.equal(report.mode, 'rehearsal')
  assert.equal(report.status, 'incomplete')
  assert.equal(report.views, 15)
  assert.equal(report.jointObserved, 0)
  assert.equal(report.pairedReplays, false)
  assert.deepEqual(Object.values(report.connections).map(c => c.outcome), ['ready', 'ready'])
  console.log('Rehearsed', hash(archive), 'with 15 matching views. All physical observations remain pending.')
} finally {
  if (!values.out) rmSync(root, { recursive: true, force: true })
}
