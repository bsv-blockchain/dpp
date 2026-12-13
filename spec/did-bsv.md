# did:bsv lifecycle issuers

**Working draft, optional capability.** This is the `did:bsv` option in [Identity §3](identity.md#3-actor-identity-and-physical-object-identity). It selects the BSV Association's [did:bsv method 1.0 release candidate](https://github.com/bsv-blockchain/did-bsv/blob/6af78f4581e504b4e6819f4df8018d72572ce9a5/spec/did-bsv.md). The method defines the transaction formats, signing rules and resolution algorithm. This document defines how a DPP implementation uses the result.

## 1. Claim fields

An issuer MAY use `did:bsv` for a [native lifecycle claim](rules.md#3-native-signed-claim) or an [EPCIS lifecycle claim](epcis-lifecycle-claim.md). The issuer can rotate its keys without changing its identifier. A writer using `did:key` needs no resolver. The [external credential profile](external-credential-profile.md) continues to select `did:web` and P-256.

- `issuer` MUST be the bare string `did:bsv:` followed by the BSV mainnet issuance transaction ID in 64 lowercase hexadecimal digits. Paths, queries, fragments and network qualifiers are invalid.
- `issuerKeyDid` MUST be the [secp256k1 did:key](identity.md#2-native-bsv-keys-and-derivation) of the BRC-42 parent used for this claim. Each claim format keeps its own child derivation and signature preimage. The native `issuerKeyId` is a label.
- A version selector belongs to the resolution evidence. Implementations MUST NOT append it to the signed issuer or add a field to the claim. Existing anchor formats, passport identifiers and custody rules are unchanged.

## 2. Publication and changes

Producers and resolvers MUST follow the selected method for their role. Each transaction after issuance spends output 0 of its predecessor. Only confirmed transactions change the method state.

| Confirmed step | Effect for the issuer and reader |
|---|---|
| Issuance | Fixes the DID. Until a document is mined, no key can be authenticated through resolution. |
| First document | Retains the issuance keys and requires both signatures, including when one holder controls both slots. Its transaction ID is the first `versionId`. |
| Funding | Either holder can start an update. The last document remains current with `pendingUpdate: true`. Funding alone grants no new assertion authority. |
| Replacement document | Both keys sign. The document can rotate the keys and its transaction ID becomes the new version. A direct document-to-document update is invalid. |
| Revocation | Either holder can spend the current document output to deactivate permanently. A funding output cannot be revoked. Earlier versions remain public. |

New funding outputs retain both keys. Readers MUST honour the method's §5.3 compatibility rule for an outgoing holder changing only its own key at funding. The next document in that case preserves both funding keys and needs both signatures. A controller claim relied on separately requires the checks in method §4.3. Hosting, account administration and payment of fees confer no authority.

## 3. Resolution and evidence

An implementation MAY use the [BSV Association resolver](https://did.bsvblockchain.com/), another trusted mainnet resolver or verified local evidence. The resolver hostname is outside the DID. A change of provider requires no reissuance. A resolver verifies the complete history under method §6, including spends, signatures, key transitions and inclusion proofs. A client relying on that resolver MUST identify its trust source and distinguish the returned transaction metadata from independent verification of the history.

For the default HTTP interface in method §7, request `GET /1.0/identifiers/{did}` with `Accept: application/did+ld+json`. For a historical document, supply one `versionId` query parameter containing its transaction ID in 64 lowercase hexadecimal digits. Block time is not a version selector. The reference service identifies mainnet with `X-DID-BSV-Network: main`.

A client MUST check the network, HTTP outcome, `didResolutionMetadata`, exact `didDocument.id`, selected `didDocumentMetadata.versionId` and current status. A selected version MUST equal the requested version. The following outcomes apply to the default interface.

| Outcome | Required interpretation |
|---|---|
| Current 200 | Use the last mined document if active. Report any pending update. |
| Historical 200 | The document is the selected version. The status flags still describe the current tip. Even an active DID may now use a different key. |
| Current 410 | The last document accompanies `deactivated: true`. The method transaction identifies the revocation, while `versionId` identifies the last document. |
| Missing document or version, invalid data, inconsistent response or unavailable evidence | No positive binding. Never substitute a previous success or a different version after a failed lookup. |

## 4. Verify an assertion

1. Verify the signed claim under its own rules. A valid signature establishes a signing root. It cannot establish the root's relationship to a resolvable issuer.
2. Obtain the document applicable to the decision. For current authority the verifier MUST use a fresh, active current result. A historical result MUST NOT confer current authority. For a past assertion, establish the applicable version, signing time and effect of any later rotation, compromise or revocation under the relying party's policy. A claim timestamp or block time alone is insufficient.
3. Under method §4.2 the document MUST authorise the root for `assertionMethod`. Accept an embedded definition or a reference to a unique top-level `verificationMethod`, resolving fragment IDs against the document DID. Compare the complete secp256k1 public point of its `JsonWebKey2020` public JWK with the root decoded from `issuerKeyDid`. An `authentication` entry alone, a matching fragment or an issuer allowlist entry is insufficient.
4. Assess the party's authority for the operation, product and time separately. Apply [verification §4](verification.md) or the [EPCIS authority rules](epcis-lifecycle-claim.md) as applicable. A confirmed mismatch fails the binding. Missing evidence leaves it unresolved. Neither result changes a valid signature into proof of accreditation or of a physical event.

Keep secrets and personal data out of the public history. A hosted lookup reveals the DID and any selected version to the resolver. Offline evidence MUST identify the version and time it covers and cannot establish later status.
