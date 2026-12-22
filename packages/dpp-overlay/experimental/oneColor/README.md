# Recover a 1Color passport through two local overlays

This source-only trial exercises the [1Color readers and test wallets](../../../dpp-protocol/experimental/oneColor/README.md) with the existing DPP HTTP host, overlay engine, record stores and GASP transport. The published server still uses its existing admission and lookup rules. No wallet funds, external peers or public advertisements are involved.

## Publish and recover several passports

From the repository root with Node 22.23.4, install the locked dependencies with `npm ci --ignore-scripts` and run `npm run build`. Then run the local exercise below. The inspection test uses the pinned GS1 artefacts and may download missing files during set-up. No production credentials are needed.

```sh
npm test -w @bsv/dpp-overlay -- test/oneColor/colour.test.ts test/oneColor/providers.test.ts test/oneColor/network.test.ts
```

The [writer exercise](../../test/oneColor/network.test.ts) signs six independent deployments, three holds and three terminal receipts. It merges two rice lots and splits the result. It closes and reopens the writer's SQLite journal between the source closures and again after colour admission of the first child. The same signed child reaches the DPP index once. Until the remaining children and closure are available, the joint reader withholds the allocated quantity. The complete plan accounts for 2,700 kg of product and 300 kg of loss.

### Choose the providers

The [opt-in HTTP profile](../../../../contracts/one-color/overlay.yaml) extends the existing overlay transport on separate origins. The [schema](../../../../contracts/one-color/overlay.schema.json) fixes version `dpp-1color-overlay@1`. The [hosts](host.ts) bind only to loopback. Choose each origin, enrolments, editions, proof source and credentials independently. The [client](client.ts) accepts HTTPS or the explicit loopback test address, disallows redirects and limits reads to five seconds and 16 MiB. Public reads need no token. Submission and proof delivery have distinct bearer tokens.

Read `GET /capabilities` to check the role, network, profiles, topics, services, selectors and synchronisation method. The coverage value is the SHA-256 digest of canonical JSON. For colour it covers the sorted asset IDs. For passports it covers the sorted hashes of the public origin and edition settings and the sorted anchor keys, as defined by [passportScope](host.ts). Matching scope permits a pull. The receiver still applies its own pins and policies. A passport, an advertisement or a peer cannot enrol a new provider.

| Provider | Public reads | What to check |
| --- | --- | --- |
| Passport | `ls_dpp` with one of `passportId`, `assetId`, `genesis`, `recordId`, `subject`, `uid`, `gs1Key` or `relatedPassportId` | Verify all returned transaction bytes. A related lookup finds signed records referring to the named passport. A shared subject can span successive passports. Check every branch, approval and closure before accepting succession. |
| Inspection | `ls_attestation`, independently enabled for selected keys and enrolled subjects | Page by subject and outpoint. Verify the secured claim and source separately against the exact passport state. |
| Colour | `tm_color` discovers deployments. After seeding, query `ls_color_<assetId>` and name `tm_color_<assetId>`. | Issue `color-admission` and `color-spendability` version 1 separately. Use `txid_vout` asset IDs and `txid.vout` query points. A passport record uses `txid:vout`. Reconstruct each output from its BEEF. |

### Reading a colour submission

The [HTTP host](../../src/index.ts) returns the engine's STEAK unchanged. Read `X-Admission` for each requested topic separately. The [colour provider](colour.ts) uses the exact topic and transaction ID to distinguish a recorded spend from a failed submission.

| Header value | Meaning for this colour topic |
| --- | --- |
| `admitted` | The provider recorded the transaction. A spend may retain its predecessor in history with no eligible successor. Only `outputsToAdmit` identifies admitted outputs. |
| `duplicate` | The same transaction was already recorded on this topic. Repeating it leaves the log and membership unchanged. |
| `none` | No admission was recorded. Check for a missing predecessor or competing spend before retrying the original bytes. |

An invalid successor can consume a unit too. Verify the signed DPP operation and the evidence below before treating a spend as a retirement. The original wallet and operator preview.1 kits retain the earlier diagnostic. They can report `none` for recorded consumption.

### Recover a submission after a partition

After an interrupted network send, use [advance](delivery.ts) to query the signed transaction ID. Once the writer has network evidence, call [reconcilePair](reconcile.ts) with the journal key, two independently selected pairs of public clients, the local enrolment and the trusted header source. This optional recovery step persists a hold before reading either site. It never signs or submits. Each site must supply the ordered passport history, the per-asset transaction log and matching historical and current colour results.

| Decision | What the host can do |
| --- | --- |
| `behind`, `offline` or `invalid` | Keep the hold. Check coverage, synchronise missing history or restore access, then repeat both reads. A stale or superseded read also leaves its check unresolved. |
| `competing` or `blocked` | Preserve both signed transactions. Check inclusion against trusted headers, resolve any disputed ancestors and repeat the two-site check. A provider count cannot decide which spend won. |
| `confirmed` | The pair confirmed the interrupted step. Continue with the next delivery step if one remains. Discovery still needs per-asset admission. |
| `retry` | The original destination and a second site both lack the transaction and match the prior history. Use `advance` at the original origin for the retained bytes. An older ticket without an origin needs positive evidence to settle here. |
| `clear` | The pair agrees and no pending overlay answer needs repair. Read `writer.status(key).currentUnit` separately. Retirement, unrecognised deployments and incomplete allocation can still leave no usable unit. |

The [partition tests](../../test/oneColor/partition.test.ts) use loopback hosts, synthetic roots and a simulated network. From the repository root after the workspace build, run the following to capture only public test identifiers, observations and counts. Omit the environment variable for an ordinary test run.

```sh
results="$(mktemp -d)"
DPP_1COLOR_PARTITION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/partition.test.ts
```

The original preview.1 archives keep their reviewed writer behaviour. Use the current checkout for this exercise.

### Recover linked rice lots

