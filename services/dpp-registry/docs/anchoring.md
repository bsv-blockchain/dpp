# Publish an anchor through an external operator

A registry can retain a verified claim without an anchor. Use these commands only when an authorised operator has decided to publish the claim's metadata on BSV. The registry signs output scripts. A separate wallet operator handles funding, transaction validation, broadcast and any announcement to the index.

**Review disclosure first.** The anchor exposes the issuer, passport identifier, event type, representation, media type, digest, attestation identifier and registry key. Even a restricted registry cannot keep that metadata private after broadcast. The evidence package can also disclose the complete transaction, including change outputs.

## Prepare the signed outputs

Run the commands from the built `services/dpp-registry` directory with access to the persistent registry's private configuration. Use the same policy, database and identity as the running service. The demo cannot publish. The current operator configuration requires signing to be enabled for exports. Both functions use the identity in `export.key` with separate signing protocols. Keep the key on the operator host.

```sh
export REGISTRY_MODE=persistent
export REGISTRY_CONFIG_DIR=/path/to/operator/config
# EPCIS lifecycle claims also require the pinned GS1 files.
# export DPP_GS1_ARTEFACTS_DIR=/path/to/verified/gs1

# Set ATTESTATION_ID to the full urn:sha256 identifier returned at intake.
npm run --silent anchor -- prepare "$ATTESTATION_ID" > outputs.json
```

Check the command's exit status before using the JSON. It contains the claim metadata, active policy identifier, public signing identity and a list of `subject` and `lockingScript` pairs. Preparation leaves the stored claim unchanged. Share only the approved output instructions with the wallet operator.

The wallet operator must include each script exactly once in a single transaction. A native claim has one subject. An EPCIS event can bind several passports. The wallet can add change and select output positions. Use one claim per transaction and reserve the `bsv-attestation-anchor-v1` marker for its anchors. Check the final transaction against the approved instructions before broadcast. Coordinate with other operators to avoid paying twice for the same claim.

## Attach the broadcast transaction

Obtain the final raw transaction and the transaction identifier and time from the wallet's broadcast receipt. Save the transaction as one line of lowercase hex in a regular file, up to 2 MiB of transaction bytes. Set `BROADCAST_AT` to the actual date and time with a timezone and `BROADCAST_TXID` to the receipt's 64-character lowercase transaction identifier.

```sh
npm run --silent anchor -- attach "$ATTESTATION_ID" ./transaction.hex "$BROADCAST_AT" \
  --broadcast-txid "$BROADCAST_TXID"
```

Passing `--broadcast-txid` is the operator's assertion of broadcast. The registry derives the transaction identifier from the file and checks that it matches. It decodes each signed output, checks its derived locking key, verifies the service signature and compares every field with the signed claim and configured identity. Missing, duplicate, unrelated or malformed anchors fail the import. The stored reference uses the transaction identifier and the actual output positions. A second attachment is refused. If the process stops after a possible commit, inspect the stored proof before retrying.

Both commands verify the secured claim again and require the original submitter's current grants to cover the issuer and every bound passport. Changes to the issuer binding, grants, schema files or service key between preparation and attachment can prevent import. Record the old public identity in the optional `anchorKeys` list in `policy.json` before changing or disabling the exporter. The active signer alone can prepare or attach a new transaction. Retained keys only verify old commitments. A reader needs the same historical public keys from an independent source to check a new export that carries those commitments. See [key rotation](operator.md#rotate-keys).

## What a receipt establishes

A successful attachment reports `broadcast: "operator-asserted"` and `inclusion: "unknown"`. The signed commitment can be checked offline. A raw transaction by itself cannot establish the validity of the funding inputs, network acceptance, mining, index availability or the issuer's authority. Obtain the corresponding independent evidence before relying on any of those properties.
