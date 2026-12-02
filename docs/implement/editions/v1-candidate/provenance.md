# Record implementation provenance

Make one copy for each implementation in the [trial](trial.md). Complete it against the same [candidate edition](README.md), including for a partial run. Retain source references and commands with each answer so another party can trace what produced the result. Use public keys or key identifiers in shared records and keep service tokens and private keys with their operators.

## Implementation and scope

| Field | Participant's entry |
|---|---|
| Implementing organisation, contact and date | |
| Implementation name, source location and full revision | |
| Build language, toolchain, platform and exact versions | |
| Build command, working directory, local changes or clean-tree evidence, executable or image digest | |
| Role, properties claimed, profiles, record versions and disclosed limitations | |
| Who wrote each DPP component and harness, and from which specification or other material | |
| Who owns and operates each implementation, index, registry, wallet and external observation service used | |
| Relationship to the other implementing party and any shared developers, services, management or funding relevant to the claimed independence | |
| Participant's record of agreed scope and date, or current status if awaiting agreement | |

## Edition and run inputs

| Field | Participant's entry |
|---|---|
| Pinned source revision | `5dd12d0703354bbbcf8510c3869c4a74dee97206` |
| Release and baseline | `dpp-release-2026-11`, `native-baseline@2` |
| Edition archive filename, expected and observed SHA-256, checksum source | |
| SHA-256 of the exact case manifest used, edition metadata and contract versions verified | |
| Fixture directory, fixture digest verification command and output location | |
| Run date, run command, working directory, configuration and evidence directory | |
| Policy inputs, observation source, evaluation time, header responses or offline setting | |

## Dependencies and decision paths

Attach a lockfile, resolved dependency graph or equivalent inventory with exact versions, digests where available, and a command that reproduces it. Include direct, transitive, vendored, generated and service dependencies that determine a reported property. For each claimed DPP property, fill a row. Add rows where checks use different components or services.

| Property and role | Own source implementing the predicate | Dependency or service, exact version or revision | Function it performs and code or call path | Evidence reviewed |
|---|---|---|---|---|
| | | | | |

Record whether either implementation imports the other. For the participant implementation, identify any direct, transitive, copied or translated reference code, including `@bsv/dpp-protocol`, `@bsv/dpp-overlay`, `@bsv/dpp-profiles` and `@bsv/dpp-credentials`. Identify any calls to a reference service, shared driver, reference example or fixture generator and the role of each. For every independently claimed property, state which code computed its actual answer and how the authors checked the dependency and call paths. Keep outstanding exceptions beside the affected result. The programme's reference implementation identifies its own reference components and records whether it imports the participant's implementation. [Independence and permitted reuse](../../README.md#what-you-may-reuse)

| Record | Participant's entry |
|---|---|
| Statement covering authorship, imports in the relevant direction, copied or translated code, and external decisions by property | |
| Command and output for dependency review, including lockfile or inventory digest | |
| Source and service-call evidence for the actual runtime decision paths | |
| Exceptions, affected properties and unresolved questions | |
| Name, role and date of the person making the statement | |

## Case and exchange evidence

Keep one result per implementation, fixture path and case ID from the [case manifest](cases.json). Use one row per check where a case requires several assertions. Retain exact input and output artefacts by digest or reproducible location.

| Implementation revision | File path and SHA-256, case ID, pointer or construction | Clause or requirement, policy and time | Command or harness invocation | Expected | Actual | Finding and evidence location |
|---|---|---|---|---|---|---|
| | | | | | | |

Record an unsupported or unrun case with its reason. For a superseded case retain the original ID, source reason and replacement ID, then record the replacement on its own row. For disagreements record both readings, actual results and the smallest input that reproduces the difference. A writer attaches one statement per rule in the [writer's self-report](../../roles/passport-writer.md#prove-it-the-writers-self-report).

For a fresh exchange record the scenario, participating parties and roles, endpoints, public policy and keys, fixture edition and both build revisions. Retain requests, responses, transaction and claim bytes, proofs as received, the policy and timing used, each report and any differences. Name the evidence for independent operation, funded execution or mined inclusion when one of those properties is asserted. Record who supplied and reviewed the evidence, when, and which questions remain open.
