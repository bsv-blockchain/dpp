// Interactive local exercise. A trusted wallet supplies the decision function.
// No transaction, private receipt, credentials or key is accepted from the UI.
import { createHash } from 'node:crypto'
import { Transaction, Utils } from '@bsv/sdk'
import { verifyGs1Artefacts } from '@bsv/dpp-credentials'
import { verifyInspection } from '../../../packages/dpp-protocol/oneColor/inspection.js'
import { check } from '../../../packages/dpp-protocol/oneColor/record.js'
import { generalItem } from '../../../packages/dpp-protocol/oneColor/general.js'
import { approvalFor, ownerFiles, ownerView, publicExcerpt } from '../../../packages/dpp-protocol/experimental/oneColor/owner.js'
import { reviewWalletAction, type WalletReview } from '../../../packages/dpp-protocol/experimental/oneColor/walletReview.js'
import { identity, issuer, receiver } from '../../../packages/dpp-protocol/test/oneColor/bicycle.js'
import { fundedJourney } from '../../../packages/dpp-protocol/test/oneColor/funded.js'
import { photo } from '../../../packages/dpp-protocol/test/oneColor/photos.js'
import { handover } from '../../../packages/dpp-protocol/test/oneColor/handover.js'
import { holdAfterExit, instruction, managedDeployment } from '../../../packages/dpp-protocol/test/oneColor/managed.js'
import { local, web } from '../../../packages/dpp-protocol/test/oneColor/walletHarness.js'
import { delegatedFlow } from '../../../packages/dpp-protocol/test/oneColor/delegation.js'
import { exceptionalFlow, pin, recipient as recovered } from '../../../packages/dpp-protocol/test/oneColor/exceptionalTransfer.js'
import { publish, reply, sandbox } from '../../../packages/dpp-protocol/test/oneColor/recovery.js'
import { connect } from './routes.js'

export type Surface = 'web' | 'desktop' | 'mobile'
export type Decision = (prompt: Readonly<WalletReview>) => Promise<'approve' | 'decline' | 'cancel'>
export const origin = (surface: Surface) => surface === 'web' ? web : local
const asImage = (data?: Uint8Array) => data && 'data:image/webp;base64,' + Buffer.from(data).toString('base64')

function confirmation(ask: Decision) {
  return async (review: Readonly<WalletReview>) => {
    const result = await ask(structuredClone(review))
    check(result === 'approve', result === 'cancel' ? 'cancelled' : 'declined')
    return review.approval
  }
}

// The UI can send the same request twice or act on a view from another
// device. Check both the selected record and the wallet's live reservation.
function exclusive() {
  let running = false
  return async <T>(run: () => Promise<T>) => {
    check(!running, 'wallet-busy')
    running = true
    try { return await run() } finally { running = false }
  }
}

