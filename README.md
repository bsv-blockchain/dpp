<div align="center">

<a href="https://bsvblockchain.com/dpp"><img src="packages/create-dpp-app/template/apps/web/public/icons/dpp-192.png" width="72" height="72" alt="DPP on the BSV blockchain"></a>

# Digital Product Passports on the BSV blockchain

A digital product passport is a record of an item and its history. Scan the label on a second-hand cycling jersey and you could see who made it, when a workshop recorded a repair and when it changed hands.

**[Explore the fictional jersey](https://dpp.bsvblockchain.tech/example/textiles?item=jersey)** · [Check a published battery record](https://dpp.bsvblockchain.tech/verify?link=https%3A%2F%2Fdpp.bsvb.net%2F01%2F09522156492290%2F21%2F792B7797E3D8&network=main) · [Make a passport on your computer](#quick-start)

A buyer can check an earlier signed record even if a seller changes the listing, provided the record and the blockchain evidence are available. [Follow one product from the maker to a recycler](docs/start/follow-a-product.md) to see how that works.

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
    <td align="center"><a href="#verify-a-passport-on-mainnet">Verify on mainnet</a></td>
  </tr>
  <tr>
    <td align="center"><a href="#reference-packages">Packages</a></td>
    <td align="center"><a href="#run-services">Run services</a></td>
    <td align="center"><a href="#1color-preview">1Color preview</a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://dpp.bsvblockchain.tech/docs">Docs</a></td>
    <td align="center"><a href="docs/reference/specifications.md">DPP specs</a></td>
    <td align="center"><a href="#releases">Releases</a></td>
  </tr>
</table>

</div>

## Quick start

The [app starter](docs/packages/create-dpp-app.md) sets up a React app, an API, a development wallet and a local index. You can issue a draft without Docker, a funded wallet or a repository checkout.

In a terminal, go to the folder where you want to create `my-dpp`. These steps were tested with [Node.js 22.23.4](https://nodejs.org/en/download/archive/v22.23.4) and npm 11.19.0.

```sh
npm create @bsv/dpp-app@0.1.0-beta.10 my-dpp
cd my-dpp
npm run dev
```

Open the **Local** URL printed in your terminal. In **Draft mode** the app sends nothing to the blockchain. Without MongoDB, drafts stay in memory until you stop the API.

1. Choose **Issue a passport** → **General** → **Load example**. The form fills with details for a **Harbour weekend satchel**.
2. Select **Review**. Check the public values and links, then tick the confirmation box.
3. Choose **Issue draft passport** → **View public passport**. Look for the maker, serial number and care instructions.
4. Select **View checks** → **Show every check**. An **unknown** result means the reader lacked evidence for that check.

<details>
<summary><strong>Is port 3000 already in use?</strong></summary>

Stop the app with <kbd>Ctrl</kbd> + <kbd>C</kbd>. On macOS or Linux, restart it from `my-dpp` with the API on another free port.

```sh
PORT=3001 API_URL=http://127.0.0.1:3001 npm run dev
```

</details>

[Publish on testnet](docs/start/app-quick-start.md#go-live-on-testnet) · [Add DPP to an existing app](#reference-packages) · [Try the 1Color reader](#1color-preview)

## How it works

[![Open the Hearth 10 sample battery passport. GTIN 09522156492290, serial number 792B7797E3D8.](.github/assets/hearth-passport.png)](https://dpp.bsvb.net/01/09522156492290/21/792B7797E3D8)

**Three transactions settled on mainnet.** Scan the QR code or click the card to trace the Hearth 10 battery from issue through installation and a firmware update. The GTIN identifies the model and the serial number identifies one unit.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/verify-passport.svg#complete">
  <img src=".github/assets/verify-passport.svg" alt="The Hearth 10 passport was issued in block 968,559. The installation and firmware update were recorded in block 968,696. All three transactions settled on the BSV blockchain.">
</picture>

Hearth 10 is a fictional product with a real transaction history. [Verify the signatures, links and block proofs in your browser](https://dpp.bsvblockchain.tech/verify?link=https%3A%2F%2Fdpp.bsvb.net%2F01%2F09522156492290%2F21%2F792B7797E3D8&network=main) or [run the verifier locally](#verify-a-passport-on-mainnet).

- **Issue.** The maker signs the first record and a publisher countersigns it. Public fields go on chain. Restricted owner data stays encrypted off chain, with its hash in the record.
- **Update or transfer.** Each transaction spends the previous passport output. The [passport identifier](docs/identifiers.md) stays the same as the product changes hands.
- **Add independent evidence.** A repairer can [sign a service record](docs/packages/add-a-claim.md) without taking control of the passport. A registry stores the statement and a separate blockchain transaction records its fingerprint.
- **Verify.** An index supplies records and proofs. With [saved evidence](spec/portable-evidence.md), another app can repeat the checks after the original service closes.

A signature identifies the signing key. Product authenticity, the issuer’s authority and whether the reader has the latest record each need [separate evidence](docs/learn/evidence-and-freshness.md). Passing an industry profile check alone cannot establish legal compliance.

### Fully custodial wallet

The [app starter](docs/learn/custody.md#what-the-starter-gives-each-party) manages all signing and spending keys. The operator funds transactions, so customers can receive a passport without installing a wallet, buying coins or managing private keys.

When the holder offers a passport and the recipient accepts, the operator [records the acceptance and signs the transfer](docs/learn/custody.md#how-a-managed-transfer-works). The recipient can verify the result independently and relies on the operator to sign the next update or transfer.

[Follow a repair and resale in the Yellow Jersey simulation](https://dpp.bsvblockchain.tech/example/textiles?item=jersey) · [Compare custody options](docs/learn/custody.md#choose-an-arrangement)

## Reference packages

The starter already installs the four runtime packages. For an existing Node.js application, [install only the libraries you use](docs/packages/README.md#install-from-npm) and keep the lockfile.

| Package | Use it to |
| --- | --- |
| [`@bsv/create-dpp-app`](docs/packages/create-dpp-app.md) | Generate an editable web app and API with local sample data. |
| [`@bsv/dpp-protocol`](packages/dpp-protocol/README.md) | Issue, update, transfer and retire passports. Verify histories, claims and evidence. |
| [`@bsv/dpp-profiles`](packages/dpp-profiles/README.md) | Define and validate product fields for [general, battery and textile passports](docs/profiles/README.md). |
| [`@bsv/dpp-credentials`](packages/dpp-credentials/README.md) | Import EPCIS events, resolve [`did:bsv` issuers](docs/learn/dids.md) and check supported W3C credentials. |
| [`@bsv/dpp-overlay`](packages/dpp-overlay/README.md) | Embed an index or build a custom host. HTTP clients can skip this package. |

[Read and write passports](docs/packages/build-an-application.md) · [Connect GS1 Digital Link, EPCIS and credentials](docs/interoperability/README.md) · [Browse supported APIs](docs/packages/support-table.md)

## Run services

Connect to a provider or use the [Docker Compose guide](docs/operate/README.md#choose-services) to run your own services. The default preset starts the index, MongoDB and the validator. Each image includes its dependencies.

Use the [operator preset](deploy/README.md) and [image digests](docs/reference/release-sets.md#compatibility-matrix) for `dpp-release-2026-12-6` together. You can also [build from source](docs/operate/README.md#build-from-source).

| Service | What it does | Compose name |
| --- | --- | --- |
| [DPP Index](deploy/README.md) | Finds passport records and claim anchors, serves proofs and synchronises with peers. | `overlay` |
| [DPP Validator](docs/operate/README.md#give-an-application-the-validator) | Checks a product document against the selected profile’s rules. | `validator` |
| [DPP Registry](docs/operate/README.md#local-registry-demo) | Stores signed claims and exports evidence for offline checks. Available as a developer preview. | `registry` |

For live writes, the wallet broadcasts transactions and the index accepts records from approved publishers. Review [wallet setup](docs/operate/wallet-broadcast-proofs.md), [hosted services](docs/deployment.md) and [production readiness](docs/operate/production-readiness.md) before deploying.

## 1Color preview

**One passport, one 1Color token.** In the [1Color preview](packages/dpp-protocol/oneColor/README.md), the issuer creates a single BRC-162 token for a product. Each update carries that same unit forward. At retirement, the final transaction consumes the token and leaves a signed receipt.

**From managed custody to a personal wallet.** In the [BIKE-09 example](packages/dpp-protocol/oneColor/README.md#verify-managed-custody-and-exit), a custodian holds the token’s spending key. The customer authorises a transfer to their own wallet and signs the next update themselves. The token and passport history stay intact.

**Try it in the starter.** You can explore saved histories without a wallet. This read-only preview is off by default and unavailable in production. New passports still use [record version 2](GOVERNANCE.md#production-passport-records).

1. [Build and verify the sample histories](examples/one-color/ecosystem/README.md#build-and-retain-two-checkpoints). Keep the files outside the web root.
2. [Enable the preview](docs/packages/create-dpp-app.md#optional-1color-preview) with `transfer.json` or `retired.json` and restart the development API.
3. Choose **Explore 1Color sample passports** on the verification form. Open the bicycle history, copy an earlier record ID and look it up to see that step. Choose **Save offline report** to keep a copy.

The 1Color examples use synthetic proofs to demonstrate the token lifecycle. The published Hearth 10 passport uses record version 2.

**Test the reader from source.** The `@bsv/dpp-protocol/one-color` export is available only in the local preview. After [building the repository](#verify-a-passport-on-mainnet), run `npm run check:1color -w @bsv/dpp-protocol` to build the preview, install it in a temporary project and check the example histories.

[Run the reader examples](packages/dpp-protocol/oneColor/README.md#run-the-examples) · [Try the wallet](examples/one-color/wallet/README.md) · [Compare implementations](conformance/one-color/README.md)

## Releases

**The standard is a working draft.** The packages are experimental betas and may introduce breaking changes. Independent interoperability and migration between providers still need to be demonstrated. See [project status](docs/start/status.md) and the [version 1.0 criteria](GOVERNANCE.md#declaring-version-10).

**Published on npm.** [Beta.17](docs/reference/publication-history/beta-17-publication.md) adds product catalogues, network checks and opt-in W3C passport credentials. Starter `0.1.0-beta.10` pins the four [runtime packages](docs/packages/README.md#install-from-npm) in `dpp-release-2026-12-6`. New passports use record version 2. Readers also support version 1.

**Upgrading an existing app.** Follow the [migration guide](docs/migration.md#upgrade-to-the-current-beta) to update the dependencies and lockfile. Keep existing signed credentials and their status evidence.

The [passport exchange example](examples/passport-exchange/README.md) shows how to issue and revoke a W3C credential and test [experimental UNTP 0.8.0 exchange](docs/interoperability/README.md#experimental-passport-exchange) for the same synthetic product.

[Release guide](docs/releases.md) · [Changelog](CHANGELOG.md) · [Upgrade guide](docs/migration.md) · [Release history](docs/reference/release-history.md)

<details>
<summary><strong>Upgrading from an earlier beta?</strong></summary>

- Replace `@bsv/dpp-core` with [`@bsv/dpp-protocol`](docs/migration.md#rename-dpp-core-to-dpp-protocol) in imports and schema paths.
- Use the [Compose preset](deploy/README.md) to run a new index. The [index starter](docs/packages/create-dpp-index.md) is retired.
- The [index image](docs/migration.md#move-to-the-december-set) is now `dpp-index`. The npm package remains `@bsv/dpp-overlay` and the Compose service remains `overlay`.

</details>

## Verify a passport on mainnet

Check the [Hearth 10 passport](#how-it-works) directly from its full identifier. This read-only command fetches the transactions and checks their Merkle proofs against public block headers. You need internet access and Node.js, with no wallet or funds required. Run these commands outside the app you generated.

```sh
git clone https://github.com/bsv-blockchain/dpp.git
cd dpp
npm ci
npm run build
node examples/verify-passport.mjs https://dpp.bsvb.net/01/09522156492290/21/792B7797E3D8 --report
```

The three published records follow `ISSUE → UPDATE → UPDATE`. A successful check prints both lines below.

```text
The chain as a whole is valid.
Inclusion across the chain: verified.
```

If the header service is unavailable, retry the check later. The verifier needs a matching public header to confirm each proof.

<details>
<summary><strong>Run the examples offline</strong></summary>

Run these from the same checkout after the build. The local fixture tests signatures and links across five synthetic records without contacting a network.

```sh
# Verify the local test history
node examples/verify-passport.mjs --fixture --version=2 --report

# Issue, update, transfer and retire a passport
node examples/lifecycle-v2.mjs

# Check a signed claim against its blockchain anchor
node examples/verify-attestation-anchor.mjs

# Try the writer and index without broadcasting
node examples/write-passport-v2.mjs --dry-run
```

See the [source checkout exercises](docs/quick-start.md) for live reads and the other [examples](examples/).

</details>

## Implement the standard

Start with the [implementer guide](docs/implement/README.md) to build a reader, writer or service in your own language. Independent implementations follow the specification and run the shared fixtures without importing, copying or calling the reference DPP code.

[Specifications](docs/reference/specifications.md) · [API contracts](contracts/) · [Test fixtures](fixtures/README.md) · [Conformance evidence](docs/reference/conformance.md)

## Contributing

Read the [contribution guide](docs/contribute/README.md) and [governance process](GOVERNANCE.md). Describe the behaviour you want to change and how to reproduce it. For a format change, include fixtures for both valid and invalid inputs.

After [building the repository](#verify-a-passport-on-mainnet), run the workspace, conformance and documentation checks.

```sh
npm run typecheck
npm test
```

The [registry tests](services/dpp-registry/CONTRIBUTING.md) run separately. Report suspected vulnerabilities privately through the [security policy](SECURITY.md).

## Maintainers

| [<img src="https://github.com/mo-jaber.png?size=112" width="56" height="56" alt="Mohammad Jaber">](https://github.com/mo-jaber) |
| :--- |
| [@mo-jaber](https://github.com/mo-jaber) |

## Licence

The software, specifications, schemas, fixtures, examples and documentation use the [Apache License 2.0](LICENSE). Third-party components retain their [own terms and notices](docs/contribute/licence.md).
