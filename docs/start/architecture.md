# How a passport works

A maker corrects the care instructions for a bag. A workshop replaces the strap. A buyer scanning the label should see both, but the workshop needs no power to change the maker’s instructions.

The passport therefore has a sequence of versions and separate signed statements about the item. [Make the bag’s passport](app-quick-start.md) or [follow the bag](follow-a-product.md) through a sale and a repair. This page explains what makes those records checkable.

## Before you start

No software is required. [Look up a term](glossary.md) or [decide when the blockchain is worth using](what-the-ledger-adds.md).

## Two rails

The two routes for publishing evidence are sometimes called **rails**.

- **Passport versions.** The maker’s correction adds a signed version, or state. Each version after the first uses the previous one to make the next. A reader can check the order.
- **Statements from other parties.** The workshop signs its own statement, or claim. A registry stores the signed data. A small public entry, or anchor, allows readers with a copy to check that it matches the published evidence. A claim can be recorded without changing the passport.

```
  Passport rail (states)                          Claim rail (anchors)

  ISSUE ──spend──▶ UPDATE ──spend──▶ TRANSFER ──▶ …     claim ──digest──▶ anchor output
  one output each, the next spends the last            signed off chain, committed on chain
  public data, keys, signatures, previous link         issuer, subject, type, representation,
  optional hash of encrypted owner data                digest, anchoring service key and signature
```

## Follow one product

1. **Create.** The application that writes the record checks the [product fields](../profiles/README.md) and builds the first transaction. A wallet manages keys used to sign the entry. The first state is the **genesis**.
2. **Publish.** An index decides whether to list a record. A wallet sends the transaction to the network. These steps can occur in either order in the starter, depending on [whether the index supports withdrawing a draft](../operate/publish-with-the-writer.md#when-the-index-refuses-a-state). Neither step alone proves that the transaction reached a block.
3. **Change.** When you [correct the care instructions](app-quick-start.md#update-the-same-passport), the new version uses the most recent output, the **tip**. The sequence from the first entry to that tip is the **lineage**.
4. **Record other work.** A workshop signs [its own repair claim](../packages/add-a-claim.md#follow-a-repair). A service publishes an anchor for the signed record. Only parties that keep a copy can supply the original claim.
5. **Read.** A scan gives the reader an [expected product identifier](../identifiers.md). An [index](../implement/roles/overlay.md) finds transactions, including anchors. A [registry](../implement/roles/registry.md) supplies signed claims. The application checks what it receives and [reports each result separately](../learn/evidence-and-freshness.md). It still needs to know which services to ask.

## How two versions stay connected

A blockchain transaction can create several entries, called **outputs**. The transaction ID and the position of one output together identify it. This pair is an **outpoint**. Here the output represents the current version of a product’s passport.

When the maker changes the instructions, the new transaction uses the earlier output as an input and creates its replacement. This is what **spending the previous output** means. The network can confirm only one spend of that output. Earlier versions remain in the history. The network fee is a separate cost of publishing.

[Compare two versions of a battery pack](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/fixtures/chain-v2.json#L50-L102). This test record uses `V2-0001`. The first update adds `recycledContent: 12`. Try these comparisons.

| Check | What to look for |
|---|---|
| Same product | `passportId` stays the same. |
| Right predecessor | The first entry’s `txid` and `outputIndex` match the next entry’s `previousTxid` and `previousOutputIndex`. Together they encode `previous_outpoint`. |
| Actual spend | A transaction input uses that exact output. Copying its ID into the record would be insufficient. |
| Control | An `UPDATE` cannot change `controller_key`. Only a `TRANSFER` can do that. [How does the holder accept?](../learn/custody.md#how-a-managed-transfer-works) |

The [version 2 rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md#L76-L90) also require the same starting point throughout. From a [built source checkout](../quick-start.md#get-the-code), run `npm test --workspace @bsv/dpp-protocol -- test/chain-v2.test.ts`. The [reader tests](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/packages/dpp-protocol/test/chain-v2.test.ts#L101-L151) accept the five linked entries and reject `previousOutpointWrongIndex` and `controllerChangedOnUpdate`. The report calls this check `linkage`. Check [whether a newer entry exists](../learn/evidence-and-freshness.md#is-this-the-latest-state) separately.

## How a reader checks publication

A block groups transactions. Its header contains a summary of them, called a Merkle root. A short list of values, the **Merkle path**, lets the reader calculate that summary from one transaction and compare it with the root obtained from a block header source. This is a proof of **inclusion**. Without the path or the header, the reader cannot finish the check. [Troubleshoot a missing proof](../operate/wallet-broadcast-proofs.md#handle-interruptions).

For a repair, first match the signed statement to its anchor. Then check inclusion of the anchor’s transaction. A proof for the maker’s latest update answers a different question. [Read an example with missing evidence](../learn/evidence-and-freshness.md#did-the-workshop-record-a-repair).

## The building blocks

| Term | Meaning |
|---|---|
| Output | A record in a transaction that a later transaction can spend |
| Outpoint | One output, named by its transaction identifier and output index |
| Signature | Attributes bytes to a key |
| Digest | A fingerprint of bytes, used to detect any change |
| Claim with proof (secured claim) | The claim and its signature or proof: the exact bytes committed by an anchor. Secured does not mean encrypted. |
| Anchor | Separate output committing to the exact bytes of a claim with its proof |

## Where next

| To | Read |
|---|---|
| Create a passport and correct its care instructions | [Try the starter app](app-quick-start.md) |
| Find the path for your task | [Choose your path](choose-your-path.md) |
| Learn what a state and a claim each carry | [Passport states and attestations](../learn/passport-and-attestations.md) |
| See how accounts, keys and authority differ | [Identity and authority](../learn/identity-and-authority.md) |
| Decide whether you need a ledger, and what it costs | [What the ledger adds](what-the-ledger-adds.md) |
| Know what is not settled | [Known limitations](../operate/limitations.md) |

Sources: [record model version 1](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md), [record model version 2](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model-v2.md), [rules](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/rules.md).
