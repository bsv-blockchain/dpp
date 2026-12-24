# Offline passport credential exchange

This example uses one GS1 demonstration item, `https://id.example.org/01/09520123456788/21/SERIAL-0001`. Revisions `r1` and `r2` show issuance and revocation. Revision `r3` adds an assessment and a traceability event. It needs no account, purchased number, signing service or transaction. The fixed evidence uses 1 December 2026 at 12:15 UTC as its evaluation time. A reader using today's clock must treat the archived lists as stale.

## Replay the linked credentials with Node.js alone

Run this from the source checkout with Node.js 22.23.4 or later. It works before installing packages, without a network connection, cached artefacts or a running service.

```sh
node examples/passport-exchange/offline.mjs
```

The reader verifies three ES256K signatures and four P-256 status list proofs. Initially both claims have evidence. After revocation the passport remains active, the assessment and event are revoked and neither claim has active evidence. Missing or expired status gives `unknown`. Use `--json` to compare the output with the [recorded result](fixtures/offline-results.json).

To take the replay to an isolated machine, build the single file below and copy only `untp-offline.mjs`. The file embeds the ten public inputs, including the original signed bytes. It accepts no external credential paths.

```sh
node examples/passport-exchange/offline.mjs --standalone
node examples/passport-exchange/dist/untp-offline.mjs --json
node --test examples/passport-exchange/offline.test.mjs
```

The example pins the historical issuer document, assessor log and delivery receipts by digest. It derives proof inputs from the exact VC v2 status list shape used here and checks both claims against the linked assessment. It does not resolve live identities, validate arbitrary JSON-LD or run the UN/CEFACT suite. The full exercise below also compares this reader with the installed package on newly signed credentials and freshly issued lists.

## Prepare evidence for an implementer

After the build below, run `node examples/passport-exchange/run.mjs --evidence-pack --keep-reports --keep-packages`. The optional ZIP step uses the Python 3 standard library. It runs only after the baseline, proposal, signed exchanges and refusal cases match their expected results. It checks the portable output against the recorded result before writing `dist/untp-evidence.zip` and printing its SHA-256. Only the [recipient guide](evidence-guide.md), public replay, selected results, linkset, checksums and notices are included. Recipients only need Node.js.

## Run the full package and reference tests

Use Node 22.23.4, npm 11.21.3, Git, tar and Corepack with pnpm 9.15.4 from the repository root.

```sh
npm ci
npm run build
npm test -w @bsv/dpp-credentials -w @bsv/dpp-profiles
node examples/passport-exchange/run.mjs
```

The runner packs the protocol, profiles and credentials packages and installs them in an empty temporary project alongside the verifier dependencies locked in `examples/passport-exchange/package-lock.json`. It typechecks `interfaces.mts` against the installed declarations, tests the recorded files, then generates new offline keys, credentials and lists in a separate directory and repeats the checks. It removes the temporary project on exit. New signatures and status indexes differ. The example never saves private keys. In the source checkout, `fixture.mjs` and `consumer.mjs` use only public package interfaces. The implementer archive includes this guide and the public fixtures. Run the example from the source checkout.

Add `--keep-packages` to save the tested local archives under `examples/passport-exchange/dist/`. Install the credentials and profiles archives together in a development project. The protocol package is unchanged. Add `--keep-reports` to retain the individual Mocha outcomes and proposed 0.8.0 claim and issuer findings in `examples/passport-exchange/dist/reports/` after a successful run.

The first run needs npm, pnpm and read access to the UN/CEFACT GitLab API, GitHub and GS1. `provision.mjs` verifies all fetched bytes against [the package pins and notices](../../packages/dpp-profiles/manifests/passport/interop-v1.json) before use. CI caches the files in `node_modules/.cache/dpp-untp`. To use a persistent directory, set `DPP_UNTP_DIR` to an absolute path. After a successful run, repeat with `DPP_UNTP_OFFLINE=1 npm_config_offline=true node examples/passport-exchange/run.mjs` using the same directory and populated npm, Corepack and pnpm caches. An existing local checkout of the pinned test repository can be supplied as `DPP_UNTP_SUITE_DIR`. The runner extracts only the pinned commit and leaves the checkout alone. A missing file in offline mode or a changed digest fails the run.

