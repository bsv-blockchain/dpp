// Build a separate, private replay package from the selected writer and
// overlay entry points. The reader and the ordinary release stay unchanged.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { previewVersions, setArchiveModes } from '../../scripts/lib/one-color-archive.mjs'
import { restorePreviewProvider } from './preview-1/provider.mjs'

export const root = resolve(import.meta.dirname, '../..')
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))
const host = read('packages/dpp-overlay/package.json')
const deps = { ...host.dependencies, ...host.devDependencies }
const select = names => Object.fromEntries(names.map(n => [n, previewVersions.get(n) ?? deps[n]]))

export const consumer = {
  name: 'dpp-1color-handover', version: '1.0.0-preview.1', private: true, type: 'module',
  dependencies: {
    '@bsv/dpp-protocol': 'file:packs/reader.tgz',
    'dpp-1color-replay': 'file:packs/replay.tgz',
    '@bsv/dpp-credentials': previewVersions.get('@bsv/dpp-credentials'),
    ...select(['@bsv/dpp-profiles', '@bsv/sdk', '@bsv/templates', 'ajv', 'ajv-formats']),
  },
}

export function buildReplay(stage, packs) {
  execFileSync('tsc', ['-p', import.meta.dirname, '--outDir', stage], { cwd: root, stdio: 'inherit' })
  restorePreviewProvider(stage, ['provider', 'writer', 'declarations'])
  for (const path of [
    'LICENSE', 'NOTICE', 'PATENTS', 'contracts/one-color/overlay.schema.json',
    ...['expectations', 'general-report', 'lot-binding'].map(s => 'packages/dpp-protocol/oneColor/' + s + '.schema.json'),
  ]) {
    mkdirSync(resolve(stage, path, '..'), { recursive: true })
    copyFileSync(join(root, path), join(stage, path))
  }
  const entry = './examples/one-color/replay'
  const pkg = {
    name: 'dpp-1color-replay', version: '0.0.0-1color.1', private: true, type: 'module', license: host.license,
    exports: { '.': { types: entry + '.d.mts', default: entry + '.mjs' } },
    dependencies: {
      '@bsv/dpp-protocol': '0.0.0-1color.11',
      ...select(['@bsv/dpp-profiles', '@bsv/sdk', '@bsv/gasp', '@bsv/overlay', '@bsv/overlay-topics',
        '@bsv/templates', '@bsv/color-permission-module', 'ajv', 'mongodb']),
    },
  }
  writeFileSync(join(stage, 'package.json'), JSON.stringify(pkg, null, 2))
  // The reference HTTP host reads this identity relative to its compiled files.
  writeFileSync(join(stage, 'packages/dpp-overlay/package.json'), JSON.stringify({
    name: pkg.name, version: pkg.version, type: 'module', private: true,
  }))
  setArchiveModes(stage)
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', packs],
    { cwd: stage, encoding: 'utf8' }))
  for (const { path } of packed.files) assert(!/(^|\/)(test|node_modules|planning)\/|\.map$|\.sqlite$/.test(path), path)
  return join(packs, packed.filename)
}
