# UNTP product credentials and linked evidence

These proposed profiles implement a serialised product exchange against the [UN/CEFACT 0.8.0 development snapshot](https://opensource.unicc.org/un/unece/uncefact/spec-untp/-/tree/37eac50dbf850dec6facd93e65077308320743a4). They carry no release, accreditation or compliance claim. The [0.7.0 pilot](https://untp.unece.org/versions/) has different schemas and vocabulary. Keep each version's documents, context and validation results together.

## 1. Selecting an interface

Use `await loadUntpExchange()` from `@bsv/dpp-credentials/exchange`. All calls take caller-provided evidence. None publishes to a resolver, follows a credential link or changes the native passport.

| Function | Input | Result |
|---|---|---|
| `inspectUntpDocument` | Plain JSON bytes and pinned artefacts | Untrusted document, type, version, subject identifiers and structural checks. This also reads unsigned examples. |
| `verifyUntpCredential` | `UntpReader`, original JOSE or COSE bytes and pinned artefacts | Original bytes, SHA-256, media type, external evidence checks and an acceptance decision under the caller's policy. |
| `exportUntp` and `importUntp` | Approved production facts or exact compact JWS under the [serial mapping](passport-exchange.md) | Issued original or inspection with a projection only after successful mapping and verification. |
| `exportConformityCredential` | Assessor, public passport and `ConformityOptions` | A separate `untp-dcc-0.8.0-jose@1` original and status entry. |
| `exportTraceabilityEvent` | Event publisher, public passport and `EventOptions` | A separate `untp-dte-0.8.0-jose@1` original and status entry. |
| `verifyClaimEvidence` | A passport and certificate, each with its own reader and original bytes, a claim identifier and the artefacts | One finding about that claim and the named assessment at the same evaluation time. |

Supply `UntpArtefacts` from the [pinned resources](../packages/dpp-profiles/manifests/passport/interop-v1.json). The common inputs for external inspection are `vcSchema` and the version's `context`. Provide `schema` for a product passport, `dcc` for a conformity credential or `dte` for a traceability event. A 0.8.0 event also needs `epcisSchema` and `epcisContext` from GS1 EPCIS 2.0.0. Verify the bytes on every call, including when using a compiled validator. The narrow serial interface continues to work with the two original UNTP files. Keep the signed download intact, even when a decoded view is used for validation.

## 2. Issuance and identity

Use the [issuance, authority and status rules](passport-exchange.md) for all three credential types. Use one independently authorised issuer and key for each operation. Sign the compact VC 2.0 JSON-LD document as `application/vc+jwt` with ES256K. Keep the P-256 list signer separately authorised. Do not reuse a native signing grant. Reissuing changed public facts under an existing identity is a conflict. A new claim, assessment or event needs its own supporting evidence.

For [UNTP VC identity and status](https://untp.unece.org/docs/specification/VerifiableCredentials/), configure the issuer's `did:web` and a bounded or pinned document loader. Where control history is required, use `did:webvh`, `requireHistory: true` and `resolveHistory`. The resolver must verify the log, update keys, proofs, witnesses where configured, freshness and deactivation before returning the document and version identifier. The package checks the exact DID and requires a version. It uses the verified document for assertion and list methods. A missing history blocks the operation. The [example](../examples/passport-exchange/README.md) verifies a synthetic log with an independent resolver and rejects a changed entry. The original Data Integrity passport profile remains limited to `did:web`.

For a [registered software build](https://untp.unece.org/docs/implementations/swi/registration-guide/) the operator pins `registeredSoftware` on the issuer. All three UNTP exports include those public fields in the signed `issuingSoftware` block. Configure a stable HTTPS URI for that build, name, version, vendor DID and vendor name. The snapshot's schema requires all five values when present. A conflicting per-issue value fails before signing. A new build cannot replace a previously issued revision. The reader can pin the same fields independently with `expected.issuingSoftware`. Missing or different software then fails `softwareBinding`, even if the signature verifies. Matching metadata alone cannot establish registration or authority. Keep historical downloads unchanged. Unregistered issuers can omit the metadata.

## 3. Product claims

The [DPP requirements](https://untp.unece.org/docs/specification/product-passport/) apply to the following public fields in `ProductionFacts`. Availability of a field does not establish that its value is accurate. Validate classifications, units, vocabularies and identifiers against the applicable scheme before approving the inputs.

| Requirement | Implementation and evidence |
|---|---|
| 05 | `dimensions` supports weight, length, width, height and volume as numeric measures with units. |
| 09 and 10 | Each member of `performanceClaim` has its own identifier, date, criteria and results. Each criterion identifies its conformity topics. |
| 11 | A metric can carry a measure with optional upper and lower tolerances, a score with a code and optional rank, or both. Results can also state a determination or finding. |
| 12 | Each claim can identify standards and regulations alongside its specific criteria. |
| 13 | Evidence links identify supporting assessments. The direct check below verifies an exact credential identifier supplied by the caller. |

The serial issuer maps only approved public fields. Model and batch examples are readable through the external interface. They cannot overwrite or issue a serialised native record. Keep the source, exact download and any derived view separate.

## 4. Independent conformity and event records

For the [conformity credential](https://untp.unece.org/docs/specification/conformity-credential/), the assessor signs its own attestation. It identifies the recipient, independence, assurance, evidence selection and attestation type. Each assessment names its criteria, date, assessed product and results. For the [traceability event](https://untp.unece.org/docs/specification/traceability-event/), the publisher supplies an observed EPCIS ObjectEvent, event identifier, time, offset, action, business step, disposition and read point. The serial Digital Link is in the event's `epcList`. The external reader can also inspect other forms covered by the pinned schemas. Neither a native edit nor an activation proves an assessment or physical event.

Append the subject's attestation identifier or event identifier as a sixth string in the [credential identifier input](passport-exchange.md). Bind this same `evidenceId` to issuance, storage and revocation. Include the revision and network as absolute properties at the top level. Use the common `readPassport`, `readStatusList`, `publishStatusList` and `revokePassport` APIs. Preserve the original when revoking it. Each evidence record has its own status bit. Two events for one revision can be withdrawn independently.

`verifyClaimEvidence` rechecks both signatures, grants, subjects, validity and lists. It requires a third-party assessor distinct from the passport issuer, the correct recipient, one matching claim identifier, a direct credential link and an assessment of the same product with exactly matching criteria, topics and performance. Where the assessment carries the local revision and network they must match. Different units, equivalent descriptions, indirect links and accreditation chains need separate policy. A withdrawn assessment can no longer support the claim. The passport's own status remains independent.

## 5. Verifying an external delivery

Configure `UntpReader` independently of the download. Pin the issuer, expected type, version, ordered subject identifiers, evaluation time, issuer resolution, status sources and authority lookup. A subject identifier is the product URI, attestation identifier or event identifier. Also set `expected.productId` when relying on evidence about a specific product. For EPCIS this requires a direct reference in each event. Grant authority only for the reviewed issuer, key, type, version, credential identifier, subject identifiers and exact SHA-256. Return the digest and a non-empty independent evidence reference. The positive decision applies only to that external delivery.

1. Retain the original. Parse a compact JWS or tagged COSE_Sign1 with attached JSON payload. The narrow COSE reader accepts definite lengths with argument widths through four bytes, an empty unprotected map and no external AAD. Require protected algorithm, credential media type and key identifier. Reject ambiguous encodings, unrecognised headers, embedded keys, nested contexts and duplicate JSON members. Verify the original protected bytes and payload.
2. Validate the VC schema, UNTP schema, exact context order and safe JSON-LD expansion locally. Validate subject identifiers and types, criteria, topics, results and assessed objects as applicable. A valid unsigned sample establishes structure only.
3. Check the issuer's public assertion method and controller. The reader supports ES256K, Ed25519 with EdDSA and P-256 with ES256 for external verification. No algorithm substitution or ES256 issuance is enabled. Check time, expected subjects and operator authority independently.
4. Require a signed revocation list. One additional suspension list is supported. Read only the configured HTTPS source for each purpose and check the pinned key, proof, issuer, list identity, one-bit encoding, decimal index, time and freshness. A list can be a P-256 Data Integrity credential or a supported enveloped credential. The default maximum age is 24 hours. Missing or untrusted status cannot establish acceptance.
5. Accept only if every required check verifies. External inspection never creates a native projection. A consumer must repeat verification when its time, policy, issuer information or status evidence changes.

## 6. Limits of the evidence

The [standalone replay](../examples/passport-exchange/fixtures/offline-results.json) checks the three linked originals and the two pairs of signed revocation lists at a fixed evaluation time. It uses previously verified identity snapshots and approved delivery digests. Its proof processing only covers the example's compact VC v2 lists. The full exercise compares the same reader with the reference package on fresh signatures, including a signed claim that disagrees with its assessment. These local checks do not establish live issuer authority or interoperability with a deployed partner.

The [reproduction guide](../examples/passport-exchange/README.md) and [unmodified suite results](../examples/passport-exchange/fixtures/compatibility.json) record the baseline. The 0.7.0 control omits status because its schema requires a numeric index where the [W3C status list](https://www.w3.org/TR/vc-bitstring-status-list/#bitstringstatuslistentry) requires a string. Never convert the index in a signed document. The pinned UN/CEFACT suite cannot discover 0.8.0 products in either the linked exchange or the original examples.

The [proposed graph checks](../examples/passport-exchange/fixtures/graph-results.json) run separately. Require a direct evidence link to a third-party assessment for the same recipient, product, criteria, topics and complete performance results. Keep evidence from different documents separate. Require the passport and supporting assessment issuers to be trusted directly or through registered DID subjects in identity anchors leading to configured roots. Reject missing evidence, mismatched results and disconnected trust chains. These checks cover product assessments only.

The fresh and recorded exchanges use verified originals. The separate 36-document graph uses unsigned samples, four example identity anchors, eight synthetic assessments and six added evidence links in temporary copies. The latter demonstrates graph relationships only. A graph pass cannot establish signature validity, currency, accreditation or authorisation. The proposed rules are local and have no upstream conformance status.

The full suite covers decoded document structure and graph rules. It does not operate the issuer's infrastructure. Deployment still requires verified organisation and product rights, publication and continued availability of issuer documents, histories, credentials and fresh status lists, durable public archives and an independent relying party's trust decisions. The example uses local fixtures and reference components. No live partner service or registration is asserted. The proposed COSE requirement and the 0.8.0 artefacts can change.

## 7. Public serial discovery

The [Identity Resolver](https://untp.unece.org/docs/specification/IdentityResolver/) helper covers public GET selection for one uncompressed HTTPS serial Digital Link. The host supplies the current passport reference from its authoritative record and explicitly public downloads from one network. Pass only approved, stable HTTPS destinations. A URL containing a secret, temporary access token or private storage reference must never be published. The host is responsible for serving the original signed bytes. Keep any restricted operations separate.

`resolveUntpLinks(current, published, request)` accepts a request URL and optional `accept` value. Return the indicated status, set `Vary: Accept`, and use `Location` for a redirect or `Content-Type: application/linkset+json` with the JSON body for a linkset. Serve these queries without authentication. The helper performs no network requests.

| Request | Result |
|---|---|
| No selector or `linkType=dpp` | Redirect to the passport at the explicit current revision. A missing or ambiguous current passport is a publication error. |
| `linkType=linkset` or an acceptable `application/linkset+json` | Return all public relations. Older passports carry `rel: ["predecessor-version"]`. The published list may place an older revision first. |
| Specific credential relation | Redirect to the sole match or return all matching links if there is more than one. Only current evidence is published. |
| Repeated or empty selector | Return 400. |
| Different serial, no public records or unknown relation | Return 404. |

Emit the registered `dpp` token and full UN/CEFACT relation URIs for conformity and event credentials. Accept the older `untp:dpp`, `untp:dcc`, `untp:dte` and `all` selectors. Forward only recognised GS1 data attributes on redirects, never arbitrary request parameters. Configure a separate GS1 resolver route if the host needs the full GS1 behaviour, including inherited records and browser defaults.

The exercise validates the [example linkset](../examples/passport-exchange/fixtures/discovery.json) against the pinned 0.8.0 linkset schema and checks responses against the public lookup operation of the IDR API. It verifies each selected original separately. A resolution result is neither authority nor a status check. This covers the serial lookup function only. Administrative registration, non-GS1 identifiers, secondary resolver traversal, multilingual selection, protected targets and live service operation remain outside the exercise.
