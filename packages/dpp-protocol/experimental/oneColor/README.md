# Read a General passport from signed 1Color transactions

The original source-only experiment follows one fictional bicycle, model `CITY-01`, serial `BIKE-01`. The holder receives a single fixed-supply unit. The signed product history can still be read after the last spend. The trial leaves the published package exports, record versions 1 and 2 and production issuance unchanged.

## Try the owner view

The [local wallet trial](../../../../examples/one-color/wallet/README.md) opens a personal passport, a managed exit, a delegated correction and a restricted recovery. It checks the same signed evidence and actions in web, desktop and touch layouts. The paired run also exercises requests made from a stale view.

## Funded model and external lot

Run `npm run test -w @bsv/dpp-protocol -- test/oneColor/model.test.ts test/oneColor/lot.test.ts` for the [General model](../../oneColor/README.md#follow-a-general-model) and [fictional lot](../../oneColor/README.md#verify-a-fictional-external-lot). Both rebuild signed histories from two simulated wallet origins using the same fee inputs, review, journal and recovery code as the funded item. Each prompt includes the selected subject, profile edition and digest.

The General adapter chooses item or model from the independent expectations. The external example opens a separate offline bundle and supplies its checked adapter to issuance, review, the writer and confirmation. A missing or unusable edition prevents signing. Signed alternatives test identity changes, private fields, altered product values and replacement reservations. The trials use disposable test keys and simulated network responses.

## Independent inspection and delivery

After `npm run build`, run `npm test -w @bsv/dpp-protocol -- test/oneColor/inspection.test.ts test/oneColor/photos.test.ts test/oneColor/handover.test.ts`. Test set-up provisions the pinned GS1 files in the shared test cache if needed. Set `DPP_GS1_ARTEFACTS_DIR` to supply a trusted local folder.

The [inspection](../../test/oneColor/inspection.ts) uses an appointed observer, a separate anchor service and ordinary test funding. The observer signs the EPCIS event and a digest of its state-specific source. The [handover](handover.ts) checks the public contents before requesting an inventory signature. Another keeper encrypts the workshop note and photograph for the recipient. The reader checks the signed permit and asks for a current entitlement decision on each opening.

The [image tests](../../test/oneColor/photos.test.ts) compare an embedded file transaction with independent copies discovered through the SDK storage downloader. They use simulated lookup and download responses. Neither route sends transactions. The delivery example keeps the actual public bytes and can recover without discovery. All images are demonstration assets. A public sample stands in for the restricted photograph.

Run `npm run check:1color -w @bsv/dpp-protocol` to install the [readers](../../oneColor/README.md#verify-an-independent-inspection) and repeat the public and recipient checks in a temporary project. Only the test supplies the grant and disposable recipient wallet. The synthetic proofs exercise verification against local roots. They provide no evidence of settlement on a live network.

## Run from the repository root

For verification in a separate project, run `npm run check:1color -w @bsv/dpp-protocol`.
The [local reader package](../../oneColor/README.md) shares the [branch verifier](../../oneColor/reader.ts)
and [General adapter](../../oneColor/general.ts) with these trials. Wallet actions, disclosure and joint
replacement checks stay in the experiments below.

Use the Node version in `.nvmrc` with the workspace dependencies installed. The first command also reads the recipient's separate test decision. The second reads just the public history and the expected facts. Both print a JSON report and work without a wallet, database, index or network connection.

```sh
npm run --silent example:1color -w @bsv/dpp-protocol
npm run --silent example:1color -w @bsv/dpp-protocol -- --public
npm run test -w @bsv/dpp-protocol -- test/oneColor
```

All identities, funding and permissions are simulated. The signatures and transaction references are computed from the actual example bytes. Every test key is public. Never fund these keys.

| Operation | Verified effect in the example | Position | Recorded status |
| --- | --- | --- | --- |
| ISSUE | Create one unit for the first controller | 0 | active |
| UPDATE | Restrict transfer and retirement | 1 | inactive |
| UPDATE | Release that exact hold | 0 | active |
| TRANSFER | Change controller and spending key | 1 | active |
| RETIRE | Consume the unit and keep a separately signed receipt | 1 | archived |

`continuity` describes only the supplied branch. It is `verified` with all required proofs, `incomplete` without the private decision, or `broken` on a failed check. The history retains the accepted public records up to the failure. `checks[].spent` identifies a source spent **by the supplied transaction** after local script verification. A competing branch could spend the same source. Both current spendability and settlement stay `unknown`, including for the retirement. A recorded status alone cannot establish finality.

## Authorised corrections

The [correction example](../../test/oneColor/correction.ts) uses a separate fictional bicycle, BIKE-06. Its deployment selects `dpp-1color@2` and required processor version 2. The original deployment retains version 1 throughout. A replacement approval cannot change the processing version. Both use the same General product schema and BRC-162 token format.

1. The [issuer helper](issuerUpdate.ts) replays a complete branch with a fixed publisher and a pinned current input. It builds an `UPDATE` from the latest state, correcting only the public General care instructions. It checks the target, request, fee, time and issuer identity before requesting the data signature. The publisher countersigns the same body and actor signature.
2. The [writer](writer.ts) and [wallet](walletReview.ts) check the proposed spend. The holder must choose `correct` after reviewing the issuer, target, actual input, old and new values and fee. A hold on transfer and retirement survives. Releasing it needs its own approval.
3. The [reader](../../oneColor/README.md#replay-an-authorised-correction) derives the change on replay. The tests exercise both application origins and independently signed alternatives, including a holder attempting to edit the product and an issuer changing a second field.

Run `npm run test -w @bsv/dpp-protocol -- test/oneColor/correction.test.ts` from the root to rebuild and compare the signed example. The data signatures, permission checks and spends run locally with simulated funding, provider responses and human decisions. No delegation, change of protected evidence or production issuance is included.

## Formal invalidation and review

The [BIKE-07 example](../../test/oneColor/findings.test.ts) uses a separate version 3 deployment. Run `npm run test -w @bsv/dpp-protocol -- test/oneColor/findings.test.ts` from the root. Both simulated application origins rebuild the same [nine records](../../oneColor/README.md#replay-a-formal-invalidation-and-review).

The [issuer helper](issuerUpdate.ts) checks the verified branch, current input, terms and identity before signing. The [lifecycle rules](../../oneColor/lifecycle.ts) derive the required actor, open findings and holds. The wallet distinguishes `invalidate`, `reverse-invalidation` and `release-review` from an ordinary `release`. Review the grounds, target, resulting status and outstanding counts before signing. The publisher still countersigns and the holder still controls the spending key.

This General trial recognises two pairs of grounds. An absent policy gives no power to issue findings. A policy can forbid reversal of a particular finding. The last reversal always adds a review hold, even if a voluntary hold already restricts transfer. The [overlay exercise](../../../dpp-overlay/experimental/oneColor/README.md#which-facts-can-the-reader-establish) follows both releases.

## Direct issuance

The [BIKE-08 example](../../test/oneColor/direct.test.ts) has its own version 4 deployment. Run `npm run test -w @bsv/dpp-protocol -- test/oneColor/direct.test.ts` and replay the [installed reader example](../../oneColor/README.md#verify-direct-issuance-to-a-different-holder).

1. Obtain the authenticated first holder and `ISSUE` destination independently. The [issuer helper](directIssue.ts) signs the General record. The publisher countersigns. The issuer fixes the funding input, outputs, fee and change. The future asset ID is absent from the proposed record.
2. [The recipient wallet](walletReview.ts) derives its receiving lock and asks for `accept-issue`. The signed decision commits to the exact layout and evidence. A later change to the actual fee requires fresh acceptance even within the issuer's limit.
3. The [writer](writer.ts) requires the private decision before reserving the layout. The issuer wallet checks the holder's lock using the counterparty derivation, checks the receipt and asks for `fund-direct-issue`. It repeats the checks before signing. A self-controlled issue still uses `fund-issue` without a recipient.
4. Use the journal's verified result to confirm the final origin. The recipient checks that confirmation against the trusted issuer and its own offer. The receiving wallet checks the signed spend, receipt and current output before a separate `receive` approval. Retain the funding transaction, custody instructions and private evidence for recovery.
5. The first holder can spend the unit without an intermediate transfer by the issuer. The [recovery example](../../../dpp-overlay/experimental/oneColor/README.md#portable-wallet-recovery) exercises the change from the deployment key to a destination derived with the final asset ID.

The exercise uses simulated wallet prompts and a separate funding adapter. The public reader cannot establish whether the funding wallet waited for consent. A spend made outside these participating wallets may leave acceptance unverified. Acceptance grants no access to restricted files.

## Managed custody and exit

Run `npm run test -w @bsv/dpp-protocol -- test/oneColor/managed.test.ts` to repeat the [BIKE-09 handover](../../test/oneColor/managed.ts) from both simulated origins. The [version 5 reader](../../oneColor/README.md#verify-managed-custody-and-exit) describes the roles and public fields.

1. Pin the controller, appointed custodian and deployment destination independently. The issuer uses `signManagedIssue`. The custodian derives the lock, accepts the issue and keeps its own `ISSUE` instructions. The issuer verifies the acceptance before funding. The origin confirmation covers the signed deployment.
2. The [controller](issuerUpdate.ts) uses `signManagedInstruction` for a voluntary hold, a targeted release or a single exit. The actor signs the predecessor, request, time window, fee, destination and product commitments. The publisher countersigns. The custodian's wallet independently verifies the history and authority before each spend.
3. The personal wallet checks the named sender and derives the receiving lock using the asset ID. It approves `accept-exit` over the final layout. The custodian approves `exit-custody` after checking the private decision. Generic transfer approval cannot release the unit. The personal wallet checks the completed spend before `receive-exit`.
4. The holder retains both receipts and the new custody instructions. After exit the holder can update or transfer the same unit without contacting the custodian. A fresh wallet still needs its own identity, independent trust settings, public history and current output evidence.

This example assumes an authorised custodian at issue and a controller able to sign instructions. It does not demonstrate a walletless customer's personal consent, a delegated mandate or a recovery path if the custodian disappears before exit. A custodian with the spending key can still spend outside a participating wallet and break passport continuity.

## Delegated authority and revocation

Run `npm test -w @bsv/dpp-protocol -- test/oneColor/delegation.test.ts` to reproduce the [BIKE-10 journey](../../test/oneColor/delegation.ts) from the simulated web app and wallet. The [reader guide](../../oneColor/README.md#verify-delegated-corrections-and-revocation) describes the signed statements and the fourth reader argument.

1. Select processor 6 at issue. Use `signDelegableIssue` for an offer to another holder. The [issuer](delegation.ts) uses `appointCareDelegate` for one signer and a fixed period under the current controller. A distinct issuer status statement names the grant and either gives an effective withdrawal time or reports no withdrawal. The trusted host advances its retained status with `advanceStatus`. A withdrawal is final for that grant. Reappointment needs a fresh grant and fresh approval.
2. The [delegate](issuerUpdate.ts) uses `signDelegatedCorrection` to approve a change to `/careNote`. Supply the wallet host's clock and independent authority source. The publisher countersigns the exact body. The spending wallet displays the principal, delegate, grant, time limits, witness, status and before and after text. It requires `delegated-correction` approval and repeats the checks after the prompt.
3. Give the [writer](writer.ts) its own live authority source. It rechecks before reservation, signing and each network submission, including after restart. The example requires a status less than two minutes old. A missing, future, stale or conflicting response blocks new action. An uncertain signing result still requires reconciliation against the original layout. Never ask the wallet for a second signature to resolve it.
4. Preserve the signed grant, issuer status and independent execution observation for historical verification. A trusted observer must see both the approval and the resulting signed spend. A transaction timestamp cannot provide that evidence. The example simulates the observer, issuer status service and clock. It does not establish network inclusion, discover withheld status updates or prevent a key holder spending elsewhere.

## Exceptional transfer under existing holds

Run `npm test -w @bsv/dpp-protocol -- test/oneColor/exceptionalTransfer.test.ts` to reproduce the [BIKE-11 handover](../../test/oneColor/exceptionalTransfer.ts). See the [record format and example](../../oneColor/README.md#verify-an-exceptional-transfer) for the independent checks. Version 7 opts in at deployment. The earlier processors retain their rules.

1. Configure the passport's trusted recovery authority independently. The [controller and authority](exceptionalTransfer.ts) each reconstruct the transfer from their verified history, destination and exact open hold IDs. Use `signRecoveryInstruction` and then `approveRecoveryTransfer`. The publisher binds both signatures. A care appointment and an ordinary publisher signature cannot authorise this action.
2. The receiving wallet derives the destination from the current controller and approves `accept-recovery`. The sender requires the signed receipt and a distinct `transfer-recovery` approval. The receiving wallet verifies the completed spend and requires `receive-recovery`. Each prompt identifies the authority and every hold with its release key. The wallet repeats its checks after the prompt.
3. Supply the [writer](writer.ts) with a trusted function returning the currently authorised recovery key. The writer checks it and the request window before reservation, signing and network submission. Changing or removing the key blocks submission after restart. Preserve a signed result for reconciliation.
4. The issuer can authorise a review release. The original holder uses `signInheritedRelease` for the voluntary hold. The current wallet reviews `release-inherited-hold` and still controls the spend. Unavailability of the required signer leaves that hold in force.

## Wallet funding, review and recovery

Run `npm run test -w @bsv/dpp-protocol -- test/oneColor/funded.test.ts`. The [version 8 example](../../oneColor/README.md#verify-wallet-funding-and-change) exercises direct issue, hold, release, transfer and retirement from both trial origins. The [funding adapter](funding.ts) takes coins selected by the wallet. The wallet independently pins its change key, agreed fee rate and complete unsigned transaction. The reader verifies the actual referenced outputs and checks each signature with the SDK.

The actor and publisher sign the record and its fee ceiling before the record is placed in the output. The recipient then signs the ordered layout for a direct issue or transfer. Before releasing any spend, the [wallet handler](walletModule.ts) checks the actual wallet inputs and outputs against the reservation. A change during the prompt or a withdrawn approval stops the action. The holder and fee inputs use `SIGHASH_ALL | FORKID` and the wallet returns the result with `noSend`.

The [writer](writer.ts) reserves all inputs together across requests sharing its journal. Cancellation before signing frees them. A lost signing reply leaves all of them reserved. Recover the original AtomicBEEF and verify the signed result against the reviewed bytes. Preserve the wallet's BEEF version on replay. Only the owning worker may submit the transaction or retry delivery of those same bytes. The tests simulate delivery and make no public submission.

## Reproduce the checks

The [test inputs](../../test/oneColor) are separate so a reader can omit private material.

- [trust.json](../../test/oneColor/trust.json) stands in for independent knowledge of the funding output, expected deployment, passport and item, authorised public identities, spending destinations and fee ceiling. Supply these from a trusted source. A bundle provided entirely by the claimant cannot establish its own origin or authority.
- [transactions.json](../../test/oneColor/transactions.json) holds five ordered, serialised transactions, one branch only. Derive each transaction ID from the bytes. A record ID is the transaction ID in display order followed by `:` and the output index. The asset ID uses the deployment ID followed by `_0`.
- [acceptance.json](../../test/oneColor/acceptance.json) holds the private transfer decision for request `bike-3`. The public history alone cannot prove acceptance.
- [holder.json](../../test/oneColor/holder.json) holds fictional encrypted provenance and a separately wrapped key. Neither is required by the reader. The disclosure test checks the ciphertext commitment, opens the key through the recipient's test wallet and checks the restricted schema. A different test wallet cannot open that copy. This demonstrates a separate grant. Possession of the token cannot recover missing ciphertext or keys.
- [branches.json](../../test/oneColor/branches.json) supplies mutually exclusive alternatives. Replace the second transaction with `tokenOnly` or `differentItem` and stop there. Both preserve one unit. Expect `missing-record` or `wrong-subject` and retain the signed issue. Replace only the fifth transaction with `accidentalBurn` to see `unexpected-spend`. The last verified record stays active.
- [The inspection test](../../../dpp-credentials/test/oneColor-inspection.test.ts) signs and checks a separate observation against the bicycle and passport. It uses the credentials workspace's pinned event schemas and simulated observer policy. It grants no control and cannot release the hold.

## Authorised replacement of one item passport

The second example uses a different bicycle, `CITY-01/BIKE-03`. An independently authorised issuer replaces its passport. The physical item keeps its identity. Each passport has its own identifier, issuer, funding input, one-unit asset and history. Replacement is a test policy here. General goods do not automatically need a new passport on sale or repair.

```sh
npm run --silent example:1color -w @bsv/dpp-protocol -- --replacement --pending
npm run --silent example:1color -w @bsv/dpp-protocol -- --replacement
```

The [independent expectations](../../test/oneColor/replacement-trust.json) and [signed evidence](../../test/oneColor/replacement-evidence.json) are separate files. To replay the interruption, omit only the last source transaction. The source then records `inactive`, the new issue records `active`, and the joint finding remains `incomplete` with reason `missing-closure`. Restore the receipt to verify the link. The source then records `archived`. Both reports leave settlement and spendability unknown.

### Signed relationship

1. Start with a verified active source and an explicit mandate for the next issuer. The plan names the network, process, approval window, exact source record and digest, item, profile, public and protected commitments, source disposition and one intended result at position zero. It binds the intended issuer, publisher, destination and funding input. The new deployment ID is unknown at this point.
2. Both issuers sign the same plan. For each role `source` and `issuer`, use the data signing rules below with `F("dpp-1color@1/replacement-" + role, C(plan))` and key ID `role + " " + processId`. The approval map contains the plan, `sourceSignature` and `issuerSignature` as lower-case DER hex. Each affected event carries an approval reference with representation `dpp-replacement@1` and digest `hex(H(C(approval)))`.
3. The source controller reserves its current output with an `UPDATE`, reason `hold`, scope `replacement`. A regular release, transfer, unrelated retirement or second hold cannot clear it. This declaration governs the passport. A wallet can still spend outside the protocol.
4. The new issuer deploys one unit in a separate `ISSUE`, reason `succession`. The signed source reference names the old passport, its genesis and the held output. The new passport carries forward the same product and protected commitment. A signed issue alone leaves replacement unresolved.
5. The source issuer separately authorises `RETIRE`, reason `succession`. Its transaction spends that exact hold. The signed successor reference identifies the actual new passport and its deployment. A target reference clears only the reservation. Genesis and record IDs are outpoints, including `:0` for either deployment. The [event codec](links.ts) fixes the order and shape of the references.
6. [Review both histories](succession.ts) with all available competing observations. Verify the two approvals, timing, reciprocal references, spending signatures and explicit closure. An identical replay adds no conflict. Distinct spends or incompatible uses of the same passport, source, process or result position block the affected histories. A later receipt cannot authorise an earlier dependent transfer. A standalone reader retains the dependency even on subsequent records.

[The actor signing check](signReplacement.ts) replays the supplied evidence before requesting a signature for issuance, closure or onward transfer. It builds the proposed record from those histories. For a proposed issue, the new asset ID must still be empty. Once issued, use the independently established deployment ID. If another supplied copy already records the action, recover its bytes. The check covers the actor's data signature only. The publisher, recipient and spending wallet must still check their respective effects.

This demonstration assumes one exclusive replacement, one unchanged General item, one result and explicit source retirement. It cannot discover omitted spends, prove the time independently, serialise concurrent wallets, recover undisclosed documents or establish network finality. Further ancestry, partial allocations, splits and merges require separate evidence. A placeholder protected commitment carries no disclosure claim in this example.

## Extended succession and interruption

The [installed examples](../../oneColor/README.md#follow-a-replacement-component-or-transformation) cover component intervals, exclusive allocation and the earlier General replacement. Run the signing and recovery exercises from the repository root.

```sh
npm test -w @bsv/dpp-protocol -- test/oneColor/succession.test.ts test/oneColor/components.test.ts test/oneColor/allocation.test.ts test/oneColor/rice.test.ts
```

Use [signLotAction](allocation.ts) with the wallet's current evidence. The [joint reader](../../oneColor/allocation.ts) checks the proposal against the observed histories before the actor signs. The funding wallet checks the reserved layout and evidence again on confirmation. A lone active result stays unavailable until the process is complete. The writer checks the current evidence before signing and before network hand-off.

For the fictional mill, keep independent passport expectations outside the private SQLite journal. Use `retainAllocation` for the complete signed approval and later the result receipt. The journal retains signed attempts, tickets and route answers. `lotEvidence` reconstructs the admitted histories and signed documents. A dispute on an earlier input stops that branch even if a later draft included its bytes.

On reopening, `resumeAllocation` gives priority to unresolved requests. Reconcile those exact bytes and tickets first. The other steps identify outstanding holds, issues, confirmation or source decisions. Retain all signed source decisions before submitting any closure. Never repeat a wallet call or release a hold merely because a response timed out. A permanent interruption with unresolved effects needs separate authorised reconciliation.

For [recovery across two sites](../../../dpp-overlay/experimental/oneColor/README.md#recover-linked-rice-lots), the mill follows signed plans in both directions through intermediate lots. A disputed current tip, unresolved competing spend or unanswered submission suspends linked actions. The optional `suspended` list in `lotEvidence()` is private journal state. Keep it with the signing host. It can withhold permission and cannot establish an allocation or add grams. Signed documents and wallet results remain available for recovery.

The protocol tests use disposable keys, scripted wallet hosts and simulated network and admission responses. The overlay tests add separate HTTP services and journal restarts. Independently administered writers, live proofs and administrative corrections remain outside this trial.

### Recover a mill after losing its working journal

The optional [MillJournal](millJournal.ts) keeps a private copy of each SQLite change and a separate, trusted SQLite witness. Use Node 22.23.4 as tested. The host must support SQLite sessions, disk files and rollback journals. Keep the working file, witness and archive in private locations. The archive includes wallet instructions, transactions and decisions. The witness records the owner, a generation identifier, sequence numbers and digests. Keep both out of public evidence.

1. Before the first reservation, create a private archive directory. Supply `new MillJournal({ witness, archive }, 'enrol')` as the last `Writer` argument. Keep the trusted witness current and accessible independently of the working file. A successful change writes and reads back the archive bytes before committing the local edit and witness together.
2. On an ordinary restart, use the same paths and the default `'open'` mode. To keep a fixed backup, stop the writer, retain the archive directory as `backup` and provide a fresh empty `archive` directory for later changes. Keep the witness advancing. The backup covers only the changes it contains.
3. After loss, stop the old worker and use a new working file with `new MillJournal({ witness, archive, backup }, 'recover')`. Use the original owner, edition and policy. The writer verifies the ordered changes and reconstructed rows before committing. Missing or altered records stop recovery. A successful restore invalidates the old worker, even when the request list is unchanged.
4. Reconnect the separately held wallet and passport expectations. Use the original AtomicBEEF for an interrupted signing call. If the wallet cannot supply it, keep the reservation. The private `pendingIssues` list prevents another actor approval while the original issue is outstanding. Follow the [network and two-site checks](../../../dpp-overlay/experimental/oneColor/README.md#restore-the-mill-from-backup) before continuing.

The [journal tests](../../test/oneColor/millJournal.test.ts) run with `npm test -w @bsv/dpp-protocol -- test/oneColor/millJournal.test.ts`. This bounded exercise assumes a trusted latest witness. A coordinated rollback of the witness and all copies can hide a later action. Losing the witness requires separate reconciliation. Never enrol a fresh journal to bypass recovery.

### Rebuild a lost mill witness

For this [additional recovery option](millCheckpoint.ts), enrol before the first reservation. The host chooses a unique private slot for this mill and retains its identifier with the original owner and policy. Keep the index with the archive and protect the latest checkpoint separately. Each is a distinct SQLite file. Pass the same protection settings on every open.

```ts
const protection = { slot, index, checkpoint }
const files = { witness, archive, backup, protection }
const journal = new MillJournal(files, 'enrol') // Last argument to Writer on first use
```

The archive index records the order of committed change digests. The checkpoint holds one row binding the slot, owner, writer generation, sequence, ordered digests and initial and final state. The host reads back each archived change before committing the four databases together. Use disk files, rollback journals and trusted local storage. The paths and checkpoint come from the trusted host. A checkpoint supplied by the caller or recovered from the same old backup cannot establish freshness.

| Available records | Mode and action |
| --- | --- |
| Current working file and witness | Use `'open'`. The writer checks the checkpoint, index, witness and working rows. |
| Lost working file and current witness | Use `'recover'` with a fresh working file. |
| Lost working file and missing or older witness | Stop the old worker. Use `'rebuild'` with a fresh working file and the original settings. The writer replays the verified index and reconstructs the witness from the changes. A surviving witness must match the entire prefix it claims. |
| Missing checkpoint, conflicting prefix, incomplete archive or index disagreement | Stop. Restore consistent records from trusted storage. Never re-enrol to repeat the allocation. |

After takeover, [recheck the original requests](../../../dpp-overlay/experimental/oneColor/README.md#recover-without-the-original-witness). A late result from the wallet belongs to its original reservation. Keep the reservation if that result cannot be recovered. The previous worker loses authority even if the sequence number is unchanged.

The [checkpoint tests](../../test/oneColor/millCheckpoint.test.ts) simulate a separate device with a private directory on the same computer. The host must prevent rollback of the protected checkpoint. Rolling it back together with the archive index and matching files can hide later actions. Protect the confidential files at rest. This exercise supplies neither physical separation nor encryption.

### Move a mill to a fresh host

The [portable archive](millArchive.ts) is a private recovery option for a mill that already enrolled a protected checkpoint. The original writer can seal a copy while a signing answer is outstanding. The replacement needs a current copy covering every committed change. A backup made before the signing attempt cannot establish whether the wallet signed.

Keep these inputs separate.

| Custodian | What the replacement needs |
| --- | --- |
| Archive store | The encrypted packet only. It contains the ordered SQLite changes, including confidential drafts, decisions and any wallet results already recorded. |
| Trusted mill host | The latest receipt and the original `MillSettings` with the slot, owner, backup wallet identity, writer policy, approved edition and independent passport pins, including unissued children and fee terms. |
| Protected device | The current checkpoint for the slot, retained across host loss. Never take its path or contents from an archive. |
| Wallets and services | Access to the original decryption wallet and the signing wallets, any outstanding AtomicBEEF, approved provider routes and credentials, current headers and a network status reader. |

```ts
// Original host. Retain the receipt and settings separately from the packet.
const { packet, receipt } = await sealMillArchive(wallet, writer, settings)

// Replacement host. The destination directory must be new.
const restored = await importMillArchive(wallet, settings, receipt, checkpoint, packet, target)
const journal = new MillJournal(restored.files, 'rebuild')
```

Open the approved profile independently. Supply the recovered settings and pins to the writer on a fresh working file, with `journal` as its last argument. The [replacement exercise](../../../dpp-overlay/experimental/oneColor/README.md#resume-a-split-in-a-new-process) shows the sequence. Import builds a fresh index from the verified changes. The writer checks the checkpoint again on takeover. Reconcile every original request before treating a quantity as available. Keep a missing signing answer reserved. Obtain a new packet and receipt after takeover or further edits.

The BRC-100 wallet encrypts for `self` on the test network. The key ID binds the checkpoint and settings digests. The host verifies a round trip before releasing the packet. The [tests](../../test/oneColor/millArchive.test.ts) use up to 512 changes, with a 48 MiB limit on the expanded JSON and a 2 MiB limit on the encrypted packet. The private format is specific to this SQLite schema. Local working files and restored changes need separate protection at rest.

The host must independently protect the latest receipt and device against rollback. If all surviving records are rolled back together, the mill cannot detect a later action. If the device has advanced past the last packet, recover the missing changes from trusted storage or keep the allocation suspended. Never release an input based on an empty lookup.

### Retain changes between archives

For a new mill that must survive host loss during an upload, enrol [holder storage](millRetention.ts) alongside the protected checkpoint. Keep the holder file on trusted storage that survives losing the working host. It must support SQLite file locks, rollback journals and durable writes across the attached databases. A remote object store can hold the encrypted full archives. It cannot serve as an attached database.

```ts
// Once, before opening a new writer. Use the same slot and owner throughout.
const retained = await MillRetention.create(holderFile, wallet, configuration)
const journal = new MillJournal(files, 'enrol', retained)

// After opening the writer with that journal, repeat as needed.
await publishMillArchive(wallet, writer, settings, store)
```

The configuration is `MillSettings` without the pins. Keep the current pins independently, including authorised fee terms and future children. The test wallet wraps a random SDK symmetric key for `self`. The trusted writer holds the opened key in memory, encrypts each change and checks it in the same transaction as the checkpoint. No wallet or upload call holds the database lock. Keep the holder file private. Its wrapped key, receipt, digests, lengths and counters are visible.

The store must keep immutable packets under their ciphertext digests. Publication reads the new packet back and verifies its bytes before replacing the receipt and retiring covered changes together. A lost reply can leave an unreferenced packet. Never choose a packet by listing files or comparing dates.

```ts
// On a fresh host, after stopping the old writer.
const retained = await MillRetention.open(holderFile, wallet, settings)
const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, store, target)
const journal = new MillJournal(restored.files, 'rebuild', retained)
```

The replacement verifies the confirmed packet and every later change against the current checkpoint. Before the first publication it needs all changes since enrolment. Use the same holder file for subsequent opens. [Recheck the original requests](../../../dpp-overlay/experimental/oneColor/README.md#recover-during-an-interrupted-archive-upload) after every takeover. Keep the allocation suspended if the protected checkpoint, settings, wallet, holder file, confirmed packet or any required change cannot be verified.

The [storage tests](../../test/oneColor/millRetention.test.ts) exercise up to 512 changes per history. The holder limits unarchived ciphertext to 48 MiB and each plaintext change to 16 MiB. The full archive limits still apply. Plan capacity before issuing new requests. This experiment assumes a trusted host, a separately protected checkpoint and a surviving holder file. A coordinated rollback or loss of all copies is outside its scope.

### Keep two copies of the full mill archive

Use [two full archive stores](millArchiveCopies.ts) if recovery must survive the loss of either one. Supply the two signing identities from trusted configuration. Each service implements `MillReplica` on a separate connection. Keep them distinct from the holder wallet and the optional replica for recent changes. Verify their actual operational independence separately.

```ts
const pair = new MillArchivePair([firstSigner, secondSigner], [firstStore, secondStore])
const receipt = await publishMillArchive(wallet, writer, settings, pair)

// On a fresh host, after opening or reconstructing the holder file.
const archives = millArchiveSources(firstStore, secondStore)
const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, archives, target)
```

The device pins both identities when the first upload is staged. Subsequent full publications require the same pair in the same order. The holder keeps one pending encrypted packet, up to 2 MiB. Each store must accept identical writes, return the exact packet and sign a fresh challenge over its digest with an empty list of additional objects. Recording the receipt, retiring covered changes and clearing the pending upload commit together.

| Interruption | Safe action |
| --- | --- |
| The publisher stops before that commit | Keep the last confirmed receipt and every later change. Reopen the same writer and call `publishMillArchive` with the same settings and pair. It checks the staged packet with the original wallet and repeats both confirmations. |
| The writer advances or a new host takes over | The earlier upload cannot cover the new revision. Publish from the current writer when both stores are available. Never select an unconfirmed packet found on either store. |
| One archive store disappears | Use `millArchiveSources` for recovery and for `replaceMillReplica`. It requests the same protected digest from both sources and accepts the first matching copy. The default read deadline is ten seconds. Set transport deadlines on the individual connections as well. |
| Neither source returns the exact packet | Keep recovery suspended. An older valid archive or a newer upload with a lost acknowledgement cannot fill the gap. |

Retain the settings associated with the previous journal revision until the new receipt commits. In the rice exercise, recognising an issued child changes its asset ID and destination after the last delivery edit. A failed publication leaves the previous pins in force. The [process trials](../../../dpp-overlay/experimental/oneColor/README.md#recover-after-losing-a-full-archive-store) exercise that boundary.

The stores see encrypted bytes, sizes, timing and repeated digests. A signed response attests to possession at that time. Recovery still needs the original wallet, protected device and every later change. A surviving copy can restore the mill. New full publications require both pinned signers.

### Replace a full archive provider

If one provider is permanently unavailable, keep the confirmed receipt and all later changes. Pause edits. Open the holder file or [reconstruct it](#recover-without-the-holder-file) using the current replica. Check the retiring, surviving and proposed identities with the holder independently of the store connections. Use a trusted clock, authenticated connections and transport deadlines.

```ts
const retained = await MillRetention.open(holderFile, reader, settings, recentReplica)
const permit = await authoriseMillArchiveReplacement(holderWallet, settings, checkpoint, retained, {
  retiring, survivor, successor, from, until,
})

// A separate worker can reopen the file with network, identity and decryption access.
const coverage = await replaceMillArchive(reader, settings, checkpoint, retained,
  permit, survivingStore, successorStore)
```

The [holder decision](millArchiveReplacement.ts) binds one position in the ordered pair, all three identities, the holder, slot, owner, settings, current checkpoint, confirmed packet, coverage, decision number and UTC interval. It uses a separate signing domain and sequence from [replacement of the recent-change store](#replace-an-unavailable-mill-store). No store can approve its own appointment.

The worker reads the exact confirmed packet from the survivor, verifies a fresh signed response and checks the decrypted history with every later change. Before writing to the successor, it records the permit on the protected device. While a decision is pending, the previous recovery route remains usable and full publication pauses. The successor receives only that encrypted packet. The worker checks the read-back and a fresh signature, then rechecks the decision and history. A single device transaction replaces one signer and invalidates the old pair's unfinished upload. Coverage and the current receipt stay unchanged.

| State after interruption | Operator action |
| --- | --- |
| No recorded decision | Check the previous receipt and the original approval. No copy to the new provider can begin without a pending decision. |
| `millArchiveReplacementStatus(checkpoint)` returns the matching pending decision | Retry with its saved `permit` while valid. The worker repeats the same write and both challenges. A missing reply grants no authority. |
| The decision expired, the writer advanced, a host took over or the destination failed | Obtain a fresh holder approval for the current revision. A later recorded decision supersedes earlier attempts. |
| The matching decision is no longer pending | Replace only `permit.change.position` in the configured pair. Publish a fresh archive with the updated pair and retain later changes until that publication commits. A returning old signer cannot publish with the former pair. |
| The first publication never committed | Follow the [first publication procedure](#replace-a-signer-before-the-first-receipt) with every change since enrolment. |
| The receipt covers a packet that cannot be read, or a later change is missing | Stop the repair. Keep all retained data. Never substitute an unconfirmed upload. |

The [protocol tests](../../test/oneColor/millArchiveReplacement.test.ts) and [process trials](../../../dpp-overlay/experimental/oneColor/README.md#interrupt-a-full-archive-replacement) exercise both positions, restarts and concurrent decisions. Replacement cannot erase the retiring provider's copies. The holder still trusts the host running the wallet calls. Neither a storage approval nor publication authorises spending or clears an outstanding reconciliation.

### Replace a signer before the first receipt

Use this procedure only if the device has pinned the original pair, the first full publication was interrupted and one signer is permanently unavailable. Pause edits. Keep the protected checkpoint, original wallet, current writer and every retained change. If necessary, [recreate the holder file](#recover-without-the-holder-file) from a current replica first. Check all three signing identities independently. Keep the survivor in its original position.

```ts
// Here the first signer was lost. Supply the saved pins if they differ from the current writer's.
const permit = await authoriseFirstMillArchiveReplacement(holderWallet, writer, settings, {
  retiring, survivor, successor, from, until, retainedPins: retainedSettings.pins,
})
const next = new MillArchivePair([successor, survivor], [successorStore, survivingStore])
const receipt = await publishFirstMillArchiveReplacement(reader, writer, settings, permit, next)
```

The [holder review](millArchive.ts) checks the complete retained history against the checkpoint. It seals a fresh packet from the current writer and requests a separate signature over the packet digest, zero prior coverage, revision, settings, identities, position, sequence and UTC interval. The decision and encrypted packet are saved together. Until activation, the original pair stays pinned, ordinary full publication pauses and recovery uses the entire retained history with its original pins. An abandoned packet on the survivor supplies no coverage.

| Observation | Action |
| --- | --- |
| The matching decision is pending | Reopen the same writer. Pass the saved `millArchiveReplacementStatus(checkpoint).permit` to `publishFirstMillArchiveReplacement`. The reader needs network, identity and decryption access. Both stores must return the approved bytes and answer fresh challenges in this attempt. |
| The packet was lost, the interval expired, the writer advanced or a host took over | Check the entire retained history again and request a new holder decision. A higher sequence supersedes the old approval. Stop if any required change or pin is missing. |
| The matching decision has committed | Use the updated pair and current settings. Changing the signer, recording the first receipt and retiring the covered changes commit together. If the following replica update failed, retry `writer.replicateMill()` with the holder file intact. |

The [protocol checks](../../test/oneColor/millFirstArchive.test.ts) cover either position. The [interrupted process trials](../../../dpp-overlay/experimental/oneColor/README.md#lose-a-signer-before-the-first-receipt) also exercise holder file loss and a later recovery from the survivor.

### Recover without the holder file

Enrol an [independent private store](millReplica.ts) when a mill must survive losing its working files and its holder file together. Pin the store's signing identity independently of the holder wallet. The protected checkpoint, original wallets, approved settings and any confirmed full packet must still survive. This is optional for a new mill. Once enrolled, every writer for that checkpoint must use the pinned store.

```ts
// At enrolment. The host supplies a MillReplica with a trusted signer.
const retained = await MillRetention.create(holderFile, wallet, configuration, replica)
const journal = new MillJournal(files, 'enrol', retained)

// After opening the writer with the journal, copy ordinary edits and
// observations before shutting down or discarding either local copy.
await writer.replicateMill()
```

The store accepts immutable encrypted changes and an encrypted manifest containing the receipt, coverage and ordered change digests. The manifest includes the wallet-wrapped storage key. The checkpoint selects its exact digest. The store must verify every named object in durable storage before signing a fresh challenge over the manifest and ordered digests. Repeated writes of identical bytes must be safe. The store can observe object sizes, timing and repeated digests. It cannot authorise spending.

| Operation | Required behaviour |
| --- | --- |
| `writer.sign` | Copy the attempt before invoking the funding wallet, then copy its recorded result. Only the original live call can return an unchanged attempt to its reservation if the wallet was never called. An interrupted call stays suspended. |
| `writer.beginNetwork` | Record and copy the ticket before releasing it. A failed acknowledgement leaves the ticket open. The [delivery adapter](../../../dpp-overlay/experimental/oneColor/delivery.ts) queries that ticket before any retry. The synchronous `begin` path refuses network delivery on replicated mills. |
| `publishMillArchive` | After verifying the full packet and committing its receipt, copy the new manifest. If this last step fails, keep both local files and repeat `replicateMill`. If both files were lost, follow the [interrupted publication procedure](#recover-after-the-receipt-commits). |
| Takeover | Copy the new generation with `replicateMill` before discarding local files. If the host fails before this copy, follow the [takeover checks](#recover-immediately-after-takeover). |
| Recovered wallet answer or other synchronous edit | Explicitly copy the updated state with `replicateMill`. Suspend the allocation if a newer checkpoint includes a change the surviving files cannot prove. |

```ts
// Stop the old writer. Use a new holder file and working directory.
const retained = await MillRetention.recreate(newHolderFile, wallet, settings, checkpoint, replica, store)
const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, store, target)
const journal = new MillJournal(restored.files, 'rebuild', retained)
```

On an ordinary restart use `MillRetention.open(holderFile, wallet, settings, replica)`. During recovery, retrieve only the objects named by the protected checkpoint and its verified manifests. Verify each encrypted object and obtain a fresh signed acknowledgement. Rebuild the holder file locally. Then verify the combined history and recheck the original requests as above. A lost reply can be recovered when the exact bytes survived. A signature alone cannot replace a missing change. Never allow a store to supply a database, choose the current checkpoint or replace the pinned signer.

The [replica tests](../../test/oneColor/millReplica.test.ts) and [separate process trials](../../../dpp-overlay/experimental/oneColor/README.md#recover-after-losing-both-local-copies) use fictional wallets. A signed response records the service's assertion at that moment. Continued retention, physical independence and protection of the checkpoint against rollback remain operational responsibilities.

### Recover immediately after takeover

Every takeover changes the writer generation and the checkpoint root. It can also suspend requests for checking. The first suspension is a real change and needs its own copy. Reopening an already suspended request preserves its revision. Reconciliation replies must match both the request revision and the active writer generation.

If the replacement loses its files before copying the new generation, keep the protected checkpoint, original wallet, independently approved settings and pinned replica. Supply the confirmed archive source when a receipt exists. Use a fresh holder path and working directory.

```ts
const retained = await MillRetention.recreate(newHolderFile, reader, settings, checkpoint, replica, archive)
const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, archive, target)
const journal = new MillJournal(restored.files, 'rebuild', retained)
// Open the replacement writer with this journal, then await writer.replicateMill().
```

| Evidence | Action |
| --- | --- |
| Only the generation changed and the new manifest is missing | The device retains the new encrypted manifest and the predecessor digest. Check the predecessor's wrapped key, receipt, coverage, pins and ordered object list. Verify every later change and any confirmed packet against the current checkpoint. Only then upload the exact new manifest, read it back and request a fresh signature. |
| The first suspension reached the replica before its manifest | Follow the [suspension checks](#recover-a-copied-suspension). The replica must supply one additional encrypted change after the entire previous sequence. |
| Provider rechecks reached the replica before their manifest | [Check every read and decision](#recover-copied-provider-rechecks) against the protected count and ordered history. Repeat the checks after restoring the writer. |
| A wallet result, ticket, network answer or later edit reached the replica before its manifest | [Verify every copied change](#recover-copied-wallet-and-network-answers), including any new lot reservation. Supply the current approved pins independently. |
| The new manifest arrived but its acknowledgement was lost | Verify its bytes and the complete history. Challenge the pinned replica again without rewriting the manifest. |
| A read failed, bytes conflict, or a later edit is missing | Stop. Recover the missing evidence from an intact current source. Keep the allocation suspended. Never restore the previous writer or roll back the checkpoint. |

The protected device holds at most one temporary encrypted manifest of up to 64 KiB, with no change payloads. Each edit replaces it in the same transaction as the checkpoint update. Consecutive edits and takeovers retain the reference to the last confirmed index. A full publication replaces the record. A confirmed copy or completed replica replacement clears it. Protect the device and its backups against rollback and disclosure. A previous manifest cannot activate an old writer or resolve a wallet request or send ticket.

See the [protocol checks](../../test/oneColor/millTakeover.test.ts) and [interrupted process trials](../../../dpp-overlay/experimental/oneColor/README.md#stop-a-writer-just-after-takeover).

### Recover a copied suspension

If the replacement loses both local files during its first `replicateMill()`, use the [same recovery procedure](#recover-immediately-after-takeover). The first suspension can reopen several requests in one journal entry. In the same commit, the device replaces the temporary takeover index with the exact encrypted suspension manifest and keeps the digest of the last index from before takeover.

1. Ask the pinned replica for the current manifest. Only an explicit absence permits a repair. If present, verify the complete history and obtain a fresh signed acknowledgement without another upload.
2. For a missing manifest, check the earlier index against the protected digest. Its wrapped key, receipt, coverage and pins must match. Its ordered list must match every entry except the one additional suspension.
3. Retrieve every encrypted change by its own digest, including the suspension. Verify the confirmed archive and the later changes together against the current protected checkpoint. Before the first receipt, require every change from enrolment.
4. Only after these checks, upload the device's exact encrypted manifest, read it back and require a fresh signed acknowledgement of the full list. Rebuild the holder file and journal. Keep the split suspended until the original requests have been reconciled.

A missing or substituted object stops recovery. Obtain the original bytes from an intact source. Never reconstruct a suspension from a pending request, revert the device or resume the earlier writer. This procedure cannot supply an uncopied wallet answer, send ticket or subsequent edit. See the [protocol checks](../../test/oneColor/millSuspension.test.ts) and [process trials](../../../dpp-overlay/experimental/oneColor/README.md#stop-after-the-suspension-reaches-the-replica).

### Recover copied provider rechecks

Use the [takeover procedure](#recover-immediately-after-takeover) when a replacement loses both files while copying its reconciliation work. Starting a read records a change even when the network cannot answer. A completed check records another change. The device keeps one encrypted index, the earlier manifest digest and the number of changes added since that manifest. This count includes any suspension still awaiting confirmation. A generation change alone adds nothing.

1. If the current index is explicitly absent, verify the earlier index as for a [copied suspension](#recover-a-copied-suspension). Its ordered list must match the entire prefix. The remaining length must equal the protected count.
2. Retrieve every change in order, including unanswered reads. Verify the archive, changes, approved pins and current checkpoint before sending the exact index. A missing or substituted observation stops recovery. A fresh provider query cannot fill a gap in the journal.
3. Read back the index and obtain a fresh acknowledgement for the full list. If the index was already present, check the history and repeat the challenge without uploading it again.
4. Reopen the writer and repeat the network, passport and per-asset colour checks. Discard replies for an earlier generation or revision. Leave any outstanding wallet result or send ticket suspended until its own evidence arrives.

See the [protocol checks](../../test/oneColor/millRechecks.test.ts) and [process trials](../../../dpp-overlay/experimental/oneColor/README.md#stop-after-copying-provider-rechecks).

### Recover copied wallet and network answers

Call `replicateMill()` after recovering a wallet result or recording any other synchronous edit. If the host and holder file disappear during the copy, use the [takeover procedure](#recover-immediately-after-takeover). Retain the independent wallet, protected checkpoint, pinned replica, current lot pins and any confirmed archive.

1. If the replica explicitly reports the current index absent, verify its predecessor against the protected digest, earlier pin digest, wrapped key, receipt and entire ordered prefix. The remaining length must equal the protected count. Before the first copy, recovery without a predecessor requires a complete history from enrolment, zero archive coverage and no receipt.
2. Check every encrypted change and the confirmed archive against the checkpoint. A reservation can add a lot. Check the current pins against the independently approved list, including the new lot. An earlier trust list cannot authorise the new allocation.
3. Repair only the missing index, using the exact encrypted bytes. Read it back and require a fresh signed acknowledgement. If it was already present, verify the history and repeat the challenge without a write. The existing limit of 512 journal changes applies.
4. Reconcile the recovered requests. Use the original signed bytes and ticket. An unavailable network answer leaves the ticket open. Even a completed split withholds quantities until the replacement verifies each transaction and both providers' passport and colour views.

If a required change is absent, stop and recover it from an intact source. The checkpoint cannot recreate an answer that never reached storage. See the [protocol tests](../../test/oneColor/millAnswers.test.ts) and [process trials](../../../dpp-overlay/experimental/oneColor/README.md#stop-after-copying-x2-and-the-completed-split).

### Recover after the receipt commits

When a replicated mill records a full receipt, the [protected device](millReplica.ts) temporarily keeps the exact encrypted manifest alongside its digest. The same transaction retires the covered changes. The manifest contains the wallet-wrapped storage key and encrypted index with zero later changes. Allow up to 64 KiB for one manifest. The device receives no change bytes or full packet.

If the writer host and holder file both disappear during the replica update, stop the old writer. Keep the original wallet, settings for the committed receipt, protected checkpoint, pinned replica identity and access to the confirmed archive. Pass a trusted archive source as the last argument to [`MillRetention.recreate`](millRetention.ts) to allow a missing manifest to be copied back to the pinned replica.

```ts
const archive = millArchiveSources(firstStore, secondStore)
const retained = await MillRetention.recreate(newHolderFile, reader, settings, checkpoint, replica, archive)
const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, archive, target)
const journal = new MillJournal(restored.files, 'rebuild', retained)
```

| Replica response for the current digest | Recovery |
| --- | --- |
| Exact manifest present, including after a lost reply | Open it and request a fresh signed acknowledgement. No rewrite is needed. |
| Explicitly absent | Check the protected copy, original wallet, settings, receipt and complete decrypted archive against the current checkpoint. Only then send the identical manifest, read it back and verify a fresh response. |
| Read error, stale bytes, changed identity or incomplete evidence | Stop. Keep the allocation suspended. Never substitute an earlier manifest or select a different packet by date. |

An acknowledgement clears the temporary record. A later edit, takeover, confirmed publication or completed replica replacement supersedes it. A pre-existing checkpoint gains this protection at its next successful full publication. Earlier missing manifests and unreplicated changes after a receipt still require another intact copy. Treat the device and its backups as confidential. Deleting the row provides no secure erasure guarantee.

After rebuilding, copy the takeover and recheck each original request. Only the original wallet result can resolve an uncertain signature. Query an outstanding network ticket before any retry. The [protocol tests](../../test/oneColor/millReceiptRecovery.test.ts) and [process trials](../../../dpp-overlay/experimental/oneColor/README.md#interrupt-the-replica-update-after-publication) exercise both interruption points.

### Replace an unavailable mill store

Keep the protected checkpoint, approved settings and original holder wallet. Check the two store identities separately with the holder. Stop the writer and retain any surviving holder file and confirmed full archive. The [replacement procedure](millReplacement.ts) does not contact the retiring store.

```ts
// The holder reviews both identities and a short UTC interval.
const permit = await authoriseMillReplacement(holderWallet, settings, checkpoint, {
  retiring, successor, from, until,
})

// A separate worker needs only identity, network and decryption access.
const coverage = await replaceMillReplica(reader, settings, checkpoint, permit,
  successorStore, archive, holderFile)
```

The holder signs the slot, owner, settings digest, current root and manifest, both store identities, validity interval and decision number. The worker checks that the original wallet can open that manifest. Before the first upload the device records the signed decision and suspends the writer. The successor receives only encrypted changes and the manifest. The worker reads back every object, verifies a fresh signed response and checks the decrypted changes together with any earlier archive against the checkpoint. Only then does one device transaction change the signer and end the pause.

| After an interruption | What to do |
| --- | --- |
| The writer, holder file and replica disappeared during the [publication update](#recover-after-the-receipt-commits) | Obtain the holder's replacement permit. Omit `holderFile` and supply the surviving full archive. Follow the [empty store procedure](#start-with-an-empty-successor) below. |
| `millReplacementStatus(checkpoint)` shows the same pending permit | Retry with the saved permit while it remains valid. Identical uploads are safe. If the successor already has the complete copy, omit `holderFile` to verify it without uploading again. |
| The permit expired or the proposed store failed | Obtain a fresh holder decision with the next sequence number. An older attempt cannot activate after the new decision is recorded. |
| The matching decision is no longer pending | Reopen the holder with the approved successor and a fresh journal connection. If the local files are gone, [reconstruct from the successor](#recover-without-the-holder-file). Recheck the original wallet requests and send tickets before continuing. |
| No matching decision, missing history or conflicting evidence | Keep the allocation suspended. Verify the device and recover the exact missing evidence. Never re-enrol over an existing slot. |

The [tests](../../test/oneColor/millReplacement.test.ts) assume a trusted clock, protected device and authenticated connections. A returning store cannot select itself. Replacing it cannot erase copies it holds. The separate full archive must remain available while its receipt covers any part of the history. See the [interrupted transfer trials](../../../dpp-overlay/experimental/oneColor/README.md#interrupt-a-mill-store-replacement).

### Start with an empty successor

If the original replica is permanently unavailable and the holder file is gone, an empty successor needs the exact encrypted manifest still pending on the protected device. The holder must approve the new replica separately. The archive receipt alone grants no permission to move data.

```ts
const coverage = await replaceMillReplica(reader, settings, checkpoint, permit, successorStore, archive)
// After activation, rebuild in a new location using the same archive.
const retained = await MillRetention.recreate(newHolderFile, reader, settings, checkpoint, successorStore)
const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, archive, target)
```

While the publication is pending, the worker verifies that the receipt covers every change up to the current checkpoint before it contacts the successor. It records the signed decision, then requests the exact manifest. Only an explicit absence permits one upload of the encrypted manifest. A read error or conflicting bytes stops the transfer. The worker verifies the returned bytes, challenges the successor and checks the full archive again. One device transaction changes the signer, clears the protected copy and completes the decision.

If interrupted, use the saved permit with a fresh worker. The worker checks the archive again and challenges an existing copy without rewriting it. A newer recorded decision supersedes the old one. Neither store can resume the writer while a decision is pending. After activation, open the rebuilt journal, replicate the takeover and resolve each original wallet request or network ticket before resuming the allocation.

An acknowledged or superseded publication cannot seed an empty successor. Recover an intact holder file or a fully staged copy if later changes exist. The [checks](../../test/oneColor/millReceiptReplacement.test.ts) and [process trials](../../../dpp-overlay/experimental/oneColor/README.md#replace-a-lost-replica-during-publication) cover both lost replies and superseded permits.

## Wallet controls and permissions

The third example follows bicycle `CITY-01/BIKE-04`. Run both versions to compare decisions initiated from a simulated wallet and a simulated web app. The sender and recipient have different test identities. The [test wallet](../../test/oneColor/walletHarness.ts) provides in-memory storage, a provider and scripted decisions. The BRC-100 client, permissions manager, BRC-207 module, derived keys and signatures are real library calls. Nothing is broadcast.

```sh
npm run --silent example:1color -w @bsv/dpp-protocol -- --wallet
npm run --silent example:1color -w @bsv/dpp-protocol -- --wallet --web
npm run test -w @bsv/dpp-protocol -- test/oneColor/wallet.test.ts
```

Look for zero spending signatures before acceptance, one unit transferred, two controller updates and a final retirement. Compare the sender and recipient reviews with the independent history. The example's app description says it is viewing a product, even for retirement. [The review](walletReview.ts) derives the action, roles, control, restriction, destination, fee, change and irreversible effects from the actual layout.

- **Issue and receive.** A separate test funding adapter reviews and signs an issuer-funded deployment to itself or a consenting first holder. The built-in deployment path rejects mandatory profiles. The first wallet proves control using the original `ISSUE` derivation. The [trial profile](walletModule.ts) checks the required descriptor and public record. Before credit, it replays the signed history and requires current membership for the exact output. The module's receipt decision applies to the simulated wallet only. Independent settlement and spendability stay unknown.
- **Accept and transfer.** The recipient proves control of its derived destination and signs a private acceptance of the actual unsigned transaction. Only the request ID appears in the plan's DPP entry. The sender's wallet looks up the decision separately, checks the full signature scope, obtains approval and repeats the checks before signing. The recipient rechecks the completed transfer. Another test transfers onwards with the original application unavailable and all required evidence supplied.
- **Hold, release and retire.** An update keeps the unit under the same control. A missing record or a payment consuming the unit cannot serve as a retirement. The issuer must authorise closure, the holder must explicitly approve the burn and the transaction must contain the signed receipt. The test store excludes protected outputs from ordinary funding. A production wallet must also enforce this outside module routing.
- **Read.** An optional grant discloses the balance of one named asset. It gives no general inventory, custody instructions, access to protected files or spending authority. The separate reader and disclosure examples above cover different checks.

The trial uses a dedicated colour registration, one protected input and either direct or managed custody. It checks completed replacement evidence before onward use. Creating a replacement through a wallet, delegated authority, concurrent devices, recovery, real wallet interfaces and live providers remain outside this example. The identifiers and provider policy are experimental.

The [portable restore trial](../../../dpp-overlay/experimental/oneColor/README.md#portable-wallet-recovery) starts from an empty Wallet Toolbox database. A trusted wallet host can present a separate `restore` decision for the exact current record, including an update on hold. An ordinary receipt cannot import that update. The holder must separately approve any later spend.

## Publisher continuity

The original fixtures pin one publisher key. The [policy tests](../../test/oneColor/publishers.test.ts) instead give the [reader](reader.ts) a [publisher mandate](publishers.ts) for this passport. It uses the [reference index policy](../../src/publisherPolicy.ts) with one independently trusted operator, the `tm_dpp` topic and the `state-publisher` role. The operator identity signs each policy version. Publisher keys alone cannot appoint another publisher in this trial.

For each signed outpoint, supply an independent observation of execution time and the digest of the policy in force. The verifier checks the request window and publisher eligibility through execution, including intervening withdrawals. A missing observation leaves the check incomplete. Earlier records can still verify after a key retires. The [independent recovery trial](../../../dpp-overlay/experimental/oneColor/README.md#independent-recovery-of-publisher-evidence) retrieves signed observations from a separate archive. Its clock and trust settings are simulated.

For new actions, supply a fresh observation of the latest accepted policy. Choose an available authorised publisher before the actor signs. The actor binds that choice, and the publisher countersigns the actor's approval. The wallet checks again after the prompt and binds its review to the policy digest. Changing the publisher requires new approvals. Without a usable publisher, withhold the new action and retain the existing output.

The [shutdown exercise](../../../dpp-overlay/experimental/oneColor/README.md#publisher-continuity) uses this option for history, restoration, transfer and a hold. The funding, linked replacement and local writer fixtures still require a fixed publisher. The record bytes, deployment and wallet processor stay the same.

## Concurrent writers and recovery

BSV enforces a single spend of each unspent transaction output (UTXO). Two restored copies of the same wallet can sign different transactions spending that output. Only one can stand on the accepted chain. Wallets use local reservations and a journal to avoid duplicate work and recover lost replies. The protocol requires no central lock. A different problem arises when two deployments use separate funding inputs. Both can exist, so verify the expected issuer-authorised origin independently.

Use the Node version in `.nvmrc`. Node may print an experimental warning for its built-in SQLite module.

```sh
npm run --silent example:1color -w @bsv/dpp-protocol -- --recovery
npm run test -w @bsv/dpp-protocol -- test/oneColor/recovery.test.ts
```

The [offline example](../../test/oneColor/recoveryRun.ts) runs two races with the same fictional bicycle as the wallet example. First two processes try to issue one passport with different funding inputs. Then two authorised wallets try different transfers of one existing output. Each race starts from its own fixture. Either process can win.

The winner exits after the test wallet saves its signed transaction, before the writer receives the reply. The parent process reopens the journal and recovers the same bytes. Look for `recoveredExactBytes: true`, a single network hand-off and no current unit while per-asset admission is missing. The example simulates network answers, overlay responses and headers. It deletes the temporary journal and wallet copy on exit.

- The [writer](writer.ts) reserves each passport and input in a private SQLite journal. It commits the signing attempt before contacting the wallet. A timeout, an empty lookup or an expired request cannot establish that signing never happened. If the wallet result is unavailable, keep the attempt unresolved. A recovered result must match the exact reviewed layout, parent and signed history.
- [Delivery](publication.ts) records the intended destination before returning the packet. After an interruption, reconcile that ticket first. A missing result permits another attempt with the same bytes. An expired approval prevents a new network send. An already observed transaction can still be indexed and proven.
- The wallet checks the DPP record and 1Color spendability against the same outpoint. The tests allow one trusted route during an outage or require both, with a simulated 60-second freshness limit. An unexplained missing or conflicting answer requires reconciliation. `currentUnit` describes a live, unreserved unit in this local view. Each proposed action still needs its own authority and wallet review.

Only trusted test workers share the file. It contains fictional private receipts and custody instructions. Device names identify workers in the test. For the conflict test, both wallet instances deliberately control the same spending key. The [tests](../../test/oneColor/recovery.test.ts) retain both transactions, pause affected histories, check inclusion against a test chain tracker and withdraw proofs when the simulated header changes. Real wallet backup, authenticated providers and chain monitoring are separate integration work.

## Interpretation of the trial bytes

The first rule describes versions 1 to 7. Version 8 uses the [wallet funding and change rules](../../oneColor/README.md#verify-wallet-funding-and-change).

1. **Check the input.** Require a canonical version 1 transaction, zero lock time, one final input and a valid signature over all outputs using the fork ID. The funding input spends a trusted plain P2PKH output. Every subsequent input spends the exact previous record. Allow one passport effect and at most one ordinary P2PKH change output back to the spending key. The example pays its fees by reducing the satoshis carried forward. The token quantity stays one. Reject extra inputs, competing outputs, increases in value or fees above either ceiling.
2. **Check the native effect.** Decode using the BRC-162 codec in `@bsv/templates@2.4.0`. Require a canonical deployment at index zero, amount one, no authority, then exactly one unit of that asset on every live successor. Require a positive carrier amount and the independently expected P2PKH remainder. Check the exact output position, satoshis and script against the proposed effects. Compare the resulting deployment ID to the trusted origin. An issue body excludes its future ID.
3. **Read the envelope.** For this trial the processing URI is `https://dpp.example/wallet`. The deploy payload has `dec = 0`, `req = { [uri]: { version: 1, params: null } }` and `ext = { [uri]: envelope }`. Later live payloads have only `ext`. The correction deployment sets `version` to 2 and the findings deployment sets it to 3. The direct, managed, delegated, recovery and funded examples use versions 4, 5, 6, 7 and 8 respectively. Each signed body repeats the required processor and version. Require the exact encoded payload on round trip. A terminal output carries zero satoshis, `OP_FALSE OP_RETURN`, a push of the UTF-8 record format followed in the same push by `/retirement` and a push of the encoded envelope. No unit or authority survives. Reject a receipt alongside a token.
4. **Authenticate the record.** The envelope contains `body`, `actorSignature` and `publisherSignature`. Only a version 7 or 8 recovery transfer adds `recoverySignature`. Use strict DAG-CBOR for maps, DER byte strings for signatures and lowercase hex text for hashes. [record.ts](record.ts) lists the exact fields. The trial accepts `dpp-1color@1`, `dpp-1color@2`, `dpp-1color@3`, `dpp-1color@4`, `dpp-1color@5`, `dpp-1color@6`, `dpp-1color@7` or `dpp-1color@8` on `test` only. The format must match the deployment throughout. Successors bind the asset, previous record ID and SHA-256 of the previous encoded envelope. Check request and nonce uniqueness and strictly increasing declared UTC timestamps. The policy exercise supplies simulated execution times separately. Cancellation and settlement evidence remain outside this trial.
5. **Check identity and policy.** Verify the pinned `general@2` manifest and public schema, then match the expected subject separately. The product is canonical JSON under the repository's native rules. The item uses both model and serial. A distinct model check requires an explicit choice and no serial. The protected commitment stays fixed. Only authorised corrections in versions 2 to 8 can change public product data. Versions 6 and 7 allow a direct issuer appointment for the care note. The issuer retains closure authority. Versions 4 to 7 allow a different first controller. A managed unit must exit custody before retirement or replacement. The current controller may place a voluntary hold or transfer when permitted. The party that imposed each voluntary hold retains its release authority. In versions 3 to 8 the issuer authorises findings, reversals and review releases. An open finding permits only further findings and authorised reversals. A release must target an outstanding hold by record ID. An open hold prevents ordinary transfer and retirement. Only version 7 allows recovery under a hold. Require the pinned publisher or verify the applicable signed policy at every step.
6. **Check consent separately.** A direct issue, managed issue, managed exit or change of controller requires a distinct, independently recognised spending destination. The recipient accepts the exact reviewed transaction before the spending signature. A missing decision leaves consent undisclosed. A failed decision breaks continuity. Only a signed, authorised retirement in the same transaction as consumption can record archival.

### Signature inputs

Let `C` encode a strict DAG-CBOR map and `H` compute SHA-256. Let `F` prepend each argument's Bitcoin VarInt byte length and concatenate in order. Use UTF-8 tags. Pass the complete framed data to BRC-100 data signing with protocol `[1, "dpp 1color trial 1"]` and counterparty `anyone`. Verify against the expected identity for each role. The following tags use the version 1 format. In versions 2 to 8 substitute the exact record format in each of these three tags.

| Signer | Data | Key ID |
| --- | --- | --- |
| Actor | `F("dpp-1color@1/actor", C(body))` | `actor ` plus request ID |
| Publisher | `F("dpp-1color@1/publisher", C(body), actorSignature)` | Passport ID |
| Recipient | `F("dpp-1color@1/recipient", H(C(review)), C(decision))` | `accept ` plus request ID |

The review contains `version`, `lockTime`, ordered `inputs` with `outpoint`, `satoshis` and `sequence`, and ordered `outputs` with `satoshis` and full `lockingScript` hex. Exclude unlocking scripts and the future transaction ID. The decision has exactly `slot = recipient`, `decision = accept`, `decisionAt` within the offer window and `evidenceDigest = hex(H(C({ publicJSON, protectedDigest })))`. Changing even the ordinary change output invalidates the acceptance.

The basic reader example uses direct role assignments and a fixed key directory. It does not exercise delegated authority, interactive wallet prompts, live issuance, header proofs, competing chain selection, network recovery or overlay admission. The processing URI and transport choices are experimental.
