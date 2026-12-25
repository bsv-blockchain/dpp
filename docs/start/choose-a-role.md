# Choose a role

To build an app using the packages, [create a passport](app-quick-start.md). If you are implementing the standard yourself, choose the part you want to build. Each part is called a role. An app can fill more than one role.

## Before choosing

| Input | Source |
|---|---|
| Component you are building | Your application or service design |
| Implementation route | Your team's choice: reference packages or your own code |
| Package publication status | The selected package guide |

## Match the component to a role

A maker uses a writer to create a passport. A workshop uses an attestation issuer to add its own signed repair statement. Each role has its own tests.

| Role | What it does | With the packages | In your own code |
|---|---|---|---|
| Passport reader | Checks a passport's history | [Read a passport](../packages/dpp-protocol.md#read-a-passport) | [Passport reader](../implement/roles/passport-reader.md) |
| Attestation verifier | Checks a signed claim and its anchor | [Gather a passport's evidence](../packages/dpp-protocol.md#gather-a-passports-evidence) | [Attestation verifier](../implement/roles/attestation-verifier.md) |
| Passport writer | Writes each new state of a passport | [Issue and update a passport](../packages/build-an-application.md#write-a-passport) | [Passport writer](../implement/roles/passport-writer.md) |
| Attestation issuer | Signs a claim about a product, such as a repair | [Sign a claim](../operate/publish-with-the-writer.md#sign-and-anchor-a-lifecycle-claim) | [Attestation issuer](../implement/roles/attestation-issuer.md) |
| Registry | Validates and stores signed claims | [Run the developer preview](../operate/README.md#local-registry-demo) with Docker Compose. It uses the published libraries and runs as a separate service. | [Registry](../implement/roles/registry.md) |
| Index (the overlay role) | Admits passport states and answers lookups | [Run the index with Compose](../operate/README.md). The preset pulls the published image. Direct embedding is an [advanced alternative](../packages/dpp-overlay.md) | [Overlay](../implement/roles/overlay.md) |

## Choose the build order

1. Select the component in the table and follow the column for your implementation route.
2. For an independent implementation, build the reader first. The other roles use the reader's rules to check the records they create or receive.

Writing your own code? [Start an independent implementation](../implement/README.md#pick-your-role) gives the build order, what you may reuse and the fixtures for each role. The [role definitions](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/conformance.md) (section 2) and the [baseline](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/baseline-native-2.json) hold each role's obligations and tests.
