# Publish with the example writer

This guide covers the repository's `examples/write-passport-v2.mjs`. [Run it locally first](../packages/build-an-application.md#run-the-dry-run). The live example creates a demonstration passport and updates it. It uses real transactions even though the product is fictional.

## Before you publish

**The live writer example spends real BSV and makes the public record permanent.** Only continue with permission to publish and spend. To try the starter on the test network, follow [the starter instructions](../packages/create-dpp-app.md#run-on-testnet-or-mainnet).

Run the commands from the [built source repository](../quick-start.md#get-the-code). You need a [funded wallet](#fund-the-wallet), an [unused identifier](#make-an-identifier) and an index that accepts your publisher key. A provider can supply the index URL, submission and callback tokens and proof delivery arrangements. [Run your own index](#run-your-own-index) only if you want to operate that service.

**Before paying**, check which index you use. The example below announces a draft before sending. The generated app can send first on a custom index. In that case you may pay a transaction fee even if the index refuses the record. [Check the order and recovery steps](#when-the-index-refuses-a-state).

For an index supporting draft admission and retraction, this example uses six steps ([writing lifecycle](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/writing.md)):

1. Build the state and its transaction unsent: signed by the wallet but not sent, so it spends nothing yet.
2. Check it with the reader's own rules.
3. Announce it to your index with `POST /submit`. Send it only if the index admits it, and abort the unsent action if the index refuses it. An unreachable index is not a refusal: send anyway, then announce the same bytes again.
4. Send it, and report only the network's answer. If the network refuses a state your index admitted, withdraw it with `POST /retract`, behind the submit token.
5. Once the wallet has the merkle path, the proof that the transaction is in a block, push it to the index's `POST /arc-ingest` with that index's own callback token.
6. Keep the transaction, its BEEF and its proof in your journal for the passport's life.

### Fund the wallet

Use a [supported wallet](wallet-broadcast-proofs.md#choose-a-wallet) and its receive flow to fund it before a live run.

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

### Run it live

Confirm the index lists your key, the wallet is unlocked and funded, and the identifier is unused. The command below assumes the index is on port 8080. For a provider, substitute its URL here and when reading back the record.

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

Once both states are mined and their proofs pushed, use [the reader example](../packages/dpp-protocol.md#read-a-passport) to save `read-passport.mjs` in the checkout. Run it against your own identifier and index.

```sh
INDEX_URL=http://localhost:8080 PASSPORT_ID=<passportId> WOC_API_KEY=<your key> node read-passport.mjs
```

`inclusion` now reads `pass`. The program's own report reads `unknown` for inclusion, because it runs with header checks off.

If a live run stops, read [when something goes wrong](#when-something-goes-wrong) and the journal before you run again. Never rebuild a state the journal records as sent.

## Keep what you wrote

Journal each operation before acting: the state, unsent transaction, index answer, network answer and proof. A retry continues from this record and never builds a second transaction for the same step. Retain every transaction, BEEF, proof, owner-tier ciphertext and acceptance record for the passport's life; readers and replacement indexes need them. Use [export and recovery](export-import-recovery.md) to move them elsewhere.

## Sign and anchor a lifecycle claim

A lifecycle claim is a signed statement about a passport, such as a repair or a recycling. It travels on its own track and never spends the passport:

1. The issuer signs it with `signLifecycleClaim`, naming itself as `issuer`, for example as `didKeyFromIdentityKey(identityKey)`, and the state it is about by its outpoint in `recordId` ([add a claim](../packages/add-a-claim.md)). The claim carries no evidence facets; a mapping that needs them reads them from other evidence. A `did:key` is enough at Ring 0, where the platform vouches for the account and nobody checks the issuer's real-world identity ([identity and authority](../learn/identity-and-authority.md)).
2. A registry validates it (`POST /validate` is open on the hosted registry) and, if you run one or hold its write token, stores it.
3. An anchoring service builds `buildAttestationAnchor` over `lifecycleClaimDigest(claim)` with `attestationId` `urn:sha256:<digest>`, and announces and sends it like a passport state on `tm_attestation`, the index's topic for anchors. The anchor transaction comes from the service's own wallet, and `anchoredBy` names its key.

`examples/lifecycle-v2.mjs` ends with this claim and anchor, `examples/verify-attestation-anchor.mjs` checks one, and the [registry guide](../implement/roles/registry.md) covers running a registry. An anchor does not name its registry, so a reader on another stack learns which registry holds a claim out of band.

These steps use `signLifecycleClaim` for the native attestation-issuer role. The generated application issues an EPCIS lifecycle claim, `dpp-epcis-lifecycle@1`. It carries one EPCIS event bound to every passport whose product it names, signed with `signEpcisLifecycleClaim` and anchored once per bound passport with `buildEpcisLifecycleAnchors` ([the EPCIS lifecycle claim](../packages/add-a-claim.md#the-epcis-lifecycle-claim), [the starter's lifecycle claims](../packages/create-dpp-app.md#lifecycle-claims)). It keeps reading the native claims it issued before. A reader verifies each format by its `claimFormat`.

## Run your own index

To operate your own index, start with the [built repository](../quick-start.md#get-the-code), Docker Compose and a WhatsOnChain API key for block headers. This example uses the [operator preset](README.md). Use the same network for the wallet and index.

For the hosted index, [check the registration rules](../deployment.md#registration-and-operator-keys). Mainnet registration requires approval. Testnet registration is open. Check `GET /capabilities` for the admitted publisher keys and obtain separate submit and callback tokens for your key before attempting a write.

Read a new record from the index that accepted it. For the hosted verifier to find a record published through a different index, its own index must first receive and accept that record. [Check how the indexes exchange records](federation.md) before relying on a second copy.

### Find your wallet's identity key

Your index admits only states countersigned by a publisher key you name. Here the wallet signs as publisher, so name its identity key. With the wallet unlocked, save this as `identity-key.mjs` in the checkout root and run `node identity-key.mjs`. Approve the program if the wallet asks.

```js
import { WalletClient } from '@bsv/sdk'

const wallet = new WalletClient('auto', 'localhost')
const { publicKey } = await wallet.getPublicKey({ identityKey: true })
console.log(publicKey)
```

Expect 66 hexadecimal characters. `localhost` is the originator, the hostname by which the wallet knows the program. Use the originator your wallet expects and check the [SDK and wallet versions](wallet-broadcast-proofs.md#choose-a-wallet) together.

### Create the settings file and two secrets

If `deploy/operator.env` already exists, edit it instead of overwriting it. The two secrets must differ.

```sh
cp deploy/operator.env.example deploy/operator.env
openssl rand -hex 32
openssl rand -hex 32
```

### Fill in the settings

Set these in `deploy/operator.env` and leave the rest as the example has them:

| Setting | Value | Why |
|---|---|---|
| `SERVICE_IDENTITY_KEY` | The 66 characters from your wallet | The publisher key the index admits. It is a public key; leave `SERVER_PRIVATE_KEY` empty |
| `SUBMIT_TOKEN` | The first secret | Guards `POST /submit` and `POST /retract` for any publisher. Optional in the preset; `dpp-index connection` can instead issue tokens bound to your key ([connect an application](README.md#connect-an-application)) |
| `ARC_CALLBACK_TOKEN` | The second secret | Guards `POST /arc-ingest`, where a writer pushes a mined state's merkle path. Optional in the same way |
| `WOC_API_KEY` | Your WhatsOnChain key | The header source for every state the index admits |
| `NETWORK` | `main`, the default | The chain the index checks headers on. It must be your wallet's chain |
| `ACCEPTANCE_COMMITMENT` | `required`, the default | Selects the managed custody profile, `managed-custody@2` in this release: a version 2 `TRANSFER` is admitted only with its acceptance commitment |
| `CHAIN_TRACKER` | Empty | `scripts-only` is a fixture setting that admits unproven history and claims no inclusion |

`SERVICE_IDENTITY_KEY` alone is an implicit policy with no activation windows: every state is checked against that key whatever its date. To admit several keys or retire one, give the index a signed publisher policy ([sign a publisher policy](federation.md#3-sign-a-publisher-policy)). [Run the index with Docker Compose](README.md) explains the other settings.

### Start the index

The commands below use the image digests pinned by the [Compose preset](README.md). To test a different revision, follow the [source build](README.md#build-from-source).

```sh
docker compose -f deploy/compose.yml --env-file deploy/operator.env up -d
curl --fail http://localhost:8080/health
```

Your index is at `http://localhost:8080`, or the `OVERLAY_PORT` you set. If `curl` is refused, the index may still be starting: retry after a few seconds, and if it stays down, read the logs as [run the index with Docker Compose](README.md) shows.

### Confirm it names your key

```sh
node --input-type=module <<'JS'
const { publisherPolicy, profiles } = await (await fetch('http://localhost:8080/capabilities')).json()
console.log('publisher keys:', publisherPolicy.publisherKeys)
console.log('custody profile:', profiles.find((profile) => profile.kind === 'custody'))
JS
```

You should see the key from your wallet under `publisher keys`, and the custody profile `managed-custody` version `2`. If the list is empty or holds another key, the index will refuse every state you send: fix `SERVICE_IDENTITY_KEY`, rerun the Compose command and check again. The example repeats this check before it builds anything.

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

An index decides whether to list a transaction. The network decides whether to accept it. The [starter](../packages/create-dpp-app.md#run-on-testnet-or-mainnet) keeps the transaction in a journal so it can continue after an interruption.

| Situation | What happens to the fee? | Next action |
|---|---|---|
| Draft admission is enabled and the index explicitly refuses | The starter aborts before sending. No mining fee is spent. | Correct the refusal before preparing a new draft. |
| Custom index without confirmed retraction support | The wallet sends first by default. The fee may already be spent when admission fails. | Keep the original transaction. Resolve the refusal and let the worker announce the same bytes. |
| The index cannot be reached | The wallet may still send. A timeout does not tell you the outcome. | Inspect the journal and retry the original announcement as needed. |
| The wallet did not answer | Payment is uncertain. | Check the existing operation ID and resolve the retained transaction before another write. [Recover an interrupted send](wallet-broadcast-proofs.md#handle-interruptions). |

The starter permits draft admission on its in-process index and the two reference base URLs. For another index, set `INDEX_RETRACTION_URL` to exactly `INDEX_URL` only after the operator confirms `POST /retract` support. Retraction withdraws an unsent or refused draft from that index. It cannot undo a confirmed transaction.


A refused state gets HTTP 200, `X-Admission: tm_dpp=none` and nothing admitted. `X-Admission-Refusal` names the failed check, for example `X-Admission-Refusal: tm_dpp=predecessor-not-admitted`, using the verification report's own code where the report names the same failure. The dry run shows one.

| Code | What failed | What to do |
|---|---|---|
| `decode-failed` | The transaction has no well-formed DPP output, or more than one | Build exactly one DPP output per transaction with `buildLockingScript` |
| `actor-signature-invalid` | The actor signature does not verify against `actor_identity_key` and `actor_keyID` | Sign with the key and key identifier the state names |
| `publisher-not-authorised` | The server signature is not from a publisher key the index accepts at the state's own timestamp | Check that your key is under `publisherPolicy.publisherKeys` in the index's `GET /capabilities`, and take its window from the operator's signed publisher policy ([tell operators apart](federation.md#tell-operators-apart)); an index with only `SERVICE_IDENTITY_KEY` has no windows |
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

These are open in the standard, and a writer must not guess them. The [known limitations](limitations.md) list the rest.

- Which parties have a legitimate interest in a passport, and how they prove it to the owner before a disclosure. How a disclosure is made is settled ([how the writer example works](../packages/how-the-writer-works.md#the-owner-tier)); who is owed one is not.
- Which `eventData` properties an `UPDATE` or a `RETIRE` carries.

## Where to go next

[Map your screens to API calls](../packages/what-an-application-offers.md), [retain your application's records](export-import-recovery.md) or [prepare for deployment](production-readiness.md).

## Where each rule lives

| Question | Page |
|---|---|
| What each field of a version 2 state means | [Record model version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md) |
| What a writer must do, step by step | [Writing lifecycle](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/writing.md) |
| Where the lock sits and who may spend it | [Custody](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/custody.md) |
| What a reader checks | [Verification](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/verification.md) |
| What the index admits and serves | [Services](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/services.md) and the [HTTP contracts](../reference/contracts.md) |
| Which wallet to use | [Choose a wallet](wallet-broadcast-proofs.md#choose-a-wallet) |
