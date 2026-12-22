# Reading the first handover

These are implementation notes for `dpp-1color-handover@1.0.0-preview.1`. The underlying preview, fixtures and reference reports are unchanged. Another reader can use these notes alongside the archive's rules. They record the choices used for the comparison. They have no standing as a new BRC or a production DPP format.

## Provenance

The consumer has its own transaction, state transition, profile, allocation, evidence and public HTTP logic. It was developed alongside the reference in the same project. The first version was compared against the reports and adjusted for reporting differences. The handover did not fully specify the signing inputs below. The replacement and grant definitions were checked in the reference source, including the restricted document shape. Treat the result as a second code path with shared primitives. An independent team still needs to repeat the exercise.

## Signing inputs

Use the handover's notation. `C` is strict DAG-CBOR. `J` is canonical JSON in UTF-8. `F` concatenates each field prefixed with its Bitcoin VarInt byte length. The tag is a field. The trial uses protocol ID `[1, "dpp 1color trial 1"]`. The signer uses counterparty `anyone`. A public verifier uses the corresponding public wallet and the signer's identity as counterparty. Key IDs use the single spaces shown in the table.

| Identity | Key ID | Signed data |
| --- | --- | --- |
| Source issuer | `source <processId>` | `F("dpp-1color@1/replacement-source", C(plan))` |
| Successor issuer | `issuer <processId>` | `F("dpp-1color@1/replacement-issuer", C(plan))` |
| Inspection grantor | `grant <claimDigest>` | `F("dpp-1color@1/inspection-grant", J(permit))` |

Both issuers sign the same replacement plan. Its approval digest is SHA-256 of `C({ plan, sourceSignature, issuerSignature })`. The signatures in that document are lower-case DER hex strings. The approval, hold, new issue and closure must agree in both directions. A competing spend can defeat completion even when its own passport record is invalid.

The grant carries `permit`, `signature` and `ciphertext`. The permit binds `format`, `assetId`, `transfer`, `recipient`, `claimDigest`, `validFrom`, `validUntil` and `ciphertextDigest`. Hash the decoded ciphertext bytes. Verify the signed permit, snapshot, claim, recipient identity and entitlement at the supplied time, including the lower bound and excluding the upper bound. Only the recipient wallet may decrypt, with the grantor as counterparty and key ID `inspection <transfer> <claimDigest>` under the same trial protocol.

The decrypted canonical JSON object has five fields. Its `format` is `dpp-inspection-document@1`. Its `claimDigest` must match the verified claim. Its `mediaType` is `image/webp`, `photo` is canonical base64 and `note` is a non-empty string of at most 2,048 characters. This fixture also checks the recovered note and photograph digests in memory. The report discloses neither.

## Decisions and report order

- Start with the independently trusted funding outpoint, issuer, publisher, profile bytes and asset ID. An optional issuer origin confirmation must bind the actual deployment if supplied. A native deployment alone does not establish any of those facts.
- Check retirement before parsing a further transaction. A refusal at this point has no new transaction ID. If no record has been accepted, the General report uses version 1. A later refusal keeps the recognised version and verified prefix.
- Resolve every required funding input before describing the spent outpoint or classifying the new token. The first successful spend names the trusted funding outpoint. An ordinary payment consuming the preceding unit still counts as consumption when its DPP record is missing.
- Report verified authority separately from product validity. Check admission and the current output separately for each colour. An absent private acceptance leaves public history readable and continuity incomplete. Use `missing-delegation-evidence` when the appointment evidence is unavailable.
- The native template identifies the generic prefix. The trial also requires minimal data pushes and its exact P2PKH suffix. A wider push of identical bytes can still decode as `deploy`. The dedicated script probes are unsigned variations. They make no statement about successful broadcast or index admission.
- A missing allocation closure withholds the whole quantity. A historical document grant cannot confer control of the unit. Agreement between two indexes cannot rule out an unseen spend.

## Limits of this reader

It supports the signed examples, their single-unit trial subset and the explicit negative cases. It is intentionally bounded to the pinned data, profile editions, transaction shapes, test policies and local HTTP services. The example's verification time and synthetic roots are fixed. A real deployment needs independent, current inputs for authority, headers, coverage, policies and availability.
