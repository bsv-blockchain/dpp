# Deploy and operate

Operators can use this page to plan service ownership, provider access, deployment and recovery. You can operate one standard role without operating every role.

## Deployment inputs

| Input | Obtain from |
|---|---|
| Intended operations and service owners | Your application's operating plan; [choose packages and services](../start/choose-components-and-services.md) explains the choices. |
| Service URLs, network, trusted keys and access settings | Each service's operator; the [hosted reference](../deployment.md) lists existing endpoints and restrictions. |
| Package or source selection | Exact installed versions, publication receipt or checkout revision in [release sets](../reference/release-sets.md). |
| Deployment evidence | The service's capability document and the provider's operating commitments. |

Public read access does not imply submission, callback or export access.

## Record services and access

1. Assign each required responsibility. One organisation may supply several.

| Service | Minimum responsibility |
|---|---|
| DPP Index | Admit records under its policy, answer lookups, retain evidence and protect write routes. |
| DPP Validator | Check product documents against profile rules when the application delegates those checks. |
| Wallet and broadcaster | Hold signing keys and funds, construct and send transactions, and arrange later proof delivery. |
| DPP Registry | Validate and retain signed claims, serve the original bytes and export evidence. |
| Header source | Supply block headers for checking merkle paths, with credentials and quota suited to the workload. |

2. Record the selected version at each boundary.

| Boundary | Record |
|---|---|
| Source | Checkout revision and release set. A feature on `main` may be unreleased. |
| Published | Exact package versions and publication evidence. |
| Deployed | Service URL, reported version, enabled features and access. Publication does not establish a hosted upgrade. |

3. Confirm ownership, access and recovery duties with each provider. Stop before deployment if a required owner, trusted key or credential is unresolved.
4. Follow the relevant guide below and retain its completion evidence.

| Task | Guide | Check before moving on |
|---|---|---|
| Run a new reference index | [Run the index with Docker Compose](README.md#choose-services) | Network, admitted keys, trusted policy, tokens, persistent storage and evidence checking |
| Make live writes and proof delivery reliable | [Wallet, broadcast and proofs](wallet-broadcast-proofs.md) | Funding, operation recovery and responsibility for sending later proofs to every relevant index |
| Exchange records with another index | [Federation](federation.md) | Direction of synchronisation, compatible admission, record agreement and operator independence |
| Retain and recover evidence | [Export, import and recovery](export-import-recovery.md) | Complete rather than bounded history, snapshot expiry, trust keys and separate recovery of restricted data and secrets |
| Clear demonstration records issued under a retired profile | [Clear retired-profile demonstration records](retired-profile-records.md) | Backups taken, both listings reviewed, and only reviewed identifiers removed; records on the blockchain stay |
| Run a validator | [Connect the validator](README.md#give-an-application-the-validator) | The application can reach the validator and has any required access token. |
| Supply a registry | Build the [developer preview](README.md#local-registry-demo) from this checkout or [implement the contract](../implement/roles/registry.md) | Check storage, retrieval and disclosure policy. The [persistent preview](README.md#persistent-registry) needs its own MongoDB replica set. Arrange transaction funding and broadcast separately. |
| Prepare a production release | [Production readiness](production-readiness.md) | Evidence for the chosen product and operating model, with owners for outstanding dependencies |

The [Compose preset](README.md#choose-services) runs the `dpp-index` image beside MongoDB and, by default, the validator service. Each image is pinned by digest. The image already contains `@bsv/dpp-overlay`. Direct installation is the [advanced alternative](../packages/dpp-overlay.md) for a custom or embedded index.

Check [known limitations](limitations.md) against the deployed release or source revision; source features may be absent from hosted services.

When upgrading, use the [migration guide](../migration.md) and the evidence for the [selected release](../reference/release-sets.md).
