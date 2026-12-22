# 1Color passport readers

This private preview adds `@bsv/dpp-protocol/one-color` for Node.js 22 and later. It verifies one supplied history of signed `dpp-1color@1`, `dpp-1color@2`, `dpp-1color@3`, `dpp-1color@4`, `dpp-1color@5`, `dpp-1color@6`, `dpp-1color@7` or `dpp-1color@8` test transactions for a `general@2` product. A separate `@bsv/dpp-protocol/one-color/lot` entry point accepts a locally approved lot edition with version 8. The ordinary package entry point keeps reading versions 1 and 2. The preview has its own version and is outside the published release set.

## Run the examples

From a source checkout with workspace dependencies installed, run `npm run build`, then `npm run pack:1color -w @bsv/dpp-protocol`. The command prints the path of the archive. For a complete check including installation in a temporary project, use `npm run check:1color -w @bsv/dpp-protocol`. Its inspection test provisions the pinned GS1 files if missing.

To try the archive separately, run the following in an empty directory, substituting its actual path.

```sh
npm init -y
npm install --ignore-scripts /path/to/bsv-dpp-protocol-0.0.0-1color.11.tgz
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --correction
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --findings
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --direct
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --managed
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --delegated
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --recovery
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --funded
node node_modules/@bsv/dpp-protocol/example/bicycle.mjs --report --model
node node_modules/@bsv/dpp-protocol/example/lot.mjs --report
```

The example needs only the installed dependencies and local files. All sample funding, identities and permissions are fictional. Never fund these examples. The first two commands that run the example read the same five transactions.

| Public record | Recorded status | What changed |
| --- | --- | --- |
| ISSUE | active | The issuer created a one-unit passport for bicycle BIKE-01. |
| UPDATE | inactive | A hold restricted transfer and retirement. |
| UPDATE | active | The controller released that exact hold. |
| TRANSFER | active | A new controller received the unit. |
| RETIRE | archived | The final spend consumed the unit and carried a signed receipt. |

The example also runs three alternative histories. A token-only spend fails with `missing-record`. A signed change of serial fails with `wrong-subject`. A burn without a retirement receipt returns `unexpected-spend` and preserves the last active record.

## Replay an authorised correction

The second example uses a separate deployment for bicycle BIKE-06. Run the example with `--report --correction` or pass the `transactions`, `trust` and `acceptances` from `example/correction.json` to the reader in that order. The example deliberately contains a typo at issue. The issuer corrects “cltoh” to “cloth” after a transfer and a hold. The current holder signs the spend. The original record stays in the history.

| Value in the report | Meaning |
| --- | --- |
| `history[3].body.previous` | The hold output spent by this correction. |
| `history[3].correction.target` | The issue record containing the original mistake. |
| `history[3].correction.field`, `before`, `after` | The reader derives the public field path and both values from the signed documents. |
| `history[3].holds` | The original hold still applies. A separate release at index 4 restores active status. |

Versions 2 to 8 allow this action when there are no open findings. The issuer can change the public `/careNote` for a General item or model. Its new value must be different, non-blank and valid under the General schema. This rule cannot distinguish a spelling fix from a substantive change to the instructions. Review both values before approving. Original public values remain visible.

The event is `{"eventFormat":"dpp-event@1","changeReason":"correction"}` on an `UPDATE`. By default it corrects the immediate predecessor. To name an earlier record, include just one entry in `references` with `purpose` set to `target` and `recordId` set to its outpoint. Require an accepted record on this branch with no later correction to the same field. The transaction still spends the immediate predecessor. Preserve every other product field, protected commitment, controller, destination, status and hold. A replacement reservation blocks correction.

## Replay a formal invalidation and review

Run the example with `--report --findings` or replay `example/findings.json` using its `transactions`, `trust` and `acceptances`. This separate version 3 deployment follows BIKE-07 after a transfer. The controller places a voluntary hold. The issuer then records two findings. Each row below spends the preceding output, keeps the same unit with the holder and leaves the product unchanged.

| History index | Signed action | Status | Open findings | Holds |
| --- | --- | --- | --- | --- |
| 2 | Controller places a hold | inactive | 0 | 1 |
| 3 | Issuer records `duplicate-issuance` | invalid | 1 | 1 |
| 4 | Issuer records `subject-mismatch` | invalid | 2 | 1 |
| 5 | Issuer reverses record 3 with `duplicate-ruled-out` | invalid | 1 | 1 |
| 6 | Issuer reverses record 4 with `subject-confirmed` | inactive | 0 | 2 |
| 7 | Issuer releases the review hold created at record 6 | inactive | 0 | 1 |
| 8 | Controller releases the original hold from record 2 | active | 0 | 0 |

The reader derives `findings` and `holds` from signed history. Each list contains exact record outpoints. A failed check refuses a record and retains the accepted prefix. Only an accepted finding puts a passport into `invalid`. Its grounds record the issuer's judgement. Verification cannot establish whether a physical product really matches its description.

