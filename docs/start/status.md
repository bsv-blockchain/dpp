# Where things stand

Application teams and operators can use this page to choose a release and identify build or deployment limits. Published packages, merged source and hosted services run at different versions.

| Status fact | Value |
|---|---|
| Source candidate | [`dpp-release-2026-12-6`](../reference/release-sets.md#the-current-set) and starter `0.1.0-beta.10`. [Use local archives](../packages/README.md#test-unreleased-source). |
| Current npm beta | [`dpp-release-2026-12-4`](../reference/publication-history/beta-16-publication.md) and [starter `0.1.0-beta.8`](../packages/create-dpp-app.md#create-your-project) |
| Hosted capability documents and merged source checked | **12 November 2026**, against [merged source](https://github.com/bsv-blockchain/dpp/tree/08bdfa0a056d970c64b1749064b92bd1e6ae9d67). |
| Standard and packages | Working draft before version 1.0; experimental packages under the Apache 2.0 licence. |
| Available work | Build passport applications, readers, writers and indexes. Run the [registry developer preview](../operate/README.md#local-registry-demo) with Docker Compose or [implement the contract](../implement/roles/registry.md). |

## Before you start

| What you are assessing | Required identity and source |
|---|---|
| Installed packages | Versions and release from your installation; its publication receipt and conformance selection. |
| Hosted deployment | Service version and features from its capability document. |

Source changes do not upgrade installed packages or hosted services.

## Published versions

[Install the beta packages](../packages/README.md#install-from-npm) in **`dpp-release-2026-12-4`**. This set adds evidence recovery and replica comparison while retaining optional [BSVA `did:bsv` issuers](../learn/dids.md) for lifecycle claims.

| Package | Published on npm, under `latest` | Previous version, still on npm |
|---|---|---|
| `@bsv/dpp-protocol` | `0.3.0-beta.13` | `0.3.0-beta.12` |
| `@bsv/dpp-profiles` | `0.3.0-beta.13` | `0.3.0-beta.12` |
| `@bsv/dpp-overlay` | `0.4.0-beta.17` | `0.4.0-beta.16` |
| `@bsv/dpp-credentials` | `0.2.0-beta.9` | `0.2.0-beta.8` |
| `@bsv/create-dpp-app` | `0.1.0-beta.8` | `0.1.0-beta.5` |
| `@bsv/create-dpp-index` | `0.1.0-beta.1`, retired | Run the index from the Compose preset |

The redesigned starter pins all four runtime packages above. Its [read-only 1Color preview](../packages/create-dpp-app.md#optional-1color-preview) starts disabled. Already generated projects keep their existing dependencies and lockfiles until you upgrade them.

The index starter is retired: its published version stays on npm, pinned to the superseded `dpp-release-2026-10-10`, and a new index runs from the [Compose preset](../operate/README.md) ([what replaces it](../packages/create-dpp-index.md)). The published checkout pins both 15 December images by digest. For the candidate, [build from source](../operate/README.md#build-from-source). Pin exact versions; consult [release sets](../reference/release-sets.md) and [migration](../migration.md) when choosing or upgrading.

## Works today

- **Create an application:** the published [application starter](../packages/create-dpp-app.md). It has an offline lifecycle exercise; live writes need a funded wallet and index access.
- **Read and verify** record versions 1 and 2. Reports cover encoding, signatures, linkage, inclusion, subject binding, claims, anchors and evidence, explicitly showing missing evidence ([quick start](../quick-start.md#read-a-live-passport)).
- **Write** record version 2 with a BRC-100 wallet, and continue a version 1 passport through the version 2 upgrade; a new passport never starts at version 1. Announce to an index before sending and push proofs ([build an application](../packages/build-an-application.md)). Record version 3, the token carrier, is [parked](../reference/parked/token-carrier/README.md).
- **Run an index** with Docker from the [Compose preset](../operate/README.md): lookups, history, evidence packages, complete exports, proof ingestion and configured-peer synchronisation. Operators can select retries for outputs left behind, and the package keeps SHIP peer discovery and SHIP/SLAP advertising as options parked outside the standard ([federation](../operate/federation.md)).
- **Sign, anchor and validate claims** about a passport, kept apart from the passport itself ([passport states and attestations](../learn/passport-and-attestations.md)).
- **Carry product data** under the current `general@2` profile. Battery and textile data go under `eu-battery@2` and `eu-textile@2`, held by bindings, and the earlier manifest profiles `battery@2`, `battery@3`, `battery@4` and `textile@1` to `textile@4` are retired: the application starter writes nothing under them, `@bsv/dpp-profiles` prepares and validates nothing under them, and a record that declares one reads as unsupported ([profiles](../profiles/README.md#retired-profiles)). An index does not judge profiles, so a state another writer issues under one is still indexed.
- **Connect other standards**: GS1 Digital Link identifiers and discovery, EPCIS 2.0.1 event import and selected W3C credential formats, with passport projections as a reference feature of the profiles package ([interoperability](../interoperability/README.md)).
- **Try hosted services:** [demonstration and deployments](../deployment.md). Index capabilities still report `@bsv/dpp-overlay@0.4.0-beta.12`, `managed-custody@1` and static peers. Discovery and advertising are off. Its peer shares its administration, so these observations do not establish independent federation.

## New in the November release

These features are in the November packages on npm. Publication establishes neither a hosted upgrade nor completed interoperability testing with another implementing party.

| Feature | Behaviour | Default, limit or remaining evidence |
|---|---|---|
| Profile validation in the report | A reader can check each token payload against its declared profile by supplying `profilePayloadValidator(ajv)` from `@bsv/dpp-profiles`. | Without a validator, schema remains `unknown`; a payload without profile stamps reports `profile-undeclared` ([payload validation](../packages/dpp-profiles.md#check-a-payload-against-its-profile)). |
| Revised managed custody | `managed-custody@2`, the one custody profile, signs acceptance records with derived keys through a BRC-100 wallet. Acceptance records can travel in evidence packages. The holder instruction record is parked, and the owner-signed transfer for version 1 lineages is removed. | Version 1 acceptance records remain readable but are no longer written. Both implementing parties accepted the version 2 signed shape in writing on 10 December 2026 ([wire acceptances](../contribute/wire-acceptances.md), [custody specification](https://github.com/bsv-blockchain/dpp/blob/b60cfb8eb2a71a82765c64ade9e10cb42c3b2af1/spec/managed-custody.md)). |
| Per-publisher write tokens | The index can issue and revoke submit and callback tokens bound to one publisher or anchoring key and one use, and refuses writes for a different key. `dpp-index connection` issues an application's pair and prints its connection file. | Complete export still needs the operator's shared export token ([run a service](../operate/README.md)). |
| **Publisher registration.** An operator can enable `POST /register` | Wallet-signed requests can be open or subject to approval. Acceptance appends a signed publisher-policy version and returns the publisher's write tokens. | Off by default; policy limit: 256 publisher entries, including retired entries ([index limits](../operate/limitations.md#index-host)). |
| Evidence and claim rules | Restricted tiers have a specified disclosure to each authorised reader, managed outputs lock to the state's controller key, and native lifecycle claims identify the state by transaction outpoint and carry no evidence facets. | See [release details](../reference/release-sets.md). |
| Directly signed EPCIS events | Parked while the representation is reconsidered: under `epcis-event-vc@1` a party signs an EPCIS 2.0 event as a W3C credential keyed by its CBV 2.0 Event Hash ID with its own key. The module stays in the repository and `@bsv/dpp-protocol` no longer exports it ([parked: sign an event](../interoperability/epcis.md#parked-sign-an-event)). | Required by no release and exported by no published package. Its vectors stay as published, and its ledger rows and claim are in the ledger archive. |

## Not working or not settled yet

Match these gaps to your version using [known limitations and open questions](../operate/limitations.md):

- nothing tells a reader which index or registry holds a publisher's records;
- a later proof does not follow synchronisation;
- readers on the October packages have no token-payload schema check, and readers on the November packages must opt in with a validator;
- identity assurance in the reference application is Ring 0: an account and brand name do not establish a verified legal identity;
- the registry preview is available as a [pinned container image](../reference/release-sets.md#compatibility-matrix) with no separate npm package. The [hosted registry](../deployment.md) is a separate deployment with no complete export.
- independently administered replication, deployment recovery objectives and Union DPP Registry integration remain unproven or unimplemented.

## Conformance evidence

The [reviewed ledger](https://github.com/bsv-blockchain/dpp/blob/08bdfa0a056d970c64b1749064b92bd1e6ae9d67/conformance/manifest.json) records implementation and evidence per requirement; read it with the [November selection](https://github.com/bsv-blockchain/dpp/blob/b60cfb8eb2a71a82765c64ade9e10cb42c3b2af1/conformance/selections/dpp-release-2026-11.json). Conformance claims are separate from passport lifecycle claims.

| Evidence | Ledger status | What remains |
|---|---|---|
| `GOV-independent-implementation` | gap | No implementation by another implementing party has passed every fixture. The programme's own Python reader was never independent and was parked on 12 November 2026. |
| `EXPORT-4-complete-export` | archived | The complete export left the standard on 12 November 2026 and is a reference feature of the index package, with its local tests; the row is in the ledger archive. |
| `EXPORT-3-durable-publication` | gap | An independently administered replica and deployment recovery objectives have not been demonstrated. |

The [independent implementation trial](https://github.com/bsv-blockchain/dpp/blob/08bdfa0a056d970c64b1749064b92bd1e6ae9d67/conformance/demonstrations/independent-implementation-2026-09.json) has no recorded full completion. Its plan was parked on 12 November 2026. The [candidate edition](../implement/editions/v1-candidate/README.md) gives participants the fixture target and [trial plan](../implement/editions/v1-candidate/trial.md) for a fresh run. From 12 November 2026 the selection requires one claim per role under `native-baseline@2`, the one baseline a claim names, with `gs1-identifier-discipline` and `profile-governance`, and withholds every other claim with its reason: the claims scoped to `native-baseline@1`, now historical, the optional custody, exchange and EPCIS profiles and version 1.0 readiness. The claims of the parked VSC compatibility profile and mappings and of the status service moved to the ledger archive the same day. The rows and the claim of the parked directly signed EPCIS event profile moved there on 14 November 2026, as did the battery demonstration row when `battery@2` was retired, and `profile-governance` requires the retirement rule from that day. The standard makes no European system conformance or product-compliance claim. Inspect evidence through [conformance review](../reference/conformance.md). Passing tests or publishing packages does not establish these outcomes.

## Open decisions

| Decision | State, and what it means for an implementer |
|---|---|
| Profile governance | Open: who versions profiles and where canonical definitions live. Until settled, frozen manifests in `@bsv/dpp-profiles` define them. |
| Object identifier derivation | Declined for now: a physical-object DID stays optional and is never derived from the passport identifier ([identity](https://github.com/bsv-blockchain/dpp/blob/b60cfb8eb2a71a82765c64ade9e10cb42c3b2af1/spec/identity.md) section 3). |
| Issuer formats of the older anchor | Open: whether historical `uora-anchor-v3` issuers admit `did:web` alongside `did:key`. Today only `did:key` is admitted. New `bsv-attestation-anchor-v1` anchors are unaffected. |
| Hosting of the reference index | Open: long-term hosting. Today the index is a standalone container reached by URL. |
| Companion profile submission | Open: whether to propose the anchoring profile as a formal companion document. No effect on implementations. |
| Brand self-custody | The reference application and app starter use platform-managed identities. The standard permits owner-held keys; starter publication and managed-custody support do not deliver brand-controlled identity migration. |
