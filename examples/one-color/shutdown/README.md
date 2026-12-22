# 1Color platform shutdown and recovery

Run a private rehearsal first. Then use a separate, empty worksheet with independently operated test systems. The scripts cannot operate a remote shutdown, broadcast a transaction or certify an operator. Use disposable test identities, fictional products and an isolated test network. Keep the trial and all evidence private.

The exercise asks three questions. Can a new reader verify the same passport? Can the authorised holder open the document without an old account? Who can sign the next change? Report all three answers, including a correct refusal.

| Loss point | Last independently acknowledged copy | Expected result during loss |
| --- | --- | --- |
| `acknowledged` | Issue and hold, including the separate inspection | Recover both states, the photo, inspection and authorised document. The missing sole custodian prevents exit or transfer. |
| `pending` | The same two steps on another asset | A survivor saw a signed release after acknowledgement. Show the older copy and the newer branch separately. Mark the release uncovered. Custody remains unavailable. |
| `exited` | Issue, hold, release and completed managed exit on a third asset | Restore the holder's previously sealed receipt in an empty wallet. With live evidence and surviving authority, transfer once to a consenting buyer. The buyer opens the document and signs a hold. Rebuild all six states. |

## Build from source

Use Node 22.19 or newer with SQLite, npm, tar and loopback networking. From the workspace root run the following commands.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
export DPP_GS1_ARTEFACTS_DIR="$PWD/node_modules/.cache/dpp-gs1"
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js fetch
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js verify
npm run handover:wallet
npm run shutdown:1color
npm run test:shutdown:1color -- --out=../shutdown-rehearsal
```

The last command independently builds both kits, extracts and exercises them, replays the report and rejects inconsistent copies. Omit `--out` to discard temporary results. Append `--offline` to the test once the locked npm dependencies for both installations and the pinned GS1 files are cached.

The shutdown archive and checksum appear under `examples/one-color/shutdown/dist/`. The wallet archive, checksum and separate demonstration grant appear under `examples/one-color/wallet/dist/`. The pack commands accept `-- --out=/fresh/path`. Existing different bytes are preserved. Keep the grant separate. Never include a real grant in this exercise.

## Run the packaged rehearsal

Work in a fresh private directory outside the checkout. Authenticate both archive digests through a separate trusted channel **before** extracting or executing anything. A checksum beside an archive can change with it. Compare the demonstration grant digest separately. The expected wallet and demonstration inputs are fixed for this edition.

| Input | SHA-256 |
| --- | --- |
| `dpp-1color-wallet-1.0.0-preview.1.tgz` | `97ea2b255401aa34ef804b9150906f5c824f1f6fbcb629ac1b044a86b7dc6689` |
| `dpp-1color-wallet-1.0.0-preview.1-recipient.json` | `5afa11e96c4b2e67a7bc046ea4376856cdaf2e8b8773e00fec6091c21d31d4c5` |

```sh
umask 077
shasum -a 256 -c dpp-1color-shutdown-1.0.0-preview.1.tgz.sha256
shasum -a 256 -c dpp-1color-wallet-1.0.0-preview.1.tgz.sha256
shasum -a 256 dpp-1color-wallet-1.0.0-preview.1-recipient.json
tar -xzf dpp-1color-shutdown-1.0.0-preview.1.tgz
node package/run.mjs --wallet=dpp-1color-wallet-1.0.0-preview.1.tgz \
  --recipient=dpp-1color-wallet-1.0.0-preview.1-recipient.json --out=trial