- Use a separate `UPDATE` with `eventFormat` set to `dpp-event@1` for each decision. Only `eventFormat`, `changeReason` and any required `references` belong in events for versions 3 to 8. An `invalidation` requires one of the two General finding codes above in the signed `body.findingGrounds`. An `invalidation-reversal` requires the corresponding reversal code there and one `target` reference to the open finding.
- Reversing the last finding creates a review hold identified by the reversal outpoint. A later `release` must reference that exact hold with one `target` and omit `findingGrounds`. All unrelated holds survive. Only clearing the last hold restores active status.
- A voluntary `hold` in versions 3 to 8 has no references. A replacement reservation carries a reference to the approval instead. Versions 1 and 2 retain the earlier `scope` field.
- The issuer signs the decision, the publisher countersigns and the current spending wallet signs the spend. The issuer cannot spend the holder's unit alone. These rules govern acceptance of a DPP history. An ordinary token spend outside this process can break continuity.

## Verify direct issuance to a different holder

Run the example with `--report --direct`. In the version 4 example BIKE-08, the issuer funds the deployment directly to another wallet. Its owner accepts before the issuer signs the funding input. The owner then places a hold, releases it and transfers the unit back to the issuer. The final transfer needs a second private acceptance.

| Record | Controller | Required recipient decision |
| --- | --- | --- |
| 0. ISSUE | First holder | The first holder accepts the signed passport and complete unsigned funding transaction. |
| 1. UPDATE | First holder | None. The holder spends the deployment and places a hold. |
| 2. UPDATE | First holder | None. The holder releases the hold. |
| 3. TRANSFER | Original issuer | The issuer accepts this specific return transfer. |

The following example uses the fictional offer in `example/direct.json`. In a real exchange authenticate the expected facts independently, including the first holder's identity and receiving lock. Keep both decisions private.

```js
import { readFileSync } from 'node:fs'
import { readGeneralPassport, verifyDirectIssueOrigin } from '@bsv/dpp-protocol/one-color'

const file = 'node_modules/@bsv/dpp-protocol/example/direct.json'
const { transactions, trust, confirmation, acceptances } = JSON.parse(readFileSync(file, 'utf8'))
const { assetId: knownOrigin, ...offer } = trust
const assetId = verifyDirectIssueOrigin(transactions[0], offer, confirmation)
if (assetId !== knownOrigin) throw new Error('Unexpected deployment')
const expected = { ...offer, assetId }
const report = readGeneralPassport(transactions, expected, acceptances)
console.log(report.continuity, report.checks[0].acceptance) // verified verified
```

- Set `initialHolder.controller` and `initialHolder.destinationScript` when issuing to a different first holder. For managed issue, also set `initialHolder.custodian`. Without this pair the reader expects issuer control at issue. Versions 1 through 3 and linked successor issues retain that requirement.
- The deployment uses the `ISSUE` key selector. After signing, the derived asset ID identifies the basket and subsequent output keys. For a direct issue the `destinations` map can start empty. Pin each later destination before reading the corresponding output. A first update can change the lock while the same person retains control.
- `verifyDirectIssueOrigin` checks the signed issue and a separate issuer signature over the exact deployment. It returns the asset ID or throws. An existing trusted ID must still match. Callers with an independently authenticated ID can use `readGeneralPassport` directly. Origin confirmation cannot establish settlement, consent or uniqueness.
- Read `checks[0].acceptance` separately from later transfer decisions. If either is withheld, the public records still replay and continuity stays incomplete. An invalid matching decision breaks the branch at that operation.

## Verify managed custody and exit

Run the example with `--report --managed` or replay `example/managed.json`. Bicycle BIKE-09 has one controller throughout. The wallet with the spending key changes once.

| Record | Who authorises the decision | Who spends | Who accepts |
| --- | --- | --- | --- |
| 0. Managed issue | Issuer | Funding wallet | Custodian |
| 1. Apply a hold | Controller | Custodian | No handover |
| 2. Release that hold | Controller | Custodian | No handover |
| 3. Exit to personal custody | Controller | Custodian | Controller's own wallet |
| 4. Apply a new hold | Controller | Personal wallet | No handover |

Version 5 requires an independently appointed custodian distinct from the controller, issuer and publisher. Supply the first controller, custodian and custodian's deployment lock in `initialHolder`. Key the later `destinations` by the wallet that can spend each output. The signed `body.custodian` is present at issue and while the custodian holds the unit. The issuer's existing authority over corrections, findings, reversals and review releases continues. Each managed spend creates exactly one live output and pays the exact authorised fee without change.

The exit is a `TRANSFER` with the exact event `{ "eventFormat": "dpp-event@1", "changeReason": "profile:managed-exit" }`. It keeps the controller, changes the spending destination and omits `custodian`. A hold or finding blocks exit. This version excludes retirement, replacement and custodian changes while managed. After exit the normal holder rules apply. Returning to the former custodian is outside this trial.

