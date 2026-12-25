# Build an application with the packages

Start by [reading a published battery passport](#1-read-a-passport) in JavaScript. You need Node.js, the packages below and internet access. You can stop after checking the result. Reading requires no wallet, funding or Docker. To work offline after setup, [check the test battery](../quick-start.md#check-the-test-passports-offline).

To add a workshop’s record, [choose a claim format](add-a-claim.md#choose-the-format-before-signing). To publish the maker’s own records, agree on the network, fees and permissions with a provider or run your own index. The writing exercise later on this page uses a funded wallet and can spend real money.

For a new app, [make a passport for a bag on your computer](../start/app-quick-start.md). For a full service, [plan for one product](../start/plan-your-platform.md) and [decide which parts to run yourself](../start/choose-components-and-services.md).

## Before you start

Choose a route before gathering inputs. Docker, index secrets and index header settings apply only to operating the reference index. Public hosted reads grant no write permissions.

| Route | Additional inputs and source |
|---|---|
| Read the example in step 1 | Node.js 22 or later, installed packages and access to the public index and block headers |
| Offline dry run | The runtime and built checkout below; no wallet, funds or network |
| Generated application | A new project directory and network access for npm dependencies; run commands inside the generated project |
| Own reference index | Docker, the header-source key and secrets listed below |
| Provider index | Obtain its network, admitted publisher keys, submission/callback access and proof-delivery responsibilities from the provider |
| Live writing | The funded wallet and unused identifier below; validate the payload before issuing |

| You need | Why | How to get it or check it |
|---|---|---|
| Node 22 or later | Everything here is ECMAScript modules | `node --version` prints `v22` or higher |
| A built checkout of the selected source revision | Builds your index and runs the examples | Follow [Get the code](../quick-start.md#get-the-code), and record the revision printed by `git rev-parse HEAD`. Run repository commands from that directory; [source access](README.md#source-access) distinguishes it from npm archives |
| Docker with Compose | Runs your index and its database | `docker compose version` |
| A wallet that answers the BRC-100 interface, unlocked on this machine and funded | Signs and sends every state | "Fund the wallet", below |
| A WhatsOnChain API key | Your index's source of block headers. Anonymous access allows only a few requests a second | From WhatsOnChain. It goes in your index's settings in step 2 |
| A passport identifier under GS1 prefix 952, on a host you control | It is written into every state and cannot change afterwards | "Make an identifier", below |
| Two secrets for your index, a submit token and a callback token | The index refuses writes and proofs without them | Generated in step 2 |

Repository examples use the packages the checkout links. For your own application, install these exact versions from npm. Pinning leaves upgrades to you:

```sh
npm install --save-exact @bsv/dpp-protocol@0.3.0-beta.14 @bsv/dpp-profiles@0.3.0-beta.14 @bsv/sdk@4.1.2
```

To test unreleased source instead, [pack and install local archives](README.md#test-unreleased-source).

Validate the payload against its declared profile with the [profile checker](dpp-profiles.md#check-a-payload-against-its-profile); signatures and linkage do not validate product data. Keep the journal and evidence from steps 3 and 5. The packages do not supply your full application, permissions or background scheduler.

### Fund the wallet

**Reading only?** [Skip to step 1](#1-read-a-passport). Funding and choosing a new identifier are for the writing exercise.

Use a [supported wallet](../operate/wallet-broadcast-proofs.md#choose-a-wallet) and its receive flow to fund it before a live run.

| Cost or network | Value and limit |
|---|---|
| Funding | At least 1,000 satoshis, allowing for different fee rates or change handling so the run does not stop halfway |
| Live write | A real, permanent BSV mainnet transaction with a miner fee, as the example's first line warns |
| Example cost | Two states of about one kilobyte each cost a little over 200 satoshis at the `@bsv/wallet-toolbox` default of 100 satoshis per kilobyte |
| Current output | One satoshi stays in the passport's current output |
| Network choice | Use a wallet and index on the same network. The generated app can register with the [hosted testnet index](../deployment.md#registration-and-operator-keys) |
| Untested rehearsal | A test-network wallet and index with `NETWORK=test` should run without real money; the example has not been run that way |

### Make an identifier

A passport identifier has the form `https://<host>/01/<GTIN>/21/<serial>` ([identifiers](../identifiers.md) explains each part). Until you hold your own GTINs, use the GS1 demonstration prefix 952, which GS1 never licenses, on a host you control. Replace `passports.example.com` with your host and `DEMO0001` with an unused serial:

```sh
node --input-type=module <<'JS'
import { buildGs1DigitalLink, gs1CheckDigit } from '@bsv/dpp-profiles'
const data = '0952' + '123456789' // 0, the prefix 952, then a nine-digit item reference of your choosing
console.log(buildGs1DigitalLink('passports.example.com', data + gs1CheckDigit(data), 'DEMO0001'))
JS
```

It prints `https://passports.example.com/01/09521234567899/21/DEMO0001`. Never use a GTIN you did not allocate yourself: a state published under someone else's cannot be withdrawn. On a live run the example refuses any identifier outside prefix 952.

## Start with an application skeleton

`@bsv/create-dpp-app` creates an editable application with React and Vite, an Express API, MongoDB configuration, Better Auth, passport workflows and an offline lifecycle exercise ([create an application](create-dpp-app.md)). Use the generated README through deployment, then this guide to customise the writer or integrate libraries into existing code.

1. Create an application from the published starter:

```sh
npm create @bsv/dpp-app@0.1.0-beta.10 my-app
```

The command installs the generated application's dependencies from npm.

2. Enter the generated project, test its offline lifecycle, then start development:

```sh
cd my-app
npm test
npm run dev
```

Complete the offline exercise before proceeding to live deployment in the generated README.

To test unreleased source instead, run these commands from the DPP repository root with a new app directory:

```sh
npm ci
npm run build
npm run starter:check -- --directory ../my-app
```

The source check installs the packed generator, creates the app at the chosen directory, installs local runtime archives, then builds, typechecks and tests it. The source starter pins `dpp-release-2026-12-6`, including `@bsv/dpp-protocol`; keep those versions together. Local archives test unreleased source independently of the public npm command.

The generated application also writes and reads product documents under `eu-battery@2`, `eu-textile@2` and a bound profile of your own, with the document split into a public and a restricted part ([product documents under a binding](create-dpp-app.md#product-documents-under-a-binding)).

It also imports EPCIS 2.0 documents, pulls events from a source you configure and exports what it received, byte for byte ([EPCIS exchange](create-dpp-app.md#epcis-exchange)). It does this by calling `@bsv/dpp-credentials/epcis-exchange` and supplies only the storage, the routes and the pages. Keep that boundary when you build on it:

It chooses its validation engine by setting: with no `VALIDATOR_URL` the engines run in the API's process, and with one a validator service is asked through `@bsv/dpp-profiles/validator-client` ([the validation engine](create-dpp-app.md#the-validation-engine)). A service that does not answer blocks a write under a bound profile exactly as missing libraries do, and never reads as a pass.

It can be moved. Its `export` command writes the whole application as one signed `dpp-evidence-package@1`, and its `restore` command verifies such a package against what the new deployment trusts before it writes anything ([export and restore](create-dpp-app.md#export-and-restore)). Both call `exportProfileBundle`, `exportEpcisRecovery` and their counterparts and add only the application's own records. Neither is a passport operation: a restore writes no state, and continuing to write needs the keys, which no package carries.

| Rule | Why |
|---|---|
| Call the module for import, pull, export and recovery | A second implementation drifts from the first, and from the records the contract describes |
| Hand the EPCIS routes the exchange and the sign-in check, and nothing else | An import or a pull then cannot reach the wallet, the writer or the index. The starter's tests fail if the code those routes are built from can |
| Show an event as supplied data | A valid document passed a check of its format. It is not signed, and it is not evidence of the passport |
| Keep a source's credential on the server | It never belongs in the database, an answer, a log line or the browser |

The application's first `npm test` fetches the three pinned GS1 files and a MongoDB test binary once, for the EPCIS tests. The passport lifecycle exercise itself needs no network.

For deployment, connect a compatible index or [run your own](../operate/README.md) from the repository's Compose preset. The app's Compose file starts its database. Before deployment, complete the generated guide and [production checks](../operate/production-readiness.md).

## What you are building

| Part | What it does | Needed |
|---|---|---|
| Reader | Rebuilds a passport's history from an index and verifies it | Always |
| Writer | Issues a passport and writes each later state | To publish passports |
| Index | Admits states and answers lookups | An admitting index with agreed access for writes; a compatible source for live reads |
| Wallet | Holds the keys, signs, funds and broadcasts | For writing and anchoring |
| Journal | Your record of every operation, so a retry continues instead of repeating | For writing |
| Claim issuer, registry and anchoring service | Sign a claim, retain it and publish a separate anchor; these roles can be supplied together or separately | Only for the selected claim workflow |

[Words you will meet](../README.md#words-you-will-meet) defines the core terms; this page defines the rest as they appear. You write record version 2 under `managed-custody@2`, the custody profile the November release selects; the October set selects `managed-custody@1`. Version 1 lineages still verify ([custody](../learn/custody.md) explains the difference).

## 1. Read a passport

Save this as `read-passport.mjs` in the project where you installed the packages or in the built checkout root. Run `node read-passport.mjs`. With no settings it reads a version 2 demonstration passport under the prefix 952 from the [hosted reference](../deployment.md#the-hosted-reference), which serves lookups to anyone. Later it checks what you write.

```js
import { Beef, WhatsOnChain } from '@bsv/sdk'
import { chainFromBeef, verifyPassportEvidence } from '@bsv/dpp-protocol'

// Ask the header source one question at a time, a little apart, and keep each
// answer for the run: WhatsOnChain answers only a few requests a second.
function pacedTracker(inner, gapMs = 400) {
  const answers = new Map()
  let queue = Promise.resolve()
  const ask = (key, question) => {
    if (!answers.has(key)) {
      const answer = queue.then(() => new Promise((wait) => setTimeout(wait, gapMs))).then(question)
      queue = answer.catch(() => {})
      answers.set(key, answer.catch((error) => { answers.delete(key); throw error }))
    }
    return answers.get(key)
  }
  return {
    isValidRootForHeight: (root, height) => ask(`${height}:${root}`, () => inner.isValidRootForHeight(root, height)),
    currentHeight: () => ask('height', () => inner.currentHeight()),
  }
}

// Which index to ask, and about which passport. Section 3 sets both to read your own back.
const index = process.env.INDEX_URL ?? 'https://dpp-overlay.bsvb.net'
const passportId = process.env.PASSPORT_ID ?? 'https://dpp.bsvb.net/01/09522156492290/21/792B7797E3D8'

const { publisherPolicy } = await (await fetch(`${index}/capabilities`)).json()
const response = await fetch(`${index}/lookup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ service: 'ls_dpp', query: { passportId } }),
})
const { outputs } = await response.json()
if (outputs.length === 0) throw new Error(`the index holds nothing for ${passportId}`)
const merged = Beef.fromBinary(outputs[0].beef)
for (const output of outputs.slice(1)) merged.mergeBeef(output.beef)

const report = await verifyPassportEvidence(
  { tokenHistory: chainFromBeef(merged, passportId) },
  { passportId, source: 'request-context' },
  {
    chainTracker: pacedTracker(new WhatsOnChain('main', { apiKey: process.env.WOC_API_KEY })),
    publisherKeys: publisherPolicy.publisherKeys,
  }
)
for (const check of report.checks) console.log(check.name, check.status, check.reasonCode ?? '')
```

BEEF (Background Evaluation Extended Format) carries a transaction and its ancestors' proofs between indexes and wallets. `Beef.fromBinary` reads it; `chainFromBeef` orders states oldest first. This reader trusts publisher keys from `GET /capabilities`. To verify keys and their windows, fetch the signed chain from `GET /publisher-policy` and replace `publisherKeys` with `publisherPolicy: { chain, operatorIdentityKeys }`, using keys obtained from the operator ([tell operators apart](../operate/federation.md#tell-operators-apart)).

The reader prints one line per check. With the sample history and block headers available, expect the following five results plus `subjectBinding pass` and `evidenceAvailability pass`. If the reader cannot get the headers, it can still check the signatures and links.

```
recordEncoding pass
actorSignatures pass
publisherSignatures pass
linkage pass
inclusion pass
```

| Other result | Meaning and action |
|---|---|
| Claim checks: `unknown`, `no-evidence` | This reader supplies no claims or anchors; [gather a passport's evidence](dpp-protocol.md#gather-a-passports-evidence) adds them |
| `issuerAuthority`: `unknown`, `policy-missing` | No issuer policy was supplied |
| `schema`, `unknown`, `schema-unavailable` | This example does not pass a product validator. [Check the product fields](dpp-profiles.md#check-a-payload-against-its-profile) separately. |
| `inclusion`: `unknown`, `header-source-unavailable` | The header source refused a question. Retry after a few seconds or prefix the command with `WOC_API_KEY=<your key>` |

Your reader produces the report from bytes found by the index. Each check answers `pass`, `fail`, `unknown` or `not-applicable` with a reason ([reading the report](../learn/evidence-and-freshness.md)). Use `examples/verify-passport.mjs` for all reader options and the [reader guide](../implement/roles/passport-reader.md) for its rules. [Gather a passport's evidence](dpp-protocol.md#gather-a-passports-evidence) adds claims, anchors, a later-state check and accepted parties.

## 2. Run your own index

Choose one index route:

| Route | Procedure and completion check |
|---|---|
| Arranged provider | Verify the provider inputs listed above, then continue to step 3 with its settings |
| Your own index | Follow 2.1 to 2.5 below: the repository's Compose preset, [run the index with Docker Compose](../operate/README.md) in brief |

For the hosted index, [check the registration rules](../deployment.md#registration-and-operator-keys). Mainnet registration requires approval. Testnet registration is open. Check `GET /capabilities` for the admitted publisher keys and obtain separate submit and callback tokens for your key before attempting a write.

Read a new record from the index that accepted it. For the hosted verifier to find a record published through a different index, its own index must first receive and accept that record. [Check how the indexes exchange records](../operate/federation.md) before relying on a second copy.

### 2.1 Find your wallet's identity key

Your index admits only states countersigned by a publisher key you name. Here the wallet signs as publisher, so name its identity key. With the wallet unlocked, save this as `identity-key.mjs` in the checkout root and run `node identity-key.mjs`. Approve the program if the wallet asks.

```js
import { WalletClient } from '@bsv/sdk'

const wallet = new WalletClient('auto', 'localhost')
const { publicKey } = await wallet.getPublicKey({ identityKey: true })
console.log(publicKey)
```

Expect 66 hexadecimal characters. `localhost` is the originator, the hostname by which the wallet knows the program. Use the originator your wallet expects and check the [SDK and wallet versions](../operate/wallet-broadcast-proofs.md#choose-a-wallet) together.

### 2.2 Create the settings file and two secrets

If `deploy/operator.env` already exists, edit it instead of overwriting it. The two secrets must differ.

```sh
cp deploy/operator.env.example deploy/operator.env
openssl rand -hex 32
openssl rand -hex 32
```

### 2.3 Fill in the settings

Set these in `deploy/operator.env` and leave the rest as the example has them:

| Setting | Value | Why |
|---|---|---|
| `SERVICE_IDENTITY_KEY` | The 66 characters from 2.1 | The publisher key the index admits. It is a public key; leave `SERVER_PRIVATE_KEY` empty |
| `SUBMIT_TOKEN` | The first secret | Guards `POST /submit` and `POST /retract` for any publisher. Optional in the preset; `dpp-index connection` can instead issue tokens bound to your key ([connect an application](../operate/README.md#connect-an-application)) |
| `ARC_CALLBACK_TOKEN` | The second secret | Guards `POST /arc-ingest`, where a writer pushes a mined state's merkle path. Optional in the same way |
| `WOC_API_KEY` | Your WhatsOnChain key | The header source for every state the index admits |
| `NETWORK` | `main`, the default | The chain the index checks headers on. It must be your wallet's chain |
| `ACCEPTANCE_COMMITMENT` | `required`, the default | Selects the managed custody profile, `managed-custody@2` in this release: a version 2 `TRANSFER` is admitted only with its acceptance commitment |
| `CHAIN_TRACKER` | Empty | `scripts-only` is a fixture setting that admits unproven history and claims no inclusion |

`SERVICE_IDENTITY_KEY` alone is an implicit policy with no activation windows: every state is checked against that key whatever its date. To admit several keys or retire one, give the index a signed publisher policy ([sign a publisher policy](../operate/federation.md#3-sign-a-publisher-policy)). [Run the index with Docker Compose](../operate/README.md) explains the other settings.

### 2.4 Start the index

The commands below use the image digests pinned by the [Compose preset](../operate/README.md). To test a different revision, follow the [source build](../operate/README.md#build-from-source).

```sh
docker compose -f deploy/compose.yml --env-file deploy/operator.env up -d
curl --fail http://localhost:8080/health
```

Your index is at `http://localhost:8080`, or the `OVERLAY_PORT` you set. If `curl` is refused, the index may still be starting: retry after a few seconds, and if it stays down, read the logs as [run the index with Docker Compose](../operate/README.md) shows.

### 2.5 Confirm it names your key

```sh
node --input-type=module <<'JS'
const { publisherPolicy, profiles } = await (await fetch('http://localhost:8080/capabilities')).json()
console.log('publisher keys:', publisherPolicy.publisherKeys)
console.log('custody profile:', profiles.find((profile) => profile.kind === 'custody'))
JS
```

You should see the key from 2.1 under `publisher keys`, and the custody profile `managed-custody` version `1`. If the list is empty or holds another key, the index will refuse every state you send: fix `SERVICE_IDENTITY_KEY`, rerun the `docker compose ... up -d --build` command and check again. The example repeats this check before it builds anything.

## 3. Write a passport

**Before paying**, check which index you use. The example below announces a draft before sending. The generated app can send first on a custom index. In that case you may pay a transaction fee even if the index refuses the record. [Check the order and recovery steps](#when-the-index-refuses-a-state).

For an index supporting draft admission and retraction, this example uses six steps ([writing lifecycle](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/writing.md)):

1. Build the state and its transaction unsent: signed by the wallet but not sent, so it spends nothing yet.
2. Check it with the reader's own rules.
3. Announce it to your index with `POST /submit`. Send it only if the index admits it, and abort the unsent action if the index refuses it. An unreachable index is not a refusal: send anyway, then announce the same bytes again.
4. Send it, and report only the network's answer. If the network refuses a state your index admitted, withdraw it with `POST /retract`, behind the submit token.
5. Once the wallet has the merkle path, the proof that the transaction is in a block, push it to the index's `POST /arc-ingest` with that index's own callback token.
6. Keep the transaction, its BEEF and its proof in your journal for the passport's life.

`examples/write-passport-v2.mjs` does all six for an `ISSUE`, a passport's first state, then an `UPDATE`, a later state that changes its data and spends the one before. Run it dry first. The live example spends mainnet funds.

### Run the dry run

```sh
node examples/write-passport-v2.mjs --dry-run
```

The dry run broadcasts nothing and calls no hosted service. It substitutes fixed test keys and made-up funding, and runs a loopback index with real admission rules except the block-header check. Expect about a second and exit code 0. The transaction ids and port vary:

```
ok: the index's capability document names this wallet's identity key 034f355bdcb7... as a state publisher, so it can admit what this wallet countersigns.
ok: the writer's own check accepts the unsent ISSUE (spec/writing.md section 2): ...
The index admitted 3228f527837d... while it was still a draft (X-Admission: tm_dpp=admitted) (section 3).
ok: the writer's own check accepts the unsent UPDATE (spec/writing.md section 2): ...
The index admitted 37a258343c26... while it was still a draft (X-Admission: tm_dpp=admitted) (section 3).
ok: the index's lookup returns the lineage as written: ISSUE 3228f527837d... -> UPDATE 37a258343c26....
ok: the token rail passes: encoding, both signatures on both states, and linkage with control proven on the UPDATE.
...
ok: the index refuses it too, and says why: control-not-proven, the code a verification report gives the same failure.
...
Every sentence above holds.
```

Both the writer and index also refuse an `UPDATE` without its required control proof. Network steps print `Would send` and `Would prove`; made-up proofs work only with header checks off. A `FAIL:` line means a step did not hold and the exit code is not 0.

### Run it live

Stop before spending unless the index is running and names your key, the wallet is unlocked and funded as above, and the identifier is unused. Then run:

```sh
node examples/write-passport-v2.mjs <passportId> http://localhost:8080 \
  --submit-token=<SUBMIT_TOKEN> --callback-token=<ARC_CALLBACK_TOKEN> \
  --wait-proof=30 --journal=./dpp-journal
```

| Argument | Meaning |
|---|---|
| `<passportId>` | Your identifier. Required, and refused unless it is under prefix 952 |
| `<indexUrl>` | Your own index. Required, and never defaulted to the hosted reference |
| `--submit-token=<t>` | The index's `SUBMIT_TOKEN`, or the submit token issued for your key. A 401 or 403 from the index stops the run |
| `--callback-token=<t>` | The index's `ARC_CALLBACK_TOKEN`, or the callback token issued for your key, sent as `X-Callback-Token` when a proof is pushed |
| `--wait-proof=<minutes>` | How long to wait for each state's merkle path from the wallet. Default 0. Use 30: a state is proven once a block holds it, about ten minutes on average |
| `--originator=<host>` | The hostname your wallet knows the program by. Default `localhost` |
| `--journal=<dir>` | Where the journal goes. Default `./dpp-journal` |

For an index whose operator issued you a connection file with `dpp-index connection`, use its `INDEX_URL`, `INDEX_SUBMIT_TOKEN` and `INDEX_CALLBACK_TOKEN` as the URL, submit-token and callback-token arguments. These are connection settings for the existing index; the writer does not need a separate installation of its runtime.

| Live-run condition | Action or expected result |
|---|---|
| Secrets | A token on a command line stays in your shell history, so use secrets you can replace |
| Prompts | Stay at the machine. The wallet may request approval for the program, each transaction and the protocols `dpp token v2`, `dpp owner v1` and `dpp owner data v1` |
| Unanswered prompt | The run stops; the journal records its progress |
| Duration | With `--wait-proof=30`, about two blocks: each state is proven before the next is written |
| Success | Final line `Every sentence above holds.` and exit code 0 |
| Journal | A file in `dpp-journal/`, named for a digest of the identifier |

Once both states are mined and their proofs pushed, read the passport with the section 1 reader:

```sh
INDEX_URL=http://localhost:8080 PASSPORT_ID=<passportId> WOC_API_KEY=<your key> node read-passport.mjs
```

`inclusion` now reads `pass`. The program's own report reads `unknown` for inclusion, because it runs with header checks off.

If a live run stops, read [when something goes wrong](#when-something-goes-wrong) and the journal before you run again. Never rebuild a state the journal records as sent.

### How the example works

To build the same writer into your own application, follow [how the writer example works](how-the-writer-works.md): check before you spend, keys, the owner tier, issue, check, announce and send, prove, keep, update, transfer under managed custody, and retire.

## 4. Sign and anchor a lifecycle claim

A lifecycle claim is a signed statement about a passport, such as a repair or a recycling. It travels on its own track and never spends the passport:

1. The issuer signs it with `signLifecycleClaim`, naming itself as `issuer`, for example as `didKeyFromIdentityKey(identityKey)`, and the state it is about by its outpoint in `recordId` ([add a claim](add-a-claim.md)). The claim carries no evidence facets; a mapping that needs them reads them from other evidence. A `did:key` is enough at Ring 0, where the platform vouches for the account and nobody checks the issuer's real-world identity ([identity and authority](../learn/identity-and-authority.md)).
2. A registry validates it (`POST /validate` is open on the hosted registry) and, if you run one or hold its write token, stores it.
3. An anchoring service builds `buildAttestationAnchor` over `lifecycleClaimDigest(claim)` with `attestationId` `urn:sha256:<digest>`, and announces and sends it like a passport state on `tm_attestation`, the index's topic for anchors. The anchor transaction comes from the service's own wallet, and `anchoredBy` names its key.

`examples/lifecycle-v2.mjs` ends with this claim and anchor, `examples/verify-attestation-anchor.mjs` checks one, and the [registry guide](../implement/roles/registry.md) covers running a registry. An anchor does not name its registry, so a reader on another stack learns which registry holds a claim out of band.

These steps use `signLifecycleClaim` for the native attestation-issuer role. The generated application issues an EPCIS lifecycle claim, `dpp-epcis-lifecycle@1`. It carries one EPCIS event bound to every passport whose product it names, signed with `signEpcisLifecycleClaim` and anchored once per bound passport with `buildEpcisLifecycleAnchors` ([the EPCIS lifecycle claim](add-a-claim.md#the-epcis-lifecycle-claim), [the starter's lifecycle claims](create-dpp-app.md#lifecycle-claims)). It keeps reading the native claims it issued before. A reader verifies each format by its `claimFormat`.

## 5. Keep what you wrote

Journal each operation before acting: the state, unsent transaction, index answer, network answer and proof. A retry continues from this record and never builds a second transaction for the same step. Retain every transaction, BEEF, proof, owner-tier ciphertext and acceptance record for the passport's life; readers and replacement indexes need them. Use [export and recovery](../operate/export-import-recovery.md) to move them elsewhere.

## When something goes wrong

| What you see | What it means | What to do |
|---|---|---|
| `No wallet available over any communication substrate` | The SDK found no wallet, even if one is running. In Node it needs an originator | Start and unlock the wallet and pass `--originator=<host>`; nothing was built |
| The index's publisher keys do not include yours | The index would refuse every state | Fix `SERVICE_IDENTITY_KEY` or the policy and restart the index; the example builds nothing |
| The index already holds states for the identifier | A second genesis would be a rival record | Use a serial you have not written |
| HTTP 401 or 403 on `/submit` | The submit token or the address is wrong | Fix it and run again; the example aborts the draft and sends nothing |
| `X-Admission: tm_dpp=none` | The index refused the state | The draft is aborted. `X-Admission-Refusal` says why; [when the index refuses a state](#when-the-index-refuses-a-state) says what to do |
| The index could not be reached | An unreachable index refuses nothing | The state is sent, then announced again, never rebuilt |
| The wallet answers `sending` | Not yet an answer from the network | Wait for the wallet. Do not rebuild |
| The network refuses a state the index admitted | The index holds a tip that never existed | `POST /retract` withdraws it, as the example does |
| No merkle path yet | Not mined, or the wallet has not attached it | Run with `--wait-proof`, or push it later; until then readers see the state as pending |
| `inclusion` reads `pending` in a report | No proof has reached the index, or the header source could not be asked | Push the proof, and set `WOC_API_KEY` |

### When the index refuses a state

An index decides whether to list a transaction. The network decides whether to accept it. The [starter](create-dpp-app.md#run-on-testnet-or-mainnet) keeps the transaction in a journal so it can continue after an interruption.

| Situation | What happens to the fee? | Next action |
|---|---|---|
| Draft admission is enabled and the index explicitly refuses | The starter aborts before sending. No mining fee is spent. | Correct the refusal before preparing a new draft. |
| Custom index without confirmed retraction support | The wallet sends first by default. The fee may already be spent when admission fails. | Keep the original transaction. Resolve the refusal and let the worker announce the same bytes. |
| The index cannot be reached | The wallet may still send. A timeout does not tell you the outcome. | Inspect the journal and retry the original announcement as needed. |
| The wallet did not answer | Payment is uncertain. | Check the existing operation ID and resolve the retained transaction before another write. [Recover an interrupted send](../operate/wallet-broadcast-proofs.md#handle-interruptions). |

The starter permits draft admission on its in-process index and the two reference base URLs. For another index, set `INDEX_RETRACTION_URL` to exactly `INDEX_URL` only after the operator confirms `POST /retract` support. Retraction withdraws an unsent or refused draft from that index. It cannot undo a confirmed transaction.


A refused state gets HTTP 200, `X-Admission: tm_dpp=none` and nothing admitted. `X-Admission-Refusal` names the failed check, for example `X-Admission-Refusal: tm_dpp=predecessor-not-admitted`, using the verification report's own code where the report names the same failure. The dry run shows one.

| Code | What failed | What to do |
|---|---|---|
| `decode-failed` | The transaction has no well-formed DPP output, or more than one | Build exactly one DPP output per transaction with `buildLockingScript` |
| `actor-signature-invalid` | The actor signature does not verify against `actor_identity_key` and `actor_keyID` | Sign with the key and key identifier the state names |
| `publisher-not-authorised` | The server signature is not from a publisher key the index accepts at the state's own timestamp | Check that your key is under `publisherPolicy.publisherKeys` in the index's `GET /capabilities`, and take its window from the operator's signed publisher policy ([tell operators apart](../operate/federation.md#tell-operators-apart)); an index with only `SERVICE_IDENTITY_KEY` has no windows |
| `link-broken` | A genesis rule or a chain rule does not hold | Run `verifyChain` from `@bsv/dpp-protocol` over your states and this one; its error names the rule |
| `control-not-proven` | A version 2 `UPDATE`, `TRANSFER` or `RETIRE` does not prove control of the predecessor | Act as the controller, or carry `control_linkage` |
| `lineage-retired` | The passport ended with a `RETIRE` | Nothing may follow it |
| `version-transition-invalid` | The version changed other than by the one upgrade, a version 2 `UPDATE` that spends a version 1 tip | Keep the predecessor's version, or upgrade with that `UPDATE` |
| `acceptance-commitment-absent` | The index runs managed custody, and the version 2 `TRANSFER` has no `authorisation_commitment` | Commit to the acceptance record the custodian keeps |
| `genesis-spends-passport-output` | A genesis spends a passport state's DPP output | Fund the genesis from other outputs; change from another passport's transaction is fine |
| `predecessor-not-admitted` | The state does not spend the tip the index holds | Announce the predecessor first, oldest state first, and compare your tip with the index's `ls_dpp` lookup |
| `predecessor-unavailable` | The state spends the tip, but neither the BEEF nor the index holds the predecessor's bytes | Put the predecessor's transaction in the same BEEF |
| `lineage-untraceable` | The index cannot trace a version 2 state's lineage back to its genesis | Announce the lineage from its genesis, oldest state first |

An index on an earlier release, or another implementation, may answer `none` without `X-Admission-Refusal`, leaving the reason only in its operator's log. Then check the two causes you can see, the publisher key and the tip, as the `publisher-not-authorised` and `predecessor-not-admitted` rows say. `tm_dpp=duplicate` is not a refusal: the index already holds those bytes.

## What is not settled

These are open in the standard, and a writer must not guess them. The [known limitations](../operate/limitations.md) list the rest.

- Which parties have a legitimate interest in a passport, and how they prove it to the owner before a disclosure. How a disclosure is made is settled ([how the writer example works](how-the-writer-works.md#the-owner-tier)); who is owed one is not.
- Which `eventData` properties an `UPDATE` or a `RETIRE` carries.

## Where to go next

To run a second index and exchange records with it, see [federation](../operate/federation.md). To plan a whole application's screens and keys, see [what a passport application offers](what-an-application-offers.md). To take a passport's evidence elsewhere, see [export and recovery](../operate/export-import-recovery.md).

## Where each rule lives

| Question | Page |
|---|---|
| What each field of a version 2 state means | [Record model version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) |
| What a writer must do, step by step | [Writing lifecycle](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/writing.md) |
| Where the lock sits and who may spend it | [Custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md) |
| What a reader checks | [Verification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/verification.md) |
| What the index admits and serves | [Services](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/services.md) and the [HTTP contracts](../reference/contracts.md) |
| Which wallet to use | [Choose a wallet](../operate/wallet-broadcast-proofs.md#choose-a-wallet) |
