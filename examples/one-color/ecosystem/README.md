# 1Color application trial

Exercise issuance, updates, transfer, retirement and recovery on loopback, then read the same signed histories from a generated starter and a reference application. Use Node 22.23.4 and npm 11.21.3 for the tested setup. The comparison loads TypeScript directly in Node. No funded account, publisher token or public index is needed.

The writer uses disposable test wallets and synthetic inputs. The two scripted request origins represent a web application and a wallet. The sample pages have no write permission. The proof source is a test fixture. Nothing here authorises a production write, changes the v2 verifier, registers a publisher or sends a transaction to the network.

The application samples cover General items, a General model and an illustrative rice lot. The [battery and textile item examples](../sectors/README.md) run separately in the protocol tests.

## Build and retain two checkpoints

From a fresh DPP source installation run the following commands. Keep the result directory outside the web root.

```sh
work="$(mktemp -d)"
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run handover:1color
npm run ecosystem:1color -- --out="$work/snapshots"
npm run ecosystem:1color -- --offline --verify="$work/snapshots"
```

The first run needs the public npm dependencies and [pinned GS1 files](../README.md). A populated cache allows `--offline` on all three trial commands. The default input is the reviewed preview 1 archive from the handover build. Use `--archive=/absolute/path/to/the.tgz` for a retained copy. The command checks the archive digest before extracting the example data. Keep the source, lockfiles, archive and GS1 cache with the result for recovery. Keep any recipient grant and private evidence outside this directory.

- `--out` requires a new directory with an existing parent. Without it the command checks the results and discards them.
- `transfer.json` holds 18 records across four passports. `retired.json` adds three retirements, retaining all earlier records. The managed example ends with a new holder restriction and a local unit.
- `exercise.json` records submission order, provider roles, late proof counts and recovery outcomes. It is an operator log. Only the other two files are sample publications.
- `--verify` checks the two publication digests, then reconstructs the reader input from both files and repeats independent verification without the writer, wallet or providers. It does not verify the operator log. A changed input or unexpected digest stops the run. Review changes to fixtures and trust rules before approving new pins.

## Compare two installations

Run these commands in the same shell. The starter check packs the four local runtime candidates so this trial can run before they are published. It leaves the generated project in the chosen directory. The reference application keeps its existing lockfile. Use a disposable export at the stated revision and adjust the path to the reference checkout if necessary. The adapter installer refuses an existing checkout or adapter. It copies the three shared service files and adds a Next.js route.

```sh
npm run starter:check -- --prepare-only --directory "$work/starter"
(cd "$work/starter" && npm install --ignore-scripts --no-audit --no-fund && npm run build && npm run typecheck)

mkdir "$work/reference"
git -C ../dpp-app archive 43ac022d5df7d7a70e8892ea7292aa5908c2c8ed | tar -xf - -C "$work/reference"
node examples/one-color/ecosystem/reference.mjs "$work/reference"
(cd "$work/reference" && npm ci --ignore-scripts --no-audit --no-fund && npm run build -w @dpp/service && npm run typecheck)

node examples/one-color/ecosystem/applications.mjs "$work/starter" "$work/reference" "$work/snapshots"
```

The comparison starts a temporary starter Express listener and calls the reference app's Next.js GET and HEAD entry points. It checks 120 paired responses, including historical scans, offline reports, the transition between checkpoints, disabled access, a changed file and rollback. It confirms that the starter's publisher identity stays unchanged and live publication stays off. After the listener stops, it checks all eight public exports and rejects a different checkpoint, a different passport and an altered file. This tests compatibility across two installations of shared application code. The [separate reader](../../../conformance/one-color/README.md) independently checks the protocol.

## Try a scan

Use the starter API in demonstration mode with `NETWORK=test`, `GS1_PREFIX=952`, `BSV_NETWORK=testnet` and `LIVE_PUBLISHING=false`. For the reference application use the app host in development with `NEXT_PUBLIC_NETWORK=test` and its normal test Clerk configuration. Bind Next.js to `localhost` and use the same hostname in requests. A missing Clerk configuration can stop requests at the proxy before the sample route runs. Set these server variables before starting the development process.

```sh
export DPP_1COLOR_PREVIEW=1
export DPP_1COLOR_SNAPSHOT="$work/snapshots/transfer.json"
```