Keep both signed decisions private. The first proves that the appointed custodian accepted the issue. It cannot establish personal consent by the controller. The second proves that the controller's wallet accepted the exact exit. The controller's instruction alone cannot establish that acceptance. Custody conveys no automatic rights to documents or legal title. The signed controller and custodian keys remain visible in public history.

## Verify delegated corrections and revocation

Run the example with `--report --delegated`. On bicycle BIKE-10 a delegate corrects the public care instructions while a voluntary hold is active. The issuer withdraws the appointment later and makes a further correction. Only the controller releases the hold. The holder's wallet still spends the unit for each change.

```js
import { readFileSync } from 'node:fs'
import { readGeneralPassport } from '@bsv/dpp-protocol/one-color'

const file = 'node_modules/@bsv/dpp-protocol/example/delegated.json'
const { transactions, trust, acceptances, delegationEvidence } = JSON.parse(readFileSync(file, 'utf8'))
const report = readGeneralPassport(transactions, trust, acceptances, delegationEvidence)
console.log(report.checks[3].delegation, report.continuity)
```

The example groups fictional inputs for convenience. In a real verifier, configure `trust.delegation` independently. Pin the execution observer, maximum live status age in milliseconds and a map from each grant digest to its accepted issuer status digest. Never import those settings from a transaction or an untrusted evidence bundle. Supply the signed documents separately in the fourth argument.

- Version 6 opts in at deployment and permits issuer, direct or managed initial custody. A delegated `UPDATE` names the delegate as actor and binds `grantDigest`. The issuer signs a direct, time-limited appointment for this asset, passport, subject, profile edition, latest issue or transfer outpoint and `correction` of `/careNote` only. A transfer or managed exit ends that scope. The appointment gives no right to spend, disclose protected data, issue further grants or change restrictions.
- `grants` and `statuses` are keyed by grant digest. `executions` is keyed by the signed record outpoint (`txid:index`). Each entry contains a `statement` and a DER `signature` in lowercase hex. Hash the strict DAG-CBOR statement with SHA-256 to identify the terms or status. The issuer signs grants and status updates. The independent observer signs the grant digest, record outpoint, approval time and signed spend time.
- The issuer's pinned status must cover the spend. Approval and spend must both fall within the grant and request windows, including the start and excluding expiry and effective withdrawal. The example spend at 12:06 UTC remains valid after withdrawal at 13:00. Withdrawal effective at 12:06 would reject that change. Withdrawal alone changes neither the unit nor the passport status.
- Missing evidence or disagreement with the status pin leaves continuity incomplete. Invalid signatures, wrong scope or proven use after withdrawal break the branch. Check the verified prefix and the observed spend separately. An earlier output may already have been spent. Retain the evidence independently for later replay. Public transactions alone do not establish these times.

For each signed statement use `F("dpp-1color@6/" + role, C(statement))` with the signature conventions below. The roles are `grant`, `grant-status` and `execution`. The respective key IDs are `grant ` plus the grant digest, `status ` plus the grant digest and `execution ` plus the record outpoint.

## Verify an exceptional transfer

Run the example with `--report --recovery` or replay `example/exceptional-transfer.json`. BIKE-11 moves from one holder-controlled wallet to another while inactive. This version 7 example requires the current controller to cooperate. It cannot move an output if the spending key is lost.

| Record | Decision | Standing | Open holds |
| --- | --- | --- | --- |
| 0 and 1 | Issue, then transfer to the first holder | Active | None |
| 2 | Holder places a voluntary hold | Inactive | 2 |
| 3 | Issuer raises a formal finding | Invalid | 2 |
| 4 | Issuer reverses the finding and opens a review hold | Inactive | 2 and 4 |
| 5 | Current holder, recovery authority and recipient approve the handover | Inactive | 2 and 4 |
| 6 | Issuer releases the review hold | Inactive | 2 |
| 7 | Original holder authorises release of the voluntary hold | Active | None |

Supply `readGeneralPassport(transactions, trust, acceptances)`. Obtain `trust.recoveryAuthority` independently for the passport. Never trust a key merely because it appears in the record. Without this pin the reader reports `incomplete` at the handover and retains the first five records and evidence of the spend. An incorrect pin or a missing required signature breaks the branch. A public reader with the pin can replay the history, but cannot confirm undisclosed private acceptances.

- The new reason is `recovery` on a `TRANSFER`. Require an inactive unit held directly by the controller, at least one hold, no open finding and no replacement reservation. An active unit uses ordinary transfer. An archived passport is closed. A managed unit must follow its own exit rules.
- Rebuild the holds from the verified prefix. Require one `target` in `event.references` per hold, in the order originally imposed. Require the same status, product, protected commitment and unit, a different controller and independently expected destination, one passport output and the exact fee. Only version 8 permits additional wallet change here. Prior grants tied to the earlier control period end.
- Verify the current controller's actor signature first. The separately pinned recovery authority signs `F("dpp-1color@7/recovery", C(body), actorSignature)` with key ID `recovery ` plus the request ID. The publisher signs `F("dpp-1color@7/publisher", C(body), actorSignature, recoverySignature)` with the usual passport key ID. For version 8 use the matching format in both tags. The body names the recovery authority, which must be distinct from the parties, issuer and publisher.
- The recipient signs a private acceptance of the complete layout. The existing wallet spends the exact input. Subsequent releases need the original imposing party's approval, the publisher's countersignature and the new holder's spend. A transfer never doubles as a release.

