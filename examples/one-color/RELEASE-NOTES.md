# Handover 1.0.0-preview.1

20 December 2026. Private implementation exercise for Node 22.19 or later. The reference build used Node 22.23.4 and npm 11.21.3.

This first handover combines the General reader, external lot reader, inspection and portable evidence, succession, writer and two local provider pairs. The input and report formats are provisional. Production record selection stays at v2. The exercise grants no permission to publish, broadcast or activate a new format.

| Component | Version and scope |
| --- | --- |
| `@bsv/dpp-protocol` | `0.0.0-1color.11` in `packs/reader.tgz`. Use the base export for the two historical readers and explicit `one-color` subpaths for the preview. |
| `dpp-1color-replay` | `0.0.0-1color.1` in `packs/replay.tgz`. Local writer, HTTP hosts, provider clients and synchronisation. |
| Credentials and profiles | `@bsv/dpp-credentials` 0.2.0-beta.7 and `@bsv/dpp-profiles` 0.3.0-beta.11 from npm. Credentials retain their own protocol dependency. |
| Token and wallet | `@bsv/sdk` 4.1.2, `@bsv/templates` 2.4.0, `@bsv/color-permission-module` 0.3.0 and `@bsv/wallet-toolbox-client` 2.18.0. |
| Providers | `@bsv/overlay` 2.8.2, `@bsv/overlay-topics` 2.0.4 and `@bsv/gasp` 1.3.11. |
| Validation | Ajv 8.20.0 and ajv-formats 3.0.1. The credentials package pins three GS1 EPCIS 2.0.1 files by URL, length and SHA-256. |

`consumer-lock.json` pins every installed package, including both local archives. `manifest.json` records the length and SHA-256 of each distributed file other than itself. The separate synthetic grant has its own digest. An internally consistent archive can still have an untrusted source. Authenticate its digest separately before executing any code.

The historical exercise retains the v1 fixture's declared skip for `anchor-tampered-bytes`. Its replacement case checks a supplied digest mismatch. The local replay requires loopback sockets and Node SQLite. All provider instances use the same implementation. Header roots, approvals, identities, time, permission responses and network observations are fixtures. No real wallet, public network, production authority, independent operator or third-party implementation has been verified by this run.
