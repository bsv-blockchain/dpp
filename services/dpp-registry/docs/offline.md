# Check a registry export offline

Use this checker when the registry is unavailable or you want to verify a downloaded response independently. It reads local files. It never queries a registry, index, credential issuer or block service.

## Try the public test vector

From `services/dpp-registry`, install the locked dependencies and build with the Node version in [the repository pin](../../../.nvmrc). The last command runs offline. It uses a synthetic identity with a publicly known private key. Never use this identity for a live registry or send funds to the example outputs.

```sh
npm ci
npm run build
npm run --silent check -- fixtures/registry-archive-v1.json \
  --passport "$(node -p "require('../../fixtures/attestation-anchor-v1.json').claim.passportId")" \
  --exporter 037962d45b38e8bcf82fa8efa8432a01f20c9a53e24c7d3f11df197cb8e70926da \
  --at 2026-12-12T00:00:00.000Z \
  --policy sha256:18b3a20e2d6631a207663ca4735a4dbd2a9bd2216677da3f18ec64615285d5af
```

The [example package](../fixtures/registry-archive-v1.json) has one signed native claim and a synthetic transaction. The following results are useful for testing another reader.

| Check | Expected result |
|---|---|
| Manifest structure, inventory and signature | All three `true` |
| Derived signing key | `031ba9f389169308afa837101de7354bc332b31a01b1fa3ec4ac1597d340c68af5` |
| Claim | `urn:sha256:d9c3a9927974733f9abd40af208e332228dd5ad45269cbbd3a551e2a1ad5aa53` |
| Issuer signature and passport binding | Both `pass` |
| Anchor commitment | `pass` at `63fb0fb752656cfc7f316c7fb7f67a76a0aa24ca9241f97a4091781ef5866d8f:1` |
| Issuer authority, token linkage and anchor inclusion | All `unknown` |
| Snapshot | Exporter declares `seq-2` complete for the public passport scope. Independent completeness remains unverified. |

The [vector generator](../test/archive-vector.ts) uses the [public anchor fixture](../../../fixtures/attestation-anchor-v1.json), a local transaction with an unfunded input, a fixed time and the SHA-256 of `public-registry-evidence-fixture-v1` as its test policy reference. Reproduce the exact file without modifying the checked-in example.

```sh
node --import tsx test/archive-vector.ts | cmp - fixtures/registry-archive-v1.json
node --import tsx --test test/archive.test.ts
```

## Check an operator's package

1. Obtain the expected passport identifier and the operator's compressed identity key independently of the file. Authenticate the operator's `/capabilities` response before relying on its `exporterIdentityKey`. Keep earlier public keys and their validity periods when identities rotate.
2. Save the complete JSON response from `GET /passports/{passportId}/evidence-package`. URL-encode the passport as one path segment for the request. Give the checker the original identifier.
3. Run the command above with your file, passport and identity key. Omit the optional flags unless you have independent evidence for them. Use `node dist/check.js` in place of `npm run --silent check --` for a built installation.

| Optional input | Meaning |
|---|---|
| `--at TIME` | Compare and report at this ISO timestamp with timezone. Defaults to the local clock. The export time remains separate. |
| `--policy ID` | Require a specific public `sha256:<hex>` policy reference. This checks the identifier only. Supply issuer evidence independently. |
| `--issuer-keys FILE` | JSON object mapping each named issuer DID to its independently established `did:key` value. The mapping identifies a signing key. Role authority requires separate evidence. |
| `--anchor-keys FILE` | JSON array of up to 64 distinct compressed public keys, in lowercase hex, independently trusted to have signed earlier anchors. By default only the exporter key is trusted for anchors. |
| `DPP_GS1_ARTEFACTS_DIR` | Directory containing the pinned GS1 schema and context. Both digests are checked locally. Without these files, EPCIS schema validation remains unknown. |
| `--proofs FILE` | JSON object mapping each anchor transaction ID to a hex-encoded BRC-74 BUMP for that transaction. Each proof is bounded to 64 KiB. |
| `--roots FILE` | JSON object mapping decimal block heights to externally trusted Merkle roots, each 64 lowercase hex characters in display order. Derive these from headers you have independently verified. |

Use separate regular files for the optional JSON inputs, each up to 1 MiB. For example, a roots file may contain `{"800000":"<64 lowercase hex characters>"}` and a proof file may contain `{"<transaction ID>":"<BUMP hex>"}`. Replace the placeholders with independently obtained values.

