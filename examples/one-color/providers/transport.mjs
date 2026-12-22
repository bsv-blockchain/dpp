// Read only the local endpoints selected for this exercise. A port can
// terminate an authenticated forward. Never follow links from peer data.
import assert from 'node:assert/strict'

function target(endpoint, path) {
  const url = new URL(path, endpoint.url)
  assert(url.origin === endpoint.url && url.protocol === 'http:' && url.hostname === '127.0.0.1' &&
    url.port && !url.username && !url.password, 'Unconfigured endpoint')
  return url
}

export async function getBytes(endpoint, path, options = {}, max = 4000000) {
  const response = await fetch(target(endpoint, path), { ...options, signal: AbortSignal.timeout(10000),
    cache: 'no-store', redirect: 'error' })
  if (!response.ok || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    throw new Error('Unavailable or oversized response')
  }
  const bytes = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    assert(size <= max, 'Oversized response')
    bytes.push(chunk)
  }
  return Buffer.concat(bytes)
}

export const request = async (endpoint, path, options) => JSON.parse(await getBytes(endpoint, path, options))
export const lookup = (endpoint, service, query) => request(endpoint, '/lookup', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ service, query }),
})

export async function unreachable(endpoint, path) {
  let response
  try {
    response = await fetch(target(endpoint, path), { redirect: 'manual', signal: AbortSignal.timeout(5000), cache: 'no-store' })
  } catch (error) {
    // A denial, an HTTP error or an unexplained timeout is inconclusive.
    if (['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(error.cause?.code)) return
    throw new Error('Inconclusive outage observation')
  }
  await response.body?.cancel()
  throw new Error('Endpoint still responds during outage')
}
