# 1Color sector item examples

From the repository root, install and build the workspaces and cache the [pinned GS1 files](../README.md). Run the two [sector examples](../../../packages/dpp-protocol/test/oneColor/sectors.test.ts) with the funded General item, model and lot controls.

```sh
npm test -w @bsv/dpp-protocol -- test/oneColor/sectors.test.ts test/oneColor/funded.test.ts test/oneColor/model.test.ts test/oneColor/lot.test.ts
```

| Binding | GTIN | Serial |
| --- | --- | --- |
| `eu-battery@2` | `09521234002000` | `STAX10-2026-000001` |
| `eu-textile@2` | `09521234003007` | `AUR-2026-000001` |

The [test adapter](../../../packages/dpp-protocol/test/oneColor/sectors.ts) selects a bundled JSON-LD example and the trusted digest for its edition. It checks the item identity against the GTIN and serial, runs the binding's validation engine and retains the approved public projection. The reader accepts only that projection for that subject. A document cannot select its own binding.

Both request origins use the same test wallets and synthetic funding. Each produces the same signed `dpp-1color@8` history for a given example. Issuance creates one unit. A hold suspends movement, a release lifts that hold, a transfer changes the controller and retirement leaves zero units. Recipient evidence permits a complete continuity check. Withheld decisions leave public continuity incomplete. Settlement and spendability remain unknown.

The tests reject a mismatched serial, class, sector, binding digest, altered public projection or incorrect origin confirmation. The General reader refuses both editions. The examples use test commitments for restricted information. They establish no private disclosure, real-world custody, regulatory compliance, battery succession or textile repair history. They add no runtime profile, public sample route or production record version.