The narrow serial mapping uses `0.8.0.schema.json` and `0.8.0.context.json`. The [external reader and related evidence](../../spec/untp-credentials.md) also use the W3C schema and the relevant DCC, DTE and GS1 resources. Supply them as byte arrays. Keep the downloaded files and licences outside the application source tree. The checks never fetch an address in a credential. Only the interoperability example loads pinned upstream test code.

## Expected observations

| Exact download | Active list | Revoked list | Original proof after revocation |
|---|---|---|---|
| [r1 VC](fixtures/r1.vc.json) | Active | Revoked | Verified |
| [r1 JWS](fixtures/r1.jwt) | Active | Revoked | Verified |
| [r2 VC](fixtures/r2.vc.json) | Active | Active | Verified |
| [r2 JWS](fixtures/r2.jwt) | Active | Active | Verified |

The [issuer document](fixtures/issuer.json), [first list](fixtures/active.json), [second list](fixtures/revoked.json) and [recorded results with download digests](fixtures/results.json) are exact fixtures. The second list follows two explicit revocations, one for each r1 credential. Superseding r1 alone leaves both bits clear. The fresh run also checks that revoking the W3C original leaves its UNTP counterpart active until separately revoked. Each original is verified again without reissuing it.

- W3C checks in `independent.mjs` use `@digitalbazaar/vc` 7.3.0, `@digitalbazaar/vc-bitstring-status-list` 2.0.1 and the Data Integrity suite 1.3.0. A separate check canonicalises the proof options and document with `jsonld` 9.0.0 and verifies the signature with Node's P-256 verifier. The status library uses the wall clock internally, so the example verifies the exact list with the fixed evaluation time before reading its bit. Modified claims fail.
- UNTP checks in `tooling.mjs` run the schema and safe JSON-LD utilities from the pinned `tests-untp` 0.7.3 sources with Ajv 8.20.0, formats 3.0.1 and the pinned context loader. The protocol's issuer, classification and index differences are exercised on unsigned comparison objects. The 0.7.0 schema rejects a decimal string index. The selected 0.8.0 development snapshot accepts it.
- The test suite selects VCKit 1.2.2. The example extracts its pinned Veramo fork's complete `verifyJWT` function and dependencies, transpiles them with TypeScript 5.9.3 and supplies the fixture DID resolver. ES256K verification passes there and in `jose` 5.8.0. `jose` 6.3.1 rejects the ES256K JWK with `ERR_JOSE_NOT_SUPPORTED`. There is no algorithm fallback. These signature checks use local reference components. The separate suite run below covers decoded documents. No public resolver or partner service is contacted.
- Refusal cases in `exercise.mjs` include changed claims, an unexpected algorithm, wrong subject or revision, cross-network authority, an unlisted key, expiry, stale or missing status and absent or altered artefacts. See [the specification](../../spec/passport-exchange.md) for scope, trust and freshness rules.

## Application integration

Both [credentials](../../packages/dpp-credentials/README.md) and `@bsv/dpp-profiles` must come from the same local build. Their version numbers remain those of the current checkout. The npm versions `@bsv/dpp-credentials@0.2.0-beta.9` and `@bsv/dpp-profiles@0.3.0-beta.13` lack these additions. Use local archives for testing until a matched release includes the loaders and manifests. No pending DID implementation is required. Keep feature enablement, issuer review, authenticated requests, access to public production facts, publication and reader UI in the application.

