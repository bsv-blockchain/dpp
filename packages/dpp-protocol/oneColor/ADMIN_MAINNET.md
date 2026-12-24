# Admin Mainnet pilot for direct 1Color issuance and transfers

This private Node.js entry point issues and reads one experimental `dpp-1color@4` General item on Mainnet. It uses the v4 layout and signs `network: 'main'`. It cannot upgrade Testnet records. The standard reader still requires Testnet. The ordinary protocol package and production PushDrop rules are unchanged.

## Fictional Mainnet records

Use a fresh random UUID v4 as the request ID. Spread `mainnetSample(requestId)` from `@bsv/dpp-protocol/one-color/mainnet-sample` into the request. The wallet must independently derive and compare these fields before accepting. The sample binds the passport ID, subject, generated serial, fictional maker, public General document and empty protected digest. Never pass a customer record or a real product identifier into this exercise.

Only `sampleCorrection(currentCareNote)` may replace the care instructions. The writer checks the origin and previous corrections before preparing another spend or signing a repair. A host must also call `isSampleBranch` on the verified issue and ordered requests before publishing saved bytes, including retries. Keep earlier evidence readable without using it for new writes. Label the review, passport and certificates **Experimental 1Color v4**. A real transaction exposes public keys and the sample permanently.

## Build the private archive

From the repository root with the locked dependencies installed, run `npm run check:1color -w @bsv/dpp-protocol -- --admin-mainnet`. The pilot archive is `packages/dpp-protocol/oneColor/dist/bsv-dpp-protocol-0.0.0-1color.12.admin.5.tgz`. The default preview build excludes the pilot. Keep the archive on the server and pin its digest in the consuming application.

## Access and review

Import `openAdminMainnetPilot` from `@bsv/dpp-protocol/one-color/admin-mainnet` only on the server. The hosting application owns authentication and the deployment switch. It must deny public routes, validate each request against its authenticated session and install all callbacks itself. Never take a role, authorisation callback, wallet, funding source or approval result from a request body.

Pass an `AdminAccess` with explicit `enabled: true`, `network: 'main'` and a live `currentAdmin()` check. The check returns a stable opaque session reference only for an authorised admin, otherwise `undefined`. Use a separate handle for each session. The reference stays off the record. Possession of this library conveys no platform permissions. Anyone controlling their own host can implement their own callbacks.

1. Supply `issue(request, host)` with the intended item, pinned issuer, publisher and first holder, a fresh request ID and nonce, and a UTC time window of at most ten minutes. Use canonical public JSON for a General v2 item. Keep private data out of the public record.
2. Install separate issuer, publisher and receiving wallet adapters. Each must identify its network and key. Both parties derive the same BRC-207 ISSUE destination with the prefix `dpp4-mainnet-pilot` and the request ID as suffix. The receiving wallet retains the spending key. The host must verify the specific BSV chain and the wallet's ability to recover the output before use.
3. Use a server BRC-100 wallet through `MainnetTreasuryHost.treasury`. Pin its Mainnet identity separately from the issuer, publisher and holder. Supply the Broadcaster mining policy and independently check the wallet's source outputs. The host sets per-issue fee and total spending limits. The record specifies a 1,000 sat fee ceiling and a 500 sat carrier. Both approvals bind the exact cost, all ordered inputs and all wallet change. Earlier direct-funding evidence retains its original single-input, exact-fee checks.
4. Show the complete `MainnetReview` to the admin, including network, public fields, destination, input, change, fee and total. The issuer and publisher have signed the record at this point. Funding is still unsigned. Only `approve-mainnet-issue` continues to the holder's separate `confirmReceipt(review, unsigned)` prompt. The wallet must independently check the intended item, terms and destination before returning `accept-mainnet-issue`. Both decisions are mandatory. Access, network, destination, funding and expiry are checked again before signing.
5. Implement `reserve(review, acceptance, unsigned)` in durable storage. Atomically enforce request and outpoint uniqueness, the approved layout, account limits and the aggregate budget. Persist the reservation before returning true. Restore the reserved action in `beforeSign` only for the approved bytes. Persist the returned signed evidence before offering publication. On interruption reconcile the journal before retrying. Never release a possibly spent coin based on a timeout.
6. Save the returned evidence privately. Authenticate the expected details separately. Use `read(expected, evidence)` to check the exact layout, funding signature, issuer and publisher signatures, private receipt and issuer confirmation. This offline check cannot establish chain membership, settlement, spendability or wallet inventory.

## Wallet reservations

The pilot requests a single unsigned `createAction` with fixed output order and `noSend`. Only the token is requested. Additional outputs must be ordinary change identified by the wallet in `noSendChange`. Keep the draft, reference and any wallet-specific pending state server-side. Use `retain` to capture this state before pausing for approval and pass the same draft on resumption. Abort abandoned unsigned actions through the wallet. Never abort a reservation once signing could have started.

The pilot calls `signAction` with `noSend` only after reservation. The host must verify the returned evidence and seek separate approval to release the saved transaction by ID. For public verification, pin `fundingMode: 'brc100'` alongside the independently authenticated genesis ID and supply `additionalInputs` in order, even if empty. Never include the pending action, wallet reference, issuer confirmation or private holder acceptance.

## Deployment boundary

The host controls the funding wallet and the code that presents the review. A compromised host could abuse its own keys or misstate a review. Protect the keys, authorisation policy and journal independently. The host cannot produce the holder’s acceptance without its signing authority. The pilot has no broadcaster, public resolver or recovery workflow. It does not grant permission to publish a production passport.

