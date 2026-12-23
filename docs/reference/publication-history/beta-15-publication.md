---
hidden: true
---

# Beta.15 publication receipt

> Archived release. The [beta.16 receipt](beta-16-publication.md) records the 23 December 2026 publication.

On 13 December 2026 npm published the four runtime packages in `dpp-release-2026-12-3` under `latest`. This set adds optional [BSVA `did:bsv` issuers](../../learn/dids.md) for lifecycle claims. Pin the versions you use and retain your lockfile.

## Publication record

| Evidence | Value |
|---|---|
| Source revision | [`58df0b2f462f1a063a6a69de271809e81ff610e8`](https://github.com/bsv-blockchain/dpp/tree/58df0b2f462f1a063a6a69de271809e81ff610e8) |
| [Publication plan](beta-15-publication-plan.json) SHA-256 | `e793e55b4d15d98593a16d343294dfbbd1eb1d8fa5ebf05649be7f19b9991c36` |
| Workflow archives | [Earlier run](https://github.com/bsv-blockchain/dpp/actions/runs/49100906346) and [publication run](https://github.com/bsv-blockchain/dpp/actions/runs/49101209476) contain identical plans and runtime packages. |

The package names link to the signed npm attestations. All times are UTC on 13 December 2026.

| Package and version | Published | Archive SHA-256 |
|---|---|---|
| [`@bsv/dpp-protocol@0.3.0-beta.12`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-protocol@0.3.0-beta.12) | 11:04:09 | `d24165709519d60dee6a0d883f67820c6afc5cb9ff960464fe4a6d9369dd1983` |
| [`@bsv/dpp-profiles@0.3.0-beta.12`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-profiles@0.3.0-beta.12) | 11:10:54 | `24eec1713ccf9bb3862d94404213036b6695257104d83f10ebfcead8a6be7ef0` |
| [`@bsv/dpp-overlay@0.4.0-beta.16`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-overlay@0.4.0-beta.16) | 11:13:15 | `b4f1584e3b22693bcf47f689e03e769f4f8cad1cc7595c499e7476f49f41b251` |
| [`@bsv/dpp-credentials@0.2.0-beta.8`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-credentials@0.2.0-beta.8) | 11:15:36 | `b52b5e40d54cd9d19d7342669ce5d6aa7e8a0d532730d8b9e89c656db9bb3bfb` |

The published starter `0.1.0-beta.5` still selects overlay beta.14. Operator images have their own publication process. The [12 December image pins](beta-14-publication.md) belong to the previous set.

## Verification

Use a clean checkout of the source revision above. The receipt and its plan are kept in the later documentation. Set `umask 022` before cloning. With Node `22.23.4` and npm `11.19.0`, run the following commands from the checkout root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/release-candidates.mjs release/dpp-release-2026-12-3.json
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

Compare `release/publication-plan.json` byte for byte with the archived plan. Its set and selection digests refer to the files at the recorded source revision. The archived set has since been marked `superseded`.

The 15 December reproduction matched the plan and all four public archives. The registry signatures, npm publication attestations and signed build provenance verified for each package. The provenance identifies `.github/workflows/publish.yaml` on `refs/heads/main` at the revision above.
