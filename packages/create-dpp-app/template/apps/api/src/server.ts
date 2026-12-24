// The HTTP surface. JSON under /api; the identifier host under /01 and
// /.well-known/gs1resolver (resolver.ts); the built web app and the passport
// pages under everything else. Reads are open: anyone may verify a passport.
// Writes need a signed-in member of the brand that holds the passport, or,
// for a recipient under managed custody, the claim code they accepted with.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Hash, Utils } from '@bsv/sdk'
import { EPCIS_LIFECYCLE_MEDIA_TYPE, EPCIS_LIFECYCLE_ROLES, parseEpcisLifecycleClaim, type EpcisLifecycleRole, type EpcisLifecycleSource } from '@bsv/dpp-credentials/epcis-lifecycle'
import { PROFILE_RETIRED, ProfileRetiredError, RETIRED_PROFILE_REPLACEMENTS, describeRetiredProfile, isRetiredProfile, readPublicPayloadSchema, readRestrictedPayloadSchema } from '@bsv/dpp-profiles'
import express, { type NextFunction, type Request, type Response } from 'express'
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node'
import { prefix as trialPrefix, preview, previewEnabled } from './one-color/route.js'
import { sessionFrom, type Auth, type Session } from './auth.js'
import type { IssueClaimInput } from './claims.js'
import type { EpcisExchange } from './epcis/exchange.js'
import { epcisRoutes } from './epcis/routes.js'
import { HttpError } from './http-error.js'
import { authorisedGtin, isDemonstrationPolicy, mintPassportId, passportIsDemo, productGtin, validQualifier } from './identifiers.js'
import { eventSchemaCheck, readLifecycleClaim, readPassportClaims, type ClaimsReaderOptions } from './lifecycle.js'
import { sectorExamples } from './sector-examples.js'
import { offerHolderName, offerStatusFor } from './custody.js'
import type { Party } from './parties.js'
import type { Platform } from './platform.js'
import { resolverRoutes } from './resolver.js'
import { currentProfiles, isProfileId, manifestFor, sampleWithProblems, sectorIssueSuccessor } from './profiles.js'
import { catalogueBinding, isEpcisLifecycleRecord, type Registration, type PassportRecord, type StateEntry } from './store.js'
import { pendingDuties, runDuties, summariseJournal } from './worker.js'
import { WriteRefused, refuseRetiredProfile, requireIssuableProfile } from './writer.js'

export interface ServerOptions {
  platform: Platform
  auth?: Auth
  /**
   * Without sign-in (no MongoDB), every request is this developer, a member of
   * one sample brand. Never set in production: it is what makes
   * `npm run dev` work with no services, and nothing else.
   */
  devSession?: Session
  /** The built web app to serve, when it exists. */
  webDist?: string
  /** The EPCIS exchange, opened and recovered. Without it the /api/epcis routes are not served. */
  exchange?: EpcisExchange
}

/** A JSON object from a request body, or nothing: a product document is always one object. */
const objectOf = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined)

const sha256hex = (text: string): string => Utils.toHex(Hash.sha256(Utils.toArray(text, 'utf8')))
/** A URL-safe slug from a name: lower-case letters and digits with single hyphens, at most 64 characters, built without backtracking. */
function slugOf(name: string): string {
  let slug = ''
  let hyphen = false
  for (const char of name.toLowerCase().slice(0, 128)) {
    if (/[a-z0-9]/.test(char)) {
      slug += char
      hyphen = false
    } else if (slug.length > 0 && !hyphen) {
      slug += '-'
      hyphen = true
    }
    if (slug.length >= 64) break
  }
  return slug.endsWith('-') ? slug.slice(0, -1) : slug
}
/** A route parameter as one string; Express 5 types it as possibly several. */
const param = (req: Request, name: string): string => {
  const value = req.params[name]
  return Array.isArray(value) ? value[0] : value
}

/** What a passport looks like over the API: the journal without the owner-tier ciphertext. */
function publicView(record: PassportRecord) {
  const tip = record.states.filter((state) => state.network === 'accepted' || state.network === 'dry-run').at(-1)
  const journal = summariseJournal(record)
  let payload: unknown = tip?.payloadPublic
  try {
    payload = tip == null ? undefined : JSON.parse(tip.payloadPublic)
  } catch {
    // Left as the string it is.
  }
  return {
    passportId: record.passportId,
    brandId: record.brandId,
    profile: record.profile,
    // Present only for a passport journalled under a retired profile: the page then offers no write and names the replacement.
    ...(isRetiredProfile(record.profile) ? { profileRetired: { replacedBy: RETIRED_PROFILE_REPLACEMENTS[record.profile] } } : {}),
    status: journal.status,
    demonstration: passportIsDemo(record.passportId),
    holder: record.holder,
    createdAt: record.createdAt,
    payload,
    journal,
    states: record.states.map((s: StateEntry) => ({
      op: s.op,
      txid: s.txid,
      timestamp: s.timestamp,
      actor: s.actor,
      index: s.index,
      refusal: s.refusal,
      network: s.network,
      proven: s.proof != null,
      proofPushed: s.proofPushed === true,
      blockHeight: s.proof?.blockHeight,
    })),
    acceptanceRecords: record.acceptanceRecords,
  }
}