Before a separate live trial, validate the receiving wallet on Testnet, verify Mainnet funding and recovery, and obtain explicit approval for each broadcast. Persist the exact signed transaction before submission. Only report acceptance after independent BSV Broadcaster status reaches SEEN_ON_NETWORK or later with no competing spend. This assumes first-seen processing and does not model miner collusion.

## Direct transfers

The private archive also exports `openAdminTransfers` from `@bsv/dpp-protocol/one-color/admin-transfers`. Install this on authenticated server routes only. Pin the network and pass a live admin session check. Each operation must start from the original independent expectations, signed issue, issuer confirmation, private acceptance and ordered transfer evidence from the host journal.

Use `read` to replay a single direct General v4 branch. Check the current output independently before spending. Request the receiving identity and derive the new BRC-207 destination with the original asset ID, the network's issuance prefix and a fresh request ID. Both wallets must check the chain and destination. Use `prepare` with a fresh nonce, a ten-minute window, the current mining policy and a trusted clock. A single successor retains the unit and the remaining satoshis. There is no extra funding, change or fee fallback. A recipient can receive at most one transfer in the branch.

The holder reviews and signs the actor proof. Pass it to `verifyActor` before asking the original publisher to sign the returned proof. Use `offer` to obtain the exact unsigned transaction and again with the recipient's private acceptance before the holder approves spending the previous output. Use `complete` with that input's unlocking script. It checks the spend, signatures, receipt and full history. Persist the evidence atomically against the previous output before any explicit broadcast. Reconcile uncertain results using only the saved bytes. A successful replay establishes neither settlement nor spendability. Keep private receipts out of public views.

## Direct lifecycle

The [programme](https://github.com/bsv-blockchain/dpp-issues/issues/165), [native design](https://github.com/bsv-blockchain/dpp-issues/issues/60) and [implementation plan](https://github.com/bsv-blockchain/dpp-issues/issues/170) separate operation, status, reported event, authority and wallet custody. This adapter uses the existing direct v4 processor at deployment, one indivisible unit at output zero and no minting authority. Keep the deployment ID and network fixed for the entire history. It handles this subset of the wider trial rules.

| Request change | Operation | Actor | Result |
| --- | --- | --- | --- |
| Omitted | TRANSFER | Current controller | Active, new controller and private acceptance |
| hold | UPDATE | Current controller | Inactive until release |
| release | UPDATE | Current controller | Active, references the outstanding hold |
| correction | UPDATE | Original issuer | Replace only the General care instructions, preserve any hold |
| retire | RETIRE | Original issuer | Archived, zero units, signed receipt at output zero |

Use the same prepare, review and save sequence as a transfer. Review the actor proof returned by the step. Require the named actor, the publisher and the holder of the previous output to approve their respective proofs. An issuer decision cannot spend the holder's unit. Pass an undefined acceptance for a state change without a new recipient. Show both values of any correction. A hold blocks transfer and retirement. Release targets its exact outpoint, even across a correction. The first update after deployment moves from the ISSUE key to the asset-specific key with the issuer as counterparty and the update request ID as suffix. Later updates preserve that lock. On retirement return the remaining sats after the fee to the previous destination. Reject a missing receipt, a substituted output or any attempt to continue after retirement. The pilot does not add a fee input if the remaining carrier is too small.

Use the browser-safe `one-color/direct` entry point to reconstruct the intended successor with `directStep` and compare the exact canonical bytes, cost and destination before signing. Hosts must verify the receiving derivation with the actual holder. Every action requires independent checks for the current network and previous spend. A cached review is insufficient.

## Claims and portable evidence

`observeRepair` takes a verified origin and branch, a unique event URN, a UTC instant, the issuer signer and a pinned GS1 artefact directory. The issuer reports a repair as an EPCIS ObjectEvent. The captured source commits to the network, deployment, product, profile, passport and exact state. Store the resulting canonical claim separately. It carries no third-party inspection or inclusion assurance. A repair consumes no unit. The verifier requires a matching source, signature, authority, event and state. Unavailable observations are reported separately from continuity.

Use `readDirectEvidence` from `one-color/direct-evidence` with independently obtained network, genesis transaction ID, passport ID, issuer and publisher. Authenticate the funding output separately. Supply the funding outpoint, locking script and amount with the ordered raw transaction hex. For a packet with repair observations use `reviewDirectBundle`. Do not derive trust from a packet's own expectations. A public history with missing recipient decisions is incomplete. Supply authorised receipts separately by request ID. The receiving derivation is a hint for a compatible wallet to check against the output. A retired history has no receiving key. Neither report determines inclusion, uniqueness, current control or spendability. Never infer an authorised retirement from a missing output.

The `one-color/sector` reader checks Testnet v8 histories of individual batteries and textiles against a separately approved public projection, canonical product identity and pinned binding digest. Validate the original document and access tiers with the corresponding profile validator before approving the projection. Keep restricted documents off chain. Managed exit needs managed issuance, exceptional recovery needs its pre-authorised recovery key and independent fee inputs need the funded processor. Existing v4 units cannot acquire these capabilities retrospectively. Custom lots keep their own approval, granularity and quantity rules.

Run `npm test -w @bsv/dpp-protocol -- test/oneColor/adminMainnet.test.ts test/oneColor/sectors.test.ts` for synthetic spends and refusal cases. Run `npm run check:1color -w @bsv/dpp-protocol -- --admin-mainnet` to check a clean consumer. No live deployment, independent wallet certification, production cutover or standards approval follows from these results.
