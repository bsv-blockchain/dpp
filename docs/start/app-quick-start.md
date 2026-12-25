# Make a passport for a bag on your computer

You’ll make a record for a fictional **Harbour weekend satchel** and see what a customer would read. You can stop after viewing it. Nothing in the first two steps publishes a transaction, registers a business or costs a network fee.

Use a terminal in the folder where you want the new `my-dpp` directory. You need Node.js 22 or later, npm and internet access to download dependencies. The [starter](../packages/create-dpp-app.md) includes a development wallet and a service that finds your drafts. No Docker or funds are required.

## Create and test the app

```sh
npm create @bsv/dpp-app@0.1.0-beta.10 my-dpp
cd my-dpp
npm test
```

The tests exercise the passport lifecycle locally using a development wallet. The first run downloads three GS1 reference files and a MongoDB test binary.

## Issue and view a local passport

```sh
npm run dev
```

1. Open the **Local** address printed in your terminal. Check that the app says **Draft mode**. If port 3000 is busy, see [how to change the port](../packages/create-dpp-app.md#create-and-check-offline).
2. Choose **Brands**, **Sample brand** and **Issue a passport**. Select **General** (`general@2`) and **Load example**. Find the satchel’s care instructions and change a sentence.
3. Select **Review**. Check the public details and links, tick the confirmation box and select **Issue draft passport**.
4. Choose **View public passport**. Find the maker, serial number and the sentence you changed. “Public” here describes the customer’s view. The draft is still on your computer.
5. Open **View checks**, then **Show every check**. A signature may pass while blockchain publication is unknown. [See what the app checked](../learn/evidence-and-freshness.md#the-four-answers) and [what happens behind the scenes](architecture.md#follow-one-product).

**You can finish here.** Stop the server with `Ctrl+C`. With the default in-memory store your drafts disappear when the API stops. Keep the generated project and its private `.env` file. [Follow a change of hands](follow-a-product.md) without registering or spending anything.

## Go live on testnet

This optional step contacts another service. The generated `.env` selects testnet. Check `NETWORK=test`, the testnet index address and the [current registration rules](../deployment.md#registration-and-operator-keys) first. A missing `NETWORK` setting can select mainnet. Use fictional data and test coins only.

Registration shares your publisher key with the index. Publishing later can make product data public and spend test coins. If you change index, [check when the wallet pays](../packages/build-an-application.md#when-the-index-refuses-a-state). Some indexes can refuse a record after the wallet has sent the transaction.

Stop the server with `Ctrl+C` and run this in the generated project.

```sh
npm run go-live
```

The app opens its wallet, signs a publisher registration request and collects its tokens from the hosted testnet index. Registration is open. On the first run with an empty wallet, send testnet BSV to the **funding address** the command prints. You can obtain test coins from the [BSV testnet faucet](https://bsvfaucet.com/).

Use the payment transaction ID in the printed `npm run wallet fund` command, keeping the address and both derivation values from that payment. Run `npm run go-live` again. When the wallet has at least 500 satoshis and the index admits its publisher key, the app enables live publishing.

Restart `npm run dev` and issue another sample with a new serial. Open its public page to inspect the testnet transaction and its verification results. For mainnet or an existing beta.1 app, use the [starter network guide](../packages/create-dpp-app.md#run-on-testnet-or-mainnet).
