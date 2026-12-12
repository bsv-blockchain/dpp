import { readFileSync } from 'node:fs'
import { LockingScript, PrivateKey, Transaction, UnlockingScript } from '@bsv/sdk'
import { readAnchor } from '../src/anchor.js'
import { createArchive } from '../src/archive.js'
import type { StoredRecord } from '../src/model.js'
import { sha256 } from '../src/util.js'

const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/attestation-anchor-v1.json', import.meta.url), 'utf8'))
const { anchor, claim, representationBytes, lockingScript } = fixture

// Public test key and an unfunded synthetic transaction, never broadcast.
export const key = PrivateKey.fromHex(fixture.anchoringPrivateKey)
export const scope = {
  subject: anchor.subject as string,
  exporter: anchor.anchoredBy as string,
  policyId: 'sha256:' + sha256('public-registry-evidence-fixture-v1'),
  now: '2026-12-12T00:00:00.000Z',
}

export function record(anchored = false): StoredRecord {
  const row: StoredRecord = {
    digest: anchor.digest, attestationId: anchor.attestationId, securedBytes: representationBytes,
    representation: anchor.representation, mediaType: anchor.mediaType,
    issuer: claim.issuer, subjects: [claim.passportId], attestationType: claim.eventType, timestamp: claim.timestamp,
    tokenRecordId: claim.recordId, sequence: 1,
    admission: {
      submitter: 'private-submitter', policyId: 'private-intake-policy', receivedAt: '2026-09-06T00:00:00Z',
      reports: [], checks: { notes: 'private-intake-details' },
    },
  }
  if (anchored) {
    const tx = new Transaction()
    tx.addInput({ sourceTXID: 'ab'.repeat(32), sourceOutputIndex: 7, unlockingScript: new UnlockingScript() })
    tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex('51') })
    tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(lockingScript) })
    row.anchor = readAnchor(row, tx.toHex(), scope.exporter, '2026-09-07T00:00:00Z')
  }
  return row
}

export const vector = () => createArchive([record(true)], 'seq-2', scope, key)

if (import.meta.main) process.stdout.write(JSON.stringify(await vector(), null, 2) + '\n')
