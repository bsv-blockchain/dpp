# The DPP Standard

```sh
npm create @bsv/dpp-app@latest
```

[Starter `0.1.0-beta.8`](docs/packages/create-dpp-app.md) creates the `my-dpp` folder. Run the command above with Node.js 22.23.4 and npm, then run `cd my-dpp && npm run dev`. Open the **Local** URL printed in the terminal and [issue your first test passport](docs/start/app-quick-start.md#issue-and-view-a-local-passport).

A draft standard for digital product passports on the BSV blockchain, with specifications, service interfaces, test fixtures and a reference implementation.

A digital product passport records information about a product and its history, such as manufacture, ownership transfers, repairs and recycling. This project defines how to sign, store, exchange and verify those records so that different applications and service providers can work with the same passport.

**Status: working draft, pre-1.0.** Breaking changes are expected. The reference packages and examples are runnable, but independent interoperability and provider portability still need to be demonstrated. See [project status](docs/start/status.md) and the [version 1.0 criteria](GOVERNANCE.md#declaring-version-10).

## Start here

| You want to | Read |
|---|---|
| Understand the design | [Architecture](docs/start/architecture.md) |
| Build with the reference packages | [Package guide](docs/packages/README.md) |
| Build a new application | [Create an application](docs/packages/create-dpp-app.md) |
| Implement the standard independently | [Implementer guide](docs/implement/README.md) |
| Run the index, validator or registry | [Choose services in Docker Compose](docs/operate/README.md#choose-services) |
| Define product data for an industry | [Industry profiles](docs/profiles/README.md) |
| Browse all documentation | [Documentation index](docs/README.md) |

## Which service do I need?

To issue your first local passport, the [app starter](docs/start/app-quick-start.md) is enough. It includes a development wallet and index. For a live app, you can connect to a provider or run your own services.

| I need to | Service | Where to start |
|---|---|---|
| Find a passport or look up a claim's blockchain anchor | **DPP Index** | [Run the index](docs/operate/README.md#choose-services) |
| Check a product document against the rules of a selected profile | **DPP Validator** | [Connect the validator](docs/operate/README.md#give-an-application-the-validator) |
| Store a signed claim and export evidence that another party can check offline | **DPP Registry** | [Run the developer preview](docs/operate/README.md#local-registry-demo) |
| Check an issuer's published keys across rotations | **BSVA did:bsv resolver** or a compatible mainnet resolver | [Try a lookup](docs/learn/dids.md) |

For example, a repairer signs a statement that a battery was replaced. The **registry** keeps the statement. A wallet operator publishes a fingerprint of it on the blockchain. Once the **index** receives that transaction, a reader can find the fingerprint and check it against the statement. The **validator** has a separate job. It can check whether the battery document includes the fields required by its profile.

Use [npm packages](docs/packages/README.md) to add code to your app. Use [Docker Compose](docs/operate/README.md#choose-services) to run a service. Each image includes the code it needs, so you can skip the npm install when using Docker. See the [compatibility matrix](docs/reference/release-sets.md#compatibility-matrix) for exact names and versions.

## Try it locally

Requires **Node.js 22 or later** and npm. From the repository root:

```sh
npm ci
npm run build
```

Verify a sample passport and print its verification report:

```sh
node examples/verify-passport.mjs --fixture --version=2 --report
```

This checks signatures, history links and control proofs without a wallet or network connection. Blockchain inclusion is reported as `pending` because the fixture transactions are synthetic.

Other offline examples:

```sh
# Create a passport, update it, transfer it through managed custody and retire it
node examples/lifecycle-v2.mjs

# Verify a signed lifecycle claim and its blockchain anchor
node examples/verify-attestation-anchor.mjs

# Build, check and announce version 2 passport states to an in-process index, with nothing sent
node examples/write-passport-v2.mjs --dry-run
```

The [source checkout exercises](docs/quick-start.md) cover live reads and writes, version 1 records, interoperability examples and conformance checks. Live writes require a funded BRC-100 wallet and a configured index.

## How it works

The standard uses two kinds of record:

| Record | What it does | Where the data lives |
|---|---|---|
| **Passport state** | Records product data and lifecycle changes. Each update spends the previous state's blockchain output, linking the history and making conflicting updates detectable. | Public data, keys, signatures and history links are on chain. Restricted owner data can be encrypted off chain, with its hash recorded on chain. |
| **Attestation anchor** | Connects a separately signed claim, such as a repair or inspection, to a blockchain record without updating the passport state. | The signed claim stays off chain. Its digest and identifying metadata are anchored on chain. |

Passport states and attestation anchors can be verified independently.

Lifecycle issuers can use `did:key` offline or keep one identifier through key changes with the [optional `did:bsv` specification](spec/did-bsv.md). The [BSV Association resolver](https://did.bsvblockchain.com/) serves current and historical documents. Readers check the signing root's assertion grant and the issuer's authority separately.

A **writer** prepares a record, asks a wallet to sign and broadcast it, then retains the transaction and proof. An **index** makes records discoverable and serves their transaction bytes and available proofs. A **verifier** checks signatures, history and blockchain inclusion against a block header source.

Verification shows who signed particular bytes and whether the supplied evidence checks out. It does not establish that a physical product or claim is genuine, that an issuer is authorised, or that a provider returned the latest state and every claim. Industry profile checks are reported separately from record validity and do not establish legal compliance.

Records can remain verifiable after a provider disappears if their transactions, proofs and off-chain content have been retained. Further updates also require access to the spending key. See [portable evidence](spec/portable-evidence.md) and the [custody model](spec/custody.md).

## Reference packages

For a new application, use [`@bsv/create-dpp-app`](docs/packages/create-dpp-app.md). It creates the web app, API and application database configuration. Connect to an existing compatible index or run your own.

For a new index, use the [operator preset](deploy/README.md) to run the `dpp-index` image with persistent MongoDB storage in Docker Compose. The [index starter](docs/packages/create-dpp-index.md) `@bsv/create-dpp-index` is retired. Both published versions remain on npm.

Select these packages directly when integrating their APIs into your own code. An application using an existing index over HTTP needs no hosting runtime.

**Latest npm beta.** [Install `dpp-release-2026-12-4`](docs/packages/README.md#install-from-npm) with protocol and profiles `0.3.0-beta.13`, overlay `0.4.0-beta.17` and credentials `0.2.0-beta.9`. The set adds evidence recovery and checks for differences between replicas. Incomplete histories cannot establish the latest state.

**App starter.** `@bsv/create-dpp-app@0.1.0-beta.8` pins these four packages. The redesigned app separates public and restricted values before you issue a passport. Its [optional 1Color preview](docs/packages/create-dpp-app.md#optional-1color-preview) is read-only and disabled by default. New passports still use record version 2.

**In development.** Starter `0.1.0-beta.9` and [`dpp-release-2026-12-5`](docs/reference/release-sets.md#the-current-set) are source candidates. To try them before publication, [build the local packages](docs/packages/README.md#test-unreleased-source).

| Package | npm | Purpose |
|---|---|---|
| [`@bsv/create-dpp-app`](docs/packages/create-dpp-app.md) | [![npm](https://img.shields.io/npm/v/%40bsv%2Fcreate-dpp-app?label=)](https://www.npmjs.com/package/@bsv/create-dpp-app) | Scaffold a working application: web app, API and database configuration. |
| [`@bsv/dpp-protocol`](packages/dpp-protocol/README.md) | [![npm](https://img.shields.io/npm/v/%40bsv%2Fdpp-protocol?label=)](https://www.npmjs.com/package/@bsv/dpp-protocol) | Read, write and verify passport records, signatures, history, attestations and portable evidence. Supports record versions 1 and 2. |
| [`@bsv/dpp-overlay`](packages/dpp-overlay/README.md) | [![npm](https://img.shields.io/npm/v/%40bsv%2Fdpp-overlay?label=)](https://www.npmjs.com/package/@bsv/dpp-overlay) | The index runtime for the operator preset. Direct installation is for custom or embedded indexes; it admits and retrieves records, exports evidence and synchronises with configured peers. |
| [`@bsv/dpp-profiles`](packages/dpp-profiles/README.md) | [![npm](https://img.shields.io/npm/v/%40bsv%2Fdpp-profiles?label=)](https://www.npmjs.com/package/@bsv/dpp-profiles) | Versioned product-data profiles: the general manifest profile, the battery and textile bindings and the retired sector manifests as frozen files, plus identifier, mapping and projection helpers. |
| [`@bsv/dpp-credentials`](packages/dpp-credentials/README.md) | [![npm](https://img.shields.io/npm/v/%40bsv%2Fdpp-credentials?label=)](https://www.npmjs.com/package/@bsv/dpp-credentials) | Verify W3C Verifiable Credentials other parties issue in the supported external profile (`ecdsa-rdfc-2019` over P-256, `did:web` issuers) and import EPCIS 2.0.1 source documents. |

The [published checkout](docs/reference/publication-history/beta-16-publication.md) pins the index and validator images for `dpp-release-2026-12-4`. The [candidate](docs/reference/release-sets.md#compatibility-matrix) leaves both image digests empty until publication. [Build from source](docs/operate/README.md#build-from-source) to test it.

| Image | Compose service | What it runs |
|---|---|---|
| [`dpp-index`](https://github.com/bsv-blockchain/dpp/pkgs/container/dpp-index) | `overlay` | Finds passport records and the blockchain anchors for signed lifecycle claims. |
| [`dpp-validator`](https://github.com/bsv-blockchain/dpp/pkgs/container/dpp-validator) | `validator` | Checks product documents against profile rules using JSON-LD and SHACL. |
| [`dpp-registry`](https://github.com/bsv-blockchain/dpp/pkgs/container/dpp-registry) | `registry` | [Developer preview](docs/operate/README.md#local-registry-demo). Stores signed lifecycle claims and exports evidence for offline verification. Released independently with no npm distribution. |

The `dpp-overlay` container image is deprecated. If you use the November image, [update the Compose file and image digests together](docs/migration.md#move-to-the-december-set). The npm package remains `@bsv/dpp-overlay` and the Compose service remains `overlay`.

The shared library is published as `@bsv/dpp-protocol`, the new name for `@bsv/dpp-core`; install the [exact versions from npm](docs/packages/README.md#install-from-npm), or [local archives](docs/packages/README.md#test-unreleased-source) to test unreleased changes. Existing applications migrate their imports and schema paths from `@bsv/dpp-core`; the active release uses only the new name. See [migration](docs/migration.md#rename-dpp-core-to-dpp-protocol).

The [release guide](release/README.md) explains how to build and pack archives from this checkout.

Applications can reuse these packages or implement the standard from the specifications and fixtures. An independent implementation must reproduce the DPP rules without importing, copying or calling the reference DPP logic. Generic blockchain, cryptography and wallet libraries may be shared.

### Industry and interoperability profiles

Industry profiles define sector-specific fields, terminology and evidence requirements while sharing the core record and verification rules. Profiles are versioned separately from the core standard.

Optional interoperability profiles cover GS1 Digital Link discovery, EPCIS event import and external credentials, and `@bsv/dpp-profiles` keeps deterministic passport projections as a reference feature outside the standard. See the [industry profile guide](docs/profiles/README.md) and [interoperability guide](docs/interoperability/README.md) for supported versions and limitations.

## Run an index

The [repository's Docker Compose preset](deploy/README.md) runs the index with persistent MongoDB storage. Use the [build override](docs/operate/README.md#build-from-source) for this checkout. Once it runs, its `dpp-index connection` command writes the connection file an application reads. [Run the index with Docker Compose](docs/operate/README.md) is the step-by-step guide.

To build the index image directly:

```sh
docker build -f packages/dpp-overlay/Dockerfile -t dpp-index:local .
```

Before running it, configure publisher keys, persistent storage, the network, access tokens and the operator signing key using the [configuration reference](packages/dpp-overlay/README.md#configuration).

The index receives records and proofs; writers' wallets broadcast transactions. Peer synchronisation pulls from explicitly configured peers; the runtime's SHIP discovery and advertising are opt-in settings, off unless set, and the hosted index does not use them. Running two nodes demonstrates synchronisation, but does not establish independent operation. The [deployment guide](docs/deployment.md) explains the supporting services and operational limits.

## Specifications and conformance

The specifications, contracts, fixtures and governance define the standard. This README and the guides explain how to use it.

| Location | Contents |
|---|---|
| [`spec/`](spec/) | Record formats, identity, custody, writing, verification and profile rules |
| [`contracts/`](contracts/) | Service API contracts and JSON schemas |
| [`fixtures/`](fixtures/README.md) | Shared test inputs and expected results, including invalid cases |
| [`conformance/`](conformance/) | Requirements, baselines and claim evidence |
| [`release/`](release/README.md) | Compatible release sets and packaging tools |
| [`examples/`](examples/) | Runnable verification, writing and interoperability examples |

Use the [specification index](docs/reference/specifications.md) to find a particular rule or interface.

## Test and contribute

After installing dependencies and building the packages:

```sh
npm run typecheck
npm test
```

The test command runs the workspace suites, conformance checks and documentation checks. The [registry checks](services/dpp-registry/CONTRIBUTING.md) use the service’s own lockfile and run separately. CI also exercises the offline examples, package installation in a clean external project and the index container.

Contributions should identify the rule, interface or behaviour being changed and include reproducible evidence. Format changes need updated fixtures, including invalid cases. Passing fixtures alone does not demonstrate operational independence or portability between providers.

See the [contribution guide](docs/contribute/README.md), [governance](GOVERNANCE.md) and [changelog](CHANGELOG.md). Report a security problem privately, as [SECURITY.md](SECURITY.md) describes, never in an issue. The next adoption milestone is independent implementations exchanging and verifying records, followed by provider migration tests that preserve history and authorised updates.

## Licence

The software, specifications, schemas, fixtures, examples and documentation use the [Apache License 2.0](LICENSE) (`Apache-2.0`). Third-party dependencies and artefacts retain their own terms and notices. See the [licence guide](docs/contribute/licence.md) for details.
