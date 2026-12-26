// General v4 uses a signed GS1 Digital Link for a catalogue model or lot.
// The public General schema has no lot field. AI 10 lives in the identifier,
// never in an item's serial number or in a quantity of token units.
export type GeneralScope = { host: string, gtin: string } & ({ level: 'model' } | { level: 'lot', number: string })
type Network = 'main' | 'test'

export function checkGeneralScope(scope: GeneralScope) {
  const { gtin, host } = scope
  // The consuming platform pins its own issuer hosts independently.
  if (typeof host !== 'string' || host.length > 253 || !/^[a-z0-9.-]+$/.test(host) ||
      new URL('https://' + host).host !== host) throw new Error('bad-product')
  if (typeof gtin !== 'string' || !/^[0-9]{14}$/.test(gtin) ||
      [...gtin].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 1 : 3), 0) % 10 !== 0) throw new Error('bad-product')
  if (scope.level === 'model' && Object.keys(scope).length === 3) return
  if (scope.level !== 'lot' || Object.keys(scope).length !== 4 || typeof scope.number !== 'string' ||
      !/^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]{1,20}$/.test(scope.number) ||
      scope.number === '.' || scope.number === '..') throw new Error('bad-product')
}

export function generalIdentity(network: Network, scope: GeneralScope, modelIdentifier: string) {
  checkGeneralScope(scope)
  if ((network !== 'main' && network !== 'test') || typeof modelIdentifier !== 'string' || !modelIdentifier.trim()) {
    throw new Error('bad-product')
  }
  const { gtin } = scope
  const model = 'https://' + scope.host + '/01/' + gtin
  const suffix = network === 'test' ? '?network=test' : ''
  if (scope.level === 'model') return { passportId: model + suffix, subject: 'model:' + encodeURIComponent(modelIdentifier) }
  const lot = encodeURIComponent(scope.number)
  return { passportId: model + '/10/' + lot + suffix, subject: 'lot:general:01:' + gtin + '|10:' + lot }
}

export function readGeneralScope(network: Network, record: { passportId: string, subject: string }, modelIdentifier: string) {
  const { host, pathname } = new URL(record.passportId)
  const [, , gtin, ai, number] = pathname.split('/')
  const scope: GeneralScope = ai === undefined ? { level: 'model', gtin, host }
    : { level: 'lot', gtin, host, number: decodeURIComponent(number) }
  const exact = generalIdentity(network, scope, modelIdentifier)
  if (exact.passportId !== record.passportId || exact.subject !== record.subject) throw new Error('bad-product')
  return scope
}
