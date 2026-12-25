# The application API

## Create a passport for each item

For a first draft, [start the app](../../README.md#first-run). Keep **Draft mode** on and use fictional details.

1. Use `GET /api/brands` to find the brand ID. In the development session, use `dev-brand`.
2. [Save a product model](#products-and-individual-items) once. Keep its `itemReference` and `published.revision`.
3. For each item, send `POST /api/brands/:brandId/passports?network=test` with that reference, the revision as `modelRevision` and the item's own `serial`. Keep the [request ID](#registration-recovery) so you can look up the result.
4. To correct an item, send `POST /api/passports/:ref/update` with the revised public data. Use the same identifier, encoded with `encodeURIComponent`.

[Run the complete catalogue example](https://dpp.bsvb.net/docs/build-and-integrate/connect-your-catalogue) or see the [request fields](#signed-in) below.

## Requests and responses

JSON under `/api`. Sign-in uses Better Auth under `/api/auth/*` (email and password, organisations as brands). Without MongoDB the API runs a development session instead and every request is "Developer", a member of brand `dev-brand`.

The operator holds all signing and spending keys under [managed custody](../../README.md#custody-who-signs). A brand member can request passport actions while the brand holds it. After a transfer the service checks the claim code or the named member's identity. A `recipientIdentityKey` names the managed member who can accept the offer. It does not connect an external wallet or give the recipient independent spending control.

Errors are `{ error: <code>, description: <sentence> }`. A refused write is HTTP 409 with the writer's own code (`identifier-refused`, `payload-invalid`, `index-refused`, `not-the-controller`, `retired`, `live-publishing-off`, `spend-cap`, and so on); 401 means sign in; 403 means not a member or no claim code; 404 means not in this platform's journal, or an unknown offer or state. A body that is not JSON is 400 `body-not-json`. The body is never echoed or logged.

A product document under a binding that is refused adds what the form needs to the 409: `product-invalid` and `product-not-validated` carry `cause` and `validation`, `public-view-failed` carries `validation` and `publicView`, and `public-payload-too-large` carries `byteLength` and `limit`. A view is `{ view: 'whole'|'public'|'authorised', status: 'pass'|'fail'|'not-checked', cause?, summary, steps: [{ step, status, cause?, messages }], findings: [{ severity, constraint, step, path?, message?, value?, pointer?, property? }], withheld }`. `pointer` is a JSON pointer into the product document, where the finding could be placed. `not-checked` is a check that did not run to a decision, and is never a pass.

A retired profile is refused by name. The earlier sector profiles `battery@2`, `battery@3`, `battery@4` and `textile@1` to `textile@4` are retired: `GET /api/profiles/:id` for one answers 410 `profile-retired`, and every write for a passport under one, an issue, update, offer, retire or claim, and a claim whose event binds one, answers 409 `profile-retired` with `replacedBy`, before anything is signed. A passport already in the journal under one is still served by the read routes, and its `payloadChecks` read `not-checked` with the cause `profile-retired`.

The sector bindings `eu-battery@1` and `eu-textile@1` remain available for reading and maintenance. Their catalogue entries include `issueSuccessor` with the version 2 profile. An explicit new ISSUE under either version 1 binding returns 409 `profile-superseded` with `replacedBy` naming the current edition. The issue form offers both version 2 bindings. An application-owned binding continues to require its own trusted digest.

There is no route for exporting or restoring the application. Both are operator commands, `npm run export` and `npm run restore`, run on the host with the API stopped: the API has no operator role to authorise them with (README, Export and restore).

A passport reference `:ref` is the URL-encoded passport identifier, for example `https%3A%2F%2Flocalhost%3A3000%2F01%2F09521000000011%2F21%2FA1`.

## Open

| Route | Returns |
|---|---|
| `GET /api/health` | `{ ok, network, index, publisherKey, wallet: 'toolbox'\|'test', livePublishing, validationEngine, validationEngineKind: 'in-process'\|'service', identifiers: { host, prefix, demonstration }, signIn, devSession? }`. `validationEngine` is false when the engine cannot be used: its libraries did not load, or the validator service `VALIDATOR_URL` names did not answer. A service is asked again on each request |
| `GET /api/profiles` | `[{ id, title, description, format, issueSuccessor? }]`: the current manifest profiles (`format: 'manifest'`), which today is `general@2`, and every profile held by a registered binding (`format: 'binding'`). No retired profile is listed |
| `GET /api/profiles/:id` for a binding | `{ id, format: 'binding', title, description, bindingDigest, steps, access?: { policy, public }, contexts: [{ path, uri }], prefixes, engine: { available, kind: 'in-process'\|'service', problem? }, examples: [{ title, itemReference, serial, passportId, product }], demonstration }`. `access.public` lists the public top-level properties; every other property is restricted. `examples` are complete product documents of invented data, minted for this deployment's host and prefix |
| `GET /api/profiles/:id/codes?class=` | For a binding: `{ <class>: [{ value, label }] }`, the coded values the profile's own vocabulary defines for each class asked for, as documents write them |
| `GET /api/profiles/:id` for a manifest | `{ id, format: 'manifest', title, description, fields: [{ key, label, valueType, unit, accessTier, obligation, cardinality, codeList, constraints, note, group }], publicSchema, restrictedSchema, sample, sampleProblems }`. `sample` is a minimal public payload of placeholders and `sampleProblems` lists anything its own schema still refuses (empty for the current profiles); fields whose `accessTier` is `public` go in `payload`; every other tier goes in `ownerFields`, the restricted tier that is encrypted off chain |
| `GET /api/verify?passportId=` | The reader's result: `{ passportId, lineage: [{ op, txid, timestamp, controllerKey, actorIdentityKey, payloadPublic }], checks: [{ name, label, status, reasonCode }], report, publisherKeys, payloadChecks: [{ txid, stateIndex, profile, publicView }], product? }`. `status` is `pass`, `fail`, `unknown` or `not-applicable`; `unknown` is missing evidence, never a pass. `payloadChecks` has the public view of each state's payload, checked against that state's own passport identifier. `product`, for a payload under a binding, is `{ profile, bindingDigest, notice?, publicProduct, access? }`: the public part only. Nothing in this answer is a statement about restricted data |
| `GET /api/passports/:ref` | The journal view: `{ passportId, brandId, profile, profileRetired?: { replacedBy }, status, demonstration, holder: { party, controllerKey }, createdAt, payload, journal: { states, proven, pending, status }, states: [{ op, txid, timestamp, actor, index, refusal, network, proven, proofPushed, blockHeight }], acceptanceRecords }` |
| `GET /api/passports/:ref/claims` | `{ passportId, lifecycle, historical, discovery }`: every lifecycle claim that concerns the passport. `lifecycle` holds the EPCIS lifecycle claims (`dpp-epcis-lifecycle@1`), found by the index's anchors whose subject is the passport and among this application's claims that bind it, each verified: `foundBy`, `participation` (`item`, `class` or `not-established`), the event, the issuer and its asserted role, the bindings that name this passport, and `findings` with event structure, event semantics, product binding, signature, authority, possession, ownership, anchor commitment, inclusion and correction, each with its own state. An anchor whose claim does not bind the passport is listed with `participation: not-established`. `historical` holds the native `dpp-lifecycle-v1` claims this application issued before it moved to EPCIS lifecycle claims, each with the native signature check. `discovery` says whether the index answered and whether a registry is configured |
| `GET /api/lifecycle-claims/:id` | The exact signed bytes of an EPCIS lifecycle claim this application holds, by its `urn:sha256:` identifier, as `application/json`: what was signed, sent and anchored, verifiable with `verifyEpcisLifecycleClaim` and nothing of this application |
| `GET /api/offers/:requestId` | `{ requestId, passportId, terms, expiresAt, status }`, what a recipient sees before deciding |
| `POST /api/offers/:requestId/accept` `{ claimCode? }`, or a signed-in named recipient | `{ offer, record, transferTxid }`: the custodian-signed acceptance record and the TRANSFER it committed to |
| `POST /api/offers/:requestId/decline` `{ claimCode? }`, or a signed-in named recipient | The offer, declined; nothing is written |

## Signed in

| Route | Body | Returns |
|---|---|---|
| `GET /api/me` | | `{ userId, email, name, brandIds, brands: [{ id, name, identityKey, did, createdAt }] }` |
| `GET /api/brands` | | The user's brands |
| `POST /api/brands` | `{ name }` | The new brand; its identity key is derived by the platform |
| `GET /api/brands/:brandId/passports` | | Journal views of the brand's passports, including the private `model` snapshot and optional `lot` for catalogue registrations |
| `GET /api/brands/:brandId/registrations/:operationId` | Optional query `network=main` or `network=test` | [Registration receipt](#registration-recovery), HTTP 202 while unresolved and 200 once accepted or saved as a dry run |
| `POST /api/brands/:brandId/passports` | `{ profile, itemReference, serial, payload, ownerFields }`, or for a profile held by a binding `{ profile, itemReference, serial, product }` | The issued passport's journal view or HTTP 202 with a [registration receipt](#registration-recovery). For a saved product, pass its returned `itemReference`, `modelRevision` and optional `lot`. Otherwise use the digits after the GS1 prefix (nine for prefix 952). `product` is the complete product document: the API validates it against the identifier it mints, splits it, signs the public part and seals the rest |
| `POST /api/passports/:ref/update` | `{ payload, ownerFields?, eventData?, claimCode? }`, or under a binding `{ product, eventData?, claimCode? }` | The journal view after the UPDATE. Omit `ownerFields` to carry the current owner tier unchanged; send `{}` to seal an empty one. Under a binding, `product` is the new complete document. For a manifest profile the API never returns the owner tier |
| `POST /api/passports/:ref/update` | `{ migrateTo: "general@2", source, payload, claimCode? }` | Explicit edition change for an existing `general@1` passport only. Supply the current transaction ID and decimal output index joined by a colon in `source`. Supply the complete new public document in `payload`. The holder and a separately configured migration policy must both permit the change. |
| `POST /api/passports/:ref/authorised-view` | `{ claimCode? }` | For a passport under a binding, the holder's view: `{ passportId, profile, ownerTier: { status, txid, detail }, authorisedView, restrictedProduct?, product?, access? }`. `ownerTier` is the protocol's check of the stored ciphertext against the state's `payload_owner_hash`, made before anything is decrypted, and the only statement about the commitment. `authorisedView` is the two parts rejoined and checked whole; it is `not-checked` when the restricted part could not be opened. 409 `profile-not-bound` for a manifest profile |
| `POST /api/passports/:ref/offer` | `{ requestId?, terms: { word, note? }, mechanism?, recipientIdentityKey?, claimCode? }` | `{ offer, claimCode? }`. Send the code privately, separately from the link. The API returns it once and checks it again for later holder actions |
| `GET /api/passports/:ref/offers` | | The passport's offers, without claim-code hashes; the brand's view, so it needs brand membership even after a hand-on |
| `POST /api/offers/:requestId/withdraw` | `{ claimCode? }` | The offer, withdrawn |
| `POST /api/passports/:ref/retire` | `{ reason, claimCode? }` | The journal view after the RETIRE |
| `POST /api/passports/:ref/states/:txid/resolve` | `{ outcome: 'sent'\|'abandoned' }` | A write interrupted between announcement and the network's answer (network `pending`, listed as a `resolve-interrupted` duty) is kept as sent, or withdrawn from the index, aborted in the wallet and removed. Only the operator knows which; never rebuild a state that was sent |
| `POST /api/passports/:ref/claims` | `{ event, assertedRole, issuerParty?, authorityScope?, submit? }`, or `{ imported: { importId, pointer }, assertedRole, issuerParty?, submit? }`, or `{ correctionOf, reason? }` | Signs an EPCIS lifecycle claim as the signed-in member and answers with its reading for this passport, as in the list. `event` is one EPCIS 2.0.1 event of the five types; `imported` names an event the EPCIS exchange retained, signed exactly as received with a `source` link to the import, and never as `observer` (409 `importer-not-observer`); `correctionOf` names a claim this application holds, and the new claim carries the same event with an EPCIS error declaration, leaving the original unchanged. The bindings come from the event's own identifiers matched to this platform's passports under the identity rules: an item identifier binds that item's passport, a quantity element's class binds at class level only. Refused with nothing signed: 400 `four-category-claims-retired` for a body with `eventType`, 400 `asserted-role-required`, 409 `event-binds-no-passport`, `passport-not-bound` (the event does not name this passport), `event-schema-invalid` or `event-schema-unavailable` (the pinned EPCIS 2.0.1 schema), `event-in-conflict`, `event-id-missing`, and `claim-refused` with the format's own reason codes. With `submit`, the exact bytes go to the registry. `record.registry.accepted` records acceptance for storage. Verify the anchor for each bound passport separately |
| `GET /api/operations` | | `{ duties: [{ passportId, txid, op, duty: 'announce'\|'prove'\|'push-proof'\|'resolve-interrupted', since }], passports: [{ passportId, brandId, status, journal }], profiles: { engine: { available, kind, problem? }, source: 'package'\|'bundle', refused: [{ source, code, detail }] } }`. `engine` is the validation engine as it is now. `source` says whether bound profiles are read from the profiles package or from the bundle in `PROFILE_BUNDLE_DIR`. `refused` names each profile folder or bundle that was not registered at start, and why |
| `POST /api/operations/run` | | `{ done: [sentence] }`, one pass over the duties |
| `GET /api/wallet` | | `{ kind, network, identityKey, balance, livePublishing }` |
| `POST /api/wallet/funding-address` | | `{ address, derivationPrefix, derivationSuffix, senderIdentityKey }`, a fresh address to pay |
| `POST /api/wallet/internalize` | `{ txid, funding }` | `{ satoshis }` taken in from a payment to that funding address |

### Products and individual items

A brand member can read `GET /api/brands/:brandId/product-numbers` for the default prefix, demonstration flag and the brand's optional `gtins` or `companyPrefix`. On a shared installation, operators configure each brand in `GS1_BRAND_ALLOCATIONS`. To use an existing number, send `gtin` as a string of 8, 12, 13 or 14 digits in place of `itemReference`. The server checks the number against the brand's current grant and returns a canonical GTIN and the `itemReference` to use when registering units.

A brand member can list products with `GET /api/brands/:brandId/products`. To save a product, send `{ itemReference, name, description?, expectedRevision, publish }` to `POST /api/brands/:brandId/products`. Use a string for the item reference to preserve leading zeroes. Use `null` for the first revision and the current revision number for an edit. Each successful save advances the revision. Conflicting references and stale edits return 409.

A draft reserves the GTIN. Setting `publish: true` makes that revision available at `/01/<gtin>` and as JSON-LD at `GET /api/products/<gtin>` through `gs1:masterData`, even before the brand registers a serial. A subsequent draft leaves the last publication in place.

Optionally publish a production batch via `POST /api/brands/:brandId/products/:gtin/lots` with `{ number, details, revision }`. Use the current published version and a unique lot number of up to 20 GS1 characters. Details are public, up to 2,000 characters. `GET /api/products/:gtin/lots/:lot` returns that batch only. A registration may include the number as `lot` for the same product version. The brand's private passport list includes the association.

To register a unit of a saved product, supply its `itemReference`, the published revision number as `modelRevision` and the unit's `serial` in the passport request. General uses the published name and the supplied serial. A binding still requires the complete validated product document. The registration journal retains the selected revision, name and description. The product page does not expose that journal or list units. Registrations without a saved product remain supported for unreserved item references.

A product or lot write requires membership of the owning brand. The server checks allocations again on each write. Removing a grant hides the published product and lot data, blocks further writes under that number and preserves exact reads of issued serials. A retry with the original registration key and unchanged body can still retrieve its previous result. Changing the lot or revision changes the request.

The member list includes `model: { gtin, name, description, revision }` and, when assigned, `lot`. Public product and lot responses contain no member lists, serial counts, drafts or retry metadata. Public item reads omit the catalogue association. Product publication and lot assignment make no transaction.

### Registration recovery

Choose a fresh random UUID for each item before the POST. Send it as `Idempotency-Key` and include `?network=test` or `?network=main` on both requests. The key accepts 1 to 128 ASCII letters, digits, hyphens or underscores. Keep it opaque. Without a key the server creates one, which you can only recover from an unanswered registration if you receive the response. The server refuses a supplied network that differs from its configuration.

The API reserves the key with the original signed ISSUE before sending. It checks the signed-in account, current brand membership, network, wallet kind and publisher. An identical retry returns the original ISSUE view or the pending receipt. Changing the body, including restricted fields or the serial, returns 409 `idempotency-conflict`. JSON object member order does not matter. The API stores a digest of the request. Validation failures and confirmed rejections with a withdrawn draft remain errors. No receipt survives withdrawal.

An unanswered send returns HTTP 202 with `{ operationId, passportId, itemReference, network, txid, status: 'pending', proven: false }`. Read `GET /api/brands/:brandId/registrations/:operationId` with the same session scope. If the original response was lost, use the key as the operation ID. A 404 means the receipt is unavailable to this caller. It cannot establish whether a transaction was sent.

The GET and the worker can record an observed transaction once. The worker checks interrupted registrations for ten minutes from the ISSUE timestamp. After that they remain available for explicit checks and operator review. The GET never builds, signs, announces or broadcasts. A completed receipt has status `accepted` or `dry-run`. The separate `proven` flag says whether the journal holds a Merkle path. For live verification use the reader with a trusted header source. An index announcement alone, a service error or conflicting evidence leaves the transaction for operator investigation. Keep the exact bytes and establish the outcome before using the manual resolve route.

### Retrying an offer

To retry offer creation after a lost response, choose a request ID once (for example, a random UUID) and resend it with the same passport, holder credentials, terms, mechanism and recipient. Omit the ID to let the server choose it. IDs must be printable UTF-8 text of 1 to 128 bytes and cannot be the URL segments `.` or `..`. A matching retry returns the existing offer and its current status, including after withdrawal or transfer. A conflicting use of an ID returns `offer-request-conflict`. A different offer for the same predecessor must wait while its transfer is pending. Once the predecessor is spent, a new offer from the current holder can replace a stale open offer. A claim code is returned only on first creation. If that response was lost and the code is needed for an open offer, withdraw it and create another with a fresh ID.

For a named offer the session supplies the recipient's managed identity. That member signs in with the same user ID for holder actions. After acceptance, an authorised repeat returns the retained transfer transaction ID. An unsettled send requires reconciliation before the offer can be marked transferred.

Use `claimCode` on update, authorised-view, offer, withdraw and retire for a recipient who accepted with a code. Anyone who retains it can act for that recipient. A brand acting as holder or a named member uses a session instead.

## EPCIS exchange

Signed in, under `/api/epcis`. Every route calls `@bsv/dpp-credentials/epcis-exchange`, and the records it answers with are that module's own. An import or a pull retains data. It changes no custody, signs nothing, writes nothing on chain and never calls the wallet. An event that is retained is data a source supplied: a `valid` document passed a check of its format, and is not a signed or verified claim.

An identifier in a path, `:importId` or `:conflictId`, is the URL-encoded identifier the API gave, for example `urn%3Absv%3Adpp%3Aepcis%3Aimport%3Asha256%3A...`.

| Route | Body | Returns |
|---|---|---|
| `GET /api/epcis/status` | | `{ storage: 'mongodb'\|'file'\|'memory', artefacts: { dir, state: 'present'\|'fetched'\|'unavailable', files, remedy? }, recovery: { actions, remaining }, sources, policy }`. `artefacts` is the folder of pinned GS1 files as it is now, and `recovery` is what start-up finished or discarded |
| `GET /api/epcis/sources` | | `[{ sourceId, baseUrl, permittedOrigins, localTest, repeatListParameters, credentialConfigured, credentialScheme?, problem? }]`. It says whether a credential is set and which kind, and never carries one. `localTest` is true when plain `http` and private addresses are permitted for the source. `problem` says why a pull from the source is refused as it is configured |
| `POST /api/epcis/imports?requestId=&sourceId=&filename=` | The document, as the bytes it is, under `Content-Type: application/ld+json` or `application/json` | 201 `{ outcome: 'retained', replayed: false, resumed, record }`, or 200 with `replayed: true` when `requestId` was already used for the same bytes. `record` is the import record: `importId`, `sha256`, `byteLength`, `documentValidity`, `state`, `findings`, and per event its `arrival`, findings, `preservedExtensions` and any `conflict`. `requestId` is required and is yours to choose: sending the same bytes under it again is the same request and keeps one import. `sourceId` is the scope events are filed under, `upload` by default |
| `GET /api/epcis/imports?after=&limit=` | | `{ imports: [{ importId, sourceId, requestId, receivedAt, mediaType, byteLength, sha256, provenance, state, documentValidity, events, findings, conflicts }], next? }`. Pass `next` as `after` for the page after it |
| `GET /api/epcis/imports/:importId` | | The import record, with every finding |
| `GET /api/epcis/imports/:importId/original` | | The retained bytes, exactly as received, under the media type they arrived with. `x-content-sha256` carries their digest. Never JSON this API wrote |
| `POST /api/epcis/sources/:sourceId/pulls` | `{ queryId, query: { matchAnyEPC?, eventTypes?, eventTime?: { from?, until? }, recordTime?: { from? }, eventIds?, perPage? }, window? }` | One bounded run: the module's result, `{ outcome, reason, completion, exhausted, detail, pull, run, pages, events, localTest, leniencies, completenessLimits, ... }`, answered 200 whatever the run found. `exhausted` is true only when the source named no further page, and `completenessLimits` is never empty. Run it again under the same `queryId` to continue from the checkpoint |
| `GET /api/epcis/sources/:sourceId/pulls/:queryId` | | `{ pull, pages }`: the pull's durable state and every page it acknowledged |
| `GET /api/epcis/events?identifier=&granularity=&sourceId=&after=` | | `{ identifier, granularity, nature: 'supplied-data', notice, events: [{ association, source: { importId, sourceId, receivedAt, documentValidity, state, provenance, sha256 }, event, body }], next? }`. `identifier` is matched exactly as events write it, and `granularity` is `instance` for one item or `class` for a class or a lot. `body` is the event as the retained document holds it, extension members included. Only valid documents are indexed |
| `GET /api/epcis/conflicts` | | `{ conflicts: [{ conflictId, sourceId, identity, state: 'open'\|'resolved', bodyDigests, observations, resolutions }], importsRead, truncated }`: every event identifier held with more than one body |
| `GET /api/epcis/conflicts/:conflictId` | | One conflict |
| `POST /api/epcis/conflicts/:conflictId/resolutions` | `{ decision, disposition: 'body-selected'\|'all-retained'\|'none-relied-on', selectedBodyDigest?, decidedAt? }` | 201 `{ outcome: 'recorded', replayed: false, resolution }`, or 200 with `replayed: true` for the same decision sent again. No observation and no source is changed or removed |

A refused import answers `{ error, description, remedy?, outcome: 'refused', kept: false }` and keeps nothing, not the bytes and not a record:

| Status | `error` | When |
|---|---|---|
| 400 | `request-id-required`, `invalid-request` | No `requestId`, or a request the module cannot read |
| 409 | `request-conflict` | `requestId` is already bound to other bytes or another media type. The earlier import stands, and `existingImportId` names it |
| 413 | `oversized`, `record-too-large` | The document is past the size limit, or the record of what it holds is larger than the store keeps as one record |
| 415 | `unsupported-media-type`, `content-encoding-unsupported` | Not an EPCIS media type, or sent under a content encoding |
| 422 | `malformed-json`, `malformed-utf8`, `duplicate-key`, `depth`, `unsafe-number`, `too-many-events`, `not-an-object`, `too-many-contexts`, `contexts-oversized`, `no-canonical-form` | The bytes cannot be read safely as one EPCIS document |
| 503 | `gs1-artefact-unavailable` | The pinned GS1 files are not in the configured folder. `remedy` says how to provide them |

A document that parses safely and fails validation is not refused: it is retained with `documentValidity: 'invalid'` and its findings. A pull that is refused before anything is requested answers `{ error, description, remedy?, outcome: 'refused', requested: false }`: 400 `invalid-request`, 404 `source-unknown`, 409 `pull-conflict` when `queryId` is bound to another definition, 503 `gs1-artefact-unavailable` or `credentials-unavailable`. A run that stops because a page's record is larger than the store keeps answers 413 `record-too-large`, with every earlier page retained.

Durable event intake accepts a whole `EPCISDocument` or `EPCISQueryDocument`. A standalone event uploaded as valid JSON retains an invalid receipt, the finding `envelope-unrecognised` and its exact original bytes. It creates no observation or association. Replaying the request returns that receipt. For standalone inspection, the library parser accepts explicit envelope and context facts in `singleEvent`.

A store that fails is not a refusal. When the EPCIS store does not complete a call, on a route under `/api/epcis` that reads or writes it, the answer is 503 `{ error: 'storage-unavailable', description, outcome: 'failed', retryable: true, acknowledged: false }`, or `storage-contention` when another writer kept winning the same records. An upload or a decision answered this way was not acknowledged, and the same request may be sent again: an upload under the same `requestId` is answered as one import. A pull acknowledges page by page, so its answer carries no `acknowledged`: the pages it acknowledged before the failure are kept, and the same `queryId` run again continues after the last of them. With sign-in on, the signed-in user is looked up in the application's database before anything else, and a lookup that fails, as it does while that database is away, answers 503 `sign-in-unavailable` with `retryable: true`. Retained bytes that are altered or gone, and a store that holds a record it cannot read, answer 500 with `retained-bytes-mismatch`, `retained-bytes-missing`, `record-unreadable` or `storage-corrupt` and `retryable: false`, because sending the request again does not mend them. The store's own error is written to the log, never into an answer.

## The passport page

## The identifier host

Outside `/api`, and open. The API answers each passport identifier at its own path as a GS1-Conformant Resolver for GTINs, which the standard's GS1 discovery profile asks of the host an identifier is minted under. Every rule is a helper of `@bsv/dpp-profiles`, and the records are made from the journal for each request (`src/resolver.ts`).

| Route | Returns |
|---|---|
| `GET /.well-known/gs1resolver` | The resolver description file: `{ resolverRoot, supportedPrimaryKeys: ['01'], supportedLinkType, linkTypeDefaultCanBeLinkset: false, jsonLdContextLocation }` |
| `GET /01/<gtin>/21/<serial>` | 307 with `Location: /passport/01/<gtin>/21/<serial>` and the request's query string: the passport page, the item's default link under `gs1:dpp`. With `?linkType=<type>`, 307 to the link of that type, or 404 `link-type-unknown` |
| The same with `Accept: application/linkset+json`, with `?linkType=linkset`, or with `Accept: application/json` and no `linkType` | 200 `application/linkset+json`: `{ linkset: [{ anchor, <link type>: [{ href, title }] }] }`, the item first and then its GTIN, each anchored at its own identifier under `https://<PASSPORT_HOST>`, with a `Link` header that names GS1's JSON-LD context for linksets. Never a redirect |
| `GET /01/<gtin>/10/<lot>` for a published lot | 307 to `/passport/01/<gtin>/10/<lot>` |
| `GET /01/<gtin>`, an unknown lot, or a serial no passport was issued for, under a GTIN with a publication or issued passports | 307 to the product page, `/passport/01/<gtin>`, the GTIN's default link under `gs1:pip`; its linkset holds the GTIN's links only |
| `GET /eh<hexadecimal>` and `GET /ex<base 64>` | A compressed identifier that carries an SGTIN-96 or SGTIN-198 EPC binary string: decompressed, then answered as the identifier it spells |

A path under `/01` that is not a GS1 Digital Link for a GTIN, a GTIN whose check digit fails, and a compressed form that does not decode are 400 `identifier-malformed` with `reason`. A GTIN without a published product or an issued passport returns 404 `identifier-unknown`. One trailing slash is tolerated. Every answer carries `Access-Control-Allow-Origin: *` and `Vary: Accept, Accept-Language`; `HEAD` is answered as `GET` without a body, `OPTIONS` with 204, and any other method with 405.

A redirect's `Location` is a path, so it lands on this application wherever it was asked: at `PASSPORT_HOST`, behind a proxy, or at the Vite origin in development, where Vite passes these routes to the API. One difference in development: Vite answers an `OPTIONS` request itself, with its own headers.

The API serves the built web app for other paths outside `/api`. The browser renders the product, lot or serial under `/passport/01/<gtin>` with the corresponding qualifiers. The QR code uses the HTTPS identifier on `PASSPORT_HOST`, without the page prefix or query string. Encode a serial or lot as a single path segment. When passing a passport as `:ref`, encode the complete identifier once, preserving any escapes inside it.

Only an accepted ISSUE or a completed dry run supplies an item link. An unanswered registration remains pending. An unknown serial may resolve to product information. Its fallback contains no item link and a request for `?linkType=gs1:dpp` returns 404. A product or lot page cannot confirm a unit or its lot membership. The passport page calls `GET /api/verify` and `GET /api/passports/:ref` for the exact identifier.

## Superseded general passports

Issue new general passports under `general@2`. A passport at `general@1` needs an explicit UPDATE before ordinary edits, offers, transfers or retirement. The update preserves the identifier, original genesis, controller, carrier and object identity, notice and protected evidence. The writer signs the source outpoint in the event data. Omit owner fields and event data from this request. The journal changes edition when the update settles. Resolve any interrupted draft before retrying.

By default no migration is approved. An operator embedding the starter may supply `approveGeneralMigration` to `openPlatform`. This trusted policy must verify the holder's mandate, evidence and authority to change the data independently. It receives the network, identifier, genesis, source outpoint, old and new public SHA-256 digests, protected commitment and controller, actor and publisher keys. It must approve this scope before signing and confirm the same scope with the exact unsent `update` outpoint before submission. Keep that decision and its evidence independently. The journal records the scope for recovery. It does not prove the mandate to another reader. A client cannot supply its own approval.

After a confirmed migration, an open or accepted offer for the previous outpoint appears as `superseded` on preview, listing and creation retry. The journal keeps any earlier signed acceptance. A retry cannot transfer the new output. Create an offer with a fresh request ID and obtain a separate acceptance. An unanswered or abandoned update cannot supersede an offer. A completed transfer retains its original receipt and response.
