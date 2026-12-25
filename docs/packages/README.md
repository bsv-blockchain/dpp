# Install individual packages

For a new app, [run the starter](../README.md). It installs all four DPP packages. If you already have a Node.js app, [sign a first record in your project](build-an-application.md#sign-your-first-record).

## Choose your starting point

| What you want to do | Use |
|---|---|
| Create and update passports using your product data | [Starter API](../start/connect-your-catalogue.md) |
| Build and sign records in your own code | [DPP protocol](dpp-protocol.md) |
| Choose and check the fields for a product | [DPP profiles](dpp-profiles.md) |
| Exchange certificates or supply chain events | [DPP credentials](dpp-credentials.md) |
| Use a provider to publish records | [Provider access](../start/choose-components-and-services.md#decide-which-services-to-run-or-use) |
| Run your own index | [Operator preset](../operate/README.md) or [index library](dpp-overlay.md) for custom hosts |

## Installation prerequisites

Use Node.js 22 or later and ECMAScript modules. For the examples, save JavaScript files with the `.mjs` extension. Check the [supported entry points](support-table.md) before using a library in a browser.

**Experimental prerelease:** These packages support implementation and interoperability testing; they are not declared production-ready. APIs may change significantly before stability. Package, specification, wire-format and frozen-profile versions are separate. Pin exact packages and retain the lockfile.

## Install from npm

The four runtime packages in [`dpp-release-2026-12-6`](../reference/publication-history/beta-17-publication.md) are available under `latest`. This beta adds network-specific issuer checks and opt-in [passport exchange](dpp-credentials.md#passport-exchange). Use exact versions and keep the lockfile to reproduce an installation.

| Library | Published npm version | Select for |
|---|---|---|
| Protocol | `@bsv/dpp-protocol@0.3.0-beta.14` | Passport records, verification and native lifecycle claims |
| Profiles | `@bsv/dpp-profiles@0.3.0-beta.14` | Manifests, payload schemas and supported projection/discovery helpers |
| Credentials | `@bsv/dpp-credentials@0.2.0-beta.11` | W3C passport issuance, verification and revocation, experimental UNTP exchange, EPCIS source import and lifecycle claims |
| Index runtime | `@bsv/dpp-overlay@0.4.0-beta.19` | Embed an index or build a custom host. Apps using an existing index over HTTP can skip this package |
| SDK | `@bsv/sdk@4.1.2` | Declare directly when importing wallet or transaction APIs |

Install only what your code uses. Start with protocol:

```sh
npm install --save-exact @bsv/dpp-protocol@0.3.0-beta.14
```

For a published installation using the protocol helpers, profiles and the SDK:

```sh
npm install --save-exact @bsv/dpp-protocol@0.3.0-beta.14 @bsv/dpp-profiles@0.3.0-beta.14 @bsv/sdk@4.1.2
```

Releases publish to `latest` until version 1.0; exact versions and the lockfile define the tested installation. An [independent implementation](../implement/README.md) needs none of these packages.

A trial consumer builds a second index, registry and application from these docs and published packages; its findings lead to fixes here. Shared administration makes it a reference consumer, not an independent implementation.

## Application responsibilities and package boundaries

Start with a [signed product record](build-an-application.md#sign-your-first-record). Add the components that your app needs for each task.

| Workflow | Public package API | Application responsibility | Specification |
|---|---|---|---|
| Issue, update and retire a passport | Protocol `completeState`, `buildLockingScript`, `verifyChain` | Supply authorised signers and a funded BRC-100 wallet; verify before sending; serialise writes, retain evidence and obtain proofs | Record models and writing lifecycle |
| Offer, accept and transfer custody | Protocol `signManagedAcceptance`, `acceptanceCommitment`, `bindAcceptanceToState` | Record offers, expiry, recipient evidence, access policy, idempotency and operation outcomes | Managed custody |
| Decline an offer or query an operation | Application orchestration | Persist the workflow without inventing another token operation | Managed custody and writing lifecycle |
| Read and verify a passport | Protocol `findDppOutputs`, `verifyPassportEvidence` | Supply expected subject, history, header source, latest-state observations and authority policy | Verification |
| Sign, anchor and verify lifecycle claims | Protocol `signLifecycleClaim`, `buildAttestationAnchor`, `verifyLifecycleClaim` | Retain exact secured bytes; fund and broadcast the separate anchor; configure authority and status evidence | Rules and services |
| Find passport states and anchors | Overlay topic managers and lookup services, or the BRC-24 HTTP contract | Choose an operator; retrieve and verify the returned evidence; retry announcement using the same transaction | Overlay services |
| Validate profiles and project data | Profiles `readManifest`, `missingRequired`, `projectPassport` and data exports | Select exact profile versions; supply sources, policy and a format-asserting schema validator | Profiles and projections |
| Credentials, source exchange and EPCIS lifecycle claims | `./exchange`, `./epcis-source`, `./epcis-exchange`, `./epcis-lifecycle` | Supply selected suites, authority/status evidence, the storage sources are retained in and, for a claim, a signer and the passports it binds | Credential and interoperability profiles |
| Export and import evidence | Protocol `signEvidenceManifest`, `inspectEvidencePackage`; overlay `buildEvidenceExportPart`, `joinEvidenceExport` | Retain and transport files; check digests and reverify under the reader's own policy | Portable evidence |

The hosted reference application's service is separate from the [starter API](../start/connect-your-catalogue.md). Supply application adapters rather than inheriting its demonstration persistence and identities. Reference packages supply shared protocol rules, excluding a hosted registry, accounts and durable operation scheduling.

Keep server packages on the backend; use the [support table](support-table.md) for browser-facing data exports. Missing proof, authority or status evidence stays `unknown`; never treat it as verified.

The published release uses **`@bsv/dpp-protocol`**, the new name for the library previously called `@bsv/dpp-core`. The active release uses only the new name; existing consumers must [migrate imports and schema paths](../migration.md#rename-dpp-core-to-dpp-protocol). Earlier pinned installations keep their names and bytes.

## Test unreleased source

To reproduce a published archive, use the source revision in its [publication receipt](../reference/release-history.md), Node.js 22 and npm 11.19.0. Different compression implementations can change the archive digest.

The local archives in this checkout use `@bsv/sdk@4.1.2`, `@bsv/overlay@2.8.2`, `@bsv/gasp@1.3.11`, `@bsv/wallet-toolbox-client@2.18.0` and `mongodb@7.9.1`. The profiles package uses `canonicalize@5.1.0` and credentials uses `undici@8.13.1` (Node 22.19 or later). The release includes [separate Mainnet and Testnet resolvers](dpp-credentials.md#resolve-a-lifecycle-issuer), [wallet and delivery checks](dpp-protocol.md) and [opt-in passport exchange](dpp-credentials.md#passport-exchange). Use the archive digests in `release/candidates.json` to identify a source build.

1. From the checkout root, build, pack and check:

```sh
npm ci
node scripts/release-candidates.mjs
node scripts/consumer-check.mjs
```

The commands publish nothing. Expect archives in `release/candidates/`, source revision and digests in `release/candidates.json`, and a consumer check in a separate project ending `Every sentence above holds.` Stop if packing or checking fails.

2. In your application directory, install the selected archives together so npm resolves dependencies from the selected archives. Replace `/absolute/path/to/dpp` with the checkout path:

```sh
npm install --save-exact /absolute/path/to/dpp/release/candidates/bsv-dpp-protocol-0.3.0-beta.14.tgz /absolute/path/to/dpp/release/candidates/bsv-dpp-profiles-0.3.0-beta.14.tgz @bsv/sdk@4.1.2
```

3. To resolve a `did:bsv` lifecycle issuer or to use the exchange loaders, include `bsv-dpp-credentials-0.2.0-beta.11.tgz` from the same directory. To embed an index, include `bsv-dpp-overlay-0.4.0-beta.19.tgz` from the same directory. HTTP-only clients need no index package. Retain the selected archives and resulting lockfile.

Archive names follow the versions in the checkout's package manifests. Use the exact npm versions above for published installations.

## Source access

Use the public repository for the [source checkout exercises](../quick-start.md).

```sh
git clone https://github.com/bsv-blockchain/dpp.git
cd dpp
git switch --detach
git rev-parse HEAD
npm ci
npm run build
```

The November runtime release includes publisher registration, per-publisher write tokens and the `managed-custody@2` signing rule. To reproduce its npm archives, check out the exact revision and use the toolchain in the [beta.12 receipt](../reference/publication-history/beta-12-publication.md#verification).

This historical beta.4 example reproduces all four packages: the beta.4 `@bsv/dpp-core`, `@bsv/dpp-overlay-topics` and `@bsv/dpp-profiles` and `@bsv/vsc@0.2.0-beta.3`, under the names the overlay and credentials packages were published with at the time. They repack byte for byte from `f9d8e98658c7cf406702d49194ec5a8480cbca73`, recorded in the [beta.4 receipt](../reference/publication-history/beta-4-publication.md). Its examples predate the current quick start.

```sh
git checkout --detach f9d8e98658c7cf406702d49194ec5a8480cbca73
npm ci
npm run build
```

Read one file at a revision without a checkout:

```sh
git show f9d8e98658c7cf406702d49194ec5a8480cbca73:spec/record-model.md
```

Source links pin the revision each page was written against, which can differ from current and published source. Use the path after the hash. Other repositories require their own access; direct enquiries to the [BSV Association contact page](https://bsvassociation.org/contact/).

## Pack and check

To check a selected package revision, run from its checkout:

```sh
node scripts/release-candidates.mjs
node scripts/consumer-check.mjs
```

The [packing tool](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/scripts/release-candidates.mjs) records revision and digests in `release/candidates.json`. The [consumer check](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/scripts/consumer-check.mjs) installs and exercises the tarballs in a separate project. Require `Every sentence above holds.` before using them; stop on failure.

To print the produced tarball paths, run:

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const record = JSON.parse(readFileSync('release/candidates.json', 'utf8'))
for (const candidate of record.candidates) console.log(candidate.name, resolve('release/candidates', candidate.filename))
JS
```

In the application directory, use `npm install /absolute/path/to/the-produced-package.tgz` with the printed paths for selected packages, installing the packed archives together as above. Retain the lockfile. Run the [repository examples](../quick-start.md) from the checkout or select a package guide below.

| Task | Package |
|---|---|
| Passport records and shared evidence | [Protocol](dpp-protocol.md) |
| Product profiles and projections | [Profiles](dpp-profiles.md) |
| Credentials and source events | [DPP credentials](dpp-credentials.md) |
| Index services | [Overlay](dpp-overlay.md) |

The [application service](application-service.md) is maintained separately from this release set.
