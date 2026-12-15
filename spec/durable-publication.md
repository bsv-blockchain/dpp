# Durable publication and recovery before closure

**Status: working draft, pre-1.0.** This supplements [portable evidence](portable-evidence.md) sections 2 and 3. It leaves existing signatures, profile editions, state rules and package formats intact. The requirements below apply to an operator making a durability claim. A recipient can check individual records even if the service does not meet them.

## 1. State the recovery promise

Publish the recovery purpose, evidence classes, disclosure rules, time horizon and independently administered recovery service before accepting publication. For each class list the original suppliers, named sources, selection criteria, cutoff and signed snapshot identifiers. Identify the network, exact passport identifier, genesis, tip, chosen branch and competing observations. Bind an item inventory to this scope using lengths and digests. Include an entry for every expected item, including any item mentioned by a commitment, reference, relation or a withheld record. When listing an item would disclose restricted information, keep the detailed inventory protected and publish only a safe coverage statement.

Distinguish three capabilities.

- A **reader** can discover the original identifier and retrieve the complete public history and declared public lifecycle claims, even if an original URL fails. Publish a durable locator or carry the canonical identifier and independent discovery route on the product. A hostless product key can find candidates. Establish the original subject independently before treating one as the product.
- An **authorised holder** can recover the reader's evidence and the holder's protected material. Test entitlement, decryption and wallet restoration separately. The holder needs the actual eligible output and its spending authority to continue. A recovered record or identity cannot move a sole-key output after the only key is lost.
- An **authorised successor operator** can also reconstruct the selected services, including their lookup mappings and any outstanding decisions. Require separate mandates for each role. A reader's mirror has no implicit entitlement to private records, signing power or publisher approval.

## 2. Inventory by purpose

For a public recovery promise make all public parts obtainable by a reader, directly or through the independent service. A bounded scan result alone cannot meet this requirement. For the other purposes also supply the applicable protected column to that recipient through an authenticated channel. Apply the original disclosure policy, any narrower current entitlement and applicable retention limits. No beneficiary gets another party's entire backup by default.

