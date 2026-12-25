# Identifiers

A shop has two identical bags. Only one has been repaired. How can its label lead a customer to the right history?

A Global Trade Item Number (GTIN) can identify the product model. A serial number distinguishes one bag from the other. With GS1 Digital Link you can put both in the address on the label. The reader should [compare that address with the records it receives](#use-the-identifier-throughout-the-request). Core passports can also use other identifier schemes.

In the [catalogue example](start/connect-your-catalogue.md), the bags share product number `09521234567899`. Their addresses end in `/21/BAG-01` and `/21/BAG-02`. Keep the same address when you correct a bag's details. Give the next bag its own serial number.

## Before you start

| Input | Where it comes from | Needed for |
|---|---|---|
| Entitlement to a real product's GTIN | Brand's licensed GS1 Company Prefix or GS1 Member Organisation | Real products |
| Demonstration item reference | Your application's catalogue counter or random allocation | Demonstrations, examples and tests |
| Host the brand controls and expects to keep | Your domain and passport application | New passport addresses |
| Item serial | Your catalogue; unique within its GTIN and never reused | Individual product instances |
| Node.js 22 or later | [Execution conventions](start/for-agents.md#facts-to-rely-on) | Running the helper snippets |
| `@bsv/dpp-profiles` and a JavaScript project | [Profiles package](packages/dpp-profiles.md) | Running the helper snippets |

Save each JavaScript snippet as `name.mjs` and run `node name.mjs` ([execution conventions](start/for-agents.md#how-to-run-what-the-pages-show)).

## Get an identifier

A passport identifier is usually a GS1 Digital Link URI:

| Field or constraint | Value |
|---|---|
| URI | `https://<host>/01/<gtin>/21/<serial>` |
| GTIN | Trade item; fourteen digits with a correct check digit |
| Serial | This instance; GS1 application identifier 21 |
| Serial length and characters | 1 to 20 characters from GS1 character set 82: letters, digits and `!"%&'()*+,-./:;<=>?_` |
| Serial uniqueness | Unique within the GTIN, never reused |
| Easy-to-read serials | Upper-case letters and digits |
| URI escaping | Characters such as `/` and `?` are allowed but percent-encoded |

1. **Obtain a real product's GTIN; never choose it.** Use a GTIN allocated under the brand's licensed prefix or by its GS1 Member Organisation. The national organisation licenses prefixes and sets fees. Stop without entitlement: another brand's prefix identifies its product, and a published state cannot be withdrawn.
2. **Use prefix 952 for demonstrations, examples and tests.** GS1 reserves it and never licenses it. Nobody allocates numbers under it. It signals that no real product stands behind the record; your application chooses the item reference.

   | Demonstration input or output | Rule |
   |---|---|
   | Item reference | Nine digits after `952`, one per catalogue product, never reused; choose from a counter or at random |
   | Fourteen-digit GTIN | `0952`, item reference and check digit |
   | First payload property | `notice`, one sentence the person reads first |
   | Example notice | `"notice": "Demonstration record: no real product stands behind this passport."` |
   | Sample payload command | `node examples/sample-payload.mjs general@2 --demonstration` starts the payload with the notice |
   | Real-product payload | Never carries the demonstration notice |

3. **Compute and check the GTIN** with `@bsv/dpp-profiles`:

   ```js
   import { gs1CheckDigit, parseGs1DigitalLink } from '@bsv/dpp-profiles'
   const data = '0952123456789'
   const gtin = data + gs1CheckDigit(data)
   console.log(parseGs1DigitalLink(`https://dpp.example.com/01/${gtin}/21/SN0001`))
   ```

   Expect `09521234567899`, `checkDigitValid: true` and `demonstration: true`.

4. **Choose a host that resolves the identifier**, such as your application. It should be a GS1-Conformant Resolver for GTINs that sends a browser to the passport page, or redirect every `/01/` request to one. Keep the name under a domain the brand controls: it becomes part of the identifier and cannot change after the first state.

   | Host option | Requirement |
   |---|---|
   | Your application | Resolve `/01/` paths as `gs1-digital-link@1` specifies, with the passport page at its own path as the item's `gs1:dpp` default; see [GS1 discovery](interoperability/gs1-discovery.md#do-you-need-a-resolver) |
   | Separate resolver | Your host redirects every `/01/` request with 307 to a resolver that holds the same records, with the passport page as the item's `gs1:dpp` default |
   | `id.gs1.org` | Answers only for GTINs whose licensee registered link targets with GS1, and for an item usually at GTIN level ([what registering with GS1 gives you](#what-registering-with-gs1-gives-you)) |

5. **Give each item its own serial** using the constraints above. `buildGs1DigitalLink` checks the GTIN and serial before building the identifier:

   ```js
   import { buildGs1DigitalLink, gs1CheckDigit } from '@bsv/dpp-profiles'

   const itemReference = '123456789'
   const data = '0952' + itemReference
   const gtin = data + gs1CheckDigit(data)
   console.log(buildGs1DigitalLink('dpp.example.com', gtin, 'SN0001'))
   ```

   Expect `https://dpp.example.com/01/09521234567899/21/SN0001`. The helper refuses a wrong check digit, serials longer than 20 characters and characters outside the set.

The [record model](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md) section 3 defines these rules. An application account is not a GS1 licensee; establish GTIN entitlement separately.

## What registering with GS1 gives you

A brand that licenses a GS1 Company Prefix registers links for its GTINs through its GS1 Member Organisation, such as a default link, a product page under `gs1:pip` and a passport under `gs1:dpp`. GS1's registry then answers for those GTINs at `id.gs1.org`, so anyone holding the GTIN, from any Digital Link carrying it, can discover the product at model level there.

| Request at `id.gs1.org` | Answer |
|---|---|
| A registered GTIN, `/01/<gtin>` | The links the licensee registered for that GTIN |
| An item, `/01/<gtin>/21/<serial>`, under a GTIN registered at GTIN level only | The GTIN's links, anchored at the GTIN: model information, not that item's passport (GS1-Conformant Resolver 1.2.1 §2.5.9) |
| A GTIN under 952 | 404: GS1 registers no links under the demonstration prefix |

Item-level resolution, one item's code reaching that item's passport, needs one of these:

- the brand's own resolving host in the data carrier, as step 4 of [get an identifier](#get-an-identifier) describes;
- a Member Organisation resolver that supports URI templates, building each item's target from the request (GS1-Conformant Resolver 1.2.1 §2.5.1);
- a Member Organisation resolver that delegates the brand's GTINs to the brand's own resolver with `gs1:handledBy`, keeping the item path (§2.8).

Some Member Organisation resolvers currently answer an item path only at GTIN level, so check what yours does with a serial before printing codes under `id.gs1.org`. Registration makes a product discoverable and records its licensee; it does not make a passport's states true, which only their signatures and proofs establish.

## Use the identifier throughout the request

Imagine two identical bags with different serial numbers. A genuine signature on the other bag’s history does not help this customer. Keep the address from the label before making a request. [Compare it with the result](learn/evidence-and-freshness.md#supply-the-expected-subject) and stop on `subject-mismatch`.

1. Keep the scanned or supplied identifier as the reader's expectation.
2. Discover a service and retrieve candidate records.
3. Check that the signed subject matches the expected identifier. The service URL says where to ask, not which product an answer concerns.

**A path alone is not a passport identifier.** Two hosts can carry passports for the same GTIN and serial. Use GS1-key lookup for a path:

| Input or result | Value and action |
|---|---|
| Path without host | `01/<gtin>/21/<serial>` names a product instance, not a passport |
| GS1-key query | `{"service":"ls_dpp","query":{"gs1Key":"01/<gtin>/21/<serial>"}}` |
| Response | Every passport the index holds for the key, each with its exact identifier |
| Verification | Verify each exact identifier and report its issuing host; never assume only your host exists |
| Complete example | `node examples/verify-passport.mjs 01/<gtin>/21/<serial> <index URL>` |
| Earlier-release index | Does not answer `gs1Key`; returns 400 with `Query must provide passportId or uid` |
| Earlier-release fallback | Ask for the full address, or look up the path under each trusted host |

GS1 Digital Link combines identification and a web address: the GTIN names the trade item, qualifiers such as serials an instance. A check digit tests structure, not entitlement.

For the first exercise, keep the fixture identifier's spelling through signing and verification. The [reader example](quick-start.md#check-the-test-passports-offline) handles it automatically. [GS1 discovery](interoperability/gs1-discovery.md) covers parsing and service selection for live input.

## When a host changes

The host is written into every state. Existing passports keep their original identifier; mint new passports under the new host.

| Action or outcome | Rule |
|---|---|
| Preserve old links | Keep the old host answering for as long as the passports matter |
| Redirect | Send each `/01/<gtin>/21/<serial>` path to the same path on the new host |
| Old host disappears | Links lapse, but passport identifiers and signed subjects do not change; an index still finds each passport by its original identifier |

## Source definitions

| Task | Source or guide |
|---|---|
| Choose a passport identifier | [Record identifier requirements](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md#L35-L54) |
| Use GS1 Digital Link or a demonstration identifier | [GS1 allocation and demonstration scope](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/record-model.md#L52-L54) |
| Locate a passport from that identifier | [GS1 discovery](interoperability/gs1-discovery.md) |
| Use the reference parsing and validation helpers | [Profiles package](packages/dpp-profiles.md) |

The [GS1-952-demonstration ledger row](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/conformance/manifest.json#L3258-L3278) is implemented. It records the demonstration fixture change; it does not establish that the live demonstration moved. Frozen historical fixtures remain available.

Host rewriting during discovery does not establish a signed subject binding. The [discovery source](https://github.com/bsv-blockchain/dpp/blob/5d6f53a3fcef7938984fb7ab80e26be476a7df2b/spec/gs1-discovery.md) keeps the DPP identifier rules and cites the GS1 resolver standard for resolution; use the [reader exercise](implement/roles/passport-reader.md) for the binding check.
