import { PrivateKey, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { generalItem } from '../../oneColor/general.js'
import { readHistory } from '../../oneColor/reader.js'
import { actorProof, publisherProof, verifies, type Body } from '../../oneColor/record.js'
import { signManagedInstruction, type ManagedInstruction } from '../../experimental/oneColor/issuerUpdate.js'
import { acceptOffer } from '../../experimental/oneColor/walletReview.js'
import { envelope, identity, publisher, receiver, recordScript, sign } from './bicycle.js'
import { directDeployment, type OptionalFormat } from './direct.js'
import { publish, reply, sandbox } from './recovery.js'
import { action, time } from './walletJourney.js'
import { Admission, TestHost, testWallet, web } from './walletHarness.js'

// Public demonstration identity. The controller never needs this spending key.
export const custodian = PrivateKey.fromHex('24'.repeat(32))

export function instruction(step: number, previous: string) {
  return {
    previous, requestId: 'wallet-' + step, nonce: String(40 + step).repeat(32), fee: 100,
    timestamp: time(step), expiresAt: time(step, '10'),
  }
}

export async function managedDeployment(origin = web, protectedDigest?: string, format?: OptionalFormat,
  externalController?: string) {
  const f = await directDeployment(origin, protectedDigest, custodian, format, externalController)
  const { assetId, pins, receipts, recipientHost: managerHost, next: managed, back: personal } = f
  const provider = new Admission(f.tx)
  const history = [f.signed]
  const host = new TestHost({ trust: structuredClone(pins), history: [], acceptances: new Map() }, time(1), origin)
  const manager = testWallet(custodian, provider, managerHost, origin)
  const holder = testWallet(receiver, provider, host, origin)
  await manager.receive(f.tx, f.first.custody)
  const current = () => readHistory(history, pins, generalItem, receipts).history.at(-1)!
  const facts = () => ({ trust: structuredClone(pins), history: [...history], acceptances: structuredClone(receipts) })

  async function prepare(request: ManagedInstruction) {
    if (externalController) throw new Error('External controller signature required')
    const i = history.length
    return prepareSigned(await signManagedInstruction(
      history, pins, receipts, request, new ProtoWallet(receiver), time(i, '01'),
    ))
  }
  async function prepareSigned({ body, actorSignature }: Awaited<ReturnType<typeof signManagedInstruction>>) {
    const i = history.length
    if (externalController && (body.actor !== externalController || body.previous !== current().recordId ||
      body.assetId !== assetId || !verifies(externalController, actorProof(body), actorSignature))) {
      throw new Error('Invalid external instruction')
    }
    const publisherSignature = await sign(publisher, publisherProof(body, actorSignature))
    const transfer = body.op === 'TRANSFER'
    const { args } = action(body, [{
      satoshis: body.carrierSatoshis, lockingScript: recordScript({ body, actorSignature, publisherSignature }).toHex(),
      outputDescription: 'Passport',
    }], provider.current, transfer ? undefined : managed.custody)
    managerHost.time = time(i, '06')
    host.time = time(i, '05')
    managerHost.facts = facts()
    host.facts = facts()
    const { signableTransaction } = await manager.client.createAction(args)
    if (!signableTransaction) throw new Error('Expected a pending wallet action')
    const { reference } = signableTransaction
    const unsigned = Transaction.fromAtomicBEEF(signableTransaction.tx).toHex()
    const review = { originator: origin, requestId: body.requestId, assetId }
    async function accept(external?: Awaited<ReturnType<typeof acceptOffer>>) {
      if (externalController && !external) throw new Error('External acceptance required')
      const proof = external ?? await acceptOffer(host, new ProtoWallet(receiver), review, unsigned, personal.custody)
      receipts.set(body.requestId, proof)
      host.facts = facts()
      managerHost.facts = facts()
    }
    const release = () => manager.client.signAction({ reference, spends: {}, options: { noSend: true } })
    const draft = () => ({
      trust: pins, history: [...history], acceptances: [...receipts], unsigned,
      custody: (transfer ? personal : managed).custody,
    })
    async function commit(receive = !externalController) {
      const trial = sandbox()
      try {
        trial.clock.time = managerHost.time
        const writer = trial.open()
        const { key } = writer.reserve(draft())
        writer.observe(key, body.previous!, { a: reply(body.previous!, trial.clock.time), b: 'offline' })
        await writer.sign(key, async () => {
          const result = await release()
          provider.current = Transaction.fromAtomicBEEF(result.tx!)
          return Utils.toHex(result.tx!)
        })
        publish(writer, key)
        if (transfer && receive) await holder.receive(provider.current, personal.custody)
        history.push(provider.current.toHex())
      } finally {
        trial.dispose()
      }
    }
    return { body, accept, draft, release, unsigned, review, commit, reference }
  }
  const exit = () => prepare({ ...instruction(history.length, current().recordId), changeReason: 'profile:managed-exit' })
  return {
    ...f, managed, personal, history, managerHost, manager, holder, controllerHost: host, provider,
    current, prepare, prepareSigned, exit,
  }
}

// A holder-only update spends the actual exit output with the custodian
// offline. No reissue, key export or approval from the previous wallet.
export async function exerciseManaged(origin: string) {
  const f = await managedDeployment(origin)
  const { controllerHost, holder, managerHost, manager, history, pins, receipts } = f
  const hold = await f.prepare({ ...instruction(1, f.current().recordId), changeReason: 'hold' })
  await hold.commit()
  const held = f.current().recordId
  const release = await f.prepare({ ...instruction(2, held), changeReason: 'release', target: held })
  await release.commit()
  const handover = await f.exit()
  await handover.accept()
  await handover.commit()
  managerHost.available = f.host.available = false
  await holdAfterExit(f)
  return {
    fixture: { transactions: history, trust: pins, acceptances: Object.fromEntries(receipts), confirmation: f.confirmation },
    holder: { reviews: controllerHost.prompts, counts: holder.counts },
    manager: { reviews: managerHost.prompts, counts: manager.counts },
    issuer: { reviews: f.host.prompts, fundingSignatures: f.calls() },
  }
}

export async function holdAfterExit(f: Awaited<ReturnType<typeof managedDeployment>>) {
  const { assetId, controllerHost, holder, history, provider, personal } = f
  const state = f.current()
  const { fee, ...fields } = instruction(4, state.recordId)
  const body: Body = {
    ...state.body, ...fields, assetId, op: 'UPDATE', previousDigest: state.recordDigest,
    carrierSatoshis: state.body.carrierSatoshis - fee, status: 'inactive',
    event: { eventFormat: 'dpp-event@1', changeReason: 'hold' },
  }
  const { args } = action(body, [{
    satoshis: body.carrierSatoshis, lockingScript: recordScript(await envelope(body, receiver)).toHex(),
    outputDescription: 'Passport',
  }], provider.current, personal.custody)
  controllerHost.time = time(4, '06')
  controllerHost.facts.history = [...history]
  const { signableTransaction } = await holder.client.createAction(args)
  if (!signableTransaction) throw new Error('Expected a pending wallet action')
  const result = await holder.client.signAction({ reference: signableTransaction.reference, spends: {}, options: { noSend: true } })
  provider.current = Transaction.fromAtomicBEEF(result.tx!)
  history.push(provider.current.toHex())
}
