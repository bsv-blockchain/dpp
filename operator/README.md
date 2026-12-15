# Testing recovery by profile edition

Run from the root of a disposable checkout with the Node version in `.nvmrc`. Use an empty output directory. The exercise needs temporary local disk space and loopback HTTP. It uses disposable test identities, synthetic transactions, controlled dates and synthetic header roots. It never contacts a wallet bridge or broadcasts a transaction.

```sh
npm ci
npm run build
npm run test:shutdown:editions
```

The command prints the temporary results directory on success. To choose a location, set `DPP_RESULTS` to the absolute path of an empty directory. The runner refuses to overwrite existing reports. Install and build before disconnecting the host or using an offline environment. On macOS the runner uses `sandbox-exec` to restrict the collector to local connections and deny networking to readers. On Linux run it inside a network-isolated environment with only loopback. The Node socket trace checks the fixture calls. It cannot enforce isolation for unrelated software.

## Reading the reports

- `shutdown.json` contains the baseline, fault cases and 499, 500 and 501 state exports. Its terminal checks attempt an update, transfer, second retirement, new issue and v1 repair against the same retired output. Each spends it in isolation.
- `links.json` records separate histories for seven withdrawn profiles. Replay a row with its original and replacement BEEF packets, signed candidate and separately authenticated expectations. Both exact index keys must return the same single candidate. The final packet is a deliberately refused spend. Several examples reuse a label, so combining their indexes must yield ambiguity. The shorter `npm run test:shutdown` also runs these cases.
- `matrix.json` contains one result for every combination of edition, starting material and outage. The same signed snapshot is reused across the seven outage conditions for each edition. The collector exits and delivery files are removed before each reader receives one case over standard input. Repeated inputs still run in fresh processes.
- `pins.json` records the public trust configuration, source snapshot, synthetic roots, retained inventory and checkpoints used to check the run. The parent alone compares the recovered transaction IDs with the expected snapshot. The two-leaf test proofs use a fixed sibling. The baseline retains its original single-leaf proofs.
- `refusals.json` lists the separate negative controls. Each must refuse before a signature. Some checks, including a proposed prefix of a valid archive, run after authorised restoration.
- `transport.jsonl` and `base-transport.jsonl` record socket events. `summary.json` distinguishes reader launches, distinct input packets and successful actions. A successful exit means the observed results met the assertions, including expected refusals.

## What the exercise establishes

Each edition uses a separate history with the same example product URL. A v2 issue and two transfers represent an existing history after a co-operative handover. The withdrawn declarations are synthetic historical inputs with unknown schema validity. They do not establish permission to create or transfer those records today.

The original domain and its evidence target are separate HTTP listeners on loopback. A real local peer supplies the replica through GASP. Issuer files, registry claims and private backup availability are modelled by withholding their replies. The collector records available responses before closure. Readers use those responses offline. The wallet case tests the owner selector without an identifier or transaction. A successful bare-key lookup needs a populated index and an unambiguous origin.

The archive and replacement cases assume separately provisioned trust, protected material and a functioning holder wallet. The test creates those inputs locally. Only the replacement reader can request a synthetic signature. Its pre-authorised publisher, mandate and historical policy are checked before signing. The migration from `general@1` requires additional facts for `general@2`. The authorised archive binds the attachment in the retention inventory. The signed public payload has no attachment commitment in these examples. Profile checks compare retained documents with the installed reference versions and use the installed validators.

Snapshot agreement establishes recovery of a particular source copy. Latest state, external credential authority and credential status remain unknown. An offline successor shows local input authorisation under the test policy. It gives no assurance of a currently unspent output, funding, propagation or confirmation. The exercise cannot establish continuity under independent administration, public DNS availability, legal ownership or physical authenticity.
