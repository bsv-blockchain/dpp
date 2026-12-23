// The extracted kit uses only Node built-ins until the pinned install finishes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { compare, read, verify } from './compare.mjs'

export function exercise(root, { recipient, offline, out }) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  assert(major > 22 || major === 22 && minor >= 19, 'Use Node 22.19 or newer')
  if (out) {
    const source = realpathSync(root)
    const parent = realpathSync(dirname(out))
    assert(!existsSync(out) && parent !== source && !parent.startsWith(source + sep),
      'Choose a new output directory outside the extracted handover')
  }
  const dir = mkdtempSync(join(tmpdir(), '1color-recipient-'))
  try {
    for (const file of ['package.json', 'packs', 'example', 'examples', 'schemas', 'fixtures',
      'exercise.mjs', 'inputs.mjs', 'recovery.mjs']) cpSync(join(root, file), join(dir, file), { recursive: true })
    cpSync(join(root, 'consumer-lock.json'), join(dir, 'package-lock.json'))
    const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', npm_config_update_notifier: 'false' }
    if (env.DPP_GS1_ARTEFACTS_DIR) env.DPP_GS1_ARTEFACTS_DIR = resolve(env.DPP_GS1_ARTEFACTS_DIR)
    const options = { cwd: dir, env, stdio: 'inherit' }
    const flags = offline ? ['--offline'] : []
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...flags], options)
    const cli = 'node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js'
    execFileSync(process.execPath, [cli, 'fetch', ...flags], options)
    execFileSync(process.execPath, [cli, 'verify'], options)
    // A terminal colour spend consumes its input without admitting a new
    // token. The host warns for all three. Check the spend logs separately.
    console.log('Expect three empty colour admissions for A, B and M at retirement. Checking the exact spends.')
    execFileSync(process.execPath, ['exercise.mjs', ...(recipient ? [recipient] : [])],
      { ...options, stdio: ['ignore', 'ignore', 'inherit'] })
    const observed = join(dir, 'observed')
    const count = compare(root, observed, recipient, true)
    const catalogue = read(join(root, 'expected.json'))
    for (const [id, result] of Object.entries(read(join(dir, 'results.json')))) {
      const { schema, expected } = catalogue[id]
      assert.deepEqual(result, { schema, expected }, 'Unexpected case definition for ' + id)
    }
    if (out) {
      mkdirSync(out)
      cpSync(observed, out, { recursive: true, errorOnExist: true, force: false })
    }
    return count
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({ options: {
    offline: { type: 'boolean' }, recipient: { type: 'string' }, out: { type: 'string' },
  } })
  const root = import.meta.dirname
  const recipient = values.recipient === undefined ? undefined : resolve(values.recipient)
  const out = values.out === undefined ? undefined : resolve(values.out)
  verify(root, recipient)
  compare(root, join(root, 'reports'), true, true)
  const count = exercise(root, { recipient, offline: values.offline, out })
  console.log(count + ' reports matched. ' + (recipient ? 'Synthetic recipient included.' : 'Recipient cases omitted.'))
  console.log('Local replay with synthetic headers. Network settlement and current spendability remain unknown.')
  if (out) console.log('Reports written to ' + out)
}
