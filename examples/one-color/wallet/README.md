# Try a passport in a local wallet

This source example uses four fictional bicycles, disposable test keys, a local wallet host and synthetic chain evidence. You can inspect the signed public records, decide which fields to copy, open permitted evidence and review a transaction before the wallet signs. Do not enter real keys, spend real funds or use these identities for a real product.

The [two-provider field guide](../providers/README.md) covers independent site setup, the controlled signed exchange and the wallet actions that still need a witness during each outage.

## Start the trial

Use Node.js 22.19 or newer, npm, SQLite support, Chromium and IPv4 loopback. From a fresh installation at the repository root, run the following commands. The first installation needs npm packages, the pinned GS1 EPCIS files and the Playwright Chromium build unless you have them cached.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
export DPP_GS1_ARTEFACTS_DIR="$PWD/node_modules/.cache/dpp-gs1"
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js fetch
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js verify
cd examples/one-color/wallet
npm ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/playwright install chromium
npm start -- --issue
```

A fresh run has a new store. Close the window to end the trial. With the packages and Chromium cached, use `npm ci --offline` with the same flags, add `--offline` to the GS1 fetch and skip the browser installation. The interactive trial checks all three GS1 files before starting the personal journey.

| Command from this directory | Starting point |
| --- | --- |
| `npm start` | Desktop layout, after the scripted issue. |
| `npm start -- --mobile --issue` | Touch layout, with separate first-holder, funding and receipt decisions. |
| `npm start -- --web --issue` | Web origin. Check the requesting origin in the wallet review. |
| `npm start -- --paired` | Three windows connected to the same already issued BIKE-12. Close all three to exit. |

In the paired run, place a hold on the web. Try **Place hold** in the stale desktop window. The wallet refuses the obsolete request and reloads the signed record. Release the hold on desktop. Refresh on mobile and transfer there. Refresh on the web to inspect the recipient's copy. The windows follow the active role in the scenario. A real former holder would retain their own identity.

## What to try

Choose a passport in a single-window run. Each journey offers the next operation in a fixed sequence. The examples use different editions of the original required profile and never upgrade the deployment in place.

| Passport | Decisions and evidence |
| --- | --- |
| BIKE-12, edition 8 | Inspect the issue, place and release a hold, transfer, then retire. The recipient in this example is also the issuer, which matters for retirement. |
| BIKE-09, edition 5 | Review a custodian's hold and release, accept the personal destination, approve exit in the custodian wallet and credit the personal wallet. Place a new hold with the custodian offline. |
| BIKE-10, edition 6 | Check a delegated care correction, its target, old and new values and the continuing hold. |
| BIKE-11, edition 7 | Inspect the recovery authority and both restrictions. Accept, transfer and receive the restricted passport. |

- **Product** opens all public fields, identifiers and wallet roles. **History** expands each signed body and digest. **Select fields** saves an unsigned local JSON excerpt after preview. The passport and record identifiers are always included and may lead to the full public history.
- **Evidence** shows the inspection claim, original EPCIS source and anchor after the hold. Following transfer, check the signed inventory, both public photographs and the workshop report. The keeper checks a separate grant for the report and wheel photograph. Previously saved copies cannot be recalled.
- **Decline** or **Cancel** before signing to leave the input available. If the receiver declines credit after signing, choose **Resume receipt** to use the same bytes. An uncertain signing result blocks further action.
- Provider A stops before the personal transfer. B retains both histories and the inspection anchor. Try **Restore provider** after retirement to repopulate an empty provider from B. Refresh checks the signed history. A stored copy remains readable if current evidence is unavailable.

## Repeat the checks

```sh
npm run typecheck
npm test
```

The [wallet checks](checks.test.mjs) use the [owner view](../../../packages/dpp-protocol/experimental/oneColor/owner.ts), a separate [reader](../../../conformance/one-color/reader.mjs) and an empty Wallet Toolbox installation. The latter imports a sealed remittance against B, checks access and uses a separate BRC-29 payment to fund its own hold with `noSend`. The retirement scenario runs separately. The [screen checks](screen.mjs) compare three isolated runs and exercise a stale action in the paired run.

## Transfer to a separate wallet implementation

Follow the installation steps above through `npm ci` in this directory. Run `npm run interop` to issue BIKE-09 to managed custody, transfer it into the [independent holder wallet](../../../conformance/one-color/wallet/README.md), recover from B and transfer it to a fresh Wallet Toolbox installation. The holder has a separate process, dependencies, DPP signing and receipt code, and SQLite storage. This scripted exchange requires no browser.

Use `npm run interop -- --offline` when both dependency sets are cached. Pass `--out=/path/to/new.json` after the separator for a local report. The [exercise guide](../../../conformance/one-color/wallet/README.md#what-to-check) explains the expected sequence, disagreement checks and limits.

Run `npm run editions -- --offline` for the [eight editions and custody scenarios](../../../conformance/one-color/wallet/README.md#edition-and-custody-checks). These include an independent custodian, a separate delegate, transfer with existing holds, ordinary fee inputs and loss of the sole operator key. Add `--edition=8` to run only the funded exchange. Each run uses fresh disposable devices and local providers.

Run `npm run relationships -- --offline` for [models, lots and succession](../../../conformance/one-color/wallet/README.md#models-lots-and-succession). The seven exchanges include passport replacement, component changes, a merge and split, a combined process and a partial draw. Add `--scenario=sequence` to follow an interrupted rice allocation through restart and recovery.

Run `npm run evidence -- --offline` for [inspection claims and portable evidence](../../../conformance/one-color/wallet/README.md#inspection-claims-and-portable-evidence). The observer signs an inspection during a hold. After transfer, a new installation verifies the public files and the approved recipient opens the workshop report with both providers offline. Add `--disposition=non_conformant` to run only the adverse observation. An independent inspection cannot change the passport.

## Prepare an independent wallet handover

From the repository root, use Node 22.19 or newer, install the workspace dependencies and run `npm run build`. Run `npm run handover:wallet -- --check` to compile, package, extract and exercise the four scripted suites. With both dependency sets and the verified GS1 files cached, append `--offline`. The build uses the current files on disk and the locked compiler. Neither the browser example nor its separate installation is needed to assemble the kit.

The local outputs in `examples/one-color/wallet/dist/` are the private preview archive, its SHA-256 file and a separate encrypted demonstration grant. Use `--out=/path/to/fresh-directory` to keep another build. Existing files with different bytes are preserved. The shorter `npm run handover:wallet` verifies packaging and inventory only. Never send the files automatically. Authenticate the archive digest separately and keep recipient material separate.

Give the team the [reproduction guide](handover/README.md) and [device interface](handover/DEVICE.md). The entry point replaces every device under test while the publisher, other counterparties and services stay fixed. [The reviewed catalogue](handover/expected.json) covers 19 exchanges with 110 states, 472 wallet reviews, 610 expected refusals and 45 pulls. A complete handover requires the team's own implementation, repeat runs and a review of the differences. Keep physical wallet and independent operator trials separate.

## Prepare a physical wallet trial

With the root dependencies installed, run `npm run physical:wallet` from the repository root. The [field guide](physical/README.md) describes the separate private archive and checksum in `examples/one-color/wallet/physical/dist/`. Use `npm run physical:wallet -- --out=/new/directory` for a different build. Verify both kit digests independently before use. Keep trials outside the checkout.

After the [example installation](#start-the-trial), run `npm run test:physical` from this directory. It packages and extracts the kit, intercepts every browser request, checks the desktop and phone connections against simulated wallets and compares five signed states across three local runs. Add `-- --out=/path/to/fresh-directory` to keep the local rehearsal. It always leaves human observations pending. Actual testing requires installed wallets, a private HTTPS origin, separate operators and the independent team's two complete runs.

## Prepare for platform loss

Follow the [shutdown and recovery guide](../shutdown/README.md) to test loss before and after a managed exit. Run `npm run test:shutdown:1color` from the repository root to build both archives and exercise three local outages. Field observations require a separate trial with independent operators.

## Prepare a rice handover

Start with the [workshop questions](../rice/WORKSHOP.md) and the [private pilot guide](../rice/README.md). The fictional pack and mill exercises reuse the wallet handover archive without a separate recipient grant. The partner decision record starts empty.

## Trust and limits

The trusted local window plays each wallet's part in turn. Its three layouts run in Chromium. The web and wallet origins are test identities. The page receives public data and authorised views through a limited local bridge. It never supplies a key, transaction, provider, signing policy or fee script. Only the simulator can access the test wallets. Never point this bridge at a remote application.

The [session](session.ts) uses the existing Wallet Permissions Manager and BRC-207 profile handler. The direct journey uses two [local provider pairs](routes.ts), independent stores, a writer journal and a simulated submission channel. The earlier editions use the in-memory test provider. A fixed trial clock, local headers, prepared authority evidence, shared process and disposable identities make this reproducible. Settlement remains unknown. The exercise cannot certify an installed desktop or phone wallet, an independent operator or a production custody arrangement. Production issuance and the package exports are unchanged.
