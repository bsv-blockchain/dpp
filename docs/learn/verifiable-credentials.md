# Verifiable credentials

If a supplier sent you a signed certificate, [check the original](../interoperability/external-credentials.md) against the product, signer and current status. If you’re giving another business a copy of the public passport, [issue a credential and plan how to revoke it](../packages/dpp-credentials.md#passport-exchange). Agree on the format first.

Application teams can use this page to select and verify supported World Wide Web Consortium (W3C) credentials exchanged with partners. Native DPP builds use signed, anchored lifecycle claims and do not need W3C credentials; see [build an application](../packages/build-an-application.md), "Sign and anchor a lifecycle claim".

## Before you start

| Task | Inputs and where they come from |
|---|---|
| Runtime | Node 22 or later; the package runs server side only. |
| Run exercises | Use the [checkout](../quick-start.md#get-the-code) root after `npm ci` and `npm run build`. Tests supply local identity documents and status evidence; no wallet or funds. |
| Verify a credential | The received credential, contexts and issuer documents through a document loader, observation time, status policy and authority policy. For an external credential, retain its exact received bytes. |
| Bind the subject | Take the expected product identifier from your own request, never from the credential. |

## What a credential is

A verifiable credential (VC) names an issuer and subject and secures claims with a proof a recipient can check. Beside a digital product passport's (DPP) history, it can carry product assertions or lifecycle events, such as repairs.

A [DID](dids.md) identifies the issuer and leads to verification keys; the proof attributes its statement to a key. Acceptance still needs evidence and policy. A DID document establishes neither accreditation nor truth, and a passing proof does not raise identity assurance above [Ring 0](identity-and-authority.md#ring-0).

Native lifecycle claims and W3C credentials are different formats. Signing a native claim does not produce a credential, or vice versa.

## What the packages support

[`@bsv/dpp-credentials@0.2.0-beta.11`](../packages/dpp-credentials.md#passport-exchange) verifies external passport credentials and supports opt-in issuance and revocation. The [parked VSC SEAL](#parked-the-vsc-seal) is outside the current package.

| Representation | What you can do | Entry point and functions | Ledger status |
|---|---|---|---|
| External passport credential, profile `vc-di-ecdsa-rdfc-2019@1` | Verify only, with `ecdsa-rdfc-2019` proofs; this profile has no issuance API | `@bsv/dpp-credentials/exchange`: `verifyExternalCredential`, and `externalCredentialVerifierFor` to feed the passport report | `tested`: rows `EXTC-1-representation`, `EXTC-5-registry-intake` |

The proof suite in that table:

- **`ecdsa-rdfc-2019`** is an ECDSA signature with a P-256 key over the credential's canonical form. The external profile uses it with VC Data Model 2.0 and `did:web` issuers.

`verifyExternalCredential` comes from `@bsv/dpp-credentials/exchange`, not from the root entry point: importing it from `@bsv/dpp-credentials` gives `undefined`.

Another representation is parked: `epcis-event-vc@1`, a GS1 EPCIS event signed by the party that observed it as a VC 2.0 credential under ES256K, keyed by the event's CBV 2.0 Event Hash ID and anchored by its exact bytes. The directly signed EPCIS event profile is parked while its representation is reconsidered. The module stays in the repository and is no longer exported from `@bsv/dpp-protocol`, no release claims it, and its rows are in the ledger archive ([parked: sign an event](../interoperability/epcis.md#parked-sign-an-event)).

The ledger rows are in the [conformance ledger](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json); [conformance and the ledger](../reference/conformance.md) explains how to read and check them.

## Run the credential exercises

1. Run both exercises from the prepared checkout:

```sh
npm run test -w @bsv/dpp-credentials -- test/exchange.test.ts test/exchange-vectors.test.ts
npm run test -w @bsv/dpp-credentials -- test/strict-json.test.ts test/temporal.test.ts
```

| Command above | Coverage | Expected result |
|---|---|---|
| First | External credentials: valid, altered, expired, revoked and unsupported | `Tests  60 passed (60)` |
| Second | Strict parsing of exact bytes and the validity interval the verifier shares | `Tests  5 passed (5)` |

Passing tests include refusals of deliberately invalid inputs.

2. From the same directory, run `node examples/verify-external-credential.mjs`:

```sh
node examples/verify-external-credential.mjs
```

| Local input | Expected finding |
|---|---|
| Original external credential supplied by the example | Every check prints `Holds:`, one line per check. |
| Copy with one subject value changed | on the altered copy `proof` prints `FAILS:`, as it should, and the command still exits with status 0. |

## Connect an issuer or verifier

1. Install [@bsv/dpp-credentials](../packages/dpp-credentials.md) at its exact version: `npm install --save-exact @bsv/dpp-credentials@0.2.0-beta.11`.
2. **Verify an external credential:** pass the retained bytes to `verifyExternalCredential` from `@bsv/dpp-credentials/exchange`. [External credential verification](../interoperability/external-credentials.md) supplies the complete call, policy and vector mapping.
3. **Include it in a passport report:** pass exact bytes as `externalCredentials` evidence to `verifyPassportEvidence`. Supply a policy `credentialVerifier` made with `externalCredentialVerifierFor` from `@bsv/dpp-credentials/exchange`.

Read proof, issuer authority, subject binding, time and status separately. Stop short of claiming verification for a finding left `unknown` by missing status or authority evidence, even if the proof passes ([evidence and its limits](evidence-and-freshness.md)). Anchor only the original secured bytes: a derived presentation or reformatted copy has different bytes and a different commitment.

## Experimental issuance

The [exchange module](../packages/dpp-credentials.md#passport-exchange) adds W3C passport issuance and revocation under `dpp-passport-di@1` and experimental UNTP exchange against the 0.8.0 development snapshot. The [interoperability results](../interoperability/README.md#experimental-passport-exchange) cover a serial passport and separate conformity and traceability credentials. The earlier 0.7.0 pilot has its own ledger rows.

## Application signer

The reference application, whose source is not public, issues and verifies compact JSON Web Signature (JWS) credentials using an injected ES256K signer (ledger row `EXCH-4-signer`, `tested`). The signer is absent from published packages and does not close the gaps below.

## What remains incomplete

| Capability | Ledger status and remaining work |
|---|---|
| United Nations Transparency Protocol (UNTP) 0.7.0 passport | `gap` (row `UNTP-0.7.0-dpp`): a function-level application pilot exists whose credential names the pinned UNTP context and validates against the pinned schema only when the caller supplies the artefact bytes; no route exposes it, and none of it is public evidence |
| UNTP 0.7.0 traceability event | The earlier pilot lacks an event export in this version (row `UNTP-0.7.0-dte`). |
| UNTP 0.8.0 product discovery | The unmodified upstream graph rule fails for two inputs (row `UNTP-0.8.0-graph`). |
| An optional ES256 application signer | Not implemented; the tested ES256K signer does not provide it (row `EXCH-4-signer`) |

The [external credential profile](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/external-credential-profile.md) defines the external representation. The BSV DID method does not replace the DID method, proof purpose or curve a profile selects.

## Parked: the VSC SEAL

The Verifiable Supply Chain (VSC) SEAL, profile `vsc-draft-compat/0.1.0`, is an optional compatibility profile that no release requires and the programme does not currently develop. Its code left `@bsv/dpp-credentials` in 0.2.0-beta.6 and stays in the repository history ([parked profile](../packages/dpp-credentials.md#parked-the-vsc-compatibility-profile)), the current release set, `dpp-release-2026-12-6`, does not claim it, nor did the earlier `dpp-release-2026-11`, and the parked [VSC profile](https://github.com/bsv-blockchain/dpp/blob/bb82d30c988f7432e3157f8d60296855c7c935ba/spec/vsc-profile.md) defines it.

| Representation | What you could do | Entry point | Ledger |
|---|---|---|---|
| VSC SEAL, profile `vsc-draft-compat/0.1.0` | Issue and verify, with `Ed25519Signature2020` or `bbs-2023` proofs, in the earlier 0.2.0-beta.5 only | None from 0.2.0-beta.6 | Rows `VSC-2-structure` and `VSC-3-proofs`, in the ledger archive from 12 November 2026 |

- A **SEAL** is the credential the VSC profile uses to carry a signed supply chain event, its subjects and supporting references.
- **`Ed25519Signature2020`** is an Ed25519 signature over the credential's canonical form.
- **`bbs-2023`** is a BBS signature that lets a holder later present only some of the claims, through a derived proof bound to one presentation request. Proving that the presenter is the holder, and an HTTPS transport for presentations, are not implemented.

Issuing a SEAL takes the event and product subject, the issuer's DID document, a status entry and a signing key that document authorises for assertion. The suites need their own keys; a wallet's BSV key is not interchangeable. An existing caller of `issueSealEd25519`, `issueSealBbs` or `verifySeal` stays on the earlier `0.2.0-beta.5`; the [package guide](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-credentials/README.md) at commit `8c82c5e`, which carries the profile, shows the calls with their document loader and policies.

The exact upstream VSC context and its test suite were never available, so the parked profile declared its own context; rows `VSC-context-upstream` and `VSC-conformance-suite`, never assessable, are in the ledger archive with the profile.

## Next

| You are | Go to |
|---|---|
| Verifying a partner's credential | [External credential verification](../interoperability/external-credentials.md) |
| Building with the packages | [@bsv/dpp-credentials](../packages/dpp-credentials.md), then [gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence) to add credentials to a report |
| Implementing a verifier yourself | [Attestation verifier](../implement/roles/attestation-verifier.md) |
