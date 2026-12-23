// Optional team starter. Only this process transport is shared. The team's
// implementation constructs its own prompts and verifies every decision.
export function serve(dispatch, channel = process) {
  let active = false, pending
  function review(prompt) {
    if (!active || pending) throw new Error('unexpected-review')
    return new Promise(resolve => {
      pending = resolve
      channel.send({ prompt })
    })
  }
  channel.on('message', async ({ op, data }) => {
    if (op === 'decision' && pending) {
      const answer = pending
      pending = undefined
      answer(data)
      return
    }
    if (active || op === 'decision') return channel.send({ error: active ? 'busy' : 'unexpected-decision' })
    active = true
    try {
      const result = await dispatch(op, data, review)
      if (pending) throw new Error('unanswered-review')
      channel.send({ result })
    } catch (error) {
      // Keep exceptions, document contents and implementation paths local.
      const reason = error?.reason
      const known = reason === 'fetch failed' || typeof reason === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(reason)
      channel.send({ error: known ? reason : 'wallet-error' })
    } finally {
      active = false
      pending = undefined
    }
  })
  channel.once('disconnect', () => process.exit())
}
