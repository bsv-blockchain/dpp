#!/bin/sh
# shellcheck source-path=SCRIPTDIR/..
# Local fixture only. Never connect to an operator's running registry or database.
set -eu
umask 077
cd "$(dirname "$0")/.."
unset REGISTRY_CONFIG_DIR NODE_DEBUG
image='mongo:7.0.48@sha256:9896df581dfd0718b7abe112f4c37598d0986c54060e4ec1384997e6503c8c71'

fail() { printf '%s\n' "$1" >&2; exit 1; }
published=false
if [ "${1:-}" = --published ]; then
  published=true
  shift
fi
if [ "$#" -eq 0 ]; then
  unset DPP_GS1_ARTEFACTS_DIR
elif [ "$#" -eq 1 ] && [ "$1" = --epcis ]; then
  [ -n "${DPP_GS1_ARTEFACTS_DIR:-}" ] || fail 'The EPCIS drill requires pinned GS1 files.'
else
  fail 'Usage: sh scripts/test-recovery.sh [--published] [--epcis]'
fi
case "${DOCKER_HOST:-unix://}" in unix://*) ;; *) fail 'Use a local Docker socket.' ;; esac
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in
  unix://*) ;;
  *) fail 'Use a local Docker context.' ;;
esac
if ! "$published"; then npm run --silent build; fi

work=$(mktemp -d "${TMPDIR:-/tmp}/dpp-recovery.XXXXXXXXXXXX")
run=$(printf '%s' "${work##*.}" | tr '[:upper:]' '[:lower:]')
pid=
server=
network_id=
cleanup() {
  if [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  if [ -n "$server" ]; then docker stop --time 30 "$server" >/dev/null 2>&1 || true; fi
  for file in "$work/source.cid" "$work/restored.cid"; do
    [ -s "$file" ] || continue
    docker stop --time 30 "$(cat "$file")" >/dev/null 2>&1 || true
  done
  if [ -n "$network_id" ]; then docker network rm "$network_id" >/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
scratch=$work/data
mkdir "$scratch"

# The same fixture, HTTP assertions and transaction checks run in both modes.
dir=$scratch
if "$published"; then
  . ./scripts/recovery-image.sh
  setup_image
  network_id=$(docker network create --internal "$network")
else
  run_node() { node "$@"; }
fi

start_database() {
  phase=$1
  if "$published"; then
    set -- --network "$network" --network-alias database
  else
    set -- --network bridge --publish 127.0.0.1::27017
  fi
  docker run --rm --detach --cidfile "$work/$phase.cid" --name "dpp-recovery-$run-$phase" \
    --tmpfs /data/db:rw,nosuid,nodev,size=768m --tmpfs /data/configdb:rw,nosuid,nodev,size=32m \
    "$@" "$image" --replSet "$phase" --bind_ip_all --quiet >/dev/null
  cid=$(cat "$work/$phase.cid")
  if "$published"; then endpoint=database:27017; else endpoint=$(docker port "$cid" 27017/tcp); fi
  run_node --input-type=module - "$endpoint" "$phase" "$dir/$phase/server/mongo.url" <<'NODE'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { MongoClient } from 'mongodb'

const [address, name, file] = process.argv.slice(2)
const internal = address === 'database:27017'
if (!internal) assert.match(address, /^127\.0\.0\.1:[1-9]\d*$/)
const uri = 'mongodb://' + address + '/?directConnection=true'
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 30000 })
try {
  await client.connect()
  const admin = client.db('admin')
  await admin.command({ replSetInitiate: { _id: name, members: [{ _id: 0, host: internal ? address : 'localhost:27017' }] } })
  const deadline = Date.now() + 30000
  while (!(await admin.command({ hello: 1 })).isWritablePrimary) {
    if (Date.now() >= deadline) throw new Error('Temporary database did not elect a primary')
    await delay(200)
  }
  assert.equal((await client.db('dpp_registry').listCollections().toArray()).length, 0)
  writeFileSync(file, uri + '&replicaSet=' + name)
} finally { await client.close() }
NODE
}

stop_database() {
  docker stop --time 30 "$cid" >/dev/null
  rm "$work/$1.cid"
}

