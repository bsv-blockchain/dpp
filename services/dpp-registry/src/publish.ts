import { LIFECYCLE_REPRESENTATION } from '@bsv/dpp-protocol'
import { ProtoWallet } from '@bsv/sdk'
import { buildScripts, MAX_TRANSACTION_BYTES, readAnchor } from './anchor.js'
import { operatorPolicy } from './policy.js'
import { MongoStore, type Store } from './store.js'
import { instant, MAX_BODY, now, Problem, readFile, readObject } from './util.js'
import { loadSchema, verify } from './verify.js'

const usage = 'Use prepare <attestation-id> or attach <attestation-id> <tx-hex-file> <broadcast-at> --broadcast-txid <txid>'

function command(args: string[]) {
  const [action, id, path, broadcastAt, flag, txid] = args
  if (id && /^urn:sha256:[a-f0-9]{64}$/.test(id)) {
    if (action === 'prepare' && args.length === 2) return { action, id } as const
    if (action === 'attach' && args.length === 6 && path && !path.startsWith('-') && broadcastAt &&
        flag === '--broadcast-txid' && txid && /^[a-f0-9]{64}$/.test(txid)) {
      instant(broadcastAt)
      if (Date.parse(broadcastAt) > Date.now()) throw new Problem(400, 'broadcast-in-future')
      return { action, id, path, broadcastAt, txid } as const
    }
  }
  throw new Problem(400, 'anchor-usage', usage)
}

/** Both actions require explicit operator access to the persistent configuration. */
export async function publish(
  args: string[], env: NodeJS.ProcessEnv,
  open: (uri: string, database: string, anchorKeys: readonly string[]) => Promise<Store> = MongoStore.open,
) {
  const request = command(args)
  const { REGISTRY_MODE, REGISTRY_CONFIG_DIR, DPP_GS1_ARTEFACTS_DIR } = env
  if (REGISTRY_MODE !== 'persistent' || !REGISTRY_CONFIG_DIR) throw new Problem(403, 'persistent-mode-required')
  const { uri, database, policy } = operatorPolicy(REGISTRY_CONFIG_DIR)
  if (!policy.signer) throw new Problem(403, 'anchor-signing-disabled')
  const anchoredBy = policy.signer.toPublicKey().toString()
  const store = await open(uri, database, policy.anchorKeys)
  try {
    const row = await store.find(request.id)
    if (!row) throw new Problem(404, 'not-found')
    if (row.anchor) throw new Problem(409, 'anchor-exists')
    if (!policy.maySubmit(row.admission.submitter, row)) throw new Problem(403, 'anchor-forbidden')

    // Recheck the complete claim under today's issuer bindings and schema.
    // The original admission may predate a permissions or policy change.
    const native = row.representation === LIFECYCLE_REPRESENTATION
    if (!native && !DPP_GS1_ARTEFACTS_DIR) throw new Problem(400, 'schema-required')
    const body = native ? readObject(Buffer.from(row.securedBytes), MAX_BODY)
      : { representation: row.representation, claim: row.securedBytes }
    const { claim, result } = await verify(body, {
      now: now(), policyId: policy.id, issuerKeys: policy.issuerKeys,
      schemaCheck: native ? undefined : await loadSchema(DPP_GS1_ARTEFACTS_DIR!),
    })
    if (result.outcome !== 'verified' || !claim || claim.attestationId !== request.id ||
        !policy.maySubmit(row.admission.submitter, claim)) throw new Problem(403, 'anchor-claim-unverified')

    const attestationId = request.id
    if (request.action === 'prepare') {
      const outputs = await buildScripts(row, anchoredBy, new ProtoWallet(policy.signer))
      return {
        action: request.action, attestationId, anchoredBy, policyId: policy.id,
        digest: row.digest, issuer: row.issuer, attestationType: row.attestationType,
        representation: row.representation, mediaType: row.mediaType, outputs,
        broadcast: 'none', inclusion: 'unknown',
      }
    }

    // Allow a single line ending from a text editor. Never normalise the transaction itself.
    const hex = readFile(request.path, MAX_TRANSACTION_BYTES * 2 + 2).toString('utf8').replace(/\r?\n$/, '')
    const proof = readAnchor(row, hex, anchoredBy, request.broadcastAt)
    if (proof.recordId !== request.txid) throw new Problem(400, 'broadcast-txid-mismatch')
    await store.attach(attestationId, proof)
    return {
      action: request.action, attestationId, anchoredBy, recordId: proof.recordId,
      outputs: proof.outputs.map(({ subject, outputIndex }) => ({ subject, outputIndex })),
      broadcast: 'operator-asserted', broadcastAt: proof.broadcastAt, inclusion: 'unknown',
    }
  } finally {
    await store.close()
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await publish(process.argv.slice(2), process.env)))
  } catch (error) {
    // Never print driver errors, connection strings, private paths or signed input bytes.
    const message = error instanceof Problem ? error.detail ?? error.code
      : 'Anchor operation failed. Check operator configuration, storage and evidence.'
    console.error(message)
    process.exitCode = 1
  }
}
