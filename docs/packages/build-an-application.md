# Build with the npm packages

Use your existing Node.js app to create the first signed record for a leather satchel. You can run this example with Node.js 22 or later, without a copy of this repository or a running service.

For a ready-made form and API, [create the starter app](../README.md).

## Sign your first record

In your project directory, install the [published versions](README.md#install-from-npm). The DPP packages supply the product rules and signing functions. Ajv checks the fields against those rules.

```sh
npm install --save-exact @bsv/dpp-protocol@0.3.0-beta.14 @bsv/dpp-profiles@0.3.0-beta.14 @bsv/sdk@4.1.2 ajv@8.20.0 ajv-formats@3.0.1
```

Save this as `satchel.mjs`. It uses an invented product and a temporary signing key that disappears when the program exits. Use it only for this local exercise.

```js
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { buildGs1DigitalLink, readPublicPayloadSchema } from '@bsv/dpp-profiles'
import { completeState, ownerKeyFor, verifyUserSignature, verifyServerSignature } from '@bsv/dpp-protocol'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

const product = {
  profile: 'general', profile_version: 2,
  notice: 'Demonstration record: no real product stands behind this passport.',
  name: 'Harbour travel satchel', category: 'luggage', careNote: 'Wipe with a damp cloth.',
  manufacturer: 'Fitzroy Leather Workshop', manufacturerContact: 'hello@workshop.example',
  materials: [{ part: 'Body', material: 'Vegetable-tanned leather' }]
}

const ajv = new Ajv2020({ strict: false })
addFormats(ajv)
if (!ajv.validate(readPublicPayloadSchema('general@2'), product)) {
  throw new Error(ajv.errorsText())
}

const passportId = buildGs1DigitalLink('passports.example.com', '09521234567899', 'BAG-01')
const wallet = new ProtoWallet(PrivateKey.fromRandom())
const { publicKey } = await wallet.getPublicKey({ identityKey: true })
const state = await completeState({
  version: '2', op: 'ISSUE', passportId,
  timestamp: new Date().toISOString().slice(0, 19) + 'Z',
  actorIdentityKey: publicKey, actorKeyId: 'writer',
  ownerIdentityKey: await ownerKeyFor(passportId, wallet),
  payloadPublic: JSON.stringify(product), payloadOwnerHash: '', eventData: '',
  previousTxid: '', previousOutputIndex: null, lineageGenesis: null,
  controlLinkage: '', authorisationCommitment: ''
}, wallet, wallet)

if (!verifyUserSignature(state) || !verifyServerSignature(state, publicKey)) {
  throw new Error('Signature check failed')
}
console.log(state.op, product.name, state.passportId)
console.log(JSON.parse(state.payloadPublic).careNote)
```

Run `node satchel.mjs`. You should see the bag’s name, its identifier and the care instructions.

```text
ISSUE Harbour travel satchel https://passports.example.com/01/09521234567899/21/BAG-01
Wipe with a damp cloth.
```

`ISSUE` means this is the first record for the item. The [product number](../identifiers.md) identifies the model. `BAG-01` identifies this particular bag. The address is an example identifier.

Change `careNote` and run the file again. The second line changes. Each run creates a fresh example. To keep both versions in one history, [try an update in the starter](../start/app-quick-start.md#update-the-same-passport).

## What the example did

1. `readPublicPayloadSchema` supplied the [general product rules](../profiles/general.md). Try removing `careNote`. The field check should stop the script before it signs anything.
2. `ownerKeyFor` derived the key that controls the next change. `completeState` signed the record for the maker and the publisher. The example uses one temporary wallet for both roles.
3. The two signature checks confirm that the signed details match. The record stays in memory. There is no transaction, payment or publication.

For your application, [choose who can approve changes](../learn/custody.md), keep private fields [outside the public record](how-the-writer-works.md#the-owner-tier) and [keep a journal](../operate/publish-with-the-writer.md#keep-what-you-wrote) so you can resume interrupted work.

## Write a passport

To issue and then update a passport, the writer puts the signed record in a transaction. The correction links back to that first transaction. Both entries keep the same passport identifier.

### Run the dry run

This separate example uses the [DPP source repository](../quick-start.md#get-the-code). Run it from the repository root after building the packages. It supplies its own test wallet and local index. No funds or external services are needed.

```sh
node examples/write-passport-v2.mjs --dry-run
```

Look for `ISSUE` and `UPDATE` in the output, followed by `Every sentence above holds.` The example also tries an update without permission. The writer and its local index should both refuse it.

### How the example works

[Follow the first transaction](how-the-writer-works.md#issue) and [the correction](how-the-writer-works.md#update) in the writer's code. To work with your own catalogue, [issue a passport for each item using the starter API](../start/connect-your-catalogue.md).

## Before you publish

The [starter supports a test network](create-dpp-app.md#run-on-testnet-or-mainnet). The [live writer example](../operate/publish-with-the-writer.md) spends real BSV. Check the costs and permissions before you send anything. Use a provider or [run your own index](../operate/publish-with-the-writer.md#run-your-own-index) to make published records easy to find.

### When the index refuses a state

Check the journal before you retry. A fee may already have been paid. [Recover the original transaction](../operate/publish-with-the-writer.md#when-the-index-refuses-a-state).
