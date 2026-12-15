// Exercise the actual Compose merge and service selection without starting containers.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { currentReleaseSet } from '../scripts/lib/candidates.mjs'
import { pinnedReference, thirdPartyReference, UNPUBLISHED } from '../scripts/lib/images.mjs'

const root = resolve(import.meta.dirname, '..')
const { images } = currentReleaseSet(root).set
// Keep the example's real pins whenever published. When testing a candidate
// before publication, Compose still needs syntactically valid digest inputs.
const pending = Object.fromEntries(images.own.filter(i => i.digest === UNPUBLISHED)
  .map(i => [i.digestVariable, 'sha256:' + 'a'.repeat(64)]))

function services(targets = [], extraFiles = [], overrides = {}) {
  const args = ['compose', '-f', 'deploy/compose.yml', '--env-file', 'deploy/operator.env.example']
  if (extraFiles.includes('local')) args.push('-f', 'deploy/compose.local.yml')
  if (targets.includes('registry')) args.push('-f', 'deploy/compose.registry.yml')
  for (const name of extraFiles) if (name !== 'local') args.push('-f', 'deploy/compose.' + name + '.yml')
  // Do not pass a developer's deployment settings or credentials.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...pending, ...overrides }
  const json = execFileSync('docker', [...args, 'config', '--format', 'json', ...targets],
    { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  return JSON.parse(json).services
}

test('the published preset still runs the index, MongoDB and validator without a source build', () => {
  const current = services()
  assert.deepEqual(Object.keys(current).sort(), ['mongo', 'overlay', 'validator'])
  for (const service of Object.values(current)) assert.equal(service.build, undefined)
  for (const { name, service, digestVariable, digest } of images.own) {
    assert.equal(current[service].image, pinnedReference(images.registry, name, pending[digestVariable] ?? digest))
  }
  assert.equal(current.mongo.image, thirdPartyReference(images.thirdParty[0]))
})

test('the second operator pulls historical anchors unless explicitly disabled', () => {
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, ...pending,
    SUBMIT_TOKEN: 'test-submit', ARC_CALLBACK_TOKEN: 'test-callback', SYNC_PEERS: 'https://source.example',
  }
  for (const [setting, expected] of [['', '1'], ['0', '0'], ['1', '1']]) {
    const json = execFileSync('docker', ['compose', '-f', 'deploy/compose.second-operator.yml',
      '--env-file', 'deploy/operator.env.example', 'config', '--format', 'json'],
    { cwd: root, env: { ...env, SYNC_LEGACY: setting }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    const peer = JSON.parse(json).services['overlay-b'].environment
    assert.equal(peer.SYNC_LEGACY, expected)
    assert.equal(peer.SYNC_PEERS, env.SYNC_PEERS)
  }
})

function assertRegistryImage(registry) {
  assert.equal(registry.build, undefined)
  const { digest } = JSON.parse(readFileSync(resolve(root, 'release/registry-image.json'), 'utf8'))
  assert.equal(registry.image, pinnedReference('ghcr.io/bsv-blockchain', 'dpp-registry', digest))
  assert.notEqual(registry.pull_policy, 'never')
}

test('the registry runs on its own without index settings or a source checkout', () => {
  const json = execFileSync('docker', ['compose', '-f', 'deploy/compose.registry.yml', 'config', '--format', 'json'],
    { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: 'utf8' })
  const { services } = JSON.parse(json)
  assert.deepEqual(Object.keys(services), ['registry'])
  assertRegistryImage(services.registry)
})

test('the registry build override uses a local tag and leaves both other images pinned', () => {
  const targets = ['overlay', 'validator', 'registry']
  const { overlay, validator, registry } = services(targets, ['registry.build'])
  assert.equal(overlay.build, undefined)
  assert.equal(validator.build, undefined)
  assert.equal(registry.image, 'dpp-registry:local')
  assert.equal(registry.pull_policy, 'never')
  assert.equal(registry.build.context, root)
  assert.equal(registry.build.dockerfile, 'services/dpp-registry/Dockerfile')
})

for (const names of ['overlay', 'validator', 'overlay validator', 'registry', 'overlay registry', 'validator registry', 'overlay validator registry']) {
  test('service selection for ' + names, () => {
    const targets = names.split(' ')
    const selected = services(targets)
    const local = services(targets, ['local'])
    assert.deepEqual(Object.keys(local).sort(), Object.keys(selected).sort())
    for (const service of Object.values(local)) assert.equal(service.restart, 'no')
    const expected = targets.includes('overlay') ? [...targets, 'mongo'] : targets
    assert.deepEqual(Object.keys(selected).sort(), expected.sort())
    if (selected.overlay) assert.equal(selected.overlay.depends_on.mongo.condition, 'service_healthy')
    if (selected.validator) assert.equal(selected.validator.ports, undefined)
    if (selected.registry) {
      assertRegistryImage(selected.registry)
      assertRegistryImage(local.registry)
      assert.deepEqual(Object.keys(selected.registry.networks), ['claims'])
      for (const name of ['mongo', 'overlay', 'validator']) assert.equal(selected[name]?.networks.claims, undefined)
    }
  })
}

test('the fixture registry has a loopback port and no inherited secrets, schema mount or persistent storage', () => {
  const { registry } = services(['registry'], [], {
    REGISTRY_MODE: 'persistent', SERVER_PRIVATE_KEY: 'unrelated', EXPORTER_PRIVATE_KEY: 'unrelated',
    MONGO_URL: 'unrelated', REGISTRY_TOKEN: 'unrelated', DPP_GS1_ARTEFACTS_DIR: '/unrelated',
  })
  assert.equal(registry.user, 'node')
  assert.equal(registry.read_only, true)
  assert.deepEqual(registry.cap_drop, ['ALL'])
  assert.deepEqual(registry.environment, { REGISTRY_HOST: '0.0.0.0', REGISTRY_MODE: 'demo', REGISTRY_PORT: '4000' })
  assert.equal(registry.volumes, undefined)
  assert.equal(registry.ports.length, 1)
  const [port] = registry.ports
  assert.deepEqual([port.host_ip, String(port.published), port.target], ['127.0.0.1', '4000', 4000])
  assert.match(registry.healthcheck.test.join(' '), /127\.0\.0\.1:4000\/health/)
})

test('signed EPCIS fixtures require an explicit read-only GS1 directory and use the pinned registry image', () => {
  const files = ['registry-epcis']
  assert.throws(() => services(['registry'], files), /DPP_GS1_ARTEFACTS_DIR/)
  const gs1 = resolve(root, 'node_modules/.cache/dpp-gs1')
  const { registry } = services(['registry'], files, { DPP_GS1_ARTEFACTS_DIR: gs1 })
  assertRegistryImage(registry)
  assert.equal(registry.volumes.length, 1)
  const [mount] = registry.volumes
  assert.equal(mount.type, 'bind')
  assert.equal(mount.source, gs1)
  assert.equal(mount.target, registry.environment.DPP_GS1_ARTEFACTS_DIR)
  assert.equal(mount.read_only, true)
  assert.equal(mount.bind.create_host_path, false)
})

test('the registry add-on preserves the existing source builds and validator token requirement', () => {
  const targets = ['overlay', 'validator', 'registry']
  const files = ['build', 'validator-port']
  assert.throws(() => services(targets, files), /VALIDATOR_TOKEN/)
  const selected = services(targets, files, { VALIDATOR_TOKEN: 'fixture' })
  assertRegistryImage(selected.registry)
  assert.equal(selected.overlay.image, 'dpp-index:local')
  assert.equal(selected.validator.image, 'dpp-validator:local')
  assert.equal(selected.validator.ports[0].host_ip, '127.0.0.1')
  assert.equal(selected.registry.environment.VALIDATOR_TOKEN, undefined)
})

test('persistent registry requires its own server files and works with each service selection', () => {
  const files = ['registry-persistent']
  assert.throws(() => services(['registry'], files), /DPP_REGISTRY_CONFIG/)
  const config = resolve(root, '../private-operator/server')
  for (const others of [[], ['overlay'], ['validator'], ['overlay', 'validator']]) {
    const { registry } = services(['registry', ...others], files, { DPP_REGISTRY_CONFIG: config })
    assertRegistryImage(registry)
    assert.equal(registry.environment.REGISTRY_MODE, 'persistent')
    assert.equal(registry.restart, 'no')
    assert.equal(registry.environment.REGISTRY_CONFIG_DIR, '/operator')
    assert.equal(registry.environment.MONGO_URL, undefined)
    assert.equal(registry.depends_on, undefined)
    assert.deepEqual(Object.keys(registry.networks), ['claims'])
    assert.equal(registry.volumes.length, 1)
    const [mount] = registry.volumes
    assert.deepEqual([mount.source, mount.target, mount.type, mount.read_only, mount.bind.create_host_path],
      [config, '/operator', 'bind', true, false])
  }
  const { registry } = services(['registry'], [...files, 'registry-epcis'], {
    DPP_REGISTRY_CONFIG: config, DPP_GS1_ARTEFACTS_DIR: resolve(root, '../local-gs1'),
  })
  assertRegistryImage(registry)
  assert.deepEqual(registry.volumes.map(v => v.target).sort(), ['/gs1', '/operator'])
  assert.ok(registry.volumes.every(v => v.read_only && !v.bind.create_host_path))
})
