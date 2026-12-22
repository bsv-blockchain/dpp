// Only the selected BRC-100 transport. Never fall back to another wallet.
export const routes = { desktop: 'secure-json-api', mobile: 'window.CWI' }
export const outcomes = {
  ready: 'Same testnet identity on both checks. Continue in the wallet.',
  cancelled: 'Check cancelled here. Dismiss any remaining wallet prompt.',
  timeout: 'The wallet did not reply in time. Check the connection and try again.',
  unavailable: 'This wallet interface is unavailable. Open the selected wallet and retry.',
  authentication: 'Unlock the test wallet and confirm access before retrying.',
  network: 'The wallet network could not be verified. Stop this trial.',
  mainnet: 'This wallet reports mainnet. Stop and switch to an isolated testnet wallet.',
  identity: 'The wallet did not return a usable identity. Check its permission settings.',
  changed: 'The wallet identity or connection changed. Start a new check.',
  version: 'The wallet version call failed validation or did not respond correctly.',
}

// BRC-205 attributes are all or nothing. Do not display or export the raw
// version, which may contain an account label. The SDK enforces its own
// narrower getVersion bounds before this parser sees any bytes.
export function advertisesColour(version) {
  if (typeof version !== 'string' || version.length > 2048 || /[^\x20-\x7e]/.test(version)) return false
  const [base, ...pairs] = version.split(';')
  if (base.length < 7 || base.length > 30 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*-(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(base)) return false
  if (pairs.at(-1) === '') pairs.pop()
  if (pairs.length > 24) return false
  const keys = new Set()
  let advertised = false
  for (const pair of pairs) {
    const match = /^ ([a-z][a-z0-9-]{0,63})=((?:[A-Za-z0-9._~-]|%[\dA-F]{2})+)$/.exec(pair)
    if (!match || keys.has(match[1])) return false
    const [, key, raw] = match
    keys.add(key)
    const escapes = raw.match(/%[0-9A-F]{2}/g) ?? []
    if (raw.length - 2 * escapes.length > 256 ||
      escapes.some(s => /^[a-zA-Z0-9._~-]$/.test(String.fromCharCode(parseInt(s.slice(1), 16))))) return false
    try { decodeURIComponent(raw) } catch { return false }
    if (key === 'brc207-color' && raw === '4') advertised = true
  }
  return advertised
}

const expired = Symbol('timeout')
const replaced = Symbol('changed')

async function bounded(invoke, signal, timeout) {
  let timer, stop
  try {
    const interrupted = new Promise((_, reject) => {
      stop = () => reject(signal.reason)
      timer = setTimeout(() => reject(expired), timeout)
      signal.addEventListener('abort', stop, { once: true })
    })
    return await Promise.race([Promise.resolve().then(() => {
      signal.throwIfAborted()
      return invoke()
    }), interrupted])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

export async function probe({ device, open, signal, progress, confirm, isCurrent, timeout = 60000 }) {
  let stage = 'unavailable'
  const result = (outcome, advertised = false) => ({
    device, transport: routes[device], outcome, colour: advertised ? 'revision-4' : 'unconfirmed',
    dpp: 'untested',
  })
  async function call(phase, invoke) {
    stage = phase
    signal.throwIfAborted()
    if (!isCurrent()) throw replaced
    progress(phase)
    const value = await bounded(invoke, signal, timeout)
    signal.throwIfAborted()
    return value
  }
  try {
    if (!Object.hasOwn(routes, device)) return result('unavailable')
    const wallet = open(routes[device])
    const network = async () => (await call('network', () => wallet.getNetwork({}))).network
    const identity = async () => (await call('identity', () => wallet.getPublicKey({ identityKey: true }))).publicKey
    await call('unavailable', () => wallet.connectToSubstrate())
    const auth = await call('authentication', () => wallet.waitForAuthentication({}))
    if (auth.authenticated !== true) return result('authentication')
    const chain = await network()
    if (chain !== 'testnet') return result(chain === 'mainnet' ? 'mainnet' : 'network')
    const key = await identity()
    if (typeof key !== 'string' || !/^0[23][0-9a-f]{64}$/i.test(key)) return result('identity')
    // A second deliberate user action prevents an automatic approval loop.
    await call('recheck', confirm)
    const second = await call('authentication', () => wallet.waitForAuthentication({}))
    if (second.authenticated !== true) return result('authentication')
    if (await network() !== 'testnet') return result('changed')
    if (await identity() !== key) return result('changed')
    const { version } = await call('version', () => wallet.getVersion({}))
    if (await network() !== 'testnet' || !isCurrent()) return result('changed')
    return result('ready', advertisesColour(version))
  } catch (error) {
    if (signal.aborted) return result('cancelled')
    if (error === expired) return result('timeout')
    return result(error === replaced || stage === 'recheck' ? 'changed' : stage)
  }
}
