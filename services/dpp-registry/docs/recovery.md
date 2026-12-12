# Rehearse recovery on a clean database

The [drill](../scripts/test-recovery.sh) restores a signed claim and its transaction into an empty database. It creates a disposable operator and accepts no existing registry configuration or database URL. The transaction uses an unfunded input. The drill never spends, broadcasts or contacts an index.

## Run locally

Use the Node version in [`.nvmrc`](../../../.nvmrc), a POSIX shell and a local Docker Engine reachable through a Unix socket. Run from `services/dpp-registry`.

```sh
npm ci --ignore-scripts
npm run test:recovery
```

The command builds the registry from the current checkout and runs those compiled entry points. Docker needs the pinned `mongo:7.0.48` image and pulls it by digest on first use if needed. The image provides `mongodump` and `mongorestore`. The default drill needs no local MongoDB installation, wallet, GS1 files or running index.

The default run uses the [native fixture](../../../fixtures/attestation-anchor-v1.json). For the battery and module example, follow the [GS1 instructions](../README.md#signed-epcis-events) through the artefact verification step. Keep `DPP_GS1_ARTEFACTS_DIR` set and run the command below. The drill uses the signed [association event](../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json) with a new temporary signer and a synthetic transaction. The [mined testnet example](offline.md#check-a-mined-testnet-transaction) is a separate inclusion check.

```sh
npm run test:recovery -- --epcis
```

Use a trusted development machine. The registry and database use dynamically allocated loopback ports. The two temporary single-member replica sets run one at a time on Docker's default bridge. MongoDB authentication is disabled for these disposable databases, so other containers on that bridge may be able to reach them. Never put real data or operator keys into this exercise.

## What a pass means

1. The registry rejects an unauthenticated submission, accepts the signed fixture with its generated bearer token and exports each passport at snapshot `seq-1`.
2. The operator prepares one signed output per passport. The [fixture helper](../scripts/recovery-fixture.mjs) puts an unrelated output first. The drill saves a separate transaction receipt, discards the attachment command's response, reconciles the proof with that receipt and exports snapshot `seq-2`.
3. With all writers stopped, the drill fingerprints both collections and dumps them into one compressed archive. It retains the policy, signing key and cursor key separately, then removes the source database.
4. A new replica set receives the dump. Before the replacement registry starts, the drill checks both sequence indexes, the admission and publication sequences, the counter, the transaction bytes and the collection fingerprints.
5. The replacement serves the original identity, claim bytes, admission report and signed output for each passport. Duplicate submission, preparation and attachment fail without changing the stored history.
6. After both services and databases stop, the [offline checker](offline.md) verifies three exports per passport against the original key and policy. The first has no anchor. The next two have the same verified commitment and output positions. Inclusion stays unknown throughout.

A successful run ends with `Recovery passed`. Docker removes each temporary container on exit with `--rm`. The script stops its own containers and clears its private scratch directory, including on normal interruption. The drill uses no persistent volumes. After a host failure or forced kill, inspect only the uniquely named `dpp-recovery-<run-id>-source` or `dpp-recovery-<run-id>-restored` resources and the corresponding private temporary directory. The temporary files contain credentials. The drill leaves no backup for later use.

## Before recovering a real operator

- Take a consistent snapshot of the complete registry database. For an offline dump, stop all writers, including [anchor attachments](anchoring.md), for its duration. The sequence counter covers admissions and later proof attachments. Restoring only one collection can leave the history inconsistent.
- Secure the policy, signing identity, cursor secret and required offline verification files separately from the data backup. Keep the expected public key and policy identifier independently available. Provision the destination database credentials for the new deployment.
- Restore into an empty replica set. Compare the retained records and counter with the source snapshot, validate representative proofs and verify signed exports independently before allowing writes. Keep an earlier backup until the restored service passes those checks.
- Measure downtime and evidence loss against your own recovery objectives. This drill covers a planned shutdown with one claim. Rehearse active writes, key rotation, [missing wallet responses](anchoring.md#recover-a-missing-response) and incomplete index acknowledgements separately.

A signed evidence package lets a reader verify the disclosed records for one passport. A service recovery also needs the database history, private configuration and identity material.
