#!/usr/bin/env node
/**
 * Prepare, rehearse or execute the publication of the release set's images.
 *
 *   node scripts/publish-images.mjs                                # read-only: print what would be built and where it would go
 *   node scripts/publish-images.mjs --rehearse [--base-image <ref>] # build every platform into local archives; push nothing
 *   node scripts/publish-images.mjs --execute --approval=<digest> [--base-image <ref>]
 *
 * The images are published under the same approval as the npm packages: the
 * SHA-256 of the reviewed publication plan (scripts/publish-candidates.mjs),
 * which binds the source revision, the release set file and every packed
 * archive. An image is built from that revision and labelled with it, so a
 * package and an image of one release name the same source.
 *
 * Execution builds each image for every platform the set names and pushes
 * it by digest. The workflow adds version tags after the parity check.
 * Only the multi-platform digest pins the preset. This script reads each
 * image back by digest, holds its platforms, annotations and labels to the
 * set, and writes release/image-digests.json. Nothing in the repository is
 * changed: recording the digests in the release set is a reviewed change
 * made afterwards with `node scripts/release-images.mjs pin`, which this
 * prints.
 *
 * Execution runs only in the image publication workflow,
 * .github/workflows/publish-images.yaml, from the approved committed
 * revision. It refuses a set whose images are already recorded as
 * published: a new publication is a new release set. Registry credentials
 * are the workflow's; this script takes none and stores none.
 *
 * It needs Docker with buildx, tar and emulation for platforms other than
 * the runner's own.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { sha256, verifyCandidates, verifyRecordAgainstSet } from './lib/candidates.mjs'
import { DIGEST, UNPUBLISHED, buildArguments, docker, imagesOf, labelFindings, pinnedReference } from './lib/images.mjs'
import { assertApproval } from './lib/publication.mjs'

const { values } = parseArgs({ options: {
  execute: { type: 'boolean', default: false },
  rehearse: { type: 'boolean', default: false },
  approval: { type: 'string' },
  'base-image': { type: 'string' },
} })
if (values.execute && values.rehearse) throw new Error('choose execution or a rehearsal')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

// A package version can occur in multiple sets with different image digests.
// GitHub reads the multi-platform description from the OCI index.
export function imageMetadata(dockerfile, version, releaseSet) {
  const description = /^\s*org\.opencontainers\.image\.description="([^"\n$\\]{1,512})"/m.exec(dockerfile)?.[1]
  if (!description?.trim()) throw new Error('Expected a literal image description of 1 to 512 characters in the Dockerfile')
  const tag = `${version}_${releaseSet.replace(/^dpp-release-/, '')}`
  if (!/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?_\d{4}-\d{2}(-[a-z0-9]+)?$/.test(tag) || tag.length > 128) throw new Error(`Invalid image version tag ${tag}`)
  return { tag, annotations: { 'org.opencontainers.image.description': description, 'org.opencontainers.image.version': version } }
}

export function verifyIndex(bytes, digest, image) {
  if (`sha256:${sha256(bytes)}` !== digest) throw new Error(`${image.name}: the OCI index differs from the build digest`)
  const index = JSON.parse(bytes)
  for (const [key, value] of Object.entries(image.annotations)) {
    if (index.annotations?.[key] !== value) throw new Error(`${image.name}: incorrect OCI index annotation ${key}`)
  }
  const manifests = (index.manifests ?? []).filter((m) => m.platform != null && m.platform.os !== 'unknown').map((m) => ({ platform: `${m.platform.os}/${m.platform.architecture}`, digest: m.digest }))
  const lacking = image.platforms.filter((platform) => !manifests.some((m) => m.platform === platform))
  if (lacking.length > 0) throw new Error(`${image.name} lacks ${lacking.join(' and ')}`)
  return manifests
}

/**
 * What would be published, from the candidate record and the plan beside
 * it: one entry per image with its repository, Dockerfile, platforms and
 * build arguments. Throws when the record, the plan or the set do not agree,
 * or when an image is already recorded as published.
 */
export function imagePublicationPlan({ record, set, setBytes, plan, candidateDir }) {
  const failures = [...verifyRecordAgainstSet(record, set, setBytes), ...verifyCandidates(record, candidateDir)].filter((f) => !f.ok)
  if (failures.length > 0) throw new Error(failures.map((f) => f.sentence).join('\n'))
  if (plan.releaseSet !== set.releaseSet || plan.releaseSetSha256 !== sha256(setBytes) || plan.sourceRevision !== record.sourceRevision) throw new Error('the publication plan is not the plan of these candidates and this release set; run node scripts/publish-candidates.mjs')
  const images = imagesOf(set)
  const published = images.own.filter((image) => image.digest !== UNPUBLISHED)
  if (published.length > 0) throw new Error(`${published.map((image) => image.name).join(' and ')} of ${set.releaseSet} ${published.length === 1 ? 'is' : 'are'} already recorded as published; a new publication is a new release set`)
  const source = { revision: record.sourceRevision, state: record.sourceState }
  return {
    releaseSet: set.releaseSet,
    releaseSetSha256: plan.releaseSetSha256,
    sourceRevision: record.sourceRevision,
    sourceState: record.sourceState,
    registry: images.registry,
    images: images.own.map((image) => {
      const args = buildArguments(set, image, source)
      const metadata = imageMetadata(readFileSync(join(root, image.dockerfile), 'utf8'), args.PACKAGE_VERSION, set.releaseSet)
      return { name: image.name, repository: `${images.registry}/${image.name}`, dockerfile: image.dockerfile, platforms: image.platforms, package: image.package, buildArguments: args, ...metadata }
    }),
  }
}

