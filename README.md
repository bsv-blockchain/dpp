<div align="center">
<a name="build-a-digital-product-passport-app-on-bsv"></a>

<a href="https://bsvblockchain.com/dpp"><img src="packages/create-dpp-app/template/apps/web/public/icons/dpp-192.png" width="72" height="72" alt="DPP on the BSV blockchain"></a>

# Digital Product Passports on the BSV blockchain

**A product’s history should outlive the platform that recorded it.**

Build an app that gives each item a digital passport. A buyer can scan a bag’s label to see who made it, how to care for it and what a workshop repaired.

```sh
npm create @bsv/dpp-app@latest && cd my-dpp && npm run dev
```

Run this in a terminal with Node.js 22 or later and npm. It creates and starts your app in `my-dpp`.

## Releases

`@latest` installs the published beta from npm. The code on `main` can be newer.

[![Standard status](https://img.shields.io/badge/standard-working%20draft-1B1EA9?style=flat-square)](docs/start/status.md)
[![App starter on npm](https://img.shields.io/npm/v/%40bsv%2Fcreate-dpp-app?label=starter&style=flat-square&logo=npm&color=003FFF)](docs/packages/create-dpp-app.md#create-your-project)
[![Node.js version used in CI](https://img.shields.io/badge/Node.js-22.23.4-1B1EA9?style=flat-square&logo=nodedotjs&logoColor=white)](.nvmrc)
[![CI on main](https://img.shields.io/github/actions/workflow/status/bsv-blockchain/dpp/ci.yml?branch=main&label=CI&style=flat-square&logo=github)](https://github.com/bsv-blockchain/dpp/actions/workflows/ci.yml)
[![Apache Licence 2.0](https://img.shields.io/github/license/bsv-blockchain/dpp?label=licence&style=flat-square&color=003FFF)](LICENSE)

### Project navigation

<table align="center">
  <tr>
    <td align="center"><a href="#quick-start">Quick start</a></td>
    <td align="center"><a href="#how-it-works">How it works</a></td>
    <td align="center"><a href="#reference-packages">Packages</a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://dpp.bsvblockchain.tech/docs">Docs</a></td>
    <td align="center"><a href="docs/reference/specifications.md">DPP specs</a></td>
    <td align="center"><a href="docs/reference/contracts.md">API contracts</a></td>
  </tr>
  <tr>
    <td align="center"><a href="#run-services">Run services</a></td>
    <td align="center"><a href="#verify-a-passport-on-mainnet">Verify on mainnet</a></td>
    <td align="center"><a href="#1color-preview">1Color preview</a></td>
  </tr>
  <tr>
    <td align="center"><a href="docs/releases.md">Release guide</a></td>
    <td align="center"><a href="CHANGELOG.md">Changelog</a></td>
    <td align="center"><a href="docs/reference/release-history.md">Release history</a></td>
  </tr>
</table>

</div>

## Quick start

Open the **Local** link printed by the [start command](#build-a-digital-product-passport-app-on-bsv). In **Draft mode**, you can try the app without an account or payment.

Stopping the app clears your drafts unless you [connect a database](docs/packages/create-dpp-app.md#keep-drafts-between-restarts) before creating them.

### Create your first passport

1. Choose **Issue a passport** → **General** → **Load example**.
2. Change **Product name** to **Harbour travel satchel**. Set **How to look after it** to **Wipe with a damp cloth.**
3. Choose **Review**, check the public details and tick the confirmation box. Select **Issue draft passport**.
4. Select **View public passport** to check the name and care instructions a buyer would see.

Back in your workspace, choose **Update** to [change the care instructions](docs/start/app-quick-start.md#update-the-same-passport). Open **History** to see both versions of the same passport.

<details>
<summary><strong>Is port 3000 already in use?</strong></summary>

Stop the app with <kbd>Ctrl</kbd> + <kbd>C</kbd>. On macOS or Linux, run this in `my-dpp`. If port `3001` is busy too, replace it in both places.

```sh
PORT=3001 API_URL=http://127.0.0.1:3001 npm run dev
```

</details>

### Build on the standard

- [Customise the starter](docs/start/build-and-integrate.md) by editing the React screens in `apps/web` and the Express API in `apps/api`.
- [Connect your catalogue](docs/start/connect-your-catalogue.md) to issue passports for two bags from one product entry. Update one without changing the other.
- [Sign a passport record in your existing Node.js app](docs/packages/build-an-application.md#sign-your-first-record) using the npm packages.

## How it works

[![Open the Hearth 10 sample battery passport. GTIN 09522156492290, serial number 792B7797E3D8.](.github/assets/hearth-passport.png)](https://dpp.bsvb.net/01/09522156492290/21/792B7797E3D8)

Scan the QR code or open the card to see the first passport record, the installation and a firmware update. The Hearth 10 battery is fictional, but you can [check all three records on the BSV blockchain](https://dpp.bsvblockchain.tech/verify?link=https%3A%2F%2Fdpp.bsvb.net%2F01%2F09522156492290%2F21%2F792B7797E3D8&network=main).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/verify-passport.svg#complete">
  <img src=".github/assets/verify-passport.svg" alt="The Hearth 10 passport was issued in block 968,559. The installation and firmware update were recorded in block 968,696. All three transactions settled on the BSV blockchain.">
</picture>

- **Issue.** The maker and publisher sign the first record. Public details go on the blockchain. The app [encrypts private owner details](docs/packages/how-the-writer-works.md#the-owner-tier) and stores them separately.
- **Update or transfer.** Each change [links back to the previous version](docs/start/architecture.md#how-two-versions-stay-connected). The [passport identifier](docs/identifiers.md) stays the same when the item changes hands.
- **Record a repair.** A workshop can [sign a service record](docs/packages/add-a-claim.md) without taking control of the passport. A registry keeps the statement. A separate blockchain transaction records its digital fingerprint.

A buyer who keeps the [signed record and its proof](spec/portable-evidence.md) can [check that the record existed before the sale](docs/start/what-the-ledger-adds.md), even if the original service closes. This cannot prove that the repair happened or that the product is genuine. Check [who signed the record](docs/learn/identity-and-authority.md) and [whether the history is up to date](docs/learn/evidence-and-freshness.md) separately.

### Fully custodial wallet

In the [starter app](docs/learn/custody.md#what-the-starter-gives-each-party), the operator holds the signing keys and pays transaction fees. Customers can receive a passport without installing a wallet or buying coins.

When a buyer accepts a [transfer](docs/learn/custody.md#how-a-managed-transfer-works), the operator signs it. The buyer can check the history independently but still needs the operator to sign the next change. Try the [jersey resale example](https://dpp.bsvblockchain.tech/example/textiles?item=jersey) or [compare custody options](docs/learn/custody.md#choose-an-arrangement).

## Reference packages

The starter installs all four runtime libraries. In an existing app, [install only what you need](docs/packages/README.md#install-from-npm). Check the [upgrade guide](docs/migration.md#upgrade-to-the-current-beta) before changing versions.

| Package | Use it to |
| --- | --- |
| [`@bsv/create-dpp-app`](docs/packages/create-dpp-app.md) | Generate the starter app and API with sample data. |
| [`@bsv/dpp-protocol`](packages/dpp-protocol/README.md) | Issue, update, transfer and retire passports. Check histories and signed claims. |
| [`@bsv/dpp-profiles`](packages/dpp-profiles/README.md) | Choose and validate the [fields for your product](docs/profiles/README.md). A field check alone cannot establish legal compliance. |
| [`@bsv/dpp-credentials`](packages/dpp-credentials/README.md) | Import [EPCIS events](docs/interoperability/README.md), look up [`did:bsv` issuers](docs/learn/dids.md) and check supported W3C credentials. |
| [`@bsv/dpp-overlay`](packages/dpp-overlay/README.md) | Embed an index in your app. Skip this package if you use an index over HTTP. |

Check [which imports each package supports](docs/packages/support-table.md) in Node.js and the browser.

## Run services

The starter includes a local index. For deployment, use [hosted services](docs/deployment.md) or [run your own with Docker Compose](docs/operate/README.md#choose-services). By default, Compose starts the index, MongoDB and the validator.

| Service | What it does | Compose name |
| --- | --- | --- |
| [DPP Index](deploy/README.md) | Finds passport records and provides evidence that they were published. | `overlay` |
| [DPP Validator](docs/operate/README.md#give-an-application-the-validator) | Checks product data against the rules for its profile. | `validator` |
| [DPP Registry](docs/operate/README.md#local-registry-demo) | Stores signed claims and exports evidence for offline checks. Optional developer preview. | `registry` |

Use the [matching images](docs/reference/release-sets.md#compatibility-matrix) for `dpp-release-2026-12-6` or [build from source](docs/operate/README.md#build-from-source). Before publishing, [configure the wallet](docs/operate/wallet-broadcast-proofs.md) and [check that the index accepts your publisher](docs/operate/production-readiness.md).

## 1Color preview

The [1Color preview](packages/dpp-protocol/oneColor/README.md) uses one BRC-162 token per passport. Each update carries the token forward. Retiring the passport consumes the token and leaves a signed receipt.

In the [BIKE-09 example](packages/dpp-protocol/oneColor/README.md#verify-managed-custody-and-exit), the customer moves the passport to a [personal wallet](examples/one-color/wallet/README.md) and signs the next update themselves.

The starter can display saved examples with simulated proofs. This read-only feature is off by default and unavailable in production. New passports still use [record version 2](GOVERNANCE.md#production-passport-records).

1. [Build the sample histories](examples/one-color/ecosystem/README.md#build-and-retain-two-checkpoints) and keep them outside the web root.
2. [Enable the preview](docs/packages/create-dpp-app.md#optional-1color-preview) with `transfer.json` or `retired.json`. Restart the development API.
3. On the verification form, choose **Explore 1Color sample passports**. Open the bicycle history and choose **Save offline report** to keep a copy.

From a built checkout, run `npm run check:1color -w @bsv/dpp-protocol` to [test the preview reader](packages/dpp-protocol/oneColor/README.md#run-the-examples). Use the same examples to [compare implementations](conformance/one-color/README.md).

## Verify a passport on mainnet

Run these commands outside `my-dpp` to check the Hearth 10 records against the live BSV network. You need Git, Node.js, npm and internet access. This read-only check needs no wallet or funds.

```sh
git clone https://github.com/bsv-blockchain/dpp.git
cd dpp
npm ci
npm run build
node examples/verify-passport.mjs https://dpp.bsvb.net/01/09522156492290/21/792B7797E3D8 --report
```

Look for `ISSUE -> UPDATE -> UPDATE` and both of these lines.

```text
The chain as a whole is valid.
Inclusion across the chain: verified.
```

If inclusion is pending, the verifier could not confirm that every transaction is in a block. Retry later if the service that supplies block headers is unavailable.

<details>
<summary><strong>Run the examples offline</strong></summary>

From the same checkout, run any of these after the build.

```sh
# Check signatures and links across five test records
node examples/verify-passport.mjs --fixture --version=2 --report

# Issue, update, transfer and retire a passport
node examples/lifecycle-v2.mjs

# Check a signed claim against its blockchain anchor
node examples/verify-attestation-anchor.mjs

# Try the writer and index without broadcasting
node examples/write-passport-v2.mjs --dry-run
```

The [source checkout guide](docs/quick-start.md) explains the output of these [examples](examples/).

</details>

## Implement the standard

Use the [implementer guide](docs/implement/README.md) and [machine-readable contracts](contracts/) to build a reader, writer or service in your own language. An independent implementation must run the [shared test cases](fixtures/README.md) without importing, copying or calling the reference DPP code.

[Report your results](docs/implement/reporting.md) against the version you tested. The [conformance ledger](docs/reference/conformance.md) records the evidence for the reference implementation.

## Contributing

Follow the [contribution guide](docs/contribute/README.md) and [governance process](GOVERNANCE.md). Describe how to reproduce the behaviour you want to change. For format changes, include valid and invalid test cases.

After [building the repository](docs/quick-start.md#get-the-code), run the checks.

```sh
npm run typecheck
npm test
```

The [registry tests](services/dpp-registry/CONTRIBUTING.md) run separately. Report suspected vulnerabilities privately through the [security policy](SECURITY.md).

## Maintainers

| <img src="https://github.com/mo-jaber.png?size=112" width="56" height="56" alt="Mohammad Jaber"> |
| :--- |
| [@mo-jaber](https://github.com/mo-jaber) |

## Licence

The software, specifications, schemas, fixtures, examples and documentation use the Apache License 2.0. Third-party components retain their [own terms and notices](docs/contribute/licence.md).
