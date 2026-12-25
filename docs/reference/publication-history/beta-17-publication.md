# Beta.17 publication receipt

[`dpp-release-2026-12-6`](../release-sets.md#the-current-set) adds product catalogues, network-specific issuer checks, optional W3C passport issuance and revocation, and [experimental UNTP exchange](../../interoperability/README.md#experimental-passport-exchange). See the [installation instructions](../../packages/README.md#install-from-npm) or [upgrade an existing app](../../migration.md#upgrade-to-the-current-beta). This beta retains the native wire formats and required conformance claims.

## Source revisions

| Delivery | Source revision | Approved plan SHA-256 |
|---|---|---|
| Four runtime packages | [`5d6f53a3fcef7938984fb7ab80e26be476a7df2b`](https://github.com/bsv-blockchain/dpp/commit/5d6f53a3fcef7938984fb7ab80e26be476a7df2b) | [`8b83f135b986c4bebdc99f18ec2085a1d9f227bd609184a9c72fb1973227d39f`](beta-17-publication-plan.json) |
| Index and validator images | [`db257fb0ac3567d6544e3cf393a9edb237e40084`](https://github.com/bsv-blockchain/dpp/commit/db257fb0ac3567d6544e3cf393a9edb237e40084) | [`148c77555a7b664c19286ad51b4df8521700b447b4c6467e209b24727550689b`](beta-17-image-plan.json) |

The starter and images use the second revision. It updates the RDF parser dependencies in the starter and validator. Only the source revision differs between the two plans. The runtime archives at both revisions match the four packages on npm byte for byte.

## Public npm packages

The [runtime rehearsal](https://github.com/bsv-blockchain/dpp/actions/runs/51626392254) and [publication](https://github.com/bsv-blockchain/dpp/actions/runs/51631338011) produced identical npm archives and plans. The [starter rehearsal](https://github.com/bsv-blockchain/dpp/actions/runs/51704754831) tested the four public versions in a generated app. All 485 app tests passed. The [starter publication](https://github.com/bsv-blockchain/dpp/actions/runs/51709151859) produced the same starter archive as the rehearsal.

At verification, `latest` selected each version below. Each package links to its signed npm attestations.

| Package | Published in UTC | Archive SHA-256 |
|---|---|---|
| [`@bsv/dpp-protocol@0.3.0-beta.14`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-protocol@0.3.0-beta.14) | 2026-12-24 17:31:34.855 | `7c6a8f85bff143cab6463f6085ce153cdf17b15feeca86aa93b884c6a1f5456c` |
| [`@bsv/dpp-profiles@0.3.0-beta.14`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-profiles@0.3.0-beta.14) | 2026-12-24 17:33:27.436 | `21501ea0131352260c5f37f3eb5c0d9664c3c6935848ae7c60a7f88759f20c49` |
| [`@bsv/dpp-overlay@0.4.0-beta.19`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-overlay@0.4.0-beta.19) | 2026-12-24 17:35:48.101 | `df687b4b55ab2d9620b501978867c078661fa701b0cf9eddc9706a164749a9c0` |
| [`@bsv/dpp-credentials@0.2.0-beta.11`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-credentials@0.2.0-beta.11) | 2026-12-24 17:38:39.786 | `3b8fae4e95d4840adb0971db9c4be122588be7b3c41518ee749da3458022deee` |
| [`@bsv/create-dpp-app@0.1.0-beta.10`](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fcreate-dpp-app@0.1.0-beta.10) | 2026-12-25 02:32:52.911 | `bcbaa5dc7518e03649344c00abaaae81c15c3859651dda507772c38b04781014` |

## Operator images

The [image rehearsal](https://github.com/bsv-blockchain/dpp/actions/runs/51704763079) and [publication](https://github.com/bsv-blockchain/dpp/actions/runs/51709157647) used the image plan above. Both tags on GitHub Container Registry resolved to the recorded digests. Each index includes `linux/amd64` and `linux/arm64`. Use the [Compose preset](../../operate/README.md) with its digest pins.

| Version tag | OCI index digest |
|---|---|
| `ghcr.io/bsv-blockchain/dpp-index:0.4.0-beta.19_2026-12-6` | `sha256:67e1c861db0be2776fba7c16d0a99406ae87fe4a1e0b01329e81b62dc4395d94` |
| `ghcr.io/bsv-blockchain/dpp-validator:0.3.0-beta.14_2026-12-6` | `sha256:4a205bfa75f0c840cff1470771ea5ac2b29d699c725ca63142d16a3adb27a0db` |

The publication workflow checked file contents and ran 172 delivery checks against the published images on `linux/amd64`. The validator matched all 80 reference cases. Both platforms' manifests and configuration labels were verified. The optional registry follows its own release cycle. Hosted deployments can run different versions.

## Verification

npm verified the package signatures and attestations. The provenance identifies `.github/workflows/publish.yaml` for the four runtime packages and `.github/workflows/publish-starter.yaml` for the starter, both on `refs/heads/main` at their respective revisions.

To reproduce the runtime plan, set `umask 022` before cloning. With Node.js `22.23.4` and npm `11.19.0`, run these commands in a clean checkout of the runtime revision.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/release-candidates.mjs release/dpp-release-2026-12-6.json
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

Compare `release/publication-plan.json` byte for byte with the archived runtime plan. Repeat at the image revision and compare with the image plan. The later change recording the image digests updates the declaration, so use the original revisions for those comparisons.

To reproduce the starter check, use a clean checkout of the image revision and the same toolchain.

```sh
npm ci
npm run build
npm test -w @bsv/create-dpp-app
npm run starter:check -- --registry-dependencies
```

Compare the printed starter archive SHA-256 with the npm table. Generated apps resolve their own transitive dependencies. Keep the lockfile for the installation you tested.
