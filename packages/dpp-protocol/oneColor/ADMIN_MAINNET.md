# Admin Mainnet pilot for direct 1Color issuance

This private Node.js entry point issues and reads one experimental `dpp-1color@4` General item on Mainnet. It uses the v4 layout and signs `network: 'main'`. It cannot upgrade Testnet records. The standard reader still requires Testnet. The ordinary protocol package and production PushDrop rules are unchanged.

## Build the private archive

From the repository root with the locked dependencies installed, run `npm run check:1color -w @bsv/dpp-protocol -- --admin-mainnet`. The pilot archive is `packages/dpp-protocol/oneColor/dist/bsv-dpp-protocol-0.0.0-1color.12.admin.1.tgz`. The default preview build excludes the pilot. Keep the archive on the server and pin its digest in the consuming application.

## Access and review

Import `openAdminMainnetPilot` from `@bsv/dpp-protocol/one-color/admin-mainnet` only on the server. The hosting application owns authentication and the deployment switch. It must deny public routes, validate each request against its authenticated session and install all callbacks itself. Never take a role, authorisation callback, wallet, funding source or approval result from a request body.

Pass an `AdminAccess` with explicit `enabled: true`, `network: 'main'` and a live `currentAdmin()` check. The check returns a stable opaque session reference only for an authorised admin, otherwise `undefined`. Use a separate handle for each session. The reference stays off the record. Possession of this library conveys no platform permissions. Anyone controlling their own host can implement their own callbacks.

1. Supply `issue(request, host)` with the intended item, pinned issuer, publisher and first holder, a fresh request ID and nonce, and a UTC time window of at most ten minutes. Use canonical public JSON for a General v2 item. Keep private data out of the public record.
2. Install separate issuer, publisher and receiving wallet adapters. Each must identify its network and key. Both parties derive the same BRC-207 ISSUE destination with the prefix `dpp4-mainnet-pilot` and the request ID as suffix. The receiving wallet retains the spending key. The host must verify the specific BSV chain and the wallet's ability to recover the output before use.
3. Resolve `quote(requestId)` from a dedicated Mainnet issuer wallet. Use one independently checked unspent ordinary P2PKH output and the BSV Broadcaster mining policy. Keep this quote stable while the reservation belongs to this request. The host sets per-issue fee and total spending limits. The pilot reserves 500 sats for the holder and caps the fee at 1,000 sats. It prices a serialised draft with bounded signatures and returns change only to the funding script.
4. Show the complete `MainnetReview` to the admin, including network, public fields, destination, input, change, fee and total. The issuer and publisher have signed the record at this point. Funding is still unsigned. Only `approve-mainnet-issue` continues to the holder's separate `confirmReceipt(review, unsigned)` prompt. The wallet must independently check the intended item, terms and destination before returning `accept-mainnet-issue`. Both decisions are mandatory. Access, network, destination, funding and expiry are checked again before signing.
5. Implement `reserve(review, acceptance, unsigned)` in durable storage. Atomically enforce request and outpoint uniqueness, the approved layout, account limits and the aggregate budget. Persist the reservation before returning true. Restrict `signReserved` to these exact bytes, sign once without broadcasting and persist the result before returning it. On interruption reconcile the journal before retrying. Never release a possibly spent coin based on a timeout.
6. Save the returned evidence privately. Authenticate the expected details separately. Use `read(expected, evidence)` to check the exact layout, funding signature, issuer and publisher signatures, private receipt and issuer confirmation. This offline check cannot establish chain membership, settlement, spendability or wallet inventory.

## Deployment boundary

The host controls the funding wallet and the code that presents the review. A compromised host could abuse its own keys or misstate a review. Protect the keys, authorisation policy and journal independently. The host cannot produce the holder’s acceptance without its signing authority. The pilot has no broadcaster, public resolver, transfer or recovery workflow. It does not grant permission to publish a production passport.

Before a separate live trial, validate the receiving wallet on Testnet, verify Mainnet funding and recovery, and obtain explicit approval for each broadcast. Persist the exact signed transaction before submission. Only report acceptance after independent BSV Broadcaster status reaches SEEN_ON_NETWORK or later with no competing spend. This assumes first-seen processing and does not model miner collusion.