The [allocation partition tests](../../test/oneColor/allocationPartition.test.ts) interrupt a split of the lot produced by an earlier merge. Use `resumeAllocation` after reopening the mill journal. Reconcile the returned requests by key, preserving each signed transaction and ticket. Recheck earlier requests first. An already admitted retirement must still appear after its source hold. Resolving the hold leaves any separate review of the retirement pending.

The writer checks for a competing spend of the reserved funding coin before accepting a passport deployment. A rival deployment can use the same coin under a different asset ID. Keep the original enrolment and the verified rival bytes. Even two matching sites cannot override verified inclusion of the rival.

When the original child is recovered, recognise its deployment locally before continuing the plan. Query the remaining work again. Withhold quantities while any linked history is disputed or a required issue, receipt or closure is missing. A later disagreement about one child also affects the other children. The exercise uses net grams, a simulated network and scripted holder wallets. The sites share one administrator.

The optional reports include the two alternative signed fixture transactions for offline verification. The recovered transaction IDs refer to the [signed sequence](../../../dpp-protocol/test/oneColor/allocation/sequence.json). The reports exclude wallet packets, service credentials and journal files.

```sh
results="$(mktemp -d)"
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationPartition.test.ts
```

### Restore the mill from backup

The same [exercise](../../test/oneColor/allocationPartition.test.ts) deletes the working SQLite file and rebuilds it from [separately retained changes](../../../dpp-protocol/experimental/oneColor/README.md#recover-a-mill-after-losing-its-working-journal). The original wallet, passport pins, protected witness and simulated network survive. The archive and witness are private files on the test host. This tests logical separation under one administrator.

Read `writer.requests()` in order after restoration. For previously observed transactions, call `reconcilePair(writer, key, [a, b], enrolment, headers, network)`. It checks the network status of that transaction and both histories on each site. An unknown network result or an unavailable site keeps the request on hold. A later spend already at one index must match its exact signed bytes. Checking its predecessor cannot settle the later ticket.

For a send with no network reply, use `advance` to query the original transaction ID. For a lost wallet reply, recover the wallet result before delivery. Read `resumeAllocation` again after each interruption. Keep linked quantities unavailable until the signed plan, issues, receipt and closures agree.

| Report | Interruption | Expected outcome |
| --- | --- | --- |
| `current-backup.json` | Lost X1 passport reply | Confirm the existing ticket after fresh checks. |
| `older-backup.json` | X2 sent after the copy was taken | Require the later changes and query the original send once. |
| `disputed-backup.json` | Rival inclusion after the copy was taken | Keep X2 unsigned even when both providers serve X1. |
| `retirement-backup.json` | M retired at the colour service only | Check the original hold and finish the missing passport delivery. |

### Recover without the original witness

The [checkpoint exercise](../../test/oneColor/allocationCheckpoint.test.ts) deletes both the working database and its witness. It uses the [separately protected checkpoint](../../../dpp-protocol/experimental/oneColor/README.md#rebuild-a-lost-mill-witness) and retained archive. The wallet, independently pinned expectations, headers and two provider sites remain available.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millCheckpoint.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationCheckpoint.test.ts
```

1. Load the signed split approval and the original requests from the rebuilt journal. Reconcile observed requests in order with fresh network and provider checks.
2. If X2 is still signing, request the original wallet result. Both sites may be empty while the wallet already holds the signed issue. If the network send was recorded, query the exact transaction ID before further delivery.
3. Check that inclusion of a competing X1 still blocks X2 even when both sites show the original X1. After a second loss following completion, verify both receipts and all twelve original transactions. Only X1, X2 and D carry available quantities.

The four reports record outcomes and transaction IDs. They omit the private archive, wallet results and checkpoint contents. The network and wallets are simulated and the services share one administrator.

### Resume a split in a new process

Run the [portable archive tests](../../../dpp-protocol/test/oneColor/millArchive.test.ts) and the [two replacements](../../test/oneColor/allocationPortable.test.ts) from a built checkout with the repository's Node version.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millArchive.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationPortable.test.ts
```

1. The wallet signs X2 and the answer is lost. The mill [seals the changes](../../../dpp-protocol/experimental/oneColor/README.md#move-a-mill-to-a-fresh-host). The test removes its working database, witness, archive, index and fixed backup.
2. A fresh process reconstructs the split from the encrypted packet using independent settings and the protected device. It checks the first nine requests against the test network and both live passport and colour sites. The first status read is unknown. X2 stays reserved and D stays unsigned when the original wallet result is unavailable.
3. That process seals its own updated archive and exits. After removal of its storage, the [next process](../../test/oneColor/millReplacement.ts) repeats the checks and obtains the original X2 result separately. It finishes D, records the result receipt, retires M and checks all six histories against both sites.

`portable.json` records request IDs, observed transaction IDs, counts and allocation results. Keep the packet, trusted settings, receipt, wallet answer and service credentials private. This trial uses new Node processes, synthetic funding and headers, scripted wallets and two loopback sites under one administrator. Physical wallet recovery and independent operation remain untested.

### Recover during an interrupted archive upload

The [interrupted upload trials](../../test/oneColor/allocationRetention.test.ts) start with a confirmed archive through X1. The original host and then its first replacement lose their working files. Both replacements use the [holder's encrypted changes](../../../dpp-protocol/experimental/oneColor/README.md#retain-changes-between-archives), current settings, the protected checkpoint and the same older packet.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millRetention.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts
```

| Report | Evidence required to continue |
| --- | --- |
| `sign-retained.json` | The upload failed before storage. X2 stays reserved until the original wallet supplies its signed result. |
| `send-retained.json` | Storage accepted the packet but its reply was lost. Query the original X2 ticket. An unknown status keeps the split suspended. A later positive observation lets delivery continue without resending. |

Each replacement checks the nine earlier requests at both sites. The first replacement produces no new full archive. The second must recover its predecessor's checks and repeat them before finishing. Both trials use local directories and scripted services on one computer. Neither establishes off-site durability or independent operation.

### Recover after losing both local copies

Run the [store checks](../../../dpp-protocol/test/oneColor/millReplica.test.ts) and the [separate process trials](../../test/oneColor/allocationRetention.test.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millReplica.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t replica
```

The [store process](../../test/oneColor/millStoreWorker.ts) holds encrypted objects in its own directory. The writer must receive a signed acknowledgement for the recorded attempt before wallet funding and for the ticket before sending. The store gets a fresh challenge each time. The delivery adapter checks the original ticket after a lost acknowledgement. An explicit absence permits a retry with the retained transaction. An unknown answer keeps the request pending.

The `sign-replica.json` and `send-replica.json` trials delete the working and holder files, then [reconstruct the holder](../../../dpp-protocol/experimental/oneColor/README.md#recover-without-the-holder-file) from the independently selected store. The test drops its reply after the first replacement copies its checks. That replacement also loses both files. The next process must retrieve exactly those changes and obtain a fresh acknowledgement before continuing. The reports count changes since the last confirmed archive. No encrypted object, wallet reply or credential belongs in the reports.

All processes run under one administrator on one computer. The test exercises separate process memory, file loss and interrupted replies. Physical separation, independent operators and live network delivery remain untested.

### Interrupt a mill store replacement

Run the [holder approval checks](../../../dpp-protocol/test/oneColor/millReplacement.test.ts) and both X2 trials from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millReplacement.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t replacement
```

The [transfer worker](../../test/oneColor/millTransferWorker.ts) has no signing callback. It uses a [holder permit](../../../dpp-protocol/experimental/oneColor/README.md#replace-an-unavailable-mill-store) and a separate process for each store. The relay makes the first store unavailable, then restores the connection while the decision is pending.

| Report | Where the worker stops | What the new worker must prove |
| --- | --- | --- |
| `sign-replacement.json` | After one encrypted change reaches the successor | Repeat the upload from the holder file. Verify both changes, their manifest and the earlier archive. Keep the original wallet request open. |
| `send-replacement.json` | After the successor signs, before the reply arrives | Recover without the holder file. Read all four changes and the manifest, obtain a fresh acknowledgement and check the earlier archive. Query the original network ticket. |

In both trials the original store still has the previous manifest after a new writer takes over. It cannot restore a stale holder. The two host losses and the transaction checks above still apply. The reports count distinct encrypted objects per transfer attempt and changes per acknowledgement. All identities and traffic are fictional, with one administrator on one computer.

### Recover after losing a full archive store

Run the [two-store checks](../../../dpp-protocol/test/oneColor/millArchiveCopies.test.ts) and the [archive process trial](../../test/oneColor/millArchiveTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millArchiveCopies.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t archives
```

The relay stops the [publisher](../../test/oneColor/millArchiveWorker.ts) after the first store signs in `sign-archives.json` and after the second signs in `send-archives.json`. In both cases the worker stops before the reply reaches it. The holder must still have all 97 changes through X1. A fresh worker with encryption disabled retries the [same full packet](../../../dpp-protocol/experimental/oneColor/README.md#keep-two-copies-of-the-full-mill-archive). Both stores must confirm it before the holder drops those changes.

During X2 a newer upload loses its final response. The first archive process then shuts down and removes its files. Offering the newer packet alone must fail before a recovery directory is created. The surviving store supplies the exact earlier packet during replacement of the recent-change replica and once for each host rebuild. Both trials require a fourth read before the second rebuild to verify the [provider rechecks](#stop-after-copying-provider-rechecks) and any [subsequent network answer](#stop-after-copying-x2-and-the-completed-split) awaiting acknowledgement. Both reports retain the original requests, transaction IDs and allocation checks. The separate processes run on one computer under one administrator.

### Interrupt a full archive replacement

Run the [replacement checks](../../../dpp-protocol/test/oneColor/millArchiveReplacement.test.ts) and [process trials](../../test/oneColor/millRepairTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millArchiveReplacement.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t repair
```

The holder [approves one archive replacement](../../../dpp-protocol/experimental/oneColor/README.md#replace-a-full-archive-provider) after losing the primary and the final acknowledgement of a newer upload. The worker must use the older confirmed packet. The relay stops it before returning a reply from the successor.

| Report | Interruption | Restart |
| --- | --- | --- |
| `sign-repair.json` | The successor has stored the packet. X2 still needs the wallet answer. | Reopen the holder file and verify the 97 archived changes plus two later changes. |
| `send-repair.json` | The successor has signed. X2 still needs a network observation. | Remove the holder file and rebuild it from the replica. Verify the 97 archived changes plus four later changes. |

Both trials prepare a recovery from the survivor during the interruption. A fresh worker loads the protected permit, repeats both challenges and replaces one signer. A store with the retired identity cannot publish during or after repair. The recent-change store is then replaced separately. Both host recoveries and all twelve transaction checks still run.

After completion, remove the host again. Using the [independent fixture pins](../../../dpp-protocol/test/oneColor/allocation/sequence.json), the new host recovers 97 archived changes from the successor and 77 later changes from the replica. Taking over adds one change to reopen the twelve transaction checks. Both archive stores confirm the new 175-change packet. After the survivor shuts down and local files are removed, the successor supplies the new packet. The final rebuild changes the writer generation and keeps all twelve checks pending at change 175. All stores, test wallets and provider sites run under one administrator on one computer.

### Lose a signer before the first receipt

Run the [protocol tests](../../../dpp-protocol/test/oneColor/millFirstArchive.test.ts) and [archive process trials](../../test/oneColor/millArchiveTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millFirstArchive.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t initial
```

The relay stops the first publisher before returning a signed reply. The first archive store then shuts down permanently. The holder [approves a new first publication](../../../dpp-protocol/experimental/oneColor/README.md#replace-a-signer-before-the-first-receipt) with the successor and survivor. The relay interrupts that publisher as well.

| Report | Original attempt | Replacement attempt |
| --- | --- | --- |
| `sign-initial.json` | Only the lost store signed. The survivor has no packet. | Stop after the successor writes. Keep the holder file. |
| `send-initial.json` | Both stores signed. The survivor has an unconfirmed packet. Recreate the holder file from the replica. | Stop after both signatures, before the final reply reaches the publisher. |

In both trials, recovery still needs all 97 changes and reads no full archive. A fresh worker loads the protected approval, checks the staged bytes and repeats both writes, reads and challenges. The first receipt now covers all 97 changes. The trial then interrupts X2, loses the new primary, replaces the recent-change replica and recovers twice from the survivor. The twelve original transactions and their allocation checks must agree throughout. All processes run on one computer under one administrator.

### Interrupt the replica update after publication

Run the [protocol checks](../../../dpp-protocol/test/oneColor/millReceiptRecovery.test.ts) and [process trials](../../test/oneColor/millReceiptTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millReceiptRecovery.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t receipt
```

Both archive stores confirm a new full packet while X2 is unresolved. After the receipt commits, the relay stops the publisher during its update of the recent-change replica. Remove the first archive store, the writer host and the holder file. A readable older manifest must fail before either recovery proceeds.

| Report | Interruption | First replacement |
| --- | --- | --- |
| `sign-receipt.json` | Before the replica receives the new manifest | Verify 99 archived changes, restore and confirm the exact manifest, then wait for the original X2 wallet result. |
| `send-receipt.json` | After the replica signs, before its reply arrives | Read and confirm the existing manifest without rewriting it. Recover 101 archived changes and query the original X2 ticket. |

The [recovery procedure](../../../dpp-protocol/experimental/oneColor/README.md#recover-after-the-receipt-commits) uses the surviving archive for the rebuild. After the first replacement loses a further acknowledgement and its files, the second host must recover the same packet and all subsequent checks. Both paths preserve the original twelve transactions. The stores, providers and wallet are scripted services under one administrator.

### Replace a lost replica during publication

Run the [replacement checks](../../../dpp-protocol/test/oneColor/millReceiptReplacement.test.ts) and [handover trials](../../test/oneColor/millReceiptHandoff.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millReceiptReplacement.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t handoff
```

Repeat the interrupted publication above and also remove the original replica and its storage. The holder approves an empty successor. Each transfer worker must verify the confirmed packet on the surviving archive before contacting the destination. The relay terminates the worker after the store acts and before it receives the reply.

| Report | Interruption | Required result |
| --- | --- | --- |
| `sign-handoff.json` | Stop after writing the manifest covering 99 changes. | A fresh worker reads the saved decision, checks the existing copy and obtains a new signature. X2 still needs the original wallet result. |
| `send-handoff.json` | Stop after writing to the first candidate. Approve a different empty successor and stop after it confirms the 101-change manifest. | Reject the first permit. A fresh worker repeats the challenge without rewriting the copy. X2 still needs the original network observation. |

Both trials reject a returning signer during the transfer and after activation. The [rebuild](../../../dpp-protocol/experimental/oneColor/README.md#start-with-an-empty-successor) loses another acknowledgement and host before a second replacement completes the split. The reports record the order of reads, writes and challenges. Private packets and signing responses stay out of the reports. All processes run under one administrator with fictional wallets and a simulated network.

### Stop a writer just after takeover

Run the [takeover checks](../../../dpp-protocol/test/oneColor/millTakeover.test.ts) and [process trials](../../test/oneColor/millTakeoverTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millTakeover.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t takeover
```

The first replacement suspends requests for reconciliation. Recovery must refuse an older replica until this edit reaches the store. After that copy, a separate process takes over the unchanged history. The relay stops it before its first check or upload and removes its working directory and holder file. The previous writer must still be unable to read or replicate. Remove its files too.

| Report | Confirmed archive | Later changes to verify | Outstanding evidence |
| --- | --- | --- | --- |
| `sign-takeover.json` | 97 changes | 3 including the suspension | Original X2 wallet result |
| `send-takeover.json` | 97 changes | 5 including the suspension | Network observation for X2 ticket one |

The [next recovery](../../../dpp-protocol/experimental/oneColor/README.md#recover-immediately-after-takeover) must prove the entire history before sending the new encrypted manifest. After a further lost acknowledgement and host failure, a fresh writer repeats the original checks and resolves X2 before issuing D. Only the order of operations and public trial results appear in the reports. All services run on one computer with fictional wallets and a simulated network.

### Stop after the suspension reaches the replica

Run the [protocol checks](../../../dpp-protocol/test/oneColor/millSuspension.test.ts) and [process trials](../../test/oneColor/millSuspensionTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millSuspension.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t suspension
```

The replacement reopens ten requests and starts its first copy. The relay reads the last change back from the store and stops the worker before replying, so the manifest never leaves the worker. Remove its directory and holder file. Check that the previous writer cannot read or replicate, then remove its files too.

| Report | Confirmed archive | Changes copied before the stop | Outstanding X2 evidence |
| --- | --- | --- | --- |
| `sign-suspension.json` | Through 97 | 98 to 100 | Original wallet result |
| `send-suspension.json` | Through 97 | 98 to 102 | Observation for the original network ticket |

For each position in the copy, withhold that change and then substitute another one. Each attempt must stop before sending the manifest, requesting confirmation or creating the holder file. With the original objects restored, [verify the history](../../../dpp-protocol/experimental/oneColor/README.md#recover-a-copied-suspension) before repairing the index. A further lost acknowledgement and host failure must leave X2 suspended until its own evidence arrives. The wallets, two provider sites and network are local simulations under one administrator.

### Stop after copying provider rechecks

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millRechecks.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t rechecks
```

The replacement suspends ten requests, receives an unknown network answer on its first read and checks the nine earlier requests at both local sites. Each check compares the passport history and per-asset colour history. Stop the replacement after the replica stores the last change and before it receives the manifest. Remove both hosts' files, including their holder copies.

| Report | Archive ends at | Changes copied | X2 still needs |
| --- | --- | --- | --- |
| `sign-rechecks.json` | 97 | 98 to 119 | The wallet's original signed transaction |
| `send-rechecks.json` | 97 | 98 to 121 | The network status of the original transaction |

Withhold and substitute each change in turn. All 92 attempts must stop before any repair, confirmation or holder creation. Restore the exact bytes and [check the full history](../../../dpp-protocol/experimental/oneColor/README.md#recover-copied-provider-rechecks). Replay all nine earlier replies against the new writer. It must reject them, repeat both sites' checks and keep X2 and the split suspended. Lose the next acknowledgement and host, then finish with the original X2 evidence. Check that all twelve transactions were funded, signed and sent once each. These sites, wallets and network run locally under one administrator.

### Stop after copying X2 and the completed split

Run the [wallet and network trials](../../test/oneColor/millSuspensionTrial.ts) and [final recovery](../../test/oneColor/millClosureTrial.ts) from a built checkout.

```sh
results="$(mktemp -d)"
npm test -w @bsv/dpp-protocol -- test/oneColor/millAnswers.test.ts
DPP_1COLOR_ALLOCATION_OUTPUT="$results" npm test -w @bsv/dpp-overlay -- test/oneColor/allocationRetention.test.ts -t answers
```

| Report | First stop after archive change 97 | Final stop after retiring M |
| --- | --- | --- |
| `sign-answers.json` | 23 changes including the original X2 wallet response | 96 changes |
| `send-answers.json` | 25 changes including an unavailable answer on ticket 1 | 98 changes |

Stop each worker after the last change reaches the replica and before it sends the index. Delete the host files. [Recover the original answer](../../../dpp-protocol/experimental/oneColor/README.md#recover-copied-wallet-and-network-answers), reject the nine old replies, lose the next acknowledgement and rebuild again. Both rebuilds must retain the same signed X2 bytes. Only a fresh network observation can settle the original ticket.

After the final stop, reject the old lot pins and obtain the approved list including D. Withhold and substitute each change at the first stop and each of the last eight changes at the final stop. All 128 attempts must fail before repair. With the exact history restored, check all twelve requests again at both local sites. The final worker must verify 2,700 kg of product and 300 kg of loss without funding, signing or sending anything. This exercise uses one administrator and fictional data.

### Delivery and recovery

1. The [delivery adapter](delivery.ts) advances one durable writer step at a time. The host owns the network hand-off. An acknowledgement or queued status leaves the request pending. A separate transaction-bound observation of `SEEN_ON_NETWORK` or `MINED` without a competitor establishes visibility. Inclusion needs a verified Merkle path. An explicit absence permits retry of the same bytes. An unknown answer leaves the ticket open.
2. For an issue, discover the deployment before looking up per-asset admission. For a retirement, verify the exact consuming transaction, prior admission and absence of the prior unit from current results. Check DPP admission by record outpoint. After a lost reply, query the original ticket before resubmitting. Two independently selected routes must meet the writer's freshness and agreement rules before use. A withdrawn proof or competing spend blocks use pending reconciliation.
3. [Passport synchronisation](sync.ts) pulls the public DPP and optional anchor graphs by GASP. For each passport, `exportPassport` follows `GET /history` cursors and checks one snapshot's ordered inventory against `POST /lookup` and the local reader. Repeat the read on a changed snapshot. The public export contains signed transactions, their output indexes and BEEFs. Private grants, approvals, acceptance decisions and claim documents stay with their custodians.
4. The [colour provider](colour.ts) validates deployments, transfers and authority independently. It uses the SDK overlay engine, the 1Color and BSV-21 templates and the BRC-162 ledger. A fresh peer replays `GET /one-color/history?assetId=…`, including spends with no eligible successor. DPP and colour peers repair missing entries and ingest later proofs even for known, spent records. A shorter history is reported. It cannot restore a spent output.

The [provider tests](../../test/oneColor/providers.test.ts) cover replacement, independent inspection, a checkpoint ahead of storage and a spend outside DPP. The [colour tests](../../test/oneColor/colour.test.ts) cover binary and legacy scripts, non-zero legacy deployment indexes, mixed transfers, authority, explicit burns and repeat delivery.

The trial accepts up to 64 preconfigured assets per origin, 500 records per passport or colour log and 500 matching outputs per lookup. Anchor repair reads pages of 100 up to 500 per subject. Large responses can reach the byte bound first. The hosts use in-memory stores. The test runs separate listeners on one machine, a simulated network, deterministic test keys and synthetic headers. It checks recovery from a surviving peer. It does not demonstrate public SHIP or SLAP discovery, an independent wallet or operator, full token-provider conformance, live inclusion, rollback of every surviving copy or production capacity.

## Inspection after shutdown

After the workspace build, run `npm test -w @bsv/dpp-overlay -- test/oneColor/inspection.test.ts`. The [two operators](../../test/oneColor/inspection.test.ts) synchronise the held passport through `tm_dpp` and separately synchronise an observer's anchor through `tm_attestation`. After the primary closes, the replica supplies the passport and an inclusion proof for the anchor. Without the claim body the inspection remains unknown.

Supply the [independently retained inspection](../../../dpp-protocol/oneColor/README.md#verify-an-independent-inspection) to check the observer, applicable state, source and commitment. The passport lookup still returns the original held history. The test uses local headers, an independently configured anchor service identity and the existing attestation topic and lookup service.

## Model and lot lookup

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/passport.test.ts`. Two operators synchronise the [General model](../../../dpp-protocol/oneColor/README.md#follow-a-general-model) and [fictional lot](../../../dpp-protocol/oneColor/README.md#verify-a-fictional-external-lot) independently after transfer and retirement. Both routes retain the exact subject. Each lot operator and the verifier open their own copies of the rules. An operator missing the bundle refuses admission. The second operator can still return the complete signed history after the first stops. The headers and colour provider are simulated.

## Delegated corrections

The [two-operator test](../../test/oneColor/passport.test.ts) replays a delegated care correction after withdrawal. Each operator starts with independently supplied verification settings and signed evidence. Without the execution observation the second operator retains the earlier history. With that evidence it can verify the correction, synchronise the remaining records and serve them after the first operator stops.

GASP exchanges the transaction history. Supply grants, status statements, execution observations and private acceptance decisions separately. The portable holder settings can retain the observer and status digests. They grant no permission to act and cannot establish that a restored status is current. See the [evidence format](../../../dpp-protocol/oneColor/README.md#verify-delegated-corrections-and-revocation).

## Restoring a restricted passport

The [shutdown exercise](../../test/oneColor/recovery.test.ts) moves an inactive unit under the [exceptional transfer rules](../../../dpp-protocol/oneColor/README.md#verify-an-exceptional-transfer). With the first operator and original wallet offline, the recipient restores from the surviving operator, a separately verified colour output, trusted settings and private acceptance records. The old holder cannot restore the new unit. A later hold appears alongside both inherited holds when a replacement operator synchronises. The new wallet receives no automatic access to the former holder's encrypted evidence.

## Restoring a passport with fee inputs

The [funded history](../../../dpp-protocol/oneColor/README.md#verify-wallet-funding-and-change) keeps the passport at output zero. GASP follows input zero to the previous record. Fee inputs can spend change from older records or coins outside the topic. Each operator must obtain the fee terms independently and have the external parent bytes for verification. The holder settings can retain the agreed terms. Obtain parent transactions separately.

The [wallet test](../../test/oneColor/funding.test.ts) restores a transfer with three inputs. The replacement wallet needs all three parents, including an external coin obtained as AtomicBEEF. It receives a synthetic BRC-29 payment, then requests a hold with one passport output. Wallet Toolbox selects the ordinary coin, adds one change output and signs the funding input. The test derives the change lock independently from the wallet's pending remittance, verifies both signatures, reopens the journal and checks the original packet. It uses a local header source and blocks outbound submission.

## Run from the repository root

Use the Node version in `.nvmrc` and the installed workspace dependencies. Build the workspaces once before the first run.

```sh
npm run build
npm run typecheck -w @bsv/dpp-overlay
npm run test -w @bsv/dpp-overlay -- test/oneColor
```

The [tests](../../test/oneColor/passport.test.ts) start HTTP servers on loopback with separate in-memory stores, ports and submission credentials. They close the listeners after each test. The two operators share a test process, synthetic header roots and one trust configuration. A scoped test transport maps the named peers to those local listeners.

## Which facts can the reader establish?

- **Origin.** Each operator knows the trusted deployment, issuer, publisher, subject, destinations and profile edition independently of the submitted history. Two deployments with different funding can both be valid Bitcoin transactions. Only the expected deployment identifies this passport.
- **Spending.** BSV enforces a single spend of each UTXO. The [topic manager](passport.ts) verifies the signed history and requires the engine's exact admitted predecessor for a new successor. It retains spent records. Operators can see conflicting proposals before inclusion. Index arrival order cannot decide which spend stands on the chain.
- **History.** In this trial `tm_dpp` admits one pinned asset. `ls_dpp` accepts one of `passportId`, `assetId`, `subject` or `recordId`. A record ID uses `txid:index`. A wallet query uses `txid.index`. The asset ID is the deployment transaction ID followed by `_0`. The trial rejects histories beyond the bounded lookup limit and excludes linked replacements.
- **Current unit.** The [reader](verify.ts) verifies BEEF, the actual output positions and the public DPP history. It separately checks historical colour admission and current spendability against those same transaction bytes. A current unit can still be subject to a hold or an invalidation. The [two-operator test](../../test/oneColor/passport.test.ts) replays the [BIKE-07 history](../../../dpp-protocol/oneColor/README.md#replay-a-formal-invalidation-and-review) through five synchronisation points. Both operators agree on open findings and holds. A simulated colour provider reports the current unit even while the passport is invalid. Private acceptance, action authority, service trust and freshness require separate checks.
- **Retirement.** A signed terminal receipt can remain discoverable after the last token output is spent. A missing live unit alone cannot establish retirement. The reader reports inclusion only for records with a verified Merkle path of their own. Deliver a late proof to each operator that needs it.
- **Wallet recovery.** A proof can end the public BEEF before the input transaction. The permission module needs that input to check the unlocking script. The first trial matched a retained AtomicBEEF to the public record. The empty-wallet trial below reconstructs the input from verified history when possible.

## Portable wallet recovery

For a [direct issue](../../../dpp-protocol/oneColor/README.md#verify-direct-issuance-to-a-different-holder), keep the original `ISSUE` custody instructions, the holder's private acceptance and independent evidence of the funding input. The [recovery test](../../test/oneColor/recovery.test.ts) restores a directly issued unit from the second operator after the first stops. The holder approves a new hold using the original spending key. The successor uses a destination derived with the final asset ID. Missing acceptance or funding evidence prevents restoration. The public DPP topic does not distribute these private receipts.

For a [managed passport](../../../dpp-protocol/oneColor/README.md#verify-managed-custody-and-exit), retain the original custodian and controller pins. Before exit only the custodian can restore the unit. After exit the personal wallet needs the new custody instructions, the custodian's original acceptance and the personal wallet's exit acceptance. The public overlay carries neither private decision. The test restores from the second operator after shutdown, spends the unit and also exercises onward transfer to a new wallet. A fresh operator then synchronises the resulting history.

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/recovery.test.ts` after the workspace build. The [scenarios](../../test/oneColor/recovery.test.ts) close the original server and delete the old test wallet database. The replacement has empty storage, the same independently supplied test identity and the wallet's trusted service configuration.

1. The [wallet host](recovery.ts) encrypts a copy for itself using the wallet API. It contains the exact record ID, custody instructions and signed acceptance receipts. The test supplies the issuer-authorised origin and trust settings separately. The copy cannot recover a lost key or provide the full public history on its own.
2. The surviving operator provides signed history. A separate provider supplies historical colour admission and current spendability. The wallet verifies continuity, approvals, the holder and the exact unspent output. A superseded copy, unresolved dispute or insufficient provider evidence blocks import. Keep the last known dispute independently of the copy.
3. For an update or transfer, the first input spends the preceding transaction in the verified history. For an original deployment, retain or independently retrieve its funding transaction and keep the original `ISSUE` derivation. The trial needs a verified inclusion proof of the current record to restore without submitting anything. This condition applies to this import path only.
4. The [Wallet Toolbox host](../../test/oneColor/toolbox.ts) verifies and caches the proof with its storage provider. It sends the receipt with its input to the permissions manager through `internalizeAction`. This needs wallet-side integration. An application cannot assume that a BRC-100 wallet exposes that proof cache. Without the cached proof the tested toolbox attempted to resubmit the receipt. The local service rejects every submission attempt.
5. The wallet asks for a specific restore approval and rechecks current evidence. A hold remains in force. An onward transfer requires the new recipient's own acceptance, an authorised publisher and a separate spending approval. The new holder can then sign a permitted update.

The encrypted copy is private and specific to the recorded output. Refresh it after each change in this trial. A protected provenance record and its independently wrapped key are kept separately. The next holder receives no automatic access. A missing required document leaves that part of handover incomplete even if custody has moved. No production backup format or retention policy is defined here.

## Publisher continuity

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/publisher.test.ts` to repeat the [publisher tests](../../test/oneColor/publisher.test.ts). They reuse the [shutdown scenario](../../test/oneColor/recoveryScenario.ts) with the original publisher unavailable.

- The restored holder keeps the same output when the only publisher is offline. An available stranger cannot countersign a change. The wallet can verify earlier records without live permission to write.
- A standby appointed before shutdown can countersign an onward transfer and the recipient's hold. In a separate case the policy authority retires the first key and appoints the second after shutdown. Both paths use the original asset and require recipient and holder decisions.
- A fresh peer verifies the four records with its own copy of the [policy evidence](../../../dpp-protocol/experimental/oneColor/README.md#publisher-continuity). With a missing observation the peer withholds the transfer. It can admit the original transaction after receiving the evidence.

The fixtures supply the signed policy history, trusted observation times and digests separately from GASP and the encrypted wallet copy. The tests simulate publisher availability with distinct local signers. They do not demonstrate independent administration, automatic discovery, trusted time distribution or production key rotation.

## Independent recovery of publisher evidence

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/authority.test.ts` from the repository root. The [outage tests](../../test/oneColor/authority.test.ts) start each new [verifier](authority.ts) with the expected passport, ordinary trust settings, separately trusted policy authority and observer identities, a freshness limit and configured service addresses. Its policy chain and observation table start empty.

1. Before shutdown, the test observer signs one public `dpp-evidence-package@1` for each execution. Its only file is `authority/publisher-observation.json`. The statement binds the observed time and policy digest to the exact signed outpoint. The manifest binds the passport and deployment. The observer keeps its signing key separate from the archive and the publishers.
2. The verifier fetches the signed chain from the reference index's `GET /publisher-policy` route. It derives record IDs from verified BEEF, fetches each retained package and checks the expected signer, inventory, scope and history. The wallet repeats the checks after the restore prompt. A new peer also needs these inputs before admitting records through GASP.
3. For a new action the host requests a fresh, signed response to a random challenge. The verifier checks the policy digest and time window. The wallet repeats the request after consent. A missing live response leaves verified history available. A policy fork or incompatible signed observation blocks further use of that verifier pending reconciliation.

The record archive and challenge routes are loopback test fixtures. The observation file is experimental. A package authenticates what the expected observer reported. It cannot establish whether that observer had a trustworthy clock or saw every withdrawal.

The original encrypted copy remains readable. An optional version 2 copy adds a checkpoint of the last verified policy and observations, their counts and an unresolved dispute flag. Call `checkpoint()` after verification or a dispute, then use `sealCopy` to retain the result with the holder. On a new installation the host can require this checkpoint. The verifier still downloads and checks all evidence, accepts an extension of the saved history and rejects a conflicting branch. An earlier genuine copy cannot reveal a later conflict on its own.

The holder supplies their identity, encrypted copy and private acceptance decisions separately. No wallet credential, recipient decision or protected document travels in the public packages. The trial does not establish custody, spendability or access from a publisher signature alone.

## Backup freshness and dispute reconciliation

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/freshness.test.ts`. The [tests](../../test/oneColor/freshness.test.ts) use two private in-memory stores and a separate authority for publisher disputes. The wallet host configures their public keys, age limit and optional minimum revision through [BackupRecovery](freshness.ts). The app and the backup cannot choose them.

1. Use `retain` with an encrypted version 2 copy. The wallet derives a private storage identifier and encrypts a small entry linking the preceding entry, exact file digest, outpoint and checkpoint. Keep the returned revision and entry digest separately after both stores confirm the append and return the exact file.
2. For restore, supply the configured verifier in `RecoverySource.backups` and a local copy or an empty byte array. Both services must sign the same ordered index in response to fresh challenges. The wallet can fetch the latest file from either store. It verifies every link and the exact latest file. Missing older files are tolerable if their encrypted index entries survive.
3. Each disputed entry requires a fresh signed decision reaffirming its exact saved policy and observation history. A subsequent clean entry cannot clear it. The wallet replays the independent evidence, checks the output and asks for consent. It rechecks the selection and decisions after the prompt and before further actions. A changed index requires a fresh review. A divergent signed history blocks that verifier.

The trial limits the index to 32 entries and uses a 60-second age limit. It leaves retention, service administration, authority appointment and recovery from conflicting storage histories open. If both services conceal the same newer entry, a fresh wallet needs an independent lower bound or the newer file to detect that omission. The trial adds no public topic or transaction field.

## Backup interruption and provider replacement

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/continuity.test.ts`. The [restart tests](../../test/oneColor/continuity.test.ts) use a [private journal](backupJournal.ts) and a [separate SQLite file per provider](../../test/oneColor/backupReplica.ts). They close the original wallet, reopen the files and simulate the complete loss of one provider by removing its test database.

1. The trusted wallet host enrols the private slot, two provider keys and the dispute authority separately. It uses [BackupContinuity](backupContinuity.ts) to save a copy and supplies `reader()` to the usual recovery path. The journal records the encrypted entry and temporarily keeps the exact encrypted file before either provider writes it. A pending save blocks restore and further approval.
2. After interruption, `resume` checks both signed histories against the last confirmation and pending entry. It installs only the missing suffix and latest file. A different branch or a previously confirmed entry missing from a continuing provider stops the repair. The journal advances and drops the temporary file only after exact readback and fresh signed index checks.
3. To replace a provider, the test holder signs the precise change, including its mode, validity window, service identities, private slot, journal sequence and target entry. A planned change also checks the outgoing provider. A loss declaration permits recovery without it. Both paths require the survivor and successor. Replacing storage preserves the original dispute and ordinary wallet checks.

The host must independently protect the current journal, provider settings and identity recovery. The journal can reveal timing and service relationships and holds an extra encrypted copy during a write. Losing every copy of the latest file leaves the operation pending even when its digest survives. The signed index responses and readbacks describe individual inspections. They give no guarantee of continuous retention, independent operation or revocation of access to previously copied data.

## Journal recovery after device loss

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/deviceLoss.test.ts`. The [device loss tests](../../test/oneColor/deviceLoss.test.ts) delete the original Wallet Toolbox database and local journal, close the [test services](../../test/oneColor/journalStore.ts) and reopen them from separate SQLite files. The new installation starts with the same independently recovered wallet identity, passport identifiers and trusted service keys.

The wallet host can use [DeviceJournal](deviceJournal.ts) with the same `BackupContinuity` reader. Explicit enrolment must precede loss. The wallet encrypts each journal revision and binds it to its predecessor. A private archive stores these records and temporarily holds the encrypted file during a save. An independent witness keeps the ordered digests under an opaque identifier. Both services must confirm the pending record before either backup provider receives the file. Each inspection uses a new challenge and the pinned signing keys.

On recovery the host checks both histories, opens each record, verifies receipts and replacement approvals, and extends a surviving local journal only when it matches the recovered prefix. A missing or conflicting history pauses recovery. If an append stopped between services, `finish-interrupted-append` can confirm exactly one verified archive record beyond a matching, non-empty witness history. The usual provider checks, dispute resolution and holder consent still apply.

The trial assumes authorised service access and a trustworthy clock. It bounds each history at 128 encrypted records of up to 32 KiB each, plus one temporary encrypted file of up to 512 KiB. A fresh signature proves what the service reports now. If both services revert together, a newer local record or separately retained `checkpoint()` supplied as `minimum` can expose the rollback. Changes lost before the first independent write leave no recoverable record. No public overlay receives this journal.

## Wallet identity, trusted settings and the latest checkpoint

Run `npm run test -w @bsv/dpp-overlay -- test/oneColor/holderRecovery.test.ts`. The [independent recovery trial](../../test/oneColor/holderRecovery.test.ts) transfers a General passport to a new test identity, deletes the wallet and local journal, then restores the same unspent output. A separately approved hold spends that output locally with broadcasting disabled.

1. The [test wallet](../../test/oneColor/holderDevice.ts) uses the SDK to recover its synthetic identity from two of three separately retained factors. It checks the expected public identity before starting a new Wallet Toolbox installation. Actual wallet products control their own recovery procedure. Keep signing material and recovery factors outside the DPP application and the holder record.
2. The wallet host uses [HolderRecovery](holderRecovery.ts) to read one encrypted record from an independently accessible device. It contains the passport identifiers, verification inputs, service public keys, freshness policy and a journal sequence and digest. The host resolves evidence locations by the recovered keys and verifies the journal, signed provider changes and publisher evidence again. A restored record cannot grant an application permission to sign.
3. The host checks each new journal revision against the archive and witness, then replaces and reads back the holder record before acknowledging the revision locally. This includes a pending change before a provider receives the file. A stale record can advance through a verified history. An unavailable holder device pauses this mode. A changed record during approval stops import.

This mode assumes prior enrolment, trustworthy access to the latest holder record and independent wallet recovery. A static export protects only through its recorded sequence. If the holder device and both journal services return the same older state, a fresh wallet can miss a later dispute. The test demonstrates that limit without importing the old copy. The 32 KiB record limit applies to one General passport. The record contains neither a complete wallet database nor the passport backup itself.

## Reproduction limits

The earlier wallet tests use a [single-asset colour provider](../../test/oneColor/units.ts) and the wallet module's token decoder for one pinned, binary, fixed-supply unit. They replay recovered bytes into that store explicitly. The [multi-asset exercise](#publish-and-recover-several-passports) synchronises each provider through its own HTTP interface.

The first wallet scenario uses a small in-memory store. The portable trial uses Wallet Toolbox with `StorageIdb` on emulated IndexedDB, the actual permissions manager and colour module, test identities, simulated approvals, a test publisher and synthetic proofs. A successful import has no network submission. The tests do not exercise production wallet backup, a physical device, independent provider administration, a live chain, public discovery or recovery after loss of the signing key.