```js
import { DatabaseSync } from 'node:sqlite'
import { loadPassportExchange, loadUntpExchange } from '@bsv/dpp-credentials/exchange'

const vc = await loadPassportExchange()
const store = new vc.SqlitePassportStore(new DatabaseSync(databasePath))
const config = { ...scope, store, documentLoader, authorise, statusSigner }
const issued = await vc.issuePassport(config, passport, { signer, validFrom, validUntil })
const original = await vc.readPassport(config, vc.PASSPORT_PROFILE, passport)
const list = await vc.readStatusList(config)
const before = await vc.verifyPassport(reader, original.bytes)
const updatedList = await vc.revokePassport(config, issued, revokedAt)
const after = await vc.verifyPassport(reader, original.bytes)

const untp = await loadUntpExchange()
const exported = await untp.exportUntp(config, passport, { signer: joseSigner, production, artefacts, validFrom, validUntil })
const imported = await untp.importUntp(reader, exported.bytes, artefacts)
```

The snippet assumes the application supplies the named values. The complete example is in `examples/passport-exchange/consumer.mjs`. Create a reader with `expected: { passportId, revision }`, trusted issuer scope, document loader, authority lookup, evaluation time, and `readStatusList(url)` that retrieves the latest committed bytes from the pinned location. Refresh evaluation time on every scan. Provide verified native history separately. Return `download.bytes` with `download.mediaType` and compare `download.sha256` when checking exact-byte identity. Serve VC and list downloads as `application/vc+ld+json` and compact JWS as `application/vc+jwt`. Never serialise the entire storage record for a download. When retaining an imported credential, keep the original bytes, byte length, digest, media type, issuer, credential identifier, receipt time, schema references and validation report together. Store any projection separately.

Supply `publishStatusList(config, at)` with the current ISO date-time before the previous list expires. The default maximum age and signed lifetime are 24 hours. If a reader requires a shorter maximum age, publish more often. Keep proof, authority, status and native history visible independently. An unknown status cannot justify acceptance. Only a fully verified UNTP import exposes `projection`. A projection cannot replace or update a native record.

## Linked product evidence

Revision `r3` extends the same example item in a separate test database with fresh keys. Keep its document and lists with its own downloads. The [download manifest](fixtures/linked/downloads.json) identifies the exact [passport](fixtures/linked/passport.jwt), [conformity credential](fixtures/linked/certificate.jwt) and [event](fixtures/linked/event.jwt). The issuer's [public DID](fixtures/linked/issuer.json) and the assessor's [verified history](fixtures/linked/assessor.jsonl) accompany the lists. In the second pair of lists the event and assessment are revoked. The passport stays active. Its claims lose the supporting assessment.

The runner exercises the recorded set and a fresh set. Both include two claims with direct evidence. The fresh run also supplies synthetic software metadata, rejects inconsistent measurements even with valid signatures, rejects the wrong product and checks revocation isolation for two events on the same revision. `interfaces.mts` gives the typed calls. `extended.mjs` sets up the separate grants and status sources. The offline demo manifest is trusted only by the example.

## Discover a serial's public downloads