This exercise assumes a fixed trusted recovery authority. Retain the applicable independent trust settings for historical verification. A live deployment needs a policy for changes to that authority and independent evidence of when the decision and spend occurred. A verified branch alone cannot establish current permission, legal ownership or access to protected documents.

## Verify wallet funding and change

Run the example with `--report --funded`. BIKE-12 uses processor 8. Each live record carries one satoshi and one unit. The wallet pays from ordinary coins, so repeated updates leave the carrier intact. Retirement consumes the unit and applies the last satoshi towards the fee. The signed receipt remains at output zero.

```js
import { readFileSync } from 'node:fs'
import { readGeneralPassport } from '@bsv/dpp-protocol/one-color'

const file = 'node_modules/@bsv/dpp-protocol/example/funded.json'
const { transactions, trust, acceptances, fundingTransactions } = JSON.parse(readFileSync(file, 'utf8'))
const report = readGeneralPassport(transactions, trust, acceptances, undefined, fundingTransactions)
console.table(report.checks.map(step => step.funding))
```

| Record | Input satoshis in order | Output zero | Change at output one | Fee |
| --- | --- | --- | --- | --- |
| Direct issue | 1,000 | 1 | 997 | 2 |
| Hold | 1 + 12 | 1 | 9 | 3 |
| Release | 1 + 3 | 1 | Absent | 3 |
| Transfer | 1 + 9 + 7 | 1 | 13 | 3 |
| Retirement | 1 + 997 | 0 | 995 | 3 |

The example combines fictional inputs for convenience. An independent verifier needs two separate sources.

- Obtain `trust.feeTerms[requestId]` independently for each action. Retain the agreed `miningFee` with positive integer `satoshis` and `bytes`, and the wallet's expected P2PKH `changeScript`. This example uses one satoshi per 1,000 bytes. Replay uses the original terms, even if the rate has since changed.
- Pass external parents in the fifth argument as a map from transaction ID to raw lowercase hex. The reader checks each referenced transaction ID, output, script and amount. It can resolve earlier change directly from the accepted history. The first deployment coin still comes from the independent `trust.funding` setting. Missing terms or a missing parent leave continuity incomplete. An inconsistent parent or unexpected change breaks the branch.

Input zero spends the trusted deployment coin or the exact preceding record. Each successor requires additional ordinary P2PKH funding. Reject reused inputs, another token, a reordered effect or an extra payment. The recipient's acceptance binds every input in order, including its value, and every output. All spend signatures cover the whole layout.

Price the serialised transaction with a 108-byte unlock allowance per input and round the fee up to a whole satoshi. Return the entire positive remainder to the pinned script at index one. If adding change would leave less than one satoshi, omit it, reprice the smaller transaction and count the full remainder against both fee ceilings. Managed spends and exceptional transfers still require the exact authorised fee. Check the signed size and rate again. The `funding` entry reports total inputs, estimated and signed bytes, fee and change for each accepted record.

This policy covers one change output. A wallet proposing another split or a different fee needs a new review. The reader cannot establish who controls a supplied change script or whether an external coin is still available.

## Follow a General model

Run `bicycle.mjs --report --model` to read `example/model.json`. The six records describe the design `model:CITY-01`. It has its own passport, asset and deployment. No document carries an item serial. Select the model explicitly in the independent expectations. The reader checks that choice against the public product on every record.

The first holder accepts the issue and places a hold. The issuer corrects the original care note while the holder signs the spend. The correction leaves the hold in force. A release targets the hold, the holder transfers the unit to the issuer and the issuer retires it. The two separate recipient decisions and the external funding parent are needed for verified continuity. The history costs 17 satoshis at the example rate.

## Verify a fictional external lot

Run `lot.mjs --report` to read the five funded records in `example/lot.json`. They cover direct issue, hold, release, transfer and retirement. The public product declares 250,000 grams of rice. The fixed supply is one unit until retirement. The verifier cannot establish physical mass, origin of the rice or entitlement to private evidence.

```js
import { openLotProfile } from '@bsv/dpp-protocol/one-color/lot'

// Supply approval independently and carry the exact files as a Map of path to Uint8Array.
const reader = await openLotProfile(approval, files)
const report = reader.read(transactions, trust, acceptances, fundingTransactions)
```

