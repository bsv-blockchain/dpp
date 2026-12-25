# Issue passports from your catalogue

Your shop sells two leather satchels. They share one product number. Each bag needs its own serial number so that a change to one passport leaves the other alone.

## Try it on your computer

1. Leave the [starter](../README.md) running. The example uses **Sample brand** in **Draft mode**, without MongoDB.
2. Save the code below as `catalogue.mjs` in your own project. It uses Node.js 22 or later and needs no extra packages. If the **Local** link uses another port, change `5173` to match.
3. In a second terminal, run `node catalogue.mjs` from the folder where you saved it.

Run the example once. It saves a product, creates two drafts and changes the first bag’s care instructions. It uses fictional data and stops if the app is set to publish to the blockchain.

```js
const base = 'http://localhost:5173'
const brand = '/api/brands/dev-brand'

async function request(path, body, headers = {}) {
  const options = { redirect: 'error' }
  if (body) {
    options.method = 'POST'
    options.headers = { Origin: base, 'Content-Type': 'application/json', ...headers }
    options.body = JSON.stringify(body)
  }
  const response = await fetch(base + path, options)
  if (!response.ok || response.status === 202) {
    throw new Error(path + ' returned ' + response.status)
  }
  return response.json()
}

const app = await request('/api/health')
if (app.livePublishing !== false || app.network !== 'test' || app.wallet !== 'test' ||
    !app.index.inProcess || !app.identifiers.demonstration || !app.devSession?.brandIds.includes('dev-brand')) {
  throw new Error('Use a fresh starter in Draft mode')
}

const model = await request(brand + '/products', {
  itemReference: '123456789', name: 'Harbour travel satchel', expectedRevision: null, publish: true
})

const bags = []
for (const serial of ['BAG-01', 'BAG-02']) {
  const requestId = crypto.randomUUID()
  console.log('Request', serial, requestId)
  const passport = await request(brand + '/passports?network=test', {
    profile: 'general@2', itemReference: model.itemReference,
    modelRevision: model.published.revision, serial,
    payload: {
      profile: 'general', profile_version: 2,
      notice: 'Demonstration record: no real product stands behind this passport.',
      name: model.name, category: 'luggage', careNote: 'Wipe with a damp cloth.',
      manufacturer: 'Fitzroy Leather Workshop', manufacturerContact: 'hello@workshop.example',
      materials: [{ part: 'Body', material: 'Vegetable-tanned leather' }]
    },
    ownerFields: {}
  }, { 'Idempotency-Key': requestId })
  bags.push(passport)
  console.log(passport.payload.name, passport.passportId)
}

const first = bags[0]
const updated = await request('/api/passports/' + encodeURIComponent(first.passportId) + '/update', {
  payload: { ...first.payload, careNote: 'Wipe with a damp cloth. Condition the leather twice a year.' }
})
console.log(updated.passportId, updated.states.map(entry => entry.op), updated.payload.careNote)
```

## Check the two bags

Open **Brands** → **Sample brand** in the starter. Search for each serial number and open its passport.

| Serial number | Care instructions | History |
|---|---|---|
| `BAG-01` | Wipe with a damp cloth. Condition the leather twice a year. | Created, then updated |
| `BAG-02` | Wipe with a damp cloth. | Created once |

The two identifiers contain the same product number (`09521234567899`). The last part of each identifier is the serial number. Use the app to open local drafts. The printed identifiers are the names of the records and may not open as links on your computer.

## Use your own product data

- **Model.** Send the name and item reference to `POST /api/brands/:brandId/products`. Keep the reference as text so you keep any leading zeroes. `publish: true` makes this version available in the app's catalogue. Saving a model creates no blockchain transaction.
- **Item.** Send the saved reference, the published revision and a unique serial to `POST /api/brands/:brandId/passports`. Map your catalogue fields to the [product profile](../profiles/general.md). Put public details in `payload` and private fields in `ownerFields`.
- **Correction.** Send the full revised public details to `POST /api/passports/:ref/update`. Use the full passport identifier encoded with `encodeURIComponent` for `:ref`. For this profile, omitting `ownerFields` on an API update keeps the previous private details. Sending `{}` clears them in the new version.

The starter supplies the development brand `dev-brand`. In a deployed app use the signed-in user's brand and its [allocated product numbers](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/API.md#products-and-individual-items). Keep the demonstration notice and prefix 952 for test items only.

## If a request stops

- **502 on the first request.** Wait for the API to finish starting. Check the port against the **Local** link.
- **409 when saving the model.** This example creates a new model once. To try a different model, choose an unused nine-digit `itemReference`. To edit the same model, load its current revision and pass that number as `expectedRevision`.
- **202 or a lost response when issuing.** Keep the request ID printed for that item. [Check the registration](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/API.md#registration-recovery) before retrying. For a retry, reuse the same `Idempotency-Key` and unchanged request body.

See [which parts of the app handle each request](../packages/what-an-application-offers.md) or [keep your records between restarts](../packages/create-dpp-app.md#keep-drafts-between-restarts).
