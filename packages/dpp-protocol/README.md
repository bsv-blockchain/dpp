# @bsv/dpp-protocol

Use this library to sign a digital product passport, update its details and check its history. [Build your first signed record in Node.js](https://dpp.bsvb.net/docs/build-and-integrate/build-an-application) or [start with a complete app](https://dpp.bsvb.net/docs).

**Experimental prerelease:** For implementation and interoperability testing. APIs may change significantly before a stable release. Pin exact package versions and retain your lockfile. This package is not declared production-ready. Package versions are separate from the specification, wire-format and frozen profile versions they implement.

## Install and consume

```sh
npm install --save-exact @bsv/dpp-protocol@0.3.0-beta.14 @bsv/sdk@4.1.2
```

Use Node.js 22 or later and ECMAScript modules. Browser use of the runtime is untested. The installed archive includes the built package.

The [signed bag example](https://dpp.bsvb.net/docs/build-and-integrate/build-an-application) uses `completeState` to create the first record. It also installs the product profiles and a schema validator.

### Sign a separate claim

A workshop can sign its own statement about a product without changing the maker's passport. This example uses a fictional item and a temporary signing key.

```js
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { didKeyFromIdentityKey, signLifecycleClaim, verifyLifecycleClaim } from '@bsv/dpp-protocol'

const key = PrivateKey.fromRandom()
const claim = await signLifecycleClaim({
  claimFormat: 'dpp-lifecycle-v1',
  passportId: 'https://example.com/01/09521000000018/21/EXAMPLE',
  recordId: `${'0'.repeat(64)}:0`, // Synthetic outpoint, <txid>:<outputIndex>, for this offline example.
  eventType: 'Origin',
  timestamp: new Date().toISOString(),
  issuer: didKeyFromIdentityKey(key.toPublicKey().toString()),
  issuerKeyId: 'example',
  profile: 'general',
  profile_version: 2,
}, new ProtoWallet(key))
console.log(verifyLifecycleClaim(claim))
```

This offline example creates a temporary key and signs a native claim, `dpp-lifecycle-v1`. An issuer implementing `native-baseline@2` can produce this format with `signLifecycleClaim`. The application starter uses `@bsv/dpp-credentials/epcis-lifecycle` to sign new EPCIS events as `dpp-epcis-lifecycle@1`. Production callers supply their authorised signing capability. Signature verification alone does not establish authority, current status or blockchain inclusion.

The `@bsv/dpp-protocol/schemas/*` export carries the standard's JSON schemas. For example, load `@bsv/dpp-protocol/schemas/verification-report.schema.json` using a JSON import or Node's `createRequire`. The evidence export schema and its referenced evidence package schema are shipped together. They are data files and may also be used by other runtimes.

## Resolvable lifecycle issuers

For [`did:bsv`](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/did-bsv.md), use the bare issuance DID in `issuer` and the parent identity key's `did:key` in `issuerKeyDid`. `verifyLifecycleClaim` checks the signature offline and returns `identityBinding: 'requires-resolution'` with the compressed parent in `issuerKey`.

In `verifyPassportEvidence`, an excluded claimant fails the policy. A permitted `did:bsv` claimant still needs `authority.verify` to check the signing root and role. The callback receives `identity`, `issuerKey`, `at` and `ref` for the signed claim. Without a binding check, required authority stays unknown. The [optional resolution client](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-credentials/README.md#resolve-a-didbsv-lifecycle-issuer) lives outside the protocol package.

## Public API

`src/index.ts` re-exports the whole surface, so `@bsv/dpp-protocol` is the only
specifier anything needs:

| Module | What it owns |
|---|---|
| `codec.ts` | The 14-field version 1 layout and the 17-field version 2 layout, selected by field count: encode and decode per `spec/record-model.md` §3 and `spec/record-model-v2.md` §3 |
| `signatures.ts` | The canonical signature preimages: unframed for version 1 (§5), framed and domain-tagged for version 2 (`record-model-v2.md` §5) |
| `transition.ts` | Which operation may change what, state by state, for every version: the version 2 control proof, the terminal `RETIRE` and the single upgrade transition |
| `owner.ts` | The owner and controller key, the linkage scalar and the control proof of version 2 |
| `holderDestination.ts` | From `0.3.0-beta.14`, call `validDestinationProposal(candidate, request, at)` before prompting the recipient. For initial acceptance use `inspectHolderDestination` with signature and linkage. A recipient who independently rederived and checked the destination key can replay `verifyDeliverySignature(candidate, request, at, signature)`. Neither helper proves inclusion or current ownership. |
| `acceptance.ts` | The managed acceptance record `dpp-managed-acceptance@2` (`spec/managed-custody.md` §3), signed with the custodian's derived key: inspect, sign, commit and bind to the `TRANSFER`; the superseded `@1` is read under §9 |
| `evidencePackage.ts`, `managedCustodyExport.ts` | Signed manifest and inventory inspection. Pass `{ requiredCustodyProfile: 'managed-custody@3' }` to `inspectEvidencePackage` when an operation requires the proposed custody export rules. A missing selection yields `not-selected`. |
| `verifyChain.ts` | Chain verification from genesis, including SPV inclusion; `inspectChain` is the same loop reported finding by finding |
| `evidence.ts` | `verifyPassportEvidence`, the one verification contract of `spec/verification.md`: sixteen named checks, four answers each, an expected subject and a latest-state observation, across the token, attestation, anchor and credential rails |
| `anchor.ts` | The generic complete-representation anchor `bsv-attestation-anchor-v1` (`spec/rules.md` §5): build, strict decode and check-by-check inspection |
| `attestation.ts` | Native lifecycle claims `dpp-lifecycle-v1` (`spec/rules.md` §3): validate, sign, verify and digest |
| `blob.ts` | Owner-tier blob hash binding (§7) |
| `canonical.ts` | The canonical bytes an attestation is signed and hashed over: a refusing subset of JCS (`spec/rules.md` §4) |
| `constants.ts`, `types.ts` | The shared vocabulary both of the above are written against |

For a public package selecting `managed-custody@3`, inspection checks the declared acceptance dispositions against the carried transfer outputs. It checks the nested package inventories, BEEF transactions, signed record representations and recognisable custody records in text and JSON. Exporters must also check any application-specific encodings they carry and their own records of which acceptances they hold. Supply a trusted `expectedSigner` when the operation depends on a particular exporter.

The package reads no event format and no product identifier scheme. The EPCIS lifecycle claim `dpp-epcis-lifecycle@1` is in `@bsv/dpp-credentials/epcis-lifecycle`, and `verifyPassportEvidence` is given it through `credentialVerifier`. `test/entry-point-scope.test.ts` holds that boundary.

### Optional wallet network check

Use `await assertWalletNetwork(wallet, 'test', { height, header })` with an independently trusted block height and 80-byte header in hex. The check maps the BRC-100 names `mainnet` and `testnet` to `main` and `test`. A network name alone cannot distinguish all test chains. A missing or different required header stops the action.

For a holder, pass `{ checkpoint: { height, header } }` as the fifth argument to `proveHolderDestination` to check the requested network before key access, immediately before signing and after approval. Passing `{}` checks the network name alone. Omitting this argument preserves offline signing. These checks rely on the wallet's answers and do not establish inclusion or authorise a payment.

## Versions and compatibility

The package was renamed from `@bsv/dpp-core`. Existing consumers must [migrate their imports and schema paths](https://dpp.bsvb.net/docs/releases/migration#rename-dpp-core-to-dpp-protocol); the active release contains no wrapper under the old name. This is `@bsv/dpp-protocol@0.3.0-beta.14`, selected by `dpp-release-2026-12-6`. See [release history](https://dpp.bsvb.net/docs/releases/release-history).

The October set selected `0.3.0-beta.9`, which stays on npm. To test unreleased changes from a checkout, [install local archives](https://dpp.bsvb.net/docs/reference/packages#test-unreleased-source).

This package implements the standard's rules for record versions 1 and 2, signed claims and verification reports. The other reference packages use those rules. Independent implementations follow `spec/` and test against `fixtures/`.

Version 1 adds JSON conventions for fields 9 and 10 in `spec/record-model.md`. It retains the original 14 fields and the rules that link records. Start new passports with record version 2.

## Local General 1Color reader preview

From a source checkout with Node 22 and the workspace dependencies installed, run `npm run check:1color -w @bsv/dpp-protocol`. It builds a private tarball, installs it in a temporary project and checks the General example and both historical readers. Use `npm run pack:1color -w @bsv/dpp-protocol` to build just the tarball. The preview ships its own README, schemas and runnable examples. The `@bsv/dpp-protocol/one-color` subpath is available only in that local preview. Production issuance policy and the current release set remain unchanged.

## Working on it

```
npm run build      # tsc to dist/, which is what the exports map points at
npm run typecheck  # the same compile, emitting nothing
npm test           # the whole suite runs offline
```

The build matters. `main`, `types` and the `exports` map all point into
`dist/`, and nothing aliases the specifier back to `src/`, so a consumer that
has not built this package fails to resolve it rather than falling back to
source. A fresh clone should run `npm run build --workspaces` before anything
that imports `@bsv/dpp-protocol`.

## The rule that governs it

Within the reference implementation this package is the single place the
standard's rules are coded, and no reference consumer reimplements any of it:
if a consumer needs behaviour that is not here, the change belongs here, with a
test. The normative text is the specification, not this package: `spec/`
defines the rules, `fixtures/` pins the bytes, and an independent
implementation reproduces both without this code. Where this package and the
specification disagree before version 1.0, `GOVERNANCE.md` names the
tiebreaker.

## Licence

[Apache License 2.0](LICENSE). Third-party dependencies and artefacts retain their own terms and notices.