The typed example in `interfaces.mts` calls `resolveUntpLinks(current, published, { url, accept })`. The host supplies the authoritative current revision and a list of approved public `{ href, download }` pairs. Keep different networks and operators separate. The [linkset](fixtures/discovery.json) is an example response for the same serial. The resolver returns data for a GET handler and performs no I/O. See [the serial discovery rules](../../spec/untp-credentials.md#7-public-serial-discovery) for response headers and limits.

The fresh exercise pins `registeredSoftware` on the two operators and checks `expected.issuingSoftware` against every signed download. All registration values are synthetic. It tests the default, full and filtered requests and verifies the selected downloads separately. The recorded originals do not claim a software registration.

## Independent exchange and test suite

The outbound check uses the VCKit provider's enveloping verifier, an independent status verifier and the UN/CEFACT reference bridge to extract the GTIN, serial and criterion. For the return path, the reference builder creates an item subject without native revision or network fields. The adapter supplies missing classification and country values and removes the builder's `PartyRole.type` before signing because both schemas forbid it. The provider's complete `createVerifiableCredential` method uses a local key manager backed by `jose`. The external reader verifies the resulting Ed25519 JWS, a separate COSE_Sign1 delivery, signed lists and a synthetic `did:webvh` history. The example also checks tampering, lost authority, missing history, stale lists, wrong keys, suspension and revocation. This tests both directions against independent code in process. A deployed partner exchange remains untested.

The runner extracts the [pinned UN/CEFACT suite](https://github.com/uncefact/tests-untp/tree/303573b56df0bf4775941b8d1d6027b00511a005/packages/untp-test-suite) into a clean directory. It checks the lock digest and installs with a frozen lockfile and scripts disabled. It runs the two upstream generators and compiles with implicit type diagnostics relaxed for missing JSON-LD declarations. The three original Mocha tiers run unchanged. The harness supplies local pinned documents, the draft-07 meta-schema needed by GS1 and explicit synthetic trust anchors. No test is skipped. The suite takes decoded credentials. Signature, authorisation and current status are verified separately.

| Input | Passed | Failed |
|---|---:|---:|
| Unsigned 0.7.0 passport and assessment control, without status | 12 | 0 |
| Three linked 0.8.0 credentials | 15 | 1 |
| All 24 pinned 0.8.0 examples covering three passports, one assessment and twenty events | 99 | 1 |

The same Tier 3 graph assertion fails in both 0.8.0 runs. The [0.7.0 inference rule](https://github.com/uncefact/tests-untp/blob/303573b56df0bf4775941b8d1d6027b00511a005/packages/untp-test-suite/src/inferences/11-infer-product-claim-criteria-verified-untp070.n3) looks for the older passport class and topics on claims and assessments. The pinned 0.8.0 context uses a different passport class and places topics on criteria. The suite finds no products. The example does not rewrite the vocabulary or relax that test.

The default run compares the unmodified suite against the [recorded baseline](fixtures/compatibility.json), including the two product discovery failures. It then verifies the digest of `upstream/untp-0.8.0-graph.patch`, applies the proposal to the disposable test source, checks that all three tier files are byte-identical, recompiles and runs the graph unit tests and all three tiers again. These source changes are local to the example. They do not change the application packages or the installed UN/CEFACT tools. The optional `--require-full-suite` flag additionally requires a clean **unmodified** baseline and currently exits unsuccessfully.

## Proposed 0.8.0 graph checks

CI requires every assertion to pass on each complete input, with no pending tests. The [expected results](fixtures/graph-results.json) pin the patch, input counts and outcomes. For every 0.8.0 input the runner also checks all claim identifiers, issuers and verification decisions independently of Mocha's first failure.

| Input with the proposed rules | Checks passed | Supported claims | Expected outcome |
|---|---:|---:|---|
| 0.7.0 control | 12/12 | N/A | Pass |
| Fresh signed exchange, decoded after verification | 16/16 | 2/2 | Pass |
| Recorded signed exchange, decoded after verification | 16/16 | 2/2 | Pass |
| Complete unsigned sample graph, 36 documents | 148/148 | 8/8 | Pass |
| Original 24 unsigned samples | 99/100 | 0/8 | Reject all three untrusted producers |
| Original 24 plus four identity anchors | 115/116 | 0/8 | Reject missing assessments |
| Complete graph without the assessor's trust root | 147/148 | 8/8 | Reject the untrusted assessor |
| Complete graph with a changed copper concentrate measurement | 147/148 | 7/8 | Reject that claim alone |

The [claim map](fixtures/claim-evidence.json) pairs eight claims with fixed, unsigned test assessments under `fixtures/assessments/`. The example uses all three sample passports, the existing assessment and twenty traceability events. It adds the four published identity anchors for the battery producer, mine, refinery and assessment body. The operator supplies four explicit test roots. The example preserves the two existing evidence links and adds the six missing links only in temporary copies of the unsigned passports. It checks that the original 24 files in both negative controls match the pinned bytes.

The examples and the identifiers, criteria and performance values used to construct the synthetic assessments come from [UN/CEFACT's 0.8.0 development snapshot](https://opensource.unicc.org/un/unece/uncefact/spec-untp/-/tree/37eac50dbf850dec6facd93e65077308320743a4), attributed to UN/CEFACT under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The added assessments and links are test data. The identity anchors illustrate issuer relationships only. No sample organisation signed the added documents or endorsed these results. Verify the authority, signature, dates and status of each real credential separately.
