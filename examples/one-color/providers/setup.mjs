import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, realpathSync, renameSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { inventory, json } from './integrity.mjs'
import { same } from './common.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' }, offline: { type: 'boolean' } } })
assert(values.out, 'Supply --out=NEW_DIRECTORY')
const root = realpathSync(import.meta.dirname)
const manifest = json(join(root, 'manifest.json'))
assert.equal(manifest.format, 'dpp-provider-kit@1')
same({ ...inventory(root) }, manifest.files, 'Unexpected kit contents')
const target = resolve(values.out)
const parent = realpathSync(dirname(target))
assert(parent !== root && !parent.startsWith(root + sep), 'Install outside the kit')
mkdirSync(target, { mode: 0o700 })
cpSync(root, target, { recursive: true })
renameSync(join(target, 'dependencies.json'), join(target, 'package-lock.json'))
execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(values.offline ? ['--offline'] : [])],
  { cwd: target, stdio: 'inherit' })
console.log('Installed %s. Keep trial data outside the installation.', manifest.role)
