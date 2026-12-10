# Written wire acceptances

This page records each implementing party's written decision on the wire shapes of the version 1.0 candidate edition, as [the first condition for declaring version 1.0](https://github.com/bsv-blockchain/dpp/blob/5dd12d0703354bbbcf8510c3869c4a74dee97206/GOVERNANCE.md#declaring-version-10) asks.

| Fact | Value |
|---|---|
| Edition | [`v1-candidate-5dd12d0`](../implement/editions/v1-candidate/README.md) |
| Source revision | `5dd12d0703354bbbcf8510c3869c4a74dee97206` |
| Archive SHA-256 | `19480df002a2e378315ef57be97de16d88493c915ccf46aa4d9c68bde5ac2b07` |
| Decision date | 10 December 2026 |
| Signed by | BSV Association, as maintainer of the reference implementation and of the attestation registry |

## Decisions

| Wire family | Identifiers | Reference implementation | Attestation registry |
|---|---|---|---|
| Native record, versions 2 and 1, and the upgrade | `dpp (record version 2)`, `dpp (record version 1)`, `native-baseline@2` | Accepted | Accepted |
| Native signed claim and its exact secured bytes | `dpp-lifecycle-v1`, `dpp-lifecycle-json-v1` | Accepted | Accepted |
| Generic anchor and its topic | `bsv-attestation-anchor-v1`, `tm_attestation`, `ls_attestation` | Accepted | Accepted |
| Historical anchors | `uora-anchor-v3`, `uora-anchor-v1`, `uora-anchor-v2`, `tm_uora_dpp`, `ls_uora_dpp`, `legacy-uora-json` | Accepted for reading | Accepted for reading |
| Managed acceptance, versions 2 and 1 | `managed-custody@2`, `dpp-managed-acceptance@2`, `dpp-managed-acceptance-v2`, `managed-custody@1`, `dpp-managed-acceptance@1`, `dpp-managed-acceptance-v1` | Accepted | Accepted |
| Publisher policy and index registration request | `dpp-index-registration@1`, `dpp-publisher-policy@1`, `publisherPolicy.publisherKeys` | Accepted | Accepted |
| Verification report, editions 2 and 1 | `reportVersion = 2`, `reportVersion = 1` | Accepted | Accepted |
| Capability documents and service declarations | `capabilitiesVersion = 1`, `attestation-registry 0.6.0`, `DPP overlay profile 0.14.0-draft`, `x-dpp-core-version = 1` | Accepted | Accepted |
| Portable evidence packages and exports | `dpp-evidence-package@1`, `pageVersion = 1`, `urn:bsv:dpp:native-evidence:1` | Accepted | Accepted |
| Product profiles and profile evidence | `general@1`, `general@2`, `eu-battery@1`, `eu-battery@2`, `eu-textile@1`, `eu-textile@2`, `battery@2`, `battery@3`, `battery@4`, `textile@1`, `textile@2`, `textile@3`, `textile@4` | Accepted | Accepted |
| Validator service requests and responses | `dpp-validator/1`, `POST /expand`, `POST /validate`, `GET /capabilities`, `GET /health` | Accepted | Accepted |
| Signed EPCIS lifecycle claim | `dpp-epcis-lifecycle@1`, `dpp-epcis-lifecycle-json@1`, `bsv-attestation-anchor-v1` | Accepted | Accepted |
| EPCIS source exchange, import and recovery records | `epcis-json@1`, `importVersion = 2`, `importVersion = 1`, `dpp-epcis-recovery (version 1)`, `epcis-vsc@1`, `epcis-vsc@2` | Accepted | Accepted |
| External credential representation and proof suites | `vc-di-ecdsa-rdfc-2019@1`, `ecdsa-rdfc-2019` | Accepted | Accepted |
| Parked EPCIS event credential and VSC profiles | `epcis-event-vc@1`, `vsc-draft-compat/0.1.0`, `vsc-seal-json-v1` | Accepted as parked | Accepted as parked |
| GS1 identifiers and resolver representations | `gs1-digital-link@1`, `gs1-identifier-discipline` | Accepted | Accepted |

## What an acceptance covers

- Each family is accepted as the edition's specification, contracts and fixtures state it, refusals included. A superseded or retired identifier inside a current family is read and no longer written.
- Historical anchors are recognised and read. Neither party writes them.
- A parked family stays in the fixtures. Neither party is obliged to produce or accept it.
- The HTTP operations are those of `contracts/overlay.yaml`, `contracts/registry.yaml` and `contracts/validator.schema.json` at the source revision. The four overlay routes the core profile takes from the upstream overlay contract, listing topic managers, listing lookup providers, liveness and readiness, are accepted as that contract stood at ts-stack revision `17269a945e87ef4e56a62264e04a4f58793dab93`.
- Two proposals in the edition are not covered: `managed-custody@3` and `untp-0.7.0-jose@1`. Each needs its own decision before a release selects it.

## Limits

- One maintainer signed for both parties, and one organisation maintains both. The record shows agreement on the shapes. It shows nothing about independence.
- A further implementing party adds its own column, against this edition or a later one. Until it does, its acceptance is outstanding.
- A change to an accepted shape needs a new written acceptance from each party that produces it ([implementing parties](implementing-parties.md)).
