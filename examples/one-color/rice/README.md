# Rice pilot preparation

Start with the [workshop sheet](WORKSHOP.md) and one handover that a recipient can demonstrate. Keep the answers private. The project decides its participants, territories, identifiers, evidence, controls and acceptance measures. The fictional exercises can be used before any of those decisions.

This kit has two separate uses. The workshop and field forms need only Node. The offline technical rehearsal also uses the wallet kit, locked dependencies and pinned GS1 files. No script contacts partners, publishes a passport, broadcasts a transaction, approves a trial or authorises rollout.

## Build from the workspace

Use Node 22.19 or newer, npm and tar. From the repository root run the following commands.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run rice:1color
npm run handover:wallet
export DPP_GS1_ARTEFACTS_DIR="$PWD/node_modules/.cache/dpp-gs1"
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js fetch
node node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js verify
npm run test:rice:1color -- --out=../rice-rehearsal
```

The rice archive and checksum appear in `examples/one-color/rice/dist/`. The wallet archive and checksum appear in `examples/one-color/wallet/dist/`. Each build accepts `-- --out=/fresh/path`. The rice kit has an explicit file list. It contains the blank worksheet, fictional profile and test vectors, updated allocation reader, scripts, instructions and notices. It does not include a wallet, recipient grant or field data. Use the wallet archive alone for this rehearsal. Leave the wallet kit's separate demonstration grant aside.

The last command rebuilds and extracts both archives, exercises both scenarios, replays the result and rejects inconsistent reports. Omit `--out` to discard the temporary reports. Add `--offline` after both npm installations and all three GS1 files have been cached.

## Extract privately

Authenticate the expected archive digests through a separate trusted channel before extraction. A companion checksum only checks consistency. Use a fresh private directory outside the checkout and leave the extracted `package/` untouched.

```sh
umask 077
shasum -a 256 -c dpp-1color-rice-1.0.0-preview.1.tgz.sha256
tar -xzf dpp-1color-rice-1.0.0-preview.1.tgz
```

## Record partner decisions

```sh
node package/pilot.mjs init --out=discovery.json
node package/pilot.mjs review --file=discovery.json --out=first-review.json
```

The blank review must exit 2 with outstanding questions. Work on `discovery.json`. Repeat review with a fresh output path. Store actual answers, signed decisions, role mapping and supporting records separately under the agreed controls. Use lowercase SHA-256 digests of exact private record bytes. Avoid hashing guessable personal values directly. Preserve earlier versions and define the file encoding before comparing digests.

| Field | How to complete it |
| --- | --- |
| `topics` | Use the twelve workshop rows. Record the accountable role code such as `R01` in `owner`. Keep an open question `open`. Record conflicting advice as `conflict`. A `confirmed` decision needs a calendar date in `decidedOn` (`YYYY-MM-DD`), a `source` digest and a distinct `record` digest covering the decision, decision maker, applicability and rationale. Only quantities and integration may be explicitly `excluded` with reasons. Transformations need confirmed quantity rules. |
| `choices` | Choose subject `item` or `lot`. The choices `other` and `commodity-balance` require design review. Choose workflow `observe`, `handover` or `transformation`, custody `holder` or `managed`, recipient `domestic` or `abroad`, and inspection `included` or `excluded`. Use separate plans for different workflows or recipients. |
| `commitments` | Bind seven distinct records covering the redacted label, a real handover description, approved edition with exact artefacts and vectors, authority and custody, location and route decisions, operating budget, and proposed pilot mandate. The mandate must cover the approved sample selection and stop procedure. |
| `targets` | Choose `cases` from 1 to 64 per worksheet, positive handover and recovery limits in milliseconds and a non-negative cost ceiling per case in the agreed minor currency unit. For a transformation only, enter `toleranceGrams` as an integer at least zero. Use another reviewed design if a different measurement basis is required. |

### Decide what can travel

Copy or remove rows in `evidence` to match the agreed inventory, up to 32 rows per plan. Give each row its own decision record from the workshop. Keep the same order after freezing. Use `transaction`, `anchor`, `result`, `receipt`, `document`, `image` or `other`. The worksheet starts with examples. Exclude unneeded rows explicitly with a reason, null use and scope, and every route denied.

- For `use` choose `required` for evidence owed to this recipient, `retain` for another party's retention duty, or `optional` for an agreed acceptable loss. Include a required transaction row. Handover requires the private receipt. An included inspection requires the separate anchor and result. Classify the source, file and supporting authority separately.
- For `scope` choose `public`, `domestic` or `named`. For each route use `allow` or `deny` according to verified authority. Leave open questions `undecided`. A route decision refers to the exact service, purpose, territory and grant in the private record. A public transaction and its links can be copied anywhere. A denied index route means no direct delivery to that service. It cannot prevent indexing of public bytes.
- Inspect every public field and relationship before issuance. A public token or anchor needs explicit ledger permission. Keep receipts private. The domestic-only setting rules out foreign routes, travelling wallet exports and remote support in this exercise. Review operator locations, keys, backups and logs separately. Required evidence needs both a permitted delivery route and recovery. Retained material also needs permitted backup. A required original that cannot travel leaves an overseas handover blocked even if a signed result can travel.
- This matrix checks decisions for consistency. It cannot enforce policy on an operator, establish residency, determine applicable obligations or revoke copies already held. A managed exercise can proceed to review without an independent personal wallet. It still needs recovery, mandate and operator loss checks.

## Freeze a plan and collect observations

Only after the responsible parties have reviewed the scope and authorised a bounded test, freeze the agreed file. This creates an immutable-by-agreement plan and a new blank witness. Protect the plan against replacement outside the test system. Have each participant confirm the full trial identifier, exact kit digest, approvals and clocks separately. Any amendment needs a fresh plan.

```sh
node package/pilot.mjs freeze --file=discovery.json --out=field
node package/pilot.mjs check --trial=field --out=before-test.json
```

The initial check must return 2. Keep signed evidence separately. In `field/witness.json` use `mandate` for the digest of the final signed authorisation bound to this exact trial. Record one sample per agreed case. Do not reuse the fictional run.

1. Record a distinct `label` digest of the witnessed sample record and separate trial-bound log digests for sender, recipient and observer. Use UTC times with milliseconds, for example `2026-12-21T09:00:00.000Z`. Record start, actual verified handover, loss declaration, verified recovery and actual cost per case. Measure both intervals independently. Record failures even when a time cannot be observed.
2. Perform the agreed controls in `checks`. Record `observed` only when the expected result was witnessed, including a correct refusal. Record `failed`, `blocked`, `unsupported` or `pending` otherwise. Keep missing values null. On disclosure, disagreement, missing evidence or uncertain authority, stop the affected operation, preserve logs and follow the agreed escalation procedure.
3. For each evidence row, confirm permitted distribution and absence from forbidden routes under `boundaries`. Record `delivery` as `recovered` for required material, `retained` for another party's verified copy, `accounted` for optional material including an agreed loss, or `absent` for excluded material. Use the same failure or pending states as above where appropriate.
4. For transformations, record total net input, output, remaining stock and documented loss in integer grams. Count usable output once. Deduct outputs, remainder and loss from the input. Check the absolute difference against the agreed tolerance. Review the underlying scale evidence and process approvals independently.

```sh
node package/pilot.mjs check --trial=field --out=field-assessment.json
```

Code 1 indicates invalid input or a command error. Code 2 indicates incomplete, blocked or failed checks. Code 0 on review means `awaiting-scope-review`. Code 0 on a completed field worksheet means `awaiting-partner-review`. Inspect actual signatures, provenance, approvals, outcomes, sample selection, access, costs and operator independence before a human decision. Never infer authorisation from a digest or exit code.

## Run the fictional examples

For this part authenticate the wallet archive separately. Its SHA-256 is `97ea2b255401aa34ef804b9150906f5c824f1f6fbcb629ac1b044a86b7dc6689`. No live wallet, operator credentials or partner data are required.

```sh
shasum -a 256 -c dpp-1color-wallet-1.0.0-preview.1.tgz.sha256
node package/run.mjs --wallet=dpp-1color-wallet-1.0.0-preview.1.tgz --out=exercise
node package/pilot.mjs replay --trial=exercise --out=replayed.json
cmp exercise/assessment.json replayed.json
```

For a disconnected run pass `--offline` to `run.mjs`. Set `DPP_GS1_ARTEFACTS_DIR` to the existing verified cache containing `epcis-json-schema-2.0.1.json`, `epcis-context-2.0.1.jsonld` and `query-schema-2.0.1.json`. Otherwise npm and retrieval of missing GS1 artefacts may use the network. The runner verifies its inventory and works in scratch directories. A failed run may leave `failure.json`. Preserve it and choose a new path. Identities and ciphertext can vary between rehearsals. Replay checks the same saved observations.

**Pack.** The independently pinned `example-rice-handover@1` binding uses a GS1 serialised item and JSON Schema. The integer kilogram field is a fixture choice. The full product requires an encrypted supplier lot. A funded issue, hold, separate signed EPCIS observation and anchor, release and accepted transfer lead to four passport states. Two simulated public directories receive the transaction history and anchor. A named overseas verifier also receives the signed claim without its source. An entitled domestic buyer can recover the source, encrypted lot and receipt after the original files disappear. The buyer verifies the inspection and signs a hold. A generic optional image from the wallet kit is only a loss control. The label and the physical contents have no independently verified correspondence.

**Mill.** The separately distributed `example-rice-lot@2` example uses net grams. The reference writer and second reader withhold quantities during an incomplete merge and interrupted split. They count an identical signed delivery once, reject conflicting results and reconcile only after all necessary closures. Unissued lots have distinct reserved funding coins and no deployed asset identifier. The companion carries the corrected reader separately from the frozen wallet kit.

**Trust boundary.** These are local programmes with scripted wallet approvals, public test identities, synthetic funding, headers and provider responses. The reference wallet signs for its own fictional holder. The second reader runs in a fresh installation without DPP packages. Its pack check recognises the exact demonstration label. No service can move real funds. The simulated admission and proof checks leave settlement and global spendability unknown. The folders all share one administrator. A real trial must test field devices, connectivity, discovery, separate operation, actual disclosure paths, ongoing authorisation and recovery. A successful replay always says `rehearsal-only`.