export async function startOwner(surface: Surface, issueReview?: Decision, paired = false) {
  const app = origin(surface)
  check(verifyGs1Artefacts().ok, 'gs1-artefacts-unavailable')
  const flow = await fundedJourney(app, undefined, issueReview && confirmation(issueReview))
  const delivery = await handover()
  const routes = await connect(flow, delivery)
  // The holder retains the product photo before the transfer. Check the
  // recipient's copy separately from the new signed delivery inventory.
  const image = photo('bicycle')
  const photoPin = '70be6d09baf9075973b0b98070ea9f8c1d540eacb1f92cb521ba9175fd48efdc'
  const artwork = createHash('sha256').update(image).digest('hex') === photoPin ? asImage(image) : undefined
  const { history, receipts, issue, owner, other } = flow
  if (paired) {
    issue.host.pairedOrigin = issue.recipient.pairedOrigin = app === web ? local : web
  }
  const sender = identity(receiver)
  const recipient = identity(issuer)
  const run = exclusive()
  let blocked = false
  let credit: ((from: string) => Promise<void>) | undefined
  const records = () => history.map(tx => tx.toHex())
  const evidence = () => ({ trust: { ...flow.trust, fundingTransactions: flow.parents }, history: records(),
    profile: generalItem, acceptances: receipts })
  const activeIdentity = () => history.length < 4 ? sender : recipient
  const counts = () => ({
    spent: owner.counts.releases + other.counts.releases, credited: other.counts.credits,
    sent: Array.from(routes.network.sent.values()).reduce((n, count) => n + count, 0),
  })

  async function current(identityKey = activeIdentity()) {
    const source = evidence()
    return ownerView(source, identityKey, await routes.verify(source.history))
  }
  async function read(identityKey = activeIdentity()) {
    // An unavailable or inconsistent provider can never turn a stored
    // snapshot into a current observation. Keep the local public copy readable.
    const view = await current(identityKey).catch(() => ownerView(evidence(), identityKey))
    const delivered = history.length >= 4
    const anchor = history.length > 1
      ? await routes.checkClaim().then(() => 'confirmed', () => 'unavailable') : undefined
    const files = delivered ? await ownerFiles(view, delivery) : undefined
    // A claim concerns the held state. It can be checked before a transfer.
    const source = (name: string) => delivery.files.get('inspection/' + name)
    const text = (name: string) => Buffer.from(source(name)!).toString('utf8')
    const observation = !delivered && history.length > 1 ? await verifyInspection({
      transactions: records(), acceptances: Object.fromEntries(receipts), fundingTransactions: flow.parents,
    }, flow.trust, delivery.policy.inspection, { claim: source('claim.json'), source: source('source.json'),
      anchor: text('anchor.hex'), proof: text('anchor.proof') }, { headers: routes.headers }) : undefined
    const next = blocked || view.standing !== 'current' ? undefined : credit ? 'receive' :
      [undefined, 'hold', 'release', 'transfer', 'retire'][history.length]
    return {
      view, primary: routes.primary, anchor, blocked, next, counts: counts(), observation,
      image: delivered ? asImage(files?.photo) : artwork,
      inspection: observation?.outcome === 'verified' ? { claim: text('claim.json'), source: text('source.json'),
        anchor: text('anchor.hex'), proof: text('anchor.proof') } : files?.inspection,
      delivery: files && { report: files.report,
        optional: asImage(files.optional) },
      canOpen: !!files && !credit && !blocked && view.roles.controller && identityKey === recipient &&
        view.standing === 'current' && files.report.transfer === 'verified',
    }
  }

  async function spend(at: string, operation: string, ask: Decision, from: Surface) {
    const caller = origin(from)
    check(paired || caller === app, 'unpaired-application')
    const view = await current()
    check(!blocked && at === view.recordId && view.standing === 'current', 'refresh-required')
    const approve = confirmation(ask)
    if (credit) {
      check(operation === 'receive', 'credit-pending')
      issue.host.confirm = approve
      await credit(caller)
      credit = undefined
      return
    }
    const i = history.length
    const allowed = (i === 1 && operation === 'hold' && view.actions.hold) ||
      (i === 2 && operation === 'release' && view.actions.release.includes(at)) ||
      (i === 3 && operation === 'transfer' && view.actions.transfer) ||
      (i === 4 && operation === 'retire' && view.actions.retire)
    check(allowed, 'action-unavailable')
    check((await issue.recipient.getNetwork()).network === 'testnet' && (await issue.host.getNetwork()).network === 'testnet',
      'wrong-network')
    if (operation === 'transfer') {
      await routes.stopPrimary()
      await routes.checkClaim()
      issue.host.confirm = approve
    }
    const step = await flow.prepare(i as 1 | 2 | 3 | 4, caller)
    const { body, client, reference, sender: host, draft } = step
    const request = { requestId: body.requestId, assetId: flow.trust.assetId, originator: caller }
    try {
      const { review } = await reviewWalletAction(host, request, activeIdentity(), 'spend', draft.unsigned)
      check(review.input === at, 'wrong-predecessor')
      const permit = approvalFor(review)
      await approve(review)
      await routes.verify(records())
      // The real Permissions Manager will reconstruct and check the final
      // review again before its key is used, including provider and fee facts.
      host.confirm = permit
    } catch (error) {
      receipts.delete(body.requestId)
      await client.abortAction({ reference })
      throw error
    }
    // Past this point never clear a reservation on an ambiguous wallet
    // response. Only retry receipt against the retained signed bytes.
    blocked = true
    const { packet, proof } = await routes.spend(step)
    if (operation === 'transfer') {
      const custody = draft.custody!
      credit = async origin => { await other.receive(Transaction.fromAtomicBEEF(Utils.toArray(packet, 'hex')), custody, origin) }
    }
    try {
      await step.receive(packet)
      credit = undefined
    } finally {
      if (history.length === i + 1) {
        history[i].merklePath = proof
        blocked = false
      }
    }
  }

  async function openDocument(at: string) {
    const view = await current()
    check(!blocked && !credit && view.recordId === at, 'refresh-required')
    const { report, document } = await ownerFiles(view, delivery, true)
    check(document, 'document-' + report.access)
    // Entitlement can change while the wallet is decrypting.
    const final = await current()
    check(final.recordId === at && final.standing === 'current' && final.roles.controller, 'refresh-required')
    return { photo: asImage(document.photo), note: document.note }
  }
  return {
    read: () => run(() => read()),
    act: (at: string, op: string, ask: Decision, from = surface) => run(() => spend(at, op, ask, from)),
    document: (at: string) => run(() => openDocument(at)),
    preview: (at: string, fields: string[]) => run(async () => {
      const view = ownerView(evidence())
      check(view.recordId === at, 'refresh-required')
      return publicExcerpt(view, fields)
    }),
    recover: () => run(() => routes.replacePrimary()), close: routes.close,
    // Fixture access for tests only. The browser bridge never exports these.
    test: { flow, routes, delivery, current, counts, sender, recipient },
  }
}