# Check both collections before starting the restored service. It would
# otherwise initialise an absent counter and recreate missing indexes.
fingerprint() {
  run_node --input-type=module - "$dir/$1/server/mongo.url" "$dir/receipt.json" <<'NODE'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { MongoClient } from 'mongodb'

const client = new MongoClient(readFileSync(process.argv[2], 'utf8'))
try {
  const db = client.db('dpp_registry')
  const names = (await db.listCollections().toArray()).map(c => c.name).sort()
  assert.deepEqual(names, ['attestations', 'registry'])
  const counters = await db.collection('registry').find().toArray()
  const claims = await db.collection('attestations').find().toArray()
  assert.equal(counters.length, 1)
  assert.equal(counters[0]._id, 'head')
  assert.equal(counters[0].value, 2)
  assert.equal(claims.length, 1)
  assert.equal(claims[0].sequence, 1)
  assert.equal(claims[0].publication.sequence, 2)
  const receipt = JSON.parse(readFileSync(process.argv[3], 'utf8'))
  assert.deepEqual(JSON.parse(claims[0].publication.data), receipt)
  const indexes = await db.collection('attestations').indexes()
  assert.ok(indexes.some(i => i.unique && i.key.sequence === 1))
  assert.ok(indexes.some(i => i.unique && i.sparse && i.key['publication.sequence'] === 1))
  console.log(createHash('sha256').update(JSON.stringify([counters, claims])).digest('hex'))
} finally { await client.close() }
NODE
}

start_source() {
  port=$(node -e '
    const s = require("node:net").createServer()
    s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })
  ')
  REGISTRY_MODE=persistent REGISTRY_HOST=127.0.0.1 REGISTRY_PORT="$port" \
    REGISTRY_CONFIG_DIR="$scratch/$1/server" node dist/main.js >"$scratch/$1.log" 2>&1 &
  pid=$!
  tries=0
  until grep -q '"event":"ready"' "$scratch/$1.log" 2>/dev/null; do
    kill -0 "$pid" 2>/dev/null || fail 'Registry startup failed.'
    tries=$((tries + 1))
    [ "$tries" -lt 150 ] || fail 'Registry readiness timed out.'
    sleep 0.2
  done
  address=127.0.0.1:$port
}

exercise_registry() {
  # A restart reuses the source configuration and writes a separate snapshot.
  if "$published"; then start_image "$1"; else start_source "$1"; fi
  run_node --input-type=module - "$dir" "$1" "$address" "${2:-$1}" <<'NODE'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { checkCommitment, fixture, syntheticReceipt } from './scripts/recovery-fixture.mjs'

const [dir, phase, address, stage] = process.argv.slice(2)
const file = name => dir + '/' + name
const json = name => JSON.parse(readFileSync(file(name), 'utf8'))
const save = (name, value) => writeFileSync(file(name), JSON.stringify(value), { flag: 'wx' })
const original = stage === 'source'
const { id, subjects } = fixture
const { exporter } = json('identity.json')
const proofPath = '/attestations/' + encodeURIComponent(id) + '/proof'
const env = { ...process.env, REGISTRY_MODE: 'persistent', REGISTRY_CONFIG_DIR: file(phase + '/server') }
const prepare = ['dist/publish.js', 'prepare', id]
const attach = receipt => ['dist/publish.js', 'attach', id, file('tx.hex'), receipt.broadcastAt, '--broadcast-txid', receipt.recordId]
async function request(path, status, options) {
  const response = await fetch('http://' + address + path, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, status, path + ' gave HTTP ' + response.status)
  return response.json()
}
async function snapshot(name, receipt) {
  const proof = await request(proofPath, 200)
  assert.equal(proof.digest, fixture.digest)
  assert.equal(proof.securedBytes, fixture.securedBytes)
  if (receipt) {
    assert.deepEqual(proof.assurance, json('admission.json'))
    checkCommitment(proof, receipt, subjects[0])
    assert.deepEqual(proof.anchorOutputs, receipt.outputs)
  } else {
    assert.equal(proof.anchored, false)
    save('admission.json', proof.assurance)
  }
  for (const [i, subject] of subjects.entries()) {
    const passport = encodeURIComponent(subject)
    const listing = await request('/attestations?subject=' + passport, 200)
    assert.equal(listing.snapshotId, receipt ? 'seq-2' : 'seq-1')
    assert.deepEqual(listing.items.map(r => r.attestationId), [id])
    if (receipt) checkCommitment(listing.items[0], receipt, subject)
    const archive = await request('/passports/' + passport + '/evidence-package', 200)
    save(name + '-' + i + '.json', archive)
  }
}
assert.equal((await request('/health', 200)).status, 'ready')
assert.equal((await request('/capabilities', 200)).exporterIdentityKey, exporter)
const submission = { method: 'POST', body: JSON.stringify(fixture.body), headers: { 'Content-Type': 'application/json' } }
await request('/attestations', 401, submission)
submission.headers.Authorization = 'Bearer ' + readFileSync(file('source/submit.token'), 'utf8').trim()
const result = await request('/attestations', original ? 202 : 409, submission)
if (original) {
  assert.equal(result.attestationId, id)
  await snapshot('admitted')
  const prepared = JSON.parse(execFileSync(process.execPath, prepare, { env, encoding: 'utf8' }))
  const receipt = syntheticReceipt(prepared, exporter)
  save('receipt.json', receipt)
  writeFileSync(file('tx.hex'), receipt.rawTransaction, { flag: 'wx' })
  // Discard the CLI response. Reconcile the proof against the separate receipt.
  execFileSync(process.execPath, attach(receipt), { env, stdio: ['ignore', 'ignore', 'pipe'] })
} else {
  assert.equal(result.error, 'duplicate_attestation')
}
const receipt = json('receipt.json')
await snapshot(stage, receipt)
if (!original) {
  for (const args of [prepare, attach(receipt)]) {
    const retry = spawnSync(process.execPath, args, { env, encoding: 'utf8' })
    assert.equal(retry.status, 1)
    assert.equal(retry.stderr.trim(), 'anchor-exists')
  }
}
NODE
  if "$published"; then
    docker stop --time 30 "$server" >/dev/null
    server=
  else
    kill "$pid"
    wait "$pid"
    pid=
  fi
}

