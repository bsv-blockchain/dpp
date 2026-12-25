# Start an independent implementation

Implementers can use this starting kit to write the DPP rules in any language without the `@bsv/dpp-*` packages. It defines permitted dependencies, build order and completion evidence. To call the packages from JavaScript or TypeScript, use the faster [application route](../packages/build-an-application.md).

If you want to build a product app with the existing software, [start with the app](../README.md) or [sign your first record with the npm packages](../packages/build-an-application.md).

## Choose which version to test

A fixture is a file of inputs and the answers a reader or writer should give, including cases it must refuse. Choose one target before downloading files. A successful comparison is meaningful only when both parties used the same rules and data.

| Your goal | Use | Check before continuing |
|---|---|---|
| Implement the published beta | The [published release](../reference/release-sets.md#the-current-set) and [checkout below](#before-you-start) | The bundle manifest names `dpp-release-2026-12-6`. Record its source revision and digest. |
| Take part in the version 1.0 trial | The [frozen candidate edition](editions/v1-candidate/README.md) with cases at `5dd12d0` | Use the edition’s ZIP and checksum instructions. Its November inputs differ from the December beta. Both parties must use that same edition. |

To understand one rule before implementing it, [follow a product](../start/follow-a-product.md) and [compare two consecutive versions](../start/architecture.md#how-two-versions-stay-connected). Then [choose the role you need](#pick-your-role).

## Before you start

| Compatibility target | Source and rule |
|---|---|
| Published beta | [`dpp-release-2026-12-6`](../reference/release-sets.md#the-current-set) retains the published native wire formats, frozen profiles and required claims. [Passport exchange](../packages/dpp-credentials.md#passport-exchange) is optional. |
| Earlier beta | `dpp-release-2026-12-4` adds evidence recovery and replica comparison. It retains the wire formats and optional [`did:bsv` issuers](../learn/dids.md) of the earlier `dpp-release-2026-12-3`, published on 13 December 2026. |
| Installed October release | Keep its source revision, fixtures and `managed-custody@1` rules together |
| Both targets | [Release sets](../reference/release-sets.md) |

| Input | Source and scope |
|---|---|
| git and reviewed checkout | [Reviewed example revision](../quick-start.md#get-the-code); includes specifications, contracts and fixtures |
| Node 22 and npm | Your environment, for reference examples beside your results; your implementation needs neither |
| BSV building blocks | An SDK for your language or your own code, listed below |
| Reader | Nothing else: no account, wallet, funds or network |
| Later live writer | A funded BRC-100 wallet and an index that admits your publisher key. Run your own or [register with a compatible hosted index](../deployment.md#registration-and-operator-keys). |

For the December beta exercise, use the following revision of the guides and sources. It selects the published release. For the separate trial, follow the [edition recipe](editions/v1-candidate/README.md) from the start.

```sh
git clone https://github.com/bsv-blockchain/dpp.git
cd dpp
git switch --detach d71cc6b0ec5c174091204edf62b1dcd41d0ee8ed
npm ci
npm run build
```

`npm run build` builds the packages the reference examples import. Your own code never imports them.

## What you may reuse

The rule is in [conformance](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/conformance.md) section 6: an implementation counts as independently tested when it is written by another implementing party and "imports none of this repository's code for the property" it claims.

| You may use | You may not use for a property you claim |
|---|---|
| Any BSV SDK: `@bsv/sdk` for TypeScript, the [Go SDK](https://github.com/bsv-blockchain/go-sdk), the [Python SDK](https://github.com/bsv-blockchain/py-sdk) or another. None of them is this repository's code. | `@bsv/dpp-protocol`, `@bsv/dpp-profiles`, `@bsv/dpp-overlay` or `@bsv/dpp-credentials`, or code copied or translated from them |
| Your language's standard library and general cryptography, JSON, HTTP and JSON Schema libraries | The reference service or a reference example deciding an answer for you: that runs the reference implementation behind your interface |
| The fixtures and vectors, copied unchanged as test data | A fixture edited to make a case pass |
| The specifications, contracts and schemas | |

Write from the specification text.

## What you will implement

A second implementation needs these building blocks. The SDKs above carry BRC-42 derivation, a PushDrop template, BEEF and merkle paths; check your version. BRC numbers identify [BSV Requests for Comment](https://bsv.brc.dev/).

| Building block | Standard | Where the rule is | From a BSV SDK? |
|---|---|---|---|
| secp256k1 keys, SHA-256, ECDSA with DER signatures. Deterministic (RFC 6979) nonces let your signatures reproduce the fixture bytes. | | [Record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) section 5 | Yes |
| Key derivation. Every verification key is a child of a published key for an invoice number such as `1-dpp token v2-<passport_id>`, with counterparty `anyone`, so anyone can recompute it. | [BRC-42](https://bsv.brc.dev/key-derivation/0042), [BRC-43](https://bsv.brc.dev/key-derivation/0043) | [Record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) section 5, [version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) section 5, [rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) sections 3 and 5 | Yes |
| The control proof: a 32-byte scalar showing that one key derives from another (`child = parent + scalar × G`) | [BRC-69](https://bsv.brc.dev/key-derivation/0069) | [Version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) section 6, [custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md) section 4 | The point arithmetic, yes; the rule, no |
| The output layout: a locking key, `OP_CHECKSIG`, the fields as pushes, then a drop tail (`OP_2DROP` per pair of fields, plus `OP_DROP` for an odd count) | [BRC-48](https://bsv.brc.dev/scripts/0048) (PushDrop) | [Record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) sections 2 and 3, [version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) sections 2 and 3, [rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) section 5 for the anchor | To build an output, yes. To read one, no: a general PushDrop decoder accepts outputs a conforming reader must refuse, so the strict reading rules are your own code |
| Signature preimages: plain concatenation for version 1; for version 2 and the anchor, a domain tag and then every item prefixed with its length as a Bitcoin VarInt | | The same sections | No |
| Restricted canonical JSON for the native claim: property names sorted, no whitespace, only string and safe-integer values, duplicate keys refused | | [Rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) section 4; the nested form for the acceptance record is in [managed custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/managed-custody.md) section 3 | No |
| Transactions and BEEF (Background Evaluation Extended Format), the binary form in which an index or a wallet hands you transactions with their ancestors and proofs | [BRC-62](https://bsv.brc.dev/transactions/0062) | [Record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) section 8 | Yes |
| Merkle paths in BUMP (BSV Unified Merkle Path) form, checked against block headers by a header source that answers "valid", "not valid" or "no answer" | [BRC-74](https://bsv.brc.dev/transactions/0074) | [Record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) section 8 | Paths, yes. Headers come from a header service or your own node |
| Chain invariants: the genesis rules, spends of the tip (the newest state), the predecessor and genesis outpoints a version 2 state names, which operation may change which field, nothing after a retirement | | [Record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) section 6, [version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) section 6 | No |
| The verification report: sixteen checks in a fixed order, four statuses, shared reason codes | | [Verification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/verification.md), [report schema](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/contracts/verification-report.schema.json) | No |
| Index requests, to submit a transaction and look records up: only for reading live passports, writing, or the index role | [BRC-22](https://bsv.brc.dev/overlays/0022), [BRC-24](https://bsv.brc.dev/overlays/0024) | [Overlay contract](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/contracts/overlay.yaml) | Clients, yes |
| Wallet calls to sign, fund and send: only for a writer | [BRC-100](https://bsv.brc.dev/wallet/0100) | [Writing lifecycle](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/writing.md) | Use any BRC-100 wallet; [choose a wallet](../operate/wallet-broadcast-proofs.md#choose-a-wallet) |

A reader handles both versions, reading each state under its own version, and a history can mix them. Record version 3, the token carrier, is parked outside the standard ([parked material](../reference/parked/token-carrier/README.md)).

| Layout | Record version |
|---|---|
| Fourteen fields | 1 |
| Seventeen fields | 2 |

## Build in this order

Steps 2 to 5 make a passport reader. Start there whatever you build: every other role checks what it makes or receives with the reader's rules.

1. **See what passing looks like.** At the root of the checkout, run the reference reader:

   ```sh
   node examples/verify-passport.mjs --fixture --version=2 --report
   ```

   No line starts with `FAIL`.
2. **Decode one record.** Read `fixtures/record-v2.json`. Your inputs are `lockingScript` and `custodianKey`, the publisher's identity key. Your code must reproduce `state` (the fifteen data fields), `actorPreimage` and `publisherPreimage` byte for byte, derive `actorVerificationKey` and `publisherVerificationKey`, verify `actorSignature` and `publisherSignature` under them, and refuse all ten scripts in `refusals`. Then do the same for `fixtures/record-v1.json`, whose fourteen fields sign `userPreimage` and `serverPreimage`.
3. **Verify a history.** Read `fixtures/chain-v2.json` and `fixtures/chain-v1.json`: accept the valid states in order and refuse every broken link in each file.
4. **Bind custody evidence.** Read `fixtures/managed-acceptance-v2.json`, the derived-key acceptance record a custodian keeps under `managed-custody@2`. Reproduce its signature, commitment, state binding and refusals. Read `fixtures/managed-acceptance-v1.json` under the superseded direct-signature rule for historical records; the current writer produces only version 2 acceptance records.
5. **Produce the report.** Read every case in `fixtures/evidence-v2.json` and `fixtures/evidence-v1.json` and produce, for each, a report that matches on the parts [run the fixtures](fixture-runner.md#what-a-matching-report-is) lists.
6. **Add the other roles you need**, from the table below.
7. **Report what you did**, as [reporting](reporting.md) describes.
8. **Exchange fresh records** with the reference, as [implementing parties](../contribute/implementing-parties.md) describes. Use the [candidate trial plan](editions/v1-candidate/trial.md) and [provenance record](editions/v1-candidate/provenance.md) for this edition.

Keep the harness in your own language. Record every case, its expected result and your result. Retain both values on a mismatch and identify any cases that did not run. [Run the fixtures](fixture-runner.md) says what each file gives as input, what must match and how to record a difference. [Source gaps](fixture-runner.md#source-gaps)

## Parked: the Python reader

The programme wrote a reader in standard-library Python from the specification text, to show rules becoming code. It was parked on 12 November 2026 with its last passing revision: [parked material](../reference/parked/python-reader/README.md). Its [fixture guide at the last working revision](https://github.com/bsv-blockchain/dpp/blob/c678cf9281168179d16d599e5fdb3846ddbbaf61/fixtures/README.md) records the inputs it used. The same programme wrote it and the reference, so it was engineering evidence that the specification is complete enough, never the organisationally independent implementation version 1.0 needs.

## Pick your role

The [baseline](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/baseline-native-2.json), `native-baseline@2`, is the recommended selection of current formats and the one baseline a claim names; `native-baseline@1` is historical. It lists required ledger rows under `roles.<role>.requires` and tests under `testTargets`, copied below. The ledger, [`conformance/manifest.json`](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json), lists every requirement with its source clause, the roles it binds and its status.

| Role | What it does | Fixtures and tests | Page |
|---|---|---|---|
| Passport reader | Rebuilds a passport's history from transaction bytes and reports what it establishes | `record-v1.json`, `chain-v1.json`, `evidence-v1.json`, `record-v2.json`, `chain-v2.json`, `managed-acceptance-v2.json`, historical `managed-acceptance-v1.json`, `evidence-v2.json` | [Passport reader](roles/passport-reader.md) |
| Attestation verifier | Checks a signed claim and its on-chain anchor | `attestation-anchor-v1.json`, `fixtures/vectors/dpp/attestation-anchor/`, the active anchor cases of `evidence-v1.json` and the historical `anchor-v3.json` | [Attestation verifier](roles/attestation-verifier.md) |
| Attestation issuer | Signs a claim about a product, such as a repair | `attestation-anchor-v1.json` | [Attestation issuer](roles/attestation-issuer.md) |
| Passport writer | Builds each new state, checks it, announces it, sends it, proves it and keeps it | The record and chain files, with the test keys published beside them so your writer reproduces the pinned bytes ([run the fixtures](fixture-runner.md#the-vector-form)); then a self-report, one sentence per rule of [writing](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/writing.md) section 11 | [Passport writer](roles/passport-writer.md) |
| Registry | Validates, stores and serves signed claims | `contracts/registry.yaml`, `attestation-anchor-v1.json` | [Registry](roles/registry.md) |
| Index (the overlay role) | Admits passport and anchor transactions and answers lookups | `contracts/overlay.yaml`, `attestation-anchor-v1.json`, `chain-v2.json`, the files under `fixtures/vectors/` | [Overlay](roles/overlay.md) |

One program can fill several roles; each role is claimed separately. The fixture files are in [`fixtures/`](https://github.com/bsv-blockchain/dpp/tree/5dd12d0703354bbbcf8510c3869c4a74dee97206/fixtures).

## When you are done

For each role you claim:

1. Every fixture case of the role gives its expected result from your own code, refusals included ([run the fixtures](fixture-runner.md)).
2. A writer also has one sentence per rule of writing section 11 ([passport writer](roles/passport-writer.md#prove-it-the-writers-self-report)).
3. Publish a capability document describing support and exclusions ([declare what you support](reporting.md#declare-what-you-support)). Include `capabilitiesVersion`, `implementation`, `roles`, `protocols`, `profiles`, `representations`, `proofSuites`, `anchorFormats` and `unsupported`. For services, fill `topics`, `services`, `publisherPolicy`, `synchronisation` and `limits` where applicable. It is a support claim, not proof of conformance.
4. Retain the fixture file and case, expected result and your result. Give one sentence per check, with no score, and submit the report as [send it](reporting.md#send-it) describes.
5. Optionally, exchange fresh records with the reference ([implementing parties](../contribute/implementing-parties.md)).

## Where the material is

| Material | Source |
|---|---|
| Rules and participation | [Specification index](../reference/specifications.md), [governance](https://github.com/bsv-blockchain/dpp/blob/5dd12d0703354bbbcf8510c3869c4a74dee97206/GOVERNANCE.md) |
| Interfaces | [Contracts](../reference/contracts.md) |
| Bytes and test cases | [Fixture guide](https://github.com/bsv-blockchain/dpp/blob/5dd12d0703354bbbcf8510c3869c4a74dee97206/fixtures/README.md) |
| Requirements and their status | [Ledger](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json) |
| Industry profile data | [Frozen profiles](https://github.com/bsv-blockchain/dpp/blob/5dd12d0703354bbbcf8510c3869c4a74dee97206/packages/dpp-profiles/frozen.json) |

For the candidate trial, obtain and verify the [candidate edition](editions/v1-candidate/README.md). For a fresh data-only bundle of your own checkout, follow the steps below.

1. For the December exercise, confirm `git rev-parse HEAD` matches the revision in [setup](#before-you-start) and assemble the bundle at the checkout root.

```sh
node scripts/implementer-bundle.mjs
```

2. At that revision expect 382 files. If you see 315 files and `dpp-release-2026-11`, check the target before proceeding. Retain the file count, source release set `dpp-release-2026-12-6`, source revision with `(committed)` when the working tree was clean, and archive SHA-256.
3. Inspect the bundle before using it:

| Item | Location or contents |
|---|---|
| Guide links | Open a specification, contract, fixture or ledger from this guide to read the edition in the extracted archive. Historical citations and links to external tools retain their original destinations. |
| Output | `release/implementer-bundle/`, with the archive beside it |
| Entry point | No root README. Start with `bundle-manifest.json`: source revision, working-tree state, release selection and every file's digest. Then open `docs/implement/README.md`, this page. |
| Rules and tests | Specifications, contracts, fixtures in every published form, baselines, ledger, schemas and selections |
| Supporting material | Example capability document, frozen profiles, sector bindings and vectors, guides and the credentials package README. The root carries `LICENSE`, `NOTICE`, `PATENTS`, `GOVERNANCE.md` and `SECURITY.md`. Each sector directory includes the upstream notice for the files it carries. |
| Source checkout | Use the checkout for the reference runtime, fixture generators, conformance scripts and runnable applications. For a bundle with `sourceState: working-tree`, reproducing its bytes requires the corresponding local changes as well as the recorded source revision. |

Next: [run the fixtures](fixture-runner.md).
