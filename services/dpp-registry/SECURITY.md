# Security boundaries

This development preview is for evaluation with public or synthetic evidence. Before an internet deployment, review the access model, resource limits, restore procedure, key custody and any sector-specific disclosure requirements. No production service or support commitment accompanies this code.

## Report a problem privately

Follow the [DPP security policy](../../SECURITY.md) and [report privately on GitHub](https://github.com/bsv-blockchain/dpp/security/advisories/new). Include the affected revision, runtime, observed impact and a minimal reproducer with synthetic inputs. Omit real claims, tokens, keys, database addresses and unredacted logs.

## Operator responsibilities

- Keep the demo on a trusted loopback interface. Its fixture keys are public. Its in-memory records and randomly generated exporter disappear on restart.
- Use authenticated TLS at the network boundary and restrict who can reach the HTTP process and database. Preserve encoded URL segments and pass the intended bearer header through the gateway. Avoid recording full identifiers, request bodies, authorisation headers and package contents in access logs.
- Isolate each disclosure group. Submission permissions bind an issuer and every passport on a claim. Read and export permissions cover the whole registry. Bearer controls provide access control only. Any recipient can redistribute the public evidence.
- Configure unique random credentials. Protect the operator identity, cursor key, database credentials and backups independently. The local file signer is available to the service process. It offers no hardware-backed key isolation. The server has no funded wallet.
- Keep the Node runtime, dependencies and base image current. Check the pinned image and installation on the target platform. Verify restored data against separately retained receipts. A database checksum can detect accidental changes but a privileged writer can recompute it.
- Enforce gateway quotas and process memory and CPU limits. Correlate errors using request IDs. Keep monitoring, incident response and availability arrangements with the operator.

## Reader responsibilities

Obtain the expected passport and operator identity independently. Use historical anchor keys only for commitments you are willing to trust. Confirm issuer authority, chain evidence and any sector requirements from appropriate independent sources. Treat incomplete evidence as unknown. Neither a service receipt nor a signed snapshot can establish global completeness. See [offline verification](docs/offline.md) for the individual results.