See `example/lot.mjs` for the complete offline call, including `reader.verifyOrigin`. The example supplies a fictional approval in `example/lot-approval.json` and bundle bytes under `example/lot/`. Authenticate the profile publisher, edition, exact binding digest and active or retired status independently. The profile publisher is distinct from the transaction publisher. Neither the bundle nor the approval file proves the publisher's mandate. An optional third argument to `openLotProfile` supplies a destination registry for additional conflict and retirement checks.

The trial binding `dpp-1color-lot@1` extends the rules available to this reader. Existing format 1 item bindings keep their serial-based identity. The lot reader uses the profile bundle descriptor, local file resolver and GS1 parser from `@bsv/dpp-profiles`. It requires the same GTIN (01) and batch or lot number (10) in the stable passport ID, product ID, declared fields and expected subject. The two HTTPS origins may differ. Only canonical uncompressed paths and one uppercase alphanumeric or hyphenated lot number of 1 to 20 characters are supported.

The binding pins the exact lengths and SHA-256 digests of the public product schema, a versioned mass definition and validation examples. Resolution is local. Allow at most 32 files, 32 KiB each and 128 KiB in total. Require a closed, flat schema with bounded strings or safe integers. References can name only supplied scalar definitions. Check the public field list and examples before use. All other fields are restricted. The lot rules exclude corrections, formal findings, managed custody, delegation, replacement and exceptional transfers.

| Report field | Interpretation |
| --- | --- |
| `edition.status = verified` | This reader has the approved rules and their dependencies. Check the signed branch separately. |
| `edition.status = unknown` | An edition or dependency is missing, retired or unsupported. No state is accepted under those rules. |
| `edition.status = failed` | An integrity, publisher, inventory or validation check failed. Inspect `edition.reason`. |
| `continuity` | Independently evaluates the branch against the selected rules. A different signed edition or digest breaks continuity. No General fallback is permitted. |

The preview exports `lot-approval.schema.json`, `lot-binding.schema.json`, `lot-expectations.schema.json` and `lot-report.schema.json` under `@bsv/dpp-protocol/one-color/`. The new report is `dpp-1color-lot-report@1`. The transaction format and wallet processing requirement remain at version 8.

## Follow a replacement, component or transformation

The read-only `@bsv/dpp-protocol/one-color/succession` entry point separates three relationships. A replacement needs a new passport and explicit closure. An association records when one item belonged to another. An allocation accounts for the material that moves between lots. The examples use test keys, synthetic funding and locally supplied evidence. Provision the pinned GS1 files once for component validation.

```sh
node_modules/.bin/dpp-gs1-artefacts fetch
example=node_modules/@bsv/dpp-protocol/example/succession.mjs
node "$example" replacement
node "$example" components
node "$example" sequence --from=A
node "$example" sequence --from=X1
node "$example" interrupted
node "$example" combined
node "$example" partial
node "$example" imbalance
```

| Example | Expected finding |
| --- | --- |
| `replacement` | The held source points to the new deployment. Its removal from the evidence leaves `missing-closure`. |
| `components` | The first wheel was removed and a second installed. The bicycle and both wheels retain their histories. |
| `sequence` | A and B contribute 1,000 kg and 2,000 kg to M. M becomes export lots X1 and X2 of 1,200 kg and 600 kg, domestic lot D of 900 kg and 300 kg of milling loss. Both starting points yield the same six histories. |
| `interrupted` | X1 records `active`. The report is `incomplete` with `missing-issue`. There is no available quantity to rely on. |
| `combined` | A and B directly supply the same three lots and loss. This alternative has five histories. |
| `partial` | P and Q take 350 kg and 250 kg from A. After a separate release, A has 400 kg available against its original declaration of 1,000 kg. |
| `imbalance` | A one-kilogram discrepancy produces `refused` with `mass-imbalance`. |

### General items

Pass the complete set of candidate pairs and independent trust inputs to `reviewGeneralReplacements`. Check both issuer decisions, the exact held source, the new deployment and the spend that closes the source. An individual issue cannot establish exclusive succession.

For `reviewComponents(policy, histories, changes)` supply the independently expected General items and ordered event IDs. A `dpp-component@1` decision binds a parent and component by passport, origin and exact state at the event time. Both controllers sign. The reader validates the EPCIS 2.0.1 `AssociationEvent` against the local schema. `ADD` starts an interval. `DELETE` names that installation and closes it. A component can be installed again after removal. Overlapping installations, inconsistent decisions and cycles fail. An open interval describes the supplied events only.

### Allocation evidence and discovery

Use `await openAllocationProfile(approval, files)` with the independently authenticated `example-rice-lot@2` edition. Check `edition.status`. The first lot edition has no allocation capability. Each lot needs its own independent expectations, including the deployment funding and `issueDestination`. The issuer's later spending destination can depend on the actual asset ID. A blank `assetId` only identifies an intended deployment. Require its pinned origin to recognise the resulting branch.

