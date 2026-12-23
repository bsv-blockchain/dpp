# Measure local 1Color provider capacity

Use this exercise to size a serial workload and check whether a replacement can reconstruct every signed state. It runs the [preview providers](../../../packages/dpp-overlay/experimental/oneColor/README.md) and the [second HTTP reader](../../../conformance/one-color/README.md). The [two-operator exercise](../providers/README.md) covers separate administrations.

## Reproduce a run

Use Node 22.19 or newer, npm, Git and tar. Work from the repository root. Output goes to a fresh directory. Keep the records private.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run capacity:1color -- --assets=8 --routes=1000 --out=../volume-small
npm run capacity:1color -- --offline --assets=1000 --routes=100000 --out=../volume-large
npm run capacity:1color -- --replay=../volume-large
```

The first run may need the npm registry for two locked installations. Use `--offline` once those dependencies are cached. The runner rebuilds the [wallet handover](../wallet/handover/README.md) and checks its pinned archive digest and file inventory. In a temporary copy it then installs the freshly compiled HTTP host, synchroniser and colour provider. It checks all three files against [the trial's digests](report.mjs). Replay also recognises the earlier build with the synchroniser from the archive. It rejects a mix of files from the two builds. The separate reader installation uses its own lock without DPP packages. No separate grant, public discovery, live wallet, network fee quote or transaction broadcast is required. Both services bind to loopback.

## Signed workload

Choose 1 to 1,000 passports. The runner processes **one group of up to 64 at a time**. The first item of each group goes through issue, hold, release, transfer and retirement. The others stop after issue. At 1,000 assets this means 16 groups and 1,064 transactions. A new group uses fresh stores. This measures repeated independent batches. It gives no concurrent capacity guarantee.

1. Generate distinct General items with disposable wallet fixtures, unique synthetic funding and change. Verify each signed history with the private acceptance evidence. Store only the public pins and base64 BEEFs in a temporary file and read it back. The synthetic header roots stay separate.
2. Start empty passport and colour services. Check cold discovery, the missing service and a mismatched scope. Submit each signed transaction to the two services in sequence. Authenticate the history, historical admission and current output independently. Check that a foreign point returns nothing and a mismatched service fails. Repeat a spent deployment and confirm that it stays spent.
3. Start two empty replacement services in reverse enrolment order. Pull passport histories with GASP and repair, then replay each colour log. Repeat both pulls. Stop the two original listeners and check that both have become unavailable.
4. Give the second reader only public endpoints, trusted pins, public funding evidence and test roots. Withhold a root and require refusal. Restore it and compare every transaction, proof height, spent predecessor, admission and spendable output. The public reader must leave private acceptance undisclosed.

**Retirement checks.** The current colour provider must report `admitted` for a recorded spend with no successor. Resubmitting the same retirement must report `duplicate` on the original service and again on its replacement after shutdown. Both keep the same history. Require the exact consuming transaction, signed DPP retirement, historical membership and absence from the current set. Never reissue or credit a unit from a header or an empty lookup alone.

The wallet and operator preview.1 builders [restore the reviewed provider files](../preview-1/provider.mjs) in their temporary build directories. Those archives retain the old refusal warning for a recorded retirement. Replay checks `dpp-volume@1` observations against that earlier behaviour and `dpp-volume@2` against the corrected provider and both replay checks.

## Routing workload

Choose 1 to 100,000 synthetic IDs. For a larger run the runner also measures 1,000 first. This separate SQLite model groups the same deterministic names as the [discovery model](../../../conformance/one-color/capacity.mjs) and computes each real coverage digest. It validates a full capability document for each group and registers an ID to group mapping. A conflicting batch must roll back. After reopening the database read-only, it looks up every ID in reverse order, checks the scope and confirms absence of the interrupted addition. No synthetic ID is submitted to either provider. These timings exclude HTTP, signing, proof checks and SHIP or SLAP advertising.

## Interpret the records

- `observations.json` records signed transaction identifiers, sizes, synthetic proof heights, returned membership, fees and measured intervals. `summary.json` binds these observations by digest. Replay checks the structure, counts, time bounds, coverage, membership and arithmetic and compares the saved summary. It cannot authenticate replaced files or recheck signatures. Rerun the workload for that.
- Times are milliseconds from a monotonic clock. Percentiles use nearest rank. Paired throughput divides the number of transactions by summed DPP and colour submission time. It excludes signing, public reads, duplicate delivery and synchronisation. Deployment times cover the initial colour submission including provision of the asset service. Verified reads include a passport lookup, both membership queries and local verification.
- Rebuild time starts before construction of the replacement pair and ends after the first two pulls. Repeat pulls and the later independent read are separate. Sums across groups describe serial work. A rebuilt in-memory store provides no durability promise.
- Signed transaction bytes, proof bytes, BEEF bytes and the compact retained file overlap. Never add them as storage costs. Database bytes describe the synthetic route table only. The fixture rate of one satoshi per 1,000 bytes exercises the funded layout. Live fees, operator costs and sustained concurrent load remain unmeasured.

All wallets, funding and proof roots are test fixtures. Wallets approve scripted actions in isolated cases. The providers possess no wallet keys. The installations share a machine, process and administrator. Local membership leaves settlement and global spendability unknown.
