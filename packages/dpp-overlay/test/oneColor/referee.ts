import { PrivateKey } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { identity, sign } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { reaffirmationProof, type Dispute, type Referee } from '../../experimental/oneColor/freshness.js'

export function referee(now: () => string) {
  const key = PrivateKey.fromRandom()
  const state = {
    signer: key, requests: [] as Dispute[], approved: new Set<string>(), time: '', replay: '',
    challenges: [] as string[], amend: (dispute: Dispute) => dispute,
  }
  const service: Referee = {
    identity: identity(key),
    async reaffirm(dispute, challenge) {
      state.requests.push(dispute)
      state.challenges.push(challenge)
      if (!state.approved.has(canonicalJson(dispute))) return
      const at = state.time || now()
      const proof = reaffirmationProof(state.amend(dispute), state.replay || challenge, at)
      return { at, signature: await sign(state.signer, proof) }
    },
  }
  return { key, service, state }
}
