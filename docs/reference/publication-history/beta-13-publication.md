---
hidden: true
---

# Beta.13 publication receipt

The four runtime packages in `dpp-release-2026-12` were published to public npm under `latest` on 11 December 2026. All four downloaded archives match the approved bytes. Their signed provenance identifies the same GitHub Actions workflow and source commit.

| Package | Version | Published at (UTC) | Provenance |
|---|---|---|---|
| `@bsv/dpp-protocol` | `0.3.0-beta.11` | 10:33:00.266 | [npm attestation](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-protocol@0.3.0-beta.11) |
| `@bsv/dpp-profiles` | `0.3.0-beta.11` | 10:34:52.387 | [npm attestation](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-profiles@0.3.0-beta.11) |
| `@bsv/dpp-overlay` | `0.4.0-beta.14` | 10:44:48.195 | [npm attestation](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-overlay@0.4.0-beta.14) |
| `@bsv/dpp-credentials` | `0.2.0-beta.7` | 10:47:38.747 | [npm attestation](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fdpp-credentials@0.2.0-beta.7) |

## Publication record

| Evidence | Value |
|---|---|
| Source | [`36d8655ac17022a52588e78b71baf7632c1e6ac1`](https://github.com/bsv-blockchain/dpp/commit/36d8655ac17022a52588e78b71baf7632c1e6ac1) |
| Inputs | [Release set](https://github.com/bsv-blockchain/dpp/blob/36d8655ac17022a52588e78b71baf7632c1e6ac1/release/dpp-release-2026-12.json) and [conformance selection](https://github.com/bsv-blockchain/dpp/blob/36d8655ac17022a52588e78b71baf7632c1e6ac1/conformance/selections/dpp-release-2026-12.json) |
| Approved plan | [Original JSON](beta-13-publication-plan.json) with SHA-256 `3fb065323c5ee78faf13bc5ec7abb51c1a4bfbdfc63ee0ea99a6f45de13adba3` |
| Toolchain | Node `22.23.4` and npm `11.19.0` |
| GitHub Actions | [Dry run](https://github.com/bsv-blockchain/dpp/actions/runs/48751389514), [first publication run](https://github.com/bsv-blockchain/dpp/actions/runs/48763105035), [second](https://github.com/bsv-blockchain/dpp/actions/runs/48763949553) and [third, with the registry consumer verification](https://github.com/bsv-blockchain/dpp/actions/runs/48765344648) |

The dry run, all three publication runs and a clean local checkout produced the same plan from the same revision. It records each archive's byte length, SHA-256 and npm SHA-512 integrity. The transparency log that records provenance answered with errors during the publication: the first run stopped before uploading anything, the second uploaded protocol and profiles and stopped at the overlay, and the third recognised those two, uploaded overlay and credentials, and passed the public consumer checks. No archive was uploaded twice. A separate installation from the registry verified the npm registry signature and the provenance attestation of each package.

## Verification

Use the recorded Node and npm versions. Set the file creation mask before cloning so that file modes in the packed archives match the publication build.

```sh
umask 022
git clone https://github.com/bsv-blockchain/dpp.git dpp-beta-13
cd dpp-beta-13
git switch --detach 36d8655ac17022a52588e78b71baf7632c1e6ac1
npm ci
node scripts/release-candidates.mjs release/dpp-release-2026-12.json
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

The archive check ends with `Every npm tarball matches the candidate bytes.` and the consumer check ends with `Every sentence above holds.` Compare the generated `release/publication-plan.json` with the [archived plan](beta-13-publication-plan.json). Keep logs outside the checkout so the plan records a clean source tree.

The [installation guide](../../packages/README.md#install-from-npm) lists the four runtime dependencies. The application starter `@bsv/create-dpp-app@0.1.0-beta.5` was published the same day from the same revision, at 11:28:28.549 UTC. It pins the four versions above, and its archive has SHA-256 `ea906e50fb4a5dcc4ae37a1be424968f976518cf753afcc890b7cdb9e166ae87`. A project created from it out of the public registry, with an empty npm cache, installed those four versions on `@bsv/sdk@4.1.2` and passed its own tests. [Starter dry run](https://github.com/bsv-blockchain/dpp/actions/runs/48767222730) · [Starter publication](https://github.com/bsv-blockchain/dpp/actions/runs/48772113080) · [Signed starter provenance](https://registry.npmjs.org/-/npm/v1/attestations/@bsv%2fcreate-dpp-app@0.1.0-beta.5)

The [release guide](../release-sets.md) records the operator images and their publication status. The images of this set were published later the same day from the same revision, under the same plan digest ([image publication](https://github.com/bsv-blockchain/dpp/actions/runs/48788627959)).