// A controller's request cannot stand in for custodian consent or a managed
// exit. The last action is signed by the personal wallet with the manager off.
export async function startManaged(surface: Surface) {
  const flow = await managedDeployment(origin(surface))
  const { managerHost, controllerHost, history, provider, pins, receipts } = flow
  const run = exclusive()
  let awaitingReceipt = false
  let blocked = false
  const read = () => {
    const point = provider.current.id('hex') + ':0'
    const view = ownerView({ trust: pins, profile: generalItem, history, acceptances: receipts },
      identity(receiver), provider.live ? [{ passport: point, spendable: point, admissionComplete: true }] : [])
    return { view, blocked, next: blocked || view.standing !== 'current' ? undefined : awaitingReceipt ? 'receive' :
      [undefined, 'hold', 'release', 'exit', 'hold'][history.length] }
  }
  async function act(at: string, op: string, ask: Decision) {
    const { view, next } = read()
    check(!blocked && next === op && view.recordId === at && view.standing === 'current', 'refresh-required')
    check(controllerHost.network === 'testnet' && (!view.custody || managerHost.network === 'testnet'), 'wrong-network')
    controllerHost.confirm = confirmation(ask)
    async function receive() {
      await flow.holder.receive(provider.current, flow.personal.custody)
      awaitingReceipt = false
    }
    if (awaitingReceipt) return receive()
    if (!view.custody) {
      check(op === 'hold' && view.actions.hold && !managerHost.available, 'unsupported-action')
      await holdAfterExit(flow)
      return
    }
    check(op === 'exit' ? view.actions.exit : op === 'hold' ? view.actions.hold :
      op === 'release' && view.actions.release.includes(at), 'action-unavailable')
    const step = op === 'exit' ? await flow.exit() : await flow.prepare({
      ...instruction(history.length, at), ...(op === 'release' ? { changeReason: 'release', target: at } : { changeReason: 'hold' }),
    })
    try {
      if (op === 'exit') await step.accept()
      const { review } = await reviewWalletAction(managerHost, step.review, view.custody, 'spend', step.unsigned)
      managerHost.confirm = approvalFor(review)
      await confirmation(ask)(review)
      check(read().view.recordId === at && read().view.standing === 'current', 'refresh-required')
    } catch (error) {
      receipts.delete(step.body.requestId)
      await flow.manager.client.abortAction({ reference: step.reference })
      throw error
    }
    blocked = true
    await step.commit(false)
    blocked = false
    if (op === 'exit') {
      managerHost.available = flow.host.available = false
      awaitingReceipt = true
      await receive()
    }
  }
  return { read, act: (at: string, op: string, ask: Decision) => run(() => act(at, op, ask)), test: flow }
}