// Digest the entire JSON request, including restricted fields, without retaining a second plaintext copy.
// Object order is irrelevant. Array order, missing fields and nulls remain significant.
function digest(value: unknown): string {
  const json = JSON.stringify(value, (_key, part) =>
    typeof part === 'object' && part !== null && !Array.isArray(part)
      ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]]))
      : part)
  return createHash('sha256').update(json).digest('hex')
}

function receipt(record: PassportRecord) {
  const { operationId, itemReference, network } = record.registration!
  const issue = record.states[0]!
  if (issue.network === 'refused' || issue.network === 'not-sent') {
    throw new HttpError(409, issue.network === 'refused' ? 'network-refused' : 'retraction-pending',
      'The original transaction is being withdrawn. Ask the operator to confirm withdrawal before retrying.')
  }
  const status = issue.network === 'accepted' || issue.network === 'dry-run' ? issue.network : 'pending'
  return { operationId, passportId: record.passportId, itemReference, network, status, txid: issue.txid, proven: issue.proof != null }
}

export function createServer(options: ServerOptions): express.Express {
  const { platform, auth } = options
  const { store, parties, writer, custody, claims, config } = platform
  const policy = { host: config.passportHost, prefix: config.gs1Prefix, allocations: config.gs1Allocations }
  const demo = isDemonstrationPolicy(policy)
  // How lifecycle claims are read: by the index's anchors and this application's records, each verified with the pinned schema the EPCIS exchange provisioned.
  const schemaCheck = options.exchange == null ? undefined : eventSchemaCheck(options.exchange.artefactsDir)
  const claimsReader: ClaimsReaderOptions = {
    ...platform.lifecyclePolicy,
    store,
    index: platform.index,
    ...(config.registry.url == null ? {} : { registry: { url: config.registry.url } }),
    ...(platform.chainTracker === 'scripts only' ? {} : { chainTracker: platform.chainTracker }),
    ...(schemaCheck == null ? {} : { schemaCheck }),
  }
  const app = express()
  app.disable('x-powered-by')

  // The trial has no access to the wallet, journal, accounts or live routes.
  app.use(trialPrefix, async (req, res) => {
    const result = await preview(req.method, req.originalUrl, demo && config.network === 'test')
    res.status(result.status).set(result.headers).end(req.method === 'HEAD' ? undefined : result.body)
  })

  // Better Auth owns /api/auth; it must see the raw body, so it is mounted before the JSON parser.
  if (auth != null) app.all('/api/auth/{*splat}', toNodeHandler(auth))

  const session = async (req: Request): Promise<Session | undefined> => (auth == null ? options.devSession : await sessionFrom(auth, req.headers))
  const requireSession = async (req: Request): Promise<Session> => {
    const s = await session(req)
    if (s == null) throw new HttpError(401, 'sign-in-required', 'sign in first')
    return s
  }
  // The EPCIS routes come before the JSON parser too: an import is taken as the exact bytes that arrived. They are handed
  // the exchange and the sign-in check and nothing else of the platform, so no import or pull can reach the wallet or the writer.
  if (options.exchange != null) app.use('/api/epcis', epcisRoutes({ exchange: options.exchange, requireSession }))
  app.use(express.json({ limit: '1mb' }))

  const wrap = (handler: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).then((body) => {
      if (!res.headersSent) res.json(body)
    }, next)
  }
  const requireMember = async (req: Request, brandId: string): Promise<Session> => {
    const s = await requireSession(req)
    if (!s.brandIds.includes(brandId)) throw new HttpError(403, 'not-a-member', `you are not a member of brand ${brandId}`)
    return s
  }
  // Express has decoded the route parameter once. Escapes inside the Digital Link
  // (such as %2F in the serial) are part of the stored identifier.
  const passportFrom = async (passportId: string): Promise<PassportRecord> => {
    const record = await store.getPassport(passportId)
    if (record == null) throw new HttpError(404, 'passport-unknown', `no passport ${passportId} in this platform's journal`)
    return record
  }
  /**
   * Who may act on a held passport: a member of the brand while the brand
   * holds it; the recipient, with the claim code they accepted with, once a
   * hand-on moved control to them.
   */
  const actorFor = async (req: Request, record: PassportRecord, partyName = record.holder.party): Promise<Party> => {
    const separator = partyName.indexOf(':')
    const scope = partyName.slice(0, separator)
    const id = partyName.slice(separator + 1)
    if (scope === 'brand') {
      await requireMember(req, record.brandId)
      return parties.brand(id)
    }
    if (scope === 'member') {
      const member = parties.member((await requireSession(req)).userId)
      if (member.name !== partyName) throw new HttpError(403, 'recipient-wrong', 'only the named member holds this passport')
      return member
    }
    if (scope === 'recipient') {
      const claimCode = typeof req.body?.claimCode === 'string' ? req.body.claimCode : undefined
      const offer = await store.getOffer(id)
      if (claimCode == null || offer?.claimCodeHash == null || sha256hex(claimCode) !== offer.claimCodeHash) throw new HttpError(403, 'claim-code-required', 'the holder acts with the claim code they accepted with')
      return parties.recipient(id)
    }
    throw new HttpError(409, 'holder-unknown', `the holder ${record.holder.party} is not one this platform acts for`)
  }

  // ------------------------------------------------------------------ open reads

  app.get(
    '/api/health',
    wrap(async () => {
      // A validator service is asked again each time, so one that was started or stopped since the last look is reported as it is now.
      await platform.profiles.checkEngine()
      return {
        ok: true,
        network: config.network,
        index: { url: platform.index.url, joined: config.index.joined, inProcess: platform.devIndex != null, configured: config.index.url },
        publisherKey: platform.wallet.identityKey,
        wallet: platform.wallet.kind,
        livePublishing: config.livePublishing,
        oneColorPreview: previewEnabled(demo && config.network === 'test') || undefined,
        // Without the engine a profile held by a binding cannot be written, and its readings say "not checked".
        validationEngine: platform.profiles.engineProblem == null,
        // Where the engine runs: in this process, or in the validator service VALIDATOR_URL names.
        validationEngineKind: platform.profiles.engineKind,
        identifiers: { host: policy.host, prefix: policy.prefix, demonstration: demo },
        signIn: auth != null,
        devSession: auth == null && options.devSession != null ? { name: options.devSession.name, brandIds: options.devSession.brandIds } : undefined,
      }
    })
  )

  app.get(
    '/api/profiles',
    wrap(async () => [
      ...currentProfiles().map((profile) => ({ ...profile, format: 'manifest' })),
      ...platform.profiles.list().map((profile) => ({ id: profile.profile, title: profile.binding.title, description: profile.binding.scope, format: 'binding', issueSuccessor: sectorIssueSuccessor(profile.profile) })),
    ])
  )
  app.get(
    '/api/profiles/:id',
    wrap(async (req) => {
      const id = param(req, 'id')
      const bound = platform.profiles.get(id)
      // A profile held by a binding has no field list: its product document is the profile's own data model, and the form asks for its code lists as it needs them.
      // The form is closed while the engine is unavailable, so the engine is looked at again here: a validator service that came back opens it.
      if (bound != null) {
        await platform.profiles.checkEngine()
        return { ...platform.profiles.describe(bound), examples: demo ? sectorExamples(bound, policy) : [], demonstration: demo }
      }
      // Gone, not unknown: the profile was published and is retired, so no form, sample or schema is served for it.
      if (isRetiredProfile(id)) throw new HttpError(410, PROFILE_RETIRED, describeRetiredProfile(id))
      if (!isProfileId(id)) throw new HttpError(404, 'profile-unknown', `${id} is not a profile this platform knows`)
      const manifest = manifestFor(id)
      return {
        id,
        format: 'manifest',
        title: manifest.title,
        description: manifest.description,
        fields: manifest.fields.map((f) => ({ key: f.key, label: f.label, valueType: f.valueType, unit: f.unit, accessTier: f.accessTier, obligation: f.obligation, cardinality: f.cardinality, codeList: f.codeList, constraints: f.constraints, note: f.note, group: f.group })),
        publicSchema: readPublicPayloadSchema(id),
        restrictedSchema: readRestrictedPayloadSchema(id),
        ...(() => {
          const { payload, problems } = sampleWithProblems(id, demo)
          return { sample: payload, sampleProblems: problems }
        })(),
      }
    })
  )

  app.get(
    '/api/profiles/:id/codes',
    wrap(async (req) => {
      const bound = platform.profiles.get(param(req, 'id'))
      if (bound == null) throw new HttpError(404, 'profile-unknown', `${param(req, 'id')} is not a profile held by a binding here`)
      const asked = req.query.class
      const classes = (Array.isArray(asked) ? asked : [asked]).filter((name): name is string => typeof name === 'string').slice(0, 64)
      return await platform.profiles.codeLists(bound, classes)
    })
  )

  app.get(
    '/api/verify',
    wrap(async (req) => {
      const passportId = typeof req.query.passportId === 'string' ? req.query.passportId : undefined
      if (passportId == null) throw new HttpError(400, 'passport-id-required', 'give passportId')
      try {
        return await platform.read(passportId)
      } catch (cause) {
        throw new HttpError(404, 'not-found', cause instanceof Error ? cause.message : String(cause))
      }
    })
  )

  app.get('/api/passports/:ref', wrap(async (req) => publicView(await passportFrom(param(req, 'ref')))))
  // Every lifecycle claim that concerns the passport: EPCIS lifecycle claims found by its anchors and this application's records, each verified, and historical native claims read under their own rules.
  app.get('/api/passports/:ref/claims', wrap(async (req) => await readPassportClaims((await passportFrom(param(req, 'ref'))).passportId, claimsReader)))
  // The exact bytes of an EPCIS lifecycle claim this application holds: what was signed, sent and anchored, verifiable without this application.
  app.get(
    '/api/lifecycle-claims/:id',
    wrap(async (req, res) => {
      const id = decodeURIComponent(param(req, 'id'))
      const record = (await store.listClaims()).filter(isEpcisLifecycleRecord).find((c) => c.attestationId === id || c.id === id)
      if (record == null) throw new HttpError(404, 'claim-unknown', `this application holds no EPCIS lifecycle claim ${id}`)
      res.type(EPCIS_LIFECYCLE_MEDIA_TYPE).send(Buffer.from(record.bytes, 'utf8'))
    })
  )

  app.get('/api/offers/:requestId', wrap(async (req) => await custody.preview(param(req, 'requestId'))))
  app.post('/api/offers/:requestId/accept', wrap(async req => {
    const member = await session(req)
    return await custody.accept({ requestId: param(req, 'requestId'), claimCode: req.body?.claimCode, recipient: member == null ? undefined : parties.member(member.userId) })
  }))
  app.post('/api/offers/:requestId/decline', wrap(async req => {
    const member = await session(req)
    return await custody.decline(param(req, 'requestId'), req.body?.claimCode, member == null ? undefined : parties.member(member.userId).identityKey)
  }))

  // ------------------------------------------------------------------ signed in

  app.get(
    '/api/me',
    wrap(async (req) => {
      const s = await requireSession(req)
      return { ...s, brands: await store.listBrands(s.brandIds) }
    })
  )

  app.get('/api/brands', wrap(async (req) => await store.listBrands((await requireSession(req)).brandIds)))
  app.post(
    '/api/brands',
    wrap(async (req) => {
      const s = await requireSession(req)
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 128) : ''
      if (name === '') throw new HttpError(400, 'name-required', 'a brand needs a name')
      let id: string
      if (auth == null) {
        // Development without sign-in: one brand per name, owned by the development session.
        id = `dev-${slugOf(name)}`
        if (!s.brandIds.includes(id)) s.brandIds.push(id)
      } else {
        const slug = `${slugOf(name)}-${Date.now().toString(36)}`
        const organisation = await auth.api.createOrganization({ body: { name, slug }, headers: fromNodeHeaders(req.headers) })
        if (organisation == null) throw new HttpError(500, 'brand-not-created', 'the organisation was not created')
        id = organisation.id
      }
      const party = parties.brand(id)
      const brand = { id, name, identityKey: party.identityKey, did: party.did, createdAt: new Date().toISOString() }
      await store.saveBrand(brand)
      return brand
    })
  )

  app.get(
    '/api/brands/:brandId/passports',
    wrap(async (req, res) => {
      await requireMember(req, param(req, 'brandId'))
      res.set('Cache-Control', 'private, no-store')
      return (await store.listPassports({ brandId: param(req, 'brandId') })).map((p) => ({ ...publicView(p), ...catalogueBinding(p) }))
    })
  )

  app.get('/api/brands/:brandId/product-numbers', wrap(async (req, res) => {
    const brandId = param(req, 'brandId')
    await requireMember(req, brandId)
    res.set('Cache-Control', 'private, no-store')
    const grant = policy.allocations?.get(brandId)
    return { prefix: policy.prefix, demonstration: demo, ...grant }
  }))

  app.get('/api/brands/:brandId/products', wrap(async (req, res) => {
    const brandId = param(req, 'brandId')
    await requireMember(req, brandId)
    res.set('Cache-Control', 'private, no-store')
    return store.listProducts(brandId)
  }))

  // Each save creates a revision. Only an explicit publication changes the public snapshot.
  app.post('/api/brands/:brandId/products', wrap(async (req, res) => {
    const brandId = param(req, 'brandId')
    await requireMember(req, brandId)
    res.set('Cache-Control', 'private, no-store')
    if (!await store.getBrand(brandId)) throw new HttpError(404, 'brand-unknown', 'Unknown brand.')
    const { name, description = '', expectedRevision = null, publish = false } = req.body ?? {}
    let itemReference = req.body?.itemReference
    if (req.body?.gtin !== undefined) {
      if (itemReference != null) throw new HttpError(400, 'invalid-product', 'Supply a GTIN or an item reference, never both.')
      try { itemReference = authorisedGtin(policy, brandId, req.body.gtin) }
      catch (cause) { throw new HttpError(400, 'identifier-refused', (cause as Error).message) }
    }
    if (typeof itemReference !== 'string' || typeof name !== 'string' || !name.trim() || name.length > 128 ||
        typeof description !== 'string' || description.length > 2000 || typeof publish !== 'boolean') {
      throw new HttpError(400, 'invalid-product', 'Give the product a name, an item reference and an optional description.')
    }
    let gtin: string
    try {
      gtin = productGtin(policy, brandId, itemReference)
    } catch {
      throw new HttpError(400, 'invalid-reference', 'Check the number of digits in the item reference.')
    }
    const previous = await store.getProduct(gtin)
    const currentRevision = previous?.revision ?? null
    const conflict = () => new HttpError(409, 'product-conflict', 'The reference is in use or the product changed. Reload before saving.')
    if ((previous && previous.brandId !== brandId) || currentRevision !== expectedRevision) throw conflict()
    const details = { name: name.trim(), description: description.trim(), revision: (currentRevision ?? 0) + 1 }
    const published = publish ? details : previous?.published
    const product = { gtin, brandId, itemReference, ...details, ...(published ? { published } : {}) }
    if (!await store.saveProduct(product, currentRevision, policy.host)) throw conflict()
    return { ...product, lots: previous?.lots }
  }))

  app.post('/api/brands/:brandId/products/:gtin/lots', wrap(async (req, res) => {
    const brandId = param(req, 'brandId')
    await requireMember(req, brandId)
    res.set('Cache-Control', 'private, no-store')
    const gtin = param(req, 'gtin')
    const product = await store.getProduct(gtin)
    if (!product?.published || product.brandId !== brandId || product.published.revision !== req.body?.revision) {
      throw new HttpError(409, 'model-conflict', 'Choose the current published product version for this brand.')
    }
    let current: string
    try { current = productGtin(policy, brandId, product.itemReference) }
    catch (cause) { throw new HttpError(400, 'identifier-refused', (cause as Error).message) }
    if (current !== gtin) {
      throw new HttpError(409, 'model-conflict', 'The product number is outside the current allocation.')
    }
    const number = typeof req.body.number === 'string' ? req.body.number.trim() : ''
    const details = typeof req.body.details === 'string' ? req.body.details.trim() : ''
    if (!validQualifier(number) || !details || details.length > 2000) {
      throw new HttpError(400, 'invalid-lot', 'Enter a lot number of up to 20 GS1 characters and public details of up to 2,000 characters.')
    }
    const lot = { number, details, revision: product.published.revision }
    if (!await store.publishLot(gtin, brandId, lot)) throw new HttpError(409, 'lot-conflict', 'The lot already exists or the product changed.')
    return lot
  }))

  // Share preparation across concurrent retries in this process. The journal's unique index
  // also prevents a second process from reserving and sending a competing transaction.
  const preparing = new Map<string, { requestDigest: string; result: Promise<PassportRecord> }>()
  const registrationScope = async (req: Request, brandId: string) => {
    const { userId } = await requireMember(req, brandId)
    if (req.query.network !== undefined && req.query.network !== config.network) {
      throw new HttpError(409, 'network-mismatch', 'The requested network differs from this deployment.')
    }
    return digest([userId, brandId, config.network, platform.wallet.kind, platform.wallet.identityKey])
  }

  app.get(
    '/api/brands/:brandId/registrations/:operationId',
    wrap(async (req, res) => {
      res.set('Cache-Control', 'private, no-store')
      const brandId = param(req, 'brandId')
      const scope = await registrationScope(req, brandId)
      const record = await store.getRegistration(scope, param(req, 'operationId'))
      if (!record || record.brandId !== brandId || record.registration?.network !== config.network) {
        throw new HttpError(404, 'registration-unknown', 'No registration was found for this account, brand and network.')
      }
      const result = receipt(await writer.reconcileRegistration(record))
      if (result.status === 'pending') res.status(202)
      return result
    })
  )

  app.post(
    '/api/brands/:brandId/passports',
    wrap(async (req, res) => {
      res.set('Cache-Control', 'private, no-store')
      const brandId = param(req, 'brandId')
      const scope = await registrationScope(req, brandId)
      const operationId = req.get('Idempotency-Key') ?? randomUUID()
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(operationId)) throw new HttpError(400, 'invalid-key', 'Use a single opaque registration key of up to 128 letters, digits, underscores or hyphens.')
      const requestDigest = digest(req.body ?? {})
      const replay = (record: PassportRecord) => {
        const registration = record.registration!
        if (registration.requestDigest !== requestDigest) throw new HttpError(409, 'idempotency-conflict', 'This key was used for a different registration.')
        const issue = record.states[0]!
        if (issue.network !== 'accepted' && issue.network !== 'dry-run') {
          const pending = receipt(record)
          res.status(202)
          return pending
        }
        // A later transfer, update or retirement must not replace the original ISSUE result.
        return publicView({
          ...record, profile: registration.profile, status: 'active', states: [issue], acceptanceRecords: [],
          holder: { party: issue.actor, controllerKey: issue.controllerKey },
        })
      }
      const saved = await store.getRegistration(scope, operationId)
      if (saved) return replay(saved)
      const brandRecord = await store.getBrand(brandId)
      if (brandRecord == null) throw new HttpError(404, 'brand-unknown', `no brand ${brandId}`)
      const { profile, itemReference, serial, payload, ownerFields } = req.body ?? {}
      const bound = typeof profile === 'string' ? platform.profiles.get(profile) : undefined
      if (typeof profile === 'string') requireIssuableProfile(profile)
      if (bound == null && !isProfileId(profile)) throw new HttpError(400, 'profile-unknown', `${String(profile)} is not a profile this platform knows`)
      if (typeof itemReference !== 'string' || typeof serial !== 'string') throw new HttpError(400, 'identifier-required', 'give itemReference (digits) and serial')
      let passportId: string
      try {
        passportId = mintPassportId(policy, itemReference, serial, brandId)
      } catch (cause) {
        throw new HttpError(400, 'identifier-refused', cause instanceof Error ? cause.message : String(cause))
      }
      const gtin = productGtin(policy, brandId, itemReference)
      const model = await store.getProduct(gtin)
      if (model && (model.brandId !== brandId || !model.published || req.body.modelRevision !== model.published.revision)) {
        throw new HttpError(409, 'model-conflict', 'Choose the published product version for this brand and item reference.')
      }
      if (!model && (req.body.modelRevision != null || itemReference.length === 14)) throw new HttpError(409, 'model-unknown', 'This product is unavailable.')
      const snapshot = model?.published
      const lot = req.body.lot
      if (lot != null && (!snapshot || !model?.lots?.some(entry => entry.number === lot && entry.revision === snapshot.revision))) {
        throw new HttpError(409, 'lot-conflict', 'Choose a lot published for this product version.')
      }
      if (snapshot && profile === 'general@2' &&
          ((payload?.name != null && payload.name !== snapshot.name) || (payload?.serialNumber != null && payload.serialNumber !== serial))) {
        throw new HttpError(409, 'model-mismatch', 'The name and serial must match the selected product and identifier.')
      }
      // Under a binding the body carries the complete product document. It is validated against the identifier minted here, which is the one the state signs.
      const product = objectOf(req.body?.product)
      if (bound != null && product == null) throw new HttpError(400, 'product-required', `${bound.profile} is held by a binding: send the complete product document as product`)
      const registration: Registration = {
        ...(lot ? { lot } : {}),
        ...(snapshot ? { model: { gtin, ...snapshot } } : {}),
        operationId, scope, requestDigest, itemReference, network: config.network,
        wallet: platform.wallet.kind, publisher: platform.wallet.identityKey, profile,
      }
      const key = scope + ':' + operationId
      const inflight = preparing.get(key)
      if (inflight) {
        if (inflight.requestDigest !== requestDigest) throw new HttpError(409, 'idempotency-conflict', 'This key is being used for a different registration.')
        return replay(await inflight.result)
      }
      const issue = async () => {
        const common = { brandId, brand: parties.brand(brandId), passportId, registration }
        try {
          const outcome = bound != null
            ? await writer.issue({ ...common, profile: bound.profile, product })
            : await writer.issue({ ...common, profile, payload: snapshot && profile === 'general@2' ? { ...objectOf(payload), name: snapshot.name, serialNumber: serial } : payload ?? {}, ownerFields: ownerFields ?? {} })
          return outcome.record
        } catch (cause) {
          // The journal may already own this operation after a lost reply or a concurrent POST.
          const retained = await store.getRegistration(scope, operationId)
          if (retained) return retained
          throw cause
        }
      }
      const result = issue()
      preparing.set(key, { requestDigest, result })
      try {
        return replay(await result)
      } finally {
        preparing.delete(key)
      }
    })
  )

  app.post(
    '/api/passports/:ref/update',
    wrap(async (req) => {
      const record = await passportFrom(param(req, 'ref'))
      const actor = await actorFor(req, record)
      if (Object.hasOwn(req.body ?? {}, 'migrateTo')) {
        const body = objectOf(req.body)
        const payload = objectOf(body?.payload)
        if (!body || body.migrateTo !== 'general@2' || typeof body.source !== 'string' || !payload ||
            Object.keys(body).some(key => !['migrateTo', 'source', 'payload', 'claimCode'].includes(key))) {
          throw new HttpError(400, 'migration-request-invalid', 'Supply migrateTo general@2, the source outpoint and a complete public payload only.')
        }
        const outcome = await writer.migrateGeneral({ record, actor, source: body.source, payload })
        return publicView(outcome.record)
      }
      // ownerFields absent carries the current owner tier unchanged; {} seals an empty one.
      const ownerFields = typeof req.body?.ownerFields === 'object' && req.body.ownerFields != null ? req.body.ownerFields : undefined
      const product = objectOf(req.body?.product)
      // Under a binding the body carries the complete product document; the writer refuses the wrong one of the two for the passport's profile.
      const outcome = await writer.update({ record, actor, ...(product == null ? { payload: req.body?.payload ?? {}, ownerFields } : { product }), eventData: req.body?.eventData })
      return publicView(outcome.record)
    })
  )

  // The holder's view of a passport under a profile held by a binding. A POST, because a recipient proves they hold it with the claim code in the body.
  app.post(
    '/api/passports/:ref/authorised-view',
    wrap(async (req) => {
      const record = await passportFrom(param(req, 'ref'))
      const holder = await actorFor(req, record)
      if (platform.profiles.get(record.profile) == null) throw new HttpError(409, 'profile-not-bound', `${record.profile} is not held by a binding this application registered: this view exists for product documents that are split into a public and a restricted part`)
      return await platform.readAuthorised(record, holder)
    })
  )

  app.post(
    '/api/passports/:ref/offer',
    wrap(async (req) => {
      const record = await passportFrom(param(req, 'ref'))
      const terms = typeof req.body?.terms === 'object' && req.body.terms != null ? req.body.terms : { word: 'Handed on' }
      const created = await custody.offer({ record, holder: name => actorFor(req, record, name), requestId: req.body?.requestId, terms, mechanism: req.body?.mechanism, recipientIdentityKey: req.body?.recipientIdentityKey })
      return { ...created, offer: { ...created.offer, status: offerStatusFor(record, created.offer) } }
    })
  )

  app.post(
    '/api/offers/:requestId/withdraw',
    wrap(async (req) => {
      const offer = await store.getOffer(param(req, 'requestId'))
      if (offer == null) throw new HttpError(404, 'offer-unknown', `no offer ${param(req, 'requestId')}`)
      const record = await passportFrom(offer.passportId)
      const holder = await actorFor(req, record, offerHolderName(record, offer))
      return await custody.withdraw(param(req, 'requestId'), holder)
    })
  )

  app.get(
    '/api/passports/:ref/offers',
    wrap(async (req) => {
      const record = await passportFrom(param(req, 'ref'))
      await requireMember(req, record.brandId)
      return (await store.listOffers({ passportId: record.passportId })).map(offer => {
        const { claimCodeHash: _hidden, ...publicFields } = offer
        return { ...publicFields, status: offerStatusFor(record, offer) }
      })
    })
  )

  app.post(
    '/api/passports/:ref/retire',
    wrap(async (req) => {
      const record = await passportFrom(param(req, 'ref'))
      const actor = await actorFor(req, record)
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'retired'
      const outcome = await writer.retire({ record, actor, reason })
      return publicView(outcome.record)
    })
  )

  app.post(
    '/api/passports/:ref/states/:txid/resolve',
    wrap(async (req) => {
      const record = await passportFrom(param(req, 'ref'))
      await requireMember(req, record.brandId)
      const outcome = req.body?.outcome
      if (outcome !== 'sent' && outcome !== 'abandoned') throw new HttpError(400, 'outcome-required', "outcome must be 'sent' or 'abandoned'")
      return publicView(await writer.resolveInterrupted(record, param(req, 'txid'), outcome))
    })
  )

  /**
   * Sign an EPCIS lifecycle claim about the passport, as the signed-in member. The body names the event in one of three
   * ways: `event`, an EPCIS 2.0.1 event the member entered; `imported`, an event the EPCIS exchange retained, by its
   * import and pointer, which is signed with a source link back to the import; or `correctionOf`, a claim this
   * application holds, which a new claim declares in error with the event's own error declaration. The original is
   * never changed. `submit: true` then sends it to the registry, a separate step.
   */
  app.post(
    '/api/passports/:ref/claims',
    wrap(async (req) => {
      const s = await requireSession(req)
      const record = await passportFrom(param(req, 'ref'))
      refuseRetiredProfile(record.profile)
      const body = objectOf(req.body) ?? {}
      if (body.eventType !== undefined) {
        throw new HttpError(400, 'four-category-claims-retired', 'This application no longer issues dpp-lifecycle-v1 claims with an Origin, Transfer, Transformation or Disposition event type. Send the EPCIS event that happened as event, or name an event the EPCIS exchange retained as imported. Nothing was signed.')
      }
      // A declaration of error keeps the role of the claim it corrects; every other claim states its own.
      const role = typeof body.correctionOf === 'string' && body.assertedRole === undefined ? 'authorised-reporter' : body.assertedRole
      if (typeof role !== 'string' || !(EPCIS_LIFECYCLE_ROLES as readonly string[]).includes(role)) throw new HttpError(400, 'asserted-role-required', `assertedRole must be one of ${EPCIS_LIFECYCLE_ROLES.join(', ')}`)
      const strings = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every((v) => typeof v === 'string') ? (value as string[]) : undefined)
      if (body.authorityScope !== undefined && strings(body.authorityScope) == null) throw new HttpError(400, 'authority-scope-invalid', 'authorityScope must be an array of passport identifiers')
      if (body.requiredExtensions !== undefined && strings(body.requiredExtensions) == null) throw new HttpError(400, 'required-extensions-invalid', 'requiredExtensions must be an array of rule identifiers')
      const issue: Omit<IssueClaimInput, 'event'> = {
        issuer: parties.member(s.userId),
        assertedRole: role as EpcisLifecycleRole,
        expectedPassport: record.passportId,
        ...(strings(body.authorityScope) == null ? {} : { authorityScope: strings(body.authorityScope) }),
        ...(typeof body.issuerParty === 'string' && body.issuerParty !== '' ? { issuerParty: body.issuerParty } : {}),
        ...(strings(body.requiredExtensions) == null ? {} : { requiredExtensions: strings(body.requiredExtensions) }),
        ...(Array.isArray(body.extensionContexts) ? { extensionContexts: body.extensionContexts as Array<Record<string, string>> } : {}),
        ...(schemaCheck == null ? {} : { schemaCheck }),
      }
      let event: Record<string, unknown> | undefined
      const imported = objectOf(body.imported)
      if (imported != null) {
        // An event someone else supplied. The member did not observe it, so it is never signed as the observer.
        if (role === 'observer') throw new HttpError(409, 'importer-not-observer', 'An imported event was observed by whoever supplied it, not by this application, so it is not signed as the observer. Sign it as authorised-reporter, or as owner or custodian with your party identifier. Nothing was signed.')
        if (options.exchange == null) throw new HttpError(409, 'epcis-unavailable', 'the EPCIS exchange is not running in this process')
        const importId = typeof imported.importId === 'string' ? imported.importId : ''
        const pointer = typeof imported.pointer === 'string' ? imported.pointer : ''
        const retained = await options.exchange.retainedEvent(importId, pointer)
        if (retained == null) throw new HttpError(404, 'event-unknown', `the EPCIS exchange retains no event at ${pointer} in ${importId}`)
        if (retained.event.conflict?.state === 'open') throw new HttpError(409, 'event-in-conflict', 'Another body is held under this event identifier and the conflict is not decided. Decide it on the Events page first. Nothing was signed.')
        if (retained.event.eventId == null) throw new HttpError(409, 'event-id-missing', 'The retained event declares no eventID. A lifecycle claim carries the event\'s own identifier and never mints one. Nothing was signed.')
        event = retained.body
        const source: EpcisLifecycleSource = { relation: 'imported', sourceDigest: retained.record.sha256, mediaType: retained.record.mediaType, eventPointer: pointer }
        Object.assign(issue, { source, importedFrom: { importId, pointer }, ...(retained.inlineContexts.length === 0 || issue.extensionContexts != null ? {} : { extensionContexts: retained.inlineContexts }) })
      } else if (typeof body.correctionOf === 'string') {
        const original = (await store.listClaims({ passportId: record.passportId })).filter(isEpcisLifecycleRecord).find((c) => c.attestationId === body.correctionOf || c.id === body.correctionOf)
        if (original == null) throw new HttpError(404, 'claim-unknown', `this application holds no EPCIS lifecycle claim ${String(body.correctionOf)} about ${record.passportId}`)
        const claim = parseEpcisLifecycleClaim(original.bytes)
        if (claim.event.errorDeclaration !== undefined) throw new HttpError(409, 'claim-is-declaration', 'That claim already declares its event in error.')
        // EPCIS 2.0.1 section 7.4.1: the same event, with an error declaration added. Nothing else of it changes.
        const reason = body.reason === 'did_not_occur' || body.reason === 'incorrect_data' ? body.reason : undefined
        const corrective = strings(body.correctiveEventIDs)
        event = { ...claim.event, errorDeclaration: { declarationTime: new Date().toISOString(), ...(reason == null ? {} : { reason }), ...(corrective == null || corrective.length === 0 ? {} : { correctiveEventIDs: corrective }) } }
        Object.assign(issue, {
          corrects: claim,
          assertedRole: claim.assertedRole,
          ...(claim.issuerParty == null ? {} : { issuerParty: claim.issuerParty }),
          ...(claim.source == null ? {} : { source: claim.source }),
          ...(original.importedFrom == null ? {} : { importedFrom: original.importedFrom }),
          extensionContexts: claim.eventContext.flatMap((entry) => ('inline' in entry ? [entry.inline] : [])),
          ...(claim.requiredExtensions == null ? {} : { requiredExtensions: claim.requiredExtensions }),
        })
      } else {
        event = objectOf(body.event)
        if (event == null) throw new HttpError(400, 'event-required', 'give the EPCIS event as event, a retained one as imported { importId, pointer }, or a claim to declare in error as correctionOf')
      }
      const issued = await claims.issue({ ...issue, event })
      const claim = body.submit === true ? await claims.submit(issued) : issued
      if (!isEpcisLifecycleRecord(claim)) throw new HttpError(500, 'internal', 'the claim issued is not an EPCIS lifecycle claim')
      return await readLifecycleClaim(claim.bytes, record.passportId, { ...claimsReader, foundBy: ['this-application'], record: claim })
    })
  )

  app.get(
    '/api/operations',
    wrap(async (req) => {
      await requireSession(req)
      await platform.profiles.checkEngine()
      return {
        duties: await pendingDuties(store),
        passports: (await store.listPassports()).map((p) => {
          const journal = summariseJournal(p)
          return { passportId: p.passportId, brandId: p.brandId, status: journal.status, journal }
        }),
        // The engine's problem as it is now, where bound profiles are read from, and each profile folder or bundle that was refused.
        profiles: { engine: { available: platform.profiles.engineProblem == null, kind: platform.profiles.engineKind, problem: platform.profiles.engineProblem }, source: platform.profiles.source, refused: platform.profiles.refusals },
      }
    })
  )
  app.post(
    '/api/operations/run',
    wrap(async (req) => {
      await requireSession(req)
      return { done: await runDuties({ store, index: platform.index, writer }) }
    })
  )

  app.get(
    '/api/wallet',
    wrap(async (req) => {
      await requireSession(req)
      return { kind: platform.wallet.kind, network: config.network, identityKey: platform.wallet.identityKey, balance: await platform.wallet.balance(), livePublishing: config.livePublishing }
    })
  )
  app.post(
    '/api/wallet/funding-address',
    wrap(async (req) => {
      await requireSession(req)
      return await platform.wallet.fundingAddress()
    })
  )
  app.post(
    '/api/wallet/internalize',
    wrap(async (req) => {
      await requireSession(req)
      const { txid, funding } = req.body ?? {}
      if (typeof txid !== 'string' || typeof funding !== 'object') throw new HttpError(400, 'funding-required', 'give the txid and the funding address record it paid')
      return await platform.wallet.internalize(funding, txid)
    })
  )

  // ------------------------------------------------------------------ the identifier host

  // Each identifier's own path is the resolver's: it redirects a browser to the passport page and gives the linkset to a client that asks for it.
  app.use(resolverRoutes({ store, policy }))

  // ------------------------------------------------------------------ the web app

  const webDist = options.webDist
  if (webDist != null && existsSync(join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false }))
    // The passport page lives under /passport, at its identifier's path after it, and every other path is the single-page app's. Its shell is read once, not per request.
    const shell = readFileSync(join(webDist, 'index.html'), 'utf8')
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next()
      res.type('html').send(shell)
    })
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.code, description: error.message, ...error.data })
      return
    }
    if (error instanceof WriteRefused) {
      res.status(error.code.endsWith('-unknown') ? 404 : 409).json({ error: error.code, description: error.message, ...error.data })
      return
    }
    // The package's own refusal of a retired profile, from a helper that checks or starts a payload.
    if (error instanceof ProfileRetiredError) {
      res.status(409).json({ error: error.code, description: error.message, replacedBy: error.replacedBy })
      return
    }
    // A body the JSON parser refused. Its error quotes the body, and a body may hold restricted product data, so neither is logged or sent back.
    const parser = error as { type?: unknown; status?: unknown }
    if (typeof parser?.type === 'string' && parser.type.startsWith('entity.') && typeof parser.status === 'number') {
      res.status(parser.status).json({ error: parser.type === 'entity.too.large' ? 'body-too-large' : 'body-not-json', description: parser.type === 'entity.too.large' ? 'the request body is larger than this API takes' : 'the request body is not JSON' })
      return
    }
    const description = error instanceof Error ? error.message : String(error)
    // The name and the stack only. An error object can carry the request body among its properties, and printing the object would print them.
    console.error(`request failed: ${error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : description}`)
    res.status(500).json({ error: 'internal', description })
  })

  return app
}
