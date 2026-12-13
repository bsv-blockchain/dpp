# Run a persistent registry

Use a persistent registry when authorised applications need to file signed claims, retrieve the original evidence after a restart and give readers independently checkable exports. The operator chooses whom to admit and how to retain the data. The issuer is responsible for the claim.

**Use public evidence only.** The store has one visibility domain. A reader with access can see all stored claims, including the other passports in a multi-subject event. A public package may include an entire transaction, its change outputs and related identifiers. Do not use this deployment for restricted product data, personal records or confidential supply relationships.

## Local exercise

To try persistent storage without a source build, run `sh scripts/test-recovery.sh --published` from `services/dpp-registry`. The [recovery drill](recovery.md#published-image) starts the published image, restarts it, restores a backup into a fresh database and verifies the signed exports. It removes the temporary deployment afterwards.

To leave a local instance running, use the [quick start](../README.md#try-it-in-one-terminal) to install and build. Run the commands below from `services/dpp-registry`. Use only the example claim.

### 1. Prepare an isolated database

A replica set supplies transactions and snapshot reads. The registry refuses a standalone server. Use a dedicated database. The index's bundled MongoDB runs separately.

The exercise uses host port `27027` for the registry database, leaving `27017` for the app starter. Keep the starter’s `MONGO_PORT` and `MONGO_URL` pointed at its own database. Check that port `27027` and the container name are free. The database survives registry service restarts while its own container runs. Stopping the database discards its temporary data. The database has no authentication. Other containers on its Docker bridge may be able to reach it. Use a trusted machine and synthetic data only.

```sh
docker run --rm -d --name dpp-registry-exercise -p 127.0.0.1:27027:27017 \
  --tmpfs /data/db:rw,nosuid,nodev,size=768m --tmpfs /data/configdb:rw,nosuid,nodev,size=32m \
  mongo:7.0.48@sha256:9896df581dfd0718b7abe112f4c37598d0986c54060e4ec1384997e6503c8c71 \
  --replSet rs0 --bind_ip_all
```

After MongoDB is listening, initialise it once. Wait for the second command to return `true` before starting the registry.

```sh
docker exec dpp-registry-exercise mongosh --quiet --eval \
  'rs.initiate({_id: "rs0", members: [{_id: 0, host: "localhost:27017"}]})'
docker exec dpp-registry-exercise mongosh --quiet --eval 'db.hello().isWritablePrimary'
```

For a managed deployment use authenticated connections, TLS, restricted network reachability and an account scoped to the registry database. The database user needs to create collections and indexes and to read and write within transactions. Keep the database URI in the private configuration directory below.

### 2. Create the operator identity

```sh
mkdir -p local
npm run init -- local/operator
```

This creates a new directory with private permissions. Initialisation refuses to overwrite an existing directory. Save the **public** exporter key printed at creation, authenticate it to readers through an independent channel and protect the private material separately.

| Relative file | Purpose |
|---|---|
| `submit.token` | Random bearer supplied only to the authorised application. Keep it outside the server mount. |
| `server/policy.json` | Access rules, submission grants, public key bindings and database name. Only the token's SHA-256 is stored here. |
| `server/export.key` | The registry's private identity key, 64 lowercase hex characters. Used for signed exports and the optional manual anchor workflow. |
| `server/cursor.key` | Separate 32-byte secret in lowercase hex. Authenticates pagination cursors across processes. |
| `server/mongo.url` | One MongoDB connection string. The example connects directly to replica set `rs0` through host port `27027`. Use a URI reachable from the service's own network. |

### 3. Run the service

```sh
export REGISTRY_MODE=persistent
export REGISTRY_CONFIG_DIR="$PWD/local/operator/server"
npm start
```

Wait for the `ready` log entry. It reports the effective mode, host, port, policy reference, public identity and whether EPCIS is enabled. The default bind is `127.0.0.1:4000`. `REGISTRY_HOST` takes an IP address and `REGISTRY_PORT` accepts a TCP port or `0` for an ephemeral port. Invalid configuration fails startup. A missing configuration directory in persistent mode cannot start a demo.

### 4. Submit the authorised fixture

Use a second terminal in `services/dpp-registry`. These commands need curl and jq. Pass the bearer through standard input to keep it out of the curl argument list.

```sh
base=http://127.0.0.1:4000
jq -c .claim ../../fixtures/attestation-anchor-v1.json > local/claim.json
printf 'Authorization: Bearer %s\n' "$(cat local/operator/submit.token)" |
  curl -fsS -H @- --json @local/claim.json "$base/attestations"
subject=$(jq -r '.passportId | @uri' local/claim.json)
curl -fsS "$base/passports/$subject/evidence-package" -o local/evidence.json
```

Stop the service with Ctrl+C. Use the public key you recorded in step 2 as `EXPORTER`. Check the export with the service stopped.

```sh
node dist/check.js local/evidence.json --passport "$(jq -r .passportId local/claim.json)" --exporter "$EXPORTER"
```

Start the service again from the same terminal as step 3 and repeat the listing from the [README](../README.md#start-the-http-service). A duplicate submission returns `409`. When finished with the exercise, stop the registry and run `docker stop dpp-registry-exercise`. Docker removes this temporary container automatically. Treat the local files as secrets even though the claim itself is public.

## Replace the fixture policy

The initial grant accepts a known test issuer on a single example passport. Its private fixture key is public. Replace that grant and the example token before accepting other claims. Use an isolated store and a new identity when moving beyond the exercise.

- Set `database` to a dedicated name, beginning with a letter and containing only letters, digits, hyphens and underscores. Keep `version` at `1`. The operator must explicitly accept `publicEvidence: true`.
- Assign a unique ID to each submitter. For each entry, `tokenSha256` is the lowercase hex SHA-256 over the bearer text without a newline. Use a distinct random token with at least 32 bytes of entropy. The server expects `Authorization: Bearer <token>`. The encoded token must be 32 to 256 characters from `A-Z`, `a-z`, `0-9`, `.`, `_`, `~` and `-`.
- Each grant names one signed `issuer` and an explicit `subjects` array of permitted passport identifiers. Each subject must be covered by a grant for that issuer and submitter. No wildcard or inferred grant exists. A selected reporting subject cannot narrow this test.
- For a named issuer, put its independently established `did:key` under that issuer's identifier in `issuerKeys`. The signed key must agree. A self-identifying `did:key` needs no mapping. A signing key binding alone gives no evidence of a professional role or corporate authority.
- Set `read` to `public` or a separate bearer digest. It covers listing, history and proofs. Set `export` to `public`, another bearer digest or `disabled`. A protected reader cannot be paired with public export. Disabling export also disables new anchor preparation and attachment. Neither capability discovery nor validation requires a bearer.
- Keep private policy copies indexed by their effective time and policy hash. Public reports and packages carry a policy reference. They do not distribute bearer digests or the operator's private policy file.

Generate a separate credential and its digest locally when adding a principal. The command creates a new file and prints only the digest. Use a different destination per credential and give the token to the intended client through an approved secret channel.

```sh
node --input-type=module <<'JS'
import { randomBytes, createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const token = randomBytes(32).toString('base64url')
writeFileSync('local/client.token', token + '\n', { mode: 0o600, flag: 'wx' })
console.log(createHash('sha256').update(token).digest('hex'))
JS
```

## Run with the DPP Compose preset

Follow the [service selection guide](../../../docs/operate/README.md#choose-services) from the repository root. Set `DPP_REGISTRY_CONFIG` to the absolute path of the private `server` directory on the Docker host. For local development add `compose.local.yml` after the base file to disable automatic restarts. Then add `compose.registry.yml` and `compose.registry-persistent.yml`. The latter mounts only the server directory read-only. Grant the container's `node` user access without making secrets world-readable. Replace the host exercise URI in `server/mongo.url` with a dedicated replica set address reachable from the container. The address `127.0.0.1:27027` inside the container points back to the registry container.

For [signed EPCIS inputs](../README.md#signed-epcis-events), also select `compose.registry-epcis.yml` and set `DPP_GS1_ARTEFACTS_DIR` on the Docker host to the verified cache. The registry checks the schema and context digests at startup. It never fetches them from a claim URL.

## Connect the app starter

The current starter submits new claims only as signed EPCIS events. Enable EPCIS as above, then replace the fixture policy. Grant the application's submission token access to its issuer and every passport the event binds. The [starter's authority grants](../../../docs/packages/create-dpp-app.md) separately determine who may sign.

In the starter API environment, set `REGISTRY_URL` to the registry origin and `REGISTRY_TOKEN` to the submission bearer. A `202` receipt confirms storage. Follow the [publication steps](anchoring.md) to make an anchor discoverable for every bound passport.

The starter reader uses index anchors to find claims the app does not hold. It fetches proofs without a bearer. Use public proof reads only for evidence cleared for disclosure. For a protected registry, supply a reader that can authenticate separately.

## Rotate keys

1. Quiesce writes and [back up](recovery.md) the database, policy, keys and operator records. Verify the backup independently. Resolve any prepared transactions under the existing signer first.
2. Before changing or disabling signing, add the previous compressed **public** identity to `anchorKeys` in `policy.json`. This optional array accepts up to 64 distinct historical keys. They can verify retained commitments only. The service refuses to start if the policy omits a key used by a retained anchor. From `0.1.0-dev.2`, the CLI enforces the same check before `prepare` or `attach`. If you still use `0.1.0-dev.1`, confirm that the service starts with the intended policy before using the CLI.
3. To rotate, provision a new private identity in `export.key` through a secure key-management process. To disable, set `export` to `disabled` and remove the private key from the mount. Never reuse a cursor key. Change bearer digests separately when revoking access.
4. Deploy the same configuration everywhere, restart, compare the advertised identity with the expected public key and verify old and new receipts. A policy change or a new cursor key invalidates earlier cursors. Resume interrupted reads without a cursor.
5. Authenticate the new key and historical list to readers. Older packages still require their original exporter. For new packages containing earlier anchors, pass the trusted historical public keys to [the checker](offline.md) using `--anchor-keys`. This extension requires a reader that supports distinct historic identities. Only retain keys whose prior signatures you still trust.

## Limits and failure handling

- The HTTP service caps bodies at 9 MiB, responses at 16 MiB and submissions at 32 subjects. Supplied BEEF is limited to 2 MiB, 128 transactions and 128 proofs. A stored admission can occupy up to 8 MiB. Format-specific bounds can be smaller.
- Listing defaults to 100 results per page and accepts 1 to 500. Unpaged history stops at 10,000 records or the response limit. Follow cursors with the original query, access and page size. After ten minutes a cursor gives `410`. Restart at page one. Time filters use inclusive UTC bounds on the claim timestamp.
- A public export covers one snapshot and at most 500 records within the size cap. An oversized export returns `413` without a partial package. Plan independent backups from day one. Evidence packages are unsuitable for restoring the operator service.
- Each process allows up to 96 connections, 24 active handlers and 240 requests per direct peer address in a minute. Forwarded IP headers are ignored. A proxy can therefore share one allowance among clients. Apply request, time, rate and size limits at the gateway. Load-test related EPCIS events and concurrent exports before deployment.
- `401` indicates missing or wrong credentials, `403` a grant refusal, `409` a duplicate and `422` a rejected representation or failed verification. On an uncertain write, look up the content identifier and compare the returned digest and signed bytes before retrying. A timeout can occur after a successful commit.
- Use `GET /health` for readiness and monitor request IDs, `429`, `503`, database availability, resource use and restore results. Readiness checks the store counter. It cannot establish block inclusion, replication to another registry or backup freshness.
- Stop on inconsistent counters, unknown store versions or failed integrity checks. Recover from a verified snapshot. Editing sequence numbers or deleting individual records can make earlier acknowledgements and exports irreconcilable. There is no automatic migration, retention pruning or federation in this version.