// These two earlier editions deliberately keep their own signing domains.
// Reuse the signed decision fixtures and the actual holder wallet.
export async function startInstruction(surface: Surface, task: 'correct' | 'recover') {
  const app = origin(surface)
  const flow = task === 'recover' ? await exceptionalFlow(app) : await delegatedFlow(app)
  const { provider, history, pins, receipts, recipientHost, recipient, assetId } = flow
  const run = exclusive()
  let credit: (() => Promise<unknown>) | undefined
  let done = false
  let blocked = false
  const read = () => {
    const point = provider.current.id('hex') + ':0'
    const view = ownerView({ trust: pins, profile: generalItem, history, acceptances: receipts },
      done && task === 'recover' ? recovered : identity(receiver),
      provider.live ? [{ passport: point, spendable: point, admissionComplete: true }] : [])
    return { view, blocked, next: blocked || view.standing !== 'current' ? undefined : credit ? 'receive' : done ? undefined : task }
  }
  async function act(at: string, op: string, ask: Decision) {
    const { view, next } = read()
    check(!blocked && next === op && view.recordId === at && view.standing === 'current', 'refresh-required')
    check(recipientHost.network === 'testnet', 'wrong-network')
    const confirm = confirmation(ask)
    if ('incomingHost' in flow) {
      check(flow.incomingHost.network === 'testnet', 'wrong-network')
      flow.incomingHost.confirm = confirm
    }
    if (credit) {
      await credit()
      credit = undefined
      return
    }
    const step = 'prepareRecovery' in flow ? await flow.prepareRecovery() : await flow.prepareCorrection()
    const pending = 'pending' in step ? step.pending : step
    const body = 'record' in step ? step.record.body : step.body
    try {
      if ('record' in step) await step.accept()
      const request = { requestId: body.requestId, assetId, originator: app }
      const { review } = await reviewWalletAction(recipientHost, request, identity(receiver), 'spend', pending.unsigned)
      recipientHost.confirm = approvalFor(review)
      await confirm(review)
      check(read().view.recordId === at && read().view.standing === 'current', 'refresh-required')
    } catch (error) {
      receipts.delete(body.requestId)
      await recipient.client.abortAction({ reference: pending.reference })
      throw error
    }
    const journal = sandbox()
    try {
      journal.clock.time = recipientHost.time
      const writer = 'source' in flow ? journal.open(surface, flow.source) : journal.open(surface, undefined, () => pin)
      const { key } = writer.reserve('record' in step ? step.draft() : step.draft)
      writer.observe(key, at, { a: reply(at, journal.clock.time), b: 'offline' })
      blocked = true
      await writer.sign(key, step.spend)
      publish(writer, key)
      done = true
      blocked = false
      if ('record' in step) {
        recipientHost.available = false
        credit = step.receive
        await credit()
        credit = undefined
      }
    } finally { journal.dispose() }
  }
  return { read, act: (at: string, op: string, ask: Decision) => run(() => act(at, op, ask)) }
}
