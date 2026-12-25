# Versions and compatibility

Your app can read a battery’s history. Can it also save a workshop’s repair record? Check which format the app signs, which formats the registry accepts and whether your account can submit one. The index that finds the battery and the registry that keeps the statement may run different versions. [Compare the hosted services](../deployment.md#services).

## Before you start

| Input | Where to get it |
|---|---|
| Client versions and operations | Your installed packages, selected release and application configuration: what the client reads and writes. |
| Target index URL | The operator of the index you will use. Set it in `INDEX_URL`; the example supplies the hosted reference URL. |
| Runtime for the capability check | Node.js 22 or later and network access, from any directory. |

## What carries a version

A single product can use record version 2, a product profile such as `general@2` and a library with an entirely different version number. Check the [published combination](../reference/release-sets.md#compatibility-matrix) and the [service you intend to call](../deployment.md#services). Matching one number alone is insufficient.

A [release set](../reference/release-sets.md) is one tested combination, declared under `release/`.

| Scope | Set and source |
|---|---|
| Published beta | [`dpp-release-2026-12-6`](../reference/release-sets.md#compatibility-matrix), declared in `release/dpp-release-2026-12-6.json`. Use the [publication receipt](../reference/publication-history/beta-17-publication.md) to check installed versions. |
| Previous npm publication | `dpp-release-2026-12-4` added evidence recovery and replica comparison. The [beta.16 receipt](../reference/publication-history/beta-16-publication.md) records the versions published on 23 December 2026. |
| Earlier beta | `dpp-release-2026-12-3`. All four runtime packages advanced on 13 December 2026, adding [`did:bsv` issuer resolution](dids.md). The [beta.15 receipt](../reference/publication-history/beta-15-publication.md) preserves its approved plan and source revision. |
| Earlier set | `dpp-release-2026-12`, published on 11 December 2026 and now superseded. The [beta.13 receipt](../reference/publication-history/beta-13-publication.md) preserves its approved plan and source revision. |

The inventory below describes the current release and the fields an index returns in `GET /capabilities`. For the published beta, use the [npm installation table](../packages/README.md#install-from-npm).

| Part | Current value | Release-set field | Index capability field |
|---|---|---|---|
| Packages | `@bsv/dpp-protocol@0.3.0-beta.14`, `@bsv/dpp-profiles@0.3.0-beta.14`, `@bsv/dpp-overlay@0.4.0-beta.19`, `@bsv/dpp-credentials@0.2.0-beta.11` | `packages` | `implementation`: the index's own package and version |
| Runtime | Node 22 or later, `@bsv/sdk` 4.1.2 | `runtime` | Not advertised |
| Passport records | Version 1 (14 fields) and version 2 (17 fields); version 3, the token carrier, is [parked](../reference/parked/token-carrier/README.md) | `wire.records` | `protocols`: `dpp-record` version `1` and version `2` |
| Native claim | `dpp-lifecycle-v1` | `wire.nativeClaim` | `representations`: `dpp-lifecycle-json-v1`, the claim's anchored form |
| Anchor | `bsv-attestation-anchor-v1` | `wire.anchor` | `protocols`: `bsv-attestation-anchor` version `1`; `anchorFormats` lists it as `current` |
| Acceptance record | `dpp-managed-acceptance@2`; a reader also reads `dpp-managed-acceptance@1` under its superseded rule | `wire.acceptanceRecord` | Implied by the custody profile |
| Verification report | Version `2`; earlier sets name version `1` | `wire.verificationReport` | Not advertised; each report carries `reportVersion` |
| Index contract | `0.14.0-draft` | `wire.overlayContract` | `protocols`: `overlay-http` version `0.14.0-draft` |
| Custody profile | `managed-custody@2`; the October set selects `managed-custody@1` | `custody.selected` | `profiles`: the entry of kind `custody`, id `managed-custody`, version `2`, with its options |
| Industry profiles | Current: `general@2`, and `eu-battery@2` and `eu-textile@2`, held by bindings. Retired from 14 November 2026: `battery@2`, `battery@3`, `battery@4` and `textile@1` to `textile@4`, whose records read as unsupported | The frozen manifests and the bundled bindings in `@bsv/dpp-profiles` | Not advertised by an index; each state's payload declares its own `profile` and `profile_version` |

Versions move independently. Installing a package never selects a record format or industry profile, or rewrites stored records. Its prerelease number is not a specification, wire-format or profile version. A reader may need both record decoders within one release set; an industry profile does not select a different blockchain format.

## Record versions 1 and 2

The [current npm beta](../packages/README.md#install-from-npm), `@bsv/dpp-protocol@0.3.0-beta.14`, reads v1 and v2 and writes PushDrop v2. The release checks and starter block a v3-capable protocol for production until adoption is approved.

| | Version 1 | Version 2 |
|---|---|---|
| Fields | 14 | 17 |
| Operations | Seven lifecycle names: `ACTIVATE`, `SOLD`, `RESOLD`, `REPAIRED`, `RECYCLED`, `EDIT`, `TRANSFER` | Four: `ISSUE`, `UPDATE`, `TRANSFER`, `RETIRE` |
| Control | Not proven: a `TRANSFER` that spends the tip is valid whoever signs it | Proven on every state after the first, for every reader |
| Each state names | The transaction it spends | The output it spends and the lineage's first state |
| Ending a passport | No terminal operation | `RETIRE`, after which nothing can follow |
| Commitment to an authorisation record | None | Field 15, which the managed custody profile requires on every `TRANSFER` |

The same reader call handles versions 1 and 2, including a lineage that changes from version 1 to 2. Record version 3, the token carrier, is parked outside the standard ([parked material](../reference/parked/token-carrier/README.md)). Writers write version 2 for new passports. Continue a version 1 passport as version 2 through one `UPDATE` that keeps its controller key. No version 1 state can follow version 2 ([migration](../migration.md#start-writing-version-2)).

## Check a service before you connect

1. Set `INDEX_URL` to your target and request its capability document:

```sh
INDEX_URL=https://dpp-overlay.bsvb.net node --input-type=module <<'JS'
const capabilities = await (await fetch(new URL('/capabilities', process.env.INDEX_URL))).json()
const { name, version } = capabilities.implementation
console.log('implementation', name, version)
for (const p of capabilities.protocols) console.log('protocol', p.id, p.version)
for (const p of capabilities.profiles.filter((p) => p.kind === 'custody')) console.log('custody', p.id, p.version, JSON.stringify(p.options))
JS
```

Against an index built from the current checkout, deployed for managed custody (`ACCEPTANCE_COMMITMENT=required`), it prints:

```
implementation @bsv/dpp-overlay 0.4.0-beta.19
protocol dpp-record 1
protocol dpp-record 2
protocol bsv-attestation-anchor 1
protocol overlay-http 0.14.0-draft
custody managed-custody 2 {"acceptanceCommitment":"required","controlAuthorities":[]}
```

2. Compare the advertised capabilities with your client. Stop before using an operation that does not match.

| Check | Match required | Mismatch or limit |
|---|---|---|
| Record versions and contract | Protocols include every record version you write and your client's `overlay-http` version. | An index on an overlay from beta.10 to beta.12 also prints `dpp-record` version `3`, the token carrier, which is now parked: write no version 3 state to it. A beta.9 index prints an earlier contract. |
| Custody | Match your transfer workflow to the selected profile. | `managed-custody` with `acceptanceCommitment: required` refuses a version 2 `TRANSFER` without an acceptance commitment. An index admitting version 2 without one declares `record-model-baseline@2`. |
| Publisher key | Before writing, find your countersigning key in `publisherPolicy.publisherKeys`. | A missing key blocks this write workflow. |
| Implementation | Compare advertised capabilities, not the release-set name. | Services can run older packages. Until 3 October 2026, the hosted `@bsv/dpp-overlay@0.4.0-beta.3` read and wrote the same record formats but used an earlier contract: no refusal reasons or GS1 key lookup. |

3. Check required history, export and profile operations in [Contracts](../reference/contracts.md). Reachability alone does not establish support; that guide defines the capability request and operations.

The [hosted registry](../deployment.md#services) serves the common document. Check `roles` for `registry`, `protocols` for `attestation-registry` version 1 and `registry-http` version 0.6.0, then `representations` for the format you want to send. [Validate the matching schemas](../reference/contracts.md) together. An older response may use a single `protocol` field. [Handle that format explicitly](../implement/roles/registry.md).

## Find the exact definition

| Comparing | Source |
|---|---|
| Record or claim bytes | [Specification index](../reference/specifications.md) |
| A service request or response | [Contracts](../reference/contracts.md) |
| Product fields or a selected profile | [Industry profiles](../profiles/README.md), [interoperability profiles](../interoperability/README.md) |
| Package entry points and runtimes | [Support table](../packages/support-table.md) |
| A complete release selection | [Release sets](../reference/release-sets.md) |

The [conformance source](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/conformance.md) defines the selection and compatibility requirements.

## Next

| You want to | Go to |
|---|---|
| Upgrade packages, start writing version 2, or roll back | [Migration](../migration.md) |
| Adopt a changed industry profile | [Update profiles and consuming applications](../profiles/updating-applications.md) |
| Install the current packages | [Build an application](../packages/build-an-application.md) |
| Implement the formats yourself | [Start an independent implementation](../implement/README.md) |
