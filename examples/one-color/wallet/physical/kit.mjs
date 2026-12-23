import assert from 'node:assert/strict'
import { cpSync, existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { hash, inventory, json, sha256 } from '../handover/integrity.mjs'
import { handover, same, shape } from './field.mjs'

const root = resolve(import.meta.dirname, '..')

export function read(path) {
  const info = lstatSync(path)
  assert(info.isFile() && info.size <= 1024 * 1024, 'Expected a bounded regular JSON file')
  try { return json(path) } catch { throw new Error('Invalid trial JSON') }
}

export function verifyKit() {
  const path = join(root, 'manifest.json')
  const manifest = read(path)
  assert.equal(manifest.format, 'dpp-physical-kit@1')
  same(manifest.handover, handover, 'Wallet exercise has changed')
  same({ ...inventory(root) }, manifest.files, 'Missing, changed or extra kit file')
  return { kit: hash(path), cases: read(join(root, 'cases.json')) }
}

function outside(path, folder) {
  const parent = realpathSync(dirname(path))
  assert(parent !== folder && !parent.startsWith(folder + sep), 'Choose a fresh destination outside the kit and trial')
}

export function save(file, data) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

export function saveReport(path, dir, report) {
  outside(path, root)
  outside(path, realpathSync(dir))
  save(path, report)
}

export function trialId({ nonce, kit, origin, mode, minimumOutage, maximumRecovery }) {
  return sha256(JSON.stringify([nonce, kit, origin, mode, minimumOutage, maximumRecovery])).slice(0, 32)
}

export function validConfig(config, kit) {
  shape(config, { nonce: '', trial: '', mode: '', origin: '', kit, minimumOutage: null, maximumRecovery: null }, 'trial')
  assert(config.kit === kit && typeof config.nonce === 'string' && /^[a-f0-9]{32}$/.test(config.nonce) &&
    config.trial === trialId(config) &&
    ['physical', 'rehearsal'].includes(config.mode), 'Wrong kit or trial')
  // Wallet applications identify their caller by hostname. Use a dedicated
  // HTTPS origin with a default port and no path, credentials or query.
  let url
  try { url = new URL(config.origin) } catch { throw new Error('Expected an HTTPS origin') }
  assert(url.origin === config.origin && url.protocol === 'https:' && !url.port &&
    url.hostname.length <= 253 && url.hostname.includes('.') && /^[a-z]+$/.test(url.hostname.split('.').at(-1)) &&
    url.hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    !url.hostname.endsWith('.invalid'), 'Expected an HTTPS origin without a path')
  for (const n of [config.minimumOutage, config.maximumRecovery]) {
    assert(n === null || Number.isSafeInteger(n) && n > 0, 'Supply positive whole seconds')
  }
}

function browserConfig({ trial, origin, mode }) {
  return Object.entries({ trial, origin, mode }).map(([k, v]) => 'export const ' + k + ' = ' + JSON.stringify(v) + '\n').join('')
}

export function createTrial(dir, config, worksheet) {
  outside(dir, root)
  assert(!existsSync(dir), 'Choose a fresh trial directory')
  mkdirSync(dir, { mode: 0o700 })
  save(join(dir, 'trial.json'), config)
  save(join(dir, 'worksheet.json'), worksheet)
  mkdirSync(join(dir, 'views'), { mode: 0o700 })
  cpSync(join(import.meta.dirname, 'site'), join(dir, 'site'), { recursive: true })
  writeFileSync(join(dir, 'site/config.mjs'), browserConfig(config), { flag: 'wx' })
}

export function openTrial(dir) {
  const { kit, cases } = verifyKit()
  assert(lstatSync(dir).isDirectory() && lstatSync(join(dir, 'site')).isDirectory() &&
    lstatSync(join(dir, 'views')).isDirectory(), 'Expected a trial with its own site and views')
  const config = read(join(dir, 'trial.json'))
  validConfig(config, kit)
  const expected = inventory(import.meta.dirname, 'site/')
  const data = browserConfig(config)
  expected['site/config.mjs'] = { bytes: Buffer.byteLength(data), sha256: sha256(data) }
  same(inventory(dir, 'site/'), expected, 'Unexpected change to the local trial site')
  return { config, cases }
}