After a key rotation, use the identity that signed this export as `--exporter`. For a new package carrying older anchors, pass the earlier identities in `--anchor-keys`. This list authorises only the anchor signatures. It cannot substitute for the expected exporter. Check `claims[].anchor.anchoredBy` and apply your own key validity and revocation policy.

## Interpret the results

- `structureValid`, `inventoryVerified` and `signatureValid` authenticate the manifest, bytes and exporter separately. The expected signer is the passport-specific BRC-42 child of the independently supplied identity.
- `completeness.exporterDeclaration` describes one operator's public snapshot. Other registries, omitted material and earlier records outside that scope can change what a reader concludes. Public packages cannot restore private operator state.
- `claims[].claimVerification` describes verification of the secured representation. Read the separate checks for authority, history, schema, status and binding. An authentic EPCIS statement can later be declared in error. The reader evaluates included declarations and corrective event IDs, and keeps correction status unknown when the evidence is incomplete.
- `claims[].anchor.commitment` checks the actual transaction, script positions, signatures, derived keys and metadata for every bound passport. `anchor.inclusion` passes only when a proof covers that transaction and computes the independently trusted root at the proof height. A root alone or a proof alone leaves inclusion unknown. The report's `checks.inclusion` concerns token history, which this registry does not retain. The checker does not validate transaction funding, broadcast, chain selection or confirmation depth.

The CLI writes JSON to standard output. In the default registry mode, exit `0` means the package passed integrity checks and every included representation was verified. Some independent findings can still be unknown. Exit `2` means claim verification was indeterminate. Exit `1` indicates rejected inputs, invalid evidence or a failed check. A rejected package can produce a JSON error on standard error before individual findings are available.

## Check a mined testnet transaction

The [EPCIS example](../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json) named `association-event-component-removed` describes a fictional repair. The registry signed separate exports for [battery BAT-0002](../fixtures/testnet/battery.json) and [the removed module MOD-B](../fixtures/testnet/module.json). Both contain the same event and the same mined BSV testnet transaction. Output 0 anchors the battery and output 1 anchors the module.

From `services/dpp-registry`, use the [published image](../../../deploy/compose.registry.yml) with Docker Compose installed. Docker may download the image once. The checker runs without network access. You need no wallet, database or running DPP service.

**Expect exit code `2` for each command without GS1 files.** The event signature and both anchor commitments can be checked while the schema remains unavailable. Run the calls individually if your shell stops on a non-zero exit.

```sh
image=$(docker compose -f ../../deploy/compose.registry.yml config --images)
check_testnet_passport() {
  docker run --rm --read-only --network none \
    --mount "type=bind,src=$PWD/fixtures/testnet,dst=/evidence,readonly" \
    "$image" node dist/check.js "/evidence/$1.json" \
    --passport "$2" \
    --exporter 029bef506c255d4d015e6468dcbc39beed50b41f37a264c1a53250e37253b84cb2 \
    --at 2026-12-12T12:36:58.000Z \
    --proofs /evidence/proofs.json --roots /evidence/roots.json
}
check_testnet_passport battery 'https://id.gs1.org/01/09521234543213/21/BAT-0002'
check_testnet_passport module 'https://id.gs1.org/01/09521234654322/21/MOD-B'
```

