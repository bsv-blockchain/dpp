# BSV DIDs

A repairer can keep the same issuer identifier when its signing key changes. For this use, the DPP standard offers [`did:bsv`](https://bsvblockchain.com/did), maintained by the BSV Association (BSVA). Readers resolve a public document on BSV mainnet to check which keys the issuer authorises.

## Choose an identifier

Suppose a workshop replaces the key it uses to sign records. A customer checking an old repair needs to know which key applied then. Check whether the chosen identifier can supply that history. [Check authority](identity-and-authority.md) separately, including what the shop was allowed to do at the time.

| Identifier | When to use it |
|---|---|
| `did:key` | Sign a lifecycle claim with one identity key. The reader can recover the key offline. Changing the key changes the identifier. |
| `did:bsv` | Keep the issuer stable through key rotations. Readers need resolution evidence for the relevant document version. |
| `did:web` | Verify a partner's credential under the [external credential profile](verifiable-credentials.md), which selects this method and P-256. |
| Passport identifier | Name the product a claim concerns. It never generates an issuer DID. |

The starter uses `did:key`. You can issue and read passports without creating a `did:bsv`. Resolving a DID by itself leaves [identity assurance at Ring 0](identity-and-authority.md#ring-0). An account, a signing key and permission to speak for a business are separate questions.

## Resolve a `did:bsv`

Try the [hosted resolver](https://did.bsvblockchain.com/) with the public examples below. You need a shell with `curl` and network access. These are read-only requests and require no wallet, funds or API key. The resolver sees each DID and any version you request.

```sh
base=${DID_RESOLVER_URL:-https://did.bsvblockchain.com}
active=did:bsv:665e37443a885965495a123608fbf518832b54474974371a8904c11f8782aec2
first=ed3f3e7f2593aa1e809441138ccad66fff6020afcb3b15e906c4dfb80cab5019
revoked=did:bsv:7a3d5be4f0cbafa185de4f3f9169d9e5658ddc68e463a29426839788c1d073be
version=af2de49132bcc246005a08837db741cbfe0a2d8e73d1c05a0474106e1836e635

curl -sS -i "$base/1.0/identifiers/$active"
curl -sS -i "$base/1.0/identifiers/$active?versionId=$first"
curl -sS -i "$base/1.0/identifiers/$revoked"
curl -sS -i "$base/1.0/identifiers/$revoked?versionId=$version"
```

Check `X-DID-BSV-Network: main`, the HTTP status and `didResolutionMetadata.error`. Match `didDocument.id` to the requested DID. Read the version and both status flags from `didDocumentMetadata`. These examples use the [default BSVA interface](https://bsvblockchain.com/docs/did/guides/hosted-resolver/). Optional response profiles handle deactivation differently.

| Lookup | Expected result for the published history |
|---|---|
| Active, current | 200. The updated document has a `versionId` beginning `183f5716`. |
| Active, first version | 200. The same DID and `#subject-key` fragment name a different public key. Both documents list it for authentication only. |
| Deactivated, current | 410. The last document is present, `deactivated` is true and `method.transaction_id` identifies the revocation. |
| Deactivated, selected version | 200. The document matches the requested version and `deactivated` is **still true**. The method transaction identifies the selected document. |

**Never accept a key on HTTP 200 alone.** A historical version can help assess an earlier signature. For a new assertion, read the current document and check its status and purpose. A missing document (404), invalid history (502) or incomplete chain evidence (503) gives no positive binding. Never fall back to an earlier successful response after a failed lookup.

## Connect a DID to a claim

For either a [native or EPCIS lifecycle claim](../packages/add-a-claim.md), put the bare `did:bsv:<issuance-txid>` in `issuer` and the wallet identity key's `did:key` in `issuerKeyDid`. Use `didKeyFromIdentityKey(identityKey)` from [the protocol package](../packages/dpp-protocol.md). A `did:key` issuer omits `issuerKeyDid`.

1. Verify the claim's signature. Each format derives its own signing child from the identity key. The verifier returns the parent as `issuerKey` and reports `identityBinding: 'requires-resolution'` for a `did:bsv` issuer.
2. Check that the issuer's document explicitly authorises the **parent** under `assertionMethod`. Match both coordinates of the secp256k1 public JWK. A key listed only under `authentication`, as in the public example, cannot authorise a claim. The native `issuerKeyId` is a label.
3. For a past claim, establish when it was signed and which document applied. A `versionId` is a document transaction ID. Two versions can share one block time, and the resolver rejects `versionTime` queries. Keep the version and supporting evidence separately from the signed bytes.
4. Check the issuer's role and permission for the product, event and time with your own evidence. If the binding cannot be established, report it as unresolved.

### Check a current key with the source packages

After [building the checkout](../packages/README.md#source-access), run this from its root with Node.js 22 or later. The example uses the updated public key in the first lookup above. It demonstrates why a valid key alone is insufficient.

```sh
node --input-type=module <<'JS'
import { createDidBsvResolver, didBsvAuthorisesAssertion } from '@bsv/dpp-credentials'

const resolve = createDidBsvResolver({ origin: process.env.DID_RESOLVER_URL })
const issuer = 'did:bsv:665e37443a885965495a123608fbf518832b54474974371a8904c11f8782aec2'
const issuerKey = '02a34e2496fd1d1fe3c69986eee5a1035e6ba5736bd2eb80cdaec5b1c3664e3df5'
const result = await resolve(issuer)
const { versionId, deactivated, pendingUpdate } = result
const assertion = didBsvAuthorisesAssertion(result, issuer, issuerKey)
console.log({ versionId, deactivated, pendingUpdate, assertion })
JS
```

Expect `assertion: false`. In a real check take the root from the verified claim. The helper only checks the current assertion relationship and refuses historical and deactivated results. Use `resolve(issuer, versionId)` to inspect an earlier document and its current status.

For native evidence reports, the source implementation passes the issuer and verified root to `authority.verify` as `identity` and `issuerKey`. A `claimIssuers` entry alone leaves the `did:bsv` binding unknown. For EPCIS, the `authorityResolver` receives `issuer` and `issuerKey` alongside the event and role. Both policies must check time and authority separately. Neither verifier makes network requests automatically for this method.

## Create or update a DID

Follow the [BSVA producer guide](https://bsvblockchain.com/docs/did/guides/producing/) and [reference implementation](https://github.com/bsv-blockchain/did-bsv). The [method 1.0 release candidate](https://bsvblockchain.com/docs/did/) defines transaction and signature rules. The reference resolver has its own version number. DPP packages leave DID transactions to the producer.

| Step | What to do |
|---|---|
| Issue | Use the final issuance transaction ID, 64 lowercase hexadecimal digits, after `did:bsv:`. The DID contains no resolver hostname. |
| Publish | Spend issuance output 0 with both signatures and retain both keys. Include an explicit assertion grant for a claim signing root, for example `assertionMethod: [did + '#subject-key']` if that method holds the root. An issuance without a mined document returns 404. Check its spend before retrying. |
| Update | Either holder can fund an update. Retain both keys on funding. Both holders sign the replacement document, which can rotate keys. Each transaction spends the preceding output 0. A direct document-to-document update is invalid. |
| Wait for publication | While mined funding awaits its document, the last document remains current with `pendingUpdate: true`. A funding output needs both signatures and cannot be revoked. |
| Deactivate | Either holder can revoke from the current document output. Confirmation permanently deactivates the DID. Earlier data remains public. |

Keep personal data and secrets off chain. Publishing a new document cannot erase previous versions. If relying on an external controller, resolve its DID separately and check its status and key against the controller slot.

## Change resolver

Set `DID_RESOLVER_URL` in these examples to another compatible mainnet origin. Keep the DID and keys. Compare current and historical versions, status flags and transaction evidence using the [migration guide](https://bsvblockchain.com/docs/did/guides/compatibility/). The [hosted service](https://bsvblockchain.com/docs/did/guides/self-hosting/#choose-your-chain-source) uses WhatsOnChain for transactions, headers and spend lookups. A second resolver using the same source shares that dependency. Independently verifying the whole history also requires the prior transactions, proofs, accepted headers and spend evidence.

## Next

- [Issue a claim](../implement/roles/attestation-issuer.md)
- [Verify a claim](../implement/roles/attestation-verifier.md)
- [Choose an authority policy](identity-and-authority.md#accept-the-parties-you-trust)
