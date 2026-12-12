# DPP Registry

Store signed lifecycle claims about Digital Product Passports and give a reader evidence they can check after the registry goes offline.

A manufacturer can run a registry for its products. An industry body or service provider can run one for multiple issuers, with separate submission grants. Readers decide which operators and issuers they trust. A claim records what an issuer signed. Its signature alone cannot establish the issuer's authority, ownership of the product or the truth of the event.

**Developer preview.** This application uses the published DPP protocol, profile and credential packages. It has no separate npm distribution. The [compatibility review](docs/compatibility.md) maps the implementation to the draft, describes the tests and lists the open release checks. The public Docker image supports Linux AMD64 and ARM64.

## Run the published image

From the DPP repository root, start the disposable HTTP demo with Docker Compose. The [Compose file](../../deploy/compose.registry.yml) pins the published image. No npm install, GitHub login or database is required.

```sh
docker compose -p dpp-development -f deploy/compose.registry.yml run --rm --service-ports registry
```

[Send a signed fixture](#submit-a-signed-claim) from a second terminal. Stop the service with Ctrl+C. To try changes in this checkout, use the [source build override](../../docs/operate/README.md#build-from-source).

## Try it in one terminal

Use Node.js 22.23.4 from [`.nvmrc`](../../.nvmrc) and npm 11. Start at the DPP repository root. Run the remaining commands from `services/dpp-registry`.

```sh
cd services/dpp-registry
npm ci --ignore-scripts
npm run build
npm run demo
```

The [demo](scripts/demo.mjs) starts a registry on an unused loopback port, checks its capabilities, validates and submits the [public fixture](../../fixtures/attestation-anchor-v1.json), confirms duplicate refusal and reads the listing, proof and history. It exports a signed package, stops the service and runs the standalone reader. Expect a verified signature and unknown block inclusion. It needs no account, funded wallet, running database, index or GS1 download.

To keep the receipt, evidence and offline result, pass a new directory. The demo prints its temporary public identity.

```sh
mkdir -p local
npm run demo -- local/example
```

To see how a mined transaction links two passports, [check the battery and module exports offline](docs/offline.md#check-a-mined-testnet-transaction). The guide also covers the native test vector, packages from other operators and inventory checks. Obtain the expected passport and exporter public key independently of a package.

## Start the HTTP service

Start the [published image](#run-the-published-image) or run `npm start` from `services/dpp-registry` after building the Node application. Both serve a disposable demo at `http://127.0.0.1:4000`. The demo accepts only the supplied native fixture and two signed EPCIS fixtures when enabled. A restart clears its database and changes its signing key.

### Submit a signed claim

In a second terminal, change into `services/dpp-registry` and use curl and jq. Send only the signed claim. The fixture also contains **publicly known test keys**. Never use these keys to protect data or receive funds.

```sh
base=http://127.0.0.1:4000
fixture=../../fixtures/attestation-anchor-v1.json
curl -fsS "$base/health"
jq -c .claim "$fixture" | curl -fsS --json @- "$base/attestations"
curl -fsSG --data-urlencode "subject=$(jq -r .claim.passportId "$fixture")" "$base/attestations"
```

The first submission returns HTTP `202` with `anchored: false`. Submitting the same claim again returns `409`. Publication is a separate [operator action](docs/anchoring.md). The service never funds or broadcasts transactions.

## Where each service fits

| Service | Responsibility |
|---|---|
| DPP Registry | Retain verified claim bytes and reports, check supplied anchor transactions and sign evidence packages. |
| DPP Index | Find passport states and the blockchain anchors for claims. |
| DPP Validator | Check product documents against the rules of a selected profile. |

The registry can run independently. The [DPP operator guide](../../docs/operate/README.md#choose-services) explains how to run it together with the index and validator from the repository root. The [compatibility matrix](../../docs/reference/release-sets.md#compatibility-matrix) connects each service to its packages, commands and container image.

For durable operation, see [configure an operator](docs/operator.md) and [rehearse recovery](docs/recovery.md). Persistent storage uses a MongoDB replica set with its own access policy and credentials. Only submit evidence approved for public disclosure. This version has no per-subject read restrictions or confidential disclosure tiers.

## HTTP operations

The [pinned OpenAPI contract](../../contracts/registry.yaml) defines the wire format. Its examples describe the broader protocol. Use the running service's capabilities to select supported features.

| Operation | Result |
|---|---|
| `GET /capabilities` | Supported representations, protocol versions, identity, limits and disabled features. |
| `POST /validate?subject=…` | Verify without storage. An optional `tokenHistory` supplies hex BEEF for this request only. |
| `POST /attestations` | Authenticate the submitter, verify all bound subjects and store one grant-authorised claim atomically. |
| `GET /attestations?subject=…` | Filtered pages of one snapshot. Repeat the original filters when following `nextCursor`. |
| `GET /attestations/{id}/proof` | Exact secured bytes, digest, admission assurance and retained anchor evidence. |
| `GET /chain?passportId=…` | Registry history for one passport. Include `limit` for pages. |
| `GET /passports/{passportId}/evidence-package` | Signed, bounded public export for the requested passport. |

Encode an identifier as one URL path segment. The additional `GET /health` checks access to the store. Validation can be `verified`, `invalid`, `indeterminate` or `unsupported`. Inspect the per-check findings before relying on an outcome. A recorded transaction and a verified block inclusion are separate findings.

## Signed EPCIS events

The native demo runs without GS1 material. To enable signed `dpp-epcis-lifecycle-json@1` claims, review the [GS1 artefact instructions](../../docs/packages/dpp-credentials.md#gs1-files). Provision the pinned files separately under their publisher's terms. Stop any current demo first.

```sh
export DPP_GS1_ARTEFACTS_DIR="$PWD/local/gs1"
node_modules/.bin/dpp-gs1-artefacts fetch
node_modules/.bin/dpp-gs1-artefacts verify
npm start
```

From another terminal in `services/dpp-registry`, submit the association fixture. Preserve the inner `claim` as the original signed string.

```sh
jq -c '.vectors[] | select(.id == "association-event-component-removed") | .input | {representation, claim}' \
  ../../fixtures/vectors/dpp/epcis-lifecycle/v1.json | curl -fsS --json @- http://127.0.0.1:4000/attestations
```

This fixture binds two passports to one event. An authorised operator must grant every bound passport. The registry retains one signed claim and provides a report per passport. Public discovery through a fresh starter reader also needs the anchor transaction announced to the appropriate index. Direct registry lookup works before publication.

## Development

[Testing and contribution instructions](CONTRIBUTING.md) cover the clean build, offline test suite, real database, official DPP vectors and published application starter. The [security guide](SECURITY.md) describes trust assumptions and safe reporting.

[Apache License 2.0](../../LICENSE). See the [notice](../../NOTICE), [patent statement](../../PATENTS) and [licence guide](../../docs/contribute/licence.md). GS1 validation files and the MongoDB server are supplied separately.