if (process.argv[1] != null && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const record = JSON.parse(readFileSync(join(root, 'release/candidates.json'), 'utf8'))
  if (!/^release\/dpp-release-[a-z0-9-]+\.json$/.test(record.releaseSetPath)) throw new Error('invalid release set path')
  const setBytes = readFileSync(join(root, record.releaseSetPath))
  const set = JSON.parse(setBytes)
  if (!existsSync(join(root, 'release/publication-plan.json'))) throw new Error('there is no publication plan; run node scripts/publish-candidates.mjs first')
  const planBytes = readFileSync(join(root, 'release/publication-plan.json'))
  const plan = JSON.parse(planBytes)
  const planned = imagePublicationPlan({ record, set, setBytes, plan, candidateDir: join(root, 'release/candidates') })
  const planDigest = sha256(planBytes)
  console.log(JSON.stringify(planned, null, 2))
  console.log(`Publication plan SHA-256: ${planDigest}`)

  if (!values.execute && !values.rehearse) {
    console.log('Read-only preparation. Nothing was built and nothing was pushed. Approval is of the publication plan digest above, the one the npm packages are published under.')
    process.exit(0)
  }
  if (values.execute) {
    assertApproval(plan, values.approval, git(['rev-parse', 'HEAD']), git(['status', '--porcelain']) !== '')
    if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('images are published only by the image publication workflow, from the approved committed revision')
  }

  const scratch = mkdtempSync(join(tmpdir(), 'dpp-image-publication-'))
  const results = []
  try {
    for (const image of planned.images) {
      const metadata = join(scratch, `${image.name}.json`)
      const archive = join(scratch, `${image.name}.oci.tar`)
      const output = values.execute
        ? `type=image,name=${image.repository},push-by-digest=true,name-canonical=true,push=true,oci-mediatypes=true`
        : `type=oci,dest=${archive}`
      const args = ['buildx', 'build', '--platform', image.platforms.join(','),
        ...Object.entries(image.annotations).flatMap(([key, value]) => ['--annotation', `index:${key}=${value}`]),
        ...Object.entries(image.buildArguments).flatMap(([name, value]) => ['--build-arg', `${name}=${value}`]),
        ...(values['base-image'] == null ? [] : ['--build-arg', `BASE_IMAGE=${values['base-image']}`]),
        '-f', image.dockerfile, '--output', output, '--metadata-file', metadata, '.']
      console.log(`${values.execute ? 'building and pushing' : 'rehearsing'} ${image.repository} for ${image.platforms.join(' and ')}`)
      const built = docker(args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
      if (built.status !== 0) throw new Error(`${image.name} did not build for ${image.platforms.join(' and ')}`)
      const digest = JSON.parse(readFileSync(metadata, 'utf8'))['containerimage.digest']
      if (!DIGEST.test(String(digest))) throw new Error(`${image.name}: the build reported no digest`)
      const reference = pinnedReference(planned.registry, image.name, digest)
      // The OCI archive wraps the built image index in a separate index.json.
      const bytes = values.execute
        ? execFileSync('docker', ['buildx', 'imagetools', 'inspect', '--raw', reference])
        : execFileSync('tar', ['-xOf', archive, `blobs/sha256/${digest.slice(7)}`])
      const manifests = verifyIndex(bytes, digest, image)
      const result = { name: image.name, tag: image.tag, platforms: image.platforms, manifests }
      if (!values.execute) {
        results.push({ ...result, rehearsalDigest: digest })
        console.log(`Rehearsed ${image.repository}:${image.tag} locally at ${digest}.`)
        continue
      }
      if (docker(['pull', reference], { stdio: ['ignore', 'inherit', 'inherit'] }).status !== 0) throw new Error(`${reference} cannot be pulled`)
      const ownImage = imagesOf(set).own.find((i) => i.name === image.name)
      const { findings } = labelFindings(set, ownImage, reference, { revision: planned.sourceRevision, state: 'committed' })
      for (const finding of findings) console.log(`${finding.ok ? 'Holds:' : 'FAILS:'} ${finding.sentence}`)
      if (findings.some((finding) => !finding.ok)) throw new Error(`${reference} is not labelled as the image of this release`)
      results.push({ ...result, reference, digest })
      console.log(`${image.name} is published at ${reference}.`)
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }

  const evidence = { releaseSet: planned.releaseSet, releaseSetSha256: planned.releaseSetSha256, sourceRevision: planned.sourceRevision, publicationPlanSha256: planDigest, registry: planned.registry, mode: values.execute ? 'published' : 'rehearsal', at: new Date().toISOString(), images: results }
  mkdirSync(join(root, 'release'), { recursive: true })
  writeFileSync(join(root, 'release', 'image-digests.json'), JSON.stringify(evidence, null, 2) + '\n')
  console.log(`Wrote release/image-digests.json (${evidence.mode}).`)
  if (values.execute) {
    console.log('Record the digests in the release set and render the preset from them, in a reviewed change:')
    console.log(`  node scripts/release-images.mjs pin ${results.map((r) => `${r.name}=${r.digest}`).join(' ')}`)
  } else {
    console.log('A rehearsal. Nothing was pushed, and the digests above pin nothing.')
  }
}
