import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { hash, json } from '../../examples/one-color/wallet/handover/integrity.mjs'
import { assessWorksheet, connection, handover, steps, surfaces, worksheet } from '../../examples/one-color/wallet/physical/field.mjs'
import { trialId, validConfig } from '../../examples/one-color/wallet/physical/kit.mjs'
import { advertisesColour, probe } from '../../examples/one-color/wallet/physical/site/probe.mjs'
import { compareViews } from '../../examples/one-color/wallet/physical/views.mjs'

const source = join(import.meta.dirname, '../../examples/one-color/wallet/physical')
const cases = Object.values(json(join(source, '../handover/expected.json'))).flat()
const version = 'sample-1.2.3; brc207-color=4;'
const config = { origin: 'https://devices.example', kit: '1'.repeat(64), nonce: '0'.repeat(32),
  mode: 'rehearsal', minimumOutage: 60, maximumRecovery: 15 }
config.trial = trialId(config)
const key = '02' + '1'.repeat(64)
const ready = { format: 'dpp-device-check@1', trial: config.trial, mode: config.mode,
  device: 'desktop', transport: 'secure-json-api', outcome: 'ready', dpp: 'untested', colour: 'revision-4' }

test('BRC-205 metadata is optional and only an unambiguous revision 4 is a hint', () => {
  for (const valid of [version, version.slice(0, -1), version + ' next=Caf%C3%A9%20Test;',
    'sample-wallet-1.0.0; a=%2520; brc207-color=4']) assert(advertisesColour(valid))
  for (const invalid of [null, '', 'legacy-0.0.1', 'demo-1.2.3;', version.replace('4;', '5;'),
    version.replace('=4', '=04'), version.replace('1.2.', '01.2.'), version.replace('; ', ';'),
    version + ';', version + ' brc207-color=4;', version + ' A=1', version + ' a=a+b',
    version + ' v=%7E', version + ' a=%C0%80', version + ' v=%f1', version + ' v=%34',
    version + ' a=' + 'x'.repeat(257), version + ' a=' + 'x'.repeat(2048),
    version + Array.from({ length: 24 }, (_, i) => ' a' + i + '=x;').join('')]) {
    assert(!advertisesColour(invalid))
  }
})

async function simulate(overrides = {}, options = {}) {
  const log = []
  const wallet = {
    connectToSubstrate: async () => {},
    waitForAuthentication: async () => ({ authenticated: true }),
    getNetwork: async () => ({ network: 'testnet' }),
    getPublicKey: async () => ({ publicKey: key }),
    getVersion: async () => ({ version }),
    ...overrides,
  }
  const result = await probe({ device: 'desktop', signal: new AbortController().signal,
    progress: phase => log.push(phase), confirm: async () => {}, isCurrent: () => true,
    open: route => {
      assert.equal(route, 'secure-json-api')
      return wallet
    }, ...options })
  assert(!JSON.stringify(result).includes(key))
  assert.equal(result.dpp, 'untested')
  return { ...result, log }
}

test('the connection check reauthenticates and checks testnet before asking for a key', async () => {
  const success = await simulate()
  assert.deepEqual(success.log, ['unavailable', 'authentication', 'network', 'identity', 'recheck',
    'authentication', 'network', 'identity', 'version', 'network'])
  assert.equal(success.outcome, 'ready')
  assert.equal(success.colour, 'revision-4')
  const legacy = await simulate({ getVersion: async () => ({ version: 'demo-1.0.0' }) })
  assert.equal(legacy.outcome, 'ready')
  assert.equal(legacy.colour, 'unconfirmed')
  for (const network of ['mainnet', 'other', undefined]) {
    const stopped = await simulate({ getNetwork: async () => ({ network }) })
    assert.equal(stopped.outcome, network === 'mainnet' ? 'mainnet' : 'network')
    assert.deepEqual(stopped.log, success.log.slice(0, 3))
  }
})

test('lock, key, transport, network, timeout and cancellation failures stop the probe', async () => {
  const controller = new AbortController()
  let reads = 0, locks = 0, networks = 0, current = true
  const attempts = [
    ['identity', { getPublicKey: async () => ({ publicKey: 'bad' }) }],
    ['identity', { getPublicKey: async () => { throw new Error('timeout') } }],
    ['authentication', { waitForAuthentication: async () => ({ authenticated: !locks++ }) }],
    ['changed', { getPublicKey: async () => ({ publicKey: reads++ ? '03' + '0'.repeat(64) : key }) }],
    ['changed', { getNetwork: async () => ({ network: ++networks === 3 ? 'mainnet' : 'testnet' }) }],
    ['changed', {}, { confirm: async () => { current = false }, isCurrent: () => current }],
    ['timeout', {}, { confirm: () => new Promise(() => {}), timeout: 15 }],
    ['cancelled', {}, { signal: controller.signal, confirm: () => { controller.abort() } }],
    ['unavailable', {}, { open: () => { throw new Error('missing') } }],
  ]
  for (const [outcome, wallet, options] of attempts) {
    const result = await simulate(wallet, options)
    assert.equal(result.outcome, outcome)
    assert.equal(result.colour, 'unconfirmed')
  }
})

