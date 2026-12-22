# Two-provider interoperability exercise

Test whether two operators can recover the same 1Color passport and evidence after either site goes offline. Use two separate administrations and a third, read-only observer. Keep the exercise private. Use disposable test environments, fictional data and synthetic headers. Never broadcast a packet, fund these identities or supply real keys or documents.

There are two parts to a field trial.

1. Run the 44 checkpoints below using the fixed signed example. This isolates provider behaviour from changes in wallet implementations. A and B can run the same code. The supplied services have independent, volatile stores. They have no signing keys.
2. Run the witnessed wallet, infrastructure and correction checks below with fresh test data. Leave missing results open. The packaged exchange cannot establish independent administration, native wallet control, real header provenance, durable recovery or settlement.

## Build or rehearse from source

Use Node.js 22.19 or later, npm, tar and IPv4 loopback. From a fresh source export with the original lockfile, run the following commands.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
export DPP_GS1_ARTEFACTS_DIR="$PWD/node_modules/.cache/dpp-gs1"
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js fetch
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js verify
npm run providers:1color
npm run test:providers -- --offline --out="$PWD/../provider-rehearsal"
```

Use a fresh private location for results, preferably outside the checkout. Omit `--offline` if the separate npm installs need registry access. The assembler writes private archives and SHA-256 sidecars under `examples/one-color/providers/dist/`. To keep an earlier build, use `npm run providers:1color -- --out=/new/directory`.

The rehearsal builds and installs fresh archives. One driver operates both sites locally, checks adverse results against disposable log copies and then removes the services. Expect `unexpected-spend` diagnostics for the ordinary spend. The final assessment must remain `incomplete` with 56 pending entries. Only the plan, three logs, worksheet and assessment are retained with `--out`. Keep them private.

## Install the two roles

Agree the exact archive digests over a separately authenticated channel **before extraction**. A checksum supplied with a modified archive could also be modified. Each operator gets only the operator archive. The observer gets only the observer archive and the two pinned GS1 inputs. Keep the control checkout and the observer's copy of the signed history away from the services.

Start in a fresh private directory on each machine. Select `role=observer` on the observer and `role=operator` on each operator machine. Compare the first digest with the agreed one before continuing.

```sh
umask 077
role=operator
archive="dpp-1color-$role-1.0.0-preview.1.tgz"
shasum -a 256 "$archive"
shasum -a 256 -c "$archive.sha256"
tar -xzf "$archive"
node package/setup.mjs --out="$role" --offline
```

The installer checks the extracted inventory, creates a separate working copy and runs the locked install with lifecycle scripts disabled. Keep the extracted package unchanged. Neither installation requires the repository. The file custodian at each site needs only the verified `operator/files.mjs`, Node.js and a private directory for the public test files.

On the observer, set `DPP_GS1_ARTEFACTS_DIR` to the absolute directory containing the following GS1 EPCIS 2.0.1 artefacts. Obtain these separately. The reader checks their bytes before the trial.

| Local filename | GS1 file under `https://ref.gs1.org/standards/epcis/2.0.1/` | SHA-256 |
| --- | --- | --- |
| `epcis-json-schema-2.0.1.json` | `epcis-json-schema.json` | `0f46ff694efffd8d8ce840a33dfde84228add11b516b8b258f3200740ae210af` |
| `epcis-context-2.0.1.jsonld` | `epcis-context.jsonld` | `5056c65f991425b1d3a35e35edf4f7d0c7ff56cf688c2912b930f93494713737` |

## Agree the field trial before writing

- Name each responsible operator and the independent observer privately. Establish separate administrative control, machines, stores, credentials, backups, discovery, header sources and file custody. Disclose shared dependencies, including SDKs, software, networking and upstream services. Agree coverage of both enrolled assets, retention of spent history, authorised inspection key, publisher and edition policy, recovery procedure and evidence deletion dates.
- Authenticate each declaration. Copy `observer/declarations.example.json` to `declarations.json`. For each site enter the lowercase SHA-256 digest of each corresponding provenance record. Use separate records for each control. For `build` use the digest of the actual software artefact. For `policy` use the digest of the site's coverage and acceptance rules. These two may match across sites. Record common code or forks explicitly. Different hashes alone cannot establish independent implementations. Keep the originals in separate access-controlled custody. Never enter credentials, hashes of passwords, hostnames, user identities or private evidence in this form.
- Copy `observer/policy.example.json` to `policy.json`. Agree the six limits in whole milliseconds. The example proposes 60 seconds to agree, at least 10 minutes for **each** outage, 5 minutes for each recovery and each blank rebuild, 30 minutes of joint observation, pulls every 10 seconds and at most 1 second of clock error per machine. Verify clocks before, during and after the exercise. Use at most 1,000 intervals including the clock allowance. The short rehearsal settings are for local tests only.

```sh
node observer/prepare.mjs --field --declarations=declarations.json --policy=policy.json --out=trial
```