Choose **Explore 1Color sample passports** on the starter verification form or open `/api/one-color` on the API origin. Select a sample or enter an exact product identifier, subject, passport ID, asset ID, historical record outpoint or the lot path `/01/09529876000101/10/LOT-26A`. Try copying the first record ID from the bicycle history and looking it up on the sample page. The matching step opens and the summary still describes the end of the retained history. A scan never causes an outbound request. Ambiguous or unknown identifiers fail closed. The sample route is separate from the normal GS1 resolver and all existing product URLs.

| Path under `/api/one-color` | Result |
| --- | --- |
| `/catalogue` and `/product/:id` | Public sample index and product page. IDs are `bicycle`, `model`, `rice` and `managed`. |
| `/verify?scan=…` and `/record/:id` | Verification report for the retained history, including the exact record IDs and open restrictions. |
| `/proof/:id` | Merkle paths, heights and roots from the synthetic tracker. |
| `/export/:id` | Public signed transactions, funding sources, trust context and proof data for one branch. Keep both original checkpoints for full offline replay. |
| `/offline/:id` | Self-contained HTML report with the record history and SHA-256 of its matching public JSON. |
| `/handover/bicycle` and `/photo/bicycle` | Public delivery files, the separate inspection report and the versioned product photograph. |

Change the configured file to `retired.json` and restart. Scan an old record again. Its history remains accessible, even where no unit remains. A missing or changed publication returns 503. The route is disabled by default, in production and outside the test configuration. It accepts only GET and HEAD.

## Check a saved copy

With `retired.json` selected, open the bicycle. Choose **Save offline report** and **Download public history**. Keep both files in `$work`. Stop the API and open `bicycle-offline.html` locally. Run this command from the DPP repository with the checkpoint you retained independently.

```sh
node examples/one-color/ecosystem/check-export.mjs "$work/snapshots/retired.json" bicycle "$work/bicycle-public.json"
```

Compare the reported SHA-256 with the value in the HTML. The command requires an exact match to the selected public export, including whitespace, and checks the transaction links and synthetic proofs. A changed file or wrong selection fails. The HTML is a reading copy. Trust comes from the separately pinned checkpoint. Repeat the `--verify` command above for independent verification of the signatures and history.

## What the results mean

1. The funded writer signs updates, corrections, transfers and retirements after reading the previous state from the configured providers. A local network simulator records the signed bytes. The managed wallet exercise supplies its own signed exit and subsequent hold. The test delivers each record to a DPP provider and the corresponding colour provider. The receiving side pulls from its named peer after each delivery. A late DPP proof and colour proof arrive separately. Repeating the pull adds nothing.
2. One pair stops before retirement. The writer checks the remaining route and the wallets then authorise three fresh retirements. The surviving pair accepts those records. A new empty pair recovers from the survivor. Once both original pairs are offline, the replacement supplies the same history, unit state and independent inspection anchor. Both pairs use the same implementation and test header source.
3. An isolated installation of the independent reader checks the signed bytes, funding, profile, authorisation, origin, inspection, EPCIS material and public files against the pinned handover data. Only the public report and files go to the applications. A separate authorised recovery checks private delivery.
4. Each application recognises the exact published bytes and checks transaction links and proof roots again on record reads. Private acceptance is undisclosed. Public continuity is incomplete. Current state, settlement and spendability remain unknown. A locally observed output cannot establish that it remains unspent elsewhere.

## Disable and recover

Stop trial writes first. Keep the signed journal, both complete publications, the evidence archive and independent backups of authorised material. Remove both preview variables and restart the application. Confirm the sample routes return 404, normal health and publisher identity are unchanged, and the offline verification command still passes. Do not issue a replacement, undo a retirement, clear a restriction or replay a wallet authorisation to repair a missing view.

For a separately approved testnet run the operators must first agree on exact versions, policy, profiles, topic coverage, trusted headers and named peers. Check advertised capabilities, recurring GASP pulls, spent history, separate proof delivery and recovery from either side. Keep SHIP and SLAP advertising disabled unless explicitly authorised. Stop on a missing proof, lost evidence, disputed spend, policy disagreement, credential exposure or inconsistent disclosure. Released v2 services alone cannot provide this trial's colour history.
