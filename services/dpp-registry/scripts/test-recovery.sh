#!/bin/sh
# Local fixture only. Never connect to an operator's running registry or database.
set -eu
umask 077
cd "$(dirname "$0")/.."
unset DPP_GS1_ARTEFACTS_DIR REGISTRY_CONFIG_DIR NODE_DEBUG
image='mongo:7.0.48@sha256:9896df581dfd0718b7abe112f4c37598d0986c54060e4ec1384997e6503c8c71'

fail() { printf '%s\n' "$1" >&2; exit 1; }
case "${DOCKER_HOST:-unix://}" in unix://*) ;; *) fail 'Use a local Docker socket.' ;; esac
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in
  unix://*) ;;
  *) fail 'Use a local Docker context.' ;;
esac
npm run --silent build

run=$(node -p 'require("node:crypto").randomUUID()')
scratch=$(mktemp -d "${TMPDIR:-/tmp}/dpp-recovery.XXXXXXXX")
pid=
cleanup() {
  if [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  # Only the two container IDs written by Docker into our private directory.
  for file in "$scratch/source.cid" "$scratch/restored.cid"; do
    [ -s "$file" ] || continue
    docker stop --time 30 "$(cat "$file")" >/dev/null 2>&1 || true
  done
  rm -rf "$scratch"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

start_database() {
  docker run --rm --detach --cidfile "$scratch/$1.cid" --name "dpp-recovery-$run-$1" \
    --tmpfs /data/db:rw,nosuid,nodev,size=768m --tmpfs /data/configdb:rw,nosuid,nodev,size=32m \
    --network bridge --publish 127.0.0.1::27017 "$image" \
    --replSet "$1" --bind_ip_all --quiet >/dev/null
  cid=$(cat "$scratch/$1.cid")
  endpoint=$(docker port "$cid" 27017/tcp)
  node --input-type=module - "$endpoint" "$1" "$scratch/$1/server/mongo.url" <<'NODE'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { MongoClient } from 'mongodb'

const [address, name, file] = process.argv.slice(2)
assert.match(address, /^127\.0\.0\.1:[1-9]\d*$/)
const uri = 'mongodb://' + address + '/?directConnection=true'
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 30000 })
try {
  await client.connect()
  const admin = client.db('admin')
  await admin.command({ replSetInitiate: { _id: name, members: [{ _id: 0, host: 'localhost:27017' }] } })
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
  rm "$scratch/$1.cid"
}

# Compare both documents before starting the restored service. It would
# otherwise initialise an absent counter and recreate missing indexes.
fingerprint() {
  node --input-type=module - "$scratch/$1/server/mongo.url" <<'NODE'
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
  assert.equal(counters[0].value, 1)
  assert.equal(claims.length, 1)
  assert.equal(claims[0].sequence, 1)
  const indexes = await db.collection('attestations').indexes()
  assert.ok(indexes.some(i => i.unique && i.key.sequence === 1))
  console.log(createHash('sha256').update(JSON.stringify([counters, claims])).digest('hex'))
} finally { await client.close() }
NODE
}

exercise_registry() {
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

  node --input-type=module - "$scratch" "$1" "$port" <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const [dir, phase, port] = process.argv.slice(2)
const fixture = JSON.parse(readFileSync('../../fixtures/attestation-anchor-v1.json', 'utf8'))
const file = name => dir + '/' + name
const json = name => JSON.parse(readFileSync(file(name), 'utf8'))
const original = phase === 'source'
const id = fixture.anchor.attestationId
const passport = fixture.claim.passportId
async function request(path, status, options) {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, status, path + ' gave HTTP ' + response.status)
  return response.json()
}
assert.equal((await request('/health', 200)).status, 'ready')
assert.equal((await request('/capabilities', 200)).exporterIdentityKey, json('identity.json').exporter)
const submission = { method: 'POST', body: JSON.stringify(fixture.claim), headers: { 'Content-Type': 'application/json' } }
await request('/attestations', 401, submission)
submission.headers.Authorization = 'Bearer ' + readFileSync(file('source/submit.token'), 'utf8').trim()
const result = await request('/attestations', original ? 202 : 409, submission)
if (original) assert.equal(result.attestationId, id)
else assert.equal(result.error, 'duplicate_attestation')
const listing = await request('/attestations?subject=' + encodeURIComponent(passport), 200)
assert.equal(listing.snapshotId, 'seq-1')
assert.deepEqual(listing.items.map(r => r.attestationId), [id])
const proof = await request('/attestations/' + encodeURIComponent(id) + '/proof', 200)
assert.equal(proof.digest, fixture.digest)
assert.equal(proof.securedBytes, fixture.representationBytes)
if (original) writeFileSync(file('admission.json'), JSON.stringify(proof.assurance))
else assert.deepEqual(proof.assurance, json('admission.json'))
const archive = await request('/passports/' + encodeURIComponent(passport) + '/evidence-package', 200)
writeFileSync(file(phase + '.json'), JSON.stringify(archive))
NODE
  kill "$pid"
  wait "$pid"
  pid=
}

node dist/init.js "$scratch/source" >"$scratch/identity.json"
printf '%s\n' 'Admitting the signed native fixture into a fresh registry.'
start_database source
exercise_registry source
original=$(fingerprint source)
# All writers are stopped. Capture the registry data and retain its identity separately.
docker exec "$cid" mongodump --quiet --db dpp_registry --archive --gzip >"$scratch/database.gz"
[ -s "$scratch/database.gz" ] || fail 'The database archive is empty.'
mkdir -p "$scratch/restored/server"
for file in policy.json export.key cursor.key; do
  cp "$scratch/source/server/$file" "$scratch/restored/server/$file"
done
stop_database source

printf '%s\n' 'Restoring into a new replica set after stopping the temporary source database.'
start_database restored
docker exec -i "$cid" mongorestore --quiet --archive --gzip --nsInclude='dpp_registry.*' --stopOnError <"$scratch/database.gz"
[ "$(fingerprint restored)" = "$original" ] || fail 'The restored collections differ from the source.'
exercise_registry restored
[ "$(fingerprint restored)" = "$original" ] || fail 'The duplicate submission changed stored history.'
stop_database restored

# Both registry processes and databases are now unavailable.
node --input-type=module - "$scratch" <<'NODE'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const dir = process.argv[2]
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const fixture = json('../../fixtures/attestation-anchor-v1.json')
const { exporter } = json(dir + '/identity.json')
const { policyId } = json(dir + '/admission.json')
for (const phase of ['source', 'restored']) {
  const checked = JSON.parse(execFileSync(process.execPath, [
    'dist/check.js', dir + '/' + phase + '.json', '--passport', fixture.claim.passportId,
    '--exporter', exporter, '--policy', policyId,
  ], { encoding: 'utf8' }))
  assert.ok(checked.structureValid && checked.inventoryVerified && checked.signatureValid && checked.policyReferenceMatched)
  assert.equal(checked.completeness.exporterDeclaration.snapshotId, 'seq-1')
  assert.equal(checked.claims.length, 1)
  assert.equal(checked.claims[0].attestationId, fixture.anchor.attestationId)
  assert.equal(checked.claims[0].claimVerification, 'verified')
  assert.equal(checked.claims[0].anchor.commitment, 'unknown')
  assert.equal(checked.claims[0].anchor.inclusion.status, 'unknown')
}
console.log('Recovery passed. Both collections, identity, signed bytes, admission and duplicate refusal agree. Both exports verified offline.')
NODE
