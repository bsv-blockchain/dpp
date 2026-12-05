# Run an independent implementation trial

Use the [candidate edition](README.md) at source revision `5dd12d0703354bbbcf8510c3869c4a74dee97206` for both implementations. It identifies the fixture bundle and contract versions for `dpp-release-2026-11`. This is a plan for collecting evidence. An implementing party can start the fixture run offline, before arranging an exchange.

## Agree the inputs

1. Each party records its organisation, implementation, source revision, authors, dependencies, role and property scope in its own copy of the [provenance template](provenance.md). Identify the people or organisations operating any index, registry or wallet used in the run.
2. Verify the archive against the SHA-256 supplied with the edition. Check the file digests before running the harness. Keep the archive, its checksum, the [edition metadata](edition.json) and the [case manifest](cases.json) with the reports.
3. Use each implementation's own DPP code for the properties it claims. A general-purpose SDK may supply transaction, cryptographic or wallet primitives. Retain the dependency graph and the path from test input to the implementation's decision. Identify any shared drivers and services. [Permitted dependencies](../../README.md#what-you-may-reuse)
4. Give each party the same input bytes, policy, observations, evaluation time and header-source responses. Record the commands and versions needed to reproduce its result. Keep the source revision for the fixture bundle separate from the source revision for each implementation.

## Run the fixture cases

Under governance condition 2, at least two independent implementations, neither importing the other, must pass every fixture in `fixtures/`, including every refusal vector. The twelve files pinned by `native-baseline@2` define a release baseline. For the declaration, use the entire fixture directory at the edition revision. Historical, optional and parked cases still appear in the trial record. Their standing limits what may be claimed or written in production. [Governance at the edition revision](https://github.com/bsv-blockchain/dpp/blob/5dd12d0703354bbbcf8510c3869c4a74dee97206/GOVERNANCE.md#declaring-version-10)

1. Enumerate the [case manifest](cases.json). Resolve each case against its complete source file so its shared keys, predecessor states and policy controls remain available. Run positive controls and refusals, including the source-defined constructions. The [fixture guide](../../fixture-runner.md) explains how to build a harness and compare results.
2. Run the predicate on the supplied input. Compare each specified byte sequence, signature check, status, reason and scope, as applicable. For reports use the [field-by-field comparison](../../fixture-runner.md#what-a-matching-report-is). For a refusal verify the specified reason or rule. A crash or an unrelated rejection leaves the check unproved.
3. Where the fixture marks a case as superseded, record its ID, source skip reason and the replacement case ID. Run the replacement and record its own result. A superseded case receives no executed pass. Where a case is unsupported, unrun or ambiguous, record that fact and the reason. Leave a disputed interpretation open for the maintainers.
4. Retain one result for each implementation and case, and one sentence per check, including unknown, zero and failing results. A checked refusal can match its expectation. A positive fixture can also expect an individual report check to fail or remain unknown. Compare the actual result with what the fixture asks. Include the expected and actual values in every disagreement.
5. Reconcile each implementation's record to the manifest, including missing rows, superseded IDs, replacements and all refusals. Each party reruns from its own pinned source and the shared archive. A partial run remains available as evidence for its specified properties. A writer also supplies one statement per rule in [the writer's self-report](../../roles/passport-writer.md#prove-it-the-writers-self-report).

## Exchange fresh records

After the offline run, agree the roles, versions, endpoints, public keys, permissions and operations each party can exercise. Use fresh trial records. For a writer, agree the network, funding and authority to spend before sending. Record the observation time, header source and proof used for any mined-inclusion finding. Script-only checks and index admission establish different properties. The [participation guide](../../../contribute/implementing-parties.md) gives the coordination route for a hosted reference exchange.

| Scenario | Procedure and evidence |
|---|---|
| Reference writes, participant verifies | The reference writer produces a fresh v2 history and signed claim. The participant fetches the transaction, BEEF, claim bytes and available proofs, then runs its own reader and verifier. Retain the requests, responses and the two reports for identical evidence. |
| Participant writes, reference verifies | Reverse the direction. The participant builds and checks a fresh v2 history and claim. Retain writer self-report, admission, broadcast and proof-delivery results, and the reference reader, verifier and registry responses. Keep refused and pending results. |
| Reader equivalence and missing evidence | Run both readers with identical evidence and controls. Repeat with absent claims, an unavailable header source and a superseded observation. Compare required report fields, including reasons and scopes. Record the source and time for any freshness observation. |
| Lifecycle and interruption | Where the parties exercise managed custody, use `managed-custody@2` for new acceptance records and read historical records under their own rules. Retain an issue, update, offer, acceptance or decline, transfer and retirement as applicable. Record invalid controller, replay, expiry and post-retirement refusals. Interrupt and resume a write, retaining the operation identity and evidence for admission, broadcast and inclusion at each step. |

Record a scenario that needs an absent party or permission as awaiting participation. Running two services under one administration can exercise the exchange procedure. Separately administered operation needs evidence identifying both operators.

The September plan also described two-operator partition recovery, proof delay, publisher-policy changes, export and restore, key loss, and profile checks. Run these as additional scenarios where the parties agree the features and have the corresponding evidence. Record which service and contract each exercise actually tests. In particular, a complete multi-part export is a reference feature and a retired sector profile is read under its historical rules. For a recovery exercise, distinguish a planned migration with signing authority transferred from a sudden loss with only previously retained evidence. [Earlier scenarios](../../../reference/parked/interoperability-trial/README.md), [export and recovery](../../../operate/export-import-recovery.md)

## Return the evidence

Return both parties' provenance records, per-case results, commands, original artefact digests, scoped writer statements and records of any fresh exchanges. Retain disagreements with the fixture, applicable clause, both readings and a reproducible input. Use the [reporting routes](../../reporting.md#send-it) for technical differences and sensitive reports. Give each check its own finding. The maintainers assess this evidence alongside the other declaration conditions, including wire-shape acceptances, unresolved disagreements and named defects.
