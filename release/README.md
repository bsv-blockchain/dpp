# The release set

**Experimental prerelease:** For implementation and interoperability testing. APIs may change significantly before a stable release. Pin exact package versions and retain your lockfile. This package is not declared production-ready. Package versions are separate from the specification, wire-format and frozen profile versions they implement.

A release of this standard is a set: the four runtime packages at the versions that implement one set of wire contracts, the selected custody profile, the runtime and the fixtures and schemas checked against them. The source candidate [`dpp-release-2026-12-4.json`](dpp-release-2026-12-4.json) adds evidence recovery and replica comparison. Its [index and validator images](../docs/reference/release-sets.md#images) are available on GHCR. Its npm packages remain candidates. The earlier [`dpp-release-2026-12-3`](archive/dpp-release-2026-12-3.json) is available on npm ([13 December receipt](../docs/reference/publication-history/beta-15-publication.md)). The [release guide](../docs/reference/release-sets.md#the-current-set) says what each carries. Every superseded set is kept, byte for byte, under [`archive/`](archive/), with the selection that qualified it under [`archive/selections/`](archive/selections/). [Release history](../docs/reference/release-history.md) is the one record of earlier sets and their publications: when each was published, what it published, and its receipt and approved plan. [`release-set.schema.json`](release-set.schema.json) is a set's shape, and `conformance/check.mjs` holds the current set to the repository: every package version to its manifest, every wire version to what the reference exports, the runtime to the root, every artefact digest to its file, the support declaration of every entry point to the built package, and the selection it names to the ledger. It notes each archived set and selection as history, and refuses a superseded set or selection left outside the archive. A changed wire contract or profile is a new set with a new identifier, never an edit of a frozen one, and `conformance/pin-sources.mjs` re-records the current set's artefact digests after a reviewed change.

The convention for a publication tag in this repository is `v0.1.0-beta.N` at its source revision, where N is its receipt's number, with a GitHub pre-release that names the set and links the receipt. The `0.1.0` labels the repository before version 1.0; it is not a package, specification or wire version.

When no set is named, every script below selects the current set, the newest file in this directory whose status is not `superseded`. None reads `archive/`, so a stale default cannot pack versions the tree has moved past.

## Candidates, the consumer and the bundle

```
node scripts/release-candidates.mjs      # builds from an empty dist/, packs the selected packages into release/candidates/, records digests in release/candidates.json
node scripts/consumer-check.mjs          # verifies the tarball bytes against the record, then installs exactly those tarballs into a temporary project outside this checkout and checks them
node scripts/implementer-bundle.mjs      # assembles the specifications, contracts, fixtures and conformance material as a portable archive with a digest manifest
```

The packer refuses a set that is not a candidate, a package whose manifest version differs from the set's, and a manifest that does not export an entry point the set names. It copies the repository's `NOTICE` and `PATENTS` into each package that publishes them, because the pack runs no script, and refuses an archive that lacks one or the licence. It records the source revision and whether the tree was clean, the SHA-256 of the set file itself, the selection the set names as its qualification gate, the images the set declares with their digests, and for each tarball its SHA-256 and npm integrity, so an approval refers to concrete bytes rather than a branch. The consumer check first holds every tarball in `release/candidates/` to that record: a missing candidate, an unexpected file, a changed byte or a mismatched integrity is a refusal before anything is installed, and `conformance/test/release-scripts.test.mjs` exercises each refusal. It then installs the candidates into a fresh project as the external consumer of `spec/conformance.md` §2: development dependencies omitted, no workspace links and no path back to this checkout; every runtime entry point the set declares imported, including the `@bsv/dpp-credentials` subpaths; the reader path run on the version 2 chain and the acceptance record; the profile manifests, generated schemas, GS1 schemas, VSC artefacts and EPCIS artefacts read from inside the packages; the declarations of all packages and the `@bsv/dpp-credentials` subpaths type-checked by a strict TypeScript project; the licence file and the repository's `NOTICE` and `PATENTS` present in each tarball; no private, test or environment file inside any tarball; and, in projects of their own, the protocol package alone running the lifecycle offline and the index alone starting its `dpp-index` command, neither with an engine library of the validator service. Each sentence names the assertion it made, so a reader sees what was covered rather than a summary. CI runs both on every change (`consumer` job), builds and smokes the image (`image` job), and holds the images to the packed packages (`delivery` job).

The bundle is what an independent implementer receives: `spec/`, `contracts/`, `fixtures/`, the conformance baselines, ledger, schemas and selections, the licence and the implementer documentation, with a manifest naming the release set and its digest, the source revision, and the SHA-256 of every file. It carries no reference runtime code, and it is distributable without npm.

## Publication

The selected npm candidates are published by `.github/workflows/publish.yaml`, run manually with `dryRun` defaulting to `true`. It publishes through npm trusted publishing with GitHub OIDC, always with provenance, and no package is published by hand. The app starter, which pins a set, has its own workflow, `publish-starter.yaml`, on the same terms. Nothing publishes on merge. The workflow builds, type-checks, tests, packs, checks an external consumer, qualifies the selected claims, and builds and smokes the operator image before preparing publication.

The workflow publishes npm packages only. The images have a workflow of their own, [below](#images). A successful npm publication alone does not change the release set to `released` or establish deployment readiness.

### Review the exact plan

After packing and qualification:

```sh
node scripts/publish-candidates.mjs
```

This is read-only with respect to npm. It writes `release/publication-plan.json` locally and prints its SHA-256. The plan binds the source revision, source state, package versions and archive digests, release set digest, selected qualification file digest, public registry, npm tag and provenance. It does not bind the changelog, so release notes can be corrected after approval without voiding the plan. Each approved plan is archived byte for byte with its receipt under `docs/reference/publication-history/`; reproduce an earlier plan from its original source revision, never from a later one. The tag is the set's `distTag`: before version 1.0 every set publishes to `latest`, so a plain install gets the newest beta; from 1.0, `latest` carries stable releases only and prereleases publish to `next`. Sets published before this field existed went to `next`. Publishing to `latest` does not claim version 1.0 readiness. Consumers pin exact versions.

Review the source diff, qualification output, plan and tarball contents. Commit and push require separate approval before a GitHub Actions dry run can reproduce the committed revision. The approved publication digest must come from the final committed source: working-tree candidates are useful for testing but the publisher refuses to publish them. Packing the same committed source with the pinned toolchain must reproduce the plan before execution can proceed.

After explicit approval of that exact plan, rerun the workflow on the same revision with `dryRun: false` and `approval` set to its SHA-256. The publisher checks the digest before making an external write. It checks every existing npm version before publishing anything, then publishes in dependency order. Publication failure stops the run and is never silently interpreted as success.

### Authentication and provenance

The workflow uses Node 22 and npm 11.19.0. Use the same toolchain for local packing: compression differences across Node versions can change archive digests even when every packaged file is identical. Do not weaken the archive comparison to bypass a mismatch. Publication authenticates with GitHub OIDC trusted publishing for organisation `bsv-blockchain`, repository `dpp` and workflow filename `publish.yaml`, with no named deployment environment and no `NPM_TOKEN`. Configure that trusted publisher on each package. npm configures one only on a package that already exists, so a set that introduces a new package name needs a maintainer decision on that name's first publication before its dry run. Do not put credentials in source files, plans or logs.

Every publication carries npm provenance, which requires public source access and a supported hosted CI runner; the publisher refuses to execute outside the workflow on the public repository. See the [npm provenance prerequisites](https://docs.npmjs.com/generating-provenance-statements/) and [trusted publishing guide](https://docs.npmjs.com/trusted-publishers/).

### Partial publication and registry verification

After an upload succeeds, the publisher waits up to ten minutes per package for verified registry availability, with 15-second polling and progress messages. Only metadata or archive 404 responses are retried in this post-upload wait. The full identity, npm integrity, SHA-256 and archive-size checks still apply. Other HTTP failures, network errors and byte mismatches stop the release. Prepublication checks remain strict, including an existing version whose archive cannot be retrieved.

A timeout means publication may still be processing. Retain the plan and archives, verify the registry result and resume the same approved revision once matching bytes are available. The wait does not upload again or advance to dependent packages before verification. This handles the propagation delay observed during beta.2 publication, whose original workflow needed four resumptions.

If a publish fails, retain the plan and archives. Rerun the same approved plan and revision. An existing version is skipped only when both its registry integrity and downloaded archive match the approved SHA-256, SHA-512 integrity and size. A version with different bytes is a conflict, never a successful retry. Authentication, rate-limit, server and network errors stop the check; only a registry 404 means absent. Existing tags are not moved by recovery.

After publication, run:

```sh
node scripts/publish-candidates.mjs --verify-registry
node scripts/consumer-check.mjs --registry
```

The second command installs exact versions from public npm in a fresh directory with a fresh cache and checks lockfile integrity, runtime entry points, declaration resolution, carried artefacts and the offline lifecycle. It does not substitute local tarballs when a registry version is missing. A trial consumer can additionally run its own setup, tests and start against those same versions and digests.

A partial publication is not announced as a complete release. Qualification still withholds federated operation and version 1.0 readiness, and the standard makes no European system conformance or product-compliance claim. Package publication changes none of that.

## Images

A set names its images in its `images` member: the registry, each image this repository builds with its Dockerfile, the exact Node version it runs, its platforms and its digest, and each image the operator preset runs that somebody else publishes, by tag and digest with the day the digest was resolved and its licence. The set is the one place these are written. An image that has not been published records the word `unpublished`, never a tag.

```
node scripts/release-images.mjs check                      # hold deploy/ and the Dockerfiles to the set
node scripts/release-images.mjs render                     # write the image block of deploy/operator.env.example and the third-party references from the set
node scripts/release-images.mjs build --prefix parity- --tag test   # build both images for this machine, labelled with the revision, the set and the package version
node scripts/release-images.mjs inspect dpp-index=parity-dpp-index:test dpp-validator=parity-dpp-validator:test   # read the labels back and hold them to the set
node scripts/image-contents-check.mjs --overlay-image parity-dpp-index:test --validator-image parity-dpp-validator:test   # read every file of both images and of each packed archive
node scripts/delivery-parity.mjs --overlay-image parity-dpp-index:test --validator-image parity-dpp-validator:test        # hold the npm and image deliveries to one another
```

To change the registry, edit `images.registry` in the set and run `render`; nothing else names it. The conformance checker runs the same rules as `check`, so a preset file that names an image by tag, a floating third-party image or an env example edited by hand is a defect.

The parity check starts the index twice, from a clean consumer's `dpp-index` command and from the operator preset, gives both the same settings and asks both the same things over HTTP: the configuration each refuses at start, the contract with a write refused until a token is issued, the evidence exports, a stop and start, a restore from one into the other, and a database that goes away and returns. It then runs every profile vector through a clean consumer's validator client against the preset's validator service, the `dpp-validator` command, a second implementation of the contract, and no service at all. `--npm-runtime image` runs the consumers on the Node version the set records, whatever this machine has. `deploy/evidence/` holds the recorded results.

### Publish the images

Run `.github/workflows/publish-images.yaml` manually. The default target is `index-and-validator` and `dryRun` defaults to `true`. The [15 December run](https://github.com/bsv-blockchain/dpp/actions/runs/49548989761) used the approved publication plan for the four candidate archives. It published only the index and validator images. Rebuild the plan before publishing npm packages from a revision with new image pins.

| Step | What happens |
|---|---|
| Every run | Builds, type-checks, tests, packs, checks an external consumer, qualifies the selected claims, writes the publication plan, builds both images for the runner, reads their contents, and holds the two deliveries to one another. |
| Dry run | Builds both images for `linux/amd64` and `linux/arm64` into local archives. Nothing is pushed. |
| With `dryRun: false` and `approval` | Reproduces the approved plan, pushes each image by digest, checks its platforms, annotations and labels, then runs the parity check against the published digests. Once both images pass, the workflow adds and verifies their version tags. |
| Afterwards, by a maintainer | `node scripts/release-images.mjs pin dpp-index=sha256:… dpp-validator=sha256:…` records the digests from the uploaded `release/image-digests.json` in the set and renders the env example from them. Run `node scripts/deployment-inventory.mjs` and `npm run docs:render` to update the inventory and compatibility matrix. Include both published checks from the workflow in `deploy/evidence/`. Review these changes together. |

For `ghcr.io` the workflow signs in with its own token and needs no secret; the organisation must allow the workflow to create the two packages. Any other registry needs its sign-in added to the workflow first, and the workflow refuses until then. `scripts/publish-images.mjs` refuses to execute outside the workflow, from a tree with changes, under a digest that is not the plan's, and for a set whose images are already recorded as published.

### GitHub Packages descriptions and tags

GitHub displays the description on the multi-platform OCI index. Keep `org.opencontainers.image.description` on one line in each Dockerfile. The rehearsal copies that label to the index and checks the exported bytes. The registry description starts with **Developer preview**.

The index and validator tags combine the package version and release identifier, for example `dpp-validator:0.3.0-beta.13_2026-12-4`. Two release sets can use the same npm package while producing different image digests. The independent registry uses its own service version as the tag. Check the proposed tags in the rehearsal before publication.

The workflow copies the verified digest to each new tag and checks that the tag returns the same OCI index, including both platforms. It accepts an existing tag only when the digest matches. If a lookup fails or a tag conflicts, investigate before retrying. The workflow creates no `latest` tag. Keep Compose and release records pinned by digest. Earlier images retain their original metadata and digests.

### Release the registry developer preview

The registry uses the same manual **Publish images** workflow. Choose `registry-preview` on `main` and leave `releaseSet` and `sourceRevision` blank. This target only handles `ghcr.io/bsv-blockchain/dpp-registry`. It has no npm publication.

1. Confirm the [registry checks](../.github/workflows/registry.yml) and CI passed for the source. Follow the [release review](../services/dpp-registry/docs/compatibility.md#reproduce-the-review), including the recovery drill.
2. Keep `dryRun` on and leave the other inputs empty. The read-only rehearsal builds one OCI archive for Linux AMD64 and ARM64. It tests offline verification, intake and duplicate refusal on each platform. The `registry-preview` workflow artefact is available for seven days. There is no push to GHCR.
3. Check the test logs, then review the source commit and OCI index digest in the run summary. For publication, select `registry-preview` again, turn `dryRun` off and supply the successful run ID as `registryRun` and its approved 64-character digest as `approval`. If the commit changed or the artefact expired, rehearse again.
4. The workflow copies the reviewed archive by digest without rebuilding. It checks the digest returned by GHCR before adding the version tag from the approved OCI index. For a new package, confirm the organisation allows publication and check package visibility. Verify an anonymous pull by digest on both platforms.
5. Update [the registry image record](registry-image.json) with the service and Node versions, dependency set, source commit, rehearsal and publication run IDs, OCI index digest and the two platform manifest digests. Keep the npm release set unchanged. Run `node scripts/release-images.mjs render` and `npm run docs:render` to refresh the Compose pin and [compatibility matrix](../docs/reference/release-sets.md#compatibility-matrix). Check the change with `node scripts/release-images.mjs check`, `node --test deploy/compose.test.mjs` and `npm run docs:check` before submitting it for review.

## What a consumer does with it

The hosted reference application and the [DPP Registry developer preview](../services/dpp-registry/README.md) consume exact npm package versions. The registry pins its dependencies in its own lockfile. The generic example with no brand, wallet or account prerequisite is `examples/lifecycle-v2.mjs` in this repository; the recommended journey through the set is in [`../docs/quick-start.md`](../docs/quick-start.md), and the support declaration of every entry point is in [`../docs/packages/support-table.md`](../docs/packages/support-table.md).

For a step-by-step walkthrough of this profile release, see [publishing a profile package update](../docs/reference/publishing-profile-updates.md).

## Index starter, retired

`@bsv/create-dpp-index` is no longer released from this repository. Its published `0.1.0-beta.1` stays on npm, pinned to the superseded `dpp-release-2026-10-10`; marking it deprecated there is a maintainer action. An operator runs the index image of this set, built from `packages/dpp-overlay/Dockerfile`, with the Compose preset in [`../deploy/`](../deploy/README.md), whose `dpp-index connection` writes an application's connection file.
