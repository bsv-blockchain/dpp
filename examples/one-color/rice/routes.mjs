// Local test policy only. The requester cannot expand the source's
// allow-list. An unknown route or undecided permission releases no bytes.
export const publicFiles = [
  'history.json', 'proofs.json', 'inspection/anchor.hex', 'inspection/anchor.proof',
  'profiles/profile-bundle.json', 'profiles/example-rice-handover@1/binding.json',
  'profiles/example-rice-handover@1/product.schema.json',
]
export const statement = 'inspection/claim.json'
export const source = 'inspection/source.json'
export const optional = 'promotion.webp'
export const restricted = ['lot.bin', 'receipt.bin']
export const domesticFiles = [...publicFiles, statement, source, ...restricted, optional]

export function canIssue(policy) {
  return ['transaction', 'links', 'anchor', 'publicProfile'].every(k => policy[k] === 'allowed')
}

export function allowed(route, policy) {
  if (!canIssue(policy)) return []
  if (['public-one', 'public-two'].includes(route)) return [...publicFiles]
  if (route === 'domestic-recovery' && policy.domesticReplica === 'allowed') return [...domesticFiles]
  if (route === 'named-abroad' && policy.signedResult === 'allowed' && policy.destination === 'B' &&
    policy.purpose === 'inspect' && policy.recipient === 'verifier' && policy.current === true) {
    return [...publicFiles, statement]
  }
  return []
}
