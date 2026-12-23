// Run current providers with the pinned fixtures and a separately installed HTTP reader.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hash, json, verify } from '../wallet/handover/integrity.mjs'
import { readerFiles } from '../wallet/interop/sources.mjs'
import { count, providerFiles, summarise, walletDigest } from './report.mjs'

const { values } = parseArgs({ options: { assets: { type: 'string' }, routes: { type: 'string' },
  offline: { type: 'boolean' }, out: { type: 'string' }, replay: { type: 'string' } } })
const here = import.meta.dirname, root = resolve(here, '../../..')
const show = value => console.log(JSON.stringify(value, null, 2))
if (values.replay !== undefined) {
  assert(values.replay && Object.keys(values).length === 1, 'Use --replay alone')
  const result = summarise(json(join(values.replay, 'observations.json')))
  assert.deepEqual(result, json(join(values.replay, 'summary.json')), 'Summary does not match observations')
  show(result)
} else {
  const assets = count(values.assets ?? '8', 1000)
  const routes = count(values.routes ?? '1000', 100000)
  const out = values.out && resolve(values.out)
  assert(out && !existsSync(out), 'Supply a fresh --out directory')
  const work = mkdtempSync(join(tmpdir(), 'dpp-volume-'))
  const kit = join(work, 'package'), reference = join(kit, 'reference'), reader = join(kit, 'control')
  try {
    execFileSync(process.execPath, [join(here, '../wallet/handover/assemble.mjs'), '--out=' + work], { cwd: root })
    const archive = join(work, 'dpp-1color-wallet-1.0.0-preview.1.tgz')
    assert.equal(hash(archive), walletDigest, 'Unexpected wallet kit')
    execFileSync('tar', ['-xzf', archive, '-C', work])
    verify(kit)
    const current = join(work, 'current')
    execFileSync('tsc', ['-p', join(here, '../providers'), '--outDir', current], { cwd: root, stdio: 'inherit' })
    for (const [name, digest] of Object.entries(providerFiles)) {
      assert.equal(hash(join(current, name)), digest, 'Review provider build for ' + name)
      copyFileSync(join(current, name), join(reference, name))
    }
    // Only the synthetic public data and the reader are needed. No recipient grant is installed.
    renameSync(join(reference, 'reference-lock.json'), join(reference, 'package-lock.json'))
    const source = join(root, 'conformance/one-color')
    for (const name of ['package.json', 'package-lock.json', ...readerFiles]) {
      copyFileSync(join(source, name), join(reader, name))
    }
    const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', npm_config_update_notifier: 'false' }
    for (const cwd of [reference, reader]) {
      execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(values.offline ? ['--offline'] : [])],
        { cwd, env, stdio: 'inherit' })
    }
    copyFileSync(join(here, 'observe.mjs'), join(reader, 'observe.mjs'))
    for (const name of ['trial.mjs', 'catalogue.mjs', 'report.mjs']) copyFileSync(join(here, name), join(reference, name))
    // GASP logs each graph node on stdout. Keep warnings and progress visible.
    execFileSync(process.execPath, ['trial.mjs', String(assets), String(routes)],
      { cwd: reference, env, stdio: ['ignore', 'ignore', 'inherit'] })
    const file = join(reference, 'observations.json')
    const summary = summarise(json(file))
    mkdirSync(out, { mode: 0o700 })
    const write = (name, bytes) => writeFileSync(join(out, name), bytes, { mode: 0o600, flag: 'wx' })
    write('observations.json', readFileSync(file))
    write('summary.json', JSON.stringify(summary, null, 2) + '\n')
    show(summary)
  } finally { rmSync(work, { recursive: true, force: true }) }
}
