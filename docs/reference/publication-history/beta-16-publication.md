---
hidden: true
---

# Beta.16 publication receipt

> Archived release. See the [beta.17 receipt](beta-17-publication.md) for the next publication.

On 23 December 2026 npm published the four runtime packages in `dpp-release-2026-12-4` under `latest`. This beta adds evidence recovery and replica comparison. See the [installation guide](../../packages/README.md#install-from-npm) for exact versions and the [migration guide](../../migration.md#test-evidence-recovery-and-replica-comparison) for existing deployments.

## Publication record

| Evidence | Value |
|---|---|
| Source revision | [`662d063b5e37a25ad48f705a654a0723fcd14b09`](https://github.com/bsv-blockchain/dpp/tree/662d063b5e37a25ad48f705a654a0723fcd14b09) |
| [Approved plan](beta-16-publication-plan.json) SHA-256 | `fe764c02cc13908dac560c972d07e718278f2e126de4c2317dce98ace2eef3e6` |
| Workflow archives | The [dry run](https://github.com/bsv-blockchain/dpp/actions/runs/51219437365) and the [publication run](https://github.com/bsv-blockchain/dpp/actions/runs/51223477428) produced identical plans and npm archives. |

Each package links to its signed npm attestations. Times are UTC on 23 December 2026. The approved plan also records archive sizes and npm integrity values.

| Package and version | Published | Archive SHA-256 |
|---|---|---|
| [`@bsv/dpp-protocol@0.3.0-beta.13`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-protocol@0.3.0-beta.13) | 02:23:42.750 | `c1865c93ef17a87db22d94c5c2ba6ff3d56df4100f4323d8a5fc357e5e85e66e` |
| [`@bsv/dpp-profiles@0.3.0-beta.13`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-profiles@0.3.0-beta.13) | 02:26:24.643 | `b34e11d4209037e758ae38326877b91524ee362ea22594faba41a0fd300fd0d9` |
| [`@bsv/dpp-overlay@0.4.0-beta.17`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-overlay@0.4.0-beta.17) | 02:29:46.531 | `06eba5b836169ab58d5a4e0f67988028afb564e44864603603b00cfad5516a59` |
| [`@bsv/dpp-credentials@0.2.0-beta.9`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-credentials@0.2.0-beta.9) | 02:31:16.786 | `798c33f9d8fd41cd2a6b587046fbbe3c6f49a596dc0f2ac2e28e86db93ead311` |

The [index and validator images](../release-sets.md#images) were built on 15 December from an earlier revision. Use their image digests when checking an operator deployment.

## Application starter

[`@bsv/create-dpp-app@0.1.0-beta.8`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fcreate-dpp-app@0.1.0-beta.8) pins the four versions above. The [starter dry run](https://github.com/bsv-blockchain/dpp/actions/runs/51229097782) installed them from public npm and passed all 437 tests in the generated application.

The starter has a separate publication workflow, `.github/workflows/publish-starter.yaml`. Its archive has SHA-256 `82e06547555514223b919c6c97d91b1878d1b7fa666d0387b1942b629341a0e9`. See [Create an application](../../packages/create-dpp-app.md#create-your-project) for installation and setup.

## Verification

The four runtime archives on npm matched the approved plan byte for byte and passed the consumer installation checks. npm verified their registry signatures and attestations. Their provenance identifies `.github/workflows/publish.yaml` on `refs/heads/main` at the source revision above.

To reproduce the checks, set `umask 022` before cloning. Use a clean checkout of the source revision with Node.js `22.23.4` and npm `11.19.0`. Run these commands from the checkout root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/release-candidates.mjs release/dpp-release-2026-12-4.json
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

Compare the resulting `release/publication-plan.json` with the [archived plan](beta-16-publication-plan.json) byte for byte. The release set and selection digests refer to the files at the recorded source revision.
