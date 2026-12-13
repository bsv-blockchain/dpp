# Contributing

Use Node.js from [the repository pin](../../.nvmrc) and npm 11. Start at the repository root. Run subsequent commands in `services/dpp-registry`. The registry is an application. Keep shared wire formats, signing logic and verification rules in their public DPP packages.

## Start with a clean build

```sh
cd services/dpp-registry
npm ci --ignore-scripts
npm run verify
```

This checks TypeScript, compiles the service, runs the test suite and completes a local demo including the offline reader. The default suite runs without MongoDB or GS1 files. Tests that require them report skips until the prerequisites below are provided.

## Exercise integrations

| Command | Requirements and scope |
|---|---|
| `npm run test:integration` | Runs a temporary MongoDB replica set and a standalone refusal test. Use `MONGOMS_SYSTEM_BINARY` for an installed `mongod`, or let the test harness download a suitable server. Set `MONGOMS_RUNTIME_DOWNLOAD=false` to forbid downloads. |
| `sh scripts/test-recovery.sh --published` | Runs the [published recovery drill](docs/recovery.md#published-image) with Docker Compose. No host Node.js installation is required. |
| `npm run test:recovery` | Builds the current source and runs the same recovery checks using the pinned MongoDB image. |
| `npm run test:starter` | Requires a POSIX shell, curl, tar, network access and the [GS1 cache](README.md#signed-epcis-events). Fetches the public starter by its pinned SHA-512, installs its API in a temporary directory and exercises local discovery. The published template has no lockfile, so its indirect dependencies can vary. |
| `DPP_CHECK_HISTORY=1 node --import tsx --test test/release.test.ts` | With Git history available, compare shared contracts and fixtures to the published package source. The default tests check the local bytes against the release set and [additional input hashes](test/inputs.json) in a shallow checkout. |

Set `DPP_GS1_ARTEFACTS_DIR` before testing to include actual GS1 schema and context checks. An enabled integration suite should report zero skipped cases. Check the reports for a synthetic transaction independently of live network inclusion. Tests must never use a funded wallet, production database, live operator credentials or a broadcast service.

The [checks workflow](../../.github/workflows/registry.yml) checks recovery with the published image and the source build. It also runs the MongoDB tests and a network-isolated container check. The optional workflow input enables GS1 provisioning and the published starter. The workflow has read access only. No job releases a package or image.

## Changing behaviour

1. Reproduce the behaviour with the smallest public or synthetic example. Cover both success and refusal, including whether a failing request wrote anything.
2. Update the capability declaration, operator limits and [compatibility review](docs/compatibility.md) for user-visible changes. Keep validation, proof and offline results consistent for the same supplied evidence and trust policy.
3. For a dependency update, select the reviewed [release set](../../docs/reference/release-sets.md#compatibility-matrix). Review the signed formats, open contract changes and any new refusal cases. Verify the publication plan's dependency integrity before changing the lockfile. Update the release and publication plan references in [package.json](package.json). Reuse contracts and fixtures at the repository root. Pin only inputs missing from the release declaration in [the test manifest](test/inputs.json). Preserve third-party licences and attribution. Never vendor the GS1 downloads.
4. Run the appropriate integration checks, `npm audit` and the [container exercise](README.md#start-the-http-service). Record the source revision, environment and any skips when sharing results. Retain the original vector alongside a new version when the wire format changes.

Review [security boundaries](SECURITY.md) before sharing any report, log or sample.
