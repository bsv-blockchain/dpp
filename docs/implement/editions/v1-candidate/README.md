# Version 1.0 candidate fixture edition

Use this edition to test an independent implementation against the DPP specification at revision `5dd12d0703354bbbcf8510c3869c4a74dee97206`. The maintainer's declaration and each party's written acceptance of the wire formats are separate governance steps. [Pinned governance rules](https://github.com/bsv-blockchain/dpp/blob/5dd12d0703354bbbcf8510c3869c4a74dee97206/GOVERNANCE.md#declaring-version-10)

1. Obtain `dpp-v1-candidate-5dd12d0.zip` and its checksum from the maintainer, or build the archive using the commands below. Verify its SHA-256 against the published edition checksum before extracting it.
2. Open the trial plan. It explains how to select a case, compare the output, report a refusal and retain the evidence. Keep the complete fixture file with each case. [Trial plan](trial.md) · [Case manifest](cases.json)
3. Record the implementing party, authorship, dependencies, implementation revision and evidence for the claimed properties. [Provenance record](provenance.md)

## What the edition pins

The edition fixes the entire `fixtures/` directory under the existing declaration rule. A file's historical, optional or parked status describes the behaviour being tested. A trial report must account for every listed case, including refusals and published supersession instructions. Production writers continue to follow the format selection for their role. [Contract versions, file digests and source](edition.json)

The ordinary November release and `native-baseline@2` describe a narrower selection. Across 27 fixture files, the case manifest identifies 397 cases. Run 396 and record the published skip for the superseded report. The fixture guide also specifies four constructed refusals for the historical anchor. The implementer guide gives four additional genesis-selection checks. The fixture guide explains how to compare individual verification checks, including unknown outcomes. [Fixture guide](../../fixture-runner.md)

## Build and verify the archive

Use git, Node.js 22 and Python 3.9 or later. Run these commands from the checkout that introduced the edition checksum. The first command identifies that revision in the repository history. The build uses the repository's implementer packer and needs no npm install.

```sh
edition_commit=$(git log -1 --diff-filter=A --format=%H -- release/editions/dpp-v1-candidate-5dd12d0.sha256)
git worktree add --detach ../dpp-v1-fixtures "$edition_commit"
cd ../dpp-v1-fixtures
out=$(mktemp -d)
node scripts/implementer-bundle.mjs release/dpp-release-2026-11.json "$out"
python3 scripts/pack-fixture-edition.py "$out/implementer-bundle" "$out/dpp-v1-candidate-5dd12d0.zip"
cp release/editions/dpp-v1-candidate-5dd12d0.sha256 "$out/"
(cd "$out" && shasum -a 256 -c dpp-v1-candidate-5dd12d0.sha256)
```

On systems with GNU coreutils, use `sha256sum -c` in the last command. An implementer who receives the archive can extract it without installing any DPP packages. The ZIP contains the data, specifications and trial documents. The root `bundle-manifest.json` records each member's length and SHA-256 except its own. The separate archive checksum covers every member, including that manifest.

To reproduce `normativeFilesSha256` in the edition record, list `GOVERNANCE.md` and every file under `spec/`, `contracts/` and `fixtures/` in ascending path order. For each, write its lowercase SHA-256, two ASCII spaces, its root-relative path and a line feed. Hash the resulting UTF-8 bytes with SHA-256.
