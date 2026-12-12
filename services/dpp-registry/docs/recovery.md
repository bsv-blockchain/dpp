# Rehearse recovery on a clean database

Run this optional drill to check that a second registry can serve the original signed claim after the first registry and database have been removed. The [script](../scripts/test-recovery.sh) creates a disposable operator and uses only the [public native fixture](../../../fixtures/attestation-anchor-v1.json). It accepts no existing configuration or database URL.

## Run locally

Use the Node version in [`.nvmrc`](../../../.nvmrc), a POSIX shell and a local Docker Engine reachable through a Unix socket. Run from `services/dpp-registry`.

```sh
npm ci
npm run test:recovery
```

The command builds the registry, then runs its compiled entry points. Docker needs the pinned `mongo:7.0.48` image and pulls it by digest on first use if needed. The image provides `mongodump` and `mongorestore`. No local MongoDB installation, wallet, GS1 files or running index is required.

Use a trusted development machine. The registry and database use dynamically allocated loopback ports. The two temporary single-member replica sets run one at a time on Docker's default bridge. MongoDB authentication is disabled for these disposable databases, so other containers on that bridge may be able to reach them. Never put real data or operator keys into this exercise.

## What a pass means

1. A fresh registry rejects an unauthenticated submission, accepts the signed fixture with its generated bearer token and serves a proof and signed evidence package at snapshot `seq-1`.
2. The script stops the writer, fingerprints the stored documents and dumps both `attestations` and `registry` into one compressed archive. It retains the policy and signing and cursor keys separately. It then stops the source container. Both MongoDB data directories use temporary memory-backed filesystems.
3. A new empty replica set receives the dump. The script compares the restored collections and checks the unique sequence index before starting the replacement registry.
4. The replacement serves the same identity, secured bytes and intake report. It refuses a second authenticated submission with HTTP 409 and `duplicate_attestation`. The documents and sequence counter remain unchanged.
5. With both services and databases stopped, the [offline checker](offline.md) verifies both exports against the original operator key, passport and policy identifier. Export times and current reports can differ. The claim remains unanchored and chain inclusion remains unknown.

A successful run ends with `Recovery passed`. Docker removes each temporary container on exit with `--rm`. The script stops its own containers and clears its private scratch directory, including on normal interruption. The drill uses no persistent volumes. After a host failure or forced kill, inspect only the uniquely named `dpp-recovery-<run-id>-source` or `dpp-recovery-<run-id>-restored` resources and the corresponding private temporary directory. The temporary files contain credentials. The drill leaves no backup for later use.

## Before recovering a real operator

- Take a consistent snapshot of the complete registry database. For an offline dump, stop all writers, including [anchor attachments](anchoring.md), for its duration. The sequence counter covers admissions and later proof attachments. Restoring only one collection can leave the history inconsistent.
- Secure the policy, signing identity, cursor secret and required offline verification files separately from the data backup. Keep the expected public key and policy identifier independently available. Provision the destination database credentials for the new deployment.
- Restore into an empty replica set. Compare the retained records and counter with the source snapshot, validate representative proofs and verify signed exports independently before allowing writes. Keep an earlier backup until the restored service passes those checks.
- Test recovery of your own workload, including retained anchor transactions and EPCIS claims if used. This one-claim drill exercises a planned shutdown. It does not demonstrate high availability, recovery during active writes, key rotation or a production recovery time.

A signed evidence package lets a reader verify the disclosed records for one passport. A service recovery also needs the database history, private configuration and identity material.
