import assert from 'node:assert/strict'

export const modes = ['identifier', 'wallet', 'publicPackage', 'archive', 'replica', 'replacement']
export const losses = ['control', 'issuer', 'domain', 'custodian', 'index', 'registry', 'all']
export const editions = ['general@1', 'general@2', 'eu-battery@1', 'eu-battery@2', 'eu-textile@1', 'eu-textile@2',
  'battery@2', 'battery@3', 'battery@4', 'textile@1', 'textile@2', 'textile@3', 'textile@4']
const retired = edition => editions.indexOf(edition) >= 6
const available = (loss, service) => loss !== 'all' && loss !== service

// Evaluate independently of the reader and its policy routing. No expected IDs enter the reader.
export function check(row, snapshot) {
  const { edition, mode, loss, fields, ids, detail, declaration, report, method, attachmentPresent } = row
  assert(!row.rejected, row.rejected)
  const indexed = available(loss, 'index')
  const held = mode === 'archive' || mode === 'replacement'
  const visible = mode !== 'wallet' && (mode !== 'identifier' || indexed)
  const anchor = held || mode === 'replica' || (mode === 'identifier' && indexed)
  const body = held || (mode === 'identifier' && available(loss, 'registry'))
  const continuation = mode === 'replacement' && !retired(edition)
  const valid = retired(edition) ? 'unknown' : 'pass'
  const probe = snapshot.replies[loss]
  assert.deepEqual(ids, visible ? snapshot.expectedIds : [])
  assert.equal(report.states, ids.length)
  assert.equal(report.anchor, anchor)
  assert.equal(report.anchorInclusion, anchor ? 'pass' : 'unknown')
  assert.equal(report.body, body)
  assert.equal(report.receipts, held ? 2 : 0)
  assert.equal(report.protectedAccess, held)
  assert.equal(report.continued, continuation)
  assert.equal(report.freshness, 'unknown')
  assert.equal(report.attachment, false)
  assert.equal(attachmentPresent, held || (mode === 'identifier' && indexed && loss !== 'issuer'))
  assert.deepEqual(method, { sign: continuation ? 3 : 0, decrypt: continuation ? 4 : held ? 3 : 0, fetch: 0 })
  if (mode === 'wallet') {
    assert.deepEqual(fields, [])
    assert.equal(detail.lookup, indexed ? 'no-owner-selector' : 'index-unavailable')
    assert.equal(detail.lookup, probe.lookup)
  }
  if (mode === 'identifier') {
    if (loss === 'all') assert.deepEqual(fields, ['identifier'])
    const domain = available(loss, 'domain')
    assert.equal(probe.transport.domain, domain ? 200 : 'ECONNREFUSED')
    assert.equal(probe.transport.index, !domain ? 'not-requested' : indexed ? 200 : 'ECONNREFUSED')
    assert.equal(probe.transport.linkResolved, domain)
    assert.equal(probe.transport.downloaded, domain && indexed)
    assert.equal(detail.verifiedDownload, domain && indexed)
    assert.equal(probe.backupReceipts, available(loss, 'custodian') ? 2 : 0)
    row.transport = probe.transport
    row.separateCustodyProbe = probe.backupReceipts
  }
  if (mode === 'replica' || mode === 'identifier') {
    assert.equal(detail.exact, ids.length)
    assert.equal(detail.fallback, ids.length)
    assert.deepEqual(detail.fallbackIds, ids)
    assert.equal(detail.selected, visible ? snapshot.trust.passportId : null)
  }
  if (visible) {
    assert.equal(declaration.edition, edition)
    assert.equal(declaration.status, valid)
    if (retired(edition)) assert.equal(declaration.cause, 'profile-retired')
    for (const key of ['recordEncoding', 'actorSignatures', 'publisherSignatures', 'linkage', 'inclusion']) {
      assert.equal(report.checks[key], 'pass', key)
    }
    assert.equal(report.checks.subjectBinding, mode === 'publicPackage' ? 'unknown' : 'pass')
    assert.equal(report.checks.evidenceAvailability, held ? 'pass' : 'unknown')
    if (!body) assert.equal(report.checks.schema, valid)
  } else {
    assert.equal(declaration, undefined)
    assert.notEqual(report.checks.inclusion, 'pass')
  }
  if (anchor) {
    assert.equal(report.checks.anchorSignature, 'pass')
    assert.equal(report.checks.anchorKeyDerivation, 'pass')
    assert.equal(report.checks.anchorDigestAndMetadataBinding, body ? 'pass' : 'unknown')
  }
  if (body) {
    assert.equal(report.checks.externalCredentialProof, 'pass')
    assert.equal(report.checks.issuerAuthority, 'unknown')
    assert.equal(report.checks.credentialStatus, 'unknown')
  }
  if (held) {
    assert(detail.acknowledged && detail.continuous)
    assert.equal(detail.classes, 12)
    assert.equal(detail.attachmentBinding, 'retention-inventory')
    assert.equal(detail.inventorySha256, snapshot.archive.manifest.receipts.at(-1).inventorySha256)
  }
  if (continuation) {
    assert.equal(detail.route.route, edition === 'general@1' ? 'migrate' : 'maintain')
    assert.equal(detail.route.from, edition)
    assert.equal(detail.targetEdition.edition, edition === 'general@1' ? 'general@2' : edition)
    assert.equal(detail.targetEdition.status, 'pass')
    assert.equal(report.oldPublisherCheck, 'fail')
    assert.equal(report.successorPayloadMatches, true)
    assert.equal(report.successorChecks.inclusion, 'unknown')
    for (const key of ['actorSignatures', 'publisherSignatures', 'linkage', 'schema', 'issuerAuthority',
      'subjectBinding', 'evidenceAvailability']) assert.equal(report.successorChecks[key], 'pass', key)
  } else if (mode === 'replacement') {
    assert.deepEqual(detail.route, { route: 'refuse', reason: 'profile-retired' })
    assert.equal(report.reason, 'profile-retired')
  }
  row.snapshotComplete = visible
}

export function checkTrace(events, rows) {
  const listeners = new Set()
  const closures = new Set()
  const attempts = new Set()
  const readers = new Set()
  const counts = {}
  for (const { event, mode, pid, port, threadId } of events) {
    const key = [pid, threadId, port].join('/')
    counts[event] = (counts[event] ?? 0) + 1
    switch (event) {
      case 'start':
        if (mode === 'reader') { assert(!readers.has(pid)); readers.add(pid) }
        else assert.equal(mode, 'collect')
        break
      case 'open': assert(!listeners.has(key)); listeners.add(key); break
      case 'connect': assert(listeners.has(key)); break
      case 'close': assert(listeners.delete(key)); break
      case 'closingForProbe': assert(listeners.has(key)); closures.add(key); break
      case 'probe': assert(closures.delete(key) && !listeners.has(key)); attempts.add(key); break
      case 'refusal': assert(attempts.delete(key)); break
      default: assert.fail('Unexpected socket event ' + event)
    }
  }
  assert.equal(listeners.size + attempts.size + closures.size, 0)
  assert.equal(counts.refusal, 3 * editions.length)
  assert.equal(counts.open, 15 * editions.length)
  assert.equal(readers.size, rows.length)
  for (const row of rows) assert(readers.delete(row.pid))
  return counts
}
