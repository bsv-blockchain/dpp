import { readFileSync, writeFileSync } from 'node:fs'

const source = new URL('../CHANGELOG.md', import.meta.url)
const output = new URL('../docs/changelog.md', import.meta.url)
// GitBook only syncs docs/. Pin the issuer rules referenced by the December release.
const issuerRules = 'https://github.com/bsv-blockchain/dpp/blob/f89c70f6bed54766ee81672743eea9632f336932/spec/did-bsv.md'
const page = readFileSync(source, 'utf8')
  .replace('# Changelog\n', '# Changelog\n\n<!-- Generated from CHANGELOG.md. Run npm run docs:render after editing the source. -->\n')
  .replaceAll('](docs/', '](')
  .replaceAll('](spec/did-bsv.md)', `](${issuerRules})`)

if (!process.argv.includes('--check')) {
  writeFileSync(output, page)
} else if (readFileSync(output, 'utf8') !== page) {
  console.error('docs/changelog.md is out of date. Run npm run docs:render.')
  process.exitCode = 1
}
