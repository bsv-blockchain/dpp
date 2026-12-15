import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'

export function compile(target) {
  mkdirSync(join(target, 'shutdown'))
  for (const module of ['helpers', 'policy-fixture', ...[
    'lifecycle', 'collection', 'recovery', 'retained', 'edition-reader', 'edition-policy', 'held-edition',
  ].map(n => 'shutdown/' + n)]) {
    const source = readFileSync('packages/dpp-overlay/test/' + module + '.ts', 'utf8')
    const outputText = stripTypeScriptTypes(source, { mode: 'transform' })
    writeFileSync(join(target, module + '.js'), outputText.replaceAll('../src/', '../dist/'), { flag: 'wx' })
  }
}
