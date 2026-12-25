# @bsv/dpp-overlay

Use this package to run a service that helps apps find passport records. If you are [building your first app](https://dpp.bsvb.net/docs), the starter already includes a local index.

**To run a new index, use the repository's operator preset.** [`deploy/`](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/deploy/README.md) runs this package's image with a persistent MongoDB on Docker Compose, configured from one env file; `dpp-index connection` then writes the connection file an application server reads. This page covers direct integration and the runtime configuration both routes share. An application that only connects to an existing index over HTTP needs no hosting package.

**One runtime, two deliveries.** The npm package with its `dpp-index` command and the `dpp-index` image built from [`Dockerfile`](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/dpp-overlay/Dockerfile) are the same built files, started by the same code and configured by the same environment. The image is labelled with the source revision, the release set and this package's version, and `scripts/delivery-parity.mjs` in the repository holds the two to one another over HTTP. Installing the package brings no validator service and no validation engine: the index never calls one.

**Experimental prerelease:** For implementation and interoperability testing. APIs may change significantly before a stable release. Pin exact package versions and retain your lockfile. This package is not declared production-ready. Package versions are separate from the specification, wire-format and frozen profile versions they implement.

## Install

For a custom integration, install the runtime directly. The operator preset accepts a published image pinned by digest or a [local build](https://dpp.bsvb.net/docs/overview/operate#build-from-source).

This is `@bsv/dpp-overlay@0.4.0-beta.19`, selected by `dpp-release-2026-12-6`. See [release history](https://dpp.bsvb.net/docs/releases/release-history). To test unreleased changes from a checkout, [install local archives](https://dpp.bsvb.net/docs/reference/packages#test-unreleased-source). After publication, install the exact package from npm.

```sh
npm install --save-exact @bsv/dpp-overlay@0.4.0-beta.19
```

This is a Node >=22 library for overlay operators and server integrations. Importing it does not start an HTTP service. Applications using a remote overlay do not need this package in their browser bundle. No repository checkout or package build is needed after installation.

The package serves native passport history (`tm_dpp`/`ls_dpp`), current complete-representation anchors (`tm_attestation`/`ls_attestation`) and historical UORA-named anchors (`tm_uora_dpp`/`ls_uora_dpp`). Native token admission checks `@bsv/dpp-protocol` rules. Anchor admission checks its own exact script and service signature; credential proof, authority and status require separate evidence.

`tm_dpp` admits record versions 1 and 2, and `ls_dpp` answers `POST /lookup` by `passportId`, `uid` or `gs1Key`. Record version 3, the token carrier, is parked outside the standard (`docs/reference/parked/token-carrier/`), and an output in its layout is no DPP output to this index.

The package is two things at once, and which one you get depends on how you
enter it.

**As a library.** `main` and the `exports` map point at `dist/lib.js`, so
`import ... from '@bsv/dpp-overlay'` gets the topic manager, the lookup
service and the record stores, and nothing that listens on a port. This is how
the demonstration app uses it: both components run in process against
`InMemoryDppStorage`, which is what its offline mode and the tests are.

**As a service.** `@bsv/dpp-overlay/server` exports the HTTP host for the same topic and lookup components, speaking the ecosystem's standard wire (BRC-22 `POST /submit`, BRC-24 `POST /lookup`, `POST /arc-ingest` for Merkle proofs, plus `GET /health`), the extension routes documented below, and the GASP routes a synchronising peer reads. Importing starts nothing. Call `runFromEnvironment()` to run the configured operator process, or use the installed `dpp-index --env-file operator.env` command. `dpp-index --help` describes the entry point. Existing source and Docker startup paths still work.

The [operator preset](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/deploy/README.md) runs this HTTP host with MongoDB, its configuration and the application connection command below. Its example configuration selects managed custody; custom integrations can configure their own policies.

**An application's connection.** `dpp-index connection` issues one application its submit and callback tokens, bound to its publisher key, into the store `dpp-index tokens` uses, revokes the pair the same `--label` (default `app`) issued that key before, and prints the four settings the application starter reads as an env file on stdout: `NETWORK`, `INDEX_URL`, `INDEX_SUBMIT_TOKEN` and `INDEX_CALLBACK_TOKEN`. The publisher defaults to `SERVICE_IDENTITY_KEY`, the address to `PUBLIC_URL`; `--publisher` and `--url` override them. Redirect the output into a private file: the tokens appear once and only their SHA-256 is stored.

**Proofs.** The host does not broadcast, so no broadcaster's callback reaches it unasked. A writer pushes each state's merkle path to `POST /arc-ingest` once its wallet has it, or points its broadcaster's callback URL here; the proof is checked to contain the transaction and validated against the header source before the stored BEEF is updated, and the lookup then serves the state proven (`spec/services.md` §2, `spec/writing.md` §7). Re-announcing a mined state does nothing: the engine skips a txid it already holds.

A missing or malformed block header returns HTTP 503. A valid header with a conflicting Merkle root returns HTTP 400. The default callback deadline is four seconds. If the callback times out, a storage operation may already be in progress. Check the stored proof on the same index before retrying.

## Running it

These commands are for developing the runtime from this package's source directory. The operator preset has its own commands in [`deploy/README.md`](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/deploy/README.md).

```
npm run build      # tsc to dist/, needed before start and before the app imports it
npm run typecheck  # the same compile, emitting nothing
npm test           # admission policy, lookup indexing, engine wiring, the HTTP surface
npm start          # node dist/index.js
```

Configuration uses environment variables. The executable can load an explicit `--env-file`; existing process values take precedence. Invalid settings fail startup. Unset optional settings switch their feature off or use the documented fallback. The repository image builds from the repository root because the service depends on the `@bsv/dpp-protocol` workspace:

```
docker build -f packages/dpp-overlay/Dockerfile -t dpp-index:local .
```

That build is labelled `unknown`. `node scripts/release-images.mjs build`, run from the repository root, passes the four build arguments that label an image with its source revision, its release set and this package's version, and `node scripts/release-images.mjs inspect dpp-index=dpp-index:local` reads them back. The image carries `LICENSE`, `NOTICE` and `PATENTS` and the MongoDB driver, never a MongoDB server: the database is a separate program, which the preset pulls from its publisher under that publisher's licence ([the preset's images and licences](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/deploy/README.md#images-and-licences)).

## Configuration

Settings come from the environment. Optional values use the fallbacks below; invalid settings and an unverified publisher policy stop startup.

| Variable | Effect when set | When unset |
|----------|-----------------|------------|
| `PORT` | Port to bind. Platforms inject it. | `8080` |
| `HOST` | IP address to bind, for example `127.0.0.1` for a local process. | All interfaces |
| `SERVICE_IDENTITY_KEY` | The public key `server_signature` is verified against (`spec/record-model.md` §5). 66 hex characters, compressed. Under `PUBLISHER_POLICY_FILE` it is optional and consulted only for a topic the policy's `scope.topics` leaves out. | Falls back to deriving it from `SERVER_PRIVATE_KEY`, with a warning; if neither is set and no policy file is, the boot fails |
| `SERVER_PRIVATE_KEY` | Fallback source for the above. Set the public key instead: the service only ever needs the public half. | See above |
| `MONGO_URL` | Persist the engine's UTXO state and the passport and both anchor indexes. | In memory, with a warning. Restart loses the index |
| `MONGO_DB` | Database name. | The connection string's default |
| `NETWORK` | `main` or `test`. | `main` |
| `WOC_API_KEY` | WhatsOnChain API key for header lookups. Raises the rate limit. Header questions are asked one at a time, an answer once given is remembered, and a rate-limit answer or a lookup that failed without a stated reason is retried after a pause (`src/headerSource.ts`); with a key the questions are spaced 100 ms apart, without one 350 ms, which is what anonymous access allows. A synchronising node asks once per state it admits, so set the key on one. | Anonymous access, paced |
| `CHAIN_TRACKER` | `scripts-only` disables SPV verification of submissions. In that mode a proof callback for a held transaction returns HTTP 503 and leaves the state unproven. Local development only; hosted it would admit unproved ancestry. | WhatsOnChain on `NETWORK` |
| `SUBMIT_TOKEN` | Optional operator-wide secret accepted as `Authorization: Bearer` on `POST /submit` and `POST /retract` for any publisher, beside the per-publisher tokens below. `/lookup`, `/history`, `/capabilities`, `/evidence-package` and `/health` stay open; `/evidence-export` has its own bearer, `EXPORT_TOKEN`. | Per-publisher tokens alone decide write access; with none of those configured either, `/submit` and `/retract` are open to anyone, which is only acceptable on a local container. |
| `ARC_CALLBACK_TOKEN` | Optional operator-wide secret accepted on `POST /arc-ingest`, as `Authorization: Bearer` or `X-Callback-Token`, the two ways an ARC-compatible broadcaster sends the token it was given at submission. | Per-publisher callback tokens alone decide access; with none configured either, `/arc-ingest` is open to anyone. Every proof is still verified against block headers before it is stored, so the open route costs header quota, not truth. |
| `PUBLISHER_TOKENS_FILE` | A `dpp-publisher-tokens@1` JSON file of per-publisher write tokens: each record is a token's SHA-256, the publisher or anchoring key it belongs to, its use (`submit` for `/submit` and `/retract`, `callback` for `/arc-ingest`) and a label. The index accepts a token only for states that key countersigned or anchors naming that key, answering `403 token-publisher-mismatch` otherwise and `401` for an unknown, revoked or wrong-use token. `dpp-index --env-file <path> tokens issue --publisher <key> --use submit\|callback` (the store comes from the environment or the env file) prints a token once and stores its digest; `tokens revoke --sha256 <digest>` and `tokens list` manage them. The file is re-read when it changes, so no restart. | With `MONGO_URL` the tokens live in the `publisherTokensV1` collection of the index's database; with neither, the node has the operator-wide tokens only. |
| `ANCHOR_SERVICE_KEYS` | Comma-separated identity keys of the anchoring services this instance carries anchors for. Public keys only. On `tm_attestation` a preference, not a security control: every admitted anchor names its own author either way, and under `PUBLISHER_POLICY_FILE` that topic admits from the policy's anchor-publisher keys instead, this list applying to a topic the policy leaves out. On the historical `tm_uora_dpp` rail it is the whole admission rule: that topic admits anchors only from the keys named here and nothing when none is named (`spec/rules.md` §7). | `tm_attestation` carries anchors from any treasury, each still saying whose it is; `tm_uora_dpp` admits nothing new |
| `OWNER_CONSENT`, `TRANSFER_AUTHORITIES`, `INSTRUCTION_COMMITMENT` | No longer read. The first two selected the owner-signed transfer for version 1 lineages, which the standard no longer defines, and the third the managed-custody instruction rule, which is parked outside it. Set to anything but empty, each fails the boot and says why (`src/index.ts`, `refuseRemovedCustodySettings`); recovery keys for version 2 states go in `CONTROL_AUTHORITIES`, and where it was unset the `TRANSFER_AUTHORITIES` keys were also the control authorities, so move them there. | Unset |
| `ACCEPTANCE_COMMITMENT` | `required`: `tm_dpp` refuses a version 2 `TRANSFER` whose `authorisation_commitment` is empty. This is the managed-custody profile of `spec/managed-custody.md`, declared in the capability document as the custody profile `managed-custody@2`; the topic documentation says it is on. Any other value fails the boot. | Off: a version 2 `TRANSFER` is admitted with or without a commitment, the record model's baseline, declared as `record-model-baseline@2` |
| `CUSTODY_EXPORT_PROFILE` | Set to `managed-custody@3` to exercise the proposed public export rules. Requires `ACCEPTANCE_COMMITMENT=required`. With an exporter signing key the index declares support in its capabilities and selects the profile in each signed package and export part. The manifest lists each missing acceptance by the commitment of the transfer carried in that part. | Unset |
| `CONTROL_AUTHORITIES` | Comma-separated identity keys whose version 2 `UPDATE`, `TRANSFER` or `RETIRE` is admitted without equality or linkage (`spec/record-model-v2.md` §6, recovery). Public keys only, validated at boot; named in the topic documentation and in the capability document's custody profile entry. | None: every version 2 state after the genesis proves control by equality or linkage |
| `PUBLIC_URL` | This node's own base URL as other indexes reach it. Passed to the engine as its hosting URL, left out of the hosts `SYNC_DISCOVERY` finds, and named by the adverts `ADVERTISE=1` creates, which need it to start with `https://`. | unset; discovery cannot tell this node apart from the advertised hosts, and `ADVERTISE=1` stops the boot |
| `PUBLISHER_POLICY_FILE` | Path to a JSON file holding the chain of `dpp-publisher-policy@1` documents, oldest first ([the publisher key policy](#the-publisher-key-policy), `contracts/publisher-policy.schema.json`). Verified at boot with `verifyPolicyChain`; a chain that does not verify stops the boot, naming the version and the reason. `tm_dpp` then accepts a state's countersignature only from a state-publisher key active at the state's own timestamp, so a retired key still admits the states it signed while active and a key admits nothing timestamped before its activation; `tm_attestation` accepts anchors only from anchor-publisher keys active at admission time, because an anchor carries no timestamp (announce a backlog before retiring its key). `GET /capabilities` names the keys active now and the version in force. | The single `SERVICE_IDENTITY_KEY` is an implicit single-operator policy with no rotation history, exactly as before, and the capability document says so |
| `PUBLISHER_POLICY_JSON` | The same chain, held inline as the JSON text a file would hold, for a host that cannot mount a file. Verified and applied exactly as `PUBLISHER_POLICY_FILE`; setting both stops the boot. | As above |
| `OPERATOR_IDENTITY_KEYS` | Comma-separated `operator=compressedKey` pairs naming each operator's identity key, which the chain's genesis is signed by; the policy itself is never the source of the key that authorises it. Required with `PUBLISHER_POLICY_FILE`; malformed entries stop the boot. | Ignored with a warning when set alone |
| `REGISTRATION` | `open` or `approval`: `POST /register` registers a publisher key on a `dpp-index-registration@1` request the application's wallet signed (`contracts/index-registration.schema.json`, `spec/services.md` §2). `open` appends a policy version at once and answers with the key's two write tokens; `approval` holds the request for `dpp-index registrations approve`, after which the application re-sends a fresh request and collects. Needs a `single-operator@1` policy, `OPERATOR_SIGNING_KEY`, `PUBLIC_URL` and a token store; a chain held in `PUBLISHER_POLICY_JSON` cannot grow. Unset, the route answers 404 and the capability document says so. | `404 registration-unavailable` |
| `OPERATOR_SIGNING_KEY` | The identity private key, hex, of the operator in the policy scope, which signs each version registration appends. Required with `REGISTRATION`; its public key must be that operator's in `OPERATOR_IDENTITY_KEYS`. Never in a response, a log line or the capability document. | Boot error with `REGISTRATION` |
| `REGISTRATION_RATE_LIMIT` | Registration requests accepted per source address per hour; `429 registration-rate-limited` past it. | `10` |
| `TRUST_PROXY` | `1`: the source address a registration counts against is the first hop of `X-Forwarded-For`, for an index behind a proxy that sets it. | The socket's peer |
| `EXPORTER_PRIVATE_KEY` | The exporter's identity private key, hex, a key of its own: never the publisher key, and read apart from `OPERATOR_SIGNING_KEY`, so exporting does not put the policy-signing key on the node. Its BRC-42 child for `[1, 'dpp evidence package v1']`, each passport's identifier and counterparty `anyone` signs that passport's `dpp-evidence-package@1` manifests, served by `GET /evidence-package` and by every part of `GET /evidence-export` (`spec/portable-evidence.md` §2), which name its public key as `exporter.id`. The capability document names that public key as `exporterIdentityKey`, so a reader derives each package's signer with `evidencePackageSigner`; the private key is never in a response or a log line. Malformed, it stops the boot. | Both export routes answer 503 `export-unavailable` and the capability document lists the export as unsupported |
| `EXPORT_SIGNING_KEY` | No longer read: an earlier release signed manifests with this raw key directly. Set, it stops the boot, naming `EXPORTER_PRIVATE_KEY`; moving its value there keeps the exporter identity readers hold. A package it signed names it as both `exporter.id` and `signature.signer` and still inspects with it as `expectedSigner`, so keep its public key for readers of those packages. | Unset |
| `EXPORT_TOKEN` | Shared secret required as `Authorization: Bearer` on `GET /evidence-export`, the complete export, whose parts are each bounded but whose number is not. The bounded `GET /evidence-package` and `GET /history` stay open either way; the capability document reports `limits.evidenceExport` as `bearer`. | `GET /evidence-export` is open, as `GET /history` is, and the capability document reports `open`; set the token on any reachable deployment that serves long lineages |
| `SYNC_PEERS` | Comma-separated base URLs of the operators this node synchronises `tm_dpp` and `tm_attestation` from, through the overlay SDK's GASP over `POST /requestSyncResponse` and `POST /requestForeignGASPNode` (see [Running two operators locally](#running-two-operators-locally)). Pull only: naming a peer gives that peer nothing. The list is complete: setting it replaces the peers the node had, it never names this node's own address, and records flow both ways only when each node names the other. Without `SYNC_DISCOVERY` the peers are the ones named, never ones a lookup found, and a peer makes evidence findable and never admitted, because every offered output passes the same topic managers as `/submit`. Anything that is not an http or https URL stops the boot. After each round, what every peer offered since the round's checkpoint is read again and checked against this node's storage; where an offered output did not arrive the checkpoint is held at the earliest such output so the next round offers it again, and an output missing five rounds running is left behind and named, then asked for again after about an hour of rounds, with the wait doubling up to about a day each time it is left behind again (`src/sync.ts`). | No synchronisation unless `SYNC_DISCOVERY` is set; the capability document then says `discovery: none`, `gasp: false` |
| `SYNC_INTERVAL_MS` | Milliseconds between synchronisation rounds after the first, which runs once the socket is listening. `0` runs the startup round and no other. A failing peer is a log line and never stops the node or blocks a request. | `60000` |
| `SYNC_RESCAN` | Set to `1` for a recovery start when a named peer offers outputs older than the saved checkpoint. Requires `SYNC_PEERS`. Before the first pull, reset each named peer's checkpoint to zero for each enabled topic. Discovery alone cannot select a peer for this reset. | `0` keeps the saved checkpoints |
| `SYNC_LEGACY` | `1` synchronises the historical `tm_uora_dpp` topic from the same peers as well. | Only the two current topics synchronise |
| `SYNC_DISCOVERY` | `ship`: beside the peers `SYNC_PEERS` names, the node pulls from the hosts whose SHIP adverts the SLAP trackers return for each topic it synchronises, asked before the first round and again once ten minutes have passed. An advert counts only when the SDK's `OverlayAdminTokenTemplate.decodeAndVerify` accepts it, for that topic, at a plain `https://` address; this node's `PUBLIC_URL` and the named peers are left out. Before a discovered host is asked, its `GET /capabilities` is read (ten seconds and 1 MiB at most, kept ten minutes) and the host is not asked for `tm_dpp` when both documents name publisher keys and share none, nor for `tm_attestation` when both restrict anchoring services and share none, logged once per host and topic. A host that cannot be read sits out one round, then twice as many each time it fails again, up to a day of rounds. Admission is unchanged: a discovered index's records pass the same topic managers and publisher policy as a named peer's. Discovery alone starts synchronisation, with `SYNC_PEERS` empty. Any other value stops the boot (`src/discovery.ts`). | No discovery; the capability document says `discovery: static-peers` with named peers and `none` without |
| `SLAP_TRACKERS` | Comma-separated base URLs of the SLAP trackers discovery asks; an entry that is not an http or https URL stops the boot. Warned about without `SYNC_DISCOVERY`. Advertising asks the SDK's defaults whatever this says. | The SDK's defaults for `NETWORK`: on `main`, `https://overlay-us-1.bsvb.tech`, `https://overlay-eu-1.bsvb.tech`, `https://overlay-ap-1.bsvb.tech` and `https://users.bapp.dev`; on `test`, `https://testnet-users.bapp.dev` |
| `SYNC_MAX_DISCOVERED` | The most discovered hosts a round pulls from, a positive integer; when more advertise, they are taken in turn round by round. Warned about without `SYNC_DISCOVERY`. | `16` |
| `ADVERTISE` | `1`: once the socket listens, the node asks the SDK's default trackers which SHIP and SLAP adverts its advertiser key already has at `PUBLIC_URL` and creates the missing ones, one 1-satoshi token per topic and lookup service (six on this node), in one transaction the advertiser's wallet funds, handed to the hosts of `tm_ship` and `tm_slap`; a start with every advert present spends nothing. Needs `PUBLIC_URL` (https), `ADVERTISER_PRIVATE_KEY` and `ADVERTISER_STORAGE_URL`; a missing or malformed one stops the boot. A failure after the boot, the wallet library missing included, is logged and the node keeps serving. Nothing revokes an advert. The capability document drops `ship-slap-advertising` from `unsupported`. Any other value stops the boot (`src/advertise.ts`). | No advertising; other indexes reach this node only by naming it |
| `ADVERTISER_PRIVATE_KEY` | The advertiser's private key, hex: a key for advertising alone, never the operator, export or publisher key. Its identity key signs the adverts and its wallet pays for them. Warned about without `ADVERTISE`. | `ADVERTISE=1` stops the boot |
| `ADVERTISER_STORAGE_URL` | The https address of the wallet storage server holding the advertiser's coins, which the wallet from `@bsv/wallet-toolbox-client`, an optional dependency that `npm install --omit=optional` leaves out and the image includes, opens at start. Warned about without `ADVERTISE`. | `ADVERTISE=1` stops the boot |

## Operator features

These are features of this package, not of the standard. Until 12 November 2026 `spec/services.md` defined them; it now keeps only the flat publisher key list of the capability document (`publisherPolicy.publisherKeys`) and the signed `dpp-index-registration@1` request, and says that how indexes register publishers, issue write tokens and synchronise is each index's own. What follows is how this package does it.

### The publisher key policy

The keys that countersign admitted states and anchors are a bounded, versioned set declared in a publisher key policy (`contracts/publisher-policy.schema.json`, `dpp-publisher-policy@1`, served by `GET /publisher-policy`): each key has a role, an activation time and, once retired, a retirement time, and each policy version names the digest of the version it supersedes and carries an authorisation that the superseded version's rules accept. The first version is signed by an operator's identity key; a rotation by a key active under the superseded version and, in a federation, countersigned by another operator; a handover by such a key and countersigned by an incoming operator, all over the policy's canonical JSON (`spec/rules.md` §4) without its signature values. A state's publisher signature is checked against the key that was active at the state's time, so a retired key still authenticates what it signed while active and a new key authenticates nothing before its activation. The version in force at an instant is the newest issued at or before it; an instant before any version was issued is governed by the first version, whose key windows describe history, because a policy is often written after publishing began. Only the first version reaches back: a later version takes effect from its own issue. Retirement is therefore not revocation: a key compromised after its retirement can still countersign a state dated inside its window, and an operator that needs to close that window applies an admission-time bound on how far a state's timestamp may lag its arrival, or names the compromise in a policy version that revokes the key's window. A handover of publishing to another operator is a signed policy version, with the old key's evidence preserved; the token spending key never moves by editing this list. Operators of one federation share one policy scope and one policy history, and none of them can authorise a key alone once the scope names more than one operator. `verifyPolicyChain` and `publisherKeysAt` in `@bsv/dpp-protocol` check a chain and answer the time question from it, and `examples/sign-publisher-policy.mjs` signs one.

### Operator profiles

The capability document and every evidence package name the operator profile the index runs: `single-operator@1` when it neither pulls from peers nor discovers them, `single-operator@2` when one administration pulls from peers it names or discovers, and `federated-operators@1` only when it synchronises and its publisher policy names two or more operators. `federated-operators@1` is parked outside the standard, with SHIP/SLAP discovery: the package still declares it in that one configuration, as a claim of support and never of independence. A publisher policy's `scope.operatorProfile` names the administration the policy governs, `single-operator@1` or `federated-operators@1`, and does not change when the index adds peers. The manifests are in `@bsv/dpp-profiles` under `manifests/operator/`, where `federated-operators@1` has the status `parked`.

### Write tokens

An index may issue write tokens each bound to one publisher or anchoring key and one use; under such a token it accepts only states that key countersigned and anchors that name that key as their anchoring service, answers `403 token-publisher-mismatch` otherwise, stores each token hashed and never lists the tokens it issued. An operator-wide `SUBMIT_TOKEN` or `ARC_CALLBACK_TOKEN` may stand beside them. `PUBLISHER_TOKENS_FILE` and `dpp-index tokens` below manage them.

### Registration

An index that registers a publisher key on a `dpp-index-registration@1` request (`spec/services.md` §2) appends a policy version: a rotation signed by the operator's identity key, naming the key as a state publisher active from that version's issue, which the index serves and admits under at once; the answer carries the key's write tokens and never the operator's key. The operator chooses whether a request is admitted at once (`REGISTRATION=open`) or held for approval (`REGISTRATION=approval`), and may refuse, revoke and rate limit; a key registers once. Registration runs only under a `single-operator@1` scope and admits state publishers only; anchoring services are named by the operator.

### Synchronisation

With `SYNC_PEERS`, the node pulls `tm_dpp` and `tm_attestation` from named peers through the overlay SDK's GASP, judging every offered output by the same topic managers as `/submit`, and with `SYNC_DISCOVERY=ship` and `ADVERTISE=1` it finds and advertises peers through SHIP and SLAP, the parked discovery extension. Synchronisation carries admissions only, never withdrawals: a node that pulled a state its writer later withdrew from the index it announced to keeps serving it as the lineage's tip, nothing in a later round tells it the output is gone, and the peer simply no longer offers it. Its operator withdraws the state through its own `POST /retract`, under the same checks, so a state that node has since proven is never withdrawn by mistake. Peer discovery, synchronisation and retention policies must be declared and tested before a deployment is called independently replicated, and the default configuration enables none of them.

## The extension routes

Seven routes the reference deployment serves beside the ecosystem's wire, followed by the two GASP routes. Five are extensions of `contracts/overlay.yaml`, each with its own version under `x-dpp-extensions`, in the shape a contract under `contracts/` fixes. `GET /history` and `GET /evidence-export` are this package's own reference features, outside the contract and the standard, described here and in `schemas/evidence-export.schema.json`. None replaces the bounded lookup, which stays exactly what it is. `POST /submit` also answers two headers beside the STEAK: `X-Admission`, the outcome per topic, in the contract's core, and, for a refused passport state, `X-Admission-Refusal`, the contract's `admission-refusal` extension, the check that failed as one of the codes `DPP_REFUSAL_CODES` exports (`tm_dpp=predecessor-not-admitted`, for instance), which the contract lists as informative. An engine you build yourself and hand to `startOverlayService` gets the same answer when its `tm_dpp` is the package's `DppTopicManager`.

| Route | What it serves | Access |
|---|---|---|
| `GET /capabilities` | The capability document | Open |
| `GET /publisher-policy` | The signed publisher policy chain, so a reader checks the keys and their windows itself | Open; 404 without a policy |
| `GET /history` | Pages of one passport's history over a stable snapshot; this package's own | Open |
| `GET /evidence-package` | The bounded signed package of the newest 500 states | Open; 503 without `EXPORTER_PRIVATE_KEY` |
| `GET /evidence-export` | The complete export as signed, resumable parts over one snapshot; this package's own | Bearer `EXPORT_TOKEN` when set; 503 without `EXPORTER_PRIVATE_KEY` |
| `POST /retract` | Withdrawal of an admitted output the network refused | A submit token of the output's publisher, or `SUBMIT_TOKEN` |
| `POST /register` | Self-service registration of a publisher key, which appends an operator-signed policy version and returns the key's tokens | Open, rate limited; 404 without `REGISTRATION` |
| `POST /requestSyncResponse`, `POST /requestForeignGASPNode` | The overlay protocol's synchronisation routes a peer reads | Open, bounded |

### `GET /capabilities`

The capability document of `spec/conformance.md` §4, in the shape of `contracts/capabilities.schema.json`, built from the constants the wire is built from and from the configuration the node runs with, never typed by hand: roles, protocol versions, the operator profile, representations, proof suites, anchor formats (current, historical and refused), topics and services, the publisher key policy in force (the keys active at the moment of the request), the custody profile with its control authorities, the synchronisation profile, the limits, and by name what the node does not do. A claim of support, checkable against the ledger; never proof of authority or of conformance. `conformance/examples/capabilities-reference-node.json` is what the reference configuration produces.

### `GET /history?passportId=|uid=&limit=&cursor=`

Pages of a passport's complete history over a stable snapshot, a reference feature of this package under the page rules of `spec/portable-evidence.md` §1, in the shape of `contracts/paginated-history.schema.json`. The first page pins a snapshot at the highest record sequence the index had assigned; later pages read only records at or below it, in the index's own insertion order, so a state admitted mid-export appears in no page and shifts no boundary, and two readers of one snapshot receive the same pages. Each item carries the record's `txid`, `outputIndex`, `op`, `timestamp`, `previousTxid`, `spent`, `spendingTxid` and `sequence`; the bytes come from `POST /lookup` or `GET /evidence-package`. `scope.sequenceRange` is the span each page covers, so consecutive pages tile the snapshot and a reader detects a repeated or missing page from the ranges alone; `completeForSnapshot` is true only on the last page. `limit` defaults to 100 and is at most 500. Cursors are signed under a secret drawn at startup: a tampered, foreign or re-targeted cursor answers 400 `cursor-invalid`, and a snapshot older than ten minutes answers 410 `snapshot-expired` with the instruction to restart without a cursor. The secret is per process, so several replicas of one index behind one address must pin a client to one replica for the life of an export, or share the secret; otherwise a cursor minted by one replica is `cursor-invalid` on another. The record store numbers rows as they are inserted; a MongoDB store that predates the field numbers its rows at boot in `createdAt`, `txid`, `outputIndex` order before the first page is served.

### `GET /evidence-package?passportId=`

The `dpp-evidence-package@1` for one passport (`spec/portable-evidence.md` §2, `contracts/evidence-package.schema.json`): every retained state's raw transaction under `transactions/`, the BEEF it is held in under `proofs/` (with the merkle path once `/arc-ingest` delivered it), the publisher policy chain under `authority/` when one is configured, the index's spend observations under `status/` and a `spec/verification.md` report under `reports/`, inventoried by path, media type, length and SHA-256 in a manifest that names the exporter's identity key as `exporter.id` and is signed by its child for the passport, derived from `EXPORTER_PRIVATE_KEY`. The archive form is this build's own: a JSON envelope `{ manifest, files: { "<path>": "<base64>" } }`, which is exactly the map `inspectEvidencePackage` in `@bsv/dpp-protocol` takes. The disclosure scope is public and the package is never a recovery backup: the restricted tiers are withheld by name, and a state whose transaction or proof could not be produced is declared absent. A package carries at most 500 states, the newest by the index's sequence, as the bounded lookup keeps the newest; older states are declared absent by outpoint and the snapshot declaration says the package is not complete for its snapshot. The cap is in the capability document as `limits.maxEvidencePackageStates`, and it is what keeps an unauthenticated GET from parsing and signing an unbounded number of transactions. It applies after every record of the passport has been read from the record store, so the database read is proportional to the passport's length even though the BEEF parsing and the signing are capped; the rows are small and indexed by passport, and the read is what `GET /history` does page by page. A second operator restores a passport by submitting the `proofs/` BEEFs, genesis first, to its own `/submit`; `test/evidenceExport.test.ts` does exactly that and then discards the first operator. Without `EXPORTER_PRIVATE_KEY` the route answers 503 `export-unavailable`. A package an earlier release signed with `EXPORT_SIGNING_KEY` names that raw key as both exporter and signer and still inspects with it as `expectedSigner`; fetching the package again from an index on this release returns it under the derived signer. A package cut at the cap names no genesis, because it does not hold one.

The complete export is `GET /evidence-export?passportId=...` (`schemas/evidence-export.schema.json`), a reference feature of this package and not part of the standard: the first request pins a snapshot and answers the first part, a package over the oldest states within it, holding at most `limits.maxEvidenceExportPartStates` states and closing earlier once their raw transactions and BEEFs exceed `limits.maxEvidenceExportPartBytes`, always with at least one; each part carries a coverage record (passport, snapshot, index, sequence range, number of states, final flag and the SHA-256 of its package manifest as signed) signed by the same derived key as the package manifest under the manifest's own preimage rule, carries that part's spend observations and the policy chain, and carries no report, because the report is the reader's to produce over the joined history; `nextCursor` stays outside the signed record and resumes the next part over the same snapshot under the same cursor rules as `GET /history` (400 `cursor-invalid`, 410 `snapshot-expired`, and a history cursor is refused here by name as an export cursor is there), and the final part ends at the snapshot's sequence with a null cursor. `joinEvidenceExport` in this package is the reader's join: first each part's coverage signature under the exporter's key and the digest binding of its package (`inspectEvidenceExportPart`), so no unsigned field establishes coverage or finality; then the same passport and snapshot, indexes with no repeat, ranges that tile with no gap or overlap, every package inspecting clean, no path repeated with different bytes, and the signed final flag on the last part; only then is the join complete, and `test/evidenceExportParts.test.ts` walks 505 connected states through two parts, joins them, restores them into a second operator and exports them again. With `EXPORT_TOKEN` set the route requires the bearer and answers 401 `export-unauthorised` without it.

For the proposed `managed-custody@3` profile, pass `{ requiredCustodyProfile: 'managed-custody@3' }` to `inspectEvidenceExportPart` or `joinEvidenceExport` when every part must select that edition. Both public export routes return HTTP 422 with `disclosure-contradiction` if the index cannot disclose the selected package safely.

### `POST /retract`

`{ "txid", "outputIndex", "reason" }`, behind the `/submit` bearer. A writer that announced a state before sending it (which `spec/writing.md` allows) may learn that the network refused the transaction; the index then holds a phantom tip that a later state cannot build on and a reader cannot order. Refused with 409 `retraction-refused` when the index holds a merkle path for the output, when the header source's operator knows the transaction, or when the output is spent (a history is never cut in the middle); 503 `chain-tracker-unavailable` when the network could not be asked. Otherwise the output leaves the engine's storage and the record store as an eviction removes it, the predecessor is unspent and the tip again, the transaction's applied mark is cleared so the same transaction is admitted if announced again, and the retraction is logged with its reason. With `CHAIN_TRACKER=scripts-only` the network cannot be asked; the answer carries `networkChecked: false` and a note saying so, and the capability document lists `retraction-network-check` as unsupported. The Engine's own eviction path is not called as a whole: it prunes the consumed lineage recursively, which on a history-retaining topic is the passport back to its genesis, so the retraction performs its first step and its predecessor repair and stops there (`src/retraction.ts` says why).

### `POST /register`

A `dpp-index-registration@1` request (`contracts/index-registration.schema.json`): the index address, the publisher key, the network, the custody profile the index declares in its capability document, a label and `requestedAt`, signed by the wallet with the BRC-42 child of the publisher key for `[1, 'dpp index registration v1']`, key identifier the index address, counterparty `anyone`, through `createSignature`; `signRegistration` in `@bsv/dpp-protocol` builds it. The index verifies the signature from the request alone, so a request signed for another index fails here, then compares the address with `PUBLIC_URL`, the network, the custody profile and its clock (ten minutes). Under `REGISTRATION=open` the operator key signs a rotation naming the key as a state publisher from now, `GET /publisher-policy` serves it and the topic managers admit under it with no restart, and the answer is `201` with `policyVersion` and the two tokens, shown once; a state timestamped before the registration completed is not admitted, so an application registers before it writes. Under `approval` the answer is `202 pending` until `dpp-index registrations approve --publisher <key>` appends the version, after which a freshly signed request collects the tokens, once. Refusals are named: `registration-malformed`, `registration-signature-invalid`, `index-url-mismatch`, `network-mismatch`, `custody-profile-mismatch`, `request-stale`, `already-registered`, `registration-refused`, `registration-revoked`, `registration-rate-limited` and `registration-unavailable`. `dpp-index registrations list|approve|refuse|revoke` are the operator's side; a version appended on the command line reaches the running index at its next registration request, `GET /publisher-policy` or restart, and `revoke` retires the key and revokes its tokens, which are refused at once.

### `POST /requestSyncResponse` and `POST /requestForeignGASPNode`

The two upstream GASP routes a synchronising peer reads, exactly as the overlay protocol defines them: the first lists the unspent outputs this node holds for the topic in `X-BSV-Topic` since the peer's checkpoint (body: the SDK's `GASPInitialRequest`), the second serves one transaction of a graph with its merkle path when this node holds one (body: `graphID`, `txid`, `outputIndex`). Both are open, like `/lookup`, and bounded like every other POST route: the request body at 8 MiB, and the first route's page at 500 outputs, the request's `limit` defaulting to that and clamped to it (`limits.maxSyncPageSize` in the capability document), because the engine's storage applies no cap of its own and an anonymous peer would otherwise receive every unspent output of a topic in one answer. A peer holding more than 500 tips is synchronised 500 per round, continuing from the checkpoint. Nothing listed by them is trusted by being listed: the peer admits what it fetches through its own topic managers.

## Testing provider shutdown

From the repository root, use the Node version in `.nvmrc` and the locked dependencies.

```sh
npm ci
npm run build
npm run test:shutdown
```

The command prints paths to two temporary JSON reports. To keep both, set `DPP_SHUTDOWN_REPORT` and `DPP_SHUTDOWN_LINKS_REPORT` to distinct new absolute file paths in an existing directory. The tests refuse to overwrite an existing report. Check the exit code for the combined result. The same assertions run under `npm test`.

The second report contains synthetic examples for all seven retired sector editions. Each includes the signed candidate and base64 BEEF packets for the original history, separate issue, update, retirement and rejected later spend. The expected signers, time windows and outpoints are test inputs. A real reader needs its own authenticated expectations. Never use these examples as evidence of inclusion or live authority.

The experimental reader in `src/profileSuccessor.ts` checks one public replacement issue. `resolveProfileSuccessor` checks a supplied candidate list. `resolveIndexedProfileSuccessor` takes a local lookup function, authenticates the first response and requires the same single signed candidate under the other exact identifier. Start from the original label. Starting from the replacement also requires its independently trusted identifier and genesis. An absent copy leaves discovery unresolved. Competing or different copies are ambiguous. Neither function contacts a resolver or establishes the replacement's latest state.

For the separate process checks across supported and historical editions, run `npm run test:shutdown:editions` after the build. See the [edition exercise](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/operator/README.md) for its inputs, isolation requirements and interpretation. This longer run includes the original baseline.

The exercise uses synthetic transactions, local wallets, a signed EPCIS repair fixture and two in-memory overlay engines. GASP uses a loopback peer. The public and authorised export routes run on temporary local ports. The original index closes before recovery and the reader blocks network requests. No transaction is broadcast. The URL resolver, issuer file store, custody backup and registry are local fixtures. Each can be withdrawn separately. These tests cannot establish availability on a public network or independence between real operators.

The `retention` section reports a signed commitment, renewal and handover for a holder archive on disk. Before acknowledging each copy, the exercise reopens all twelve classes, verifies the original history and claim, decrypts the receipts and checks the holder tier. It removes the old operator's files and measures retrieval through verification of the replacement copy. The clock for renewal deadlines is simulated. The measured interval starts with files, trust inputs and wallet keys already available. It excludes operator response and key recovery. The exercise also checks that late access to an otherwise valid replacement leaves a gap.

The `scenarios` section compares a control, five individual outages and the loss of all original services. Identifier and key lookups have only the sources available in that scenario. The separate authorised backup probe measures whether a custodian can still supply receipts. The other inputs were retained before the outage and are read offline.

| Input | What the test requires |
| --- | --- |
| Product URL | Try the original resolver, exact lookup and GS1 fallback separately. Reject ambiguous origins. A cold index has no history. |
| Wallet keys alone | Record whether the index offers a key selector. No identifier, basket or transaction is supplied. |
| Public package | Verify the exporter, inventory, raw transactions, proofs and links. Without an independent identifier the subject remains unknown. The two acceptance receipts are absent. |
| Authorised archive | Combine the public package, the expected identifier, the separate claim and anchor, the issuer attachment, receipts, encrypted tier and a decrypt-only capability. Check each binding. |
| Synchronised replica | Rebuild the original history from an exact identifier and from a bare GS1 key. Verify the anchor independently. Its digest cannot reconstruct the claim body. |
| Replacement writer | Use the archive, the wallet that received control before shutdown, synthetic change and a previously authorised publisher. Spend the same tip, admit the update and verify the extended history. The new transaction remains unconfirmed. |

`snapshotComplete` compares transaction IDs with a test-only inventory. It says nothing about later spends or undisclosed claims. Inclusion uses synthetic roots frozen before recovery. The report records those roots, the policy, the trust keys, package versions and the lockfile digest. The two transfer participants can still derive their shared decryption key. The prior holder cannot spend the new output.

`faults` covers missing, changed and conflicting evidence, including a valid prefix with and without a spend observation. `boundaries` compares the public and authorised exports at 499, 500 and 501 states. At 501 the public snapshot omits genesis. All authorised parts are needed to recover the history. No header source is supplied for this longer fixture, so inclusion remains pending.

The report also records three additional exercises.

- `custody` checks [holder delivery](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/holder-handover.md) at issuance and assisted transfer. A signed receipt can still bind to a diverted transaction. The independent destination check must refuse that lock.
- `retention` reads a separate copy of twelve classes after shutdown. The holder decrypts the receipts. Missing bytes, withheld attachments, unproved inclusion, expired status and late renewal are reported separately. The test simulates independent administration and uses a synthetic clock.
- `continuity` exercises the proposed [profile policy](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/profile-continuity.md), including transfer, retirement, a same-history upgrade and a separately issued archival successor. Its local index and test signatures demonstrate the links. They define no shared discovery service.

### Retention acknowledgement

Use `acknowledgeRetention` and `checkRetention` for an optional, local implementation of [durable publication](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/durable-publication.md). Pin a `RecoveryInventory` from the original commitments independently of the recovery service. Supply its passport identifier, exporter identity key, combined source snapshot identifier and purpose. For each required class retain a complete bundle with its member inventory and bind its byte length and SHA-256 digest. States, transactions, proofs, authority, policies, profiles and status are always required. For claims, anchors, receipts, attachments and protected data, declare any genuinely unused class as `not-applicable`. Only a reader may use `outside-disclosure`. This helper's reader scope excludes receipt bodies and protected tiers. Include commitments and safe coverage findings in the public inventory. Use a separately encrypted copy for each authorised scope.

The service first commits the copy, verifies each class and reads it back. The callback supplies these bytes and a verification status. A hash check cannot inspect the class contents or decide whether an item is required. The caller must perform those checks, enforce the disclosure policy and check for omissions. No wallet secrets belong in the inventory. The service wallet signs canonical JSON under `[1, 'dpp retention v1']` with counterparty `anyone` and the canonical inventory digest as key identifier. The receipt carries this digest, service identifier, acknowledgement, renewal and retention times in Unix milliseconds, maximum recovery time in milliseconds and a maximum loss of zero. Keep the receipt private.

On each check pin the original source, independently trusted replica identity and current service mandate. Supply the earliest valid receipt time, minimum retention horizon, maximum recovery time and an independent administrative assessment. Recheck the replica bytes. Renew before the deadline and update the trusted minimum receipt time after rotation. A positive result applies to this inventory and inspection alone. Test restoration and record the actual recovery time separately.

For renewal or service succession, retain an ordered inspection log outside both services. After verifying each signed receipt and reading back the exact bytes under the intended access grant, record the following trusted inputs.

- Pin `retentionReceiptDigest(receipt)` and the service policy used for that inspection. Use an independently approved signer and service identity for a successor. Do not learn these pins from the copy being recovered.
- Set `inspectedAt` to the time the authorised readback succeeded. Set `expiresAt` to the earliest grant expiry, mandate expiry or revocation, or required recheck. Use UTC milliseconds. Record changes to authority separately and apply them even if an existing receipt promises a longer term.
- Call `checkRetentionContinuity(receipts, inventory, checkpoints, now, read)` with the entire trusted list and access to the current replica. This helper checks chronological signatures for **one immutable inventory**. Each new inspection must succeed before the previous deadline. A successful result gives the exclusive `nextCheckBy` deadline. A late renewal may establish a current copy but cannot close an earlier gap. Start a separate series for a changed inventory.

The log is a local trust input. A digest alone cannot attest to the time of a check or prove storage independence. Overlapping commitments cannot establish uninterrupted availability.

For a shutdown drill, record `declaredAt` when loss is declared and supply the recipient's exclusive access deadline as `accessUntil`. Use the inspection log and receipts held at the time of loss. Include access recovery, retrieval and semantic verification in the timed callback.

```ts
const result = await assessRecovery(
  { inventory, receipts, checkpoints, declaredAt, accessUntil },
  async checkAccess => {
    checkAccess()
    const grant = await recoverAccess()
    checkAccess()
    return retrieveAndVerifyClasses(grant, checkAccess) // returns a ReadRetained
  },
)
```

Call `checkAccess()` before each protected operation and again after awaiting it. The caller enforces authorisation and cancels outstanding work if needed. The helper checks the signed time limit through the final digest check. A complete but late copy can show `zeroLoss: 'observed'` and `recoveryTime: 'missed'`. Record any pre-provisioned keys or trust inputs alongside the result. The measurement covers only this inventory and relies on the supplied clock.

For a single public state history, `readRetainedStateExport` checks the retained parts of `GET /evidence-export`. Before closure, pin the full passport identifier, exporter identity, snapshot ID, part and state counts, genesis and tip outpoints, profile list and publisher key or policy chain with its operator keys. Supply the expected control rules and a separately trusted header source for that network. Keep these inputs outside the replica. Save every numbered response. Bearer credentials belong outside the evidence.

```ts
const copy = await readRetainedStateExport(pins, async index => loadSavedPart(index))
const read: ReadRetained = kind => copy.read(kind) ?? readOtherVerifiedClass(kind)
const inspection = checkRetention(receipt, pinnedInventory, policy, Date.now(), read)
```

The loader returns a parsed part for each one-based index. A missing or contradictory part, mismatched raw transaction, broken spend edge, untrusted publisher or unproved state stops recovery. The reader checks each original transaction against its own proof and the source's spend observations. It returns the ordered history, declared absences and withholding, and four class bundles for retention checks. The states bundle binds signed coverage and manifests, excluding resumption cursors. Transactions, proofs and status each bind a map of original file paths to base64 bytes. All four use canonical JSON. Compare `copy.required` with the commitments pinned at publication. Never replace those commitments with digests calculated from the copy being tested.

Acquire the remaining classes from their authorised sources and verify each separately. A public state history can disclose missing acceptance receipts without supplying them. The result cannot establish other branches, later spends, undisclosed claims or control of a wallet. Run `npm test -- test/retainedStates.test.ts` in this package for local disk recovery under synthetic headers.

## Announcing with the SDK

The DPP overlay contract uses a JSON array in `X-Topics`. The SDK's generic SHIP facilitator can instead send a comma-separated list. For a DPP index you have selected, configure the SDK's HTTP hook on the publisher server.

```ts
import { HTTPSOverlayBroadcastFacilitator } from '@bsv/sdk'
import { dppSubmitClient } from '@bsv/dpp-overlay'

const httpClient = dppSubmitClient(origin, { bearer: submitToken })
const writer = new HTTPSOverlayBroadcastFacilitator(httpClient)
const result = await writer.send(origin, { topics: ['tm_dpp'], beef })
```

Supply a canonical HTTPS origin without credentials, path, query or fragment. Keep any operator token on the server and use one client per origin. Omit `bearer` for an open submission service. The client accepts distinct DPP topic names, including `tm_attestation` and the historical `tm_uora_dpp`. Confirm the target's network, advertised topics, legacy policy, issuer and publisher authority before announcing. Select only the topics relevant to the transaction.

This hook encodes the topic header. It leaves BEEF, off-chain framing and response handling to the SDK. It will not follow redirects or attach the selected credential to a different host. A successful response can contain empty admission lists. Check the returned outputs and independently confirm any earlier admission before treating a retry as successful. Inclusion, history completeness and independent retention require separate checks.

## Comparing index holdings

For a full recovery peer, synchronise `tm_dpp`, `tm_attestation` and the historical v3 `tm_uora_dpp` topic. Set `SYNC_LEGACY=1` on the pulling peer, name the source in `SYNC_PEERS` and configure approved historical anchoring keys. Historical admission remains closed with no keys. This policy preserves existing v3 records and gives no permission to issue new legacy records. Verify that the two indexes and the comparator run the same release and check deployment digests separately.

A pulling host declares `syncLegacy` in its operator profile. A disabled setting is `false`. A source that never pulls omits this option. For the replica, the comparator requires an explicit `true`, GASP from the expected source and a positive recurring interval. Operator and top-level settings must agree where both declare them. A startup-only pull can leave matching inventories while the next update goes unobserved. The comparator flags that configuration even when every stored output matches.

If a comparison shows older missing outputs, preserve the comparison reports and checkpoints first. Restart the pulling replica once with `SYNC_RESCAN=1`. Remove the setting before the next restart. The reset is durable even if the peer is offline. A large inventory can take longer to scan. Existing records, policy and admission checks are unchanged. Subsequent rounds resume incremental pulls.

This recovers graphs reachable from current outputs offered by the named source. Compare both stores again. Investigate any remaining gaps separately, including missing documents, unreachable spent history and outputs held only by the replica.

Run `dpp-index compare --env-file /private/comparison.env` from a monitoring host with authorised read access to both stores. Set the following in a private file or the process environment.

| Source | Replica | Meaning |
| --- | --- | --- |
| `PUBLIC_URL` | `REPLICA_URL` | Distinct HTTPS index base URLs. Plain HTTP is accepted on loopback for local tests |
| `MONGO_URL` | `REPLICA_MONGO_URL` | Read-only connection strings managed by the respective operators |
| `MONGO_DB` | `REPLICA_MONGO_DB` | Explicit database names. Check that each URL actually serves its paired database |

Grant read access only to `overlayOutputs`, `overlayTransactions`, `dppRecords`, `dppCounters`, `attestationAnchorsV1` and `uoraAnchors`. No service, signing or submission keys are required. The command exits with 0 for matched holdings, 2 for drift or an unavailable comparison and 1 for configuration failure.

Use a separate durable file for each ordered pair of public URLs, database seed addresses or SRV hostnames, and database names. Set `COMPARE_STATE_FILE` to an absolute path in a private directory on a local filesystem that supports hard links and atomic rename. Keep one writer per file. Give that writer no database write permissions. The file stores outpoints, prior proof availability, a hash of the pair, incident state and a checksum. Protect it and the reports. Keep an independent copy. The checksum detects damage. It cannot prevent deliberate replacement or rollback.

Older checkpoints omitted database hosts. The comparator refuses these files unchanged. Preserve the original checkpoint and reports. Verify both hosts independently and initialise a separate file. Reconcile every retained outpoint, proof and open incident against the previous baseline before switching jobs. Investigate any gap before relying on the new file.

1. Run a single comparison with `COMPARE_INITIALISE=1` and a new file path. Inspect the report against independently held inventories. The command records valid observations from either side even during drift. It cannot initialise an inventory with no usable entries.
2. Remove `COMPARE_INITIALISE` and keep the same path on subsequent runs. A missing, changed, unreadable or mismatched checkpoint needs investigation. After an interruption check for a sibling ending in `.pending`. Confirm there is no active writer and compare with retained reports before moving that sibling aside. Never promote a partial file or silently reset the inventory.
3. Set `COMPARE_INTERVAL_MS=300000` for five minutes between scans, or use a supervised scheduler with the default single scan. Route `alert` and `recovered` JSON lines to the operators. Watch for missing rounds and non-zero exits too. A recovery report can repeat after interruption. Capture of a line does not establish delivery to an operator.

For a supervised job that also checks the public inventories, set `COMPARE_RECEIPT=1` for one scan against an existing checkpoint. Leave the interval, initialisation and retraction settings off. This replaces the detailed JSON line with a private `dpp-index-comparison@1` receipt. It records the start and finish times, ordered origins, declared builds, store comparison result and losses. Each topic includes counts and SHA-256 digests of the sorted outpoint strings for both full histories and both current sets. Each string uses `txid.outputIndex`. The hash input is the UTF-8 encoding of the compact JSON array. An unavailable scan emits an alert without inventories. Exit statuses are unchanged.

Pin the receipt's `scope` independently after checking both database connections. It hashes the compact JSON array of two triples in source then replica order. Each triple contains the index base URL, the driver's SRV hostname or sorted comma-joined seed addresses, and the database name. These settings cannot prove which database a public service actually uses. Keep the receipt in a private job directory. Its checksum detects accidental changes to the preceding fields in their emitted JSON order. It is unsigned and requires a trusted local handoff. Recheck a mismatch against stable snapshots and use the detailed comparison for diagnostics.

Without a state file only successive scans in the same process share an inventory. A restart then loses the history of incidents, outpoints and previously observed paths. Each full scan compares both current and spent holdings. Both peers must advertise the topic and lookup service and hold some history for each of the three topics. This full recovery check deliberately alerts on an empty topic even at a site that has never issued that type of record.

The comparison checks local pagination bounds, reciprocal passport links, lookup selectors against scripts, transaction and output bindings, and the presence and structure of each transaction's own Merkle path. Local sequence numbers can differ. Equivalent individual and compound paths compare alike. Reports count unproved entries and identify missing, changed and invalid outpoints. An observed path disappearing from both peers still raises an alert. A path never seen by either peer is counted as unproved and can still compare equal. Check `revisionKnown` and release artefacts separately.

Restore a missing record through normal admission or rebuild a fresh index from a verified complete peer. A successful GASP round with matching tips can leave spent history missing. Repeat the comparison and retrieve the history and proofs before switching readers. For a legitimate retraction, independently confirm both operators' retraction records. Run a single scan with `COMPARE_RETRACTION` set to that exact `txid.outputIndex`, then remove the setting. This acknowledges only a previously observed unproved passport output absent from both matching, structurally consistent passport stores. It cannot remove a proved entry or either kind of anchor. Keep the report with the retraction records. The comparison never changes the indexes.

Match results describe observed copies. They cannot establish proof validity against trusted headers, complete coverage before observation, current unspent status, independent administration or registry document availability. Scans can race with ingestion. Repeat after catch-up or use quiescent copies to diagnose persistent drift. Memory and checkpoint size grow with retained history. Measure scan time and load before setting the interval.

## Running two operators locally

Two nodes on two ports under one administration, sharing one publisher policy file that names both operators. This proves the mechanism, which is what `test/federation.test.ts` does end to end: the routes, the synchronisation, admission during synchronisation, partition recovery, operator loss and policy rotation. It proves nothing about independence. The operator manifest (`packages/dpp-profiles/manifests/operator/federated-operators@1.json`) says so in as many words: two processes under one administration prove only the mechanism, and `federated-operators@1` cannot be claimed by a deployment until two organisations with separate administrations, credentials, databases and infrastructure have run the exercises and observed the same results. The capability document of a node with a two-operator policy and peers configured therefore claims the profile as a claim of support, not of independence.

Build once from the repository root and write a policy file whose scope names both operators, with the operators' identity keys at hand (the chain must verify under `verifyPolicyChain`; `examples/sign-publisher-policy.mjs` signs a genesis, and `test/policy-fixture.ts` builds a two-operator chain for the tests). A node claims `federated-operators@1` only when it synchronises with peers and the newest version of its policy names two or more operators; with a one-operator policy and peers it declares `single-operator@2`, and without peers `single-operator@1`:

```
npm run build -w @bsv/dpp-protocol -w @bsv/dpp-overlay
```

Configure a TLS reverse proxy with a publicly resolvable hostname and a trusted certificate for operator A. Forward its peer requests to port 18081. Set `OPERATOR_A_HTTPS_URL` to that HTTPS base URL in operator B’s shell. Both nodes use the header source for their configured Bitcoin network.

Start operator A in one terminal.

```
PORT=18081 SUBMIT_TOKEN=operator-a-secret \
PUBLISHER_POLICY_FILE=./publisher-policy.json \
OPERATOR_IDENTITY_KEYS='did:example:operator-a=02aa...,did:example:operator-b=03bb...' \
node packages/dpp-overlay/dist/index.js
```

Operator B, in another, synchronising from A every ten seconds:

```
PORT=18082 SUBMIT_TOKEN=operator-b-secret \
PUBLISHER_POLICY_FILE=./publisher-policy.json \
OPERATOR_IDENTITY_KEYS='did:example:operator-a=02aa...,did:example:operator-b=03bb...' \
SYNC_PEERS="${OPERATOR_A_HTTPS_URL:?set operator A public HTTPS URL}" SYNC_INTERVAL_MS=10000 \
node packages/dpp-overlay/dist/index.js
```

Announce states and anchors to A with its token (`POST http://127.0.0.1:18081/submit`), then ask both for the same passport (`POST /lookup` with `{"service":"ls_dpp","query":{"passportId":"..."}}`) and compare the transactions and merkle paths in the two answers, since the BEEF around them may differ in form; `GET /history` on each shows the same items in the same order, and `GET /capabilities` on B says `synchronisation.profile` `federated-operators@1`, `discovery` `static-peers` and the peer list, while A, with no peers, says `single-operator@1`.

What synchronises, and what does not, with the SDK as it stands (`@bsv/overlay` 2.8.2, `@bsv/gasp` 1.3.11). The engine stores a proven state as the compact atomic BEEF of that state alone, so this node answers a peer's `POST /requestForeignGASPNode` from its own storage by the transaction the peer names (the engine's own walk from the graph's root would stop at the first unhydrated input of a proven tip), and a fresh peer fetches a proven lineage state by state through the tip's inputs:

- A peer offers the unspent outputs of a topic, the tips. The whole lineage behind an unproven tip arrives through the tip's inputs, so a node that knows nothing of a passport receives every retained state, spent ones included, and admits them genesis first through the same topic managers as `/submit`; a second round admits nothing and creates no duplicate.
- On an incremental pull, the receiving index asks for every input of an unproven transaction, including a predecessor already in its topic store. The SDK needs those inputs in the temporary graph to verify the spend. The graph remains subject to the SDK's node and byte limits. If the source lacks an input, reconciliation records the missing state. A later proof can shorten the graph.
- A proof that reaches one operator after another has synchronised the state does not travel through GASP: the SDK offers outpoints and never re-fetches one the peer holds. Proofs reach each operator through its own `/arc-ingest`, which is what the operator manifest means by proof updates being ingested separately from replaying held outputs; a writer or a gateway pushes the proof to every operator it knows, and a reader of either sees `inclusion` pending until it has.
- A state can spend both the passport output and change from one parent. The receiving index replays that parent once. When funding comes from the proven change output of another passport, the host uses the reached output index to avoid requesting that other passport's history. The same topic admission and graph checks still apply.
- An offered state countersigned by a key outside the policy, or timestamped outside its key's window, is refused by the peer's own `tm_dpp` and the refusal is logged; the offering node changes what can be found, never what can be believed. A refused state is offered again on later rounds until the reconciliation leaves it behind, five rounds on, and says so; it is asked for again after about an hour of rounds, with the wait doubling each time, and refused again.

## A refused spend of the tip

When a submission spends an admitted passport output and fails admission, the topic manager rejects the transaction before overlay 2.8 marks any inputs spent. The index returns `tm_dpp=none` and the refusal reason. The tip remains available to synchronising peers and to a valid later state. Resubmitting the refused transaction runs admission again.

Older databases can contain a tip that the previous engine marked spent after a refusal. Compare the passport history and retained outputs before upgrading a live index. For an affected passport, restore its verified evidence into a fresh index and compare its history before cutover.

## Current and historical anchors

`AttestationTopicManager`, `AttestationLookupService`, `InMemoryAttestationStorage` and `MongoAttestationStorage` implement the current generic format. `buildAttestationAnchor` and `decodeAttestationAnchor` expose its writer and exact reader. The MongoDB collection is `attestationAnchorsV1`; historical indexes remain separate.

The current lookup requires an exact issuer, subject, attestationId, digest or anchoredBy selector. Optional attestationType, representation and mediaType narrow it. `limit` is 1 to 500, default 100. Results sort by txid then outputIndex; pass the final returned `{txid, outputIndex}` as `after` until an empty page. This queries a live local index and does not establish global completeness.

The current format includes representation and mediaType and commits to the complete signed representation. The historical decoder retains the original `uora-anchor-v3` digest contract. A service name or format prefix is never silently aliased between these contracts. See [the rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) and [registry contract](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/contracts/registry.yaml) for credential verification and exact-byte retrieval.

The HTTP host exposes documentation, submission, lookup, proof ingestion, the extension routes above and the two GASP routes. Peer synchronisation pulls from the peers `SYNC_PEERS` names and, with `SYNC_DISCOVERY=ship`, from the hosts that advertise its topics; with `ADVERTISE=1` the host advertises itself through SHIP and SLAP. All three are off unless set.

## Licence

[Apache License 2.0](LICENSE). Third-party dependencies and artefacts retain their own terms and notices.
