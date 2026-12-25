# Releases

For a new installation, use the [published npm packages](packages/README.md#install-from-npm) and [operator image digests](reference/release-sets.md#compatibility-matrix) for `dpp-release-2026-12-6`. The [beta.17 receipt](reference/publication-history/beta-17-publication.md) identifies both source revisions and the checks on each delivery.

## Upgrade an existing installation

1. Find the versions in your lockfile or deployment configuration. Use [release history](reference/release-history.md) to identify the matching release set and publication receipts.
2. Read the [changelog](changelog.md) for each release since yours. Changes under **Unreleased** may only be available in the source repository.
3. Check the [compatibility matrix](reference/release-sets.md#compatibility-matrix) for the versions to install together.
4. Follow the [upgrade guide](migration.md) to rehearse the migration before rolling it out.
