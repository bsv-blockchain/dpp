# Use the barcodes, records and certificates you already have

A barcode can lead a customer to a passport. Shipment records can show what a supplier recorded. A certificate can carry a signed statement from another business. Choose what you want the receiving app to do before selecting a format.

## Before running an example

| Input | Source and requirement |
|---|---|
| Runtime and checkout | Node 22 or later, npm and git; obtain the checkout through [setup](../quick-start.md#get-the-code). |
| Completed build | Run `npm ci` and `npm run build` in the checkout root. Setup needs network access. |
| Example execution | Run the selected `node examples/<name>.mjs` command below from that root. The basic examples require no funded wallet. The EPCIS example needs a one-time [download of GS1 files](../packages/dpp-credentials.md#gs1-files) before use offline. |

| You already have | What the route does | Profile | What the packages do | Example | Page |
|---|---|---|---|---|---|
| GS1 barcodes, or a GS1 resolver | Lets a scanned code lead to a passport and its evidence | `gs1-digital-link@1` | Parse and decompress Digital Links; build and read linksets (`@bsv/dpp-profiles`) | [`node examples/resolve-digital-link.mjs`](https://github.com/bsv-blockchain/dpp/blob/1d610d7a66ab571756cb406b8654f0751e924036/examples/resolve-digital-link.mjs) | [GS1 discovery](gs1-discovery.md) |
| An EPCIS 2.0 event repository | Keeps supply-chain events, unchanged, as evidence beside a passport | `epcis-json@1` | Parse, validate, digest and classify each arrival (`@bsv/dpp-credentials/epcis-source`); import a file into your storage, pull pages from a source's standard events query and export either unchanged (`@bsv/dpp-credentials/epcis-exchange`); never sign | [`node examples/import-epcis.mjs`](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/examples/import-epcis.mjs) | [EPCIS source exchange](epcis.md) |
| Credentials from other issuers (VC Data Model 2.0, `did:web`) | Verifies them and folds the result into the passport report | `vc-di-ecdsa-rdfc-2019@1` | Verify incoming credentials under this profile only (`@bsv/dpp-credentials/exchange`) | [`node examples/verify-external-credential.mjs`](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/examples/verify-external-credential.mjs) | [External credentials](external-credentials.md) |
| An observed repair or collection | Sign one event against the products involved | `dpp-epcis-lifecycle@1` | Build, sign and verify events | [Worked repair](../packages/add-a-claim.md#follow-a-repair) | [Claim checks](../learn/evidence-and-freshness.md#did-the-workshop-record-a-repair) |
| A public passport to share with a partner | Issue and revoke a W3C credential | Passport exchange | Issue a public view and supply status evidence | [Local exchange](../packages/dpp-credentials.md#passport-exchange) | [Issuance and revocation](../packages/dpp-credentials.md#passport-exchange) |
| A partner testing UNTP | Compare a proposed exchange format with their implementation | Experimental 0.8.0 snapshot | Check the recorded discovery limitation before testing | [Compatibility result](#experimental-passport-exchange) | [Experimental mapping](#experimental-passport-exchange) |
| Product data by model, batch and item | Computes a reproducible product view for a passport page | None: a projection is a data document and a reference feature of the package, outside the standard | Project and check the digest (`@bsv/dpp-profiles`) | [`node examples/project-passport.mjs`](https://github.com/bsv-blockchain/dpp/blob/dab99763c76e4ab192a50b8dc88fe0bcb4c5ee8d/examples/project-passport.mjs) | [Projections](projections.md) |

The current release set, `dpp-release-2026-12-6`, like the earlier `dpp-release-2026-11`, carries the EPCIS route's strict parsing, schema validation, event digests and arrival classification. From 12 November 2026 the selection claims no optional profile, so it withholds `epcis-source-import-1`, the claim on that route. The earlier `epcis-source-exchange-1`, which also covered the parked mapping, moved to the ledger archive the same day.

## What each route's output feeds

Imports and projections are separate from passport operations:

| Route | Output and next step |
|---|---|
| GS1 discovery | Link to a passport page or evidence. A [passport reader](../implement/roles/passport-reader.md) verifies the response against the scanned identifier. |
| EPCIS import | Retained source with each event's validation findings, body digest and arrival classification. Passport states remain untouched. |
| External credential verification | Shared-report findings: `externalCredentialProof`, `schema`, `credentialTime`, `credentialStatus`, `issuerAuthority` and `evidenceAvailability`. |
| Projection | Product view with its own digest for a passport page. |

Keep original sources and mapping results so participants can see what survived exchange. Agree representation and profile version with the receiving party before live exchange. The [interoperability profile schema](https://github.com/bsv-blockchain/dpp/blob/bb82d30c988f7432e3157f8d60296855c7c935ba/packages/dpp-profiles/schemas/interoperability-profile.schema.json) and [exchange source](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/exchange.md) define profile selection.

## Experimental passport exchange

The [exchange module](../packages/dpp-credentials.md#passport-exchange) adds opt-in W3C issuance and revocation and a proposed United Nations Transparency Protocol (UNTP) 0.8.0 mapping. Run `node examples/passport-exchange/offline.mjs` to check a synthetic passport, conformity credential, traceability event and their signed status lists. Revoking the evidence leaves the passport active and removes support for the linked claims.

The [unmodified upstream suite](https://github.com/bsv-blockchain/dpp/blob/efc66f53b9d9140c22613739504923409f1aea3f/examples/passport-exchange/fixtures/compatibility.json) passes 15 of 16 checks on the linked example and 99 of 100 on the pinned 0.8.0 examples. The same product discovery rule fails on both inputs. The local graph proposal is tested separately. The release selection still withholds the 0.7.0 pilot and makes no UNTP conformance claim.

## Not available in this release

| Integration | Status and evidence |
|---|---|
| European Standard (EN) 18223 serialisation and Union DPP Registry integration | Not implemented, and the standard makes no European system conformance claim. An operator-supplied registration reference does not prove registration occurred. |

## Parked: compatibility profiles

| Integration | Status and evidence |
|---|---|
| Verifiable Supply Chain (VSC) SEALs, `vsc-draft-compat/0.1.0`, and mapping EPCIS events to SEALs, `epcis-vsc@1` and `epcis-vsc@2` | Parked: optional compatibility profiles that no release requires and the programme does not currently develop. From `@bsv/dpp-credentials@0.2.0-beta.6` their code is no longer in the package; [EPCIS source exchange](epcis.md#parked-map-events-to-seals) and the [credentials package](../packages/dpp-credentials.md#parked-the-vsc-compatibility-profile) say where it is kept. A mapped SEAL is unsigned until a separately authorised issuer signs it, and a [registry](../implement/roles/registry.md) refuses a new one as `unsupported` with `representation-unsupported` while SEALs it stored before stay readable; passport states remain untouched. |
| Directly signed EPCIS events, `epcis-event-vc@1` | Parked while its representation is reconsidered: no release requires it and the programme does not currently develop it. The module stays in the repository and `@bsv/dpp-protocol` no longer exports it; [EPCIS source exchange](epcis.md#parked-sign-an-event) says where it is kept. Its vectors stay as published, and passport states remain untouched. |

Next: open your route's page for its expected results and integration procedure.
