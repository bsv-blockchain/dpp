# Choose packages and services

**Reading only?** A customer can [view a product’s history](../README.md#try-the-hosted-demonstration) in a browser. A developer can [read a passport in an existing app](../packages/build-an-application.md#1-read-a-passport) using a provider’s service. Neither needs to run an index, set up a wallet or pay to publish.

**Trying the sample app?** Start with [the app quick start](app-quick-start.md). Its development wallet and index run locally. You can skip the package and deployment choices below.

- **Adding code to an existing app?** [Choose npm libraries](#pick-only-the-packages-your-task-uses) for the features you use.
- **Connecting to a provider?** Ask for its URL and access settings. The provider runs the service.
- **Hosting a service?** [Choose services in Docker Compose](../operate/README.md#choose-services). The images include their dependencies.

You can also [implement the standard independently](../implement/README.md) without using the reference packages.

**Ready to publish?** [Try the test network](../packages/create-dpp-app.md#run-on-testnet-or-mainnet) with fictional data and test coins. Before sending real entries, agree who pays and [what happens if the index refuses a record](../packages/build-an-application.md#when-the-index-refuses-a-state).

## Before you start

| Input | Where to obtain it |
|---|---|
| Required outcomes | Your product scope or [platform brief](plan-your-platform.md) |
| Package or source version | [Release sets](../reference/release-sets.md): choose published packages or a reviewed source commit |
| Existing index connection | Operator-supplied URL and access settings |
| Live-write access | Operator agreement before writer configuration. Public reads do not permit submissions; an admitted public publisher key does not supply its private signing capability. |

## Choose your outcome

| Outcome | Required capabilities | Leave out initially unless selected |
|---|---|---|
| Check supplied passport evidence | Reader and evidence for its checks | Wallet funding, live publishing, own index and registry |
| Read live passports | Reader, index holding records, referenced evidence, required header/proof source | Own index, writer and registry |
| Issue or update passports | Authorised issuer and publisher signing, selected custody behaviour, valid data and identifier, funded write path, admitting index, retained evidence | Claims, credential exchange, additional peer indexes |
| Sign a repair or another observed event | [EPCIS lifecycle claims](../packages/add-a-claim.md#follow-a-repair), issuer permissions and a registry that accepts the format | Running your own index if an agreed service lists your anchors |
| Issue a public passport credential and revoke it later | [Passport exchange](../packages/dpp-credentials.md#passport-exchange), issuer keys and retained status information | Experimental UNTP mapping unless the recipient needs it |
| Add native lifecycle claims | Native signing/verification; registry and anchoring for the published storage workflow | W3C credentials, unless a partner's credential or exchange format requires them |
| Operate an index | Compatible implementation, admission policy, storage, evidence checking, operational controls | Passport user interface and registry outside your service scope |
| Implement independently | Role specifications, contracts, fixtures and evidence report | Reference libraries |

## Pick only the packages your task uses

1. For a new application, use [the application starter](../packages/create-dpp-app.md). `@bsv/create-dpp-app` creates the app and declares selected dependencies. Deployment needs an existing index provider or an index of your own. From starter `0.1.0-beta.2` the app validates in its own process or, by one setting, through a validator service, and its `export` and `restore` commands move it to another deployment.
2. For a new reference index, use [Run the index with Docker Compose](../operate/README.md). The Docker Compose preset runs the `dpp-index` image with MongoDB and, by default, the validator service. Each image is pinned by digest. No separate runtime installation is needed. The retired index starter is [replaced by it](../packages/create-dpp-index.md).
3. To connect to an existing compatible index over HTTP, use its operator-supplied connection settings. No index package is needed.

These libraries are code components. Dependencies included by a starter or another package are already supplied.

| Package | Purpose and selection rule |
|---|---|
| `@bsv/dpp-protocol` | Passport records, verification and native lifecycle claim helpers; select when using these reference helpers |
| `@bsv/dpp-profiles` | Profile manifests, payload schemas and supported helpers; select for its product data or interoperability tooling |
| `@bsv/dpp-overlay` | Index runtime, topics and lookups. The `dpp-index` image runs this package. Install it directly only for a custom or embedded index |
| `@bsv/dpp-credentials` | Verification of W3C credentials other parties issue in the supported external profile (`ecdsa-rdfc-2019` over P-256, `did:web` issuers), EPCIS source import and the EPCIS lifecycle claim; select for those formats. The [passport exchange module](../packages/dpp-credentials.md#passport-exchange) also issues public credentials and manages revocation. Native lifecycle claims do not require this package. |

### Runtime and version choice

| Decision | Requirement |
|---|---|
| Installation | Use exact versions from [install the selected release](../packages/README.md) |
| Packages and services | [Install `dpp-release-2026-12-6`](../packages/README.md#install-from-npm) for evidence recovery, replica comparison and [BSVA `did:bsv` issuers](../learn/dids.md). Operators can use the [index and validator images](../reference/release-sets.md#images). |
| SDK | Declare `@bsv/sdk` directly when your code imports it |
| Runtime | Node.js 22 or later with ESM |
| Browser | Check [supported entry points](../packages/support-table.md); JavaScript alone does not establish browser module support |
| Profile assets | Follow the separate JSON/schema asset-packaging instructions |

There is no released turnkey application service. Review [application responsibilities](../packages/what-an-application-offers.md) when planning one. The registry developer preview uses the published libraries and ships as the `dpp-registry` Docker image. It has no npm distribution.

## Decide which services to run or use

| Capability | When needed | Arrangement |
|---|---|---|
| DPP Index | Look up passport records and published claim anchors | Compatible provider with agreed access, or [your own index](../operate/README.md) |
| DPP Validator | Check a product document against profile rules outside the application | [Connect to the service](../operate/README.md#give-an-application-the-validator) or use the profile library in your application |
| Wallet and broadcast | Funding and submitting live transactions | Integrate or connect a suitable wallet; the reference writer uses BRC-100. A reader does not need a funded wallet. |
| Header and proof source | Blockchain inclusion checks where applicable | Compatible evidence source; the reference index currently uses WhatsOnChain |
| Publisher countersigning | Issuing or updating | Authorised application signing or agreed service; running an index does not supply it automatically |
| DPP Registry | Retain signed claims and export evidence | Use a compatible service, configure the [persistent preview](../operate/README.md#persistent-registry) or [implement the contract](../implement/roles/registry.md). Arrange transaction funding and broadcast separately. |
| GS1 resolution service | Passport identifiers are GS1 Digital Links | Your identifier host resolves them, or redirects every `/01/` request to a resolver ([GS1 discovery](../interoperability/gs1-discovery.md)). |
| DID resolution | A lifecycle issuer uses [`did:bsv`](../learn/dids.md) | Use [BSVA's mainnet resolver](https://did.bsvblockchain.com/) or a compatible source. `did:key` resolves locally. The external credential profile selects `did:web`. |
| Additional index peers | Replication, availability or interoperability goals require them | Agree admission compatibility and data flow with operators. Not required for every first integration. |
| Product and restricted-evidence storage | Promised retention of data and referenced artefacts | Application storage or provider, with access and recovery arrangements |

One deployment can supply several capabilities. MongoDB belongs to the reference index preset; the standard does not mandate it for every implementation, and it is under its own licence, the Server Side Public License ([the operator preset](../contribute/licence.md#the-operator-preset)).

### Installation choices

| You need | Install | What it leaves out |
|---|---|---|
| To read, write or verify passport records in your own code | `@bsv/dpp-protocol` alone (protocol-only) | Every other package of the set, any database driver, the validator service and its engine libraries |
| An index inside your own process or host | `@bsv/dpp-overlay`, which brings `@bsv/dpp-protocol` and `@bsv/dpp-profiles`, and its `dpp-index` command (index-only, by npm) | The credentials package, the validator service and its engine libraries. The index never calls a validator |
| An index as an operator | The Compose preset's `overlay` and `mongo` services, started by naming `overlay` (index-only, by image) | The validator service, which is not started |
| An index and a validator service for applications | The default Compose preset | Your application, which validates industry data, imports EPCIS events and connects to both services |
| A registry to try signed claims | The [registry add-on](../operate/README.md#local-registry-demo) pulls `dpp-registry` by digest | Index, validator and funded wallet. The demo accepts only supported fixtures. |

The [index and validator images](../reference/release-sets.md#images) include the validator dependency fix. The delivery check compares the images with the same four package archives published to npm. Use the [receipt](../reference/publication-history/beta-17-publication.md) to check each revision.

## What the existing hosted services allow

[Compare testnet, mainnet and the registry](../deployment.md#services) before choosing. In particular, open testnet registration does not include exports.

| Address | Capability | Access and limits |
|---|---|---|
| `https://dpp-overlay.bsvb.net` | Public lookup, history, capabilities and bounded evidence packages | Distinct operator tokens for submission/retraction, proof callbacks and complete exports. Documentation offers no general write access. |
| `https://dpp-resolver.bsvb.net` | Attestation registry with public validation and reads | Storing claims requires operator permission. Not a GS1 resolver. |
| `https://dpp.bsvb.net` | Sample-data demonstration and verifier | Verifier reads the hosted index; it is not a general verifier for private deployments |
| `https://dpp-proof.bsvb.net` | Optional claim and anchor proof view | Does not replace registry, index or your evidence handling |

The [hosted reference guide](../deployment.md) records routes, access rules, published trust keys, observations and limitations. Public reads support evaluation. Production requires agreed write access and operating commitments, or your own deployment. A hosted URL implies no production service agreement.

## Record the service decision

For each provider or operated service, record:

1. Role, base URL, network and supported contracts/profiles.
2. Read, submit, proof-delivery and export permissions, with the correct credentials.
3. Independently trusted operator identity and publisher or anchoring keys. For an index, verify its signed publisher policy and validity windows where it serves one.
4. Owners retaining product data, claim bytes, restricted evidence, keys and complete history.
5. Owners delivering later proofs, handling failed writes, supporting incidents and restoring service.

Scope secrets to their endpoint. Never send a service's token to another service or discovered peer. A capability document is a service's statement, not proof of identity or record validity.

## Keep your version choice consistent

Checkout examples may include changes beyond published packages, even with unchanged version strings. Hosted deployments can differ from both. Keep the published-package or reviewed-source choice made above consistent.

Check [release sets](../reference/release-sets.md), [the hosted reference](../deployment.md) and [known limitations](../operate/limitations.md) together before combining capabilities.

Next, [build selected features](build-and-integrate.md) or [plan service operation](../operate/overview.md). If product scope remains open, complete [your platform brief](plan-your-platform.md).
