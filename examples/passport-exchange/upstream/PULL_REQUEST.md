# fix(untp-test-suite): verify direct product assessments and issuer chains for UNTP 0.8.0

## What type of PR is this? (check all applicable)

- [x] Bug Fix
- [x] Documentation Update
- [x] Test

## Description

The current Tier 3 queries return no products for a 0.8.0 passport. The context expands the credential class to a specification IRI, uses a different vocabulary for product and assessment properties, and puts conformity topics on the criteria.

This change keeps the RDF from each 0.8.0 document separate for assessment matching. It checks the direct evidence link, third-party assessor, recipient, product, criteria, topics and reported performance in one assessment. Each issuer must either be explicitly trusted or have a path through identity anchors to a configured DID. Unmatched claims stay in the result. Existing Tier 1, 2 and 3 assertions and earlier vocabulary queries remain in place.

The check covers decoded documents and direct product assessments. It does not establish signature validity, current status, accreditation scope or indirect evidence. The graph tests require no network access.

## Related Tickets & Documents

The patch targets [the UNTP test suite at 303573b](https://github.com/uncefact/tests-untp/tree/303573b56df0bf4775941b8d1d6027b00511a005/packages/untp-test-suite) and the [0.8.0 development artefacts](https://opensource.unicc.org/un/unece/uncefact/spec-untp/-/tree/37eac50dbf850dec6facd93e65077308320743a4).

## Mobile & Desktop Screenshots/Recordings

The change affects graph validation only.

## Added tests?

- [x] Yes

From the repository root, with the pinned package manager and lockfile, run the following commands.

```sh
corepack pnpm --filter @uncefact/untp-test-suite install --ignore-scripts --frozen-lockfile
cd packages/untp-test-suite
node scripts/generate-test-list.js
node scripts/generate-inference-bundle.js
node node_modules/typescript/bin/tsc --noImplicitAny false
node --test test/graph-080.test.cjs
```

The compiler option accommodates missing JSON-LD declarations in the pinned dependency tree. The 20 focused tests cover repeated measurements, missing and mismatched evidence, document isolation and trust cycles.

In a separate consumer harness, the unchanged three tiers passed 12 of 12 checks on a 0.7.0 control, 16 of 16 on each of two linked 0.8.0 exchanges and 148 of 148 on a 36-document graph. The last input combines copies of 24 unsigned examples, four example identity anchors, eight synthetic assessments and six added links. The untouched examples still fail Tier 3. Supplying identity anchors alone leaves all eight claims unsupported.

## Added to documentation?

- [x] README.md

## API Documentation Updated?

- [x] No API changes in this PR

## [optional] Are there any post-deployment tasks we need to perform?

None.
