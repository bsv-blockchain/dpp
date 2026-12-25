# Choose a role

A customer scanning a label needs a **reader** to check the history. If the customer also wants to check a [workshop’s signed repair](../packages/add-a-claim.md#follow-a-repair), the app needs a **verifier** for that statement. Each job is called a role. One app can perform several roles.

## Before choosing

| Input | Source |
|---|---|
| Component you are building | Your application or service design |
| Implementation route | Your team's choice: reference packages or your own code |
| Package publication status | The selected package guide |

## Match the component to a role

The fixed attestation role names refer to claims. Start with the reader; claim each role separately when one program fills several roles.

| Role | What it does | With the packages | In your own code |
|---|---|---|---|
| Passport reader | Checks a passport's history | [Build an application](../packages/build-an-application.md#1-read-a-passport), step 1 | [Passport reader](../implement/roles/passport-reader.md) |
| Attestation verifier | Checks a signed claim and its anchor | [Gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence) | [Attestation verifier](../implement/roles/attestation-verifier.md) |
| Passport writer | Writes each new state of a passport | [Build an application](../packages/build-an-application.md#3-write-a-passport), step 3 | [Passport writer](../implement/roles/passport-writer.md) |
| Attestation issuer | Signs a claim about a product, such as a repair | [Build an application](../packages/build-an-application.md#4-sign-and-anchor-a-lifecycle-claim), step 4 | [Attestation issuer](../implement/roles/attestation-issuer.md) |
| Registry | Validates and stores signed claims | [Run the developer preview](../operate/README.md#local-registry-demo) with Docker Compose. It uses the published libraries and runs as a separate service. | [Registry](../implement/roles/registry.md) |
| Index (the overlay role) | Admits passport states and answers lookups | [Run the index with Compose](../operate/README.md). The preset pulls the published image. Direct embedding is an [advanced alternative](../packages/dpp-overlay.md) | [Overlay](../implement/roles/overlay.md) |

## Choose the build order

1. Select the component in the table and follow the column for your implementation route.
2. Build the reader first on either route: every other role checks what it makes or receives with the reader's rules.

Writing your own code? [Start an independent implementation](../implement/README.md#pick-your-role) gives the build order, what you may reuse and the fixtures for each role. The [role definitions](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/conformance.md) (section 2) and the [baseline](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/baseline-native-2.json) hold each role's obligations and tests.