- `reader.review({ pins, evidence })` takes every observed branch, approval and result receipt. `reader.discover(start, pins, source)` loads connected evidence from one pinned passport ID. Supply asynchronous `source.branches(passportId)` and `source.documents(digest)` functions. Return all observations including disagreements. Index approvals by `allocationDigest(approval)` and receipts by `receipt.result.approval`. The example uses local arrays. Signed references and the committed plan determine which histories to follow.
- Verify each funded version 8 history independently. Reconstruct dependencies in event time order, check the spending inputs across histories, and bind each reservation to a single process. An exact replay counts once. Withhold recognition on a missing decision, changed source, competing history, reused input, conflicting result or cycle. A later decision cannot legitimise an earlier dependent transfer.
- The trial allows up to 64 passports, 64 actions per branch, 64 approvals and 64 receipts. Each process permits 1 to 16 sources and 1 to 16 tracked outputs. Use whole grams of net mass (`GRM`), zero tolerance and at most 1,000,000,000 g per measurement. Each draw plus its remainder must equal the source balance. Total draws must equal all results plus documented milling loss. Every live passport carries one unit at output zero.
- The approval (`dpp-allocation@1`) binds source outpoints, record digests, contributions and remainders, ordered result mandates, evidence digests, intended funding and destinations, the loss and the approval window. Each source spends its exact state into a hold. Each new issue names every held source in order. The receipt (`dpp-allocation-result@1`) binds the approval digest, measurement and confirmation times, all holds and all actual issue outpoints.
- Count the result only after every source has spent its hold under that same receipt. A full draw requires `RETIRE`. A partial draw requires an `UPDATE` with `profile:allocation`, then a separate `release` targeting the original hold before using the remainder. Retain the original measurement.
- Using the signature notation below, `allocationDigest` is `hex(H(C(signedDocument)))`. Sign the plan and result separately. In order, require `source` (issuer) and `controller` for each source, then `issuer` for each output. Use `F("dpp-1color@1/allocation-plan", C({ role, passportId }), C(plan))` and the corresponding `allocation-result` tag with `C(result)`. The key ID is `"allocation " + processId + " " + i` for zero-based position `i`. For an association, each controller signs `F("dpp-1color@1/component-" + role, C(change))` for `parent` or `component` with key ID `"association " + hex(H(C(change)))`.

The preview includes `allocation-binding`, `allocation-expectations`, `allocation-report` and `component-report` schemas under `@bsv/dpp-protocol/one-color/*.schema.json`. Only a verified joint report supplies remaining and available amounts. These are allocations under the fictional rules. The report cannot establish physical origin, actual weights, global completeness, settlement or current spendability. A provider can omit later records. Obtain independent coverage and current spending evidence before acting.

## Verify an independent inspection

The `@bsv/dpp-protocol/one-color/portable` entry point adds two read-only functions. The inspection example uses the pinned GS1 EPCIS 2.0.1 files. Provision them once before going offline. Set `DPP_GS1_ARTEFACTS_DIR` to use an existing copy. The archive omits these files.

```sh
node_modules/.bin/dpp-gs1-artefacts fetch
node_modules/.bin/dpp-gs1-artefacts verify
node node_modules/@bsv/dpp-protocol/example/handover.mjs --inspection
node node_modules/@bsv/dpp-protocol/example/handover.mjs
```

An observer inspected BIKE-12 at 10:15 UTC during the hold. The signed `dpp-epcis-lifecycle@1` claim contains one EPCIS `ObjectEvent` with `OBSERVE` and `inspecting`. The source digest covers the canonical JSON capture. Its `/event` member holds the observation. The other members identify the exact signed state, asset, subject, network and profile edition. Changing the state breaks the binding even if the bicycle is the same.

Pass `verifyInspection(branch, passport, inspection, evidence, verifier)` the raw branch, independent passport expectations and inspection policy, the claim and source bytes, anchor and proof hex, and a verifier with a header source. The observer appointment must cover the observation and signing times. The issuer, publisher and controller of the inspected state cannot serve as independent observer. The separate attestation output commits to the claim. It grants no power over the passport.

The example verifies all ten checks. The inspector reported `conformant`. A signed `non_conformant` observation can also verify. Neither result changes the hold. Only the next signed update releases it. Missing material leaves dependent checks `unknown`. Contradictory evidence gives `failed`. A verified claim establishes what the authorised observer signed. The physical inspection remains a matter of trust.

## Recover a handover

The public example reads a retained copy at 12:20 UTC, verified at 12:30. Obtain the reference facts independently, including the selected transfer, manifest digest, exporter, observer appointment, anchor, photo version, evidence keeper and header source. The example supplies fictional expectations and synthetic roots for repeatability. Never accept a provider's own roots or appointments as independent verification.

```js
import { recoverHandover } from '@bsv/dpp-protocol/one-color/portable'

// files is a Map of public paths to Uint8Array. Keep private inputs separate.
const { report, photo, document } = await recoverHandover(files, policy, {
  verifiedAt, headers, artefactsDir, acceptances, recipient,
})
```