For a practice run only, use `node observer/prepare.mjs --out=trial` instead. Preparation checks the signed branch, both inventories, inspection, proofs and images. A fresh trial binds a random nonce, mode, two declaration commitments in field mode, fixture digest, exact schedule and agreed limits. Compare the **full** `trial` value in `trial/plan.json` out of band. Copy just that plan to each operator as `plan.json`. Keep `sequence.json`, `witness.json`, the inboxes and the observer installation private.

## Connect three consoles

On A and B respectively run one command. On the observer run the third. Keep the processes open.

```sh
node operator/operator.mjs --site=A --plan=plan.json --out=A-local
node operator/operator.mjs --site=B --plan=plan.json --out=B-local
node observer/observe.mjs --trial=trial
```

Each site records two local ports in `A-local/open.json` or `B-local/open.json`. Its separate file custodian creates an empty `evidence` directory, copies `NOTICE` from `trial/public/` and runs `node files.mjs --root=evidence`. Record the printed port. Stage the three public directories only when instructed below. Never serve the parent trial, an operator directory, log, grant, acceptance or secret. The public inventories include history prefixes. Do not use them to populate the stores.

Use site-controlled authenticated connections with verified peer identity. Expose only read operations through local forwards to each remote site's read gateway. Permit GET on `/capabilities`, `/history` and `/one-color/history` with their queries, POST on `/lookup`, `/requestSyncResponse` and `/requestForeignGASPNode`, and GET on the separate public evidence service. Block forwarding to `/submit`, `/arc-ingest` and any administration routes. Keep TLS checks enabled on remote connections. No redirects, caches, shared ingress credentials, alternate sites or fallback to the original application. The kit listens only on `127.0.0.1` and supplies no remote access. Verify the remote identity and access rules independently.

Each operator writes `peer.json` inside its local output directory, using the two local forwarding ports for the **other** site. For example, A's file could contain the following.

```json
{ "passport": 24101, "colour": 24102 }
```

The observer writes `trial/routes.json` with six distinct local forwarding ports. Use the actual numbers from this machine. The route files accept only integers from 1024 to 65535. Do not put URLs or tokens in them.

```json
{
  "A": { "passport": 25101, "colour": 25102, "files": 25103 },
  "B": { "passport": 25201, "colour": 25202, "files": 25203 }
}
```

## Run the ordered checkpoints

The observer coordinates one ID at a time, reading left to right in each row. For every ID, the named operator enters **only that ID** and waits for `OK`. Complete any file or route change, then enter that same ID in the observer console and wait for `OK` before proceeding. For observer-only rows skip the operator. At `steady` start all three together and wait for all three to finish. The observer compares both sites after every step. `trial/sequence.json` gives the expected prefixes and proof states.

For a **packet** ID send only `trial/inbox/SITE/ID.json` to the designated operator's `SITE-local/inbox/ID.json` over the agreed private channel just before the action. Preserve the bytes. Each read or pull uses the peer directly. Never deliver a packet to both sites.

| ID in order | Console | Action and expected result |
| --- | --- | --- |
| `empty` | Observer | Verify both empty stores and their declared coverage. |
| `issue` | A | Packet. The managed item appears only at A. |
| `copy-issue` | B | Pull the issuance. |
| `hold` | A | Packet. Only A has the restriction. |
| `copy-hold` | B | Pull the restricted state. |
| `claim` | B | Packet. Stage `inspection/` at B. Verify the independent inspection anchor and files. |
| `copy-claim` | A | Pull the anchor. Stage `inspection/` at A. |
| `release` | A | Packet. Clear the restriction. |
| `copy-release` | B | Pull the third state. |
| `exit` | A | Packet. Stage `exit/` at A. Check the move from managed custody. |
| `retry-exit` | A | Reuse `exit.json` unchanged. The number of states stays at four. |
| `copy-exit` | B | Pull state four. Stage `exit/` at B. |
| `scope-a` then `scope-b` | A then B | Temporary narrower enrolments must refuse both peer scopes. |
| `lose-a` | A | Stop A, its files and the original platform. B alone retains state four. |
| `transfer` | B | Packet. The onward transfer has a proved parent and a pending new path. |
| `passport-proof` then `colour-proof` | B | One packet each. Check disagreement first, then stage `onward/` at B after the second packet. |
| `buyer-hold` | B | Packet. The new holder has acted while A is offline. |
| `return-a` | A | After the minimum outage, bring back the stale store and files. A still has four states. |
| `interrupt` | A | Pull the passport only. Stage `onward/` at A. Expect six passport states and four colour entries. |
| `recover-a` | A | Complete the pull. Both sites must agree at six. |
| `lose-b` | B | Stop B and its files. |
| `buyer-release` | A | Packet. Release through A alone. |
| `return-b` then `recover-b` | B | After the minimum outage restore B at six, then pull to seven. |
| `alternate-b` then `copy-b` | B then A | Packet to B only. A pulls the new hold. |
| `alternate-a` then `copy-a` | A then B | Packet to A only. B pulls the release. |
| `steady` | Both and observer | Repeat pulls and complete reads on the agreed cadence. No extra credit or repair. |
| `withdraw-root` | Observer | Remove the transfer root from a separate reader view. Both returned proofs must fail that check. Restore normal verification. |
| `second-issue` then `copy-second` | B then A | Packet to B only. A pulls a second independent item. |
| `outside` then `copy-outside` | A then B | Packet to A only. B pulls the ordinary spend. Keep the issue as the last DPP record with no DPP successor. Check the original admission and its proof. Native spendability must be empty. |
| `stop-a`, `blank-a`, `rebuild-a`, `repeat-a` | A | Stop, start with empty indexes, pull from B, then pull again with zero additions. |
| `stop-b`, `blank-b`, `rebuild-b`, `repeat-b` | B | Repeat using A as the sole surviving source. |

