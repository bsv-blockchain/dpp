# What did the app check?

A record can have a valid signature and still describe the wrong product. Start with the [address you scanned](../identifiers.md#use-the-identifier-throughout-the-request). Check which product the record names, who signed it, what the reader could confirm and whether it looked for newer information.

For example, in the [local app](../start/follow-a-product.md#someone-checks-the-history) the versions link correctly but the reader cannot confirm blockchain publication. You can still check the order of the supplied versions. [Why does a separate public record help?](../start/what-the-ledger-adds.md)

## Did the workshop record a repair?

[Follow the repair](../packages/add-a-claim.md#follow-a-repair) or open the [expected results for battery BAT-0001](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/fixtures/vectors/dpp/epcis-lifecycle/v1.json#L825-L877). This example is test data.

> The workshop signed a repair record for this battery. The example recognises the signer as an observer. We couldn’t confirm when the record appeared on the blockchain or whether someone corrected it later.

| What happened? | What the reader can do |
|---|---|
| Only the public reference is available | Request the signed record from the [registry](../implement/roles/registry.md). It cannot be reconstructed from the reference. |
| A word changed after signing | The original signature no longer matches. Get the original signed copy before relying on it. |
| The signed event matches the item but no proof of publication was supplied | Report the matching signature and the missing evidence separately. Request the anchor transaction, its Merkle path and a source of block headers. |
| The public reference and proof both check out | You have evidence that those exact signed details existed by that block. This cannot confirm the workshop did the work or that the battery is safe. |

### Which signature result should I read?

| Format | How to check it | Where to look in the passport report |
|---|---|---|
| `dpp-epcis-lifecycle@1` from the [current starter](../packages/create-dpp-app.md#lifecycle-claims) | Use `verifyEpcisLifecycleClaim` from [the credentials library](../packages/dpp-credentials.md#entry-points-and-their-main-functions) or supply `epcisLifecycleCredentialVerifierFor(...)` as `credentialVerifier`. | `externalCredentialProof` covers the event signature. `schema` includes structure, meaning and the product match. See `detail`. `credentialTime` covers times, `credentialStatus` covers corrections and `issuerAuthority` covers permission. |
| `dpp-lifecycle-v1` in the [native example](../packages/add-a-claim.md#1-fill-in-the-claim) | Use the [native verifier](../implement/roles/attestation-verifier.md#build-the-verifier). | `nativeAttestationSignature` covers the signature. Read the anchor findings separately. |

For both formats compare `subjectBinding` with your original request. The [issuer test](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-credentials/test/epcis-lifecycle.test.ts#L355-L365) shows a valid signature and a failed `issuer-mismatch`. The record was signed by a different party from the one requested. The earlier [directly signed EPCIS event experiment](../interoperability/epcis.md#parked-sign-an-event) uses a different format.

### Reproduce the repair checks

In a [built source checkout](../quick-start.md#get-the-code), run `npm test --workspace @bsv/dpp-credentials -- test/epcis-lifecycle.test.ts`. The first run may download [GS1 files](../packages/dpp-credentials.md#gs1-files). The example’s `product_binding` and `signature` pass. The supplied policy supports the observer role. Its `anchor_commitment`, `inclusion` and `correction` results are `unknown` with `no-evidence`.

The event verifier’s inclusion result concerns the claim’s anchor. The passport report’s `inclusion` row concerns passport states. A pass on one cannot fill a gap in the other. Compare the [format rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/epcis-lifecycle-claim.md#L98-L126), [mapping to report entries](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-credentials/src/epcis-lifecycle/claim.ts#L1234-L1276) and [tests with simulated headers](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-credentials/test/epcis-lifecycle.test.ts#L316-L337). The tests use a different event to show a match, a missing source and a contradiction.

## Before you start

| Task | Input and source |
|---|---|
| Bind a report to the intended passport | Exact identifier from the scan, label, request or earlier verified binding, obtained before loading evidence |
| Inspect or reproduce fixture reports | Node.js 22 or later and a [source checkout](../quick-start.md), prepared with `npm ci` and `npm run build`; run shell commands at its root |
| Add the call fragment to a reader | Evidence, expected subject and policy from [the reader example](../packages/dpp-protocol.md#read-a-passport) |
| Observe freshness | Sources supplied as the policy's `observers`; without them, latest-state knowledge stays `unknown` |

## The shape of a report

`verifyPassportEvidence` in `@bsv/dpp-protocol` and every conforming reader return one JSON object, defined by the [verification report](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/verification.md) specification:

| Property | What it holds |
|---|---|
| `reportVersion` | `2` |
| `checkedAt` | The time the report was made |
| `expectedSubject` | The passport you asked about, and where that expectation came from ([below](#supply-the-expected-subject)) |
| `suppliedTip` | The newest state in the history you supplied |
| `policyId` | The policy the reader applied, or `none` |
| `checks` | Sixteen entries, one per check, always in the same order |
| `observations` | What the sources you asked said about the latest state ([below](#is-this-the-latest-state)) |
| `limits` | Sentences saying what this report does not establish |

| Check property | Meaning |
|---|---|
| `name`, `status` | Check and its result |
| `reasonCode` | Required whenever the result is not `pass` |
| `evidenceRefs` | Checked outpoints (transaction identifier and output index), digests or policy identifiers |
| `scope`, `detail` | State or artefact a finding concerns when several were checked |

## The four answers

| Status | How to read it |
|---|---|
| `pass` | The check ran on the evidence and held. |
| `fail` | The check ran and did not hold. |
| `unknown` | The evidence, source or policy needed to complete the check was missing or unavailable. The `reasonCode` says which. |
| `not-applicable` | The selected profile or policy defines that check as not applying. Missing evidence alone is never this case. |

The report has no overall verdict. Select the checks your decision needs and show each finding; one success badge hides checks that did not run.

## The sixteen checks

The checks form four groups. The second column uses the short labels from `@bsv/dpp-protocol`'s `EVIDENCE_CHECK_LABELS`, printed by the examples, to explain `pass`.

**The passport's states**

| Check | Passes when | Otherwise, usually |
|---|---|---|
| `recordEncoding` | Well-formed records: each state decodes as record version 1 or 2, with one passport output per transaction | `fail` `decode-failed`; the next four checks then read `unknown` `decode-failed` |
| `actorSignatures` | Every entry was signed by whoever wrote it | `fail` `signature-invalid` |
| `publisherSignatures` | Every entry was countersigned by its named publisher, whose key your policy names | `not-applicable` `publisher-not-selected` without selected keys; `fail` `signature-invalid`, or `publisher-not-authorised` outside a key's policy window; `unknown` `publisher-policy-invalid` |
| `linkage` | Each state spends its predecessor without a missing middle step and follows chain rules, including control proof and, under managed custody, an acceptance commitment on every version 2 `TRANSFER` | `fail` with `link-broken`, `lineage-retired`, `control-not-proven`, `version-transition-invalid` or `acceptance-commitment-absent` |
| `inclusion` | Each state's merkle path checks against block headers, establishing block inclusion | `unknown` `proof-absent` without proof; `unknown` `header-source-unavailable` without a header-source answer; `unknown` `not-selected` without a header source; `fail` `proof-refuted` |

**Claims and their anchors**

| Check | Passes when | Otherwise, usually |
|---|---|---|
| `nativeAttestationSignature` | Each native `dpp-lifecycle-v1` claim was signed by its issuer | `unknown` `no-evidence` when you supplied no claims; `fail` `signature-invalid` |
| `anchorSignature` | Every anchor was signed by its anchoring service | `unknown` `no-evidence` when you supplied no anchors; `fail` `signature-invalid` |
| `anchorKeyDerivation` | Every anchor is locked to the key its service derives for that claim | `unknown` `no-evidence`; `fail` `key-derivation-mismatch` |
| `anchorDigestAndMetadataBinding` | Every anchor commits to the exact bytes and names what they say | `unknown` `secured-bytes-absent` when an anchor came without its claim's bytes; `unknown` `representation-unsupported`; `fail` `digest-mismatch` or `metadata-mismatch` |

**Credentials in other formats**

| Check | Passes when | Otherwise, usually |
|---|---|---|
| `externalCredentialProof` | Every credential verifies under its own proof suite | `not-applicable` `no-external-credential` when you supplied none; `unknown` `verifier-not-supplied`; for the parked `epcis-event-vc@1` only, `fail` `event-hash-mismatch`, `event-hash-unsupported` or `error-declaration-unsupported` when the subject does not hash to the credential's `id` |
| `credentialTime` | Every credential is within its validity period | `unknown` `no-evidence` |
| `credentialStatus` | No credential is revoked or suspended | `not-applicable` `format-defines-no-status` for native claims; `unknown` `no-evidence` |

**Across all the evidence**

| Check | Passes when | Otherwise, usually |
|---|---|---|
| `subjectBinding` | Everything concerns the passport that was asked about | `unknown` `subject-not-independent` when the subject came from the evidence; `fail` `subject-mismatch`; `unknown` `genesis-ambiguous` when two valid first states share the identifier |
| `issuerAuthority` | Your authority policy accepts the first state's actor, each claim's issuer, each anchoring service and each acceptance custodian | `unknown` `policy-missing` when you gave no `authority` option; `fail` or `unknown` `authority-unconfirmed` ([identity and authority](identity-and-authority.md#accept-the-parties-you-trust)) |
| `schema` | Every payload matches its declared profile: each claim and credential validates against the profile it names | `unknown` `schema-unavailable` when you gave no profile validator; `unknown` `no-evidence` |
| `evidenceAvailability` | Everything the evidence points at was available, including the acceptance record a managed `TRANSFER` commits to | `unknown` `referenced-artefact-unavailable` when something referenced was not supplied; `fail` `referenced-artefact-mismatch` when it was supplied and does not match |

State and claim results are independent. Passing state checks with `unknown` claim checks establishes findings about the passport record only.

| Payload evidence | `schema` result |
|---|---|
| Declared profile and caller-supplied payload validator, such as `profilePayloadValidator(ajv)` from `@bsv/dpp-profiles` | Checks the state's `payload_public` against its industry profile |
| No payload validator | `unknown` with `schema-unavailable` |
| Payload declares no profile | `unknown` with `profile-undeclared`, with or without a validator |
| Payload declares a retired profile, such as `battery@2`, from the November release | `unknown` with `schema-unavailable`. The validator's detail names the cause `profile-retired` and the replacement. The payload is neither passed nor failed, and every other check is made as usual ([retired profiles](../profiles/README.md#retired-profiles)) |

## Results you will see first

If you sent the update yourself, [resolve an interrupted send](../operate/wallet-broadcast-proofs.md#handle-interruptions) before trying again. For a reader, [how to check publication](../start/architecture.md#how-a-reader-checks-publication) explains what evidence is needed.

| You see | It means |
|---|---|
| `inclusion` `unknown` `proof-absent` | A state lacks a merkle proof: test data, or proof not yet at the index. The reader prints `inclusion pending` for this finding. `pending` also covers `header-source-unavailable` (refusal or timeout: retry or set `WOC_API_KEY`) and `not-selected` (no header source). |
| Claim and anchor checks `unknown` `no-evidence` | No claims or anchors supplied: none exist, or you have not fetched them from the registry ([gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence)). |
| `issuerAuthority` `unknown` `policy-missing` | You gave no `authority` option, so nobody is accepted or refused. |
| `schema` `unknown` `schema-unavailable` | You supplied native claims and no profile validator. |
| `evidenceAvailability` `unknown` `referenced-artefact-unavailable` on a passport with a managed transfer | Its `TRANSFER` commits to an acceptance record that you did not supply. The custodian keeps it and no index or registry route serves it yet, so a reader on another stack sees this for every managed transfer it did not write ([custody](custody.md#not-settled-yet), [known limitations](../operate/limitations.md)). |

## Is this the latest state?

A verified history establishes that the supplied states are valid and ordered. The index may lack or omit a later state. An older valid history remains valid after a newer state exists.

Pass `observers` in the policy to ask sources whether the supplied tip remains unspent. Each answers `unspent`, `spent`, `not-found`, `unavailable` or `conflicting`. The report combines those answers in `observations.latestState`:

| `latestState` | Meaning |
|---|---|
| `observed` | At least one source was asked and every source asked reported the supplied tip unspent. This also applies to a retired tip. |
| `superseded` | A source reported a spend of the tip and the available evidence agrees or gives no spend status. Fetch the newer states and verify again. |
| `conflicting` | A source reported a conflict, the spend observations disagree, or there are competing tips. The report retains the candidates for inspection. |
| `unknown` | The evidence leaves the supplied tip's status open. This includes an unspent answer accompanied by an outage or a lookup that could not find the tip. |

`sources` lists each source, answer and time. `queryScope` states the question, or `no source asked`. Whenever `latestState` is not `unknown`, `limits` states that observation is not proof. [Gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence) shows an observer asking the index for a later state.

## Supply the expected subject

1. Obtain the expected identifier before loading evidence. Taking it from the evidence lets another product's valid record verify against itself.
2. Pass the identifier and its source as the second argument of `verifyPassportEvidence`. This fragment shows the call; the [reader example](../packages/dpp-protocol.md#read-a-passport) shows the complete program.

```js
const report = await verifyPassportEvidence(evidence, { passportId, source: 'request-context' }, policy)
```

3. Read `subjectBinding`, which compares every state, claim, anchor and credential with that expectation. Stop short of claiming the intended subject was verified if the result is `unknown` or `fail`.

| Expectation source | Use and result |
|---|---|
| `source: 'request-context'` | Identifier from the scan, label or request |
| `source: 'established-binding'` | Earlier verified binding, such as a previously checked first state |
| `source: 'none'` | No independent expectation; identifier taken from the evidence. `subjectBinding` reads `unknown` with `subject-not-independent`. Other checks still run and assess validity, but cannot establish that this is the intended passport |

These optional fields narrow the expectation further:

| Field | Expected value |
|---|---|
| `expectedGenesisOutpoint` | First state's transaction identifier and output index |
| `expectedStateOutpoint` | Exact state's transaction identifier and output index |
| `expectedIssuer` | Exact issuer identifier for the first state or claim under test |
| `productIdentifier` | Exact product identifier when independently known or different from the passport identifier |

## Inspect a stored report

1. Run this command to inspect one expected report from the version 2 fixture. It prints stored data and does not run verification:

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const fixture = JSON.parse(readFileSync('fixtures/evidence-v2.json', 'utf8'))
const { report } = fixture.cases.find((c) => c.id === (process.env.CASE ?? 'v2-valid-lineage'))
console.log('subject', report.expectedSubject.passportId, report.expectedSubject.source)
for (const check of report.checks) console.log(check.name, check.status, check.reasonCode ?? '')
console.log('latest state', report.observations.latestState, '|', report.observations.queryScope)
for (const limit of report.limits) console.log('limit:', limit)
JS
```

2. Compare the output with these expected findings. After the subject line, the fixture prints sixteen checks:

| Output | Expected finding |
|---|---|
| Subject | Identifier and `request-context` |
| First four checks; `subjectBinding` | `pass` |
| `inclusion` | `unknown proof-absent` |
| `nativeAttestationSignature`; three anchor checks | `unknown no-evidence` |
| Other evidence checks | `schema`, `credentialTime` and `credentialStatus` read `unknown no-evidence` |
| `externalCredentialProof` | `not-applicable no-external-credential` |
| `issuerAuthority` | `unknown policy-missing` |
| `evidenceAvailability` | `unknown referenced-artefact-unavailable`: the lineage has a managed `TRANSFER` without its acceptance record |

The report ends with `latest state unknown | no source asked` followed by its limits, including the freshness of a credential status observation.

3. Run again with `CASE=v2-retired-tip-observed` in front. Expect `latest state observed`: one index reported the retired tip unspent.
4. To produce reports with the implementation, run `node examples/verify-passport.mjs --fixture --version=2 --report` from the same checkout ([check the test passports offline](../quick-start.md#check-the-test-passports-offline)). Each case prints `ok:` followed by `this verifier's report is the pinned one`.

## What a report never says

- That the product is what its record says, or that a claim is true. An anchor proves its anchoring service committed to the claim's bytes, nothing more.
- Who holds the product today, or that no later state exists.
- That a signer is who an application says it is ([Ring 0](identity-and-authority.md#ring-0)).
- That an index's answer covers every index. A service's answer is evidence from that service.
- That a credential's status is fresher than the source it was read from.

The reference index's complete export covers the history that index held at one snapshot ([export and recovery](../operate/export-import-recovery.md)); it does not supply evidence that index never had.

## Source definitions

| Reader task | Source |
|---|---|
| Interpret each check and its reason | [Verification report](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/verification.md), [report schema](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/contracts/verification-report.schema.json) |
| Evaluate supplied passport history | [Record verification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md), [record model version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) |
| Evaluate claims and commitments | [Attestation verification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md) |
| Inspect an export's coverage | [Portable evidence](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/portable-evidence.md), [complete export](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-overlay/README.md) |

## Next

| You are | Go to |
|---|---|
| Building with the packages | [Gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence): claims, anchors, an observer and the parties you accept, in one reader |
| Implementing a reader yourself | [Passport reader](../implement/roles/passport-reader.md), then [run the fixtures](../implement/fixture-runner.md) |
| Moving retained evidence elsewhere | [Export and recovery](../operate/export-import-recovery.md) |