node package/check.mjs --trial=trial --out=replayed.json
cmp trial/assessment.json replayed.json
```

Keep `package/` unchanged. The runner installs both locked dependency sets in scratch space and verifies the wallet inventory and grant. With `--offline`, set `DPP_GS1_ARTEFACTS_DIR` to an existing verified directory containing `epcis-json-schema-2.0.1.json`, `epcis-context-2.0.1.jsonld` and `query-schema-2.0.1.json`. Otherwise installation and retrieval of missing GS1 files may use the network. All simulated platform and provider requests stay on loopback.

The runner kills only its own disposable issuer and managed wallet process, removes its temporary SQLite store and stops the original passport and colour listeners. It checks the original registry, product, passport and both provider endpoints for loss. No final export is possible. It reads earlier, purpose-specific copies using a new reader process and checks signed history, proofs, inspection, evidence and access. An empty successor pulls twice from the surviving provider. After the survivor stops, the successor alone must agree with the reader and the application owner view. Finally all providers stop and the archived history must still verify with unknown freshness.

Keep `plan.json`, `observations.json` and `assessment.json` together. A successful run says `rehearsal-only`. A failed trial may leave `failure.json`. Preserve the failure and use a fresh path. Each run creates new identities, observations and timings. Replay compares the same trial. The runner removes temporary wallet stores and raw fixture material.

The roles share a machine and test keys. Header roots, inclusion, access clocks, separate administration and funding are simulated. The local receipt window uses a fictional clock with measured elapsed time. The 30 second restoration limit, 90 second rebuild limit and short local outage are rehearsal checks only. No real account, domain, operator, physical wallet or browser is tested. A single responding provider gives one observation. Settlement and global spendability remain unknown.

## Prepare a witnessed trial

Use only the authenticated shutdown kit for the worksheet. Preparing and checking a worksheet needs Node and local files. Keep the wallet archive, fixture grant and rehearsal observations out of the field installation.

1. Obtain permission for reversible isolation of **test** services. Appoint an origin operator, independently administered survivor, empty successor, independent retention operator, holder wallet team and observer. Agree how to stop, reconnect and reconcile without losing evidence. Test the wallet and the two providers separately first.
2. Record who controls storage, funding, access recovery, keys, administration and renewal. Establish independent discovery, a trusted header source, issuer and inspection authority, permitted successor and surviving publisher in advance. Record identities, builds, clock uncertainty, service costs, retention horizon, loss objective and deadlines. A second endpoint sharing the original control plane cannot establish independence.
3. Prepare three distinct histories as above. Keep original identifiers, proof roots, schema versions, policy, trust anchors and role-specific inventories outside the platform. Read back required bytes from independent storage and prove authorised retrieval **before** it signs each acknowledgement. Preserve both receipts and a rollback-protected inspection log. Include the independent claim even when anchoring it leaves the token unchanged. Arrange the holder's recovery path before exit. Never take an emergency export.
4. Copy the two example files outside `package/`. Fill `declarations.json` with lowercase SHA-256 digests of the exact agreed records. Use separate signed records per party and subject. Keep the bytes, signatures, identities and all sensitive material in access-controlled custody. Record only digests, statuses and UTC timestamps with milliseconds such as `2026-12-21T09:30:00.000Z` in the forms. Avoid secrets, addresses, links, personal data and low-entropy identifiers.

```sh
cp package/declarations.example.json declarations.json
cp package/limits.example.json limits.json
```

| Declaration | What to bind before isolation |
| --- | --- |
| `provenance` | Six separate role declarations, scope and costs, trust and headers, clock and access arrangements and the digest of the prior rehearsal assessment file. |
| `asset` and `tip` | SHA-256 of the exact UTF-8 canonical asset identifier and of the acknowledged state outpoint (`txid:0` here), without a line ending. Use this same outpoint convention throughout. |
| `readerReceipt`, `holderReceipt` and `inventory` | Digests of the two signed receipt files and one agreed record binding both purpose-specific inventories, exclusions and evidence digests. |
| `acknowledgedAt` and `recheckBy` | Later of the two effective acknowledgements and earliest exclusive deadline for renewal, retention, inspection, access, grant or mandate. Verify the inspection chain independently. |

Agree limits in milliseconds. The example allows 24 hours each for restoration and rebuild and requires at least ten minutes of isolation. The restoration ceiling is 24 hours. The checker bounds the other two settings at seven days. Choose a feasible window inside all applicable mandates. No loss of acknowledged immutable evidence is allowed.

```sh
node package/prepare.mjs --declarations=declarations.json --limits=limits.json --out=field
node package/check.mjs --trial=field --out=before-isolation.json
```

The second command must return exit code 2 with an incomplete worksheet. Authenticate and independently retain the full trial identifier, exact plan bytes and kit digest with all parties before the first loss. A new plan gets a fresh nonce. A digest alone authenticates neither people nor events.

## Conduct each outage

Use the matching section of `field/witness.json`. Keep the plan immutable. Have the observer collect signed, trial-bound records independently of the platform. Record the actual times even when a deadline is missed.

1. For `pending` alone, release the hold **after** acknowledgement, record `pendingAt` and confirm that the survivor saw the change while a new storage receipt is outstanding. Declare loss at `declaredAt`. Start both recovery clocks immediately.
2. Isolate the application, domain, login, database, registry, issuer, custodian, key service, passport index, colour index, file host and caches. Probe from the recovering parties' networks. Check for alternate origins, sessions and silent fallbacks. Mark `isolatedAt` only once all are unavailable. Repeat probes throughout. Keep the origin isolated until `endAt`.
3. Start with a fresh reader. Locate the passport independently and verify identifier, ordered signed history, policy, schemas, status, native admission, colour lineage, live output, trusted proofs, image, inspection source and separate anchor. Record `readerAt` at verified recovery of all ten public classes. Keep receipts and protected bytes private. Record the retained `archiveTip` and independently observed `liveTip` before further changes. Report every uncovered state separately. Never infer current ownership from a cold copy.
4. From a fresh holder installation, recover all twelve classes and exercise actual authorised decryption without the lost login or key service. Record `holderAt` after successful verification and access. Fill `recovered` from the actual recovered identifiers, receipts and inventory. Compare those digests with the pre-loss commitments. On isolated copies withhold each required class, change the product photo, omit the optional image and the claim separately, and test wrong, expired and withdrawn access. Missing optional material stays unavailable. Missing promised material suspends the affected claim.
5. Before exit, demonstrate that an unavailable sole custodian prevents signing. Do not reissue or substitute a key. After exit, check independent signing authority, receipt, live evidence and recipient acceptance. A stale or conflicting peer must stop progress until reconciled. Record `controlAt` on verified wallet control, `transferAt` on the accepted transfer and `buyerActionAt` on the buyer's signed next action. Record both new outpoint digests. Exercise a lost answer and reconcile the original transaction without a second signature or credit. Refuse the old holder and superseded backup.
6. Authenticate a blank successor and show both empty indexes. Synchronise twice, verify attachments and access independently, then obtain a fresh storage acknowledgement after overlapping readback. Remove the survivor from the recovery path. Recheck the successor alone against the web view, independent reader and wallet. Record `successorTip`, `rebuiltAt` and the final isolation probe. Test a cold read with all providers unavailable. Preserve the signed evidence before controlled reconnection. Reconcile any uncovered updates and retire superseded access only after successful recovery.
7. Put the six distinct role log digests for this outage in `traces`. Use `observed` only when the expected behaviour was witnessed, including expected refusals. Use `failed` for contrary results, `blocked` for an impediment, `unsupported` for an unavailable capability and `pending` or `null` for missing observations. Never copy rehearsal results into a witness.

Stop on a live original dependency, unexpected access, ambiguous control, missing required evidence, disagreement or expired authority. Preserve logs, suspend the affected claim and notify the responsible test operators through the agreed channel. Do not sign through a gap. Record failures before repairing the test environment. Rehearse deliberate faults on separate copies and verify safe recovery before continuing. A later receipt cannot repair an earlier gap.

```sh
node package/check.mjs --trial=field --out=field-assessment.json
```

Exit code 1 means invalid input or a failed command. Code 2 accompanies `failed`, `blocked` or `incomplete`. A complete, internally consistent worksheet returns 0 with `awaiting-independent-review`. Compare the plan identifier with the independently retained value and verify signatures, raw evidence, clocks, access, costs and administrative separation manually. The checker evaluates the supplied commitments and observations only. It cannot establish their truth or authorise a portability claim.
