// Modified for the DPP app General Mainnet pilot.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Install the tarball into a new project, leaving the workspace and its dependencies behind. */
export function checkConsumer(archive, root, pilot = false) {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-general-consumer-'))
  const artefacts = process.env.DPP_GS1_ARTEFACTS_DIR || join(root, 'node_modules/.cache/dpp-gs1')
  const env = { ...process.env, NODE_PATH: '', DPP_GS1_ARTEFACTS_DIR: artefacts }
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, encoding: 'utf8', env })
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'general-reader-check', private: true, type: 'module' }))
    run('npm', ['install', '--ignore-scripts', '--omit=dev', '--prefer-offline', '--no-audit', '--no-fund', archive])
    const pkg = join(dir, 'node_modules/@bsv/dpp-protocol')
    assert(!lstatSync(pkg).isSymbolicLink())
    for (const path of ['test', 'experimental', 'dist/test', 'dist/experimental', 'example/holder.json',
      'example/delivery/grant.json', 'example/delivery/public/grant.json', 'example/recipient.mjs']) {
      assert(!existsSync(join(pkg, path)), path)
    }
    for (const path of ['dist/oneColor/adminMainnet.js', 'dist/oneColor/adminMainnet.d.ts',
      'dist/oneColor/adminTransfers.js', 'dist/oneColor/adminTransfers.d.ts', 'ADMIN_MAINNET.md']) {
      assert.equal(existsSync(join(pkg, path)), pilot, path)
    }
    run('node', ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      for (const name of ['@bsv/dpp-protocol', '@bsv/dpp-protocol/one-color']) {
        assert.equal((await import(name)).openAdminMainnetPilot, undefined)
      }
      const entry = '@bsv/dpp-protocol/one-color/admin-mainnet'
      const transfers = '@bsv/dpp-protocol/one-color/admin-transfers'
      if (${pilot}) {
        for (const [entry, names] of Object.entries({
          'mainnet-sample': ['checkGeneralScope', 'generalIdentity', 'generalNotice', 'isGeneralBranch', 'isPilotBranch', 'isSampleBranch', 'mainnetGeneral',
            'mainnetSample', 'readGeneralScope', 'sampleCorrection', 'validPilotCorrection', 'workspaceNotice'],
          direct: ['directStep', 'intentFrom'], 'direct-evidence': ['readDirectEvidence', 'reviewDirectBundle'],
          'wallet-policy': ['checkDirectPayload', 'checkDirectProfile', 'checkSigningAdapter', 'generalManifest', 'reviewDirectPermission'],
          'issuer-authority': ['signIssuerAuthority', 'verifyIssuerAuthority'],
          repair: ['readRepair'], sector: ['openSectorProfile'],
        })) assert.deepEqual(Object.keys(await import('@bsv/dpp-protocol/one-color/' + entry)), names)
        const transfer = await import(transfers)
        assert.deepEqual(Object.keys(transfer), ['openAdminTransfers'])
        await assert.rejects(transfer.openAdminTransfers({
          enabled: true, network: 'test', currentAdmin: async () => undefined,
        }), /admin-required/)
        const api = await import(entry)
        assert.deepEqual(Object.keys(api), ['openAdminMainnetPilot'])
        await assert.rejects(api.openAdminMainnetPilot({
          enabled: true, network: 'main', currentAdmin: async () => undefined,
        }), /admin-required/)
      } else {
        await assert.rejects(import('@bsv/dpp-protocol/one-color/mainnet-sample'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
        for (const name of ['issuer-authority', 'wallet-policy']) {
          await assert.rejects(import('@bsv/dpp-protocol/one-color/' + name), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
        }
        await assert.rejects(import(transfers), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
        await assert.rejects(import(entry), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
      }
    `])
    // Run outside the package to test normal consumer resolution of the subpath.
    cpSync(join(pkg, 'example'), join(dir, 'example'), { recursive: true })
    run('node', ['node_modules/.bin/dpp-gs1-artefacts', 'fetch'])
    for (const scenario of ['sequence', 'combined', 'interrupted', 'partial', 'imbalance', 'components', 'replacement']) {
      const report = run('node', ['example/succession.mjs', scenario])
      writeFileSync(join(dir, scenario + '.json'), report)
      if (scenario === 'sequence') {
        for (const start of ['A', 'X1']) {
          assert.equal(run('node', ['example/succession.mjs', scenario, '--from=' + start]), report)
        }
      }
    }
    const publicReport = run('node', ['example/handover.mjs'])
    assert.deepEqual(JSON.parse(run('node', ['example/handover.mjs', '--inspection'])), JSON.parse(publicReport).inspection)
    writeFileSync(join(dir, 'public-report.json'), publicReport)
    const trial = join(root, 'packages/dpp-protocol/test/oneColor')
    copyFileSync(join(trial, 'delivery/grant.json'), join(dir, 'grant.json'))
    copyFileSync(join(trial, 'recipient.mjs'), join(dir, 'recipient.mjs'))
    const recovered = run('node', ['recipient.mjs'])
    writeFileSync(join(dir, 'recipient-report.json'), recovered)
    console.log('Installed recipient delivery', JSON.parse(recovered).delivery)
    const summary = JSON.parse(run('node', ['example/bicycle.mjs']))
    console.log(summary)
    const lot = JSON.parse(run('node', ['example/lot.mjs']))
    console.log(lot)
    writeFileSync(join(dir, 'lot-report.json'), run('node', ['example/lot.mjs', '--report']))
    run('node', ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      import { readFileSync } from 'node:fs'
      import { Ajv2020 } from 'ajv/dist/2020.js'
      import * as legacy from '@bsv/dpp-protocol'
      import * as reader from '@bsv/dpp-protocol/one-color'
      import addFormats from 'ajv-formats'
      import * as portable from '@bsv/dpp-protocol/one-color/portable'
      import * as succession from '@bsv/dpp-protocol/one-color/succession'
      import * as lots from '@bsv/dpp-protocol/one-color/lot'
      assert(!('readGeneralPassport' in legacy || 'openLotProfile' in legacy))
      assert.deepEqual(Object.keys(lots), ['openLotProfile'])
      assert.deepEqual(Object.keys(reader), ['readGeneralPassport', 'verifyDirectIssueOrigin'])
      const json = path => JSON.parse(readFileSync(path, 'utf8'))
      const schema = name => json(new URL(import.meta.resolve('@bsv/dpp-protocol/one-color/' + name + '.schema.json')))
      const ajv = new Ajv2020({ strict: true })
      assert.deepEqual(Object.keys(portable), ['recoverHandover', 'verifyInspection'])
      assert(!('verifyInspection' in legacy))
      addFormats(ajv)
      assert.deepEqual(Object.keys(succession), ['allocationDigest', 'openAllocationProfile', 'reviewComponents', 'reviewGeneralReplacements'])
      assert(!('openAllocationProfile' in legacy))
      const allocation = ajv.compile(schema('allocation-report'))
      const edition = ajv.compile(schema('allocation-binding'))
      assert(edition(json('example/allocation/profiles/example-rice-lot@2/binding.json')))
      const pin = ajv.compile(schema('allocation-expectations'))
      for (const p of json('example/allocation/sequence.json').pins) assert(pin(p), JSON.stringify(pin.errors))
      const sequence = json('sequence.json'), combined = json('combined.json'), partial = json('partial.json')
      const interrupted = json('interrupted.json'), imbalance = json('imbalance.json')
      for (const r of [sequence, combined, partial, interrupted, imbalance]) assert(allocation(r), JSON.stringify(allocation.errors))
      for (const r of [sequence, combined]) {
        assert.equal(r.status, 'verified')
        assert.equal(r.availableGrams, 2700000)
        assert.equal(r.lossGrams, 300000)
        assert.equal(r.lots.filter(l => l.units === 1).length, 3)
      }
      assert.equal(partial.lots.find(l => l.passportId.endsWith('/A')).availableGrams, 400000)
      assert.equal(interrupted.reason, 'missing-issue')
      assert.equal(imbalance.reason, 'mass-imbalance')
      assert(!allocation({ ...interrupted, availableGrams: 1200000 }))
      assert(!allocation({ ...sequence, processes: [{ ...sequence.processes[0], confirmed: false }] }))
      const components = ajv.compile(schema('component-report'))
      const assembly = json('components.json')
      assert(components(assembly), JSON.stringify(components.errors))
      assert.equal(assembly.intervals.length, 2)
      assert.equal(json('replacement.json').status, 'verified')
      console.log('Installed succession checks passed')
      ajv.addSchema(schema('inspection-report'))
      const handover = ajv.compile(schema('handover-report'))
      const recipient = json('recipient-report.json')
      const retained = json('public-report.json')
      for (const r of [recipient, retained]) assert(handover(r), JSON.stringify(handover.errors))
      assert.equal(retained.inspection.outcome, 'verified')
      assert.equal(retained.delivery, 'incomplete')
      assert.equal(retained.access, 'unavailable')
      assert.equal(recipient.delivery, 'complete')
      assert(!handover({ ...recipient, requiredFiles: 'failed' }))
      assert(!handover({ ...recipient, access: 'denied' }))
      assert(!handover({ ...recipient, inspection: { ...recipient.inspection, outcome: 'unknown' } }))
      const inventory = ajv.compile(json(new URL(import.meta.resolve('@bsv/dpp-protocol/schemas/evidence-package.schema.json'))))
      assert(inventory(json('example/delivery/public/manifest.json')), JSON.stringify(inventory.errors))
      const bulk = json('example/lot.json')
      const pinsLot = ajv.compile(schema('lot-expectations'))
      assert(pinsLot(bulk.trust))
      assert(!pinsLot(json('example/model.json').trust))
      const approved = ajv.compile(schema('lot-approval'))
      assert(approved(json('example/lot-approval.json')))
      const binding = ajv.compile(schema('lot-binding'))
      assert(binding(json('example/lot/profiles/example-rice-lot@1/binding.json')))
      const lotReport = json('lot-report.json')
      const validLot = ajv.compile(schema('lot-report'))
      assert(validLot(lotReport), JSON.stringify(validLot.errors))
      assert.equal(lotReport.continuity, 'verified')
      const absentEdition = await lots.openLotProfile(json('example/lot-approval.json'), new Map())
      const missingLot = absentEdition.read(bulk.transactions, bulk.trust, bulk.acceptances, bulk.fundingTransactions)
      assert(validLot(missingLot), JSON.stringify(validLot.errors))
      assert.equal(missingLot.edition.status, 'unknown')
      assert.equal(missingLot.history.length, 0)
      const trust = json('example/trust.json')
      const publicOnly = reader.readGeneralPassport(json('example/transactions.json'), trust)
      const validPins = ajv.compile(schema('expectations'))
      assert(validPins(trust))
      const valid = ajv.compile(schema('general-report'))
      assert(valid(publicOnly))
      assert(!valid(lotReport))
      assert(!validLot(publicOnly))
      assert(!validPins(bulk.trust))
      const { transactions, trust: pins, acceptances } = json('example/correction.json')
      const corrected = reader.readGeneralPassport(transactions, pins, acceptances)
      assert(valid(corrected))
      assert.equal(corrected.history[3].correction.target, corrected.history[0].recordId)
      const decisions = json('example/findings.json')
      const reviewed = reader.readGeneralPassport(decisions.transactions, decisions.trust, decisions.acceptances)
      assert(valid(reviewed), JSON.stringify(valid.errors))
      assert.equal(reviewed.history[5].body.status, 'invalid')
      assert.equal(reviewed.history[6].body.status, 'inactive')
      assert.equal(reviewed.history[8].body.status, 'active')
      const direct = json('example/direct.json')
      assert(validPins(direct.trust))
      const { assetId, ...offer } = direct.trust
      assert.equal(reader.verifyDirectIssueOrigin(direct.transactions[0], offer, direct.confirmation), assetId)
      const received = reader.readGeneralPassport(direct.transactions, direct.trust, direct.acceptances)
      assert(valid(received), JSON.stringify(valid.errors))
      assert.equal(received.continuity, 'verified')
      assert.equal(received.checks[0].acceptance, 'verified')
      assert.equal(received.history[0].body.controller, offer.initialHolder.controller)
      const managed = json('example/managed.json')
      assert(validPins(managed.trust))
      const exited = reader.readGeneralPassport(managed.transactions, managed.trust, managed.acceptances)
      assert(valid(exited), JSON.stringify(valid.errors))
      assert.equal(exited.continuity, 'verified')
      assert.equal(exited.history[3].body.destinationScript, managed.trust.destinations[managed.trust.initialHolder.controller])
      const d = json('example/delegated.json')
      assert(validPins(d.trust), JSON.stringify(validPins.errors))
      const authorised = reader.readGeneralPassport(d.transactions, d.trust, d.acceptances, d.delegationEvidence)
      assert(valid(authorised), JSON.stringify(valid.errors))
      assert.equal(authorised.checks[3].delegation.grantDigest, authorised.history[3].body.grantDigest)
      const missing = reader.readGeneralPassport(d.transactions, d.trust, d.acceptances)
      assert(valid(missing), JSON.stringify(valid.errors))
      assert.equal(missing.continuity, 'incomplete')
      assert.equal(missing.checks.at(-1).authority, 'unverified')
      const r = json('example/exceptional-transfer.json')
      assert(validPins(r.trust), JSON.stringify(validPins.errors))
      const held = reader.readGeneralPassport(r.transactions, r.trust, r.acceptances)
      assert(valid(held), JSON.stringify(valid.errors))
      assert.deepEqual(held.history[5].holds, held.history[4].holds)
      assert.equal(held.checks[5].acceptance, 'verified')
      assert.equal(held.history[5].body.recoveryAuthority, r.trust.recoveryAuthority)
      const { recoveryAuthority, ...unknown } = r.trust
      const prefix = reader.readGeneralPassport(r.transactions, unknown, r.acceptances)
      assert(valid(prefix), JSON.stringify(valid.errors))
      assert.equal(prefix.continuity, 'incomplete')
      assert.equal(prefix.history.length, 5)
      assert.equal(prefix.checks[5].authority, 'unverified')
      assert.equal(prefix.checks[5].spent, prefix.history[4].recordId)
      const model = json('example/model.json')
      assert(validPins(model.trust))
      const design = reader.readGeneralPassport(model.transactions, model.trust, model.acceptances, undefined, model.fundingTransactions)
      assert(valid(design), JSON.stringify(valid.errors))
      assert.equal(design.continuity, 'verified')
      assert.equal(design.history[2].correction.target, design.history[0].recordId)
      assert.equal(design.history[5].body.units, 0)
      const f = json('example/funded.json')
      assert(validPins(f.trust), JSON.stringify(validPins.errors))
      const paid = reader.readGeneralPassport(f.transactions, f.trust, f.acceptances, undefined, f.fundingTransactions)
      assert(valid(paid), JSON.stringify(valid.errors))
      assert.equal(paid.continuity, 'verified')
      assert.equal(paid.checks[3].funding.inputSatoshis, 17)
      const hidden = reader.readGeneralPassport(f.transactions, f.trust, {}, undefined, f.fundingTransactions)
      assert(valid(hidden), JSON.stringify(valid.errors))
      assert.equal(hidden.continuity, 'incomplete')
      assert.deepEqual(hidden.history, paid.history)
      const absent = reader.readGeneralPassport(f.transactions, f.trust, f.acceptances)
      assert(valid(absent), JSON.stringify(valid.errors))
      assert.equal(absent.refusal, 'missing-funding-parent')
    `])
    writeFileSync(join(dir, 'consumer.mts'), `
      import { readGeneralPassport, type GeneralExpectations, type GeneralReport, type RecipientAcceptance, type DelegationEvidence }
        from '@bsv/dpp-protocol/one-color'
      import * as legacy from '@bsv/dpp-protocol'
      import { openLotProfile, type LotApproval, type LotReport, type LotExpectations } from '@bsv/dpp-protocol/one-color/lot'
      import { recoverHandover, type HandoverPolicy, type HandoverReport } from '@bsv/dpp-protocol/one-color/portable'
      import { openAllocationProfile, type AllocationReport, type AllocationView } from '@bsv/dpp-protocol/one-color/succession'
      declare const view: AllocationView
      declare const rules: LotApproval
      const result: AllocationReport = (await openAllocationProfile(rules, new Map())).review(view)
      const stock: number | undefined = result.availableGrams
      declare const policy: HandoverPolicy
      const handover: HandoverReport = (await recoverHandover(new Map(), policy, { verifiedAt: '' })).report
      const delivery: 'complete' | 'incomplete' = handover.delivery
      declare const pin: LotApproval
      declare const lot: LotExpectations
      const reader = await openLotProfile(pin, new Map<string, Uint8Array>())
      const bulk: LotReport = reader.read([], lot, {}, {})
      const status: 'verified' | 'unknown' | 'failed' = bulk.edition.status
      declare const trust: GeneralExpectations
      declare const acceptance: RecipientAcceptance
      const report: GeneralReport = readGeneralPassport(['00'], trust, { transfer: acceptance })
      const finding: 'unknown' = report.spendability
      declare const proofs: DelegationEvidence
      const delegated = readGeneralPassport(['00'], trust, {}, proofs)
      const field: '/careNote' | undefined = delegated.checks[0].delegation?.field
      const recovered = readGeneralPassport(['00'], { ...trust, recoveryAuthority: 'test' })
      const authority: string | undefined = recovered.history[0].body.recoveryAuthority
      const funded = readGeneralPassport(['00'], trust, {}, undefined, {})
      const signedBytes: number | undefined = funded.checks[0].funding?.signedBytes
      void legacy.verifyPassportEvidence
    `)
    run('tsc', ['--noEmit', '--strict', '--skipLibCheck', '--module', 'node16', '--target', 'es2022', 'consumer.mts'])
    const script = 'examples/verify-passport.mjs'
    for (const name of ['examples', 'fixtures']) mkdirSync(join(dir, name))
    copyFileSync(join(root, script), join(dir, script))
    for (const version of [1, 2]) {
      for (const name of ['chain', 'evidence']) {
        const fixture = 'fixtures/' + name + '-v' + version + '.json'
        copyFileSync(join(root, fixture), join(dir, fixture))
      }
      const result = run('node', [script, '--fixture', '--report', '--version=' + version])
      assert(result.includes('Fixture chain (record version ' + version + ')'))
      console.log(result.split('\n')[0])
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
