# Wallet device exchange, version 1

This is a test interface for the Node.js driver. Keep the implementation independent of both supplied code paths. Use the public contracts under `reference/contracts/` and the pinned profiles. Treat BRC-100 as the wallet boundary, BRC-29 as the ordinary payment convention and BRC-207 as the colour permission boundary. The test transport adds no public wallet method or new wire standard.

## Connect a wallet

Copy `transport.mjs` into your own project beside your new `device.mjs`. This optional helper handles only process messages. For example, the entry below expects your team to supply `wallet.mjs`.

```js
import { serve } from './transport.mjs'
import { createDevice } from './wallet.mjs'

const device = await createDevice({ storage: process.cwd(), data: process.env.DPP_WALLET_DATA })
serve((op, data, review) => device.handle(op, data, review))
```

Return the value from `handle`, or throw an error with a safe `reason` token. Unexpected exceptions yield `wallet-error`. To request a decision, await `review(prompt)` and verify the returned challenge, digest and answer inside the wallet. The helper never approves a request or checks its terms. You may also implement the protocol directly.

## Process and consent

The harness forks the external `.mjs` once per actor with Node advanced serialisation and an isolated working directory. It passes `PATH` and `DPP_WALLET_DATA`, with empty `NODE_PATH` and `NODE_OPTIONS`. Resolve dependencies relative to the entry. Put disposable storage under the working directory. Terminate on disconnect. The harness is for trusted local adapters. Process separation does not sandbox untrusted code.

The data directory supplies `contracts/one-color/overlay.schema.json`, `contracts/paginated-history.schema.json`, `general.json`, `public.schema.json`, `lot-approval.json`, `allocation-approval.json` and the verified EPCIS 2.0.1 schema and context. Verify the selected edition and binding independently of documents received from an operator. Protect the verification inputs from modification in your own installation.

* Read one `{ op, data }` with `process.on('message', ...)`. Return exactly one of `{ result }`, `{ error: 'reason' }` or `{ prompt }` via `process.send`. A refusal may include a separate `code`. Preserve byte arrays and structured values. No JSON line framing. The local deadline is 20 seconds per request including decisions.
* A prompt suspends that operation. Accept only `{ op: 'decision', data: { challenge, digest, answer } }` for the pending review. Bind a fresh challenge and digest to the complete reconstructed terms, record and ordered layout. Reject substitution, cancellation and decline. Recheck the current history, authority, time and associated branches after approval. Return the result, error or next required review. Never treat an application request as approval.
* Use `network: 'test'` and `origin: 'holder.example'`. Show `operation`, `effect`, `role`, `signer`, `action`, `reason`, `format`, `assetId`, `passportId`, `recordId`, `subject`, `profile`, `profileDigest`, `product` and prior product. Include active holds and findings, issuer, actor, publisher, previous and next control, custody, destination, status, targets, grant or recovery authority, expiry and any relationship plan or inspection decision. Show carrier, fee limit, `feeSatoshis`, funding inputs and change. The reader compares the actual decisions in order.
* Set `dataAccess` to `public-only` except for `share-evidence`, `open-document` and `present-document`, which use `workshop-document`. Opening and presenting have zero fee and separate permission bound to recipient, transfer, claim, ciphertext, grantor, manifest, expiry and access mode. A public receipt grants no permission to read private evidence.
* Map local refusal types to the reason tokens in `expected.json`. Each pair gives the test case and its required refusal. A vertical bar separates accepted alternatives. Use `fetch failed` when the selected provider disappears. Some checks run on the counterparty. Never switch behaviour on scenario names. Reject unsupported requirements, invalid authority, stale or conflicting evidence, changed offers, repeated spends and other invalid requests before signing or crediting.

## Operations

The compiled requests under `reference/examples/one-color/wallet/interop/` give the exact field shapes and deliberately malformed variants. Start with `run.mjs` for managed custody and `editions.mjs` plus `editionFixtures.mjs` for the other deployments. Messages below use named object fields unless the input is a single value. Transaction and signature strings use the formats in the corresponding request and verification code. Use atomic BEEF for signed packets. Record outpoints use `txid:0`, module points use `txid.0` and the asset identifier uses `genesisTxid_0`.

| Operation | Input and expected result |
| --- | --- |
| `identity`, `restart`, `reinstall` | Return the compressed public identity. Restart retains installation data. Reinstall retains the device key with empty installation storage. A different process creates a different key. |
| `destination`, `paymentLock` | Use custody and counterparty, or the ordinary self payment selector, to derive a locking script in hex before enrolment. |
| `configure`, `observe` | Enrol the trusted declaration, profile, confirmation, role, remittances and fee terms. Observe the clock, provider pairs, header roots, authority, joint evidence and inventory independently. Return true. |
| `bootstrap`, `sync` | Validate the supplied receipt map against recovered records. Return the last record identifier. Reject rollback and preserve an unresolved disagreement across restart. |
| `view`, `status` | Return history, continuity, point and current control, or storage counters `receipts` and `signatures` with `point`, `stored`, `reserved` and `spent`. A public view never enables spending. |
| `acceptIssue`, `accept` | Check the complete unsigned issue or transfer, custody, time, destination and fee. Return signed acceptance only after recipient review. |
| `instruct`, `correct` | Reconstruct the requested change or delegated correction. Return `{ body, actorSignature }`. Actor authority and permission to spend are separate. |
| `build`, `prepare` | Complete an instruction with the publisher signature or recovery approvals, or validate a supplied record. Return `{ unsigned, custody }`. |
| `send`, `retry` | Review the exact unsigned layout and any acceptance. Return the signed packet in hex with submission disabled. Retry using the original input outpoint to recover the stored result. |
| `receive`, `restore` | Verify the packet and point or decrypt the sealed backup, recheck the live evidence, then credit once. Return status and `sealed`. |
| `portfolio`, `joint` | Enrol the selected member and linked deployment pins. Return true on enrolment and the joint report on read. |
| `endorse`, `associate`, `linked`, `issue` | Check the applicable role, mandate, component or succession step. Return the role signature, signed record or funded issue packet as requested. See `participants.mjs` and `related.mjs`. Preserve pending branches across interruption. |
| `inspect-item`, `inspection` | Sign the independently authorised observation and return its source and claim bytes, or return the verification report. Check the separate anchor. See `inspection.mjs`. |
| `export-copy`, `grant-copy` | Return the public file map or the independently authorised permit, encrypted document and signature. Exact retries must return the original bytes. |
| `evidence`, `archive`, `present-copy` | Return live delivery, photograph, claim and access checks, a portable report, or explicitly authorised plaintext for the exact decryption request. See `portable.mjs`. Offline evidence cannot credit or sign for a passport. |

The supplied control uses its own dependency graph and storage. A team can inspect its behaviour separately after implementing the boundary. Disclose any reused implementation code when reporting results. A script that forwards to the supplied wallet is useful only for checking the harness.
