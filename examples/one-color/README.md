# 1Color implementation handover

Use this kit to reproduce a reference run or compare an independently written reader. Start with the five signed records for BIKE-01. Keep the BIKE-03 replacement, BIKE-12 inspection and fictional rice lots separate. All names, permissions, header roots and network answers are examples. Never send funds to these outputs or use the demonstration identities for real data.

## Run from the archive

Use Node 22.19 or newer, npm and a host that allows temporary files, SQLite and HTTP on IPv4 loopback. The reference run used macOS. No checkout, Git history, account, wallet service, API key or blockchain connection is required.

Obtain the archive digest through a trusted channel. Compare it with the SHA-256 of the archive before extraction. A checksum supplied alongside an archive detects copying errors but cannot establish who made it. Extract into a new directory.

```sh
tar -xzf dpp-1color-handover-1.0.0-preview.1.tgz
node package/run.mjs --out=public-results
```

**Expect 56 matching reports.** The runner checks the file inventory and pinned results, installs dependencies in an empty temporary directory with install scripts disabled, verifies the GS1 files, runs the examples and removes the temporary installation. Its exit status is non-zero on a mismatch. Omit `--out` to discard results. Each output directory must be new and outside `package/`. Leave the extracted tree unchanged.

For the **complete 60-report exercise**, put the matching synthetic encrypted grant beside the archive. Use this single command in place of the public run.

```sh
node package/run.mjs --recipient=dpp-1color-handover-1.0.0-preview.1-recipient.json --out=recipient-results
```

The first run needs public npm downloads and three GS1 EPCIS 2.0.1 files from `ref.gs1.org`, unless cached. GS1 supplies these files under its own terms. The credentials CLI checks length and digest. It uses `DPP_GS1_ARTEFACTS_DIR`, otherwise `$XDG_CACHE_HOME/dpp/gs1` or `~/.cache/dpp/gs1`. Add `--offline` to require populated npm and GS1 caches. Missing or changed cache entries must be resolved before interpreting inspection results.

SQLite may emit an experimental feature warning. The colour host reports three empty admissions on retirement of A, B and M. The exercise checks each exact consumption in the colour history, the previously admitted unit, absence from the current set and the corresponding terminal DPP receipt. A warning or empty result alone proves none of these.

## Implement independently

1. Read the verification rules in `RULES.md`, including exact bytes, version selection, subject, authority, funding and evidence requirements. The installation examples there are for the reader by itself. Use the commands above for the whole kit. See `contracts/one-color/overlay.yaml` and its base contract for provider operations.
2. Read `expected.json` for case identifiers, expected decisions, report schema names and reference file digests. `schemas/<name>.schema.json` uses JSON Schema 2020-12. Register the inspection and allocation report schemas by their identifiers before resolving the handover and replay references. Historical case reports and their original policies live in `fixtures/evidence-v1.json` and `fixtures/evidence-v2.json`.
3. Implement from the rules, signed inputs and separate expectations. The input recipes below correspond to `exercise.mjs` and `recovery.mjs`. Write one JSON file per case named `<id>.json`. Compare after producing your own results. Record unavailable capabilities separately. A partial set fails the full comparison.
4. Compare from the directory containing `package/`. This uses Node built-ins only. Object member order and whitespace may differ. Ordered arrays, values, field presence and case membership must agree. It prints failing case names without printing evidence.

```sh
node package/compare.mjs other-public-results
node package/compare.mjs --recipient other-recipient-results
```

Keep the observed reports apart from `reports/`, which contains reference output only. Record your implementation and revision, operator, environment, archive digest, input sources and run commands. For each case record the result, any difference or unavailable dependency, what was simulated and how to repeat the check. Record independent administration separately from independent software. A matching replay with these packages establishes local reproducibility only.

## Inputs and decisions

Paths in this table start under `example/` unless otherwise indicated. Each negative case starts again from the original inputs. Never combine alternative spends into a linear history.

