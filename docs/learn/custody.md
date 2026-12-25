# Custody

If you switch providers tomorrow, who can approve the next change to your passport? **Custody** describes who manages the keys used to make those changes and on whose behalf. Saving a copy of the history lets you read it again. You also need to test that you can still update it. [See a handover](../start/follow-a-product.md#the-bag-changes-hands) or [plan a move](../operate/export-import-recovery.md#move-an-application-to-another-provider).

## Before you start

The [current beta](../reference/release-sets.md#the-current-set) and the [hosted testnet and mainnet indexes](../deployment.md#services) use `managed-custody@2`. Before configuring a writer, check the profile in your own index’s `GET /capabilities` response. The transfer walkthrough below uses the same acceptance rules introduced in November.

| Release or deployment | Custody profile | Acceptance signature and format |
|---|---|---|
| Current beta, including starter `0.1.0-beta.10` | `managed-custody@2` | Custodian signs `dpp-managed-acceptance@2` with a BRC-42 derived key through a BRC-100 wallet |
| Historical October release | `managed-custody@1` | Custodian signed `dpp-managed-acceptance@1` with its identity key |

| Task | Required input and source |
|---|---|
| Connect or change writers | Check [the current upgrade steps](../migration.md#upgrade-to-the-current-beta). For the change from custody version 1, see the [November migration](../migration.md#move-to-the-november-release). |
| Follow the managed transfer | Custodian's BRC-100 wallet, holder's request, recipient acceptance and retained acceptance record |
| Check acceptance authority | Reader's own `acceptanceCustodians` list and the retained record |
| Run the optional offline exercise | Node.js 22 or later; checkout prepared with `npm ci` and `npm run build` |
| Plan an exit | The current spending key, recipient's own wallet and the [provider arrangements below](#leave-managed-custody). Confirm the application offers this path before relying on it. |

Record version 2 checks control on every state after the first. Both custody versions require a transfer acceptance commitment. The current reader verifies older records using their own signature rule; its writer produces only version 2 acceptance records. Custody and passport record versions are separate. Both implementing parties accepted the version 2 signed shape in writing on 10 December 2026 ([wire acceptances](../contribute/wire-acceptances.md)).

## The four keys

Each state involves four keys with separate roles ([custody specification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md#1-four-keys-four-roles) section 1):

| Key | Location | Role |
|---|---|---|
| Lock | State output script | Controls the next state. Only spending the tip, the newest state, extends the passport. |
| Actor | Actor identity key and signature | Names who makes and answers for this state: brand, repairer or owner |
| Controller | Field 6, `controller_key`, called `owner_identity_key` in version 1 | Identifies the current controller key. Later version 2 states prove control under the selected rules. |
| Publisher | Countersignature | Names the admitting service; says nothing about truth |

| Controller-key mechanism | Value or behaviour |
|---|---|
| Usual derivation, one step from the controlling wallet | `ownerKeyFor(passportId, wallet)` in `@bsv/dpp-protocol` |
| Protocol | `[1, 'dpp owner v1']` |
| Key identifier | Passport identifier; one wallet gets a different, unlinkable controller key per passport |
| Actor differs from the previous controller after issuance | Unless the actor is a named authority, prove control with a public 32-byte linkage from the actor identity key to the previous controller key ([keys](../packages/how-the-writer-works.md#keys)) |

Readers cannot and need not locate the keys: the same rules verify personal wallets and operator systems. The standard must let a person's wallet fill every role. Nothing may require more than a BRC-100 wallet can do with one derivation from its root key, without exporting a private key.

## Choose an arrangement

The custody specification describes three arrangements; record version 2 adds `managed-custody@2`. The standard prefers none.

| | Possession | Split custody | Operator custody | `managed-custody@2` |
|---|---|---|---|---|
| Lock holder | Owner's wallet, using controller key | Operator | Operator | Controller key; custodian spends for managed identity, recipient spends if they supplied their own key |
| Controller-key holder | Owner's wallet | Owner's wallet | Operator for owner | Custodian for a managed identity. An independent wallet holds its own destination after a successful exit. |
| Recipient needs | BRC-100 wallet, with funds or a paying publisher | BRC-100 wallet | Account | No wallet, identifier or funds |
| Outsider can check transfer | Network-enforced owner spend | Owner linkage proof where profile requires | Operator's word only | Custodian signed and retained recipient acceptance; transfer commits to it |
| Lost sole signing key with no backup | Passport freezes at its tip | If only the controller is lost, recovery requires both a permitted authority and the lock holder | Losing the operator's sole lock key freezes the tip | Losing the sole lock key freezes the tip, even for a named authority |

An operator cannot spend an independently held lock. With split custody, an operator holding the lock still needs controller evidence or an authorised recovery route. With managed custody it may hold every relevant key ([section 5](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md#5-three-arrangements)). Managed acceptance records only the custodian's statement. It supplies no recipient signature.

Version 1 passports still verify, but version 1 proves no control: a version 1 transfer that spends the tip is valid whoever signs it. One `UPDATE` continues them as version 2, retaining the controller key without acceptance ([migration](../migration.md#start-writing-version-2)).

### What the starter gives each party

The generated application uses managed custody. The operator derives the brand identity, funds and countersigns writes through the platform wallet and keeps the keys for each managed holder. The reference application's ordinary account transfer also uses a managed destination.

| Accepted offer in the starter | Who can ask the service to act afterwards | Who can sign the next spend |
|---|---|---|
| Claim code | Anyone retaining the code while that recipient holds the passport, including the sender if they kept a copy | The operator using the recipient key derived for that offer |
| Named recipient through the API | The authenticated member matching the offer | The operator using the managed member's key |

Neither route hands a private key to the recipient. The signed transfer can lock to exactly the key in field 6 while the service still controls it. Ask who can restore that key if the service disappears.

**Brand keys.** In a deployment offering possession, the brand's wallet can sign as actor and hold the controller and actual lock. In split custody the brand can keep actor and controller keys while the operator still signs the spend. The starter offers neither option. A change of brand identity or signing arrangement leaves existing outputs locked as before. A brand-held actor key alone gives a downstream holder no spending power. Check account access, legal title and authority to represent the brand separately ([open decisions](../start/status.md#open-decisions)).

## How a managed transfer works

A transfer, also called a hand on, has three steps under `managed-custody@2`. Only step 3 touches the chain ([managed custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/managed-custody.md#4-the-transfer) section 4).

1. **Offer.** The holder requests an offer to a named recipient identity key or through a claim code. The custodian fixes the current tip, expiry and digest of the exact terms shown to the recipient.
2. **Acceptance.** The recipient reads and accepts the terms by redeeming the code or answering as the named identity. The custodian derives or receives the destination controller key, records acceptance and time, signs through its wallet and retains the record.
3. **Transfer.** The custodian writes `TRANSFER`, spending the offered tip and moving field 6 to the destination key. It carries the holder as actor with control proof, plus `acceptanceCommitment(record)` in field 15, `authorisationCommitment`. Before sending, check that `bindAcceptanceToState(record, state)` returns no mismatches.

| Acceptance signing input | Value |
|---|---|
| Helper and format | `signManagedAcceptance`; `dpp-managed-acceptance@2` |
| Wallet | BRC-100; identity private key need not be exported |
| Child-key protocol | `[1, 'dpp managed record v1']` |
| Key identifier | Record's `requestId` |
| Counterparty | `anyone` |

Retain the record for the passport's life so readers can check the transfer. The current runtime packages carry acceptance records in evidence packages under `authority`; `acceptanceRecordsInPackage` retrieves them for the reader. Retain and share packages under deployment access policy. No dedicated index or registry route serves acceptance records alone.

| Condition | Outcome or stop point |
|---|---|
| Acceptance binding has mismatches | Do not send the transfer until `bindAcceptanceToState(record, state)` returns none |
| Offer already accepted | Cannot accept again; one acceptance executes at most one `TRANSFER` |
| Offered tip moved | Make a new offer |
| Offer declined or expired | No chain write |
| Record supplied and bound to transfer | `evidenceAvailability` passes; `issuerAuthority` checks the custodian against `acceptanceCustodians` |
| Record absent | `evidenceAvailability` is `unknown`, reason `referenced-artefact-unavailable` ([evidence limits](evidence-and-freshness.md#results-you-will-see-first)) |

In either evidence outcome, report limits describe custody-dependent evidence, not a signature from a recipient-controlled key. At [Ring 0](identity-and-authority.md#ring-0), recipient identity is also the custodian's statement.

Run `node examples/lifecycle-v2.mjs` for the offline offer, acceptance and transfer. Its `ok:` lines after Acceptance and TRANSFER show the record checked and bound. [Transfer under managed custody](../packages/how-the-writer-works.md#transfer-under-managed-custody) shows the calls.

## After a hand on: the holder's side

For a recipient under `managed-custody@2`:

1. **Receive an offer.** The platform sends a claim code outside the passport or addresses your identity.
2. **Accept the terms.** You sign nothing. The custodian records, signs and retains your acceptance.
3. **Become the holder.** The custodian keeps the keys under an identity held for you, unless you supplied your own.
4. **Ask for later changes.** Ask the platform to update, transfer or retire. While the custodian keeps your keys, an update or retirement it writes for you depends on custody: the chain shows that the custodian acted, not that you asked, and a verification report says so. Transferring again starts a new offer and the same three transfer steps.

The acceptance screen should answer:

| Holder question | What the platform should explain |
|---|---|
| How do I request another change or transfer? | How it recognises your request. Sign-in, claim code or message can work; the platform chooses. |
| Can I see the owner tier? | Access to encrypted restricted data |
| Can I get the acceptance record? | How to obtain a copy |
| Can I use my own wallet? | The exit process below |

### Leave managed custody

This is an integration procedure. The ordinary hosted account handover leaves the service able to sign. Confirm an independent wallet journey is available **while the current lock holder can still spend**. The standard also permits issuing a new passport directly to a wallet-controlled lock.

1. Verify the exact identifier, genesis and current unspent output. Use `findDppOutputs` on the transaction, require one result and check `lockingPublicKey`. Some earlier outputs use a treasury lock different from field 6. The treasury must sign that spend.
2. Derive the destination with `ownerKeyFor(passportId, wallet)` in a BRC-100 wallet you can restore independently. Provide the public keys privately. Check the terms, expiry, recipient, actor, publisher, previous output and signed receipt against the agreed offer.
3. Check the candidate and the delivered transaction. Require the actual lock, field 6 and accepted destination to equal your wallet's key. A receipt can pass `bindAcceptanceToState` even when the transaction pays a different key. The source proposal in `spec/holder-handover.md` adds a private wallet challenge for this step. It is experimental and outside the published acceptance format.
4. Verify the spend and retain its transaction, proofs, signed acceptance, related claims, applicable policies and protected material. Confirm you can decrypt the data and rehearse a later write without calling the old service ([managed custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/managed-custody.md#7-what-a-deployment-declares-and-where-a-passport-can-go) section 7).

| Condition | Required arrangement |
|---|---|
| Admitted publisher countersignature | Arrange a publisher trusted by the intended readers and index. Verify its role, signed policy and activation window. Running an index does not change other readers' policies. Contracts define no countersigning-request route. |
| Funding | Agree who supplies fee inputs and receives change for the exit and again for the first independent write. If a sponsor pays, both parties should verify the same inputs, outputs, fee ceiling and change before signing. The payer gains no permission to control the passport. |
| Recovery | Restore the wallet separately from the evidence archive. Retain access to its storage, permissions, derivation settings and source transactions. Keep private keys out of evidence packages. |
| Profile support | Confirm the replacement writer and index accept the applicable profile and operation. A retired passport has no successor. |

## Rehearse recovery

Record each storage location and recover each input separately in a test environment:

| Retained input | Observable recovery result |
|---|---|
| Transaction history | Restored history remains readable |
| Signed claims and acceptance records | Records are available for verification |
| Restricted documents | Retained documents are recovered |
| Signing access | Access to the keys needed to act is restored, separately from accounts and evidence |

A restored account may lack keys; restored keys may lack evidence. Evidence archives remain readable after update access is lost. [Export and recovery](../operate/export-import-recovery.md) covers evidence; exports do not recover missing private keys.

| Loss | Consequence |
|---|---|
| Sole lock key and all recovery copies | The passport freezes at its tip. A replacement publisher or an authority cannot supply the missing signature. |
| Controller key with lock held elsewhere | A named authority may restore control if policy permits and the separate lock holder can still sign. Protected data needs its own recovery path ([custody specification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md#6-recovery) section 6). |

## Not settled yet

The November specification defines the locking key and derived-key signatures. The remaining deployment questions are how to obtain retained evidence and how an application offers key portability ([known limitations](../operate/limitations.md)).

| Remaining question | What to do now |
|---|---|
| No dedicated index or registry route serves acceptance records | Retain the records and carry them in evidence packages. A reader without the referenced record still reports missing evidence |
| How a platform lets a holder take control through their own wallet | Implement the offer, destination-key and access workflow, and explain which index will accept subsequent writes. The standard defines the records, not those screens |
| Whether records and signing access survive the custodian's loss | Rehearse evidence export, recovery and key portability separately; restoring public history does not recover private keys |

## Source definitions

| Design question | Source |
|---|---|
| Who may hold each key, and the three arrangements | [Custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md) |
| How managed acceptance works and what it proves | [Managed custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/managed-custody.md) |
| Which control proof a state needs | [Record model version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md#6-chain-invariants) section 6 |
| What a replacement provider can restore | [Export, import and recovery](../operate/export-import-recovery.md) |

## Next

| You are | Go to |
|---|---|
| Building with the packages | [Keys](../packages/how-the-writer-works.md#keys) and [transfer under managed custody](../packages/how-the-writer-works.md#transfer-under-managed-custody) in how the writer example works, and [what a passport application offers](../packages/what-an-application-offers.md#after-a-hand-on) for the screens around a hand on |
| Implementing a writer yourself | [Passport writer](../implement/roles/passport-writer.md) |
| Still learning the model | [Evidence and its limits](evidence-and-freshness.md) |
