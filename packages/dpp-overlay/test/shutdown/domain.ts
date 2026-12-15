import { createServer, get, type Server } from 'node:http'
import {
  DPP_EVIDENCE_PACKAGE_LINK_TYPE, gs1KeyOf, linksetDocument, parseGs1DigitalLinkUri,
  selectLink, type LinksetDocument,
} from '@bsv/dpp-profiles'
import type { EvidencePackageEnvelope } from '../../src/evidenceExport.js'

// Preserve the logical HTTPS authority and request target, mapping only these two URLs
// to HTTP on separately allocated IPv4 loopback ports. No public DNS, TLS or redirects.
const product = 'https://id.gs1.org/01/09521234543213/21/BAT-0001'
const evidence = 'https://source.example/evidence-package?passportId=' + encodeURIComponent(product)
const linksetType = 'application/linkset+json'
const packageType = 'application/json'
const relation = DPP_EVIDENCE_PACKAGE_LINK_TYPE

function resolveProduct(id: string) {
  const parsed = parseGs1DigitalLinkUri(id)
  if (parsed.kind !== 'uncompressed') return
  return linksetDocument([{
    key: { ai: '01', value: '09521234543213' }, qualifiers: [{ ai: '21', value: 'BAT-0001' }],
    configurationRevision: '1', links: [{ rel: relation, href: evidence,
      title: 'Evidence', type: packageType, default: 'single', disclosure: 'public' }],
  }], { key: gs1KeyOf(parsed), resolverRoot: new URL(product).origin, audience: 'public' })
}

export function selectEvidence(document: LinksetDocument) {
  const selected = selectLink(document, { rel: relation, mediaType: packageType })
  if (selected.outcome !== 'selected' || selected.anchor !== product || selected.scope.granularity !== 'item' ||
      selected.link.href !== evidence || selected.link.type !== packageType || selected.link.public === false) {
    throw new Error('Expected one public evidence link for the exact product')
  }
  return selected.link.href
}

const loopback = '127.0.0.1'

async function serve(logical: string, mediaType: string, read: (url: string) => unknown) {
  const target = new URL(logical)
  const server = createServer((request, response) => {
    const id = 'https://' + request.headers.host + request.url
    if (request.method !== 'GET' || id !== logical || request.headers.accept !== mediaType) {
      response.writeHead(404).end()
      return
    }
    const body = read(id)
    if (!body) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'Content-Type': mediaType }).end(JSON.stringify(body))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, loopback, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string' || address.address !== loopback) {
    server.close()
    throw new Error('Missing local fixture address')
  }
  const port = address.port
  return { server, port, target, mediaType }
}

async function stop(server: Server, expectRefusal = false) {
  if (!server.listening) return
  // Tell the optional suite guard to permit exactly one refused connection on our own closed port.
  if (expectRefusal) Object.defineProperty(server, Symbol.for('dpp.shutdown.expectRefusal'), { value: true })
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
}

type Endpoint = Awaited<ReturnType<typeof serve>>

async function readJson<T>(endpoint: Endpoint, id: string): Promise<T | undefined> {
  const { server, port, target, mediaType } = endpoint
  if (id !== target.href) throw new Error('Unmapped fixture URL')
  // The suite deliberately replaces global fetch. Use a new socket for each request so
  // a previous successful request cannot keep a closed fixture reachable.
  const bytes = await new Promise<Buffer | undefined>((resolve, reject) => {
    const request = get({
      host: loopback, port, path: target.pathname + target.search, agent: false,
      headers: { Host: target.host, Accept: mediaType },
    }, response => {
      const chunks: Buffer[] = []
      response.on('error', reject)
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        if (!server.listening || response.statusCode !== 200 || response.headers['content-type'] !== mediaType) {
          reject(new Error('Unexpected local fixture response'))
        } else resolve(Buffer.concat(chunks))
      })
    })
    request.setTimeout(5000, () => request.destroy(new Error('Local fixture timed out')))
    request.on('error', (error: NodeJS.ErrnoException) => {
      if (!server.listening && error.syscall === 'connect' && error.code === 'ECONNREFUSED') resolve(undefined)
      else reject(error)
    })
  })
  return bytes === undefined ? undefined : JSON.parse(bytes.toString('utf8'))
}

export interface DomainProbe {
  linkResolved: boolean
  downloaded: boolean
  domain: 200 | 'ECONNREFUSED'
  index: 200 | 'ECONNREFUSED' | 'not-requested'
  href?: string
  response?: EvidencePackageEnvelope
}

/** Test transport and subject binding only. The reader still has to verify the returned evidence. */
export async function probeDomain(
  id: string, domainAvailable: boolean, indexAvailable: boolean, envelope: EvidencePackageEnvelope,
): Promise<DomainProbe> {
  if (id !== product) throw new Error('Expected the exact product URL')
  const domain = await serve(product, linksetType, resolveProduct)
  let index: Endpoint | undefined
  try {
    index = await serve(evidence, packageType, () => envelope)
    if (!domainAvailable) await stop(domain.server, true)
    if (!indexAvailable) await stop(index.server, domainAvailable)
    const document = await readJson<LinksetDocument>(domain, id)
    if (document === undefined) {
      return { linkResolved: false, downloaded: false, domain: 'ECONNREFUSED', index: 'not-requested' }
    }
    const href = selectEvidence(document)
    const response = await readJson<EvidencePackageEnvelope>(index, href)
    if (response === undefined) {
      return { linkResolved: true, downloaded: false, domain: 200, index: 'ECONNREFUSED', href }
    }
    if (response?.manifest?.passportId !== id) throw new Error('Downloaded envelope names another passport')
    return { linkResolved: true, downloaded: true, domain: 200, index: 200, href, response }
  } finally {
    await Promise.all([stop(domain.server), ...(index ? [stop(index.server)] : [])])
  }
}
