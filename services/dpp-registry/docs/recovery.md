# Rehearse recovery on a clean database

The [drill](../scripts/test-recovery.sh) restores a signed claim and its transaction into an empty database. It creates a disposable operator and accepts no existing registry configuration or database URL. The transaction uses an unfunded input. The drill never spends, broadcasts or contacts an index.

## Run locally

Run from `services/dpp-registry` in a checkout of DPP. Use a POSIX shell and a local Docker Engine reachable through a Unix socket. Both modes start disposable MongoDB replica sets, one at a time. Docker pulls the pinned images on first use if needed. Keep real records, keys and database credentials out of this exercise.

### Published image

Use Docker Compose on a trusted machine. The [image drill](../scripts/recovery-image.sh) uses the digest in the [Compose preset](../../../deploy/compose.registry.yml) for operator initialisation, the HTTP service, the publication CLI and the offline reader. You can run it without installing Node.js, npm or MongoDB on the host.

```sh
sh scripts/test-recovery.sh --published
```

The drill creates an internal Docker network and publishes no host ports. The database has no authentication. Only containers on the drill network need access. Run as a regular user who can use Docker and share the checkout and temporary directory with it. The containers use your numeric user and group IDs to read private files. If your Docker installation remaps those IDs, check bind mount permissions before running.

### Source build

Use the Node version in [`.nvmrc`](../../../.nvmrc) and npm 11 to check changes in this checkout.

```sh
npm ci --ignore-scripts
npm run test:recovery
```

The source drill builds and runs the registry locally. The registry and database use dynamically allocated loopback ports. Other containers on Docker's default bridge may be able to reach the temporary unauthenticated MongoDB server.

### Battery and module example

Both modes use the [native fixture](../../../fixtures/attestation-anchor-v1.json) by default. For the two-passport [association event](../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json), follow the [GS1 instructions](../README.md#signed-epcis-events) through the artefact verification step. Keep `DPP_GS1_ARTEFACTS_DIR` set to the absolute path of the verified directory. Choose the command for your mode.

| Mode | Command |
|---|---|
| Published image | `sh scripts/test-recovery.sh --published --epcis` |
| Source build | `npm run test:recovery -- --epcis` |

Both use a fresh signer and a synthetic transaction. The [mined testnet example](offline.md#check-a-mined-testnet-transaction) is a separate inclusion check.

## What a pass means

1. The registry rejects an unauthenticated submission, accepts the signed fixture with its generated bearer token and exports each passport at snapshot `seq-1`.
2. The operator prepares one signed output per passport. The [fixture helper](../scripts/recovery-fixture.mjs) puts an unrelated output first. The drill saves a separate transaction receipt, discards the attachment command's response, reconciles the proof with that receipt and exports snapshot `seq-2`.
3. The drill restarts the service against the same database, checks the original proof and exports each passport again. Retrying submission, preparation and attachment leaves both collections unchanged.
4. With all writers stopped, the drill dumps both collections into one compressed archive. It retains the policy, signing key and cursor key separately, then removes the source database.
5. A new replica set receives the dump. Before the replacement registry starts, the drill checks both sequence indexes, the admission and publication sequences, the counter, the transaction bytes and the collection fingerprints.
6. The replacement serves the original identity, claim bytes, admission report and signed output for each passport. Duplicate submission, preparation and attachment fail without changing the stored history.
7. After shutdown, the [offline checker](offline.md) verifies four exports per passport against the original key and policy. The first has no anchor. The other three have the same verified commitment and output positions. Inclusion stays unknown throughout. In the published drill, the reader runs with networking disabled and no access to the operator keys.

Look for `Recovery passed` with four verified exports for the native claim or eight for the battery and module. Docker removes each temporary container on exit with `--rm`. The script stops its own containers and clears its private scratch directory, including on normal interruption. The drill uses no persistent volumes. After a host failure or forced kill, inspect the resources prefixed with the matching `dpp-recovery-<run-id>` and the corresponding private temporary directory. The temporary files contain credentials. The drill leaves no backup for later use.

## Before recovering a real operator

- Take a consistent snapshot of the complete registry database. For an offline dump, stop all writers, including [anchor attachments](anchoring.md), for its duration. The sequence counter covers admissions and later proof attachments. Restoring only one collection can leave the history inconsistent.
- Secure the policy, signing identity, cursor secret and required offline verification files separately from the data backup. Keep the expected public key and policy identifier independently available. Provision the destination database credentials for the new deployment.
- Restore into an empty replica set. Compare the retained records and counter with the source snapshot, validate representative proofs and verify signed exports independently before allowing writes. Keep an earlier backup until the restored service passes those checks.
- Measure downtime and evidence loss against your own recovery objectives. This drill covers a planned shutdown with one claim. Rehearse active writes, key rotation, [missing wallet responses](anchoring.md#recover-a-missing-response) and incomplete index acknowledgements separately.

A signed evidence package lets a reader verify the disclosed records for one passport. A service recovery also needs the database history, private configuration and identity material.
