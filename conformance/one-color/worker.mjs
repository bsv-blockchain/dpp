import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { cases, inputs, prefixScope } from './cases.mjs'
import { lab } from './lab.mjs'
import { capacity } from './capacity.mjs'

const data = inputs('../data')
const write = (file, value) => writeFileSync('../result/' + file + '.json', JSON.stringify(value, null, 2) + '\n')
const recipient = existsSync('../data/recipient.json') ? {
  // Published test identity for the pinned synthetic document only.
  grant: JSON.parse(readFileSync('../data/recipient.json')), allowed: true,
  wallet: new ProtoWallet(PrivateKey.fromHex('12'.repeat(32))),
} : undefined
for (const [id, report] of Object.entries(await cases(data, recipient))) write('reports/' + id, report)
write('prefixes', prefixScope(data))
write('network', await lab(data, resolve('../hosts'), recipient))
write('capacity', await capacity(data))
