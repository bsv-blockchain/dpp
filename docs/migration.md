# Migration

Application teams and index operators can use this guide to rehearse and roll out a package upgrade, record version 2 writes, a new industry profile or the move off a retired one. Treat each as a separate migration: package upgrades never rewrite existing records.

## Before you start

Record the running configuration and obtain these inputs before changing it:

| Input | Source |
|---|---|
| Recoverable data and old configuration | Retain the environment and lockfiles; [fetch, check and restore an export](operate/export-import-recovery.md#restore-a-passport-from-the-complete-export). |
| Rehearsal environment | A scratch index admitting the live publisher keys; separate old/new source checkouts in an empty working directory. Examples use their own checkout builds. |
| Tools for source commands | Node 22 or later, npm and git; install and build the selected checkout before running examples. Historical reproduction uses the specified revisions, not the current source. |
| Package versions | Your lockfile, or `npm ls @bsv/dpp-protocol @bsv/dpp-core @bsv/dpp-profiles @bsv/dpp-overlay @bsv/dpp-credentials @bsv/sdk` in your project |
| The release set they belong to | [Release sets](reference/release-sets.md) |
| What an index runs and admits | Its `GET /capabilities`: `implementation`, `protocols`, the custody profile and `publisherPolicy` ([check a service before you connect](learn/versions-and-compatibility.md#check-a-service-before-you-connect)) |
| An index's settings | Its environment file: `SERVICE_IDENTITY_KEY`, `PUBLISHER_POLICY_FILE` or `PUBLISHER_POLICY_JSON`, `ACCEPTANCE_COMMITMENT`, `CONTROL_AUTHORITIES` ([run a service](operate/README.md)) |
| The record versions you hold | The operations the reader prints for each passport: version 2 uses `ISSUE`, `UPDATE`, `TRANSFER` and `RETIRE` |
| The profiles your records declare | The `profile` and `profile_version` in each state's public payload |

## Upgrade to the current beta

[Install the npm packages](packages/README.md#install-from-npm) for `dpp-release-2026-12-6` together where used. Protocol and profiles use `0.3.0-beta.14`, credentials uses `0.2.0-beta.11` and overlay uses `0.4.0-beta.19`. Keep SDK `4.1.2`. The [starter](packages/create-dpp-app.md#create-your-project) `0.1.0-beta.10` pins these versions for new projects.

For [passport exchange](packages/dpp-credentials.md#passport-exchange), update the exact package pins and lockfile together. Preserve existing signed downloads and their status lists. Issuing a new credential requires its own approved grant and signer.

### Update an existing starter app

Updating the generator leaves previously created applications unchanged. For apps with the SHACL engine, merge the following entries into `overrides` in the workspace root `package.json`. Preserve unrelated overrides. These temporary pins move three RDF readers to `htmlparser2` 11 while their own dependency ranges still select version 10 and `domutils` 3.

```json
{
  "overrides": {
    "@comunica/actor-rdf-parse-html@5": {
      "htmlparser2": "11.0.0"
    },
    "rdfa-streaming-parser@3": {
      "htmlparser2": "11.0.0"
    },
    "microdata-rdf-streaming-parser@3": {
      "htmlparser2": "11.0.0"
    },
    "domutils@4": "4.1.2"
  }
}
```

After updating the API dependencies, run the following in the app root. Review the lockfile, including any nested copies. The RDF readers should resolve `htmlparser2@11.0.0` and `domutils@4.1.2`.

```sh
npm update htmlparser2 --package-lock-only --ignore-scripts --no-audit --no-fund
npm ci
npm ls --all --omit=dev htmlparser2 domutils
npm run typecheck
npm run build
npm test
```

For self-hosted services, take the image block from `deploy/operator.env.example` and `deploy/compose.yml` from the same [release](reference/release-sets.md#compatibility-matrix). Keep your service keys, network and database settings.

## Check the wallet and delivery

Call `validDestinationProposal(candidate, request, at)` before prompting the wallet. To check the wallet separately, call `assertWalletNetwork(wallet, request.network)`. Existing four-argument calls to `proveHolderDestination` keep their behaviour. Pass `{}` as the fifth argument to require the network check during signing, or `{ checkpoint }` to also verify a trusted block header.

Keep `inspectHolderDestination` and its linkage check for initial acceptance. A recipient who has independently checked the destination key can replay `verifyDeliverySignature(candidate, request, at, signature)`. A valid signature alone cannot establish current ownership or inclusion.

## Keep DID networks separate

In credentials `0.2.0-beta.10`, callers that pass a fresh result from `createDidBsvResolver()` directly to `didBsvAuthorisesAssertion` can keep their existing code. If you store results or construct fixtures, `DidBsvResolution` now includes `network: 'main'` and `DidBsvResolution<'test'>` includes `network: 'test'`.

Keep the network with each DID and version in storage and cache keys. A bare DID cannot identify the network of an old result. Resolve it again using the trusted resolver for the intended network. If the network is unknown, leave the binding unresolved. Use the [testnet helpers](packages/dpp-credentials.md#resolve-a-lifecycle-issuer) only in isolated tests.

Keep the result shape intact when caching it. Mainnet retains `historical`. Testnet uses `selection: 'current' | 'historical'` and omits `historical`, so even the beta.9 mainnet helper refuses a serialised testnet result. Never add `historical: false` to a testnet result. Upgrade the resolver and helper together.

For an existing starter, apply the registration changes to the API, store, worker and web app together. Start the MongoDB store to create the unique registration index before accepting requests. Older interrupted writes have no authenticated receipt and still use operator recovery. Back up the original database for receipt recovery. Portability exports omit the account-specific metadata.

## Adopt the starter catalogue

Starter `0.1.0-beta.10` includes the catalogue. A previously generated application owns its source. Installing newer runtime dependencies alone leaves its routes, forms and database adapters unchanged.

1. Generate a separate project with the intended starter. Compare the API, web workspace, environment example and tests. Integrate the changes together, preserve your settings and install the workspace dependencies with the matching release set.
2. Rehearse with a copy of MongoDB. Stop writers, settle interrupted sends on the source and retain a database backup. The new store creates unique indexes for GTINs and registration receipts. Existing standalone items retain their identifiers. The application cannot infer an approved revision or lot from an old serial.
3. Use a catalogue-aware source and destination for a full authorised export and restore. Keep the original network, passport host and GS1 prefix. Move accounts separately and verify the licence before restoring a brand's allocation settings. Old exports have no catalogue to restore. Account-specific registration receipts stay with the original database.
4. Check a draft, a published product with no units and an issued serial after a new publication. Confirm an unknown serial supplies no passport link. Check lot membership in the private brand view and repeat the restore to confirm the records are unchanged.

The catalogue retains the current edit, last publication, lot details and the snapshots used for registration. It cannot recover discarded edits. Publishing products or lots makes no transaction and does not change existing signed records.

## Test evidence recovery and replica comparison

The [23 December release](reference/publication-history/beta-16-publication.md) introduced evidence recovery and replica comparison. Use the [matching packages and operator images](reference/release-sets.md#compatibility-matrix) for this release. Keep the original signed bytes and checkpoints. Compare full histories and current outputs on all three topics. Treat missing history, issuer authority and current status as separate findings. Reconcile uncertain transaction outcomes before any retry.

## Check `did:bsv` issuer authority

The [13 December npm release](reference/publication-history/beta-15-publication.md) already supports `did:bsv`. Existing `did:key` claims need no migration.

To use [`did:bsv`](learn/dids.md) for a native or EPCIS lifecycle claim, set `issuer` to `did:bsv:` followed by the mainnet issuance transaction ID in 64 lowercase hexadecimal digits. Set `issuerKeyDid` to the `did:key` of the BRC-42 parent of the signing key.

Signature verification makes no network request. In your authority check, verify that the applicable DID document authorised the parent key under `assertionMethod` at signing time. Check the issuer's permission for the claim separately. For native claims, use `identity` and `issuerKey` in `authority.verify`. A `claimIssuers` entry alone leaves the `did:bsv` binding unknown. For EPCIS, check `issuer` and `issuerKey` in `authorityResolver`.

## Move to the December set

The 12 December overlay update introduced the following checks, retained in the 13 December release. A missing or malformed block header returns HTTP 503. A valid header with a conflicting Merkle root returns HTTP 400. The default callback deadline is four seconds. A storage operation may still finish after a timeout. Check the stored proof on the same index before retrying.

The current beta `dpp-release-2026-12-6` retains the optional issuer checks added in the earlier [13 December release](reference/publication-history/beta-15-publication.md). The upgrade preserves stored records, wire formats, contracts and profiles. Record versions 1 and 2 remain on PushDrop.

1. **Move the packages and the SDK together.** Install `@bsv/dpp-protocol@0.3.0-beta.14`, `@bsv/dpp-profiles@0.3.0-beta.14`, `@bsv/dpp-credentials@0.2.0-beta.11` and, when you embed the index, `@bsv/dpp-overlay@0.4.0-beta.19`, with `@bsv/sdk@4.1.2` declared at exactly that version. A second SDK copy has incompatible types. Code that calls the SDK directly moves from 2.8.10 to 4.1.2 under the SDK's own release notes.
2. **Move the index's engine.** `@bsv/dpp-overlay` now depends on `@bsv/overlay@2.8.2`, `mongodb@7.9.1` and, optionally, `@bsv/wallet-toolbox-client@2.18.0`. Declare the same `@bsv/overlay` version where you import its `Engine`.
3. **Name peers by HTTPS.** Every `SYNC_PEERS` entry must be an HTTPS URL without credentials, query or fragment, and the index refuses to boot on any other. A discovered peer is held to the same rule.
4. **Give proof ingestion a chain tracker.** A pushed proof is checked against block headers. An index configured for scripts only answers 503 to it.
5. **Use Node 22.19 or later with `@bsv/dpp-credentials`,** which `undici@8.13.1` needs.
6. **Pull the index image by its new name.** The preset's index image is `dpp-index`, after the command it runs. `dpp-overlay`, its former name, is deprecated: it holds only the November index image, receives no later image and is to be removed. For the earlier images with overlay beta.15 and profiles beta.11, take `deploy/compose.yml` and the image block of `deploy/operator.env.example` from the [12 December deployment files](https://github.com/bsv-blockchain/dpp/tree/ffd9f723728d89659d5f4598ba9fcdfbd37ae991/deploy) together. The `overlay` service, `OVERLAY_IMAGE_DIGEST` and the Compose project name are unchanged, so the `mongo-data` volume is kept.
7. **Check the starter pins.** `@bsv/create-dpp-app@0.1.0-beta.10` selects overlay `0.4.0-beta.19` and the other packages in this set. For an existing app, update the API dependencies and lockfile, record the new release set and rerun the application tests. To adopt the redesigned pages, generate a separate project and compare the templates before carrying over local changes.

## Move to the November release

The four runtime packages of `dpp-release-2026-11` and the application starter were published to npm on 27 November 2026 ([receipt](reference/publication-history/beta-12-publication.md)). Install the [exact versions from npm](packages/README.md#install-from-npm); the superseded October set stays on npm at its [receipt's versions](reference/publication-history/beta-11-publication.md).

| Component | Version |
|---|---|
| Protocol and profiles | `0.3.0-beta.10` |
| Overlay | `0.4.0-beta.13` |
| Credentials | `0.2.0-beta.6` |
| Application starter | `0.1.0-beta.2` |
| Index starter | Retired; the index runs from the Compose preset |

1. **Upgrade readers first.** Verify `dpp-managed-acceptance@1` with its original direct-signature rule and `@2` with derived keys. Keep historical records and commitments unchanged.
2. **Change custodian signing.** Supply a BRC-100 wallet to `signManagedAcceptance` through the state-signing `DataSigner` interface, replacing direct identity-key signing and the `AcceptanceSigner` interface, which is gone. It writes only version 2, under `[1, 'dpp managed record v1']`, `requestId` and counterparty `anyone`. With `ACCEPTANCE_COMMITMENT=required`, the index declares `managed-custody@2`.
3. **Retain authorisation evidence.** Include acceptance records in evidence packages. The holder instruction record is parked outside the standard, so nothing commits to one, and an index refuses to boot with `INSTRUCTION_COMMITMENT`, `OWNER_CONSENT` or `TRANSFER_AUTHORITIES` set; name recovery keys in `CONTROL_AUTHORITIES`. Rehearse transfer, update and retirement using the exercises below.
4. **Update claims and policy.** Native `recordId` is an outpoint, `<txid>:<outputIndex>`, in every claim you sign; `verifyLifecycleClaim` still reads claims signed earlier with the transaction identifier alone, and a registry that must refuse them at intake tests `RECORD_ID_PATTERN` itself. A claim carries no evidence facets: `signLifecycleClaim` refuses an `evidence` property as an unsupported field, and `LIFECYCLE_EVIDENCE_FACETS`, `LifecycleClaimEvidence` and `LifecycleEvidenceFacet` are gone. Supply `profilePayloadValidator(ajv)` as the report's `payloadValidator`. Schema checks can fail where published readers returned `unknown`.
5. **Choose write access.** Per-publisher tokens, `dpp-index connection` and optional `POST /register` are new in this release. The retired index starter copies operator-wide tokens; this release has no index starter, and the Compose preset issues each application its own tokens. Move a generated index project to the preset as [the retired starter's page](packages/create-dpp-index.md#move-a-generated-project) describes.
6. **Check credential imports.** The credentials package, `0.2.0-beta.6`, still exports external credential verification from `./exchange` and the EPCIS source helpers from `./epcis-source` and the root, but nothing of the parked VSC profile, its proof suites or its EPCIS mappings. Every such export is gone, among them `verifySeal`, `issueSealEd25519`, `issueSealBbs`, `parseSealBytes`, `verifyCredentialProof`, `verifyCredentialStatus`, `createDocumentLoader`, `mapEpcisEvent` and `mapEpcisEventWithReport`, and the `Seal` and `SigningKey` types; `readEpcisSourceReference` and `EPCIS_MAPPING_PROFILES` also leave `./epcis-source`. The credentials guide lists [every removed name](packages/dpp-credentials.md#removed-names). A project that imports one stays on credentials `0.2.0-beta.5` ([parked profile](packages/dpp-credentials.md#parked-the-vsc-compatibility-profile)).
7. **Move off the owner-signed transfer and instruction options.** Control authorities now default to none. A reader, report or topic manager that passed `ownerConsent: { authorities }` passes the same keys as `controlAuthorities`, or a version 2 state those keys made with an empty `control_linkage` fails `linkage` as `control-not-proven`; an index that set `TRANSFER_AUTHORITIES` without `CONTROL_AUTHORITIES` moves the keys to `CONTROL_AUTHORITIES`. The protocol package, `0.3.0-beta.10`, drops `checkOwnerConsent`, `OWNER_CONSENT_REFUSALS`, `OWNER_LINKAGE_KEY`, `INSTRUCTION_COMMITMENT_REFUSAL`, the per-state `ownerConsentValid`, the evidence's `instructionRecords` and every instruction export, among them `signManagedInstruction`, `inspectManagedInstruction`, `bindInstructionToState`, `instructionCommitment` and `MANAGED_INSTRUCTION_FORMAT`. The `ownerConsent` and `managedInstruction` options leave `VerifyChainOptions`, `EvidencePolicy`, `DppAdmissionOptions`, `EvidenceExportRequest`, `NodeComponents` and `CapabilityInput`, and `ownerConsentPolicy` leaves the overlay. `normaliseTransferAuthorities` is now `normaliseControlAuthorities`, the `ChainFailureKind` `consent` is `commitment`, and `StateInspection.consentError` is `commitmentError`.
8. **Stop reading and writing record version 3.** The token carrier is parked ([parked material](reference/parked/token-carrier/README.md)). The protocol package reads versions 1 and 2, `parseDppOutput` returns no `carrier`, and every version 3 export is gone, among them `checkCarrier`, `CARRIER_REFUSALS`, `tokenIdOf`, `carrierPrefixChunks`, `carrierPrefixFor`, `tokenIdWireBytes`, `tokenIdFromWireBytes`, `fieldsToStateV3`, `actorPreimageV3`, `publisherPreimageV3`, the version 3 and carrier constants, and the `DppStateV3`, `DppStateDataV3`, `SeventeenFieldState`, `SeventeenFieldData` and `CarrierPrefix` types; code that named `SeventeenFieldState` uses `DppStateV2`. The index has no `tokenId` lookup and declares no `dpp-record` version `3`.
9. **Sign evidence packages from the exporter identity.** Every exporter names its identity key as `exporter.id` and signs each passport's package with that key's BRC-42 child for `[1, 'dpp evidence package v1']` and the passport identifier; `evidencePackageSigner` and `evidencePackageSigningKey` in the protocol package compute it. An index refuses to boot with `EXPORT_SIGNING_KEY`: move its value to `EXPORTER_PRIVATE_KEY`, which keeps the exporter identity readers hold, or set a new key there. The capability document names its public key as `exporterIdentityKey`, and readers pass `evidencePackageSigner(exporterIdentityKey, passportId)` as `expectedSigner`. A package an index on an earlier release signed names its raw key as both `exporter.id` and `signature.signer` and still inspects with that key as `expectedSigner`, so keep publishing the key while readers hold such packages. `startOverlayService` takes `exportIdentityKey` in place of `exportSigningKey`. The complete export, `GET /evidence-export`, and `GET /history` are reference features of the overlay package, outside the contract; the part schema moved from `contracts/` to `packages/dpp-overlay/schemas/evidence-export.schema.json`, which the overlay package ships under `schemas/`, so `@bsv/dpp-protocol/schemas/` no longer carries it.
10. **Read the contracts as minimums.** The overlay contract has a core, `x-dpp-core-version` 1, and versioned extensions; `X-Admission-Refusal` codes are informative. The registry contract lists the seven operations every registry serves, and a client that uses a registry's other routes relies on that registry's own documentation. The application interoperability contract is gone: EPCIS import routes are the reference application's own.
11. **Accept report version 2.** `reportVersion` is `2`, and the shared reason codes nothing produces any more are gone: `carrier-prefix-invalid`, `token-id-mismatch`, `consent-not-proven` and `resource-limit`. A consumer that checks `reportVersion` accepts `2` and validates each report under its own version's schema; a stored version 1 report validates against `contracts/verification-report-v1.schema.json`, also shipped as `@bsv/dpp-protocol/schemas/verification-report-v1.schema.json`.
12. **Find the projection schemas in the profiles package.** Passport projections are a reference feature of `@bsv/dpp-profiles`, outside the standard ([parked specification](reference/parked/passport-projections/README.md)). `projectPassport` and its helpers are unchanged, but `passport-source.schema.json` and `passport-projection.schema.json` moved from `contracts/` to the profiles package's `schemas/`, so `@bsv/dpp-protocol/schemas/` no longer carries them and `@bsv/dpp-profiles/schemas/` does. No export changed. The drafts `battery@3`, `textile@3` and `textile@4` were parked on 12 November 2026 and are retired with the other sector profiles in step 14, and the publisher policy chain, write tokens, registration operations and synchronisation are reference features the [overlay package guide](https://github.com/bsv-blockchain/dpp/blob/1d610d7a66ab571756cb406b8654f0751e924036/packages/dpp-overlay/README.md#operator-features) documents. The `federated-operators@1` manifest now has the status `parked`, which the operator profile schema admits, and `checkSelection` names it parked in a note; a claim on it is refused as before.
13. **Provision the GS1 files before validating EPCIS.** GS1 publishes its EPCIS and resolver schemas and contexts under its own terms, so the packages no longer contain them. Run `npx dpp-gs1-artefacts fetch` once per deployment, or call `await provisionGs1Artefacts()` from `@bsv/dpp-credentials` before the first `validateEpcisDocument`. Until the pinned schema is in the folder, `validateEpcisDocument` throws `Gs1ArtefactUnavailableError` and returns no findings. Code that read `artifacts/epcis/*` from the credentials package or `schemas/gs1/*` from the profiles package reads the provisioned folder through `readGs1Artefact`, and `EPCIS_ARTEFACTS` entries carry `fileName` and `provisioned` in place of `path` and `carried`. [GS1 files](packages/dpp-credentials.md#gs1-files) covers the folder, `DPP_GS1_ARTEFACTS_DIR` and the route without network access.
14. **Move off the retired sector profiles.** `battery@2`, `battery@3`, `battery@4` and `textile@1` to `textile@4` are retired. From this release, the application starter issues nothing under them, the profiles package prepares and validates nothing under them, and a reader reports a record that declares one as `unknown` with the cause `profile-retired`. An index does not judge profiles, so it still admits a state that another writer issues under one. Write battery and textile data under `eu-battery@2` and `eu-textile@2`, and follow [move off the retired sector profiles](#move-off-the-retired-sector-profiles). There is no converter. `general@1` and `general@2` are unaffected.
15. **Write EPCIS import records at version 2.** `contracts/epcis-import.schema.json` is version 2 of the import record. It requires `requestDigest`, `idempotency`, `documentValidity` and `limits`, and each event may name its `observation` and its conflict's `conflictId` and `resolutionId`. A store that keeps import records writes `importVersion` `2` for every new import and leaves stored version 1 records as they are: they validate under `contracts/epcis-import-v1.schema.json`. The other durable records of an exchange have `contracts/epcis-exchange-records.schema.json`. `@bsv/dpp-credentials/epcis-exchange` writes all of them ([durable EPCIS import](packages/dpp-credentials.md#durable-epcis-import)).
16. **Pin the preset's images, or build them.** `deploy/compose.yml` no longer builds the index and no longer reads `OVERLAY_IMAGE`: it pulls the index, the validator service and MongoDB 7.0.48 each by digest. Copy the image block, the lines from `# >>> images` to `# <<< images`, from the new `deploy/operator.env.example` into your `deploy/operator.env` and remove `OVERLAY_IMAGE`. The image block contains both digests once a set's images are published; the November digests are in the [release guide](reference/release-sets.md#images). Use the [source build](operate/README.md#build-from-source) to run changes from your checkout. Your `mongo-data` volume is kept. The preset now also starts a validator service, which the index does not use; name `overlay` at the end of the `up` command to leave it out. A second operator's file changes the same way.

From the root of a built checkout, run the [offline exercises](quick-start.md#check-the-test-passports-offline):

```sh
node examples/verify-passport.mjs --fixture --version=2 --report
node examples/lifecycle-v2.mjs
```

Expect no `FAIL:` or `FAILS:` lines and exit status 0. The lifecycle exercise ends `Every sentence above holds.` No wallet, funds or network is needed; fixture inclusion remains pending or `unknown`. Stop on an unexpected failure before changing the deployment.

The [managed-custody specification](https://github.com/bsv-blockchain/dpp/blob/b60cfb8eb2a71a82765c64ade9e10cb42c3b2af1/spec/managed-custody.md) records the signature rules and compatibility boundary. Both implementing parties accepted the version 2 signed shape in writing on 10 December 2026 ([wire acceptances](contribute/wire-acceptances.md)). Testing these changes does not upgrade the hosted services or establish a completed cross-implementation trial.

## Configure lifecycle issuance grants

Before upgrading an application that issues EPCIS lifecycle claims, configure grants for the accounts and products it may sign for. Each grant identifies the issuer DID and public key, one passport, the asserted role and purpose, and the UTC validity interval at the EPCIS event time. The generated starter checks all bound passports before it asks the wallet to sign. Existing claims retain their signed scope and can be read even when the reader has no grants. The [starter guide](packages/create-dpp-app.md) gives the file format and configuration.

Library callers of `signEpcisLifecycleClaim` must provide the schema check, product identity evidence and authority resolver for the proposed claim through its options. Required custom extensions also need their governing rules. A failed or unavailable check stops the signing call.

## Move off the retired sector profiles

The manifest profiles `battery@2`, `battery@3`, `battery@4`, `textile@1`, `textile@2`, `textile@3` and `textile@4` are retired from 14 November 2026, in `dpp-release-2026-11`. The cutover is clean: no converter, no compatibility layer and no reader of the retired rules. `general@1` and `general@2` are unaffected.

| Retired | Current edition for new passports |
|---|---|
| `battery@2`, `battery@3`, `battery@4` | `eu-battery@2` |
| `textile@1`, `textile@2`, `textile@3`, `textile@4` | `eu-textile@2` |

Each replacement is a profile held by a binding that `@bsv/dpp-profiles` ships: a JSON-LD product document for one serialised item, checked by SHACL shapes and split into a public and a restricted part ([EU battery and textile bindings](profiles/eu-sector-bindings.md)). It is another data model under its own identifier, not a later version of the retired profile.

The first replacement bindings, `eu-battery@1` and `eu-textile@1`, remain available for reading and maintaining passports issued under them. Their identifiers and bytes stay fixed. The starter offers version 2 for new passports in these sectors.

### What breaks

| If your code does this | With the November packages it gets this |
|---|---|
| Validates a state's payload with `profilePayloadValidator` or `bindingPayloadValidator` and the payload declares a retired profile | `unknown`, `schema-unavailable`, with `detail.cause` `profile-retired` and `detail.replacedBy`. It was `pass` or `fail` before. Every other check of the report is unchanged |
| Calls `missingRequired`, `missingRequiredV2`, `reviewProfileData` or `projectPassport` with a retired profile | A thrown `ProfileRetiredError`, whose `code` is `profile-retired` |
| Calls `prepareBoundPayload` with a retired identifier, or registers a binding under one | `{ ok: false, code: 'profile-retired' }` |
| Calls `registry.resolve('battery', 2)` or reads `registry.list()` | `undefined`, and the profile is not listed. `registry.status('battery', 2)` answers `{ state: 'retired', profile, replacedBy }` |
| Calls `checkSelection` with a retired `industry` | The conflict `industry-retired`, for reading, writing and a claim alike |
| Iterates `PROFILE_IDS` to decide what to offer or validate | The list still holds every published manifest, the retired ones included. Use `SUPPORTED_PROFILE_IDS`, and `RETIRED_PROFILE_IDS` for the retired ones |
| Reads a retired manifest's `status` to decide whether it is current | The member still reads `current` or `draft`, because a frozen file never changes. Use `isRetiredProfile` |
| Runs `node examples/sample-payload.mjs` with a retired profile | `profile-retired`, the replacement, and exit status 2 |
| Issues, updates, hands on or retires a passport under a retired profile in an application from the starter, or signs a claim for one | A refusal with `profile-retired`, HTTP 409 over the API, before anything is signed. `GET /api/profiles/<retired>` answers 410, and the profile is not offered |

### What does not change

| Unchanged | Detail |
|---|---|
| The retired definitions | The manifests, generated schemas, consumer documents and mapping inventories stay in the package byte for byte, and `frozen.json` still verifies every file. `readManifest`, `readManifestAny`, the schema readers, `fieldsFor`, `fieldsForV2`, `compareProfiles` and `mapNativeOperation` still read them, as history |
| Signed records | A state or claim that declares a retired profile keeps its bytes and its signatures still verify. A record on the blockchain cannot be erased |
| The verification report | No reason code and no report schema changed. Signatures, linkage, inclusion and anchors are checked as before |
| What an index admits | An index does not judge profiles. It admits a state on its structure, signatures and lineage, as before, whatever profile the payload declares. The refusal to write is the application starter's and the profiles package's: a writer built on `@bsv/dpp-protocol` alone can still issue a state under a retired profile, an index admits it, and a reader reports it as unsupported |
| `general@1`, `general@2` and every binding | Written, read and validated as before |

### Steps

1. **Find what you hold.** List the passports whose payload declares a retired profile: the `profile` and `profile_version` stamps of each state, or the `profile` member of each journal record in an application from the starter ([list what would be affected](operate/retired-profile-records.md#list-what-would-be-affected)).
2. **Decide what each record is.** A demonstration record is disposable: leave it, or clear it from your own deployment with [clear retired-profile demonstration records](operate/retired-profile-records.md). For a real product, keep the record. It stays verifiable in every respect but its profile.
3. **Upgrade readers first.** Deploy the November packages to readers and check that a retired record now shows `unknown` under `schema` with the cause `profile-retired`, and that your interface says the profile is retired where it used to show a pass or labelled fields.
4. **Change what you offer.** Replace `PROFILE_IDS` with `SUPPORTED_PROFILE_IDS` wherever you list profiles to write under, and remove the retired profiles from forms, defaults and configuration.
5. **Write under the replacement.** Install the three engine libraries, register the bundled bindings and build each product document in the replacement's data model ([register a profile and validate a payload](packages/dpp-profiles.md#register-a-profile-and-validate-a-payload)). A product you still issue for gets a new passport under `eu-battery@2` or `eu-textile@2`, written from the product's own data. Nothing maps the old fields onto the new document for you, and an identifier already issued is not issued again.
6. **Remove the retired code paths.** Delete calls to `reviewProfileData` and to `missingRequired` or `missingRequiredV2` for the retired manifests. Under a binding, `prepareBoundPayload` validates the whole document before it is split.

An application generated by an earlier starter keeps its journal. After the upgrade it shows a passport under a retired profile as it was written and refuses every further state, hand-on and claim for it.

### Recover a product record before withdrawing an edition

Keep the original label, signed history, evidence, access permissions and exact profile definitions. Record the expected first and latest outputs and check each transaction against the journal. Restore a [separate copy](operate/export-import-recovery.md) with the old service unavailable. Check that the authorised holder can still read protected material. A printed identifier or a wallet key alone cannot recover missing evidence.

For one of the seven retired sector profiles, keep the original record readable. A replacement needs fresh product evidence and its own identifier. If using the experimental continuity procedure, obtain authority from both sides before the old service disappears. The new issuer signs a reference to the original identifier, first output and exact last output. The authorised source party signs a reference back to the new identifier and first output. Keep both references under both labels. Start with the original label and verify both signatures, publishers, mandates, product identity and the new binding. Starting from the replacement also requires an independently checked replacement identifier and first output.

Show the two histories separately. If a reference is missing or disputed, keep the old history available and withhold the link. Do the same if the authority has expired or the evidence cannot establish the relationship. The starter does not automatically issue, locate or approve replacements. A recycling event records a disposition. Archiving changes availability. A verified version 2 `RETIRE` ends the history and rules out any further recognised state or continuation from that tip.

## Rename dpp-overlay-topics to dpp-overlay, and vsc to dpp-credentials

The candidate `dpp-release-2026-10-9` renames two packages without behaviour changes:

| Former name and version | New name and version | Unchanged interfaces |
|---|---|---|
| `@bsv/dpp-overlay-topics@0.4.0-beta.11` | `@bsv/dpp-overlay@0.4.0-beta.11`, named for its overlay service | `./server`, `dpp-index`, every export |
| `@bsv/vsc@0.2.0-beta.5` | `@bsv/dpp-credentials@0.2.0-beta.5`, named for credentials it issues/verifies | `./exchange`, `./epcis-source`; wire profile identifiers such as `vsc-draft-compat/0.1.0` |

1. Replace `@bsv/dpp-overlay-topics` with `@bsv/dpp-overlay` and `@bsv/vsc` with `@bsv/dpp-credentials` in dependencies and imports, retaining versions. A project generated by the published `@bsv/create-dpp-index` changes its one dependency.
2. Apply the publication exception: pin overlay beta.12. The names were [published on 16 October 2026](reference/publication-history/beta-11-publication.md), but the `0.4.0-beta.11` overlay archive differed from approved bytes by one file mode. `dpp-release-2026-10-10` republished the same source as `@bsv/dpp-overlay@0.4.0-beta.12`; no set names beta.11.

Old npm names retain their historical versions, with deprecation notices once new names are published.

## Rename dpp-core to dpp-protocol

The shared library became `@bsv/dpp-protocol@0.3.0-beta.9` in candidate `dpp-release-2026-10-8`. Set `dpp-release-2026-10-10` [published it on 16 October 2026](reference/publication-history/beta-11-publication.md). Its name covers passport tokens, custody, native lifecycle claims, anchors and evidence verification; implementation moved to `packages/dpp-protocol`.

This breaking rename has no compatibility wrapper: the active release contains only `@bsv/dpp-protocol`. Both starters select it, but generating a project never updates existing projects. Existing generated applications need the same migration as other consumers:

1. Install the selected exact version from npm or [local candidate archives](packages/README.md#test-unreleased-source), with matching SDK and DPP versions.
2. Replace `from '@bsv/dpp-core'` with `from '@bsv/dpp-protocol'`, including dynamic imports. Use `@bsv/dpp-protocol/schemas/*` for schemas.
3. Check types, schema loading and passport/claim verification. Retain the lockfile and any local archives.
4. Find remaining consumers with `npm ls --all @bsv/dpp-core`. Upgrade those dependencies; remove direct `@bsv/dpp-core` only when imports no longer use it.

Earlier `@bsv/dpp-core` publications retain their names and bytes; pinned consumers keep them. The rename changes only the package name and dependency graph. Wire bytes, signing protocol identifiers, topics, profiles, passport identifiers and database records stay unchanged. Apply earlier protocol migrations below when upgrading older implementations.

## Upgrade the packages

### From beta.9 to beta.10

| Historical release fact | Value |
|---|---|
| Set | `dpp-release-2026-10-7`, the last published under former names |
| Packages | `@bsv/dpp-core@0.3.0-beta.8` (before [renaming to protocol](#rename-dpp-core-to-dpp-protocol) `@bsv/dpp-protocol`), `@bsv/dpp-profiles@0.3.0-beta.8`, `@bsv/dpp-overlay-topics@0.4.0-beta.10`; unchanged beta.5 VSC |
| Publication/source | `latest`, 9 and 10 October 2026; `1b7a922616f5943f884ec07a39e8b966ecc8a42d` ([receipt](reference/publication-history/beta-10-publication.md)). Same code under new names since 16 October 2026 ([receipt](reference/publication-history/beta-11-publication.md)). |
| Protocol change | Reads/writes record version 3, the [token carrier](https://github.com/bsv-blockchain/dpp/blob/1b7a922616f5943f884ec07a39e8b966ecc8a42d/spec/token-carrier.md). `DppState` adds a version; `parseDppOutput` returns the carrier beside the state; `verifyChain` inspections name the token id. |
| Application action | Existing calls compile unchanged. Narrow version 2 and 3 separately where carried lineages arrive (`SeventeenFieldState` covers both): treating every non-2 state as version 1 misreads version 3. Writers stay on version 2 until explicitly building version `3`. |
| Index change | Admits version 3, supports token-id lookup, contract `0.11.0-draft`; declares `single-operator@2` when pulling under a one-operator policy. Discovery, advertising and left-behind retries are [opt-in](operate/federation.md). |
| Dependencies | Protocol and overlay topics pin `@bsv/sdk@2.8.10` exactly. Pin 2.8.10: another SDK creates two copies with incompatible types. Profiles beta.8 adds the `single-operator@2` manifest. |
| Unchanged | Industry, frozen and custody profiles; claim, anchor and acceptance formats |

### From beta.8 to beta.9

| Historical release fact | Value |
|---|---|
| Set/packages | Superseded `dpp-release-2026-10-6`: `@bsv/dpp-overlay-topics@0.4.0-beta.9`; unchanged beta.7 core/profiles and beta.5 VSC |
| Publication/source | `latest`, 3 October 2026; `488baaefb5bda535e360fd1c1895124387408816` ([receipt](reference/publication-history/beta-9-publication.md)) |
| Change/action | Index contract `0.10.0-draft`; `GET /publisher-policy` serves the signed chain. Readers using `GET /capabilities` keys can now verify those keys and windows. |
| Unchanged | Record, claim, anchor and acceptance formats; frozen and custody profiles |

### From beta.7 to beta.8

| Historical release fact | Value |
|---|---|
| Set/packages | Superseded `dpp-release-2026-10-5`: `@bsv/dpp-overlay-topics@0.4.0-beta.8`; unchanged beta.7 core/profiles and beta.5 VSC |
| Publication/source | `latest`, 2 October 2026; `a8db9b6018c61d933596e21797ce2d67ddb5a33e` ([receipt](reference/publication-history/beta-8-publication.md)) |
| Index change | An index on it finds a passport from a GS1 key without a host (`ls_dpp` with `gs1Key`); contract `0.9.0-draft`. First start rebuilds stored GS1 keys once. |
| Application action | Embedded overlay now depends on `@bsv/dpp-profiles`; install both. |
| Unchanged | Record, claim, anchor and acceptance formats; frozen and custody profiles |

### From beta.6 to beta.7

| Historical release fact | Value |
|---|---|
| Set/packages | Superseded `dpp-release-2026-10-4`: beta.7 core, overlay topics and profiles; unchanged beta.5 VSC |
| Publication/source | `latest`, 2 October 2026; `25fabf755090442b98c6714abfae54ec48fee029` ([receipt](reference/publication-history/beta-7-publication.md)) |
| Change/action | Contract `0.8.0-draft`; refused passport states return `X-Admission-Refusal` beside `X-Admission`. Writers need no change but can [report the reason](packages/build-an-application.md#when-the-index-refuses-a-state). `@bsv/dpp-core` adds `linkageReasonCode`; profiles changes only version. |
| Fixture action | Anchor fixture `attestationId` now uses native `urn:sha256:` form. Reread bytes/scripts pinned by a harness. |
| Unchanged | Record, claim, anchor and acceptance formats; frozen and custody profiles |

### From beta.5 to beta.6

| Historical release fact | Value |
|---|---|
| Set/packages | Superseded `dpp-release-2026-10-3`: beta.6 packages, VSC beta.5 |
| Publication/source | `latest`, 2 October 2026; `77d53611d884f7d9aa058fe063acb187f77ec9c7` ([receipt](reference/publication-history/beta-6-publication.md)) |
| Change/action | Only the publication tag changes, from `next` to `latest`. Install new versions; code, record formats and index are unchanged. |

### From beta.4 to beta.5

| Historical release fact | Value |
|---|---|
| Set/packages | Superseded `dpp-release-2026-10-2`: beta.5 packages, VSC beta.4 |
| Publication/source | 2 October 2026; `7292237376b8308ed67b11194fd7a00cbe313d82` ([receipt](reference/publication-history/beta-5-publication.md)) |
| Change/action | Only the licence changes: Open BSV License Version 6 to Apache 2.0. Applications need new versions; indexes need no change. Code, record, claim, anchor and acceptance formats are unchanged. |

### From beta.3 to beta.4

| Historical release fact | Value |
|---|---|
| Set/packages | Superseded `dpp-release-2026-10`: beta.4 packages, replacing superseded `dpp-release-2026-09-5` |
| Publication/source | 1 October 2026; `f9d8e98658c7cf406702d49194ec5a8480cbca73` ([receipt](reference/publication-history/beta-4-publication.md)) |
| Unchanged | Record, claim, anchor and acceptance formats; index contract, frozen and custody profiles |

| Package, from and to | What changes for an application | What changes for an index operator |
|---|---|---|
| `@bsv/dpp-profiles@0.3.0-beta.3` to `0.3.0-beta.4` | Readers `readManifest`, `readPublicPayloadSchema`, `readRestrictedPayloadSchema`, `readConsumerDocument`, `readExchangeProfile`, `readOperatorProfile` and `readInteroperabilityProfile` throw for any identifier the package does not publish before reading files. Earlier readers did not check: use 0.3.0-beta.4 or later. | Nothing |
| `@bsv/dpp-overlay-topics@0.4.0-beta.3` to `0.4.0-beta.4` | Nothing | Predecessors are requested only when a peer's walk reaches the passport output. Once effective, this removes the mining wait for passports funded by another passport's change. It has no effect yet: `@bsv/overlay` up to 2.6.2 omits the reached output, so synchronisation still behaves as beta.3 ([federation](operate/federation.md)). |
| `@bsv/dpp-core@0.3.0-beta.4` and `@bsv/vsc@0.2.0-beta.3` | Package documentation only; no code changed | Nothing |

To upgrade an application:

1. Install the exact new versions of the packages you use, for example in your project directory:

   ```sh
   npm install --save-exact @bsv/dpp-core@0.3.0-beta.4 @bsv/dpp-profiles@0.3.0-beta.4 @bsv/sdk@2.8.10
   ```

   Add `@bsv/vsc@0.2.0-beta.3` or `@bsv/dpp-overlay-topics@0.4.0-beta.4` if you use them. Always name the version.
2. Check each supplied profile identifier, often built from `profile` and `profile_version` such as `general@2`, against `PROFILE_IDS` from `@bsv/dpp-profiles`. Handle the error for other identifiers.
3. Rehearse against retained data ([below](#rehearse-against-retained-data)), then deploy.

For a Compose index, check out the new revision; rebuild/restart with the existing environment and [run a service](operate/README.md)'s `docker compose` command. Verify `GET /capabilities` reports `implementation` version `0.4.0-beta.4`.

### From earlier releases

Apply each step in turn from the release you run. All of these sets are superseded; [release sets](reference/release-sets.md) links each declaration.

| From and to | What changes for an application | What changes for an index operator |
|---|---|---|
| beta.2 to beta.3: `dpp-release-2026-09-4` to `dpp-release-2026-09-5` | Every package now needs `@bsv/sdk` 2.8.10, the version the current wallet toolbox requires. The first version of a publisher policy now governs the history dated before its own issue, through its key windows, so a beta.2 reader can refuse states that beta.3 admits. `@bsv/dpp-credentials` stays at 0.2.0-beta.2. No wire format changes | Synchronisation carries wallet-funded lineages: the index answers `POST /requestForeignGASPNode` for any output of a transaction it holds. Synchronisation holds its checkpoint where an offered output did not arrive, and leaves an output behind after five rounds, naming it once in the log. `PUBLISHER_POLICY_JSON` carries a policy inline. A synchronising node needs `WOC_API_KEY` |
| beta.1 to beta.2: `dpp-release-2026-09-3` to `dpp-release-2026-09-4`. npm's `latest` tag installed beta.1 until beta.6 | `@bsv/sdk` moves to 2.7.1, and to 2.8.10 with beta.3. The draft profiles `battery@4` and `textile@4` arrive beside the unchanged current ones, with `compareProfiles` and `reviewProfileData`. The canonicaliser upgrade changes how values outside JSON are handled, so do not recompute historical signatures over such JavaScript values. No wire format changes | Rebuild with the updated dependencies |
| The second set to the third: `dpp-release-2026-09-2` to `dpp-release-2026-09-3`, the first beta | A client of the index follows the new contract version; the on-chain record formats are unchanged | The HTTP and export interface changes: the index contract moves from `0.6.0-draft` to `0.7.0-draft`, and the index gains the complete export, `GET /evidence-export` |

The [changelog](https://github.com/bsv-blockchain/dpp/blob/dab99763c76e4ab192a50b8dc88fe0bcb4c5ee8d/CHANGELOG.md) records each change in full.

## Rehearse against retained data

Compare old and new readers on identical evidence. Unchanged transactions must not acquire different subjects or stronger findings merely because software changed. The worked commands below reproduce beta.3 to beta.4; choose the appropriate revisions for another migration.

1. **Restore a copy into a scratch index.** Start a local index with the Compose preset ([run a service](operate/README.md)), admitting the same publisher keys as the live one, and restore your export into it ([fetch, check and restore an export](operate/export-import-recovery.md#restore-a-passport-from-the-complete-export)). It answers at `http://localhost:8080`.
2. **Run the old reader.** `examples/verify-passport.mjs` uses its checkout builds, not your project's installed packages. From the empty working directory:

   ```sh
   git clone https://github.com/bsv-blockchain/dpp.git dpp-beta-3
   cd dpp-beta-3
   git checkout 921a1d36e6a1888ef0d1b08aaf2cf7df54525d81
   npm ci
   npm run build
   node examples/verify-passport.mjs <passportId> http://localhost:8080 --report > ../report-beta-3.txt
   ```

3. **Run it at the new release**, the same way, from a second checkout at `f9d8e98658c7cf406702d49194ec5a8480cbca73`, writing `../report-beta-4.txt`.
4. **Compare.** `diff report-beta-3.txt report-beta-4.txt` from the working directory should show only `checked at`. Stop and explain changed subjects, findings or missing states before switching.

| Release set | Packages | Source revision |
|---|---|---|
| `dpp-release-2026-10-7` | beta.10 of overlay topics, beta.8 of the protocol library (published as dpp-core) and profiles (VSC beta.5) | `1b7a922616f5943f884ec07a39e8b966ecc8a42d` |
| `dpp-release-2026-10-6` | beta.9 of overlay topics, beta.7 of core and profiles (VSC beta.5) | `488baaefb5bda535e360fd1c1895124387408816` |
| `dpp-release-2026-10-5` | beta.8 of overlay topics, beta.7 of core and profiles (VSC beta.5) | `a8db9b6018c61d933596e21797ce2d67ddb5a33e` |
| `dpp-release-2026-10-4` | beta.7 (VSC beta.5) | `25fabf755090442b98c6714abfae54ec48fee029` |
| `dpp-release-2026-10-3` | beta.6 (VSC beta.5) | `77d53611d884f7d9aa058fe063acb187f77ec9c7` |
| `dpp-release-2026-10-2` | beta.5 (VSC beta.4) | `7292237376b8308ed67b11194fd7a00cbe313d82` |
| `dpp-release-2026-10` | beta.4 (VSC beta.3) | `f9d8e98658c7cf406702d49194ec5a8480cbca73` |
| `dpp-release-2026-09-5` | beta.3 (VSC beta.2) | `921a1d36e6a1888ef0d1b08aaf2cf7df54525d81` |
| `dpp-release-2026-09-4` | beta.2 | `f54e750de4c7731a30563e5f1caad762adbfb737` |

To try the comparison before you have a scratch index, point both runs at the hosted index and a version 2 passport it holds, `node examples/verify-passport.mjs https://dpp.bsvb.net/01/09529530005688/21/E18E296BB180 https://dpp-overlay.bsvb.net --report`. On 2 October 2026, for the version 2 passport then listed on the hosted reference page, the two reports differed only in their `checked at` line.

An application that installs the packages from npm compares its own reader the same way: run it against the scratch index once with the old lockfile and once with the new, and compare the reports. The reader in [build an application](packages/build-an-application.md) step 1 prints one line per check.

Then exercise writing, verification, export and recovery against the scratch index before you switch live traffic.

## Start writing version 2

Change the parts in this order, so that nothing reads or admits a record it does not yet understand:

1. **Readers.** Every package release since the first set reads both record versions with the same call, so a reader on beta.4 needs no change. From a checkout, `node examples/verify-passport.mjs --fixture --version=2` checks the version 2 fixture and the upgrade of the version 1 fixture chain; no line should start `FAIL:`.
2. **The index.** Set `ACCEPTANCE_COMMITMENT=required` (the Compose preset already does), and `CONTROL_AUTHORITIES` if you name control authorities. The October runtime declares `managed-custody` version `1`; the November runtime declares version `2`. On the November runtime, leave `OWNER_CONSENT`, `TRANSFER_AUTHORITIES` and `INSTRUCTION_COMMITMENT` unset: the node refuses to boot with any of them set. Check that `GET /capabilities` names the profile version and options you selected ([November migration](#move-to-the-november-release)).
3. **Writers.** New passports start with a version 2 `ISSUE` ([build an application](packages/build-an-application.md#3-write-a-passport)). Every later state proves control, and every `TRANSFER` commits to an acceptance record ([custody](learn/custody.md#how-a-managed-transfer-works)).

**Continue a version 1 passport.** Its next state is a version 2 `UPDATE` that spends the version 1 tip, keeps the controller key equal to the version 1 owner key, names the version 1 genesis as its lineage genesis, and proves control like any other `UPDATE` ([record model version 2](https://github.com/bsv-blockchain/dpp/blob/dab99763c76e4ab192a50b8dc88fe0bcb4c5ee8d/spec/record-model-v2.md#L94), "The upgrade"). It needs no acceptance record, because control does not change. A `TRANSFER` or `RETIRE` cannot spend a version 1 tip, and no version 1 state can follow a version 2 state. The packages have no call dedicated to this step: build it as any other version 2 `UPDATE`, with `completeState`. The reference application's own upgrade operation is not public.

## Change a profile selection

Installing definitions does not activate a successor. Read every payload under its declared version and migrate writes separately:

1. Prepare the change report, notify application owners and track interface/backend readiness with [update profiles and consuming applications](profiles/updating-applications.md).
2. Implement readers for retained and proposed versions, update writers and interfaces, and rehearse with representative data.
3. Deploy and verify compatible readers first. Then explicitly enable the selected writer profile through the server and record the activation decision.

No draft is open today. The sector profiles `battery@2` and `textile@2` and their drafts are retired, so a selection of one is refused: [move off the retired sector profiles](#move-off-the-retired-sector-profiles).

## Roll back

Keep the pre-change deployment and a recoverable copy of the data until the new release has run cleanly. A software rollback does not undo published transactions: states written under the new release stay on chain. Before you point an older reader at newer records, check that it supports their formats. Use [export and recovery](operate/export-import-recovery.md#back-up-and-restore-a-whole-index) to rehearse replacing a provider.

## Next

| You want to | Go to |
|---|---|
| Check what a service runs before you switch | [Versions and compatibility](learn/versions-and-compatibility.md#check-a-service-before-you-connect) |
| See every release set and its publication | [Release sets](reference/release-sets.md) |
| See what is still open | [Where things stand](start/status.md) and [known limitations](operate/limitations.md) |
