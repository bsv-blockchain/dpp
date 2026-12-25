# The hosted reference

You can look up a product with a browser. To publish an update, your business needs access to an index that will list it, a wallet and funds on the chosen network. To store a workshop’s statement you need separate registry access. Check the differences below before you register or pay.

For production, [choose your services](start/choose-components-and-services.md) and confirm provider access and operating commitments. This reference is no catalogue of generally available production providers. Public URLs and successful reads grant neither writes nor a service agreement.

[dpp.bsvb.net](https://dpp.bsvb.net) demonstrates the standard with mock brands, products and data; it serves no real products. Anyone can browse and verify its passports. Its three open sample brands write nothing to the blockchain. While publishing is open, anyone who signs up can create a brand whose passports are real BSV mainnet transactions marked as samples.

## Access and trust inputs

| Activity | Required input and source |
|---|---|
| Browse or read | Browser or HTTP client; public service URLs below need no read token. |
| Run the verification example | Node 22 or later and a [checkout after setup](quick-start.md#get-the-code), with `npm ci` and `npm run build`. Run from its root. A WhatsOnChain API key can be set as `WOC_API_KEY` if anonymous header checks are limited. |
| Write, deliver proofs or export | Register your publisher key with an index to obtain its two write tokens. A complete export needs a token from the operator. [Registration and operator keys](#registration-and-operator-keys) |
| Check policy or evidence signatures | Independently obtain the operator identity key; use the export signer and accepted anchoring key below for their respective checks. |

## Services

The following is a snapshot of public `GET /capabilities` responses on **25 December 2026 (UTC)**. Open the service links to check again before connecting. An installed package, a running service and an authenticated operator are three different things. Verify operator keys separately.

| Service | What it reported | What this means for you |
|---|---|---|
| [Mainnet index](https://dpp-overlay.bsvb.net/capabilities) | `@bsv/dpp-overlay@0.4.0-beta.19`, `managed-custody@2`, `single-operator@2`, one active state publisher, one static peer and GASP synchronisation enabled | Registration requires approval. A bounded evidence package is available. A complete export requires a bearer token. Network fees use real BSV. |
| [Testnet index](https://dpp-overlay-testnet.bsvb.net/capabilities) | `@bsv/dpp-overlay@0.4.0-beta.15`, `managed-custody@2`, `single-operator@1`, no peers or GASP | Registration is open. Use test coins. Neither bounded packages nor complete exports are available. Do not use this service to rehearse those exports. |
| [Claim registry](https://dpp-resolver.bsvb.net/capabilities) | `dpp-attestation-registry` 0.2.0, `attestation-registry/1` and registry HTTP 0.6.0. Lists native claims, `dpp-epcis-lifecycle-json@1` and `vc-di-ecdsa-rdfc-2019@1` | Reads and validation are public. Storage needs a token. Inspect `publisherPolicy.anchoringServices` and `exporterIdentityKey` separately. An accepted submission alone cannot prove publication. |

Both indexes advertise overlay HTTP `0.14.0-draft`. They can find passport states (`tm_dpp`), claim anchors (`tm_attestation`) and historical `tm_uora_dpp` records. An index’s ability to store an anchor tells you nothing about whether a registry will accept the signed statement.

The [reference app](https://dpp.bsvb.net) serves its product pages and resolves its product addresses. The [proof page](https://dpp-proof.bsvb.net) compares claims with anchors. The table describes the services behind these pages. It does not identify the running application build or establish that an advertised peer has received particular records.

## Registration and operator keys

The [app starter](packages/create-dpp-app.md#run-on-testnet-or-mainnet) `@bsv/create-dpp-app@0.1.0-beta.10` uses `managed-custody@2` with the testnet or mainnet index above. Check the network at `GET /health` and the custody profile and registration mode at `GET /capabilities`.

Projects generated through beta.5 may use `dpp-overlay-mainnet.bsvb.net`. Since 11 December 2026 that address has served the same mainnet index. The earlier beta.1 starter writes `managed-custody@1` and needs [different setup](packages/create-dpp-app.md#run-the-earlier-starter).

The starter’s `npm run go-live` sends a wallet-signed `POST /register` request. Testnet returns HTTP 201 and two credentials on acceptance. Mainnet returns HTTP 202 for a new request. After operator approval, run the command again to sign a fresh request and collect the credentials. Each host accepts up to ten registration requests per source address per hour and returns HTTP 429 above that limit.

Registration admits the key to publish states on that index. Keep the submit token for `POST /submit` and `POST /retract` and the callback token for `POST /arc-ingest`. The operator separately selects anchoring services. `dpp-overlay-testnet.bsvb.net` reported bounded evidence packages and complete exports unavailable at the check date; `dpp-overlay.bsvb.net` reported both available. Registration carries no service or retention commitment.

| Network | Policy operator | Public identity key |
|---|---|---|
| Testnet | BSV Blockchain | `027c509b2252910db65734fddecb54387f2e89e33e0ed8f13248cfd0f58643209e` |
| Mainnet | BSV Blockchain Mainnet | `022b577299011ad5e0b25600a83bc72839474a05fef6a09da8949cc7e6b84192e7` |

Use the key for the selected network with `verifyPolicyChain` from `@bsv/dpp-protocol` to verify the response from `GET /publisher-policy`. On 25 December 2026 (UTC), versions 1 through 8 on testnet and version 1 on mainnet verified under the respective keys above. The mainnet chain began on 11 December 2026, when the index moved to the November release under the mainnet operator key. It replaces the chain the index served before, which a different operator key signed. Its first version carries the earlier chain's publisher windows and names that chain's version 1 by SHA-256 in `notes`; no signed handover links the two chains. A second mainnet registration index ran from 26 November to 11 December 2026 and held no records. Its registrations were not carried over: a publisher registered there registers again. The operator can run `dpp-index registrations revoke --publisher <key>` to retire a publisher in a new signed policy version and revoke its tokens. Earlier signed policy versions retain the publisher’s admission history. [Index configuration](operate/README.md#what-to-prepare)

## What is open and what needs a token

The index entries in the following tables apply to the reference index at `dpp-overlay.bsvb.net`. Use that index for the reference application’s passports. The 11 December 2026 sample check returned 14 history entries across the four passports listed below.

| Service | Route or operation | Access |
|---|---|---|
| Index | `POST /submit`, `POST /retract` | Publisher's submit token |
| Index | `POST /arc-ingest` | Publisher's callback token |
| Index | `GET /evidence-export` | Export token |
| Index | Lookups, `/history`, `/capabilities`, `/publisher-policy`, `/evidence-package`, `/health`, synchronisation routes | Open |
| Registry | Store a claim or register a certification | Write token |
| Registry | Validation and reads | Open |

| Verification input | Value and use |
|---|---|
| Evidence-package and export-part signer | The exporter identity key `02f8d12356e30c6063c4a666dcefb099d04369a3c41929687d04610fb1ec9c0116`, named as `exporterIdentityKey` in the index's capability document. The index signs each passport's packages with a child of that key: pass `evidencePackageSigner(key, passportId)` from `@bsv/dpp-protocol` as `expectedSigner`. Both sample passports' bounded packages inspected this way on 11 December 2026; the complete export was not fetched. Until that day the index signed with this key itself, and a package saved before then inspects with the key passed as it is. |
| Operator identity key | Establish independently to check a signed publisher policy, then check its key windows before announcing. |
| Publisher keys | The index admits public keys; it supplies no private countersigning capability. |

These are documented rules. The 11 December check exercised `POST /submit` only: it answered 401 without a token and admitted states with a publisher's token. Keep each token with its intended endpoint.

A publisher obtains its two tokens by registration, which the mainnet operator approves case by case. To publish without that, [run your own index](operate/README.md) or arrange access with a compatible provider. For an export token or a hosted peer arrangement, [contact the programme](start/choose-your-path.md#contact-the-programme).

## Run the same services yourself

For a new installation, [match the package, image and Compose file](reference/release-sets.md#compatibility-matrix). The image is called `dpp-index`, the Compose service is `overlay` and the npm package is `@bsv/dpp-overlay`. Check [deployed versions](#services) separately.

| You want | Use | Leaves out |
|---|---|---|
| The record library only | `@bsv/dpp-protocol` from npm | Every other package, any database and the validator service |
| An index in your own host | `@bsv/dpp-overlay` from npm | The validator service and its engine libraries |
| An index as an operator | The [Compose preset](operate/README.md), starting the `overlay` service by name | The validator service |
| An index and a validator service | The whole [Compose preset](operate/README.md) | Your application, which calls both over the network |

The preset pulls each image by digest. The preset's database is MongoDB Community Server under the Server Side Public License, which is not this repository's licence ([the operator preset](contribute/licence.md#the-operator-preset)).

## Passports to try

[Open the Hearth 10 battery](https://dpp.bsvblockchain.tech/verify?link=https%3A%2F%2Fdpp.bsvb.net%2F01%2F09522156492290%2F21%2F792B7797E3D8&network=main). Look for its installation and software update. If a check says **unknown**, [see what evidence the reader needs](learn/evidence-and-freshness.md).

Two live passports to look up with the [passport lookup](reference/contracts.md#find-passport-records). Each identifier is under the demonstration prefix 952 at `dpp.bsvb.net`, a host that resolves it: a 307 to the passport page, or the linkset on request.

| Passport | What it shows |
|---|---|
| `https://dpp.bsvb.net/01/09529530005688/21/E18E296BB180` | A version 2 lineage: issue, a repair and a managed transfer, with three anchored claims. Its payload declares the draft `textile@4`, retired from 14 November 2026 |
| `https://dpp.bsvb.net/01/09522156492290/21/792B7797E3D8` | A version 2 lineage: issue and two updates recording installation and a firmware repair, with three anchored claims. Its payload declares the draft `battery@4`, retired from the same day |

Use these to test reading and verifying, not as payload examples. Both carry the demonstration `notice`, and both declare a profile that is retired ([retired profiles](profiles/README.md#retired-profiles)). They stay on chain as written. A report made with the November profiles package's payload validator reads `schema` as `unknown` with `schema-unavailable` and the cause `profile-retired` for each of them, never `pass` and never `fail`, and one made without a validator reads `unknown` as well; every other check is unaffected ([the profiles package](packages/dpp-profiles.md#retired-profiles)). Start your own payload from `node examples/sample-payload.mjs general@2`, or from a product document under `eu-battery@2` or `eu-textile@2` ([EU battery and textile bindings](profiles/eu-sector-bindings.md)).

To verify the first passport, run the existing reader from the checkout root:

```sh
node examples/verify-passport.mjs https://dpp.bsvb.net/01/09529530005688/21/E18E296BB180 https://dpp-overlay.bsvb.net
```

It reconstructs three states and should finish:

```text
The chain as a whole is valid.
Inclusion across the chain: verified.
```

This checks the supplied history, not freshness or profile validity. If header rate limits leave `inclusion pending`, retry or supply `WOC_API_KEY`.

### Legacy identifiers

The hosted index also holds passports minted before the demonstration prefix rule, under `https://id.gs1.org/01/09506000134352/`. That GTIN is GS1's own documentation example, not a demonstration number, and `id.gs1.org` answers these identifiers with a 307 to a product page of GS1's fictitious demonstration brand, never to a passport. Their states cannot be withdrawn, so they stay readable. Use them only to test a reader against older records, such as a version 1 lineage, and never as the pattern for a new identifier ([identifiers](identifiers.md)):

| Legacy passport | What it shows |
|---|---|
| `https://id.gs1.org/01/09506000134352/21/7AC18477503A` | A version 1 lineage of five states, repairs and a transfer, from before the demonstration `notice` rule |
| `https://id.gs1.org/01/09506000134352/21/345A8EAF501F` | A version 2 lineage: issue, update and a managed transfer, with three anchored claims |

## Where the hosted services fall short

The registry runs no GS1 resolver despite its `resolver` hostname: its capability document reads `"discovery": "not-configured"` and it serves no `/.well-known/gs1resolver`. The hosted application at `dpp.bsvb.net` is the GS1-Conformant Resolver for the identifiers minted under that host, as [GS1 discovery](interoperability/gs1-discovery.md#do-you-need-a-resolver) recommends: it publishes `/.well-known/gs1resolver`, answers an identifier with a 307 to its passport page at `/passport/01/<gtin>/21/<serial>`, the item's `gs1:dpp` default, and answers `Accept: application/linkset+json` with the JSON linkset. On 8 November 2026 it passed the checks of GS1's resolver test suite 1.2.1 for `/01/09522156492290/21/792B7797E3D8` except the trailing-slash form, which the suite only warns about. Since then it answers that path with a trailing slash as it answers the path without one, and decodes a compressed Digital Link that carries an EPC binary string, both observed on 22 November 2026; GS1's general Digital Link compression is not decoded. The registry contract's `https://id.example.org` is a placeholder for the resolver origin a deployment configures, not a hosted service.

The application's check at `https://dpp.bsvb.net/verify` uses only the hosted index and accepts a state countersigned by any publisher key it names:

| Input or result | Behaviour |
|---|---|
| Full identifier under any host | Looks it up exactly as supplied. |
| Hostless `01/<gtin>/21/<serial>`, or an unfound address under one of the application's own hosts | Asks for every passport with that GS1 key under any host ([find passport records](reference/contracts.md#find-passport-records)). |
| One passport found | Checks that passport. |
| More than one host holds a passport | Lists them all and asks for the full address. |
| Passport only on your own index | Not found until the hosted index pulls from yours ([join the hosted reference](#join-the-hosted-reference)). Use [your own reader](packages/dpp-protocol.md#read-a-passport). |
| Lifecycle claims | Not checked: the page reads no registry. Use the anchor proof page for claims. |

| Registry verification input | Requirement |
|---|---|
| Anchoring key | The registry advertises `036564081bb854af4d049245f775f48495a5c4ffae830db5d3f1dbc05f9bf403e2` in `publisherPolicy.anchoringServices`. It also reports that value as `exporterIdentityKey`. Check each role against your policy before using it. Supply independently accepted anchoring keys to `examples/check-registry.mjs` with `--anchoring-services`. |
| Anchor output and proof | Registry proofs omit `lockingScript`, `blockHeight` and `merklePath`. Read the output and merkle path from the chain, as `examples/check-registry.mjs` does. |

Every other known limit, of the hosted services and of the standard, is on [known limitations](operate/limitations.md).

## Overlays running now

The [service comparison](#services) gives the current network and peer settings. On 25 December the mainnet index named `https://dpp-overlay.eblabs.tech` as a peer. A configured connection describes where that index tries to fetch records. [Compare records on both indexes](operate/federation.md#7-confirm-both-hold-the-same-records) before relying on another copy.

The mainnet policy names `0325a17b2c87de853f7b2f54f82db80f49f189810379170693261dc6fa0a06da24` as a current state publisher. It also retains `03c8850a79a6fba2ea48b9419d7490bae6b6dcf3521e1f75aa98ed4939d1cab89f` for historical records from before its retirement on 11 December 2026. Verify the signed policy and check each record against the publisher’s window at the time. The active list alone would lose that history.

## Join the hosted reference

To request a listing for another provider on this page, send the programme your public index URL, network, operator identity and access terms through the [programme contact form](start/choose-your-path.md#contact-the-programme). A listing and a peering arrangement are separate requests.

On the reference index, anyone can read and verify held passports and anchors, fetch `GET /evidence-package` to [restore a passport's signed bounded package](operate/export-import-recovery.md#restore-a-passport-from-the-bounded-package) into their index, or pull records by naming the reference in `SYNC_PEERS` ([federation](operate/federation.md)).

For these arrangements, send the reference operator the details in the table through the [contact form](start/choose-your-path.md#contact-the-programme).

| You want | The operator changes | Send |
|---|---|---|
| The reference to receive your records | Names your index in its `SYNC_PEERS` | Your index's public URL |
| The reference to admit your states | Adds your publisher key to its signed publisher policy, with an activation window | Your publisher key, and the timestamp of your oldest state, so the window covers it |
| The reference to hold the proofs of states it took from you | Gives you a callback token for its `POST /arc-ingest` | The address your proofs come from |
| A complete export of the reference's records | Gives you an export token for the time you need it | What you need it for and for how long |
| To know why one of your records did not arrive | Reads its log for that output | The transaction identifier and output index |

The programme decides each request as the reference's operator: it is an arrangement with one operator, not something the standard grants. An export token is one shared secret, so one given to you is replaced once you no longer need it ([known limitations](operate/limitations.md#index-host)). Until indexes can advertise themselves and accept proofs without a token, joining any other operator takes the same arrangements ([known limitations](operate/limitations.md#synchronisation)).