test('trial settings are bound to the origin, mode, kit, timings and fresh nonce', () => {
  validConfig(config, config.kit)
  for (const change of [{ mode: 'physical' }, { minimumOutage: 50 }, { maximumRecovery: 25 },
    { origin: 'https://example.com' }, { kit: '2'.repeat(64) }, { nonce: '1'.repeat(32) }]) {
    assert.throws(() => validConfig({ ...config, ...change }, config.kit))
  }
  for (const origin of ['http://devices.example', 'https://x@devices.example', 'https://devices.example:443',
    'https://devices.example/', 'https://wallet.invalid', 'https://devices.example?x', 'https://127.0.0.1',
    'https://devices..example', 'https://devices.example#x', 'https://devices.example/api']) {
    const item = { ...config, origin }
    assert.throws(() => validConfig({ ...item, trial: trialId(item) }, config.kit))
  }
})

test('receipts cannot overclaim support, contain identifiers or cross trials and devices', () => {
  assert.deepEqual(connection(config, 'desktop', ready), { outcome: 'ready', colour: 'revision-4' })
  for (const change of [{ trial: 'x' }, { device: 'mobile' }, { transport: 'auto' }, { mode: 'physical' },
    { dpp: 'supported' }, { publicKey: key }, { version }, { outcome: 'timeout' }, { outcome: ['ready'] },
    { outcome: '__proto__' }, { colour: 'enabled' }]) {
    assert.throws(() => connection(config, 'desktop', { ...ready, ...change }))
  }
})

function filled() {
  const record = worksheet(config, cases)
  const observed = group => Object.keys(group).forEach(k => { group[k] = 'observed' })
  observed(record.joint)
  for (const [i, surface] of surfaces.entries()) {
    const entry = record.surfaces[surface]
    Object.assign(entry, { platform: ['linux', 'macos', 'ios'][i], osVersion: '1.1', applicationVersion: '1.2',
      walletSdkVersion: '4.1.2', colourModuleVersion: 'integrated', evidenceSha256: String(i).repeat(64) })
    observed(entry.checks)
    observed(entry.exchanges)
  }
  return { ...record, jointEvidenceSha256: '3'.repeat(64), walletEntrySha256: '4'.repeat(64),
    direct: { signedSpends: 4, submissions: 4, recipientCredits: 1 }, outageSeconds: 60, recoverySeconds: 15,
    reverseOutageSeconds: 61, reverseRecoverySeconds: 14 }
}

test('the worksheet keeps evidence, 19 exchanges per surface, outage and credit separate', () => {
  const record = filled()
  const { counts, gaps } = assessWorksheet(config, cases, record)
  assert.deepEqual(gaps, [])
  for (const surface of surfaces) assert.deepEqual(counts[surface], { checks: 24, exchanges: 19 })
  const unset = { ...config, minimumOutage: null, maximumRecovery: null }
  assert.equal(assessWorksheet(unset, cases, record).gaps.length, 4)
  record.surfaces.mobile.exchanges.sequence = 'unsupported'
  record.surfaces.desktop.checks['native-start'] = 'blocked'
  record.joint['retention-checked'] = 'pending'
  record.direct.recipientCredits = 2
  record.reverseRecoverySeconds = 16
  record.recoverySeconds++
  record.outageSeconds--
  assert.deepEqual(assessWorksheet(config, cases, record).gaps.map(g => g.state),
    ['blocked', 'unsupported', 'pending', 'failed', 'failed', 'failed', 'failed'])
  record.surfaces.mobile.evidenceSha256 = record.jointEvidenceSha256
  assert.throws(() => assessWorksheet(config, cases, record), /distinct evidence/)
  record.surfaces.mobile.platform = 'windows'
  assert.throws(() => assessWorksheet(config, cases, record), /platform/)
  delete record.surfaces.desktop.exchanges.managed
  assert.throws(() => assessWorksheet(config, cases, record), /missing fields/)
})

test('all 15 view fingerprints must agree, including the history shared between steps', () => {
  const stamps = new Map()
  for (const [i, step] of steps.entries()) for (const surface of surfaces) {
    stamps.set(surface + '-' + step, { format: 'dpp-device-view@1', trial: config.trial, surface, step,
      records: steps.slice(0, i + 1).map((_, j) => String(j).repeat(64)), view: String(i + 5).repeat(64) })
  }
  assert.deepEqual(compareViews(config, stamps), [])
  stamps.delete('web-transfer')
  assert.deepEqual(compareViews(config, stamps), ['web-transfer'])
  for (const change of [{ view: 'f'.repeat(64) }, { surface: 'web' }, { step: 'transfer' }, { trial: 'other' },
    { extra: true }, { records: ['f'.repeat(64), '1'.repeat(64)] }]) {
    const altered = structuredClone(stamps)
    Object.assign(altered.get('mobile-hold'), change)
    assert.throws(() => compareViews(config, altered))
  }
  for (const surface of surfaces) stamps.get(surface + '-retire').records[0] = 'd'.repeat(64)
  assert.throws(() => compareViews(config, stamps), /Divergent history/)
})

