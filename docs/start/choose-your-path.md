# All tasks

[Create your app](../README.md), [issue your first passport](app-quick-start.md) and [customise the app](build-and-integrate.md).

## Paths

| I want to | You need | Path |
|---|---|---|
| Build an app for my products | Node.js 22 or later and npm | [Get started](../README.md) |
| Update the passport I just made | The running starter | [Correct the care instructions](app-quick-start.md#update-the-same-passport) |
| Create a passport for each item in my shop | The running starter and Node.js 22 or later | [Send two items from my catalogue](connect-your-catalogue.md) |
| Use the standard in my own Node.js app | Node.js 22 or later and npm | [Sign a record](../packages/build-an-application.md#sign-your-first-record) |
| See a product’s history | A browser | [Try the demonstration](#try-the-demonstration) |
| Work out who would supply our product information and keep it up to date | One product you know | [Evaluate](#evaluate) |
| Check passports inside my website or application | Node.js 22 and the packages | [Read and verify](#read-and-verify) |
| Publish a passport on the blockchain | Permission to publish, an identifier, wallet funds and a service that accepts your records | [Prepare to publish](#issue-passports) |
| Build a new passport platform end to end | A product scope and decisions about which parts you supply | [Build a platform](#build-a-platform) |
| Add a repair, test, certification or recycling claim | Your issuer key; registry and anchoring access for published storage. Hosted storage needs a write token from the [programme](#contact-the-programme) | [Add a claim](#add-a-claim) |
| Hand a passport on, or receive one | A custodian application | [Hand on or receive](#hand-on-or-receive) |
| Run an index | Git, Docker Compose, a source checkout and your publisher public key | [Run an index](#run-an-index) |
| Exchange records with the hosted reference | Your own index | [Exchange with the reference](#exchange-with-the-reference) |
| Run a registry | Docker Compose and `deploy/compose.registry.yml` for the developer preview, or your own implementation of the contract | [Run a registry](#run-a-registry) |
| Use GS1 Digital Link, EPCIS or W3C credentials with what we have | Your existing system | [Connect other standards](#connect-other-standards) |
| Choose or author product data fields | Product requirements; for validation, Node.js 22 and a [checkout](../quick-start.md#get-the-code) after `npm ci` and `npm run build`, your profile and payload file | [Product data](#product-data) |
| Implement the rules in another language | The specifications and test vectors | [Implement independently](#implement-independently) |
| Upgrade, or verify a published release | Your lockfile, npm and git | [Releases](#releases) |
| Report a problem or propose a change | A GitHub account | [Contribute](#contribute) |
| Issue passports for real products, but we have no developers | A provider who builds on the standard | [No developers](#no-developers) |

## Issue passports

To try it locally, [create a draft](app-quick-start.md) or [send products from your catalogue](connect-your-catalogue.md). Both use the starter without registration or payment.

For a live publication with the starter, [configure the network and check the costs](../packages/create-dpp-app.md#run-on-testnet-or-mainnet). If your own software signs and publishes records, complete these steps first.

1. Identify [the application parts](../packages/what-an-application-offers.md) you will build.
2. [Get an identifier](../identifiers.md#get-an-identifier): a GTIN, a host you control, or demonstration prefix 952 until you have both.
3. [Choose a profile](../profiles/README.md): the product data your passports carry.
4. [Arrange an admitting provider](choose-components-and-services.md#what-the-existing-hosted-services-allow) or [run your own index](../operate/README.md). Announce every state to it.
5. [Prepare your wallet and publish](../operate/publish-with-the-writer.md#before-you-publish). [The writer example](../packages/how-the-writer-works.md) explains each step.
6. [Wallet, broadcast and proofs](../operate/wallet-broadcast-proofs.md): send, prove and recover from interruptions.
7. [Export, import and recovery](../operate/export-import-recovery.md): keep what you wrote.

**Completion check:** your index accepts `ISSUE` and [your reader](../packages/dpp-protocol.md#read-a-passport) finds it there.

## Build a platform

1. [Plan your platform](plan-your-platform.md): define the full production scope, responsibilities and acceptance criteria.
2. Select capabilities from [what an application offers](../packages/what-an-application-offers.md) and [the application service](../packages/application-service.md). That service is outside the published package release.
3. [Create and correct a draft](app-quick-start.md). If you plan to publish, [prepare to issue passports](#issue-passports) and [check what others can read](#read-and-verify).
4. For stored claims, [add a claim](#add-a-claim) and arrange access to a registry or [run your own](#run-a-registry). For peer exchange, follow [federation](../operate/federation.md).
5. [Prepare for production](../operate/production-readiness.md): demonstrate your chosen features, evidence handling, recovery and operating responsibilities.

**Completion check:** agreed functional and operational checks pass, with unresolved dependencies recorded. Include another reader's verification and, when selected, claim retrieval and verification. A working demonstration alone is insufficient.

## Evaluate

1. [Pick one product](plan-your-platform.md#try-one-product). Write down the first question a customer is likely to ask when they scan its label.
2. Decide who can answer it, who can correct an error and which details need to stay private. [See how the two kinds of record work](architecture.md).
3. [Decide what to run yourself](../operate/overview.md#use-a-provider-or-run-it-yourself) and [whether publishing is worth the cost](what-the-ledger-adds.md#what-it-costs).

**Try explaining it to a colleague.** Can they tell you what the customer will see, what evidence backs it up and who will fix a mistake?

## Try the demonstration

1. [Open the fictional cycling jersey](https://dpp.bsvblockchain.tech/example/textiles?item=jersey) and find its repair. Can you tell which part was fixed? This page illustrates a history.
2. [Check a battery with a published history](https://dpp.bsvblockchain.tech/verify?link=https%3A%2F%2Fdpp.bsvb.net%2F01%2F09522156492290%2F21%2F792B7797E3D8&network=main). Find the results for who signed an entry and whether it appeared on the blockchain.
3. [See what each result means](../learn/evidence-and-freshness.md#the-four-answers). Could you confirm that somebody actually did the work?

You can stop here. Viewing either example requires no account and publishes nothing.

**If you want to add a record**, [try the app on your computer](app-quick-start.md). The [hosted demonstration](../deployment.md#the-hosted-reference) has separate rules. Its open sample brands simulate publishing. A brand you create after signing in can publish real, permanent transactions on the live network when publishing is enabled. Use fictional details only.

## Read and verify

1. [Check a test passport offline](../quick-start.md#check-the-test-passports-offline), then [read a live passport](../quick-start.md#read-a-live-passport).
2. [Read and verify in your code](../packages/dpp-protocol.md#read-a-passport).
3. [Gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence): add its claims and anchors to the report.
4. Interpret [the report's sixteen checks](../learn/evidence-and-freshness.md#the-sixteen-checks).

**Completion check:** your live-passport report passes signature and linkage checks. Finding its publisher's index or registry from the passport alone remains unsettled ([limitations](../operate/limitations.md#finding-records)).

## Add a claim

1. [Sign a test claim](../quick-start.md#sign-a-claim) and have a registry check it.
2. As a [repairer, certifier or recycler](../packages/add-a-claim.md), fill in, sign, store and anchor a claim about a passport you do not control.
3. Read [why claims need no passport control](../learn/passport-and-attestations.md).
4. [Attestation issuer](../implement/roles/attestation-issuer.md): the issuer's exact rules.

**Completion check:** a registry validates your claim and its anchor is found by the passport's subject.

## Hand on or receive

1. [Custody](../learn/custody.md#the-four-keys): who holds which key, and [how a managed transfer works](../learn/custody.md#how-a-managed-transfer-works).
2. [After a hand on](../learn/custody.md#after-a-hand-on-the-holders-side): what a holder can do next, and what the [application offers](../packages/what-an-application-offers.md#after-a-hand-on).
3. [Transfer a passport under managed custody](../packages/how-the-writer-works.md#transfer-under-managed-custody).

**Completion check:** `TRANSFER` commits the recipient's acceptance, and the reader checks supplied acceptance evidence. Passing `linkage` alone does not resolve missing evidence or [open custody questions](../operate/limitations.md#open-questions-in-the-standard).

## Run an index

1. [Run the index with Docker Compose](../operate/README.md): configure the Compose preset, start it with Docker, check its configuration and write an application's connection file. The preset's index image is the runtime; do not separately install `@bsv/dpp-overlay`.
2. [Wallet, broadcast and proofs](../operate/wallet-broadcast-proofs.md): how proofs reach your index.
3. [Export, import and recovery](../operate/export-import-recovery.md): back up and restore.
4. [Known limitations](../operate/limitations.md#index-host): what the index does not do yet.

**Completion check:** your index answers `GET /capabilities` with your publisher key and a lookup returns a passport you announced.

## Exchange with the reference

1. [Overlays running now](../deployment.md#overlays-running-now): who runs what and which way records flow.
2. [Federation](../operate/federation.md): name a peer, sign a publisher policy, observe the exchange.
3. [Contact the programme](#contact-the-programme) to have the hosted reference name your index and keys.

**Completion check:** each index holds the other's intended records; [transactions, histories and proofs agree](../operate/federation.md#7-confirm-both-hold-the-same-records). BEEF encodings can differ. Synchronisation only pulls, so each static peer names the other ([limitations](../operate/limitations.md#synchronisation)).

## Run a registry

1. Run the [local registry demo](../operate/README.md#local-registry-demo) and submit the public fixture from the DPP checkout. For an independent implementation, follow the [registry guide](../implement/roles/registry.md).
2. Check the [request and response shapes](../reference/contracts.md#registry-routes). The hosted registry at `https://dpp-resolver.bsvb.net` offers open validation for comparison.
3. Configure the [persistent preview](../operate/README.md#persistent-registry) to test submission grants, retrieval across restarts and signed evidence exports. Use only evidence approved for public disclosure.

**First milestone:** `POST /validate` gives the expected answer for the [example claim](../quick-start.md#sign-a-claim), malformed input and missing evidence.

**Completion check:** implement and check [the minimum a registry serves](../implement/roles/registry.md#the-minimum-a-registry-serves), including storage and retrieval; record [requirement evidence](../implement/reporting.md). Validation alone is incomplete. Declare anchoring as a separate role.

## Connect other standards

1. [Choose an interoperability profile](../interoperability/README.md).
2. [GS1 discovery](../interoperability/gs1-discovery.md), [EPCIS source exchange](../interoperability/epcis.md), [external credentials](../interoperability/external-credentials.md) or [passport projections](../interoperability/projections.md).

**Completion check:** the example runs on your data, reporting what was kept, changed or unsupported.

## Product data

1. [Choose a profile](../profiles/README.md): which fields a passport carries.
2. [General](../profiles/general.md) or the [EU battery and textile bindings](../profiles/eu-sector-bindings.md): the current profiles. The earlier battery and textile manifest profiles are [retired](../profiles/README.md#retired-profiles).
3. [Author a profile](../profiles/authoring.md) or [update applications](../profiles/updating-applications.md) when a profile changes.
4. At the prepared checkout root, substitute your selected profile and payload path in `node examples/sample-payload.mjs --check <profile@version> <file>`:

```sh
node examples/sample-payload.mjs --check <profile@version> <file>
```

**Completion check:** the command accepts your payload. Put `--check` first; a profile first selects sample generation instead of file validation.

## Implement independently

1. [Start an independent implementation](../implement/README.md).
2. [Run the fixtures](../implement/fixture-runner.md).
3. [Choose a role](choose-a-role.md), then follow its guide.
4. [Requirements and evidence reporting](../implement/reporting.md).

**Completion check:** pass your role's fixtures and report each requirement in one sentence.

## Releases

1. [Release sets](../reference/release-sets.md): what the current set contains.
2. [Migration](../migration.md): move a deployment or application to a new set.
3. [Verify the current npm release](../reference/release-sets.md#verify-a-published-release) or find the receipt for an earlier installation in [release history](../reference/release-history.md). The [beta.4 receipt](../reference/publication-history/beta-4-publication.md) accompanies the historical reproduction example.

**Completion check:** your lockfile names the current set's exact versions and your tests pass.

## Contribute

1. [How the standard changes](../contribute/README.md).
2. [Report a disagreement](../contribute/disagreements.md) between the rules and an implementation.
3. Report a security problem privately, as the [security policy](https://github.com/bsv-blockchain/dpp/blob/dab99763c76e4ab192a50b8dc88fe0bcb4c5ee8d/SECURITY.md) says.

**Completion check:** your report or proposal follows the contribution process, including the private channel for security reports.

## No developers

1. [Write down what customers should see](plan-your-platform.md#try-one-product). Ask a provider to show you how they would make that page, correct an error and keep the label working if you moved to another provider.
2. Ask what each change costs and who can approve it. [Contact the programme](#contact-the-programme) for introductions if you need help finding a provider.

Before printing labels, agree who will run the service and keep the records. The public demonstration is for fictional products.

## Contact the programme

Use the [BSV Association contact form](https://bsvassociation.org/contact/) for hosted write tokens, peer registration, an exchange with the hosted reference or introductions. State your request; for index requests, include its URL and the publisher’s public key. Keep private keys and access tokens secret.
