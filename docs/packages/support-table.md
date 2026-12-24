# Supported entry points

Generated from `release/dpp-release-2026-12-6.json` in the documentation build for `dpp-release-2026-12-6` (candidate). The [release guide](../reference/release-sets.md) explains how a consumer selects and verifies the matching artefacts.

| Package | Entry point | Kind | Runtime | Browser | Types | Side effects | Node built-ins | Carries |
|---|---|---|---|---|---|---|---|---|
| `@bsv/dpp-protocol` 0.3.0-beta.14 | `.` | module | Node >=22 | Untested | Yes | None | none | `dist/`, `schemas/` |
| `@bsv/dpp-protocol` 0.3.0-beta.14 | `./schemas/*` | data | Any | Plain data | No | None | none | `schemas/*.schema.json` |
| `@bsv/dpp-overlay` 0.4.0-beta.19 | `.` | module | Node >=22 | Unsupported | Yes | None | `node:async_hooks`, `node:crypto`, `node:fs`, `node:http`, `node:path`, `node:process`, `node:timers/promises`, `node:util`, `node:url` | `dist/`, `schemas/` |
| `@bsv/dpp-overlay` 0.4.0-beta.19 | `./server` | module | Node >=22 | Unsupported | Yes | None | `node:async_hooks`, `node:crypto`, `node:fs`, `node:http`, `node:path`, `node:process`, `node:timers/promises`, `node:util`, `node:url` | `dist/`, `schemas/` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `.` | module | Node >=22 | Unsupported | Yes | None | `node:crypto`, `node:fs`, `node:http`, `node:path`, `node:url`, `node:worker_threads` | `dist/`, `manifests/`, `schemas/`, `generated/`, `frozen.json`, `bindings/` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./validation-engine` | module | Node >=22 | Untested | Yes | None | `node:crypto`, `node:fs`, `node:http`, `node:path`, `node:url`, `node:worker_threads` | `dist/`, `manifests/`, `schemas/`, `generated/`, `frozen.json`, `bindings/` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./validator-client` | module | Node >=22 | Unsupported | Yes | None | `node:crypto`, `node:fs`, `node:http`, `node:path`, `node:url`, `node:worker_threads` | `dist/`, `manifests/`, `schemas/`, `generated/`, `frozen.json`, `bindings/` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./validator-service` | module | Node >=22 | Unsupported | Yes | None | `node:crypto`, `node:fs`, `node:http`, `node:path`, `node:url`, `node:worker_threads` | `dist/`, `manifests/`, `schemas/`, `generated/`, `frozen.json`, `bindings/` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./manifests/*` | data | Any | Plain data | No | None | none | `manifests/<id>@<version>.json`, `manifests/exchange/*.json`, `manifests/operator/*.json`, `manifests/passport/*.json`, `manifests/interoperability/*.json` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./schemas/*` | data | Any | Plain data | No | None | none | `schemas/*.schema.json` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./generated/*` | data | Any | Plain data | No | None | none | `generated/payload-schema/*.schema.json`, `generated/consumer/*.json`, `generated/mapping/*.md`, `generated/index.json` |
| `@bsv/dpp-profiles` 0.3.0-beta.14 | `./frozen.json` | data | Any | Plain data | No | None | none | `frozen.json` |
| `@bsv/dpp-credentials` 0.2.0-beta.11 | `.` | module | Node >=22 | Unsupported | Yes | None | `node:assert/strict`, `node:crypto`, `node:dns/promises`, `node:fs`, `node:fs/promises`, `node:module`, `node:net`, `node:os`, `node:path`, `node:util`, `node:zlib` | `dist/`, `artifacts/` |
| `@bsv/dpp-credentials` 0.2.0-beta.11 | `./exchange` | module | Node >=22 | Unsupported | Yes | None | `node:assert/strict`, `node:crypto`, `node:dns/promises`, `node:fs`, `node:fs/promises`, `node:module`, `node:net`, `node:os`, `node:path`, `node:util`, `node:zlib` | `dist/`, `artifacts/` |
| `@bsv/dpp-credentials` 0.2.0-beta.11 | `./epcis-source` | module | Node >=22 | Unsupported | Yes | None | `node:assert/strict`, `node:crypto`, `node:dns/promises`, `node:fs`, `node:fs/promises`, `node:module`, `node:net`, `node:os`, `node:path`, `node:util`, `node:zlib` | `dist/`, `artifacts/` |
| `@bsv/dpp-credentials` 0.2.0-beta.11 | `./epcis-exchange` | module | Node >=22 | Unsupported | Yes | None | `node:assert/strict`, `node:crypto`, `node:dns/promises`, `node:fs`, `node:fs/promises`, `node:module`, `node:net`, `node:os`, `node:path`, `node:util`, `node:zlib` | `dist/`, `artifacts/` |
| `@bsv/dpp-credentials` 0.2.0-beta.11 | `./epcis-lifecycle` | module | Node >=22 | Untested | Yes | None | `node:assert/strict`, `node:crypto`, `node:dns/promises`, `node:fs`, `node:fs/promises`, `node:module`, `node:net`, `node:os`, `node:path`, `node:util`, `node:zlib` | `dist/`, `artifacts/` |
| `@bsv/dpp-credentials` 0.2.0-beta.11 | `./artifacts/*` | data | Any | Plain data | No | None | none | `artifacts/context-0.1.0.jsonld`, `artifacts/seal-0.1.0.schema.json`, `artifacts/disclosure-0.1.0.schema.json`, `artifacts/profile-0.1.0.json`, `artifacts/external/*`, `artifacts/w3c/*` |

`@bsv/dpp-profiles` reads its manifests and schemas from its own directory at run time, by a path computed from the profile identifier. A bundler or file tracer cannot see those reads, so a bundled deployment must include the data files, as [deploy it with a bundler](dpp-profiles.md#deploy-it-with-a-bundler) shows.

## Runtime dependencies per package

Source: `conformance/licences.json` in this checkout. For npm installations, use the [published versions](README.md#install-from-npm). See the [licence guide](../contribute/licence.md).

- `@bsv/dpp-protocol` 0.3.0-beta.14: `@bsv/sdk` 4.1.2
- `@bsv/dpp-overlay` 0.4.0-beta.19: `@bsv/dpp-profiles` 0.3.0-beta.14, `@bsv/dpp-protocol` 0.3.0-beta.14, `@bsv/gasp` 1.3.11, `@bsv/overlay` 2.8.2, `@bsv/sdk` 4.1.2, `mongodb` 7.9.1
- `@bsv/dpp-profiles` 0.3.0-beta.14: `canonicalize` 5.1.0
- `@bsv/dpp-credentials` 0.2.0-beta.11: `@bsv/dpp-profiles` 0.3.0-beta.14, `@bsv/dpp-protocol` 0.3.0-beta.14, `@bsv/sdk` 4.1.2, `@digitalbazaar/credentials-context` 3.2.0, `@digitalbazaar/data-integrity` 2.5.0, `@digitalbazaar/data-integrity-context` 2.0.1, `@digitalbazaar/ecdsa-multikey` 1.8.0, `@digitalbazaar/ecdsa-rdfc-2019-cryptosuite` 1.3.0, `@digitalbazaar/multikey-context` 2.0.1, `ajv` 8.20.0, `ajv-formats` 3.0.1, `did-context` 3.1.1, `jsonld` 9.0.0, `jsonld-signatures` 11.6.0, `undici` 8.13.1

## Images

The [compatibility matrix](../reference/release-sets.md#compatibility-matrix) lists the npm packages, service contracts and image digests for the [operator preset](../operate/README.md). See [package installation](README.md) for candidate checks.

