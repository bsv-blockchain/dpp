# Registry compatibility and release readiness

**Developer preview.** The [published image](../README.md#run-the-published-image) has passed the [two-platform rehearsal](https://github.com/bsv-blockchain/dpp/actions/runs/48947751754). This project makes no conformance or certification claim. It targets [registry HTTP 0.6.0 at DPP `b38d7fd`][http] and consumes packages from `dpp-release-2026-12`. Use the [DPP compatibility matrix][matrix] for package versions, image digests and release revisions. The [release test](../test/release.test.ts) checks the shared contracts and fixtures against the selected release and [additional input hashes](../test/inputs.json).

A `verified` outcome covers the checks required for that representation. A filing grant authorises a submitter. Neither establishes that an event happened, that the issuer held a particular role or that a transaction was mined. Inspect the individual checks. A `202` receipt records storage and leaves publication to the operator.

## Native registry requirements

The [registry role in native-baseline@2][baseline] and [`registry-native-baseline-2`][claim] name the same ten requirements. The evidence below belongs to this implementation. Upstream results do not qualify this service.

| Requirement | Executable evidence and limits |
| --- | --- |
| [`SVC-3-registry-bytes`][service] | [HTTP](../test/http.test.ts) and [store](../test/store.test.ts) tests cover original bytes, metadata, per-passport admission reports, duplicates, concurrent inserts and restart. This is a fresh store. No historical UORA or SEAL migration is exercised. |
| [`RULES-4-representation-bytes`][bytes] | [Native](../test/verify.test.ts) tests reproduce the signed canonical bytes and digest. [EPCIS](../test/verify-epcis.test.ts) tests require exact canonical text. The HTTP tests reject duplicate JSON keys. |
| [`RULES-5-anchor`][anchor] | [Anchor tests](../test/anchor.test.ts) reproduce the public script, check key derivation and signatures, and reject malformed, substituted or missing outputs. The [operator CLI](../test/anchor-cli.test.ts) prepares scripts and checks a supplied transaction. |
| [`RULES-6-verification`][reader] | [Archive](../test/archive.test.ts) and [reader](../test/inventory.test.ts) tests bind the transaction to verified content and trusted keys. Inclusion needs separate proof and trusted root evidence. Historical anchor keys cannot authenticate a new export. |
| [`STATUS-validate-algorithm`][status] | Conditional on a credential carrying a status entry. Neither accepted format carries one. [External credentials are refused](../test/verify.test.ts). EPCIS corrections are distinct from [bitstring status validation][w3c]. Record this scope explicitly before any assessment. |
| [`REG-contract-routes`][routes] | [HTTP tests](../test/http.test.ts) validate successful responses for all seven operations against [the pinned contract](../../../contracts/registry.yaml), plus refusal, pagination, rotation and disabled-export cases. Deployment limits apply below. |
| [`CONF-4-capability-schema`][common] | The [HTTP suite](../test/http.test.ts) loads the [common schema](../../../contracts/capabilities.schema.json). The [release checks](../test/release.test.ts) compare contract and advertised HTTP versions. |
| [`CONF-4-registry-capabilities`][role] | The [role schema](../../../contracts/registry-capabilities.schema.json) checks the registry declaration. [Capabilities](../src/views.ts) identify accepted representations, GS1 artefact digests when provisioned, trusted anchor keys and unsupported features. The required external credential identifier has policy `not-configured`. |
| [`REG-validate-report-version`][validation] | [Native](../test/verify.test.ts) and [multi-passport](../test/verify-epcis.test.ts) tests check version 2 reports on success and failure. A single evidence-derived subject has source `none`. Multiple subjects without a selection give `reportOmitted`. |
| [`VER-2-report`][report] | [Verification](../test/verify.test.ts) and [upgrade](../test/upgrade.test.ts) tests exercise the ordered 16 checks, v1 and v2 history, the permitted upgrade and rejected transitions. Managed custody is unselected. The offline reader checks the [report schema](../../../contracts/verification-report.schema.json) and reassesses the bytes. |

## Release boundaries

- **EPCIS remains a separate preview.** Without the pinned GS1 files a valid signature can still give `indeterminate` and intake is disabled. With them, the [starter test](../test/integration/starter.ts) demonstrates two signed events, three passport lookups and fresh readers on a local index. [`ELC-REG-intake`][epcis] additionally requires one anchor per bound passport in one transaction. The starter test uses synthetic transactions. The [offline testnet example](offline.md#check-a-mined-testnet-transaction) shows both outputs for one mined event. Demonstrate the [delegated publication process](anchoring.md) for every accepted claim before advertising this profile.
- **Check client access and size limits.** Protected reads and exports require deployment-specific credentials. The starter discovery test uses public proof reads. [Large responses](../src/pages.ts) and [archives](../src/http.ts) can return `413`. Use paged history. A passport exceeding the archive limit has no complete single-package export here.
- **Retain independent evidence.** Preserve prior trusted public keys when rotating or disabling signing. [Offline verification](offline.md) accepts `--anchor-keys` separately from the trusted exporter. A registry package covers one declared snapshot. Test [database recovery](recovery.md) independently.

## Reproduce the review

In `services/dpp-registry`, use the pinned Node release and run `npm ci --ignore-scripts` and `npm run verify`. Set `DPP_CHECK_HISTORY=1` for an additional comparison with the published package source in a checkout with full history. Set `DPP_GS1_ARTEFACTS_DIR` to the provisioned cache and `MONGOMS_SYSTEM_BINARY` to a local MongoDB executable. Then run `npm run test:integration` and `npm run test:starter`. The [starter installer](../scripts/test-starter.sh) downloads a digest-pinned public tarball and installs its dependencies temporarily.

Before publishing, retain the exact source and image digests, test results, skipped cases and applicability decisions. Repeat the HTTP and recovery exercises against the built deployment. The [assessment rules][assessment] require evidence for each applicable row.

[matrix]: ../../../docs/reference/release-sets.md#compatibility-matrix
[http]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/contracts/registry.yaml
[baseline]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/baseline-native-2.json#L273-L291
[claim]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L5218-L5235
[service]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L2034
[bytes]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L1293
[anchor]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L1329
[reader]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L1363
[status]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L2615
[routes]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L2974
[common]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L2473
[role]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L2528
[validation]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L3002
[report]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L2167
[epcis]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/manifest.json#L4968
[assessment]: https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/conformance/assess.mjs#L78-L90
[w3c]: https://www.w3.org/TR/vc-bitstring-status-list/#validate-algorithm
