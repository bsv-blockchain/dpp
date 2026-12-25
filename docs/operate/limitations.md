# Known limitations and open questions

Developers, operators and product teams can use these limits to decide whether a planned operation can proceed. Check them before starting, or when evidence does not arrive or a check reads `unknown`. Other guides link here for shared limits.

A receipt can be lost, a seller can change a page and a workshop can make a false statement. Keeping the original handles the first risk. Comparing the signed copy with the blockchain helps with the second. The third needs independent evidence of the work. [What can a buyer check?](../start/what-the-ledger-adds.md)

## Identify the version and deployment

| Input | Source and scope |
|---|---|
| Installed release | Check your lockfile. The published `dpp-release-2026-12-6` set includes `@bsv/dpp-overlay@0.4.0-beta.19`. The [operator images](../reference/release-sets.md#images) have their own build revision and digests. Rows that apply from `dpp-release-2026-11` onwards say November. |
| Earlier release | `dpp-release-2026-10-10`, including `@bsv/dpp-overlay@0.4.0-beta.12`. It stays on npm, and a deployment may still run it. |
| Hosted version | The [hosted reference](../deployment.md)'s capability document. Source changes do not upgrade that deployment. |

Limits apply to both releases unless a row names a version. [Resolved questions](#resolved-in-the-november-release) remain separate from open ones.

## Writing

| Limit | Effect | Action |
|---|---|---|
| The starter keeps both brand and recipient keys | Restoring the operator's evidence package elsewhere can restore a readable history. A new operator with different secrets cannot recreate the original spending key from a member or offer identifier. | Explain [who can request and sign each change](../learn/custody.md#what-the-starter-gives-each-party). Rehearse restoration of the original keys and permissions separately. A personal wallet or split custody requires a separate integration. |
| Managed handover can leave the service holding the only spending key | Losing the sole key freezes the current tip. A control authority still needs the actual unlocking signature. | Arrange [holder-controlled delivery](../learn/custody.md#leave-managed-custody) and test independent wallet recovery before closure. If an older tip has a treasury lock, obtain that treasury's spend. |
| Acceptance binding checks signed state fields | A valid receipt can accompany a different output lock. The receipt alone cannot establish recipient control. | Verify the recipient's wallet proof, observed lock and field 6 against the agreed destination before release and again after delivery. The source proposal is experimental. |
| Key possession alone cannot secure admission | The replacement may lack an accepted publisher, funding, profile support or permission to write. | Pin the expected genesis and policy history, agree a valid publisher transition, restore source transactions and rehearse a funded write locally. |
| Only a refused passport state says why | `X-Admission-Refusal` names the failed `tm_dpp` check. A refused `tm_attestation` anchor, or any refusal on an earlier index, answers `none`; only the operator's log gives the reason. | Before announcing an anchor, check that `GET /capabilities` accepts its anchoring service. For older indexes, check the [refusal causes](../packages/build-an-application.md#when-the-index-refuses-a-state) and request the log line. |
| Capability publisher keys lack windows and signatures | `GET /capabilities` is the index's word. It may refuse a listed key outside its timestamp window. | Check `GET /publisher-policy`'s signed chain against the operator's identity key ([tell operators apart](federation.md#tell-operators-apart)). Earlier indexes serve it only in evidence packages. |
| Publishing is a separate action from viewing | A signed-in demonstration brand can publish on mainnet when enabled. The starter can also publish to testnet. | [Check the network](../deployment.md#services), who pays and what becomes public. Use drafts for local work. |
| Earlier acceptance records use older signing | `managed-custody@1` signs directly with the custodian identity key. The November release writes `managed-custody@2` acceptance records with derived keys through a BRC-100 wallet. | Preserve old records and verify each under its own rule. Follow the [November migration](../migration.md#move-to-the-november-release) before changing signers. |
| November acceptance records have no dedicated retrieval route | With the chain alone, a stranger reads `evidenceAvailability` `unknown`, `referenced-artefact-unavailable` on a managed `TRANSFER`. Neither index nor registry serves individual records. | Arrange authorised delivery of the custodian's retained records. Where a package carries them under `authority`, read them with `acceptanceRecordsInPackage` from `@bsv/dpp-protocol`. Check for missing or withheld records before relying on an export. |
| Owner tier ciphertext has no fixed location | The state holds only its hash; holders and later recipients need another source. | Serve its UHRP content address, already given by that hash ([record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md), section 7). |

## Index host

| Limit | Effect | Action |
|---|---|---|
| Registration retains every policy entry | Each registration appends a `dpp-publisher-policy@1` version containing every earlier entry, including retired entries. The served chain grows with the square of the entry count. | Prefer `REGISTRATION=approval` on publicly reachable indexes. |
| Registration has a 256-entry cap | Each policy version holds at most 256 publishers. At the cap, the index answers `503 registration-unavailable`; revocation frees no space. | Ask the operator to start a new scope before reaching the cap. |
| Command-line policy updates are not immediate | A version appended by the operator reaches the running index at its next registration request, `GET /publisher-policy` or restart. | Account for that delay when changing admission. |
| Operator tokens are shared secrets | Everyone given `SUBMIT_TOKEN`, `ARC_CALLBACK_TOKEN` or `EXPORT_TOKEN` shares its value; requests cannot be distinguished. From overlay `0.4.0-beta.13`, per-publisher tokens (`dpp-index connection` or `dpp-index tokens issue`) distinguish `/submit`, `/retract` and `/arc-ingest` writers. Complete exports still use only shared `EXPORT_TOKEN`. | From that version, issue per-publisher tokens; reserve operator tokens for operator tools. Limit outside export access in time, then replace `EXPORT_TOKEN`. |
| WhatsOnChain is the only header source | Inclusion trusts its headers. Anonymous access allows a few requests a second. Outages drop proven states during synchronisation; five failed rounds leave them behind until retry. | Set `WOC_API_KEY`; no alternative-header setting exists. [Move checkpoints back](federation.md#move-a-checkpoint-back) for missed states rather than waiting. |
| The earlier release has no published operator image | Operators on `dpp-release-2026-10-10` build from a checkout. Images are available from the November set onwards. The current `dpp-index` and `dpp-validator` images were published on 15 December 2026. | Use the Compose preset in [run a service](README.md), which pulls the December images by digest ([digests](../reference/release-sets.md#images)). `dpp-overlay`, the index image's former name, is deprecated and is to be removed. |
| History/export snapshots expire after ten minutes | Longer pauses require restarting pagination; process restarts or another answering replica also lose the cursor. | Page promptly; restart when the cursor is lost. |
| `GET /evidence-package` includes only the newest 500 states | Longer histories are truncated. | Use the reference package's `GET /evidence-export` ([recovery](export-import-recovery.md)), a feature outside the standard. |
| `CHAIN_TRACKER=scripts-only` skips header checks | The index would admit unproven ancestry. | Use only for local development. |
| The signing example handles only a first, single-operator version | No ready-made tool signs a first version with multiple operators or a later chain version. | Sign `policySigningPreimage(policy)` from `@bsv/dpp-protocol` with every required key; check with `verifyPolicyChain` ([federation step 3](federation.md#3-sign-a-publisher-policy)). |
| A refused announcement spending a tip marks it spent in the engine | Lookups and history stay unchanged, but peers are no longer offered that tip. | Announce a valid successor; peers are then offered it with its lineage. |

## Synchronisation

| Limit | Effect | Action |
|---|---|---|
| Synchronisation only pulls | An index receives records only from the peers it pulls from; that gives the peer nothing. | [Each side names the other](federation.md#which-way-records-flow). |
| Missing funding ancestry | An unproven state needs every input. For a proven funding transaction the receiving host can use its change without importing the other passport. | Check that the source can serve the funding transaction and its proof. |
| Incomplete incremental graph | Earlier receivers can skip an input that they hold. This host requests it again to verify the new state. Long histories can still exceed graph limits. | Check missing outputs after each round. [Push the proof](wallet-broadcast-proofs.md#follow-one-write) to each index when it becomes available. |
| Missed outputs wait for back-off | After five rounds the checkpoint advances; the index asks for it again after about an hour of rounds, doubling to about a day. The in-memory schedule is lost on restart. Retry alone fixes nothing; beta.9 never retries. | Fix the cause and [move the checkpoint back](federation.md#move-a-checkpoint-back) rather than waiting ([read the log](federation.md#read-the-synchronising-indexs-log)). |
| Only the receiving index logs why an output did not arrive | Peers cannot query the reason. | Read that index's log. |
| Only current outputs and their lineages synchronise | Separately retained evidence does not travel. | Use [exports](export-import-recovery.md). |
| Admission settings determine which records peers hold | Each uses its own publisher policy and `ANCHOR_SERVICE_KEYS`; `tm_uora_dpp` requires `SYNC_LEGACY=1`. Narrower settings retain less. | Match settings, then [compare held records](federation.md#7-confirm-both-hold-the-same-records). |
| Lookup BEEF depends on how a state arrived | Byte comparison can fail for identical states. | Compare transactions and merkle paths as `spec/services.md` section 1 defines, not BEEF bytes. |

## Parked: discovery and advertising

The overlay package keeps SHIP peer discovery and SHIP/SLAP advertising as options, parked outside the standard on 12 November 2026 ([federation](federation.md#parked-find-peers-automatically)). These limits apply when they are on.

| Limit | Effect | Action |
|---|---|---|
| Discovery finds only advertised indexes | `SYNC_DISCOVERY=ship` pulls from SHIP-advertised indexes trackers return for its topics, alongside named peers. An advert proves only that a key signed it; admission is unchanged. New indexes need `ADVERTISE=1` to be found. Beta.9 neither discovers nor advertises. | Put relied-on peers in `SYNC_PEERS`; [discover others](federation.md#parked-find-peers-automatically) and [advertise your index](federation.md#parked-advertise-your-index). |
| Nothing revokes adverts | After a move or shutdown, trackers still return old SHIP/SLAP adverts. Discovering indexes find nothing and back off. | Spend old tokens with the advertiser's wallet; the index never does ([advertising](federation.md#parked-advertise-your-index)). |
| Discovered peers have no page or time budget | The overlay SDK requests up to 10,000 outputs per page (reference indexes return at most 500), continuing while pages are full. It fetches every output's graph without a time limit. Rounds never overlap, so large or slow peers delay every round. | Lower `SYNC_MAX_DISCOVERED`, choose `SLAP_TRACKERS`, or disable discovery and name peers ([discovery](federation.md#parked-find-peers-automatically)). |

## Proofs and retraction

| Limit | Effect | Action |
|---|---|---|
| Later proofs do not synchronise | Indexes keep the first bytes received; synchronised unproven states stay unproven. | Push proofs to every holding index's `POST /arc-ingest`, using its own callback token ([wallet, broadcast and proofs](wallet-broadcast-proofs.md)). |
| No duty assigns delivery of later proofs to peers | No writer or gateway is responsible yet. | Agree delivery with peer operators. |
| Retraction does not propagate | Synchronisation carries admissions only, so a peer that pulled a withdrawn state keeps serving it as the tip. | The peer's operator withdraws it with their own `POST /retract` ([federation](federation.md#when-a-record-does-not-arrive)); tell peer operators, as for proofs. |

## Capability documents

| Limit | Effect | Action |
|---|---|---|
| An index on an earlier release names no exporter key | Its capability document carries no `exporterIdentityKey`, and its packages are signed with a raw key. | Use the [hosted reference key](../deployment.md#the-hosted-reference); ask other operators for theirs. From this release an index names `exporterIdentityKey`, which you still compare with the key its operator gives you. |
| Operator names bind no key | Documents can share a name. | [Distinguish operators by keys](federation.md#tell-operators-apart). |
| Older registries may return the earlier document | The [hosted registry](../deployment.md#services) returns the common capability document. Other deployments may differ. | Check the role, protocols and representations using [the matching schemas](../reference/contracts.md). Handle an earlier document separately. |

## Finding records

| Limit | Effect | Action |
|---|---|---|
| A GTIN and serial find a passport only on the current release | Earlier indexes need the exact identifier, including its host, or chip `uid`. `01/<gtin>/21/<serial>` alone finds nothing under another host. GS1-key lookups find only passports that index holds. | Use `gs1Key` on the current release; otherwise request the [full address](../identifiers.md#use-the-identifier-throughout-the-request). |
| No discovery maps publishers to indexes | A passport identifier alone cannot locate its states. | Obtain the index from the publisher, for example its passport page. |
| Anchors do not identify their registry | Registries do not exchange claims. Anchors are findable on holding indexes, but fetching claim bytes requires a known registry. | Obtain it from the publisher. Without bytes, claim checks read `unknown` ([registry](../implement/roles/registry.md#the-minimum-a-registry-serves)). |
| No directory maps brands to keys | Readers get issuer/publisher keys from brands or applications. | Keep accepted keys as [trusted parties](../packages/dpp-protocol.md#gather-a-passports-evidence). |

## Registry

| Limit | Effect | Action |
|---|---|---|
| The registry image starts in demo mode | The [local demo](README.md#local-registry-demo) accepts supported fixtures only. A restart clears the records and changes the signing key. | Configure a [persistent registry](README.md#persistent-registry) for evidence cleared for public disclosure. |
| The preview limits each signed export to 500 records and 16 MiB | Larger exports return HTTP 413 without a partial package. | Page `GET /attestations` and retrieve each claim's proof. Keep a separate database backup. |
| Registry exports are scoped | They lack token history, restricted evidence and keys. | [Retain these separately](export-import-recovery.md). |
| Hosted registry has no complete export | One-step export is unavailable. | Page `GET /attestations`. |

## The verification report

| Limit | Effect | Action |
|---|---|---|
| Token-payload schema checks need a caller validator | Readers before protocol `0.3.0-beta.10` do not check token payload profiles. From that version, without policy `payloadValidator`, `schema` is `unknown` for every token state. A payload declaring no profile produces `unknown`, `profile-undeclared` either way. | Supply `profilePayloadValidator(ajv)` from `@bsv/dpp-profiles` as `payloadValidator` ([profiles](../packages/dpp-profiles.md#check-a-payload-against-its-profile)); declare `profile` and `profile_version` in every payload. |
| Identity assurance is Ring 0 | The platform vouches for account and brand name; nobody checks legal identity. | Treat the name as the [platform's statement](../learn/identity-and-authority.md). |
| DID publication is separate from DPP issuance | The starter signs as `did:key`. The DPP packages do not publish or update DID documents. | Use the [BSVA producer guide](https://bsvblockchain.com/docs/did/guides/producing/) for `did:bsv` and [check the issuer's assertion grant](../learn/dids.md#connect-a-did-to-a-claim). |

## The hosted reference

| Limit | Effect | Action |
|---|---|---|
| Writes require operator tokens | Without them, you cannot announce to the index or store on the registry. | Run your own index or [contact the programme](../start/choose-your-path.md#contact-the-programme). |
| `dpp.bsvb.net/verify` reads only the hosted index | Your index's passports remain not found until the hosted index pulls them. | Use [your own reader](../quick-start.md#read-a-live-passport). |
| A published key alone does not establish authority | A registry advertises anchoring services in `publisherPolicy.anchoringServices`. | Confirm the keys independently and distinguish them from the [export signer](../deployment.md#where-the-hosted-services-fall-short). |

## Resolved in the November release

These rules are implemented in the November packages on npm. An npm upgrade alone does not apply them; applications must integrate the workflow.

| Former open question | November rule |
|---|---|
| Disclosure of the `legitimate` and `authority` tiers | One owner commitment covers the restricted object. Each disclosure is re-encrypted to an authorised reader's identity key and includes only their entitled tiers ([record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md), section 7). |
| Writing for a holder after a hand on | A custodian's update or retirement for a managed holder depends on custody: the chain cannot show that the holder asked, and the verification report's limits say so. The instruction record that once recorded the request is parked outside the standard ([parked instruction records](../reference/parked/managed-instruction/README.md)). |
| Managed transfer locking key | The [managed writer convention](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/managed-custody.md) selects the field-6 controller key as the lock. Inspect the actual output separately. A custodian can hold that key for a managed identity. |
| Structured lifecycle-claim data | Native claims carry no evidence facets; a profile mapping reads its facets from other evidence, such as a state's `event_data`, and `recordId` identifies the state outpoint `<txid>:<outputIndex>` ([claim rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md), sections 3 and 4). |

## Open questions in the standard

Do not invent answers. Allow for changes, and stop a dependent operation until its required decision is made.

| Question | Where it stands |
|---|---|
| Operation-specific `event_data` fields | No profile defines them. |
| Profile versioning and canonical definitions | Until governance is settled, frozen `@bsv/dpp-profiles` manifests define them ([status](../start/status.md)). |
| Remaining decisions and boundaries | Older-anchor issuer formats, long-term reference-index hosting, companion-profile submission and brand self-custody remain in [open decisions](../start/status.md#open-decisions). The fixture guide explains how to record a disagreement under the draft governance rules ([source gaps](../implement/fixture-runner.md#source-gaps)). |
