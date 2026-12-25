# Build or integrate

If you’re starting from scratch, [make a passport for a bag](app-quick-start.md). If you already have an app, [read a passport in your app](../packages/build-an-application.md#1-read-a-passport). You can try either without paying a fee. [See what happens when the item changes hands](follow-a-product.md).

The exercise below checks a test battery using the project’s source code. To decide what you’ll need for a complete service, [plan for one product](plan-your-platform.md) and [choose packages and services](choose-components-and-services.md).

## Before you start

| Route | Requirements and source |
|---|---|
| Local exercise | Node.js 22 or later, npm and git; internet access to download and build the [source checkout](../quick-start.md#get-the-code). Keep the exact revision and lockfile. The fixture runs offline after the build |
| Further integration | Use the runtime and exact release identified by your chosen task |
| Optional live writes | Authorised signing, a funded BRC-100 wallet and an index that admits your publisher key and grants submission/proof access. Arrange these through the [application guide](../packages/build-an-application.md) before spending funds |

## Run the first integration check

1. Complete [Get the code](../quick-start.md#get-the-code), including `npm ci` and `npm run build`.
2. From the checkout root, run:

```sh
node examples/verify-passport.mjs --fixture --version=2 --report
```

3. Check the result. It verifies a five-state version 2 passport and its refusal cases, then prints a report. Success has no `FAIL:` or `FAILS:` lines and exits with status 0. The transactions are not on chain, so inclusion is pending or `unknown`.
4. Stop if a check fails. Confirm Node 22 or later and a completed build if the command fails before printing checks. Investigate an unexpected failure before continuing.

This exercise uses battery pack `V2-0001`. [Compare its first two entries](architecture.md#how-two-versions-stay-connected) to see why the links pass even though publication is unknown. You need no wallet, service token or blockchain transaction.

To try signing a separate statement, [sign a native claim](../quick-start.md#sign-a-claim). For a repair in the generated app, [follow the EPCIS example](../packages/add-a-claim.md#follow-a-repair). The formats use [different signature results](../learn/evidence-and-freshness.md#which-signature-result-should-i-read).

## Choose the next feature

| Task | Guide | What completing it establishes |
|---|---|---|
| Create a new application | [Application skeleton](../packages/build-an-application.md#start-with-an-application-skeleton) | An editable app with an offline lifecycle exercise and a guide to its live deployment |
| Check a passport and understand its evidence | [Quick start](../quick-start.md) | You can run the reader and explain the checks; missing evidence remains unknown |
| Add a reader to your application | [Protocol library](../packages/dpp-protocol.md) and [evidence reports](../learn/evidence-and-freshness.md) | Your application can acquire evidence and present verification results |
| Issue or update passports | [Build an application](../packages/build-an-application.md) | A controlled write workflow with its required signing, custody, index access and retained evidence |
| Add a lifecycle claim | [Add a claim](../packages/add-a-claim.md) | A supported signed claim, with validation, storage and anchoring as selected |
| Choose and validate product data | [Product profiles](../profiles/README.md) | Data checked against the selected profile, separately from transaction verification |
| Connect another format or system | [Interoperability](../interoperability/README.md) | The selected exchange or resolution feature, within its documented support |

For another language or implementation, use the [independent implementation route](../implement/README.md). For a working integration moving towards release, continue to [prepare for production](../operate/production-readiness.md).