| Evidence | Expected result |
| --- | --- |
| Public files in `example/delivery/public` | Four signed records through the active transfer, profile, proofs, inspection and version 1 photograph verify. The transfer decision remains unknown and delivery incomplete. |
| Separate signed recipient decisions | The reader can verify the transfer. Access to the workshop note and close-up still needs a grant. |
| Intended wallet, keeper's signed grant and current permission | The recipient opens the encrypted note and image. Delivery is complete for this snapshot. |
| Missing or changed required file | Delivery stays incomplete. Check `requiredFiles` separately from the signed manifest and the underlying evidence. |
| Lost promotional image | Only `optionalPhoto` changes. The recipient can still complete delivery. |

The signed inventory fixes the public WebP by versioned path, type, length and digest. A new photograph requires a newly selected inventory. The returned `photo.uhrp` identifies the exact bytes for optional discovery. Keep a separate copy to survive host loss.

The recipient provides a wallet, grant and `entitled` callback. The reader checks the keeper's signature, ciphertext digest, claim, asset, transfer, recipient and validity window before decryption. Permission must be current. Enforce access at the keeper as well. Anyone retaining the ciphertext and decryption keys can bypass an application check, and withdrawal cannot recall earlier copies. Never publish the grant, wallet, recipient decisions or decrypted `document`. Only `report` contains the verification summary. The public transactions still expose pseudonymous keys and their history.

The source checkout tests a fresh recipient wallet with separate test inputs. The preview omits that wallet, the grant and the restricted photograph. The public example deliberately cannot complete delivery by itself. A later retirement exists outside this snapshot. Both `current` and `spendability` stay unknown.

Use `one-color/inspection-report.schema.json` and `one-color/handover-report.schema.json` from the preview package for the two reports. Register the inspection schema before compiling the handover schema.

## Read a General branch

```js
import { readFileSync } from 'node:fs'
import { readGeneralPassport } from '@bsv/dpp-protocol/one-color'

const sample = name => JSON.parse(readFileSync(
  'node_modules/@bsv/dpp-protocol/example/' + name + '.json', 'utf8'
))
const expected = sample('trust')
const hex = sample('transactions')
const publicView = readGeneralPassport(hex, expected)
const withConsent = readGeneralPassport(hex, expected, { 'bike-3': sample('acceptance') })

console.log(publicView.continuity, withConsent.continuity) // incomplete verified
console.log(JSON.parse(publicView.history[0].body.publicJSON).name)
```

**Trust comes from the caller.** The example's `trust.json` stands in for independently authenticated facts. Obtain the funding output, expected deployment, passport, subject, issuer, fixed publisher, controller destinations and fee ceiling independently. A claimant supplying a matching history and its own expectations cannot establish origin. Keep the actual signed bytes for replay.

The type exports are `GeneralExpectations`, `RecipientAcceptance`, `DelegationPolicy`, `DelegationEvidence`, `FeeTerms`, `FundingTransactions` and `GeneralReport`. Use `@bsv/dpp-protocol/one-color/expectations.schema.json` and `@bsv/dpp-protocol/one-color/general-report.schema.json` for the corresponding JSON shapes. Each accepted deployment selects the matching report version, for example `dpp-1color-general-report@4` for version 4. Version 1 and an empty accepted history use `dpp-1color-general-report@1`. Schema validation checks structure. Always replay the transactions to verify the evidence.

- Supply lowercase raw transaction hex strings in order from deployment. The caller selects `item:<model>/<serial>` or `model:<model>` in the expected subject. Encode each component with `encodeURIComponent`. A model has no serial. A missing serial cannot downgrade an item to a model.
- Optional recipient decisions form a JSON object keyed by signed request ID. Only matching entries are checked. Omitting a decision leaves acceptance of that direct issue or transfer `undisclosed` and continuity `incomplete`. An invalid matching entry breaks the branch. Keep real decisions private. No decision, signature or protected document is returned.
- A malformed caller configuration throws a `TypeError`. A missing or changed installed General edition prevents loading the reader. A malformed transaction, wrong edition or failed signature produces a refused branch with the accepted prefix retained.

## Interpret the report

`history` contains accepted public states. `checks` includes an entry for each attempted transaction through the first failure. A check may establish the spend of an earlier output even if the new record fails. `authority` covers the pinned actor and publisher signatures. Check the complete result before treating a record as accepted.

| Continuity | Meaning |
| --- | --- |
| `verified` | The supplied branch and all required decisions pass the supported rules. |
| `incomplete` | The history is empty, a decision is undisclosed, funding or authority evidence is missing or disputed, or a linked replacement needs joint verification. |
| `broken` | A required check failed. Inspect `refusal` and the final check. |

`settlement` and `spendability` remain `unknown`. A valid signature and a locally valid spend cannot identify the winning branch, exclude a later spend or establish network inclusion. This reader has no header or current-output source. Even a verified report gives no permission to sign. An archived record describes a signed retirement on this branch only. A missing unit alone never proves retirement.

