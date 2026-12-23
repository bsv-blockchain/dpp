# 1Color DPP physical wallet trial

This private preview prepares a supervised test on a computer and a phone. It has a read-only connection check, a local comparison of the public owner views and a worksheet for human observations. Use it alongside the separate [wallet exercise](#prepare-the-wallet-team) for the 19 exchanges. A browser connection, a version attribute or a scripted run alone cannot establish wallet support.

## Prepare the wallet team

1. Obtain both private archives and their expected SHA-256 values separately through authenticated channels. Use disposable systems. Check each digest **before extracting or running any code**. An adjacent checksum detects damage only. Keep the extracted directories unchanged. The device kit needs Node.js 22.19 or newer and tar. No package installation is needed for it.
2. Follow the wallet kit's `README.md` and `DEVICE.md`. Establish the supplied control, then run all four suites twice with a fresh installation of the team's own wallet each time. Keep its entry file unchanged across runs. Retain both result directories outside the kits. Use only the synthetic encrypted grant, separately provided. The control and a copy of it do not establish independence.
3. Record the team build, source and dependency lock digests, shared code, device builds, test time and observer responsibilities privately. Establish that the tested builds use the same wallet logic as the external adapter. Record the adapter entry's SHA-256 as `walletEntrySha256`. It identifies the entry file alone. Arrange separately administered providers A and B, independent discovery, trusted headers, retention conditions, minimum outage and maximum recovery intervals before testing.
4. Use isolated **testnet-only** accounts with disposable keys, synthetic evidence, no real funds, simulated submission and broadcast disabled throughout. Never fund fixture keys or import an existing wallet. The owner controls their keys. Keep counterparties, issuer, custodian, delegate and ordinary fee payer distinct where the exercise requires it. Stop if the wallet cannot enforce these restrictions. A missing capability is an outcome to record.

From a private working directory, after checking the digests, prepare a rehearsal. The example hostname is reserved. Substitute a dedicated hostname you control before using devices.

```sh
device=dpp-1color-physical-1.0.0-preview.1
wallet=dpp-1color-wallet-1.0.0-preview.1
shasum -a 256 "$device.tgz" "$wallet.tgz"
shasum -a 256 -c "$device.tgz.sha256"
mkdir devices exercise
tar -xzf "$device.tgz" -C devices
tar -xzf "$wallet.tgz" -C exercise
tools="$PWD/devices/package/physical"
node "$tools/prepare.mjs" --origin=https://devices.example --out=practice
node "$tools/check.mjs" --trial=practice
```

The first assessment should exit 2 with missing observations. Prepare a fresh directory for the supervised trial. Set the three shell variables to the agreed HTTPS origin and positive whole seconds. Use no trailing slash, path, query, credentials or custom port. Leaving either timing unset keeps that assessment incomplete. Changes to the origin, mode, kit or limits require a new trial and new receipts.

```sh
node "$tools/prepare.mjs" --physical --origin="$trial_origin" --out=field \
  --minimum-outage="$outage_seconds" --maximum-recovery="$recovery_seconds"
```

## Check each connection

Serve **only** `field/site/` at the root of that access-controlled HTTPS origin on the private test network. Never serve the enclosing directory, wallet kit or an adapter. Use a trusted certificate, a clean browser profile and no service worker, third-party scripts, analytics, rewrites or injected content. Serve `.mjs` as JavaScript and `/manifest.json` as `application/manifest+json` with `Access-Control-Allow-Origin: *` for the public application metadata alone. Use `Cache-Control: no-store` and the response header `Content-Security-Policy: frame-ancestors 'none'`. Compare the served files with the prepared copy. Do not disable certificate checks, browser isolation, wallet permissions or local network protections to make a connection work.

Open the exact root address on each device. Compare the displayed trial prefix with the operator. A rehearsal still talks to the selected interface if you start it. Use simulated interfaces in a rehearsal.

| Selection | Required path | If unavailable |
| --- | --- | --- |
| Desktop | Open the test wallet on this computer. The SDK uses its secure JSON interface at `https://localhost:2121`. Check the wallet's origin prompt. | Record a blocked connection if the local certificate, browser policy or wallet bridge prevents access. |
| Phone | Open the same page inside the wallet's own browser on the physical phone with `window.CWI`. | Record unavailable if the wallet lacks this interface. An ordinary tab, remote relay, emulator or resized desktop cannot meet this check. |

Select the device and press **Check connection**. Unlock only the disposable wallet. At the second prompt, lock and unlock the same test account, then press **Recheck wallet** within one minute. Check the wallet's actual lock behaviour separately. Cancel and dismiss outstanding wallet prompts if interrupted. Stop on a network or identity change, unexpected origin, signature, payment, private data or basket request.

The pinned BSV SDK 4.1.2 uses only BRC-100 `waitForAuthentication`, `getNetwork`, `getPublicKey` for the public identity and `getVersion`. The page compares identities in memory. It never requests a spend. A BRC-205 `brc207-color=4` attribute is a discovery hint. An absent or malformed hint is inconclusive. A version rejected by the SDK's own length or result checks stops the check. Verify the exact DPP requirements and permission handling in the wallet before proceeding. A successful receipt still says `dpp: untested`.

Use **Save check** or copy the displayed JSON verbatim if downloads are unavailable. Transfer the files privately to `field/desktop.json` and `field/mobile.json`. They contain no raw identity or software version. They are unsigned observations. Keep failures separately, preserve the original trial and use a fresh trial after a change of device, account or build. For a failed path, leave the receipt in place and assess the gaps. Do not fabricate missing values.

## Observe one shared passport

Use the team's own wallet UI, paired web application and native desktop and mobile entry points. The connection page has no signing or submission features. Require a human to verify the origin, role, subject, operation, restrictions, destination, funding, fee, output order and change in the wallet before each approval. Never delegate approval to the calling application. Use the same synthetic history on all three surfaces, with the appropriate active account. Never copy a private key through the test tools.

Use `item:CITY-01/BIKE-12`, `general@2`, original `https://dpp.example/wallet` requirement version 8 with null parameters. Use the direct holder through release, then the recipient who is also the issuer. At each step compare the verified public state on **web, desktop and mobile** before continuing. Use increasing UTC record times with millisecond precision for this example.

| Step | Operator action and expected observation |
| --- | --- |
| `issue` | Issue one unit, review ordinary funding and accept receipt separately. The owner sees an active item. Keep the initial desktop request for the stale test. |
| `hold` | Place a hold from the web. Before refreshing desktop try the old request. Require refusal before signing. Refresh all surfaces. The unit is inactive with one hold and no transfer. |
| `release` | Start from desktop, select that hold and release it. All three show the same active successor with the hold cleared. |
| `transfer` | Take A, the original web app, account and file service offline. Start from mobile through B with an authorised publisher. Obtain separate destination acceptance and receipt. Interrupt the reply after signing, restart and recover the same packet. Credit once. Check the former owner loses authority. On a fresh recipient device with an empty cache, recover the public files and open the separately authorised report. Restore the web app against B and refresh. |
| `retire` | Restore the recipient into empty storage against B using the wallet's own recovery mechanism. Perform the permitted onward retirement on desktop. Refresh web and mobile. All three show archived, no live controller and no spend action. |

Count only the four post-issue signed spends, four distinct simulated submissions and one transfer credit in `direct`. Use separate fixtures for refusal tests. Exercise stale, unavailable and disagreeing providers, stop with both offline, then rebuild A from B and verify parity, including colour history. Record a continuous outage from shutdown of A through successful independent operation on B. Time recovery from the start of the empty restore to verified readiness for the next action. Record whole seconds, rounding outage down and recovery up. Keep the agreement, clocks and witnesses in local evidence.

Repeat the outage, independent transfer, empty restore, onward action and resynchronisation with the operators reversed on a **fresh fixture**. Record `reverseOutageSeconds` for B offline and `reverseRecoverySeconds` for recovery through A. Rebuild B from A. Verify one successor per change and the same control, inspection and required evidence on both services, both wallets and the web app. Keep each direction's trace in the joint evidence. The 15 public view captures and direct counts refer to the first journey only.

### Compare the actual views

Have each implementation independently verify the signed chain, evidence, authority and fresh provider observations. Export its **public** owner view alone on standard input, bounded to 1 MiB of JSON. The format is the public projection checked in `physical/views.mjs`. Use the ordered `history` array of entries with `body` (complete decoded record), `recordId`, `recordDigest`, `holds` and `findings`. Preserve original strings and array order. Use `txid:0` record identifiers and `genesisTxid_0` asset identifiers. Include the decoded current product, profile and identity fields, roles, available actions, UTC record time (`asOf`), verified continuity and unknown settlement. Omit private files, grants, keys used to sign, approval tokens and UI state.

```sh
node "$tools/capture.mjs" --trial=field --surface=web --step=issue < private/web-issue.json
```

Repeat for each of the five steps and three surfaces. The tool stores trial-specific hashes of sorted JSON for the full view and each historical entry. It refuses to replace a capture. It checks the exercise's state transitions and compares the shared history and per-step views. It cannot independently establish signature validity, provenance, device identity, freshness or settlement. Preserve discrepancies and original evidence privately.

## Complete the observation sheet

Edit only `field/worksheet.json`. For each surface enter `macos`, `windows`, `linux`, `android` or `ios` as applicable, numeric release versions (one to four components), and the SHA-256 of a separate local observer record. Use `integrated` for an inseparable wallet SDK or colour implementation. Keep version and deployment details in that record. Provide a distinct joint evidence digest. Use lowercase hexadecimal. Do not paste trace contents into the worksheet.

Use `pending` for untested, `observed` for a witnessed expected result including a correct refusal, `blocked` for a setup obstacle, `unsupported` for absent functionality and `failed` for a wrong result. Never infer one surface from another.

- Establish the inventory for each role under direct issue and separately under managed exit. Compare every entitled field, image, attachment, independent signed claim, restriction, as-of time and possible action across the three views. Keep public reading available without a wallet. Distinguish missing required evidence, altered bytes, stale copies, denied access and missing optional artwork. Repair delivery without resending the token. A missing optional file must leave unrelated checks intact.
- Start inside each native wallet and independently through the paired web origin. Check account changes, declines, cancellations, altered approvals, wrong networks, ordinary fee inputs, unsupported requirements, historic image integrity, read-only public access, selective disclosure without changing the token, loss of private permission and prevention of repeated credits.
- On each surface exercise every ID in `cases.json` using the wallet kit's `expected.json`, `DEVICE.md` and pinned contracts. Reconcile all ordered steps, reviews, refusals and pulls, including managed exit, custody and recovery, all eight editions, model and lot histories, interrupted allocation, splits, merges, both inspection outcomes and portable evidence. An automated adapter run cannot fill these observations.
- Complete the joint observations only with evidence of independent implementation, separately controlled services, discovery, actual retention, the shared journey and restart behaviour. A historical archive alone cannot establish a current or spendable unit.

```sh
node "$tools/check.mjs" --trial=field --kit="$PWD/exercise/package" \
  --first="$PWD/team-1" --repeat="$PWD/team-2" --out="$PWD/assessment.json"
```

The checker verifies both inventories, re-runs the earlier result comparison and requires two complete fresh external-adapter runs matching the recorded entry. Omit all three replay options for an interim assessment. It never launches the adapter. Exit 1 indicates invalid or inconsistent input. Exit 2 identifies incomplete, blocked or failed checks. Exit 0 means either `rehearsal-only` or `awaiting-independent-review`. No result certifies physical execution, independence, production suitability or settlement.

The local assessment includes counts, categorical connection results and outstanding checks. Review it privately. The kit submits nothing. Keep raw traces, full versions, receipts, identifiers, timings, deployment URLs, keys and material from the wallet outside any shared report. Remove the test site and revoke temporary access after the session. Retain or dispose of local evidence under the operators' agreement.
