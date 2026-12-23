# 1Color wallet interoperability kit

This private preview lets a second team replace the wallet in 19 scripted exchanges. It includes the compiled issuer, other counterparties, loopback providers, a separately installed control wallet, pinned contracts and a comparison tool. No checkout, TypeScript compiler, browser, database server or Git access is required.

Use a disposable environment with Node.js 22.19 or newer, npm and tar. The rehearsal used Node.js 22.23.4 and npm 11.21.3. Allow loopback sockets, child processes, worker threads, SQLite and temporary files. Use only the supplied fictional products and test network. Never fund a fixture key, import real wallet data or enable broadcast. The issuer and other fixture keys are public test values. Each wallet process must create a fresh disposable key.

## Verify before running code

Receive the expected archive SHA-256 through an independently authenticated channel. A checksum file travelling with the archive detects damage but cannot authenticate its sender. Compare the first output with the independently supplied value **before extracting**. Use a fresh directory. Obtain the separate encrypted synthetic recipient file only for the managed and inspection suites. Its example recipient key is public. Treat that file and all raw reports as local trial material.

```sh
kit=dpp-1color-wallet-1.0.0-preview.1
shasum -a 256 "$kit.tgz"
shasum -a 256 -c "$kit.tgz.sha256"
mkdir trial
tar -xzf "$kit.tgz" -C trial
cd trial
grant="$PWD/../$kit-recipient.json"
node package/compare.mjs --recipient="$grant"
```

For a run without the grant, omit `--recipient` and choose `--suite=editions` or `--suite=relationships`. Verification checks every file against the inventory, including both npm locks. Keep the extracted directory unchanged. Put adapters and results outside it.

## Establish the control

```sh
node package/run.mjs --recipient="$grant" --out=control-1
node package/run.mjs --offline --recipient="$grant" --out=control-2
node package/compare.mjs --results=control-1 --repeat=control-2
```

Each invocation installs the reference into a new temporary directory. Each suite provisions a fresh control wallet using its separate lock. Install scripts, audit and funding requests are disabled. The first online run can contact the npm registry and the GS1 sources pinned by DPP credentials. The GS1 files are not redistributed. Set `DPP_GS1_ARTEFACTS_DIR` to a dedicated absolute cache path if desired. For offline work, first populate the npm cache for both locks and that GS1 directory on the intended platform. Keep the same npm cache and GS1 location for `--offline`. Missing packages or invalid GS1 files stop the run. Offline exercises still need local sockets.

| Suite | Exchanges | States | Expected refusals | Pulls | What the team should check |
| --- | ---: | ---: | ---: | ---: | --- |
| `interop` | 1 | 9 | 36 | 10 | Managed exit, disagreement, restore on B, next transfer and evidence access |
| `editions` | 9 | 48 | 179 | 10 | Editions 1 to 8, sole operator loss, delegation, retained holds, fees and change |
| `relationships` | 7 | 45 | 255 | 21 | Model, lot, replacement, merge and split, interrupted allocation, partial draw and components |
| `evidence` | 2 | 8 | 140 | 4 | Both inspection dispositions, anchored claim, public and restricted evidence after shutdown |
| All four | 19 | 110 | 610 | 45 | Two fresh runs of the complete matrix |

An expected refusal counts only when the corresponding operation fails for the required reason. The anchored inspections are separate transactions. A stable interval of at least one second, a maximum of 15 seconds per pull and 30 seconds per managed replacement are local exercise limits. Timing here cannot establish a production service level.

## Run the team's wallet

Implement [the device exchange](DEVICE.md) in a separate project with its own dependency lock. Prepare those dependencies separately. Use the same entry for every device, including the additional owners, custodians, inspection roles and linked issuers. Keep the counterparties and scenario scripts unchanged.

```sh
entry="$PWD/../team/device.mjs"
node package/run.mjs --offline --wallet="$entry" --suite=editions --out=development
node package/run.mjs --offline --wallet="$entry" --recipient="$grant" --out=team-1
node package/run.mjs --offline --wallet="$entry" --recipient="$grant" --out=team-2
node package/compare.mjs --results=team-1 --repeat=team-2
```

The supplied wallet is omitted from the working installation in adapter mode. There is no fallback. A partial run has `complete: false`. Keep each output name fresh. Failures leave the previous output intact. If a run stops, record the suite, step and first discrepancy locally. Fix the cause and repeat with new devices. Never edit the expected results to make an exchange pass.

## Read and return the results

[expected.json](expected.json) lists the ordered actions, expected refusals and comparison digests by exchange. The scenario driver checks the actual signatures, permissions, transaction bytes and provider responses. The separate built-in comparison checks the state, decision, refusal, provider and outcome groups. It follows references by position, preserves order within each service, checks elapsed limits and reconciles fees and change. Fresh signatures, byte lengths, keys, digests and wall times can differ. Only the first issue in editions 1, 2 and 3 is fixed across runs. A repeat comparison requires new transaction identifiers elsewhere, including the three inspection anchors.

The review count includes approvals, refusals, cancellations and changed decisions from the wallet under test. Review `summary.json` before sharing it by an agreed private channel. It contains the manifest digest, wallet entry digest or `supplied`, coverage and counts. The adapter digest identifies only the entry file. Record the team's independently built version and lock digest, environment, shared dependencies, test dates, exclusions and any differences separately. Provide a minimal redacted reproduction for failures. Retain raw reports locally for authorised rechecking with `compare.mjs`. Exclude identifiers, device storage, keys, receipts, work orders, grants, operational URLs and document bytes from feedback. The kit sends no reports.

Passing a local control or running a copy of it through the adapter cannot demonstrate independent implementation. The scripts use one administrator, synthetic roots, scripted decisions and simulated submission. Keep distinct assessments for desktop and mobile consent, separately administered services, real retention, key recovery and settlement. Historic proof alone leaves current ownership and spendability unknown. This trial does not change production issuance.
