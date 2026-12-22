// One passport, explicit BRC-207 action approvals and no broadcast method.
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { Transaction, UnlockingScript, WalletClient } from '@bsv/sdk'
import { specOpBasketPrefixOutputs, WalletPermissionsManager } from '@bsv/wallet-toolbox-client'
import { assetBasket, ColorPlan, createColorModule } from '@bsv/color-permission-module'
import { requireThat as check, uri, verifyInput } from '../wire.mjs'
import { versions } from './proposal.mjs'
import { signPayments } from './payments.mjs'

export const origin = 'holder.example'
const hex = bytes => Buffer.from(bytes).toString('hex')
const packet = raw => [...Buffer.from(raw, 'hex')]

export function vault(path, keys, identity, provider) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS checkpoint(id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS module(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS portfolio(id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decisions(slot TEXT PRIMARY KEY, digest TEXT NOT NULL, signature TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sent(point TEXT PRIMARY KEY, packet TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS unit(id INTEGER PRIMARY KEY CHECK(id=1), point TEXT UNIQUE NOT NULL,
      receipt TEXT NOT NULL, metadata TEXT NOT NULL, reference TEXT, outgoing TEXT);
    INSERT OR IGNORE INTO sent(point, packet) SELECT point, outgoing FROM unit WHERE outgoing IS NOT NULL;`)
  const get = () => db.prepare('SELECT * FROM unit').get()
  const store = {
    get: async key => db.prepare('SELECT value FROM module WHERE key=?').get(key)?.value,
    set: async (key, value) => { db.prepare('INSERT OR REPLACE INTO module VALUES(?,?)').run(key, value) },
    delete: async key => { db.prepare('DELETE FROM module WHERE key=?').run(key) },
    keys: async prefix => db.prepare('SELECT key FROM module').all().map(row => row.key).filter(k => k.startsWith(prefix)),
  }
  // One invocation at a time. Only the selected profile can arm a single
  // receipt or signature. No direct request can select the colour key.
  let session
  const counters = { receipts: 0, signatures: 0 }
  const backend = {
    getNetwork: async () => ({ network: 'testnet' }),
    waitForAuthentication: async () => ({ authenticated: true }),
    getPublicKey: args => keys.getPublicKey(args),
    encrypt: args => keys.encrypt(args),
    decrypt: args => keys.decrypt(args),
    async createSignature(args) {
      check(session?.armed && !session.signed && session.operation === 'send', 'unapproved-key')
      session.armed = false
      const result = await keys.createSignature(args)
      session.signed = true
      counters.signatures++
      return result
    },
    async internalizeAction({ tx, outputs }) {
      const current = Transaction.fromAtomicBEEF(tx)
      check(session?.armed && session.operation === 'receive' && outputs.length === 1 &&
        outputs[0].outputIndex === 0 && current.toHex() === session.raw, 'unapproved-receipt')
      session.armed = false
      const metadata = outputs[0].insertionRemittance
      check(metadata.basket === session.basket, 'wrong-basket')
      const params = [current.id('hex') + '.0', hex(tx), JSON.stringify(metadata)]
      const previous = get()
      if (previous) {
        check(previous.outgoing && Transaction.fromAtomicBEEF(packet(previous.outgoing)).toHex() === current.toHex() &&
          session.last.body.op === 'UPDATE', 'duplicate-credit')
        check(db.prepare('UPDATE unit SET point=?, receipt=?, metadata=?, outgoing=NULL WHERE id=1 AND outgoing=?')
          .run(...params, previous.outgoing).changes === 1, 'lost-receipt')
      } else db.prepare('INSERT INTO unit(id, point, receipt, metadata) VALUES(1,?,?,?)').run(...params)
      counters.receipts++
      return { accepted: true }
    },
    async listOutputs({ basket, tags: prefixes }) {
      const row = get()
      const inventory = basket === specOpBasketPrefixOutputs && prefixes?.length === 1 && prefixes[0] === 'p color'
      if (!row || row.outgoing || (!inventory && JSON.parse(row.metadata).basket !== basket)) return { totalOutputs: 0, outputs: [] }
      const tx = Transaction.fromAtomicBEEF(packet(row.receipt))
      const { customInstructions, tags } = JSON.parse(row.metadata)
      return { totalOutputs: 1, BEEF: tx.toBEEF(), outputs: [{
        outpoint: row.point, spendable: !row.reference, satoshis: tx.outputs[0].satoshis,
        lockingScript: tx.outputs[0].lockingScript.toHex(), customInstructions, tags,
      }] }
    },
    async createAction(args) {
      const row = get()
      check(session?.operation === 'send' && session.planned && row && !row.reference && !row.outgoing &&
        args.options?.noSend && !args.options.randomizeOutputs && args.options.signAndProcess === false &&
        args.inputs?.length === 1 && args.inputs[0].outpoint === row.point &&
        args.outputs?.length === 1 && args.outputs[0].lockingScript === session.output.lockingScript &&
        args.outputs[0].satoshis === session.output.satoshis, 'protected-input')
      const tx = Transaction.fromHex(session.unsigned)
      tx.inputs[0].sourceTransaction = Transaction.fromAtomicBEEF(packet(row.receipt))
      session.coins.forEach(({ parent }, i) => { tx.inputs[i + 1].sourceTransaction = parent })
      const reference = randomBytes(24).toString('base64')
      const beef = tx.toAtomicBEEF()
      check(db.prepare('UPDATE unit SET reference=? WHERE point=? AND reference IS NULL AND outgoing IS NULL')
        .run(reference, row.point).changes === 1, 'wallet-busy')
      return { signableTransaction: { reference, tx: beef } }
    },
    async abortAction({ reference }) {
      const result = db.prepare('UPDATE unit SET reference=NULL WHERE reference=? AND outgoing IS NULL').run(reference)
      return { aborted: result.changes === 1 }
    },
    async signAction({ reference, options, spends }) {
      const row = get()
      check(session?.signed && options?.noSend && !options.sendWith?.length && !row.outgoing &&
        row.reference === reference && Object.keys(spends).length === 1 && spends[0], 'unapproved-spend')
      const parent = Transaction.fromAtomicBEEF(packet(row.receipt))
      const tx = Transaction.fromHex(session.unsigned)
      const source = parent.outputs[0]
      // Construct a new transaction so that no cached unsigned bytes or id
      // can survive the insertion of the module's unlocking script.
      const signed = new Transaction(tx.version, [{ ...tx.inputs[0], sourceTransaction: parent,
        unlockingScript: UnlockingScript.fromHex(spends[0].unlockingScript) }, ...tx.inputs.slice(1)], tx.outputs, tx.lockTime)
      await signPayments(signed, session.coins, keys)
      verifyInput(signed, 0, { outpoint: parent.id('hex') + ':0', satoshis: source.satoshis,
        lockingScript: source.lockingScript.toHex() })
      await session.verify(signed)
      const result = signed.toAtomicBEEF()
      // One durable transition. A lost reply can only release the saved bytes.
      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare('INSERT INTO sent(point, packet) VALUES(?,?)').run(row.point, hex(result))
        check(db.prepare('UPDATE unit SET outgoing=?, reference=NULL WHERE reference=? AND outgoing IS NULL')
          .run(hex(result), reference).changes === 1, 'lost-reservation')
        db.exec('COMMIT')
      } catch (error) { db.exec('ROLLBACK'); throw error }
      return { txid: signed.id('hex'), tx: result }
    },
  }

  function context(ctx) {
    check(session && ctx.originator === origin && ctx.assetId === session.asset &&
      ctx.identityKey === identity && ctx.declarationTx.toHex() === session.issue, 'untrusted-context')
  }
  const handler = {
    id: uri, versions, operations: ['transfer', 'burn'], sendPolicy: 'plain-nosend',
    checkDescriptor(descriptor, req) {
      check(req.size === 1 && req.has(uri) && descriptor.params === null && versions.includes(descriptor.version),
        'unsupported-requirements')
    },
    checkExt(value) {
      // The complete record and signatures are checked against the actual
      // script bytes in the independent reader and transaction review.
      const read = (object, name) => object instanceof Map ? object.get(name) : object?.[name]
      const body = read(value, 'body')
      check(versions.some(v => read(body, 'format') === 'dpp-1color@' + v) && read(body, 'network') === 'test' &&
        read(body, 'profileUri') === uri && read(value, 'actorSignature') && read(value, 'publisherSignature'),
      'no-passport')
    },
    async admitReceipt(ctx, receipt) {
      context(ctx)
      check(session.operation === 'receive' && !session.armed && receipt.outputIndex === 0 &&
        receipt.tx.toHex() === session.raw && receipt.assetId === session.asset, 'wrong-receipt')
      await session.authorise()
      session.armed = true
      return { credit: 'settled' }
    },
    async checkPlanData(ctx, leaf, view) {
      context(ctx)
      const input = view.inputs[0]
      check(session.operation === 'send' && leaf === session.requestId, 'wrong-operation')
      check(view.inputs.length === 1 && input.inputIndex === 0 && input.role === 'value' &&
        input.amount === 1n && input.custody && input.outpoint === get()?.point, 'wrong-input')
      check(session.burn ? view.outputs.length === 0 : view.outputs.length === 1 &&
        view.outputs[0].outputIndex === 0 && !!view.outputs[0].custody === !!session.retained &&
        view.outputs[0].role === 'value' && view.outputs[0].amount === 1n, 'wrong-output')
      if (!view.tx) { session.planned = true; return }
      check(session.planned && view.tx.toHex() === session.unsigned &&
        view.tx.inputs[0].sourceTransaction?.toHex() === session.raw && session.coins.every(({ parent }, i) =>
          view.tx.inputs[i + 1].sourceTransaction?.toHex() === parent.toHex()), 'wrong-layout')
      session.checked = true
    },
  }
  const color = createColorModule({
    wallet: backend, provider, store, profiles: { [uri]: handler },
    async requestTokenAccess(app, message) {
      const info = JSON.parse(message)
      const sig = info.signatures?.[0]
      check(session?.checked && !session.signed && app === origin && info.type === 'color_send' &&
        info.assets?.length === 1 && info.assets[0].assetId === session.asset && info.signatures.length === 1 &&
        sig.inputIndex === 0 && sig.outpoint === get().point && sig.sighashType === 0x41, 'wrong-consent')
      session.checked = false
      await session.authorise()
      session.armed = true
      return true
    },
  })
  const manager = new WalletPermissionsManager(backend, 'admin.holder.example', {
    permissionModules: { color }, seekSpendingPermissions: false, encryptWalletMetadata: true,
  })
  const client = new WalletClient(manager, origin)
  async function run(details, callback) {
    check(!session, 'wallet-busy')
    session = details
    try {
      await client.waitForAuthentication({})
      check((await client.getNetwork({})).network === 'testnet', 'wrong-network')
      return await callback()
    } finally { session = undefined }
  }
  async function receive(ctx, source, custody) {
    check(!get() || get().outgoing && ctx.last.body.op === 'UPDATE', 'duplicate-credit')
    const basket = assetBasket(ctx.asset, 'value')
    return run({ ...ctx, operation: 'receive', basket }, async () => {
      const result = await client.internalizeAction({ tx: source.toAtomicBEEF(), description: 'Receive passport',
        outputs: [{ outputIndex: 0, protocol: 'basket insertion', insertionRemittance: {
          basket, customInstructions: JSON.stringify({ version: 1, ...custody }),
        } }] })
      check(result.accepted && get()?.point === source.id('hex') + '.0', 'no-credit')
    })
  }
  async function send(ctx) {
    const { asset, requestId, unsigned } = ctx
    const row = get()
    check(row && !row.reference && !row.outgoing, 'no-free-unit')
    const parent = Transaction.fromAtomicBEEF(packet(row.receipt))
    check(parent.toHex() === ctx.raw, 'wrong-source')
    const out = Transaction.fromHex(unsigned).outputs[0]
    const output = { lockingScript: out.lockingScript.toHex(), satoshis: out.satoshis, outputDescription: 'Transfer passport' }
    const labels = ColorPlan.toLabels({ version: 1, assets: [asset],
      ownedOutputs: ctx.retained ? [{ ...ctx.retained, outputIndex: 0 }] : [],
      operations: [{ assetId: asset, operation: ctx.burn ? 'burn' : 'transfer' }], inputPositions: [], changePositions: [], sighashTypes: [],
      profileData: { [uri]: { [asset]: requestId } } })
    return run({ ...ctx, output, operation: 'send' }, async () => {
      const created = await client.createAction({
        description: 'Transfer passport', inputs: [{ outpoint: row.point, unlockingScriptLength: 108, inputDescription: 'Passport' }],
        inputBEEF: parent.toBEEF(), outputs: [output], labels,
        options: { randomizeOutputs: false, noSend: true, signAndProcess: false },
      })
      const { reference } = created.signableTransaction
      try {
        const result = await client.signAction({ reference, spends: {}, options: { noSend: true } })
        check(hex(result.tx) === get().outgoing, 'wrong-wallet-result')
        return hex(result.tx)
      } catch (e) {
        if (!session.signed && get()?.reference === reference) await client.abortAction({ reference })
        throw e
      }
    })
  }
  return {
    receive, send,
    snapshot: () => JSON.parse(db.prepare('SELECT state FROM portfolio WHERE id=1').get()?.state ?? 'null'),
    checkpoint(state) {
      db.prepare('INSERT OR REPLACE INTO portfolio VALUES(1,?)').run(JSON.stringify(state))
    },
    async decide(slot, digest, sign) {
      const row = db.prepare('SELECT * FROM decisions WHERE slot=?').get(slot)
      if (row) {
        check(row.digest === digest, 'conflicting-decision')
        return row.signature
      }
      const signature = await sign()
      db.prepare('INSERT INTO decisions VALUES(?,?,?)').run(slot, digest, signature)
      return signature
    },
    async issue(point, sign) {
      const id = point.replace(':', '.')
      check(!get() && !db.prepare('SELECT point FROM sent WHERE point=?').get(id), 'already-funded')
      return run({ operation: 'issue' }, async () => {
        const result = await sign()
        db.prepare('INSERT INTO sent VALUES(?,?)').run(id, result)
        return result
      })
    },
    saved: () => JSON.parse(db.prepare('SELECT state FROM checkpoint WHERE id=1').get()?.state ?? 'null'),
    save(state) {
      db.prepare('INSERT OR REPLACE INTO checkpoint(id, state) VALUES(1,?)').run(JSON.stringify(state))
    },
    retry(point) {
      const row = db.prepare('SELECT packet FROM sent WHERE point=?').get(point.replace(':', '.'))
      check(row, 'no-signed-result')
      return row.packet
    },
    status() {
      const row = get()
      return { ...counters, point: row?.point, stored: Boolean(row), reserved: !!row?.reference, spent: !!row?.outgoing }
    },
  }
}
