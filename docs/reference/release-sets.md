# Release sets

Installers, implementers and reviewers can use this page to select a release set and reproduce its checks. A set declares package versions, wire and contract versions, profiles and a conformance selection as one compatibility target. Build the source locally or install the [published versions](../packages/README.md#install-from-npm) from npm.

## Prerequisites and choice of target

| Procedure | Inputs and source |
|---|---|
| Installation and source development | Set declaration and package versions below; npm and local archive instructions in the installation step. |
| Published verification | The selected receipt, approved plan and recorded source revision. Use Node 22, npm 11.19.0 and git, with npm registry access. |
| Historical beta.4 signature check | An empty directory. |
| Historical beta.4 integrity comparison | Checkout root on `main`, containing the archived approved plan. |
| Source reproduction | A fresh, clean checkout at the receipt's exact revision. Keep generated logs and other extra files outside it; files written inside change the plan. |

## The current set

The published beta `dpp-release-2026-12-6` adds [W3C passport issuance, revocation and experimental UNTP exchange](../packages/dpp-credentials.md#passport-exchange). It carries forward separate Mainnet and Testnet `did:bsv` helpers, optional transaction checks and wallet and delivery checks. It retains the native wire formats, frozen profiles and required conformance claims of the [23 December npm release](publication-history/beta-16-publication.md). [Check the package versions](../packages/README.md#install-from-npm) and [migrate cached DID results](../migration.md#keep-did-networks-separate) before upgrading.

The [beta.17 receipt](publication-history/beta-17-publication.md) identifies the published runtime packages, starter and images. The runtime archives are identical at both source revisions. The second revision updated the starter and validator dependencies.

### Compatibility matrix

Use the [publication receipt](publication-history/beta-17-publication.md) to see what shipped. The generated matrix describes the source checkout and may list a candidate. For a running service, [check its own capabilities](../deployment.md#services) before deciding which operation to use.

The [operator preset](../operate/README.md) pins the index and validator by digest. Use the image block and Compose file from the same checkout. The registry has a separate image pin.

The [app starter](../packages/create-dpp-app.md#create-your-project) `0.1.0-beta.10` pins all four runtime packages below. Its optional 1Color reader is disabled by default.

<!-- compatibility:start -->

| Compatibility target | Value |
|---|---|
| Current declaration | `release/dpp-release-2026-12-6.json` (candidate). SHA-256 `3abb23d1b13abf871e1eb01b7c06467ff27f75e91c2537dfbba966a54a744e17` |
| Standard at npm publication | [`5d6f53a3fcef7938984fb7ab80e26be476a7df2b`](https://github.com/bsv-blockchain/dpp/tree/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec) in the [approved npm plan](publication-history/beta-17-publication-plan.json). Declaration SHA-256 `12003c0e46fc5941ac5427e522b43fac3e5de53ea79329f75bdb46a0f8f99b92` |
| Conformance | `native-baseline@2` under `conformance/selections/dpp-release-2026-12-6.json` |
| Wire formats | Record versions `1`, `2`, report version `2`, `dpp-lifecycle-v1`, `bsv-attestation-anchor-v1`, `dpp-managed-acceptance@2` |
| Index | HTTP `0.14.0-draft`, core `1` |
| Validation service | `dpp-validator/1` |
| Registry contract | HTTP `0.6.0`, `attestation-registry/1` |
| Runtime | Node `>=22`. `@bsv/sdk@4.1.2`, `@bsv/overlay@2.8.2`, `@bsv/gasp@1.3.11`, `mongodb@7.9.1`, `@bsv/wallet-toolbox-client@2.18.0` |

Each row describes one component. When you run an image with Docker Compose, it already includes the code it needs. The npm columns are for developers using the code directly.

| Component | npm package | npm executable | Compose service | Container image |
|---|---|---|---|---|
| Protocol library | `@bsv/dpp-protocol@0.3.0-beta.14` | None | None | None |
| DPP Index | `@bsv/dpp-overlay@0.4.0-beta.19` | `dpp-index` | `overlay` | `ghcr.io/bsv-blockchain/dpp-index@sha256:67e1c861db0be2776fba7c16d0a99406ae87fe4a1e0b01329e81b62dc4395d94` |
| DPP Validator and profile library | `@bsv/dpp-profiles@0.3.0-beta.14` | `dpp-validator` | `validator` | `ghcr.io/bsv-blockchain/dpp-validator@sha256:4a205bfa75f0c840cff1470771ea5ac2b29d699c725ca63142d16a3adb27a0db` |
| Credentials library | `@bsv/dpp-credentials@0.2.0-beta.11` | `dpp-gs1-artefacts` | None | None |
| App starter | `@bsv/create-dpp-app@0.1.0-beta.10` | `create-dpp-app` | None | None |
| DPP Registry `0.1.0-dev.2` (developer preview) | None | None | `registry` | `ghcr.io/bsv-blockchain/dpp-registry@sha256:edcd2db51c2a22fd8cddb6b41babb66d88867e96c4fe7ca6f5c49c56ec89bb38` |
| MongoDB (SSPL-1.0) | None | None | `mongo` | `mongo:7.0.48@sha256:9896df581dfd0718b7abe112f4c37598d0986c54060e4ec1384997e6503c8c71` |

DPP Registry uses the libraries from the earlier set `dpp-release-2026-12`. Verify compatibility before combining it with the current set. The image was [tested](https://github.com/bsv-blockchain/dpp/actions/runs/48999268084) and [published](https://github.com/bsv-blockchain/dpp/actions/runs/49000809814) from [`afe4030df5f704da954ce2c9a096eded7b7651eb`](https://github.com/bsv-blockchain/dpp/tree/afe4030df5f704da954ce2c9a096eded7b7651eb/services/dpp-registry). It has no npm distribution. [Run the preview](../operate/README.md#local-registry-demo) or [build from source](../operate/README.md#build-from-source).

| DPP image | Dockerfile | Node | Platforms |
|---|---|---|---|
| `dpp-index` | `packages/dpp-overlay/Dockerfile` | `22.23.4` | `linux/amd64`, `linux/arm64` |
| `dpp-validator` | `packages/dpp-profiles/validator-image/Dockerfile` | `22.23.4` | `linux/amd64`, `linux/arm64` |
| `dpp-registry` | `services/dpp-registry/Dockerfile` | `22.23.4` | `linux/amd64`, `linux/arm64` |

<!-- compatibility:end -->

The starter has its own publication workflow. Pin exact versions and retain the lockfile. The release selection requires a claim for each role under the native baseline, GS1 identifier discipline and profile governance. A contract alone provides no running service or deployment assurance. See [conformance](conformance.md), [registry implementation](../implement/roles/registry.md) and [image details](#images).

The packages and this repository's code in the images use Apache 2.0. MongoDB Community Server comes from its publisher under the Server Side Public License. See [the operator preset](../contribute/licence.md#the-operator-preset).

### Changes carried into this set

The earlier `dpp-release-2026-11` was published on 27 November 2026 as protocol and profiles `0.3.0-beta.10`, overlay `0.4.0-beta.13` and credentials `0.2.0-beta.6` on `@bsv/sdk@2.8.10` ([beta.12 receipt](publication-history/beta-12-publication.md)), with its operator images on 28 November 2026 ([digests](#images)). Compared with the superseded `dpp-release-2026-10-10`, that set and this one carry the seven decisions of bsv-blockchain/dpp#177:

| Change | Fields, interfaces and effect |
|---|---|
| Token payload validation | The verification report checks every token payload against its declared profile through a caller-supplied validator. The profiles package provides `profilePayloadValidator(ajv)`; missing profile stamps produce `profile-undeclared`. The validator is handed each state's `passportId` beside its payload, read from the decoded state. |
| Restricted disclosure | `legitimate` and `authority` tiers reach each reader re-encrypted to that reader's key under the one owner commitment. |
| Acceptance evidence | Evidence packages carry acceptance records under `authority`; read them with `acceptanceRecordsInPackage`. |
| Managed custody | Each state locks to its controller key. `managed-custody@2` is the one custody profile; after a committed transfer, a custodian's update or retirement for a managed holder depends on custody, and the report's limits say so. The holder instruction record is parked and the owner-signed transfer for version 1 lineages is removed. |
| Native claim | Names its state by outpoint in `recordId`; the anchor fixture is regenerated around the chain-v1 genesis. From 12 November 2026 a claim carries no evidence facets, and the fixture keeps the one claim's exact bytes. |
| Contracts | Index contract `0.14.0-draft` adds the refusal and `POST /register` for self-service publisher-key registration from the application's wallet, and separates a core, version 1, from versioned extensions, with informative refusal codes; `GET /history` and the complete export are reference features of the overlay package. Registry contract `0.6.0` adds the claim schema and the envelope of the directly signed EPCIS event, the parked `epcis-event-vc@1` representation; it refuses a submission of the parked `vsc-seal-json-v1` as `unsupported`, defines no status list publication, lists only the seven operations every registry serves, and has no legacy intake: a historical UORA body is refused as `invalid`, and stored historical records stay readable. Every evidence package is signed by the child of its exporter's identity key for the passport. The application interoperability contract is the reference application's own. |
| Starters | Starter `0.1.0-beta.10` pins this set. On 16 November 2026 the app starter switched from signing native claims with the outpoint to issuing EPCIS lifecycle claims. The index starter is retired. Run the index from the [Compose preset](../operate/README.md). |
| Specification scope | From 12 November 2026 passport projections and the publication policy are reference features of the profiles package ([parked material](parked/passport-projections/README.md)), the GS1 discovery specification keeps only the DPP identifier rules, the publisher policy chain, write tokens, registration operations and synchronisation are reference features of the overlay package with SHIP/SLAP discovery and `federated-operators@1` parked, the drafts `battery@3`, `textile@3` and `textile@4` are parked, and since retired with the other sector profiles, and `spec/rules.md` §4 is the one definition of the canonical JSON the native documents use. No wire byte changes. |
| Record version 3 | Parked outside the standard ([parked material](parked/token-carrier/README.md)): the packages read and write versions 1 and 2, the index declares no `dpp-record` version `3` and has no token id lookup, and the verification report is version 2, without the carrier's two reason codes. |
| Directly signed EPCIS events | Parked on 14 November 2026 while the representation is reconsidered: the `epcis-event-vc@1` module stays in the repository and `@bsv/dpp-protocol` no longer exports it ([parked: sign an event](../interoperability/epcis.md#parked-sign-an-event)). Its manifest reads `parked`, its vectors stay as published, and its rows and claim are in the ledger archive. No published set exported it. |
| Sector profiles | Retired on 14 November 2026: `battery@2`, `battery@3`, `battery@4` and `textile@1` to `textile@4`. Their manifests and generated files stay in the profiles package byte for byte. The application starter writes nothing under them, `@bsv/dpp-profiles` prepares and validates nothing under them, and a payload that declares one reads `unknown` with the cause `profile-retired`. An index does not judge profiles, so a state another writer issues under one is still indexed, and still reads as unsupported. `eu-battery@1` and `eu-textile@1`, held by bundled bindings, were the first replacements. Both remain readable. The starter, from `0.1.0-beta.2`, issues new sector passports under `eu-battery@2` and `eu-textile@2` ([move off the retired sector profiles](../migration.md#move-off-the-retired-sector-profiles)). `general@1` and `general@2` are unaffected. The battery demonstration row is in the ledger archive, and `profile-governance` requires the retirement rule. This is the first published set to retire a profile. |
| Durable EPCIS import | From 14 November 2026 `@bsv/dpp-credentials` has the `./epcis-exchange` entry point: file import into storage the application supplies, with exact-byte retention, idempotent requests, arrival records, conflict decisions, a rebuildable associations index, original-byte export and recovery ([durable EPCIS import](../packages/dpp-credentials.md#durable-epcis-import)). The import record contract is version 2, which requires the request digest, with version 1 kept as `contracts/epcis-import-v1.schema.json`, and `contracts/epcis-exchange-records.schema.json` defines the other durable records. It is no EPCIS repository. |
| Validator service | From 15 November 2026 `@bsv/dpp-profiles` has the `./validator-service` and `./validator-client` entry points and the `dpp-validator` executable: the JSON-LD and SHACL engines in another process under the `dpp-validator/1` contract, `contracts/validator.schema.json`, with an image of their own built from `packages/dpp-profiles/validator-image/Dockerfile`. An application chooses between the service and the engines in its own process by configuration, and a service it cannot use reads `unknown`, never `pass` ([run the engines as a service](../packages/dpp-profiles.md#run-the-engines-as-a-service)). The [13 December receipt](publication-history/beta-15-publication.md) records the published validator image. |
| Images and the operator preset | From 15 November 2026 the set names its images in an `images` member: `dpp-overlay`, named `dpp-index` from `dpp-release-2026-12`, and `dpp-validator`, each with its Dockerfile, the exact Node version it runs and its digest, and the MongoDB image the preset runs, by tag and digest. The preset pulls each image by digest, includes the validator service, and builds nothing; `deploy/compose.build.yml` builds from source. Both images are labelled with the source revision, the release set and the package version, and the index image carries `NOTICE` and `PATENTS` beside `LICENSE`. The index and the validator service were held to their npm deliveries by `scripts/delivery-parity.mjs` ([images](#images)). The [compatibility matrix](#compatibility-matrix) lists the current MongoDB driver and server separately. |
| EPCIS query pull | From 14 November 2026 the same entry point has `pullEpcisEvents`: one bounded run against a source's standard events query, over a transport and storage the application supplies. Every page goes through the import, the checkpoint moves only after a page is retained, an unusable cursor leads to a bounded replay, and a result says whether the source's pages were exhausted, a limit stopped the run or it failed ([EPCIS query pull](../packages/dpp-credentials.md#epcis-query-pull)). `contracts/epcis-exchange-records.schema.json` gains the pull record and the page record, and the import record may carry `query` provenance. It is a client of the query interface, not a repository, and promises no complete history. |
| EPCIS recovery | From 15 November 2026 the same entry point moves an exchange to another store: `exportEpcisRecovery` takes every retained original and every durable record of the covered source scopes out as a recovery snapshot at one boundary, and `restoreEpcisRecovery` checks a snapshot and puts it into a store behind any adapter, keeping every identity and relocating only where the bytes are kept ([EPCIS recovery](../packages/dpp-credentials.md#epcis-recovery)). A snapshot is files with one `dpp-evidence-package@1` inventory entry each beside a descriptor, `contracts/epcis-recovery.schema.json`; the package manifest and its schema are unchanged. `contracts/epcis-exchange-records.schema.json` gains the record of a restore, the record of where each original was placed, the journal entry of an unfinished restore and the optional `endpointRemaps` of a pull record. It carries no credential, it is an authorised path apart from public evidence, and it moves an exchange between stores of this module only. |
| EPCIS lifecycle claims | From 16 November 2026 `@bsv/dpp-credentials` has `dpp-epcis-lifecycle@1`, under its `./epcis-lifecycle` entry point: one EPCIS 2.0.1 event signed by its issuer in an envelope that binds it to the passports whose products it names, with the issuer's asserted role, anchored once per bound passport ([the EPCIS lifecycle claim](../packages/add-a-claim.md#the-epcis-lifecycle-claim)). The application starter issues lifecycle claims only in this format and keeps reading the native claims it issued before, labelled historical ([the starter's lifecycle claims](../packages/create-dpp-app.md#lifecycle-claims)). The native `dpp-lifecycle-v1` is unchanged and still issued by other producers, so a reader verifies both. The selection makes no claim about the new format. Check the chosen registry’s capabilities before submission. |

The earlier record version 3 uses a seventeen-field body behind a BRC-162 token prefix to represent one unit ([the specification](https://github.com/bsv-blockchain/dpp/blob/647d6eb38ffe3eacab05b5784a2a4393f63a92e0/spec/token-carrier.md)). Version 3 remains parked. The candidate retains optional index discovery, advertising and retries ([federation](../operate/federation.md)), and the `single-operator@2` operator profile. The optional `did:bsv` issuer rules leave the wire format unchanged.

To reproduce a published archive, [build locally](../packages/README.md#test-unreleased-source) at the exact revision in its receipt.

## Use the current set

1. Install the [exact public versions](../packages/README.md#install-from-npm), or [build and install local archives](../packages/README.md#test-unreleased-source) to test unreleased source.
2. Record package versions, source revision and lockfile alongside the configuration of each service you run or use.
3. Review the [migration guide](../migration.md) before upgrading an existing deployment. Installing a new profile package does not activate a new writer profile ([updating applications](../profiles/updating-applications.md)).

These are experimental prereleases: APIs may change during testing. Package versions are separate from specification, wire-format and frozen profile versions. Publication and installation establish neither deployed interoperability nor production readiness.

## Verify a published release

The four runtime packages in `dpp-release-2026-12-6` use the `latest` tag. The [beta.17 receipt](publication-history/beta-17-publication.md#verification) records the npm and image checks. The set declaration retains `candidate` status. Its digest changed when the operator image pins were recorded. For earlier versions, see [release history](release-history.md).

Use the source revision from the approved plan for this release. The package archive digests identify the exact bytes.

1. Set `umask 022` before checking out the [source revision in the approved plan](publication-history/beta-17-publication-plan.json). Use Node `22.23.4` and npm `11.19.0` to reproduce the tarball bytes.
2. Run these commands from the root of that checkout.

```sh
npm ci
node scripts/release-candidates.mjs release/dpp-release-2026-12-6.json
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

3. Expect `Every npm tarball matches the candidate bytes.` and `Every sentence above holds.` Compare the generated `release/publication-plan.json` with the receipt's archived plan on the default branch; it is absent from the source revision's tree. Stop on differing bytes or a failed check. These commands neither publish nor change tags.

### Historical beta.4 reproduction

The worked example below reproduces the historical beta.4 publication. Its package versions and source revision belong to that archived set.

These steps check npm bytes against the approved plan and public source revision, then inspect ledger claims. Each step can be run alone with the historical prerequisites above.

1. **Check registry signatures and provenance.** Run:

   ```sh
   npm init -y
   npm install --save-exact @bsv/dpp-core@0.3.0-beta.4 @bsv/dpp-overlay-topics@0.4.0-beta.4 @bsv/dpp-profiles@0.3.0-beta.4 @bsv/vsc@0.2.0-beta.3
   npm audit signatures
   ```

   It printed `87 packages have verified registry signatures` and `17 packages have verified attestations`; the four DPP packages are among the attested ones, and nothing was reported invalid or missing.

2. **Compare each archive with the approved plan.** Print the registry's integrity for each package and the [approved plan](publication-history/beta-4-publication-plan.json)'s recorded integrity:

   ```sh
   for p in @bsv/dpp-core@0.3.0-beta.4 @bsv/dpp-overlay-topics@0.4.0-beta.4 @bsv/dpp-profiles@0.3.0-beta.4 @bsv/vsc@0.2.0-beta.3; do echo "$p $(npm view "$p" dist.integrity)"; done
   node -e "for (const c of require('./docs/reference/publication-history/beta-4-publication-plan.json').candidates) console.log(c.name + '@' + c.version, c.integrity)"
   ```

   The two lists must match line for line, starting `@bsv/dpp-core@0.3.0-beta.4 sha512-bSOxqRghWrxsrPY7…`.

3. **Rebuild the plan from the source revision.** Repack from the recorded revision, never from `main`: its packages have changed since publication, so their archives differ. Use the checkout prerequisites above:

   ```sh
   git clone https://github.com/bsv-blockchain/dpp.git dpp-beta-4
   cd dpp-beta-4
   git checkout --detach f9d8e98658c7cf406702d49194ec5a8480cbca73
   npm ci
   node scripts/release-candidates.mjs release/dpp-release-2026-10.json
   node scripts/publish-candidates.mjs --verify-registry
   node scripts/consumer-check.mjs --registry
   ```

   `publish-candidates.mjs --verify-registry` writes `release/publication-plan.json` and prints `Publication plan SHA-256: ecf6151b4f4dfaba47f9579426fcc3dcb58324b3517cbd36cc4be52c6dff3b51`, the digest the receipt records, then `already-published` for each package and `Every npm tarball matches the candidate bytes.` The written plan is byte-identical to the archived one. `consumer-check.mjs --registry` installs the public versions into a separate project and ends `Every sentence above holds.` None of these commands publishes anything or moves a tag.

4. **Read what the ledger claims.** Run the two checks on [conformance](conformance.md). The selection qualifies and withholds seven claims, among them federated operation, European conformity, battery product qualification and version 1.0 readiness.

The steps above use the values of the published beta.4 set, `dpp-release-2026-10`; to verify another published set, use its receipt, plan and source revision. The receipts of earlier publications have their own verification sections with the same commands at their own revisions.

## Images

The index and validator each run from an npm package or a container image. The [compatibility matrix](#compatibility-matrix) shows each installed command alongside its package, Compose service and image. The release set's `images` member records the container registry, published names and digests.

For new publications, GitHub Packages shows the service description and a version tag. Index and validator tags include the package version and release identifier because the same package can appear in several builds. The registry developer preview uses its own service version. Earlier images may have no tags. Use the recorded digest for deployment.

The [registry preview](../operate/README.md#local-registry-demo) has its own image release. The registry option in `publish-images.yaml` copies the tested archive by digest. The publication record in `release/registry-image.json` supplies the Compose pin and matrix entry. The matrix lists the published image even while the checkout advances. It checks the checkout's dependency pins against the release set named in the service manifest. The npm publication and parity checks below cover the index and validator.

The [rehearsal](https://github.com/bsv-blockchain/dpp/actions/runs/51704763079) and [publication](https://github.com/bsv-blockchain/dpp/actions/runs/51709157647) built both images for `dpp-release-2026-12-6` from [`db257fb0ac35`](https://github.com/bsv-blockchain/dpp/commit/db257fb0ac3567d6544e3cf393a9edb237e40084). The [preset](../operate/README.md) uses the verified image digests in the compatibility matrix. The index image is `dpp-index`. Its npm package remains `@bsv/dpp-overlay`. The earlier image name `dpp-overlay` is deprecated.

| Question | Answer |
|---|---|
| Where are the index and validator images hosted? | `images.registry` in the set, `ghcr.io/bsv-blockchain` in this set. After changing the set, run `node scripts/release-images.mjs render` for the preset and `npm run docs:render` for the matrix. Run `node scripts/release-images.mjs check` and `npm run docs:check` to verify both. |
| What pins an image? | Its digest. The preset has no setting that takes a tag, and refuses to start with a digest missing. |
| What are the images built on? | The Docker Official Image `node:22.23.4-slim` at `sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d`, the multi-platform index the tag named on 15 November 2026. Each Dockerfile's default and the set's `runtime.baseImage` name it by that digest, and the contents check holds a built image's lowest layers to it. |
| What does an image say about itself? | Its labels name the source revision, whether that source was committed, the release set, the package and its version, and the Node version. `node scripts/release-images.mjs inspect dpp-index=<image>` reads them back and holds them to the set and to the package manifest inside the image. |
| How are the index and validator images published? | The manual `publish-images.yaml` workflow verifies the approved plan digest, builds for `linux/amd64` and `linux/arm64`, pushes by digest and uploads the image records. Maintainers record the digests in a reviewed change using `node scripts/release-images.mjs pin`. Pinning changes the release declaration, so a later npm publication from that revision requires a new plan. |
| What was compared for this set? | `deploy/evidence/delivery-parity.json` records 172 passing checks on `linux/amd64` against the published images and the packed runtime archives. `deploy/evidence/image-contents.json` records their contents. The workflow verified the manifest for each platform. |
| What is a deployment made of? | `conformance/deployment-inventory.json` lists the packages, files, images and services with the terms each is under and the disposition recorded for it ([the whole deployment](../contribute/licence.md#the-whole-deployment)). |

## Earlier sets

[Release history](release-history.md) is the one record of earlier sets: each with its date, what it published, its publication receipt and approved plan, and its recorded source revision. Superseded sets and their selections are kept, byte for byte, under `release/archive/`. Use those records when checking an older installation or reproducing an earlier publication.

## How a set is made

The [release tooling](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/release/README.md) packs a set into candidate archives and writes a candidate record, `release/candidates.json`, with the source revision and each archive's digest; a set's name alone is not that revision. [Publish a package update](publishing-profile-updates.md) is the maintainer procedure from candidate to npm.

Next, [install the selected release](../packages/README.md) or check its [conformance claims](conformance.md).
