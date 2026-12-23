import { readFileSync } from 'node:fs'
import { openAllocationProfile } from '@bsv/dpp-protocol/one-color/succession'

export const bytes = path => readFileSync(new URL('./' + path, import.meta.url))
export const json = path => JSON.parse(bytes(path))
export const sample = name => json('example/' + name + '.json')
export function editionFiles(root, version) {
  const paths = ['profiles/profile-bundle.json', ...['binding.json', 'product.schema.json', 'mass.schema.json', 'vectors.json']
    .map(file => 'profiles/example-rice-lot@' + version + '/' + file)]
  return new Map(paths.map(path => [path, bytes('example/' + root + '/' + path)]))
}
export const open = () => openAllocationProfile(sample('allocation/approval'), editionFiles('allocation', 2))
