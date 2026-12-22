import { Decision, digest, encode, envelope, equal, keys, native, parseTransaction, p2pkh, requireThat as check,
  signature, time, uri, verifyInput } from './wire.mjs'
import { consent, fund, pricing } from './funding.mjs'
import { transition } from './events.mjs'
import { canonical } from './profiles.mjs'

const core = 'format network passportId subject profile profileDigest publicJSON protectedDigest profileUri req op status issuer actor publisher controller requestId nonce timestamp expiresAt units outputIndex carrierSatoshis destinationScript feeLimitSatoshis'
const additional = ['custodian', 'recoveryAuthority', 'grantDigest', 'findingGrounds', 'event']
export function identify(b, state, version, trust, policy, previous, history) {
  const fields = core + (previous ? ' assetId previous previousDigest' : '') +
    additional.filter(k => Object.hasOwn(b, k)).map(k => ' ' + k).join('')
  check(keys(b, fields) && b.network === 'test' && b.profileUri === uri &&
    equal(b.req, { [uri]: { version, params: null } }), 'wrong-processor')
  check(b.passportId === trust.passportId && b.subject === trust.subject, 'wrong-subject')
  check(b.profile === policy.profile && b.profileDigest === policy.bindingDigest, 'untrusted-edition')
  check(b.issuer === trust.issuer && b.publisher === trust.publisher, 'wrong-authority')
  check(time(b.timestamp) && time(b.expiresAt) && b.expiresAt > b.timestamp &&
    /^[0-9a-f]{64}$/.test(b.protectedDigest) && /^[0-9a-f]{64}$/.test(b.nonce) &&
    typeof b.requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(b.requestId) &&
    Number.isSafeInteger(b.feeLimitSatoshis) && b.feeLimitSatoshis >= 0, 'bad-record')
  if (previous) {
    check(b.assetId === trust.assetId && b.previous === previous.recordId &&
      b.previousDigest === previous.recordDigest && b.timestamp > previous.body.timestamp, 'broken-link')
    check(!history.some(s => s.recordId === state.recordId || s.body.requestId === b.requestId ||
      s.body.nonce === b.nonce), 'replayed-request')
  }
  let product
  try { product = JSON.parse(b.publicJSON) } catch { throw new Decision('bad-product') }
  check(canonical(product) === b.publicJSON, 'bad-product')
  policy.accept(product, trust)
  policy.checkRecord?.(b)
  if (previous) {
    check(b.protectedDigest === previous.body.protectedDigest, 'protected-change')
    if (b.event?.changeReason !== 'correction') check(b.publicJSON === previous.body.publicJSON, 'product-change')
  }
}

export async function authorise(record, trust) {
  const { body: b, actorSignature, recoverySignature, publisherSignature } = record
  const recovery = b.event?.changeReason === 'recovery'
  check(keys(record, 'body actorSignature publisherSignature' + (recovery ? ' recoverySignature' : '')), 'bad-envelope')
  const body = encode(b)
  await signature(b.actor, 'actor ' + b.requestId, b.format + '/actor', [body], actorSignature, 'bad-actor-signature')
  const countersigned = [body, actorSignature]
  if (recovery) {
    check(trust.recoveryAuthority, 'missing-recovery-authority', true)
    await signature(trust.recoveryAuthority, 'recovery ' + b.requestId, b.format + '/recovery',
      countersigned, recoverySignature, 'bad-recovery-signature')
    countersigned.push(recoverySignature)
  }
  await signature(trust.publisher, b.passportId, b.format + '/publisher', countersigned, publisherSignature,
    'bad-publisher-signature')
}

