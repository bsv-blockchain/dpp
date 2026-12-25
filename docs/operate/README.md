# Run the DPP services

Choose **DPP Index** to find passport records and claim anchors, **DPP Validator** to check product documents against profile rules, or **DPP Registry** to store signed statements and export evidence. You can run any combination. Applications can also connect to services that another operator runs.

The default preset runs the index, its MongoDB database and the validator. The [registry developer preview](#local-registry-demo) is optional and can run on its own.

For [`dpp-release-2026-12-6`](../reference/release-sets.md#compatibility-matrix), take the Compose files and the image block of `deploy/operator.env.example` from the same checkout. The preset pulls the published index and validator by digest. [Build from source](#build-from-source) to test local changes.

Read [limitations](limitations.md) and [the hosted reference](../deployment.md) first. [Choose packages and services](../start/choose-components-and-services.md) covers an arranged provider and other capabilities your task may need. The environment example lists the settings for this preset.

## Choose services

For a first local passport, [the generated app](../start/app-quick-start.md) already has a development index. To test one service separately, [prepare its configuration](#what-to-prepare) before running the commands below.

| What do you need to test? | Start here | Check the result |
|---|---|---|
| Can the app find product history? | [Index and its database](#start-and-inspect) | The health response says `ok`. Compare the reported network and topics with the application. |
| Can the app check the product document? | [Validator connection](#give-an-application-the-validator) | Check its capabilities and test a known document under the selected profile. |
| Can another party retrieve a signed statement? | [Local registry demo](#local-registry-demo) | Check its health and [validate the capabilities](../reference/contracts.md#validate-a-registry-response). Demo data disappears on restart. |

For a temporary local exercise use the development settings. Stop detached services with `docker compose` using the same project name, files and environment as the start command, replacing `up -d --wait` and the service selection with `down`. Leave volumes intact. The [persistent registry](#persistent-registry) has its own configuration and storage.


Use `overlay` in Compose commands for the index. This existing service name and the project name `dpp-overlay` preserve the original networks and database volume. The published image is `dpp-index`. No separate npm installation is required.

Run commands from the checkout root. The [standalone registry demo](#local-registry-demo) needs only `deploy/compose.registry.yml` and Docker Compose. When using the base preset, [prepare the operator configuration](#what-to-prepare) for the index or use `--env-file deploy/operator.env.example` if you only need the validator. Compose reads the index and validator pins before filtering services. To add the registry to either selection, include `-f deploy/compose.registry.yml` before `up`.

For local development with the base preset, add `-f deploy/compose.local.yml` after `-f deploy/compose.yml`. This disables automatic restarts. Keep your local development project separate from a hosted operator with `-p dpp-development`. Use `down` without volume removal to retain index data. The optional registry has automatic restarts disabled in both modes.

| Services to start | Add after `up -d --wait` | Extra file |
|---|---|---|
| Index and its MongoDB | `overlay` | None |
| Validator | `validator` | None |
| Index, MongoDB and validator | `overlay validator` or omit the service names | None |
| Fixture registry | `registry` | `compose.registry.yml` |
| Index, MongoDB and fixture registry | `overlay registry` | `compose.registry.yml` |
| Validator and fixture registry | `validator registry` | `compose.registry.yml` |
| Index, its MongoDB, validator and fixture registry | `overlay validator registry` | `compose.registry.yml` |

For example, start a local development index and its database with the following command.

```sh
docker compose -p dpp-development -f deploy/compose.yml -f deploy/compose.local.yml --env-file deploy/operator.env up -d --wait overlay
```

For any selection with a registry, add the [persistent configuration](#persistent-registry) to keep its records across restarts. Selecting fewer services on a later run leaves existing containers running. Use the same files for `ps`, `stop` and `down`. To stop only one service, use `stop` with its service name. The [validator](#give-an-application-the-validator) and the [registry demo](#local-registry-demo) each have their own network. Selecting them together does not configure clients to call them.

## What to prepare

| Input | Source or preparation |
|---|---|
| Container tools | Install Docker with Docker Compose. |
| Repository | Obtain the [source checkout](../packages/README.md#source-access); run commands from its root. `deploy/compose.yml`, `deploy/operator.env.example` and an empty `deploy/config/` folder are all the preset needs. |
| Publisher key | Publisher's compressed public identity key: for a generated application, the key its `npm run wallet` prints; that command's first run generates the application's wallet root key into its `.env`. Use the fixture lookup only for an empty local rehearsal. |
| Access and custody settings | Operator's policy and writer arrangements, entered below before startup. |

The default preset keeps admitted records in a named MongoDB volume. It starts no writer, wallet or attestation registry.

| Service | What it runs | Licence |
|---|---|---|
| `overlay` | The `dpp-index` image runs the same files as the `@bsv/dpp-overlay` npm package | Apache-2.0, with its dependencies under their own terms |
| `validator` | The [validator service](../packages/dpp-profiles.md#run-the-engines-as-a-service) of `@bsv/dpp-profiles` | Apache-2.0, with its engine libraries under their own terms |
| `registry` (optional) | The `dpp-registry` developer preview stores signed claims and exports evidence | Apache-2.0, with dependencies under their own terms |
| `mongo` | MongoDB Community Server 7.0, pinned by digest and pulled from its publisher | Server Side Public License, not this repository's licence ([licence and reuse](../contribute/licence.md#the-operator-preset)) |

The index never calls the validator. An application [connects to it separately](#give-an-application-the-validator) when it validates a product document against a profile binding.

1. Create the local environment file once. If it exists, edit it without overwriting its values:

```sh
cp deploy/operator.env.example deploy/operator.env
```

2. Fill in these settings before starting the containers:

| Setting | Value to supply and why |
|---|---|
| `SERVICE_IDENTITY_KEY` | Publisher's compressed public identity key for checking admitted passport signatures. No private key needed. |
| `PUBLIC_URL` | The address applications reach this index at: the HTTPS origin of your proxy when hosted. The connection command writes it as the application's `INDEX_URL`. |
| `PUBLISHER_TOKENS_FILE` | Leave empty: write tokens, each bound to one publisher or anchoring key and one use (submit or callback), are stored hashed in the preset's MongoDB and issued after startup. Until one is issued, every write is refused. A mounted JSON file is the alternative. |
| `SUBMIT_TOKEN` | An optional operator-wide secret for submission and retraction, accepted for any publisher beside the per-publisher tokens. |
| `REGISTRATION` | `open` or `approval`: `POST /register` lets an application register its publisher key from its own wallet, appending a policy version the index serves at once; `approval` holds each request for `registrations approve`. Needs a publisher policy, `OPERATOR_SIGNING_KEY` and `PUBLIC_URL`. Empty: the route answers 404. |
| `OPERATOR_SIGNING_KEY` | Operator's hex identity private key signing registration's appended policy versions. Only with `REGISTRATION`; its public key must match the operator in `OPERATOR_IDENTITY_KEYS`. |
| `ARC_CALLBACK_TOKEN` | An optional operator-wide secret for the proof-ingestion caller or broadcaster callback. |
| `NETWORK` | The blockchain network used by the wallet and header lookups. The preset defaults to `main`. |
| `WOC_API_KEY` | A WhatsOnChain API key for the header source's quota. |
| `ANCHOR_SERVICE_KEYS` | Optional. The publisher key carries only that application's anchors; empty carries every treasury's. |
| `ACCEPTANCE_COMMITMENT` | The preset selects `required`, so clients need the managed-custody acceptance commitment for version 2 transfers. |
| `OWNER_CONSENT`, `TRANSFER_AUTHORITIES`, `INSTRUCTION_COMMITMENT` | Unset. No longer read: the node refuses to boot with any of them set. Name recovery keys in `CONTROL_AUTHORITIES`; where it was unset, the `TRANSFER_AUTHORITIES` keys were also the control authorities, so move them there. |

3. For an empty local fixture rehearsal only, obtain the fixture publisher public key:

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const fixture = JSON.parse(readFileSync('fixtures/chain-v2.json', 'utf8'))
console.log(fixture.custodianKey)
JS
```

That key belongs to synthetic data; use the actual publisher key for a deployment.

4. Generate any operator-wide secret with `openssl rand -hex 32` ([known limitations](limitations.md#index-host)). `SUBMIT_TOKEN` and `ARC_CALLBACK_TOKEN` are optional and shared by everyone receiving them, so leave them empty when each application gets its own tokens below; `EXPORT_TOKEN` is the complete-export secret. Leave `SERVER_PRIVATE_KEY` empty.

To publish the HTTP port on loopback only, behind a TLS proxy on the same host, set `OVERLAY_PORT=127.0.0.1:8080`. To use another database, set `MONGO_URL` to its authenticated URI; the bundled MongoDB is reachable only on the Compose network and publishes no port.

In a checkout with published images, the image block in `deploy/operator.env.example` carries `DPP_IMAGE_REGISTRY` and the index and validator digests from the release set. Keep that block as supplied. The optional registry digest is in `deploy/compose.registry.yml`, so existing env files need no new settings.

## Start and inspect

1. Start the preset and query both open inspection routes. From published images:

```sh
docker compose -f deploy/compose.yml --env-file deploy/operator.env up -d
curl --fail http://localhost:8080/health
curl --fail http://localhost:8080/capabilities
```

2. Compare the responses with this configuration:

| Response field | Expected value or check |
|---|---|
| `/health`: `status` | `ok` |
| `/health`: `topic`, `service` | `tm_dpp`, `ls_dpp` |
| `/health`: `topics`, `services` | `tm_dpp`, `tm_attestation`, `tm_uora_dpp`; and `ls_dpp`, `ls_attestation`, `ls_uora_dpp` |
| `/health`: `legacyTopics`, `legacyServices` | `tm_uora_dpp`, `ls_uora_dpp` |
| `/health`: `network`, `startedAt` | Configured network, default `main`, and startup time |
| `/capabilities`: `protocols`, `profiles`, `publisherPolicy` | Declared interfaces, profile selection and publisher settings must match the selected clients and configuration. |

Stop before connecting writers if these disagree. A healthy empty index still returns no passport records. Keep observed results separate from configuration.

If startup fails, inspect the service logs:

```sh
docker compose -f deploy/compose.yml --env-file deploy/operator.env logs --tail=100 overlay mongo
```

| Failure | Interpretation |
|---|---|
| `required variable ..._IMAGE_DIGEST is missing a value` | Copy the image block from the matching `deploy/operator.env.example` or [build from source](#build-from-source). |
| `invalid reference format` | Something other than a `sha256:` digest is in a digest setting. A tag is not accepted. |
| Host stops | A missing identity key or invalid policy can prevent startup. |
| Connection refused | Host may be starting, failed or exposed on another `OVERLAY_PORT`. |
| Export answers 503 | Export unavailable, commonly without `EXPORTER_PRIVATE_KEY`. It does not mean the passport has no history. |
| Host refuses to start naming `EXPORT_SIGNING_KEY` | An earlier release signed packages with that raw key; move its value to `EXPORTER_PRIVATE_KEY` and unset it ([enable exports](export-import-recovery.md#enable-exports-on-your-index)). |

3. Make [your first lookup](../reference/contracts.md#find-passport-records), then follow the writer and proof flow. To stop while retaining the named volume:

```sh
docker compose -f deploy/compose.yml --env-file deploy/operator.env down
```

The [Compose source](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/deploy/compose.yml) fixes the local arrangement. The [host configuration](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-overlay/src/index.ts) defines the remaining options. Use the returned capability document when selecting clients; [contracts](../reference/contracts.md) identify its schema and the service interface.

Follow [broadcast and proofs](wallet-broadcast-proofs.md), [export and recovery](export-import-recovery.md), and [peer synchronisation](federation.md) for exchange or replication. Overlay beta.10 onwards can also discover peers and advertise when configured, options parked outside the standard; see the federation guide.

Stored records and cursors have different lifetimes: per-process cursor secrets invalidate existing resumable cursors on restart. The [export ledger entries](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json) describe the tested scope.

### Build from source

Use the same preset to build the index and validator from a checkout. Add `deploy/compose.build.yml` to replace the two pinned references with a build, and `deploy/build.env` to stand in for the digests the preset requires. MongoDB is still pulled by its pinned digest. The registry has a separate build override.

```sh
docker compose -f deploy/compose.yml -f deploy/compose.build.yml --env-file deploy/operator.env --env-file deploy/build.env up -d --build
```

Use the same four options, in the same order, in every later `docker compose` command of this guide, so that Compose reads the same configuration. `node scripts/release-images.mjs build` builds the same two images labelled with the source revision and the release set, and `node scripts/release-images.mjs inspect dpp-index=dpp-index:local` reads those labels back.

For local changes to the registry, run the following command from the repository root. The override replaces the published digest with `dpp-registry:local`. Set `REGISTRY_LOCAL_IMAGE` to choose a different local tag.

```sh
docker compose -p dpp-development -f deploy/compose.registry.yml -f deploy/compose.registry.build.yml run --rm --service-ports --build registry
```

In a combined stack, add `-f deploy/compose.registry.build.yml` immediately after `-f deploy/compose.registry.yml` and use `up -d --wait --build` with your service list. The index and validator stay pinned unless you also use their build override.

### Give an application the validator

The validator service publishes no port. It is on a Compose network of its own, `validation`, which MongoDB is not on.

| The application runs | Give it access by | Its validator client is set to |
|---|---|---|
| In a container on the same Docker host | Joining that container to the Compose validation network, `dpp-overlay_validation` by default or `dpp-development_validation` in the local examples | `http://validator:8090` |
| Outside Docker, or on another host | Adding `-f deploy/compose.validator-port.yml` to the start command, with `VALIDATOR_TOKEN` set in the env file. The port is published on the loopback address unless `VALIDATOR_PUBLISH` names another; put a TLS proxy in front for another host | That address, with the token |

The application passes the address, and the token where one is set, to `createValidatorClient` from `@bsv/dpp-profiles/validator-client`. A validator that is stopped or unreachable gives `unknown`, never a pass.

### Local registry demo

The `dpp-registry` developer preview is a public image for Linux AMD64 and ARM64. Compose pulls the digest in the [compatibility matrix](../reference/release-sets.md#compatibility-matrix). No GitHub sign-in, npm install, index or validator is required. Run the commands from the repository root. If you have only the Compose file, adjust its path and skip the fixture submission below.

For a temporary registry, run the first command in the foreground and the HTTP checks in a second terminal. Stop the registry with Ctrl+C when finished. Docker removes the container on exit. For a longer-running stack, use the [service selection table](#choose-services) and the local override. The default demo listens on the host's loopback port 4000, admits only supported test fixtures, uses memory and makes no wallet payments. A restart loses its records. Keep real data and operator credentials out of this exercise.

```sh
docker compose -p dpp-development -f deploy/compose.registry.yml run --rm --service-ports registry
```

After the registry reports ready, check both endpoints.

```sh
curl --fail http://127.0.0.1:4000/health
curl --fail http://127.0.0.1:4000/capabilities
```

To test a native claim from a fresh start, use `jq` to send only the signed claim from the public fixture. The first request should return HTTP 202. Confirm the attestation identifier in the subject listing.

```sh
fixture=fixtures/attestation-anchor-v1.json
jq -c '.claim' "$fixture" | curl --fail -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:4000/attestations
curl --fail -G --data-urlencode "subject=$(jq -r '.claim.passportId' "$fixture")" http://127.0.0.1:4000/attestations
```

For signed EPCIS lifecycle fixtures, [provision and verify the GS1 files](../packages/dpp-credentials.md#gs1-files) first. Set `DPP_GS1_ARTEFACTS_DIR` to the absolute path of that directory on the Docker host. Stop the first demo with Ctrl+C to free port 4000. This clears its in-memory state. Start the demo again with `deploy/compose.registry-epcis.yml` to mount the files read-only.

```sh
docker compose -p dpp-development -f deploy/compose.registry.yml -f deploy/compose.registry-epcis.yml run --rm --service-ports registry
```

For a starter API running directly on this host, set `REGISTRY_URL=http://127.0.0.1:4000` and leave `REGISTRY_TOKEN` empty for the demo. The demo refuses newly issued starter claims because it accepts only published fixtures. The starter reader checks local records and index anchors before fetching missing proof bytes. This demo creates no anchors. Use the registry's [list and proof routes](../packages/dpp-protocol.md#gather-a-passports-evidence) for direct discovery. For a persistent store and application credentials, follow the instructions below.

### Persistent registry

To check the published image before configuring your own database, run the recovery drill from the DPP repository root. It uses Docker Compose and temporary databases. No local Node.js installation, operator keys or wallet are required.

```sh
sh services/dpp-registry/scripts/test-recovery.sh --published
```

Expect `Recovery passed` and four verified exports. The drill removes its temporary deployment. See `services/dpp-registry/docs/recovery.md` for the two-passport example and the limits of this check.

For your own deployment, use the same service selection as the [demo](#local-registry-demo) and add `deploy/compose.registry-persistent.yml` after `deploy/compose.registry.yml`. This runs the same pinned image with your own access policy and persistent store.

1. Follow `services/dpp-registry/docs/operator.md` in this checkout to prepare the registry configuration. Configure a dedicated MongoDB replica set reachable from the container. The index's standalone MongoDB cannot provide the required transactions. Inside the registry container, `127.0.0.1` is the registry itself.
2. Set `DPP_REGISTRY_CONFIG` to the absolute path of the private `server` directory on the Docker host. The container mounts it read-only at `/operator`. Grant read access to the container's `node` user. Keep the application's submission token outside that directory.
3. Start the registry. For signed EPCIS inputs, add `-f deploy/compose.registry-epcis.yml` with the verified GS1 directory as in the demo. To include an index, start with the [combined preset](#choose-services) and its configured env file, then add the persistent override.

```sh
docker compose -p dpp-development -f deploy/compose.registry.yml -f deploy/compose.registry-persistent.yml up -d --wait registry
curl --fail http://127.0.0.1:4000/health
```

**Connecting the app starter?** It submits new claims only as signed EPCIS events. Include `-f deploy/compose.registry-epcis.yml` and mount the [verified GS1 files](../packages/dpp-credentials.md#gs1-files). In the starter API, set `REGISTRY_URL` and a submission bearer in `REGISTRY_TOKEN`. Replace the registry's fixture policy with grants for that submitter, the issuer and every bound passport. The [app's signing grants](../packages/create-dpp-app.md) are separate.

A `202` confirms storage. The wallet operator must still publish the anchors and announce them to the index. The starter reader fetches missing proofs without a bearer, so protected proof routes need a different reader. See `services/dpp-registry/docs/anchoring.md` in the checkout.

The registry stops on missing keys, invalid configuration or an unavailable database. The port stays on loopback. Authenticate the operator's advertised public key independently before checking downloaded packages. An application writing to the service needs its own granted issuer and passport identifiers. Keep credentials separate from the index and validator.

### Connect an application

The index's `connection` command issues one application a submit and a callback token, bound to its publisher key, and prints the application's connection file: `NETWORK`, `INDEX_URL`, `INDEX_SUBMIT_TOKEN` and `INDEX_CALLBACK_TOKEN`, the settings the application starter reads.

1. Write the file once the index is running. The publisher defaults to `SERVICE_IDENTITY_KEY` and the address to `PUBLIC_URL`; add `--publisher <key>` or `--url <address>` to choose others:

```sh
umask 077
docker compose -f deploy/compose.yml --env-file deploy/operator.env exec -T overlay node packages/dpp-overlay/dist/cli.js connection > deploy/app.env
```

2. Hand `deploy/app.env` to the application's operator over a private channel. Git ignores it; the tokens in it are printed once and only their SHA-256 is stored.
3. In a generated application, run `npm run connect-index -- --from <path to app.env>`. It writes the connection to `.env`, runs the go-live checks and, when every check passes, switches live publishing on; after fixing a failed check, such as funds, run `npm run go-live`. Another application copies the four settings into its server-side environment.

Run the command again to rotate: it issues a new pair and revokes the pair the same `--label` (default `app`) issued that key before. Give a second application on the same key its own `--label`.

### Issue writer access after startup

1. Give any other writer its own tokens inside the running container: `docker compose -f deploy/compose.yml --env-file deploy/operator.env exec overlay node packages/dpp-overlay/dist/cli.js tokens issue --publisher <key> --use submit`, and the same with `--use callback`.
2. Retain the token when printed; it is shown once. The preset stores its SHA-256 in MongoDB, or in the mounted file named by `PUBLISHER_TOKENS_FILE` if selected.
3. Use `tokens list` and `tokens revoke` to see and remove one writer's access without affecting others.

| Result | Meaning |
|---|---|
| Token accepted | State is countersigned by its bound key, or anchor names that key. |
| `403 token-publisher-mismatch` | State or anchor names another key; stop and check the writer's token and publisher selection. |

## Place each component

| Component | Responsibility |
|---|---|
| Index and MongoDB | Admit and retain records; index holds the publisher's public identity key. |
| Validator service | Answers JSON-LD expansion and SHACL validation over the files a request carries. Holds no profile and no passport data, and is called by the application, never by the index. |
| Client or application service | Supply wallet operations, submit records and request evidence. |
| Writer's wallet | Hold signing access. |
| Separate attestation registry | Store claims when needed. |
| Header source | Supply block-header evidence for inclusion checks. |
| Optional operator signing key | Its per-passport child signs this operator's evidence packages, never passport states. |

Keep these roles separate in deployment configuration.

## Deploy in steps

1. Complete [start and inspect](#start-and-inspect), including capabilities and lookup checks.
2. [Connect an application](#connect-an-application) or another writer on the same network under the expected publisher policy. Exercise admission, broadcast response and later proof ingestion before relying on retrieval with inclusion evidence.
3. Add a registry only if the workflow needs stored claims. Use the [local registry demo](#local-registry-demo) for fixtures and a separately configured persistent registry for real records.
4. Add peers after one operator admits, retrieves and exports the intended records. [Federation](federation.md) covers the second instance; [recovery](export-import-recovery.md) covers retained evidence for replacing one. The MongoDB volume is service storage, not an independently administered replica.
5. Before serving real products, use [Prepare for production](production-readiness.md) to record access, retention, recovery and support responsibilities, and the checks supporting your release decision.

## Configuration sources

| Configure | Source |
|---|---|
| Index, database and validator containers | [Compose preset](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/deploy/compose.yml), with `deploy/compose.build.yml` and `deploy/compose.validator-port.yml` beside it |
| Image names and digests | [Compatibility matrix](../reference/release-sets.md#compatibility-matrix). The release set supplies the default preset and `release/registry-image.json` supplies `deploy/compose.registry.yml`. |
| Environment and policy files | [Environment example](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/deploy/operator.env.example), [host configuration](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-overlay/src/index.ts) |
| Wallet, broadcast and proof retrieval | [Integration guide](wallet-broadcast-proofs.md) |
| Another operator | [Federation](federation.md) |
| Retention and replacement provider | [Recovery](export-import-recovery.md) |

Header-storage size, mining delay and synchronisation latency are unmeasured here. The [ledger](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json) records local tests and the remaining deployment evidence gaps. [Durable publication](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json#L4126-L4149) has ledger status `gap`.
