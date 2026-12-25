# What is a digital product passport?

Imagine you’re buying a second-hand cycling jersey. You want to know what it’s made of, where it came from and whether anyone has repaired it. You scan the QR code on its label with your phone.

The page that opens shows the jersey’s details and history. That record is its **digital product passport**, or **DPP**.

**[See the cycling jersey’s history](https://dpp.bsvblockchain.tech/example/textiles?item=jersey)**. Find the repair, then look for the next change of hands. This is a fictional example. You can open it in a browser without signing in, installing software or paying anything.

A repair entry tells you someone recorded a repair. An empty history can also mean nobody recorded the work.

## Why use a blockchain if the QR code opens the page?

The QR code helps you find the page. The seller can change a listing at any time. How would you know whether a repair record was already there before the sale?

Suppose a workshop signed a record of the repair in March. Its software calculated a number from the signed record and saved the number on the BSV blockchain, a public record kept by many computers. In June, a buyer’s app can calculate that number again and check it against the March entry. Changing “inspection” to “repair” would change the number.

With the original signed record and evidence that its number appeared on the blockchain in March, you can tell the record existed by then. You still need to decide whether you trust the workshop. If the entry only says “repair”, ask what was fixed.

The jersey example illustrates the story. [See how a reader checks a published record](#try-the-hosted-demonstration) or [decide whether the extra check is useful for your business](start/what-the-ledger-adds.md).

## Start here

| What would you like to do? | Where to start |
|---|---|
| I sell products. What would my customers see? | [Try one product on paper](start/plan-your-platform.md). Choose what to show, who supplies it and what stays private. |
| I want to understand how the parts fit together. | [Follow one item from the maker to a recycler](start/follow-a-product.md). See why changing the product details and recording a repair work differently. |
| I want to build my first app. | [Make a passport for a bag on your computer](start/app-quick-start.md). Look at the customer’s view before publishing anything. |
| I have an app already. | [Read a passport in your app](packages/build-an-application.md#1-read-a-passport) or [add a signed repair record](packages/add-a-claim.md). |
| I need to run a service. | [Decide what to run and what to get from a provider](operate/overview.md). Check costs, access and recovery. |
| I’m implementing the standard. | [Choose the rules and examples to test against](implement/README.md). |
| I’m using an AI agent. | [Give the agent a read-only task](start/for-agents.md) and check its evidence. |

## Before you start

Reading the examples requires a browser. To run the example app you’ll need a computer with Node.js 22 or later and npm. The app starts with draft records. Without a database these disappear when you stop it.

Publishing is a separate decision. A test network lets you practise with test coins. On the live network, the business or its provider pays fees. Treat public entries on either network as permanent. Keep names, receipts and confidential files out of public fields.

## Try the hosted demonstration

[Open the checks for the Hearth 10 battery](https://dpp.bsvblockchain.tech/verify?link=https%3A%2F%2Fdpp.bsvb.net%2F01%2F09522156492290%2F21%2F792B7797E3D8&network=main). This sample has a published history. Look for an installation or software update. Compare the check for the signature with the check for publication. If the app lacks evidence, it may show **unknown**. [Find out what each result means](learn/evidence-and-freshness.md).

The [hosted demonstration](deployment.md) uses fictional products. Browsing its open examples publishes nothing. Creating a brand and publishing from a signed-in account can send real transactions to the live network when enabled.

## How it works

A maker can change the care instructions without losing the earlier entry. A workshop can record its own work without changing the maker’s entry. A reader can check both. [See how the two records fit together](start/architecture.md).

## Which service do I need?

The example app includes what you need for a first draft. For a live app, an **index** finds a product’s records, a **registry** keeps signed statements and a **validator** checks product data against your chosen rules. [Choose packages and services](start/choose-components-and-services.md) or [run a service](operate/README.md#choose-services).

## What it does not claim

A signature lets software check that a particular key signed a record. A buyer still needs a reason to associate that key with the workshop, trust its work and believe the label belongs to the item in front of them.

The standard makes no claim of conformity with the EU Batteries Regulation (EU) 2023/1542 or the Ecodesign for Sustainable Products Regulation (EU) 2024/1781. The battery and textile guides name these regulations. Neither mapping has been assessed. [Check your product’s data and evidence needs](profiles/reviewing-readiness.md).

## Words you will meet

A **state** is one version of the passport. A **claim** or **attestation** is a signed statement about a product. A public reference to the signed statement is called an **anchor**. [Look up other words](start/glossary.md) as you meet them.

## Where things stand

The standard is a working draft before version 1.0. The reference packages are betas under the Apache 2.0 licence. [Check what is available](start/status.md), [match package and service versions](reference/release-sets.md#compatibility-matrix) or [upgrade an existing app](migration.md).

## Explore the standard

[Build or integrate](start/build-and-integrate.md) · [Product data](profiles/README.md) · [Other standards](interoperability/README.md) · [Technical reference](reference/README.md)

## Everything else

[All tasks](start/choose-your-path.md) · [Changelog](changelog.md) · [Contribute](contribute/README.md) · [Source repository](https://github.com/bsv-blockchain/dpp) · [Documentation history](https://github.com/bsv-blockchain/dpp/commits/main/docs)
