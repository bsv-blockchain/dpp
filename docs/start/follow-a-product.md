# Follow one product from the maker to a recycler

A maker sells a leather satchel. The care instructions change, the bag changes hands and, years later, a recycler collects it. What should someone scanning the label see? Who can change that history?

You can read the story without installing anything. To see the first screen yourself, [make a passport for a bag on your computer](app-quick-start.md). The technical example at the end uses a new test item and keeps the same product identifier throughout.

## The maker creates a passport

The maker records the model, serial number and care instructions. A serial number lets the maker distinguish this bag from another one of the same model. The label carries a link for this item. Your phone follows it when you scan the QR code.

The maker decides which details customers can see. A customer might see “Wipe with a damp cloth”. Service notes and receipts can stay private. Before publishing, check the public view. [Choose what to show](plan-your-platform.md#try-one-product) and [see how the app checks the fields](../profiles/README.md#check-a-payload).

**In the software**, the first entry is called `ISSUE`. The rules for the fields are called a **profile**. This example uses `general@2`. The reader keeps the address it scanned and [checks that the records it receives refer to the same item](../identifiers.md#use-the-identifier-throughout-the-request).

## The maker corrects the care instructions

[Update the same satchel](app-quick-start.md#update-the-same-passport) to add “Condition the leather twice a year.” A customer can read the new instructions and see what changed. An earlier buyer can still check the instructions they received if they kept the record and its supporting evidence.

**In the software**, this creates a new version called an `UPDATE`. Each version is a **state**. The new one links to the previous one. The product identifier stays the same. A stranger who tries to update the bag’s passport is refused. [How do the links prevent someone substituting a different history?](architecture.md#how-two-versions-stay-connected)

## A workshop records a repair

Suppose the strap breaks. The workshop can sign a statement about the repair without being able to rewrite the maker’s care instructions. This is a **claim**. Readers can check who signed the statement and whether it has changed. To call the workshop an authorised repairer they also need [evidence from the maker](../learn/identity-and-authority.md).

A repair recorded against a bag and a change to the bag’s official details are separate actions. If both are needed, check both. [See how a repair is recorded](../packages/add-a-claim.md#follow-a-repair) and [what happens if part of the evidence is missing](../learn/evidence-and-freshness.md#did-the-workshop-record-a-repair). That example uses a test battery so you can compare your results with a fixed record.

## The bag changes hands

The maker offers the passport to a distributor. The distributor accepts. From then on, the distributor can authorise the next change. A software provider may still manage the signing keys for both parties.

**In the software**, this is a `TRANSFER`. The starter keeps the acceptance record and links it to the transfer. An incorrect acceptance code is refused. This tells a reader about control of the passport. Ownership of the bag and the terms of sale need their own evidence. [See who controls the keys](../learn/custody.md#the-four-keys).

## Someone checks the history

A reader finds three versions in order. The separate workshop statement, if available, has its own checks. Here is how to read two results that often appear together during development.

| Result | What it means for this bag |
|---|---|
| `linkage: pass` | The supplied history connects the first entry, the correction and the transfer in order. |
| `inclusion: unknown` | The reader cannot confirm those transactions were recorded in a block. This is expected in the local exercise. |

A valid older copy can still be missing a recent change. [Check where the reader looked and when](../learn/evidence-and-freshness.md#is-this-the-latest-state).

## The recycler collects the bag

The current holder closes the passport. The recycler can still sign a statement that it collected the item. A customer could see “Passport closed” and “Recycler reported collection” together. Collection alone tells you nothing about how much material was recovered.

**In the software**, `RETIRE` ends the sequence of states. The app refuses a further update. The recycler’s claim refers to the same product and stays separate. [Compare the two kinds of record](../learn/passport-and-attestations.md#choose-which-to-create).

## Run the same sequence in the starter

In the root of an [installed starter app](../packages/create-dpp-app.md#create-and-check-offline), run the following test with Node.js 22 or later. The test setup may download GS1 reference files the first time. It uses test data and a local wallet. No registration, funds or blockchain publication are required.

```sh
npm test --workspace api -- test/lifecycle.test.ts
```

In starter `0.1.0-beta.10` all 11 tests should pass. The [test setup](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/test/lifecycle.test.ts#L20-L34) creates one identifier. Follow that identifier through the [care instructions and refused update](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/test/lifecycle.test.ts#L65-L87), [handover and reader checks](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/test/lifecycle.test.ts#L97-L124) and [retirement and recycler statement](https://github.com/bsv-blockchain/dpp/blob/db257fb0ac3567d6544e3cf393a9edb237e40084/packages/create-dpp-app/template/apps/api/test/lifecycle.test.ts#L126-L145). The automated sequence uses the recycler for its separate statement. The workshop example above is an optional detour.

[Understand the record format](architecture.md) · [Plan the first product you sell](plan-your-platform.md) · [Create a passport for each item in a catalogue](connect-your-catalogue.md)
