# Releases

For a new installation, start with the [published npm packages](packages/README.md#install-from-npm). Use the matching [publication receipt](reference/release-history.md) to check the service images. The [current source set](reference/release-sets.md#the-current-set) may be ahead of npm.

## Upgrade an existing installation

1. Find the versions in your lockfile or deployment configuration. Use [release history](reference/release-history.md) to identify the matching release set and publication receipts.
2. Read the [changelog](changelog.md) for each release since yours. Changes under **Unreleased** may only be available in the source repository.
3. Check the [compatibility matrix](reference/release-sets.md#compatibility-matrix) for the versions to install together.
4. Follow the [upgrade guide](migration.md) to rehearse the migration before rolling it out.