| Cases | Reproduction and expected distinction |
| --- | --- |
| `historical-v1` and `historical-v2` | Use the base reader, explicit record version and matching `fixtures/chain-v*.json` and `fixtures/evidence-v*.json`. Check each declared policy and observer, preserving the declared skip. Each chain has pending inclusion. The summaries list the 20 matched cases for each version. |
| `bicycle` and `bicycle-public` | Use `transactions.json` with `trust.json`. Supply `acceptance.json` under `bike-3`, then omit it. Issue, hold, release, transfer and retirement remain visible. Undisclosed acceptance leaves continuity incomplete. |
| `brc-162` and `branch-*` | Decode BIKE-01 outputs 0, 1, 0 and 1 as one deployment and three value outputs. Output 1 of the last transaction is a receipt. Replace the hold after issuance with each signed value from `branches.json` and `fixtures/signed-alternatives.json`. For `accidentalBurn` keep the first four records. Decode each alternative with the native codec before judging the passport. The valid token-only spend lacks a passport record. Test malformed payload, additional units, authority, altered subject, publisher, actor, privacy, format and edition independently. |
| `wrong-origin`, `trailing-byte`, `post-retirement` | Substitute 64 zeroes followed by `_0` for the expected asset, append the byte `00` to the issuance alone, or repeat the final signed transaction after retirement. |
| General histories | Read each of `correction`, `findings`, `direct`, `managed`, `delegated`, `exceptional-transfer`, `funded` and `model` from its own JSON file. Include its separate trust, decisions, delegation evidence and funding parents where present. On separate runs omit the managed initial holder, recovery authority, delegation evidence or funded parents. An exceptional transfer preserves both existing holds. |
| Replacement | Use `replacement-trust.json` and `replacement-evidence.json`. Resolve the closure forward to the new genesis and that genesis back to the reserved source record. Omit the closure or approval separately. For `replacement-fork` review both the original and a branch replacing the closure with `fixtures/replacement-spend.json`. The competing signed spend blocks the replacement even though the spend itself lacks a valid passport output. |
| External edition | Read `lot.json` under `lot-approval.json` and `lot/profiles/`. Omit the mass schema, retire the approval or append one space to the schema independently. The fictional edition is a test policy. |
| Components and mass | Use `allocation/assembly.json` and the `sequence`, `combined` and `partial` views under `allocation/`. Trust the supplied pins and separately approved edition 2. Starting at A or X1 gives the same sequence. The complete process accounts for 2,700 kg available and 300 kg lost. Partial allocation leaves 400 kg on A. |
| Interrupted allocation | From the sequence omit M's closure, X2, D and the last receipt. Withhold the total. For imbalance increase the second plan's loss by 1,000 g. For conflict append A's history without its last transaction as a second observation. |
| Inspection | Use `delivery/expectations.json` independently of `delivery/public/`. Verify the source, claim, observer appointment, anchor and proof against the held BIKE-12 state. Target the later release instead, omit the claim, observer or headers separately, then reject the anchor root. The same subject and a valid signature cannot establish a different state. A conformant claim leaves the hold intact. |
| Portable evidence | Read the retained copy at its supplied cutoff and verification time. Remove `images/product-v1.webp` or replace its bytes with `images/promotion.webp`. Missing and changed files produce different findings. The public copy verifies four records and the inspection. The transfer decision and private access remain unresolved. |
| `recipient-*` | Supply the matching encrypted grant, the funded example's signed decision and the synthetic recipient wallet. Allow and deny access separately. Omit the promotional image, then also omit the claim. Only a complete handover returns the note and close-up. Neither enters the reports. |

## Interrupt and recover

`recovery.mjs` uses the packaged writer and independent DPP and per-asset HTTP interfaces. The signed rice transactions are prerecorded wallet results. `fixtures/synthetic-proofs.json` contains funding parents and Merkle paths. `fixtures/synthetic-headers.json` supplies the independent test roots. The clock and network are simulated. No transaction goes to a broadcaster.

1. Repeat delivery of A’s original signed issuance to the DPP and colour services. Each history must contain exactly one record. Reserve both merge closures. Restart the SQLite writer after A closes. Reconcile only B.
2. Restart after X1 reaches the colour provider. Drop the DPP reply after acceptance, reopen the journal and query for the exact signed record. X1 has one passport submission. Disagreement, an incomplete split or stale observations withhold credit.
3. Issue X2 and D, retain the receipt and close M. Verify 12 distinct wallet results and 12 simulated sends. Supply four late proofs. Both secondary indexes apply four and then zero when repeated.
4. Stop the primary pair. The writer must observe an outage. Rebuild two empty stores from the surviving pair through the respective public interfaces. Compare all 12 transactions across six assets, direct proof heights, admitted records and spendable outputs. Only X1, X2 and D retain a live unit.
5. Withdraw the synthetic header root for X1. The writer must withdraw inclusion, block further use and require reconciliation. The preceding recovery remains a historical observation.

## Trust and limits

The caller chooses the expected identity, issuer, publisher, destinations, profile approval, observer authority, exporter, evidence keeper and header source. These fixtures provide the choices separately for reproduction. Their presence in the same kit cannot establish real-world authority. A recipient needs independent sources for a real deployment. Signed bytes prove only what the selected rules and evidence support.

The demonstration wallet uses a published test identity. Permission answers are local stand-ins. Keep the synthetic grant outside the public archive. Never supply production credentials. The exercise has no live discovery, settlement, independent miners or independently administered operators. Network settlement and current real-world spendability remain unknown. A surviving provider, the journal and retained approvals are assumed. Losing all copies or rolling them all back together remains outside this exercise.

## Rebuild from source

In the repository root run `npm ci --ignore-scripts`, `npm run build` and `npm run handover:1color`. Generated archives, a checksum and the separate synthetic grant go to `examples/one-color/dist/`. Use `npm run handover:1color -- --offline` with populated caches. The builder checks the two local packages against the lock and compares the results with the reviewed catalogue before packing. A changed dependency, example or decision needs review before updating those pins. See `RELEASE-NOTES.md` for exact versions.
