# Independent holder wallet

This test wallet controls one passport per installation and can verify related passports together. It supports General items on `dpp-1color@1` to `dpp-1color@8`, General models on edition 8 and two example lot profiles on edition 8. The original deployment fixes the rules throughout the history. Each disposable device has a separate key, process and database. The wallet refuses unsupported profiles and deployment requirements. Never use real keys, evidence or funds.

## Independent team handover

For a trial without this checkout, follow the [wallet kit instructions](../../../examples/one-color/wallet/handover/README.md) and implement the [device exchange](../../../examples/one-color/wallet/handover/DEVICE.md). The [build instructions](../../../examples/one-color/wallet/README.md#prepare-an-independent-wallet-handover) describe the local archive, checksum and separate synthetic recipient grant. The wallet here supplies the comparison run. The team's entry runs without installing this wallet.

For physical tests use the [separate device guide](../../../examples/one-color/wallet/physical/README.md). Check the selected wallet connection, then repeat the exchanges with human decisions on each surface. Preserve independent observations of consent, recovery and public history.

## Reproduce the exchange

Use the [wallet example prerequisites](../../../examples/one-color/wallet/README.md#start-the-trial) through the installation in `examples/one-color/wallet`. This exchange runs without Chromium. From that directory run the following commands.

```sh
results="$(mktemp -d)"
npm run interop -- --out="$results/wallet.json"
npm run interop -- --offline --out="$results/repeat.json"
npm run editions -- --offline --out="$results/editions.json"
npm run relationships -- --offline --out="$results/relationships.json"
npm run evidence -- --offline --out="$results/evidence.json"
```

The first run needs npm registry access unless the cache contains this wallet's [locked dependencies](package-lock.json). Use `--offline` for every run when cached. No report is saved without `--out`. A requested output must be a new file. An error exits unsuccessfully. Keep any diagnostic log local.

The [launcher](../../../examples/one-color/wallet/interop/client.mjs) copies this wallet, the independent reader, pinned General and GS1 definitions, lot approvals and public HTTP contracts into a temporary installation. It runs `npm ci` with scripts disabled, clears inherited Node options and starts a child process. No DPP package, reference transaction builder or reference wallet handler is installed there. The reference checkout runs the publisher and providers. The scenarios assign issuer, controller, custodian, delegate and recipient roles to the reference and independent wallets. The evidence exercise also assigns separate wallets to the observer, exporter and keeper.

The two sides use different SDK and Wallet Toolbox client versions. Both use the same upstream 1Color templates and colour permission module. They share the interpretation of the General profile, test clock and synthetic header roots. A and B have separate processes, service credentials and stores on one host. They run the same provider implementation under one administrator.

## Edition and custody checks

The [edition scenarios](../../../examples/one-color/wallet/interop/editions.mjs) make nine exchanges. Run `npm run editions -- --offline --edition=7` to select one edition. Edition 4 also runs the operator loss case. Each exchange compares signed records, provider proofs, colour admission and the final spendable output or retirement receipt. Each refusal must give the expected reason.

| Edition | What the wallet must demonstrate |
| --- | --- |
| 1 | Accept the issuer's first transfer, restore the unit, hold it, release it and approve an issuer-authorised retirement. |
| 2 | Check an issuer correction during a hold. The restriction survives the correction. Editions 1 and 2 reject findings introduced later. |
| 3 | Preserve the holder's hold through invalidation and reversal. Only the issuer can release its separate review hold. |
| 4 | Accept a direct issue before funding. Recover an earlier signed update after restart, refuse an obsolete receipt and restore the current one. |
| 4, operator | Discard the sole operator's key and stop the original provider. A customer can read the public history on the surviving provider. Private acceptance remains unverified and spending stays unavailable. |
| 5 | Act as custodian for the reference controller. Check its signed instructions and the recipient's acceptance before spending the exit. |
| 6 | Appoint a separate wallet for one care note. Check the grant at signing and the execution witness on replay. Revocation blocks the next instruction and spend, including after restart. |
| 7 | Carry two holds unchanged through an exceptional transfer. Check the current authority at acceptance and signing. Restore the new holder and require the original decision makers to authorise their own releases. |
| 8 | Keep the live unit on one satoshi. Pay fees separately, exercise exact funding and change, spend earlier change with a second coin, transfer and retire from a restored recipient wallet. |

The wallet credits a self-update only after the providers return the signed successor. A repeated request for a signed result returns the saved bytes by predecessor. Retirement requires the issuer's decision and the spending wallet's approval. Seven exchanges end in retirement. Managed exit and operator loss leave a live unit.

## Models, lots and succession

Run `npm run relationships -- --offline` for all seven exchanges, or append `--scenario=sequence` to run one row. Each uses the original `dpp-1color@8` deployment and one 1Color unit per live passport. The two rice editions are fictional. The wallet checks the selected approval, schemas, definitions, vectors and product identity before accepting the lot.

| Scenario | Expected result |
| --- | --- |
| `model` | A holder accepts CITY-01 without an item serial. An issuer correction preserves the hold. The holder releases it and transfers to a second wallet, which restores the model and approves retirement. |
| `lot` | A 250 kg lot under `example-rice-lot@1` keeps its GTIN, lot number, mass and protected commitment through hold, release, transfer and retirement. Substituted or unavailable rules block acceptance. |
| `replacement` | The two issuers approve the replacement of BIKE-12. Its controller reserves the source. The new passport carries the same subject and evidence. The wallet waits for the old unit's signed retirement before crediting the new unit. |
| `components` | The bicycle and wheel controllers sign each installation and removal. Replacing the first wheel creates two installation intervals. All three wallets keep their original units. |
| `sequence` | Under `example-rice-lot@2`, merge 1,000 kg and 2,000 kg, then split the result into 1,200 kg, 600 kg and 900 kg. Record 300 kg of milling loss. Restart after the first split issue and recover the same signed packet. Only X2 and D remain to be issued. |
| `combined` | Process both original lots directly. The three resulting lots and the loss match the two-step example. All source decisions must be present before any successor is available. |
| `partial` | Draw 600 kg into lots of 350 kg and 250 kg. The 400 kg remainder stays held on its original passport until the controller releases that hold. An attempt to draw another 600 kg fails. |

The [linked exchanges](../../../examples/one-color/wallet/interop/related.mjs) use a separate installation for each passport. The operator enrols the participants, products, funding outpoints and first destinations in advance. For components the operator also specifies the ordered event identifiers. The [wallet](portfolio.mjs) reads the DPP history and colour proofs from local services. It checks them against its enrolment, private receipts and any previously accepted history. The harness supplies signed decisions separately. Each wallet checks their contents and signatures.

The [allocation and replacement checks](plans.mjs) rebuild each proposed action from those histories. For allocations, the source issuer, controller and output issuer approve their own positions separately, even when one wallet holds two roles. Each approves the measured result against the actual reservation and issue outpoints. A pending allocation reports missing work and withholds available quantities. The wallet refuses a competing plan, an early spend or a changed decision before signing.

The issuer wallets sign ordinary payment inputs for new units and save the signed packets before returning them. A retry after restart retrieves those bytes. The final holder restores from an encrypted copy with the same wallet key after B has pulled the histories and A has stopped. The copy preserves the approved history and decision prefixes. New records can extend them. Restoring still requires the enrolled settings, signed evidence and available providers.

## Inspection claims and portable evidence

Run `npm run evidence -- --offline` to inspect two separately issued BIKE-12 examples. Add `--disposition=conformant` or `--disposition=non_conformant` to run one case. Each exchange follows an edition 8 issue, hold, release and ordinary transfer. The claim describes the held state. Both outcomes leave the hold and wallet inventory unchanged until the holder takes a separate action.

| Step | What to verify |
| --- | --- |
| [Inspect the item](../../../examples/one-color/wallet/interop/inspection.mjs) | An appointed observer checks the proved history, reconstructs the EPCIS ObjectEvent and signs the observation with a digest of the original capture. The reference attestation service pays for a separate anchor. The holder and reference reader agree on all ten checks after A closes. An anchor alone leaves the outcome unknown. |
| [Prepare the handover](claims.mjs) | An independent exporter signs an inventory of ten public files for the exact transfer. A separate keeper checks the claim and transfer before encrypting a note and close-up for that recipient. Each wallet returns the same signed result after a restart. |
| [Recover the package](../../../examples/one-color/wallet/interop/portable.mjs) | The exercise writes the public files, including the signed manifest, separately from the encrypted receipt and permit with ciphertext. Both providers stop. A new installation keeps the recipient key. The independent wallet and reference reader verify the files and compare reports. |
| [Check access](portable.mjs) | The public copy proves the signed history, inspection and photograph. The sealed receipt supplies both private acceptance decisions. The permit also needs a matching key, a valid time window and current permission. Opening inside the wallet and sending the checked document to the authorised application require separate approvals. |

The operator supplies the original passport and authority expectations, observer appointment, anchor, exporter, keeper, signed inventory digest, clock and proof roots independently. The two image copies are local files. A second copy must match the signed product image version, length and digest. The wallet derives its UHRP identifier locally. A missing optional promotion affects only that image.

The fixture uses sample photographs and a fictional report. The application receives private content only in memory after approval. The temporary files are removed on exit. The optional `--out` report excludes receipts, permits, ciphertext, private documents and keys. Previously disclosed copies cannot be recalled. Offline delivery leaves current control and spendability unknown. It never credits or spends a unit.

## What to check

The separate `npm run interop` exchange places the independent wallet on the controller side of edition 5. It also exercises portable evidence and recovery during alternating provider outages.

| Step | Expected observation |
| --- | --- |
| A issues and records the holder's hold. B publishes the inspection anchor. | The opposite site learns each change by pulling from its peer. An open hold blocks custody exit. |
| The custodian releases the hold and spends to the holder. | The wallet checks the original deployment, derives the destination, verifies both signatures and accepts the precise layout. Cancelling credit can be retried once. |
| A disappears during approval. The wallet starts with empty storage. | The outstanding approval fails. The retained key and sealed copy restore one unit through B. The public photograph and signed inspection can be checked without document permission. |
| The holder transfers the unit through B. | The buyer must accept separately. A lost signing response is recovered from the same SQLite record after both wallet and writer restart. One simulated submission follows. A late proof keeps the unit unavailable in this trial. |
| The buyer restores into empty Wallet Toolbox storage and places a hold. | The buyer opens the public photograph and a newly authorised document. The earlier grant fails. The old wallet cannot spend or re-import the transferred unit. |
| A restarts empty, then B goes offline and restarts empty. | An interrupted pull cannot establish current control. The buyer releases on A, places a hold on B and releases on A. A known disagreement survives restart and cannot be cleared by dropping one site. |

The [scenario](../../../examples/one-color/wallet/interop/run.mjs) checks the actual signed transactions and their order, previous spends, DPP and colour histories, inclusion proofs, admission, current output and the inspection anchor. At custody exit and after recovery it compares the app's signed owner view with the independent reading. It checks nine states, ten pulls and the final active state twice, at least one second apart. Each pull has a 15 second budget. Each fresh installation or replacement site has a 30 second recovery budget. These are local test limits.

Each managed exchange uses fresh holder and buyer keys. In the edition scenarios, the first three issuer-only deployments repeat until transfer. All final transaction identifiers change. Compare operations, amounts, decisions, evidence results and refusals across runs. Compare transaction identifiers and digests **within** a run. Timings include local validation. The [report](../../../examples/one-color/wallet/interop/report.mjs) excludes keys, private acceptance signatures, access grants, protected files and service credentials.

## Trust and scope

- [Device](device.mjs) keeps a disposable private key in memory. Restarting the wallet worker retains its SQLite file. Reinstallation allocates an empty file while the device keeps the same key. The operator loss case closes the entire device. A replacement account cannot recover that key.
- [Installation](installation.mjs) uses the [independent reader](../reader.mjs) to recheck the public history against pinned trust and private receipts. The trusted harness supplies the clock, endpoint selection, synthetic headers and entitlement. It scripts decisions over the device connection. A decision covers one authenticated review. Changing the review or losing a required service stops that request.
- [Proposal](proposal.mjs) derives operations, destinations, fees and signing payloads from the verified predecessor. Editions 1 to 7 fund spends from the carrier. Edition 8 uses [wallet-selected BRC-29 payments](payments.mjs) and a fixture rate of one satoshi per 1,000 bytes. The wallet checks the payment parents and ordered change before signing. The receiving wallet independently checks the layout.
- [Vault](vault.mjs) implements the subset of BRC-100 used by Wallet Permissions Manager and the BRC-207 colour module. It retains one unit, reserves its input and checks the final spend before returning signed bytes with `noSend`. A signed result is recoverable by the previous outpoint. An unresolved reservation blocks another signature. The provider cannot sign, and a holder instruction alone cannot spend the custodian's input.

The process boundary tests dependency isolation. The harness, installed code and scripted confirmation channel are trusted. There is no hosted application grant, automatic wallet discovery, live broadcast, miner observation or settlement claim. A real deployment needs an independently controlled wallet interface, authentication, durable key recovery, independent service trust and a production network policy. This test provides no production spending facility.
