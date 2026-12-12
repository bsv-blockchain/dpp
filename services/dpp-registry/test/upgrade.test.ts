import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Beef, PrivateKey, ProtoWallet, Transaction } from '@bsv/sdk'
import { findDppOutputs, signLifecycleClaim, type LifecycleClaim } from '@bsv/dpp-protocol'
import { verify } from '../src/verify.js'

interface RawState { rawTx: string }
interface State extends RawState { data: { passportId: string } }
interface Refusal extends RawState { name: string }

const fixture = (name: string) => JSON.parse(readFileSync(new URL('../../../fixtures/' + name + '.json', import.meta.url), 'utf8'))
const v1: { states: State[] } = fixture('chain-v1')
const v2: {
  states: State[]
  upgrade: RawState & { txid: string, outputIndex: number, refusals: Refusal[] }
  refusals: (Refusal & { appendAfter: number })[]
} = fixture('chain-v2')
const { unsignedClaim, issuerPrivateKey } = fixture('attestation-anchor-v1')
const signer = new ProtoWallet(PrivateKey.fromHex(issuerPrivateKey))

// Keep the claim signature valid even when the cited transaction is invalid.
// The report must distinguish the two signatures and identify the bad link.
async function validate(states: State[], last: RawState, eventType: LifecycleClaim['eventType'] = 'Transformation') {
  const tx = Transaction.fromHex(last.rawTx)
  const output = findDppOutputs(tx)[0]!
  const recordId = tx.id('hex') + ':' + output.outputIndex
  const passportId = states[0]?.data.passportId ?? output.state.passportId
  const claim = await signLifecycleClaim({ ...unsignedClaim, eventType, passportId, recordId }, signer)
  const history = new Beef()
  for (const { rawTx } of [...states, last]) history.mergeRawTx(Buffer.from(rawTx, 'hex'))
  const answer = await verify({ ...claim, tokenHistory: history.toHex() }, {
    subject: passportId, now: '2026-12-12T00:00:00.000Z',
  })
  const checks = answer.result.report!.checks
  assert.equal(checks.find(c => c.name === 'nativeAttestationSignature')!.status, 'pass')
  return { ...answer, checks }
}

test('a version 2 UPDATE may upgrade the complete version 1 lineage, with both actor protocols checked', async () => {
  const { result, checks } = await validate(v1.states, v2.upgrade)
  assert.equal(result.outcome, 'verified')
  assert.deepEqual(result.report!.suppliedTip, { txid: v2.upgrade.txid, outputIndex: v2.upgrade.outputIndex })
  for (const name of ['actorSignatures', 'linkage']) {
    const check = checks.find(c => c.name === name)!
    assert.equal(check.status, 'pass')
    const states = check.detail as { version: string }[]
    assert.deepEqual(states.map(state => state.version), [...v1.states.map(() => '1'), '2'])
  }
  const mapping = result.lifecycleMapping as { nativeOperation: string, losses: string[] }
  assert.equal(mapping.nativeOperation, 'UPDATE')
  assert.match(mapping.losses.join(' '), /metadata/)
  assert.equal(checks.find(c => c.name === 'inclusion')!.status, 'unknown')
})

const invalid: Record<string, string[]> = {
  'version-transition-invalid': ['upgradeNotUpdate', 'upgradeChangesController', 'downgradeToVersion1'],
  'link-broken': [
    'upgradeWithoutLineage', 'genesisNotIssue', 'genesisWithLineage', 'previousOutpointWrongIndex',
    'lineageGenesisWrong', 'passportIdChanged', 'controllerChangedOnUpdate', 'payloadChangedOnRetire',
  ],
  'history-not-linear': ['genesisWithPredecessor', 'issueAfterGenesis', 'previousOutpointWrongTxid', 'previousOutpointEmpty'],
  'lineage-retired': ['updateAfterRetire', 'transferAfterRetire'],
  'control-not-proven': ['controlNotProven', 'controlWrongLinkage', 'controlRedundantLinkage', 'recoveryWithoutAuthority'],
  'signature-invalid': ['actorSignatureFromVersion1Preimage', 'publisherSignatureInActorSlot', 'boundarySubstitution'],
}
const upgrades = v2.upgrade.refusals.map(tail => ({ prefix: v1.states, tail }))
const transitions = v2.refusals.map(tail => ({ prefix: v2.states.slice(0, tail.appendAfter + 1), tail }))

test('every refusal fixture is covered under the applicable record policy', () => {
  const names = [...upgrades, ...transitions].map(({ tail }) => tail.name)
  assert.deepEqual(names.sort(), [...Object.values(invalid).flat(), 'transferWithoutCommitment'].sort())
})

for (const { prefix, tail } of [...upgrades, ...transitions]) {
  if (tail.name === 'transferWithoutCommitment') {
    test('the record model permits an empty transfer commitment when managed custody was not selected', async () => {
      const { result, checks } = await validate(prefix, tail, 'Transfer')
      assert.equal(result.outcome, 'verified')
      assert.equal(checks.find(c => c.name === 'linkage')!.status, 'pass')
      const mapping = result.lifecycleMapping as { missingEvidence: string[] }
      assert.ok(mapping.missingEvidence.includes('custodyRecord'))
    })
    continue
  }
  test('the supplied lineage is refused for ' + tail.name, async () => {
    const [reason] = Object.entries(invalid).find(([, names]) => names.includes(tail.name))!
    const { result, claim, checks } = await validate(prefix, tail)
    assert.equal(result.outcome, 'invalid')
    assert.deepEqual(result.issues, [reason])
    assert.equal(claim, undefined)
    assert.equal(result.lifecycleMapping, undefined)
    const failed = checks.find(c => c.name === (reason === 'signature-invalid' ? 'actorSignatures' : 'linkage'))!
    assert.equal(failed.status, 'fail')
    assert.equal(failed.reasonCode, reason === 'history-not-linear' ? 'link-broken' : reason)
  })
}