export async function readBranch(context, policy) {
  const { transactions, trust, fundingTransactions, acceptances } = context
  const history = [], checks = [], spent = new Set()
  const coins = new Map([[trust.funding.outpoint, trust.funding]])
  check(p2pkh(trust.funding.lockingScript) && Number.isSafeInteger(trust.funding.satoshis) &&
    trust.funding.satoshis > 0 && Array.isArray(transactions) && transactions.length <= 64, 'bad-input')
  const result = { history, checks, continuity: transactions.length ? 'verified' : 'incomplete',
    settlement: 'unknown', spendability: 'unknown', access: 'public-only' }
  if (policy.edition) result.edition = policy.edition
  let version
  for (const raw of transactions) {
    const previous = history.at(-1)
    const step = { token: 'unverified', authority: 'unverified', acceptance: 'unchecked' }
    checks.push(step)
    try {
      check(previous?.body.op !== 'RETIRE', 'after-retirement')
      const tx = parseTransaction(raw)
      const txid = step.txid = tx.id('hex')
      check(tx.version === 1 && tx.lockTime === 0 && tx.inputs.length <= 64 && tx.outputs.length <= 2 &&
        tx.inputs.every(input => input.sequence === 0xffffffff), 'bad-transaction')
      const parent = previous?.recordId ?? trust.funding.outpoint
      const coin = coins.get(parent)
      verifyInput(tx, 0, coin)
      const reviewed = fund(tx, parent, version ?? 8, trust, coins, fundingTransactions, spent)
      step.spent = parent
      const scripts = tx.outputs.map(o => o.lockingScript.toHex())
      const indexes = scripts.map((_, i) => i).filter(i => !p2pkh(scripts[i]))
      if (previous && indexes.length === 0) step.token = 'consumed'
      check(indexes.length === 1, 'unexpected-spend')
      const index = indexes[0], token = native(scripts[index])
      const terminal = token.role === 'receipt', amount = tx.outputs[index].satoshis
      if (terminal) check(previous && !amount, 'bad-receipt')
      else {
        check(token.units === 1 && amount > 0, 'bad-token')
        check(previous ? token.role === 'value' && token.id === trust.assetId :
          token.role === 'deploy' && index === 0, 'wrong-asset')
      }
      step.token = terminal ? 'consumed' : 'unit'
      if (!previous) check(txid + '_0' === trust.assetId, 'wrong-origin')
      const record = envelope(token), b = record?.body
      check(b && /^dpp-1color@[1-8]$/.test(b.format), 'unsupported-format')
      version ??= Number(b.format.at(-1))
      check(b.format === 'dpp-1color@' + version && (!policy.edition || version === 8), 'unsupported-format')
      check(b.outputIndex === index && b.units === token.units && b.destinationScript === token.destination &&
        b.carrierSatoshis === amount && terminal === (b.op === 'RETIRE'), 'wrong-output')
      const state = { body: b, recordId: txid + ':' + index, recordDigest: digest(record) }
      check(version === 8 || tx.inputs.length === 1, 'extra-input')
      check(b.issuer === trust.issuer && b.publisher === trust.publisher, 'wrong-authority')
      await authorise(record, trust)
      await transition(state, history, version, context, step)
      step.authority = 'verified'
      identify(b, state, version, trust, policy, previous, history)
      const fee = pricing(b, trust, reviewed, previous?.body.custodian)
      if (fee) step.funding = fee
      await consent(b, acceptances, reviewed.layout, step)
      if (!previous && context.confirmation !== undefined) {
        const { network, passportId, issuer, requestId } = b
        const { recordId, recordDigest } = state
        await signature(issuer, 'origin ' + requestId, b.format + '/origin',
          [encode({ network, passportId, issuer, requestId, recordId, recordDigest })], context.confirmation, 'bad-origin')
      }
      if (step.acceptance === 'undisclosed') result.continuity = 'incomplete'
      for (const [vout, output] of tx.outputs.entries()) {
        const outpoint = txid + ':' + vout
        coins.set(outpoint, { outpoint, satoshis: output.satoshis, lockingScript: scripts[vout] })
      }
      history.push(state)
    } catch (error) {
      if (!(error instanceof Decision)) throw error
      result.continuity = error.incomplete ? 'incomplete' : 'broken'
      result.refusal = step.refusal = error.message
      break
    }
  }
  result.reportVersion = policy.edition ? 'dpp-1color-lot-report@1' : 'dpp-1color-general-report@' + (history.length ? version : 1)
  return result
}
