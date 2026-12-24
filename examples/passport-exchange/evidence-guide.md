# BSV DPP software implementation evidence

The development implementation exchanges a synthetic serialised product passport, a third-party conformity credential and a traceability event using the UNTP 0.8.0 development [snapshot](https://opensource.unicc.org/un/unece/uncefact/spec-untp/-/tree/37eac50dbf850dec6facd93e65077308320743a4). The product uses a GS1 demonstration identifier. No actual product, assessment, registered build or production endpoint is represented.

## Verify the signed example offline

Extract the ZIP and run the following with Node.js 22.23.4 or later. No installation, network access, private key or account is needed.

```sh
node untp-offline.mjs
node untp-offline.mjs --json
```

Compare the JSON output with `offline-results.json`. The script contains the exact original public files, including the three signed downloads, four signed status lists, delivery receipts and issuer documents. It uses a fixed historical evaluation time and pinned public identities. It checks the proof inputs for this specific list format and rejects altered data. The checksums in `SHA256SUMS` allow comparison of the extracted files. Obtain the ZIP digest separately from the sender to check the archive before running code.

| Recorded state | Passport | Conformity credential | Event | Claims with active evidence |
|---|---|---|---|---|
| Initially | Active | Active | Active | 2 |
| After revocation | Active | Revoked | Revoked | 0 |

## Read the additional test results

- `discovery.json` is the public linkset for one serial. `discovery-results.json` records a separate run with fresh signing keys and synthetic software metadata. The package selected all three original downloads in memory, checked the linkset against the pinned schema and rejected conflicting software identifiers. The historical downloads above predate this software policy and were preserved unchanged.
- `compatibility.json` records the unmodified [UN/CEFACT tests](https://github.com/uncefact/tests-untp/tree/303573b56df0bf4775941b8d1d6027b00511a005/packages/untp-test-suite). The 0.7.0 control passed 12 of 12 checks. The 0.8.0 linked documents passed 15 of 16 and the 24 original samples passed 99 of 100. The same graph rule failed to find 0.8.0 products in both inputs.
- `graph-results.json` records a separate local proposal for the graph rules. Fresh and recorded credentials each passed 16 of 16 checks. The 36-document sample passed 148 of 148 with illustrative trust anchors, synthetic assessments and added evidence links. This unsigned sample tests relationships. The other four datasets intentionally lack trust or supporting evidence, or contain a conflicting result.

The offline script replays only the recorded signatures, status and evidence checks. The other results come from the wider package tests. This exercise does not demonstrate a hosted resolver, live partner exchange, UNECE verification or conformance across all UNTP implementations.
