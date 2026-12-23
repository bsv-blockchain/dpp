---
hidden: true
---

# Beta.14 publication receipt

On 12 December 2026 at 08:26:33 UTC, npm published `@bsv/dpp-overlay@0.4.0-beta.15` under `latest`. It is the only new npm archive in `dpp-release-2026-12-2`. Protocol and profiles remain at `0.3.0-beta.11` and credentials at `0.2.0-beta.7`. Their archives match the [earlier publication](beta-13-publication.md).

The published application starter `0.1.0-beta.5` still selects overlay beta.14. The source starter `0.1.0-beta.6` is unpublished. The registry preview has its own [compatibility entry](../release-sets.md#compatibility-matrix).

## Publication record

| Evidence | Value |
|---|---|
| Source revision | [`55a4aaa08025d96fee45616f63a1ca480f47c559`](https://github.com/bsv-blockchain/dpp/tree/55a4aaa08025d96fee45616f63a1ca480f47c559) |
| Build tools | Node `22.23.4` and npm `11.19.0` |
| [Approved plan](beta-14-publication-plan.json) SHA-256 | `7ed54f3d9d7d47698522ae28b1497f54e775a1e62927eabe9cc58428acdac801` |
| npm | [Dry run](https://github.com/bsv-blockchain/dpp/actions/runs/48951340335), [publication](https://github.com/bsv-blockchain/dpp/actions/runs/48951783826) and [signed provenance](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-overlay@0.4.0-beta.15) |
| Overlay tarball SHA-256 | `3d96af2d4bae599f2db0587da74f2551debe2cd1ae376fea06d8e02aa4c7d06d` |
| Operator images | [Dry run](https://github.com/bsv-blockchain/dpp/actions/runs/48952689960) and [publication](https://github.com/bsv-blockchain/dpp/actions/runs/48953714170) |
| `ghcr.io/bsv-blockchain/dpp-index` | `sha256:182325f574f1e39305386900d59b79acf18ddb3740e818c7e58ab0243d302b27` |
| `ghcr.io/bsv-blockchain/dpp-validator` | `sha256:05f1785744d4051dfb13285104c88801483793a3f2c3d64664b9f7e04042cbb0` |

Both image manifests cover `linux/amd64` and `linux/arm64`. The workflow pulled the published images by digest on `linux/amd64`, checked their contents and passed all 171 delivery comparisons. The reports are in `deploy/evidence/image-contents.json` and `deploy/evidence/delivery-parity.json` in the checkout containing these pins.

## Verification

Use the source revision in the approved plan. Recording the image digests changes the declaration's SHA-256. Later documentation changes can also change packed files. The [compatibility matrix](../release-sets.md#compatibility-matrix) distinguishes the published source from the current declaration.

```sh
umask 022
git clone https://github.com/bsv-blockchain/dpp.git dpp-december-maintenance
cd dpp-december-maintenance
git switch --detach 55a4aaa08025d96fee45616f63a1ca480f47c559
npm ci
node scripts/release-candidates.mjs release/dpp-release-2026-12-2.json
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

Compare `release/publication-plan.json` with the approved plan above. Check all four npm archives against their integrity values and stop on any difference. Use the two image digests above when checking the operator preset. Publication alone establishes no hosted deployment or product qualification.