## Verification rules for this preview

These rules describe the disposable test format. The processing URI and record identifier remain provisional. The example does not settle wallet deployment policy or authorise production issuance.

1. **Transaction and spend.** Require a canonical version 1 transaction, lock time zero, final input sequences and valid P2PKH spends with signature hash byte `0x41`. Start at the trusted funding output. Thereafter require the preceding record's exact outpoint, locking script and satoshis. Versions 1 to 7 require one input, one passport effect and at most one positive P2PKH change output back to the spending key. Version 8 follows the funding rules above. The fee must be non-negative and within the signed ceiling, which must fit the caller's limit.
2. **Unit and origin.** Decode the canonical binary BRC-162 prefix with `@bsv/templates`. Deploy one fixed unit at output zero with no authority. Check the asset ID against the deployment transaction ID in display order followed by `_0`. Every live successor transfers exactly one unit of that asset to the expected P2PKH destination with positive satoshis. Check output position, amount and script against the signed effect.
3. **Record.** Let `uri` be `https://dpp.example/wallet`. The deploy payload contains `dec = 0`, `req = { [uri]: { version: 1, params: null } }` and `ext = { [uri]: envelope }`. Later live payloads contain only `ext`. The envelope holds `body` and DER byte strings for `actorSignature` and `publisherSignature`. Only a version 7 or 8 recovery transfer adds `recoverySignature`. Require strict DAG-CBOR and exact byte round trips. The example above uses version 1. For versions 2 to 8 set the required processor version to the matching number at deployment. Every body repeats the same format and matching processing requirement and declares network `test`. A retirement has zero units, an empty destination and one zero-satoshi output containing `OP_FALSE OP_RETURN`, a push of the UTF-8 record format followed in the same push by `/retirement` and a push of the encoded envelope.
4. **Linkage.** Record IDs are `txid:index` in display order. An issue omits its future asset ID and predecessor. Every later body binds the asset ID, previous record ID and SHA-256 of the previous encoded envelope. Reject reused request IDs and nonces. Require increasing UTC timestamps with millisecond precision and a later expiry.
5. **Subject.** Require the pinned General manifest and public schema, canonical product JSON, expected subject and the same protected commitment throughout. All public product fields must remain unchanged except for the authorised correction above. Product JSON uses recursively code-point-sorted keys, no whitespace, preserved array order and only strings, booleans and safe integers as scalar values.
6. **Authority.** The issuer authorises corrections and retirement. Versions 6 to 8 also permit a delegate to correct the care note under the rules above. The issuer starts as controller unless version 4, 5, 6, 7 or 8 specifies a different, independently expected first holder. The current controller may place a voluntary hold or transfer when permitted. The party that imposed each voluntary hold retains its release authority. In versions 3 to 8 the issuer authorises findings, reversals and review releases. An open finding permits only further findings and authorised reversals. Each release targets an outstanding hold. Any remaining hold prevents ordinary transfer or voluntary retirement. Versions 7 and 8 allow the recovery described above. A transfer changes both controller and spending destination except for the managed exit described above. Verify the independently pinned publisher at every step. Linked replacement records require separate approval and closure checks before continuity can be established.
7. **Signatures.** Let `C` encode strict DAG-CBOR, `H` compute SHA-256 and `F` concatenate fields each preceded by its Bitcoin VarInt byte length. Use UTF-8 tags, the wallet protocol `[1, "dpp 1color trial 1"]` and counterparty `anyone` for BRC-100 data signatures. The table shows version 1. Substitute the exact record format in each tag for versions 2 to 8.

| Identity | Signed data | Key ID |
| --- | --- | --- |
| Actor | `F("dpp-1color@1/actor", C(body))` | `actor ` plus request ID |
| Publisher | `F("dpp-1color@1/publisher", C(body), actorSignature)` | Passport ID |
| Recipient | `F("dpp-1color@1/recipient", H(C(review)), C(decision))` | `accept ` plus request ID |

For a version 4 direct issue the optional origin confirmation signs `F("dpp-1color@4/origin", C({ network, passportId, issuer, requestId, recordId, recordDigest }))` with key ID `origin ` plus request ID. Use the deployment outpoint and the SHA-256 digest of its encoded envelope, both in the same text representations as the report. For a version 5, 6, 7 or 8 issue to a different holder, use the matching record format in the origin tag. The confirmation is a lowercase DER signature in hex and stays outside the transaction.

The review includes `version`, `lockTime`, ordered `inputs` with `outpoint`, `satoshis` and `sequence`, and ordered `outputs` with `satoshis` and complete `lockingScript` hex. Exclude unlocking scripts and the future transaction ID. The recipient receipt holds `decision` and a lowercase DER `signature` in hex. Its decision fixes `slot = recipient`, `decision = accept`, `decisionAt` from the declared timestamp up to but excluding expiry, and `evidenceDigest = hex(H(C({ publicJSON, protectedDigest })))`.
