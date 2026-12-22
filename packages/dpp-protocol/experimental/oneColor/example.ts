// Run with npm run example:1color in the protocol workspace. The public
// path has no dependency on a holder disclosure, a wallet or any signing key.
import { readFileSync } from 'node:fs'
import { generalItem } from './general.js'
import { readHistory, type Expectations } from './reader.js'
import type { Acceptance } from './record.js'
import { reviewReplacements, type ReplacementEvidence, type ReplacementTrust } from './succession.js'

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync('test/oneColor/' + name + '.json', 'utf8'))
}

if (process.argv.includes('--recovery')) {
  if (process.argv.length !== 3) throw new Error('Run --recovery on its own')
  const { runRecoveryTrial } = await import('../../test/oneColor/recoveryRun.js')
  console.log(JSON.stringify(await runRecoveryTrial(), null, 2))
} else if (process.argv.includes('--wallet')) {
  if (['--public', '--replacement', '--pending'].some(flag => process.argv.includes(flag))) {
    throw new Error('Use --wallet on its own or with --web')
  }
  const { runWalletTrial } = await import('../../test/oneColor/walletJourney.js')
  const { local, web } = await import('../../test/oneColor/walletHarness.js')
  const report = await runWalletTrial(process.argv.includes('--web') ? web : local)
  console.log(JSON.stringify(report, null, 2))
  if (report.continuity !== 'verified') process.exitCode = 1
} else if (process.argv.includes('--replacement')) {
  const trust = fixture<ReplacementTrust>('replacement-trust')
  const evidence = fixture<ReplacementEvidence>('replacement-evidence')
  if (process.argv.includes('--pending')) evidence.source = evidence.source.slice(0, -1)
  const [report] = reviewReplacements([{ trust, evidence }], generalItem)
  console.log(JSON.stringify(report, null, 2))
  if (report.status === 'refused') process.exitCode = 1
} else {
  const trust = fixture<Expectations>('trust')
  const transactions = fixture<string[]>('transactions')
  const receipts = new Map<string, Acceptance>()
  if (!process.argv.includes('--public')) receipts.set('bike-3', fixture<Acceptance>('acceptance'))
  const report = readHistory(transactions, trust, generalItem, receipts)
  console.log(JSON.stringify(report, null, 2))
  if (report.refusal) process.exitCode = 1
}