For each shutdown keep the old route entries. Stop the real services and the corresponding file listener. Verify that all three connections close. HTTP errors, redirects and unexplained timeouts cannot demonstrate an outage. Keep independent continuous outage records. Wait at least `outageMs + 2 × clockErrorMs` after the observer confirms `lose-a` or `lose-b` before starting its return. For A include the original application, account service, database, registry and file host in the outage.

On each `return-*` or `blank-*` restart the file host on the retained public files. Read the new ports from the operator's `return-a.json`, `blank-a.json` or B equivalent. Rebind authenticated forwards and refresh the other site's `peer.json` and the observer's affected route before observation. A blank start recreates only the disposable stores. Do not delete durable data or backups. A pull must never use the inbox, file host or an administrative copy as a recovery source.

## Record the result

After the final observation enter `finish` at all three consoles. Close temporary forwards and stop the file servers. Authenticate the two operator logs separately. Copy `A-local/A.json` and `B-local/B.json` to `trial/A.json` and `trial/B.json`. Keep `trial/observer.json` and the per-step records. Record the three independent trace bundle digests in `witness.json` as `A.trace`, `B.trace` and `observerTrace`. Each signed trace bundle should identify the full trial, site, trusted time source, software versions, input and log digests, route provenance, failure evidence and any repeat runs. Verify these records outside the checker.

```sh
node observer/check.mjs --trial=trial --out=assessment.json
```

Use a fresh output name for each assessment. Exit 1 means invalid or incomplete logs or a failed observation. Exit 2 means outstanding evidence, a blocked check or a failed criterion. Exit 0 means all recorded checks matched. Even then the result is `rehearsal-only` or `awaiting-independent-review`. The checker validates consistency. It cannot authenticate witnesses or certify interoperability.

The checker compares signed history projections, predecessors, the inspection anchor, path heights, admission, current membership, public inventories and the second asset against the schedule. The live reader also verifies transaction bytes, paths, claims and files. Report data measures the trial's own observations. Native spend control and application policy are separate checks. Global spendability and settlement remain unknown.

- Agreement runs from the original operator's action start through both independent reads, including coordination time. The report adds twice the clock error for upper bounds and subtracts it for minimum outage and shared observation. Recovery and blank rebuild include restart and routing time. The proof interval covers the two delayed deliveries following the pending observation.
- All three participants sample for the agreed observation period plus a clock allowance, rounded up to a full interval. The assessor checks overlap, sample count and maximum start gap. This period checks stable data. Record sustained alternating **fresh** writes separately.
- On an error stop all participants with `quit`, retain partial logs and any `failure.json`, record the failed ID, affected site, actual result, impact and cause, and use a new trial after repair. Preserve earlier evidence and link attempts privately. Never splice trials or edit measured times.

## What still needs a witness

Use `pending`, `observed`, `blocked`, `unsupported` or `failed` for every named check in `witness.json`. Link each decision to the corresponding evidence in a separate private record. Count a check as observed only when the expected outcome was demonstrated.

1. Verify administrative separation, actual discovery and tracing, authenticated writes, independent header sources, backup and restore, coverage, retention, costs and absence of duplicate application deliveries. Check both per-asset services as well as the shared DPP and attestation services. Record software lineage separately from deployment count.
2. On a fresh disposable history, use independent BRC-100 wallets and an authorised publisher. Verify managed exit, destination, receipt and previous spend. With A and the platform offline, restore to an empty installation. Retrieve the correct image, check substitution and loss, open a permitted document and deny both public and unauthorised access.
3. Initiate a transfer from the holder wallet through B alone. Verify the recipient's empty-cache recovery and next action, refusal for the former holder, and automatic web and overlay catch-up when A returns. Repeat with B offline. Compare complete histories, proofs, current outputs and wallet balances after each action. Keep signatures and secrets off the worksheets.
4. Alternate fresh writes through the observation window. Record peak lag and failures. Exercise an authorised withdrawal of invalidated data, rejected unauthorised correction, incompatible policies, external consumption and a valid independent continuation. Preserve disagreement until justified resolution. The local missing-root test cannot prove provider withdrawal. Record unsupported operations and unresolved divergence explicitly.

Only share redacted results after separate approval. Retain originals according to the agreed policy. Never publish trial directories, archives, endpoint maps or private evidence.