run_node dist/init.js "$dir/source" >"$scratch/identity.json"
if [ "${1:-}" = --epcis ]; then
  run_node --input-type=module - "$dir/source/server/policy.json" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
import { fixture } from './scripts/recovery-fixture.mjs'

const path = process.argv[2]
const policy = JSON.parse(readFileSync(path, 'utf8'))
policy.submitters[0].grants = [{ issuer: fixture.issuer, subjects: fixture.subjects }]
writeFileSync(path, JSON.stringify(policy))
NODE
fi
printf '%s\n' 'Admitting the signed fixture and attaching an unfunded transaction locally.'
start_database source
exercise_registry source
original=$(fingerprint source)
printf '%s\n' 'Restarting the service against the same database and checking retries.'
exercise_registry source restarted
[ "$(fingerprint source)" = "$original" ] || fail 'A restart or retry changed stored history.'
# All writers are stopped. Capture the registry data and retain its identity separately.
docker exec "$cid" mongodump --quiet --db dpp_registry --archive --gzip >"$work/database.gz"
[ -s "$work/database.gz" ] || fail 'The database archive is empty.'
mkdir -p "$scratch/restored/server"
for file in policy.json export.key cursor.key; do
  cp "$scratch/source/server/$file" "$scratch/restored/server/$file"
done
stop_database source

printf '%s\n' 'Restoring into a new replica set after stopping the temporary source database.'
start_database restored
docker exec -i "$cid" mongorestore --quiet --archive --gzip --nsInclude='dpp_registry.*' --stopOnError <"$work/database.gz"
[ "$(fingerprint restored)" = "$original" ] || fail 'The restored collections differ from the source.'
exercise_registry restored
[ "$(fingerprint restored)" = "$original" ] || fail 'A refused operation changed stored history.'
stop_database restored

# Both registry processes and databases are now unavailable.
if "$published"; then offline_reader; fi
run_node --input-type=module - "$dir" <<'NODE'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fixture } from './scripts/recovery-fixture.mjs'

const dir = process.argv[2]
const json = name => JSON.parse(readFileSync(dir + '/' + name, 'utf8'))
const { exporter } = json('identity.json')
const { policyId } = json('admission.json')
const receipt = json('receipt.json')
const stages = ['admitted', 'source', 'restarted', 'restored']
for (const [i, subject] of fixture.subjects.entries()) {
  for (const phase of stages) {
    const checked = JSON.parse(execFileSync(process.execPath, [
      'dist/check.js', dir + '/' + phase + '-' + i + '.json', '--passport', subject,
      '--exporter', exporter, '--policy', policyId,
    ], { encoding: 'utf8' }))
    assert.ok(checked.structureValid && checked.inventoryVerified && checked.signatureValid && checked.policyReferenceMatched)
    const anchored = phase !== 'admitted'
    assert.equal(checked.completeness.exporterDeclaration.snapshotId, anchored ? 'seq-2' : 'seq-1')
    assert.equal(checked.claims.length, 1)
    const claim = checked.claims[0]
    assert.equal(claim.attestationId, fixture.id)
    assert.equal(claim.claimVerification, 'verified')
    assert.deepEqual(claim.subjects, fixture.subjects)
    assert.equal(claim.anchor.commitment, anchored ? 'pass' : 'unknown')
    assert.equal(claim.anchor.inclusion.status, 'unknown')
    if (anchored) {
      assert.equal(claim.anchor.txid, receipt.recordId)
      assert.equal(claim.anchor.anchoredBy, exporter)
      assert.deepEqual(claim.anchor.outputIndices, receipt.outputs.map(o => o.outputIndex))
    }
  }
}
console.log('Recovery passed. Original admission, anchor, signer and all %d offline exports verified. Inclusion remains unknown.',
  fixture.subjects.length * stages.length)
NODE
