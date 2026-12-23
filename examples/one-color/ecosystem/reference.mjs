// Install only in a disposable reference application export. Do not update
// either app's release pins or touch a developer's uncommitted checkout.
import assert from 'node:assert/strict'
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const app = resolve(process.argv[2] ?? '.')
assert(!existsSync(join(app, '.git')), 'Use an empty source export')
const metadata = name => JSON.parse(readFileSync(join(app, name, 'package.json')))
const service = metadata('packages/dpp-service')
assert.equal(service.name, '@dpp/service')
assert.equal(service.dependencies['@bsv/sdk'], '4.1.2')
assert.equal(metadata('apps/web').dependencies['@dpp/service'], '*')
const api = resolve(import.meta.dirname, '../../../packages/create-dpp-app/template/apps/api/src/one-color')
const dest = join(app, 'packages/dpp-service/src/one-color')
const route = join(app, 'apps/web/src/app/api/one-color')
assert(!existsSync(dest) && !existsSync(route), 'An adapter already exists')
mkdirSync(dest)
const folder = join(route, '[[...path]]')
mkdirSync(folder, { recursive: true })
for (const file of ['route.ts', 'snapshot.ts', 'view.ts']) {
  copyFileSync(join(api, file), join(dest, file), constants.COPYFILE_EXCL)
}
copyFileSync(join(import.meta.dirname, 'reference/route.ts'), join(folder, 'route.ts'), constants.COPYFILE_EXCL)