The following twelve classes describe recovery duties across sources. They can span multiple packages and separately retained files. Keep the existing [package inventory categories](portable-evidence.md#2-the-evidence-package) and signatures. For example, one original BEEF can supply both transaction and proof evidence. Record which items it covers and check each duty separately.

| Class | Public reader | Authorised holder supplement | Authorised successor supplement |
| --- | --- | --- | --- |
| States | Signed manifests and coverage, genesis through selected tip, order, predecessor outpoints, transfers, retirement, replacements and forks | Holder-specific grants | Admitted ranges, spending edges and source sequences for rebuilding the index |
| Transactions | Original serialisations, scripts and outpoints of states and independent anchors | Authorised private input evidence | Retained input material required to replay admission |
| Proofs | BEEF, inclusion paths, heights and header references for each transaction, including separately supplied anchor paths | Proofs of restricted records within scope | Required ancestry, proof updates and withdrawals |
| Claims | Exact signed public bytes, media types, representation versions, issuers, subjects, corrections, supersession and revocation links | Restricted originals and exchange evidence | Authorised relation journal, source boundaries and unfinished operations |
| Anchors | Original transaction and output for every bound subject, digest, script and anchoring service | Bindings for restricted claims | Subject and anchor mappings for discovery |
| Receipts | Public commitments and safe declarations of missing or withheld acceptances | Signed acceptances, terms and linkage under the applicable [custody edition](managed-custody-v3.md) | Authorised pending handovers, expiry, idempotency and cancellation state |
| Attachments | Each promised public original, digest, length and media type | Sealed attachments and access instructions | Authorised originals and reference mappings |
| Protected tiers | Disclosable commitments and coverage only | Encrypted tier bytes, public derivation parameters and authorised key recovery references | Encrypted records and applicable wrap and grant history |
| Authority | Historical issuer evidence, keys, rotations, trust references and authority intervals | Evidence of current entitlement and its scope | Independent mandate for each role, rotation and revocation decisions, new approvals where required |
| Policies | Signed publisher and admission policy history, effective versions and trusted checkpoints | Applicable disclosure and recovery terms | Historical decisions and policy transitions needed to resume service |
| Profiles | Exact record, industry, custody and verification editions, bindings, schemas, contexts, digests and notices | Licensed artefacts provisioned separately against their digests | Equivalent permitted access to each required edition |
| Status | Dated spend, status and revocation observations with sources, verification reports, heights or times and expiry | Restricted status records | Original decisions and authority for fresh checks |

Keep seeds, private keys, access tokens, session material, unredeemed codes and signing credentials out of evidence packages. Protect identifying metadata and restricted records in transit, in replicas and on export. Provision decryption and signing capabilities separately. Test key rotation and changed entitlement after account-provider loss. Revoking future access cannot erase earlier copies.

### Access to all parts

Before closure, document who may request each part, the retrieval route, who grants and renews access, the required authority evidence, and an alternative when the original service disappears. Identify the beneficiary independently of any application account. A restricted export route can supply a public inventory through an authorised collector. In that case provide the reader with an independent way to obtain all public parts without disclosing the collector's credentials. A registry export alone cannot supply the token history. An index export alone cannot supply claim bodies it never held.

## 3. Coverage and verification

Define the expected inventory from the publication and disclosure commitments independently of the copy received. Reconcile each class against the served bytes and the references found while reading them. Declare a genuinely inapplicable class with a reason. Keep restricted commitments visible where permissible. Omitting a required class or changing its purpose cannot silently turn a failed recovery into a pass.

| Finding | Meaning and action |
| --- | --- |
| Missing | Required bytes, pages, dependencies or references cannot be obtained. Record the affected identifiers and source |
| Withheld | A known item was excluded by access or distribution policy. Test the authorised route separately |
| Expired | A grant, status observation or service mandate has passed its permitted interval. Report historical evidence and obtain fresh authority for current use |
| Unproved | Required inclusion, signature, authority, binding or interpretation could not be established. Name the missing trust input or check |
| Invalid | A check contradicted the supplied evidence. Refuse the affected binding or operation |
| Verified | Name the checks that passed, their scope, policy and time. Retain other findings independently |

Verify exporter identities against independent pins. Assemble every part of a snapshot in order and verify the signed coverage, ranges and digests. Refuse missing, repeated, inconsistent or modified parts. Check raw transactions against their identifiers and proofs, reconstruct ancestry through the original genesis and verify each transition. Check headers under independent trust. Verify every credential, attachment and signed acceptance against its subject and commitment. A separately signed repair can have its own anchor without a passport spend. Replay that original binding, never fabricate an anchor to fill a gap.

For each expected item record the class, source, outcome, reason and checks affected. Report any class that cannot be recovered and the purpose this prevents. Distinguish a check that could not run from a failed check. For example, a verified claim signature can coexist with an unproved anchor and a withheld attachment. Retain the verified finding without claiming the missing evidence. An expired grant cannot authorise a new read.

Report snapshot completion, continuity, inclusion, authority, disclosure coverage, spend observations and freshness separately. A complete source snapshot describes one source and cutoff. It cannot establish that all sources were discovered, that no event was withheld or that the last supplied output is still unspent. New observations after recovery do not replace the originals.

## 4. Acknowledgement, renewal and succession

1. Record independent control of storage, identities, access, funding and operation. Distinct hostnames, keys or databases alone are insufficient. Pin the recovery service and its authorised signing identity outside the export.
2. After committing the required bytes, read them back at the independent service, verify the inventory and exercise authorised retrieval. Obtain its signed acknowledgement bound to the inventory digest, purpose, scope, service identity, effective time, renewal deadline, retention horizon, recovery time and permitted loss. Keep the receipt and the trusted inventory outside the original provider. Blockchain acceptance and a signed source export alone leave retention pending.
3. Require zero loss of acknowledged immutable evidence. Measure recovery time from declared loss until the beneficiary has retrieved and verified the required evidence, including access recovery. The reference objective is at most 24 hours. State the applicable limit and retention horizon separately from any regulatory obligations.
4. Record each successful inspection, its receipt digest, service mandate and time in a log protected independently against rollback. Renew and repeat readback and access checks before the earliest renewal, retention, grant, mandate or scheduled inspection deadline. Treat the deadline as exclusive. Preserve earlier receipts. A changed inventory needs a new acknowledgement and reconciliation with the previous one.
5. Suspend the affected durability claim on a gap, revocation, missed deadline, untrusted signer, degraded access or unmet objective. Alert the responsible operators and recheck after repair. A late renewal cannot erase a gap. Overlapping acknowledgements alone cannot prove continuous availability.
6. Before closure or rotation, authenticate the successor through an independently trusted mandate. Complete an overlapping readback, obtain a fresh acknowledgement and exercise recovery without the old provider. Retire superseded access once the replacement is operational, subject to current revocations. For unexpected loss use the last independently acknowledged copy, identify the uncovered interval and refuse operations requiring missing authority.

## 5. Demonstrate recovery before closure

Run the exercise for each promised purpose. Use independently held source keys, inventory commitments, history endpoints, trust inputs and access arrangements. Block the original application, domain, issuer, custodian, registry, index, account and key services during recovery. Record the unavailable dependencies and any surviving services used. Start with an empty destination. Check the recovered bytes and bindings against the independent expectations, including the original genesis and selected tip. Test protected opening with current authority and refusal with expired or withdrawn access.

Exercise histories immediately below, at and above the advertised package limit. With the reference index's 500-state bound, use these cases on a single continuous history whose evidence is available.

| States | Public bounded package | Authorised complete export |
| --- | --- | --- |
| 499 | 499 states including genesis | Recover 499 states and 498 predecessor spends |
| 500 | 500 states including genesis | Recover 500 states and 499 predecessor spends |
| 501 | Newest 500, missing genesis, incomplete for the snapshot | Recover 501 states and 500 predecessor spends across multiple parts |

A byte bound may require earlier splits. Require authorisation on every restricted request. Check signed part coverage, finality, expected counts and contiguous ranges for one subject and snapshot. Refuse a missing first, middle or final part, an overlap, a repeated index, a mixed snapshot or altered bytes. Confirm that losing the original service or its cursor after collection does not prevent offline reassembly.

Record start and finish times, actual elapsed time, the last acknowledged inventory, per-class results and every unrecovered item. Compare elapsed time to the declared limit and reconcile every acknowledged item for zero loss. A fast partial restore fails the affected purpose. Report any later unacknowledged changes separately. Keep the detailed exercise record under the same disclosure restrictions as its contents.

The service chooses its storage, transfer mechanism and acknowledgement format. The reference index provides an optional retention helper and local shutdown exercise, documented in `packages/dpp-overlay/README.md` in the source checkout. A helper result concerns one declared inventory at one inspection time. Independent administration, real recovery time and future availability need operational evidence.