Inspect `claims[0]` in each JSON result. For schema validation in Docker, add `--mount "type=bind,src=$DPP_GS1_ARTEFACTS_DIR,dst=/gs1,readonly" -e DPP_GS1_ARTEFACTS_DIR=/gs1` before `"$image"` after completing the [GS1 setup](../README.md#signed-epcis-events) through the artefact verification step. Both commands then exit `0`.

| Field | Expected in both exports |
|---|---|
| `attestationId` | `urn:sha256:b963a584fda9ada922d1215467aa892e4f77101353001e4db3b0d43ea43bc69a` |
| `anchor.txid` | `4238736dcb43003d6fbf27a14524648380332519f19b3832d93169d038dbe662` |
| `anchor.commitment` and `anchor.outputIndices` | `pass` and `[0, 1]` |
| `anchor.inclusion` | `pass` against the supplied root at height `1774230` |
| `checks.inclusion.status` and `checks.issuerAuthority.status` | Both `unknown`. The exports supply neither token history nor issuer grants. |
| `claimVerification` | `indeterminate` with `schema-unavailable`, or `verified` with the pinned GS1 files |

The [Merkle proof](../fixtures/testnet/proofs.json) and [example root](../fixtures/testnet/roots.json) are separate inputs. Together they demonstrate consistency with the saved header. To establish inclusion independently, obtain the root from your own verified testnet header chain at height 1,774,230. The recorded block hash was `00000000008ff26b7f3613f05476c752f91c09d0d20f4482a3882e232161e955`. Authenticate the exporter and passport identifiers separately. The fixture cannot establish that a real repair took place.

For a source checkout, run the [regression test](../test/testnet.test.ts) after installing the locked dependencies. It also checks the original signed bytes, the passport at each output, and the results for a missing proof, missing root, incorrect root and swapped passport. It checks the schema when `DPP_GS1_ARTEFACTS_DIR` is set.

```sh
node --import tsx --test test/testnet.test.ts
```

## Archive boundaries

The registry implements the JSON envelope in [the HTTP contract](../../../contracts/registry.yaml) for [portable evidence version 1](https://github.com/bsv-blockchain/dpp/blob/36d8655ac17022a52588e78b71baf7632c1e6ac1/spec/portable-evidence.md). The [manifest](../../../contracts/evidence-package.schema.json) signs a content-addressed inventory. Each file is canonical base64 under its relative path. The reader checks the entire inventory before interpreting files and never extracts them onto disk.

| Inventory path | Content |
|---|---|
| `native-claims/<digest>.json` or `external-credentials/<digest>.json` | Exact secured bytes of the native or EPCIS lifecycle claim |
| `transactions/<digest>/<txid>.bin` | Retained raw transaction bytes |
| `transactions/<digest>/<index>.script` | Locking script bytes for an actual output in that transaction |
| `authority/policy.json` | Public policy identifier only |
| `reports/<digest>.json` | Fresh [version 2 verification report](../../../contracts/verification-report.schema.json) scoped to the requested passport at export time |

The reader accepts one public passport per package, up to 500 records, 32 subjects per claim and 16 MiB of JSON. Exports exceeding the limits fail as a whole. The checker refuses unsupported layouts, unknown files, duplicate paths, traversal, non-canonical encodings and mismatched reports. A registry retains no BUMP or header chain, so proof inputs stay separate from the signed archive. Operator policy settings, intake details and licensed GS1 files stay outside the package.

## Inspect a public inventory only

Choose `--inventory-only` to check a generic public package's manifest, inventory and derived exporter signature. **This mode skips claims, transactions, chain inclusion, issuer authority and completeness.** Exit `0` means only that the signed inventory checks passed. Both modes require independent passport and exporter inputs. The default registry check never falls back to inventory inspection.

The [official vectors](../../../fixtures/vectors/dpp/evidence-package/v1.json) come from [the DPP standard](https://github.com/bsv-blockchain/dpp/blob/b38d7fd9c70f5697d310542a23b7ad3451aad5be/fixtures/vectors/dpp/evidence-package/v1.json). Extract the `valid-package` case into a temporary JSON envelope. Only the manifest and file contents go into the archive. Supply the expected passport and identity key separately.

```sh
archive=$(mktemp)
node -e '
  const { vectors } = require("../../fixtures/vectors/dpp/evidence-package/v1.json")
  const { manifest, files_base64 } = vectors.find(v => v.id === "valid-package").input
  process.stdout.write(JSON.stringify({ manifest, files: files_base64 }))
' > "$archive"
npm run --silent check -- "$archive" --inventory-only \
  --passport 'urn:example:passport:1' \
  --exporter 025cbdf0646e5db4eaa398f365f2ea7a0e3d419b7e0330e39ce92bddedcac4f9bc
rm "$archive"
node --import tsx --test test/inventory.test.ts
```

Expect `mode` to be `inventory-only`, `fileCount` to be `2`, and `structureValid`, `inventoryVerified` and `signatureValid` to be true. The derived signer is `037fa46ebcc4aa9f605664c77726bb84bb52bc05ead98298ca48b538a6a43a8b19`. This fixture uses placeholder transaction bytes and a version 1 report. The default registry check rejects it. Both modes reject restricted packages, recovery backups and legacy raw-key signatures.