test('the device archive is reproducible under a private umask', { skip: process.platform === 'win32' }, t => {
  const work = mkdtempSync(join(tmpdir(), 'dpp-device-modes-'))
  t.after(() => rmSync(work, { force: true, recursive: true }))
  const pack = mask => {
    const out = join(work, mask)
    execFileSync(process.execPath, ['--import=data:text/javascript,process.umask(' + mask + ')',
      join(source, 'assemble.mjs'), '--out=' + out])
    const archive = join(out, readdirSync(out).find(name => name.endsWith('.tgz')))
    for (const file of [archive, archive + '.sha256']) assert.equal(statSync(file).mode & 0o777, 0o600)
    return hash(archive)
  }
  assert.equal(pack('0o077'), pack('0o022'))
})

test('the standalone kit checks its inputs, limits exports and never overwrites an existing trial', t => {
  const work = mkdtempSync(join(tmpdir(), 'dpp-field-'))
  t.after(() => rmSync(work, { force: true, recursive: true }))
  const trial = join(work, 'field')
  const kit = join(work, 'package')
  const run = (command, args, code = 0, input) => {
    const child = spawnSync(process.execPath, [join(kit, 'physical', command + '.mjs'), ...args], { encoding: 'utf8', input })
    assert.equal(child.status, code, child.stderr)
    return child
  }
  execFileSync(process.execPath, [join(source, 'assemble.mjs'), '--out=' + work])
  const archive = readdirSync(work).find(name => name.endsWith('.tgz'))
  execFileSync('tar', ['-xzf', join(work, archive), '-C', work])
  const manifest = json(join(kit, 'manifest.json'))
  assert.deepEqual(manifest.handover, handover)
  assert.equal(hash(join(source, '../handover/expected.json')), handover.expectedSha256)
  assert.deepEqual(json(join(kit, 'cases.json')).map(c => c.id), cases.map(c => c.id))
  assert(!Object.keys(manifest.files).some(name => /node_modules|\.map$|planning|\.sqlite|grant|rehearse/.test(name)))
  const args = ['--origin=' + config.origin, '--out=' + trial]
  run('prepare', args)
  run('prepare', [...args, '--physical'], 1)
  const local = json(join(trial, 'trial.json'))
  assert.equal(local.mode, 'rehearsal')
  const path = name => join(trial, name)
  const check = ['--trial=' + trial]
  const report = (status = 2) => JSON.parse(run('check', check, status).stdout)
  const blank = report()
  assert.equal(blank.status, 'incomplete')
  assert.equal(blank.views, 0)
  assert.equal(blank.pairedReplays, false)
  assert.deepEqual(blank.connections, {})
  assert(!JSON.stringify(blank).includes(local.trial))
  const device = path('desktop.json')
  const receipt = { ...ready, trial: local.trial }
  writeFileSync(device, JSON.stringify({ ...receipt, outcome: 'mainnet', colour: 'unconfirmed' }))
  assert.equal(report().status, 'blocked')
  writeFileSync(device, JSON.stringify(receipt))
  const sheet = json(path('worksheet.json'))
  sheet.direct.submissions = 5
  sheet.surfaces.desktop.osVersion = '98.765.43'
  writeFileSync(path('worksheet.json'), JSON.stringify(sheet))
  const failed = report()
  assert.equal(failed.status, 'failed')
  assert(!JSON.stringify(failed).includes('98.765.43'))
  run('check', [...check, '--kit=' + kit], 1)
  run('check', [...check, '--out=' + path('assessment.json')], 1)
  const out = join(work, 'report.json')
  run('check', [...check, '--out=' + out], 2)
  run('check', [...check, '--out=' + out], 1)
  assert.deepEqual(json(out), failed)

  const bad = run('capture', [...check, '--surface=web', '--step=issue'], 1, '{"private":"keep-me-hidden"}')
  assert(!bad.stderr.includes('keep-me-hidden'))
  assert.deepEqual(readdirSync(path('views')), [])
  unlinkSync(device)
  symlinkSync(out, device)
  run('check', check, 1)
  unlinkSync(device)
  writeFileSync(path('trial.json'), JSON.stringify({ ...local, mode: 'physical' }))
  run('check', check, 1)
  writeFileSync(path('trial.json'), JSON.stringify(local))
  const app = path('site/app.mjs')
  const bytes = readFileSync(app)
  writeFileSync(app, 'changed')
  run('check', check, 1)
  writeFileSync(app, bytes)
  assert.equal(report().status, 'failed')
  writeFileSync(join(kit, 'extra.json'), '{}')
  run('check', check, 1)
})
