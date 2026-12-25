# Record a repair or other event

A workshop can sign its own record of a repair without editing the maker’s passport. The signed statement is called a **claim**. A reader can compare it with a public reference called an **anchor**. Someone still needs to store the original signed statement.

## Choose the format before signing

| What are you doing? | Use this route |
|---|---|
| Adding work your team observed in the generated app | [Follow a repair](#follow-a-repair). The current starter writes `dpp-epcis-lifecycle@1`. |
| Building a native issuer for the baseline standard or maintaining a native integration | [Sign a test claim](../quick-start.md#sign-a-claim) or follow [steps 1 to 5](#before-you-start) for `dpp-lifecycle-v1`. Its four event categories have no field for a repair description. |
| Checking an existing statement | Keep its original bytes and format. [Choose the matching check](../learn/evidence-and-freshness.md#did-the-workshop-record-a-repair). |
| Correcting the maker’s product details | [Update the same passport in the app](../start/app-quick-start.md#update-the-same-passport) or [follow the writer in code](how-the-writer-works.md#update). Check a separate workshop statement on its own merits. |

## Follow a repair

A workshop has serviced a battery. It wants to record the repair against that same battery. EPCIS is a standard way to describe events involving products. Open [the repair example](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/fixtures/vectors/dpp/epcis-lifecycle/v1.json#L801-L824) and look for `object-event-repair`.

1. **Identify the item.** The event lists the battery in `epcList`. Its serial is `BAT-0001`. A binding connects that identifier to the full [passport address](../identifiers.md). A match to the product class alone cannot tell you that this battery took part.
2. **Record what happened.** Here `ObjectEvent` with `action: OBSERVE` and `bizStep: repairing` records work on the existing battery. It says nothing about which component was replaced. A statement about a cost or part needs supporting data.
3. **Check who may sign.** In the [starter](create-dpp-app.md#lifecycle-claims), the operator supplies grants for the signer’s role, purpose, product and event time. The [credentials library](dpp-credentials.md#entry-points-and-their-main-functions) exposes `buildEpcisLifecycleClaim` and `signEpcisLifecycleClaim` through `@bsv/dpp-credentials/epcis-lifecycle`. Preserve the original event and the complete signed claim.
4. **Decide where to keep it.** Check that the registry advertises `dpp-epcis-lifecycle-json@1` before submitting. The [hosted registry](../deployment.md#services) has different capabilities from the index. A storage receipt is separate from publication, which can incur fees. A service publishing this claim creates one anchor per bound passport.
5. **Check what the buyer can see.** [Read the results for BAT-0001](../learn/evidence-and-freshness.md#did-the-workshop-record-a-repair). Check for corrections before relying on an earlier statement. A correction uses a new signed declaration and keeps the original.

To see why the repair leaves the maker’s version unchanged, run `npm test --workspace api -- test/lifecycle-claims.test.ts` from the [installed app](create-dpp-app.md#create-and-check-offline). It may fetch test dependencies. The [repair test](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/test/lifecycle-claims.test.ts#L254-L262) checks that no new product appears and that the original history stays unchanged. The [refusal test](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/test/lifecycle-claims.test.ts#L451-L465) changes “inspecting” to “repairing” after signing. The test registry refuses it with HTTP 422.
## Before you start

The numbered steps below are for the native format. Steps 1 and 2 build and check an example. The online check sends example data to a service. Keep real customer information out of it. Stop before storage or publication unless you have access and authority.

| You need | For | Where it comes from |
|---|---|---|
| Node 22 and the [published packages](README.md), including `@bsv/sdk@4.1.2` | Signing and checking | Exact versions from npm, or local archives for unreleased source |
| Built source checkout | Optional offline exercises | [Get the code](../quick-start.md#get-the-code), then `npm ci` and `npm run build`; run from the checkout root |
| Network access to the hosted index and registry | Step 2 and the hosted reader example | The URLs in those examples |
| The passport identifier | The claim's subject | The product's label or data carrier, never a lookup result |
| An identity key in a BRC-100 wallet | Signing; its `did:key` is your issuer name | [Choose a wallet](../operate/wallet-broadcast-proofs.md#choose-a-wallet) |
| A registry that will hold the claim | Readers get the claim from it | The hosted registry, which stores only with its write token ([ask the programme](../start/choose-your-path.md#contact-the-programme)), or your own ([registry guide](../implement/roles/registry.md)) |
| An anchoring service and an index that admits its anchors | The anchor | The hosted registry anchors what it stores. Otherwise your own funded wallet and an index whose `POST /submit` you may use: the hosted index needs its operator's token, and your own runs [@bsv/dpp-overlay](dpp-overlay.md) |

Signing and checking need only the runtime/packages, identifier and signing key. Storage and anchoring need the service arrangements in the last two rows. Nothing before step 3 spends money or stores anything.

Try the optional offline exercises first:

```sh
node examples/lifecycle-v2.mjs
node examples/verify-attestation-anchor.mjs
```

The first ends with a recycler's claim about a retired passport and its anchor, printing `Every sentence above holds.` The second checks the test claim and anchor with six `Holds:` lines. [Sign a claim](../quick-start.md#sign-a-claim) uses that claim's published test key.

## 1. Fill in the claim

These steps sign the native claim, `dpp-lifecycle-v1`. The native baseline issuer uses `signLifecycleClaim`. The starter signs new events as [EPCIS lifecycle claims](#the-epcis-lifecycle-claim). Check each registry’s capability document for the representations it accepts.

For a new native statement, write `recordId` as `<txid>:<outputIndex>`. Use the 64 lower-case hexadecimal characters of the transaction ID and the decimal output index with no leading zeroes. A reader can also verify a claim signed before 1 November 2026 with the original transaction ID alone. [Keep historical signed bytes unchanged](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md#L43).

Use exactly these fields. `signLifecycleClaim` refuses any other with `unsupported claim field <name>` ([rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) section 3).

| Field | What to put |
|---|---|
| `claimFormat` | Always `dpp-lifecycle-v1` |
| `passportId` | The passport identifier exactly as the product carries it, at most 512 bytes |
| `recordId` | The outpoint of the passport state the claim is about, written `<txid>:<outputIndex>`: the transaction identifier, a colon and the output index, such as `4566f1de…6331:0`. `signLifecycleClaim` refuses any other spelling. The example below uses the latest state |
| `eventType` | One of `Origin`, `Transfer`, `Transformation` or `Disposition`. A repair is `Transformation` and a recycling `Disposition` ([rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) section 2) |
| `timestamp` | When the event happened: an ISO date-time with a time zone, such as `2026-10-01T09:30:00Z` |
| `issuer` | Your DID. With a wallet key, `didKeyFromIdentityKey(identityKey)` |
| `issuerKeyId` | A label for the signing role, such as `repair bench 1`, at most 256 bytes. It does not select a key |
| `issuerKeyDid` | Omit it when `issuer` is a `did:key`. For a resolvable issuer such as [`did:bsv`](../learn/dids.md#connect-a-did-to-a-claim), supply the `did:key` of the parent identity key. |
| `profile`, `profile_version` | The product data profile, normally the one the passport's payload declares, such as `general` and `2`. A new claim does not name a retired profile |

## 2. Sign it, have a registry check it and prepare the anchor

Save this as `add-claim.mjs` and run `node add-claim.mjs` in your project. It signs a repair claim about the latest state, requests hosted registry validation and builds the anchor. It stores no claim and broadcasts no transaction:

```js
import { Beef, PrivateKey, ProtoWallet } from '@bsv/sdk'
import {
  LIFECYCLE_MEDIA_TYPE, LIFECYCLE_REPRESENTATION, buildAttestationAnchor, chainFromBeef, didKeyFromIdentityKey,
  findDppOutputs, inspectAttestationAnchor, lifecycleClaimDigest, signLifecycleClaim, verifyLifecycleClaim,
} from '@bsv/dpp-protocol'

const index = 'https://dpp-overlay.bsvb.net'
const registry = 'https://dpp-resolver.bsvb.net'
// The passport you worked on: take its identifier from the product's label, never from a lookup result.
const passportId = 'https://dpp.bsvb.net/01/09529530005688/21/E18E296BB180'

// Your signing key. A throwaway test key here; in production, your BRC-100 wallet.
const wallet = new ProtoWallet(PrivateKey.fromRandom())
const { publicKey: identityKey } = await wallet.getPublicKey({ identityKey: true })

// The state the claim is about: the passport's latest state, and the profile its payload declares.
const lookup = await (await fetch(`${index}/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service: 'ls_dpp', query: { passportId } }) })).json()
if (lookup.outputs.length === 0) throw new Error(`the index holds nothing for ${passportId}`)
const merged = Beef.fromBinary(lookup.outputs[0].beef)
for (const output of lookup.outputs.slice(1)) merged.mergeBeef(output.beef)
const tip = chainFromBeef(merged, passportId).at(-1)
const { state, outputIndex } = findDppOutputs(tip)[0]
const payload = JSON.parse(state.payloadPublic)

// 1. Fill in and sign the claim.
const claim = await signLifecycleClaim({
  claimFormat: 'dpp-lifecycle-v1',
  passportId,
  recordId: `${tip.id('hex')}:${outputIndex}`,
  eventType: 'Transformation',
  timestamp: new Date().toISOString(),
  issuer: didKeyFromIdentityKey(identityKey),
  issuerKeyId: 'repair bench 1',
  profile: payload.profile,
  profile_version: payload.profile_version,
}, wallet)
console.log('signed by', claim.issuer, 'about state', claim.recordId)
console.log('signature', verifyLifecycleClaim(claim, { passportId }).signature)

// 2. Ask the registry to check it. Validation is open and stores nothing.
const url = new URL('/validate', registry)
url.searchParams.set('subject', passportId)
const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(claim) })
const result = await response.json()
console.log('registry answered', response.status, result.outcome)
for (const check of result.report.checks.filter(({ name }) => ['nativeAttestationSignature', 'subjectBinding', 'credentialTime'].includes(name))) console.log(' ', check.name, check.status)

// 3. Build the anchor an anchoring service sends: its key signs a commitment to the claim's exact bytes. Nothing is sent here.
const anchoringService = new ProtoWallet(PrivateKey.fromRandom())
const { publicKey: anchoredBy } = await anchoringService.getPublicKey({ identityKey: true })
const digest = lifecycleClaimDigest(claim)
const anchor = await buildAttestationAnchor({
  digest,
  attestationId: `urn:sha256:${digest}`,
  issuer: claim.issuer,
  subject: passportId,
  attestationType: claim.eventType,
  representation: LIFECYCLE_REPRESENTATION,
  mediaType: LIFECYCLE_MEDIA_TYPE,
  anchoredBy,
}, anchoringService)
const inspection = inspectAttestationAnchor(anchor)
console.log('anchor signature', inspection.signatureValid, '; key derivation', inspection.keyDerivationValid, '; commits to', inspection.metadata.attestationId.slice(0, 22) + '...')
```

It prints, with your own `did:key` and digest:

```
signed by did:key:zQ3sh... about state 122bb72c201f
signature verified
registry answered 200 verified
  nativeAttestationSignature pass
  subjectBinding pass
  credentialTime pass
anchor signature true ; key derivation true ; commits to urn:sha256:40a5b2499a2...
```

| Output | Meaning and next action |
|---|---|
| `122bb72c201f` | Beginning of the latest state's identifier when this page was written; your `did:key` and digest differ |
| `verified` | Signature only. Also check `subjectBinding` against the passport named in `subject` |
| `subjectBinding fail subject-mismatch` | A different passport's claim can still have a `verified` signature |
| `credentialTime` | Checks that the claim is within its time |
| Other checks: `unknown` | Missing evidence, such as passport history and the anchor, was not sent |
| `issuerAuthority`: `unknown`, `policy-missing` | The registry applies no accepted-issuer list |
| `invalid` | Read `issues`: altered bytes give `native claim signature does not verify`; extra fields give `unsupported claim field <name>` |

Stop on an invalid claim and sign again from unsigned fields. Never edit a signed claim: every byte change breaks its signature and anchor digest.

In production, replace the `ProtoWallet` with your BRC-100 wallet, for example `new WalletClient('auto', '<your application's domain>')` from `@bsv/sdk` ([choose a wallet](../operate/wallet-broadcast-proofs.md#choose-a-wallet)). `signLifecycleClaim` asks it for one signature under protocol `[1, 'dpp attestation v1']`, with the passport identifier as key identifier.

## 3. Store it

Send the signed claim to the registry you arranged ([registry contract](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/contracts/registry.yaml)).

| Request or response | Required content or meaning |
|---|---|
| Request | `POST /attestations`, with the signed claim as its JSON body |
| Hosted authentication | `Authorization: Bearer <token>` using the registry's write token; requests without it are refused |
| Verified claim | `202`, with `attestationId`, `anchored` and `anchorStatus` (`unanchored` or `broadcast`) |
| Native `attestationId` | `urn:sha256:` followed by the claim's digest |
| Same bytes sent twice | `409` `duplicate_attestation`; stores nothing |
| Invalid claim | `422`; stores nothing |
| Read back | `GET /attestations/{attestationId}/proof` returns the claim, exact `securedBytes` and, once anchored, the anchor's outpoint |

A registry that anchors, including the hosted one, builds and broadcasts the anchor itself. Skip step 4 in that case.

## 4. Anchor it, if your registry does not

The anchoring service uses its own BRC-100 wallet and follows the [writer procedure](../operate/publish-with-the-writer.md#before-you-publish).

1. Confirm its identity key is `anchoredBy`; otherwise `buildAttestationAnchor` throws.
2. Put the step 2 anchor in a transaction output and build the transaction unsent.
3. Announce with `POST /submit` on topic `tm_attestation`.
4. Send only if the index admits it. Stop before broadcasting if admission is refused.
5. Once mined, push the block proof to `POST /arc-ingest`.

| Index condition | Effect |
|---|---|
| Operator names anchoring services | Only those keys are admitted; configure your index with `ANCHOR_SERVICE_KEYS` |
| No named anchoring services | Any anchoring service is admitted |
| Anchor stored only on your index | Only readers asking that index find it. The hosted index takes records only from its own peer |

## 5. Tell the passport's publisher, and check that readers find it

Tell the passport's publisher, and the readers you expect, which registry holds your claims and what your issuer DID is, because nothing in the passport or the anchor names the registry. A reader accepts your claims only if its policy lists your DID in `claimIssuers`; otherwise it reports `issuerAuthority` as `fail` with `authority-unconfirmed`.

Save this as `find-claims.mjs`; it reads the three anchored claims the hosted reference holds for its version 2 passport under the demonstration prefix 952:

```js
import { Beef } from '@bsv/sdk'
import { inspectAttestationAnchor } from '@bsv/dpp-protocol'

const index = 'https://dpp-overlay.bsvb.net'
const registry = 'https://dpp-resolver.bsvb.net'
const passportId = 'https://dpp.bsvb.net/01/09529530005688/21/E18E296BB180'

// The anchors: any index that holds them finds them by subject (one page here; continue with `after` for more).
const { outputs } = await (await fetch(`${index}/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service: 'ls_attestation', query: { subject: passportId } }) })).json()
// The claims: only the registry that holds them can list them.
const { items } = await (await fetch(`${registry}/attestations?subject=${encodeURIComponent(passportId)}`)).json()
const held = new Set(items.map(({ attestationId }) => attestationId))

for (const { beef, outputIndex } of outputs) {
  const tx = Beef.fromBinary(beef).txs.at(-1).tx
  const { metadata } = inspectAttestationAnchor(tx.outputs[outputIndex].lockingScript)
  console.log(metadata.attestationType, metadata.issuer.slice(0, 20), held.has(metadata.attestationId) ? 'claim held by this registry' : 'claim not held by this registry')
}
```

`node find-claims.mjs` prints:

```
Transformation did:key:zQ3shueJ69UR claim held by this registry
Transfer did:key:zQ3shueJ69UR claim held by this registry
Origin did:key:zQ3shueJ69UR claim held by this registry
```

For your claim, select your passport, submission index and registry. Run [the full reader](dpp-protocol.md#gather-a-passports-evidence) with your DID in `claimIssuers` and anchoring key in `anchoringServices`. Expect `nativeAttestationSignature`, all three anchor checks and `issuerAuthority` to pass. An anchor without claim bytes leaves six checks `unknown`, listed on that page.

## The EPCIS lifecycle claim

Before attempting qualified issuance, obtain the issuer's evidence for its role, purpose, product scope and event time. The starter requires an operator-configured grant for every bound passport. An explicit declaration correcting another issuer's claim also requires permission to make that correction. The reader can verify the signature of an existing claim even when it lacks the evidence to confirm the role. [Configure lifecycle issuance grants](../migration.md#configure-lifecycle-issuance-grants).

A second claim format, `dpp-epcis-lifecycle@1`, is for a party that records what happened as EPCIS data. It is not in `@bsv/dpp-protocol`, which holds no EPCIS code: import it from `@bsv/dpp-credentials/epcis-lifecycle`. Instead of one of the four event types, the claim carries one EPCIS 2.0.1 event exactly as it was captured, with `eventID`, objects, business step, locations and party roles, and binds it to each passport whose product the event names. It states the role you sign in (`observer`, `owner`, `custodian` or `authorised-reporter`) and the passports you claim it for, and it is signed over its RFC 8785 bytes under `[1, 'dpp epcis lifecycle v1']` with key identifier `event`. `buildEpcisLifecycleClaim` refuses an event that names no object, so a business step, a sale or a token transfer alone is never issued as an event, and `signEpcisLifecycleClaim` signs through the same wallet call as the native claim. `verifyEpcisLifecycleClaim` reports structure, semantics, product binding, signature, authority, possession, ownership, anchor, inclusion and correction state each on its own, and the anchor is one output per bound passport. A passport's verification report takes the claim through its `credentialVerifier`, which `epcisLifecycleCredentialVerifierFor` returns. Compare the [event rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/epcis-lifecycle-claim.md), [worked cases](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/fixtures/vectors/dpp/epcis-lifecycle/v1.json) and [report fields](../learn/evidence-and-freshness.md#did-the-workshop-record-a-repair).

The native claim this page describes stays readable and verifiable, and existing claims keep their meaning. The [application starter](create-dpp-app.md#lifecycle-claims) issues lifecycle claims in the EPCIS format only and keeps the native claims it issued before as historical. Other producers of native claims still issue `dpp-lifecycle-v1` until they change, so a reader keeps verifying it. Before submitting an EPCIS claim, check that `GET /capabilities` lists `dpp-epcis-lifecycle-json@1` in `representations`. Send that representation with the exact canonical text of the signed claim in the `claim` field. See the [dated registry capabilities](../deployment.md#services), including the supported EPCIS representation. The [release selection](../reference/conformance.md) describes which behaviours have been qualified. A supported starter workflow alone does not establish conformance.

## What is not settled

- **Finding the registry.** No anchor, passport state, capability document or GS1 link names it, so a reader learns it from the passport's publisher, outside the standard.
- **What was done.** A native claim carries no free-form payload, only the event's type and time, so it cannot say what was repaired, by whom or where, or hold the evidence a profile's event mapping asks for.
- **Which types exist.** None of the four lifecycle event types is for a test or certification as such. A certifier needing its own vocabulary can issue a W3C credential with its own tooling instead; [@bsv/dpp-credentials](dpp-credentials.md) verifies it under `vc-di-ecdsa-rdfc-2019@1`.
- **Being accepted.** Identity is at Ring 0: your key identifies you, and only the platform account vouches for who holds it. No route yet puts a claimant on readers' lists, and a role such as a notified body for conformity claims would need an identity ring that is not live ([identity and authority](../learn/identity-and-authority.md)).
- **Writing to the hosted services.** Storing a claim requires the registry’s write token. Announcing an anchor requires the index’s submit token and an allowed anchoring key. [Registering a state publisher](../deployment.md#registration-and-operator-keys) does not grant either registry access or authority to anchor.

[Known limitations](../operate/limitations.md) lists the reference services' other open gaps.

## Next

| To | Go to |
|---|---|
| Decide between a claim and a passport update | [Passport states and attestations](../learn/passport-and-attestations.md) |
| See how readers decide whom to accept | [Identity and authority](../learn/identity-and-authority.md) |
| Issue a W3C credential with your own tooling instead | [Verifiable credentials](../learn/verifiable-credentials.md), [external credential verification](../interoperability/external-credentials.md) |
| Hold claims yourself | [Registry](../implement/roles/registry.md) |
| Read the report a reader makes of your claim | [Gather a passport's evidence](dpp-protocol.md#gather-a-passports-evidence) |
