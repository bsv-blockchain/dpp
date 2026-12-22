# 1Color interoperability exercise

This is a second implementation of the disposable 1Color reader and an HTTP client for the preview providers. It checks the first handover, including decisions to refuse or withhold a result. It uses fictional data, synthetic headers, fixed trust settings and test wallets. Never send funds or real evidence to this exercise.

The reader implements the token prefix, passport rules, signatures, fee checks, profile policy, relationships, inspection, handover and recovery decisions here. It shares the BSV SDK, strict DAG-CBOR codec and JSON Schema tooling with the reference. The native codec comparison uses the upstream OneColor template separately. See [interpretation notes](INTERPRETATION.md) for information that the first handover left implicit.

The [independent holder wallet](wallet/README.md) builds on this reader in a separate installation. One exchange checks managed exit, evidence, onward transfer and recovery. The [edition and custody checks](wallet/README.md#edition-and-custody-checks) cover all eight General item editions, including restricted transfers, ordinary fee payments and operator key loss. The [model, lot and succession checks](wallet/README.md#models-lots-and-succession) cover funded deployment, replacement, component changes and interrupted allocation across multiple passports. The [inspection and evidence exercise](wallet/README.md#inspection-claims-and-portable-evidence) signs an observation, exports an inspected transfer and recovers a restricted document after both providers stop.

The [local capacity exercise](../../examples/one-color/volume/README.md) runs signed General histories through repeated groups of up to 64 assets. It checks the current colour provider's retirement and duplicate responses before and after recovery. The reader checks the replacement services after the original pair stops. A separate SQLite workload measures routing for synthetic identifiers.

Rebuilding the original handover, wallet and operator kits from source requires Git to [restore the reviewed files](../../examples/one-color/preview-1/provider.mjs) in a temporary directory. The preview.1 archives preserve their original behaviour. Run the [partition tests](../../packages/dpp-overlay/experimental/oneColor/README.md#recover-a-submission-after-a-partition) from the current checkout for the updated writer.

The [two-provider exercise](../../examples/one-color/providers/README.md) packages the independent reader as a separate observer. It compares both sites directly during alternating writes, outages, delayed proofs, interrupted synchronisation, external consumption and empty-store recovery.

The [platform shutdown rehearsal](../../examples/one-color/shutdown/README.md) checks what a fresh reader and a holder can recover from a pre-existing copy when the issuer platform and its first provider disappear together. It includes a separate worksheet for independent operators.

The [rice pilot exercise](../../examples/one-color/rice/README.md) compares an authorised pack handover with a separate interrupted lot allocation. An unissued child has a reserved funding outpoint and an empty asset ID. Only issued assets participate in the asset uniqueness check. Matching signed plans and results received twice are counted once. The original wallet and provider preview archives retain their [frozen allocation reader](../../examples/one-color/preview-1/allocation.mjs.txt) for reproducibility. The rice kit installs the current reader alongside it.

## Reproduce

Use Node 22.19 or later, npm, tar and a writable temporary directory. The checks need loopback HTTP. The first installation also needs the npm registry and the pinned GS1 files. From the workspace root, build the reviewed test archive and run the public comparison.

```sh
npm ci --ignore-scripts
npm run build
npm run handover:1color
results="$(mktemp -d)"
npm run interop:1color -- --out="$results/public"
```

To include the separate synthetic grant, use a new result directory. Once the npm and GS1 caches have been populated, both modes work offline.

```sh
npm run interop:1color -- --offline \
  --recipient=examples/one-color/dist/dpp-1color-handover-1.0.0-preview.1-recipient.json \
  --out="$results/recipient"
```

For a separate installation, copy this directory without generated output. Run `node run.mjs --archive=/path/to/dpp-1color-handover-1.0.0-preview.1.tgz` there. The same optional arguments work. Omit `--out` to discard reports. Each output directory must be new and its parent must exist. The launcher checks the archive and optional grant against pinned SHA-256 values before extracting anything. A changed archive requires a new comparison and an explicit review of the fixture pins.

## What runs

1. The launcher installs this directory's own lock and the packaged reference services in separate temporary directories with lifecycle scripts disabled. It obtains and verifies the GS1 files with the packaged credentials CLI. Use `DPP_GS1_ARTEFACTS_DIR` for an existing directory.
2. The reader receives fixture bytes, trust inputs, pinned GS1 definitions and the two public HTTP contracts. Its installation contains no DPP package or adapter. It runs additional refusal checks and writes its reports before comparison. The reference processes receive configuration and an allocation profile. Signed history reaches them by HTTP. This is separation of dependencies and inputs on one machine, with no claim of sandboxing or independent administration.
3. Two provider processes each serve a DPP index and a per-asset colour index. The reader checks the public APIs, including historical outpoints, BEEF verification, admission and current membership. It sends the claim anchor from B to A and the first lot issue and update from A to B. It alternates ten submissions while both processes are up, then stops B for the last issue and A for the final closure. Each survivor takes delivery of the original signed bytes before the replacement starts. The reader withholds allocation until closure. Four late proofs, repeated pulls, a withdrawn consumer root and two complete replacements follow.
4. Only after the worker exits does the launcher load the reference reports. It validates each observed report against its schema and checks full JSON equality, including ordered arrays and omitted fields. Mismatches cause a non-zero exit. Retained reports are available for diagnosis when comparison fails.

## Reading the results

| File | Evidence |
| --- | --- |
| `summary.json` | Input pins, dependency versions, per-report digests, schema checks, exact comparisons and exclusions |
| `reports/*.json` | 53 independently generated public reports, plus four with the grant |
| `prefixes.json` | Generic native prefix recognition and the stricter trial script decisions |
| `network.json` | Timed submissions, interrupted allocation, proof delivery, independent observations, recovery from each survivor and missing keys |
| `capacity.json` | Raw bytes, submitted BEEF, test fees and serialised discovery models for 1,000 and 100,000 synthetic identifiers |

The exercise compares four fields from the replay report separately. They cover recovered histories, joint allocation, late proofs and repeated proofs. It does not implement the writer's internal journal or the historical v1 and v2 runner. Those three whole reports remain outside its scope. Use the original handover runner for its complete 60-report reference check.

A verified historical record does not establish present spendability, final settlement, physical custody, entitlement or signing authority. Recovery presumes a surviving peer plus separately retained pins, approvals, receipts, public evidence and any necessary wallet and grant. Neither process is a live network operator. The last closure is pre-signed. No new wallet action is created. The volume model measures construction of schema-valid discovery documents with placeholder coverage digests. It projects storage and test fees from six lots. It cannot establish service capacity, network advertising costs or live mining fees.
