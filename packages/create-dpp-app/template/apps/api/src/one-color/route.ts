import { createHash } from 'node:crypto'
import { checkHistory, publicBundle, readSnapshot, resolveScan, type Snapshot } from './snapshot.js'
import { render } from './view.js'

export const prefix = '/api/one-color'

const reply = (status: number, body: string | Uint8Array, type: string, download?: string) => ({
  status, body, headers: {
    'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow',
    'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
    ...(download ? { 'content-disposition': 'attachment; filename="' + download + '"' } : {}),
  },
})
const json = (value: unknown, name?: string) => reply(200, JSON.stringify(value), 'application/json; charset=utf-8', name)
const error = (status: number, message: string) => reply(status, JSON.stringify({ error: message }), 'application/json; charset=utf-8')
const missing = () => error(404, 'No such demonstration record')

function serve(url: URL, data: Snapshot) {
  const route = url.pathname.slice(prefix.length)
  const keys = [...url.searchParams.keys()]
  if (keys.length && (keys.length !== 1 || keys[0] !== 'scan' || !['', '/', '/verify'].includes(route))) return missing()
  if (route === '/catalogue') return json({
    network: data.network, synthetic: data.synthetic, checkpoint: data.checkpoint,
    passports: data.passports.map(({ id, scan, passportId, assetId, profile }) => ({ id, scan, passportId, assetId, profile })),
  })
  if (route === '/handover/bicycle') return json(data.handover, 'bicycle-public-handover.json')
  if (route === '/photo/bicycle') {
    return reply(200, Buffer.from(data.handover.files['images/product-v1.webp'], 'base64'), 'image/webp')
  }
  const action = /^\/(record|export|proof|product|offline)\/([a-z]+)$/.exec(route)
  const home = !keys.length && (route === '' || route === '/')
  const scan = url.searchParams.get('scan') ?? action?.[2] ?? route
  const passport = home ? undefined : resolveScan(data.passports, scan)
  if (!home && !passport) return missing()
  if (passport) {
    if (!checkHistory(passport, data.roots)) throw new Error('Inconsistent public history')
    const { evidence, ...publicRecord } = passport
    if (action?.[1] === 'export' || action?.[1] === 'offline') {
      const bundle = publicBundle(data, passport)
      if (action[1] === 'export') return json(bundle, passport.id + '-public.json')
      const digest = createHash('sha256').update(JSON.stringify(bundle)).digest('hex')
      return reply(200, render(data, passport, { digest }), 'text/html; charset=utf-8', passport.id + '-offline.html')
    }
    if (route === '/verify' || action?.[1] === 'record') {
      return json({ network: data.network, synthetic: true, checkpoint: data.checkpoint,
        ...publicRecord, checks: { links: 'verified', inclusion: 'synthetic', signatures: 'verified-at-import' } })
    }
    if (action?.[1] === 'proof') {
      return json({ synthetic: true, passportId: passport.passportId, states: passport.states.map((state, i) => ({
        ...state, proof: evidence.proofs[i], root: data.roots[state.height],
      })) })
    }
  }
  return reply(200, render(data, passport, { scan }), 'text/html; charset=utf-8')
}

export function previewEnabled(testNetwork: boolean, env = process.env) {
  return testNetwork && env.NODE_ENV !== 'production' && env.BSV_NETWORK !== 'mainnet' &&
    env.DPP_1COLOR_PREVIEW === '1' && !!env.DPP_1COLOR_SNAPSHOT
}

export async function preview(method: string, requestUrl: string, testNetwork: boolean, env = process.env) {
  if (!previewEnabled(testNetwork, env)) return missing()
  if (!['GET', 'HEAD'].includes(method)) return error(405, 'Read-only demonstration')
  if (requestUrl.length > 4096) return missing()
  const url = new URL(requestUrl, 'http://localhost')
  if (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/')) return missing()
  try {
    return serve(url, await readSnapshot(env.DPP_1COLOR_SNAPSHOT!))
  } catch {
    return error(503, 'The checked public snapshot is unavailable')
  }
}
