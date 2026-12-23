// One writer per change. The other operator only reads the peer. Prefix
// lengths refer to the same signed history, including all spent predecessors.
export const sites = ['A', 'B']
export const other = site => site === 'A' ? 'B' : 'A'
export const roles = ['passport', 'colour']
export const operations = ['ISSUE', 'hold', 'release', 'profile:managed-exit', 'TRANSFER',
  'hold', 'release', 'hold', 'release']

const view = (passport, colour = passport, anchor = passport > 2, proof = 'included') =>
  ({ passport, colour, anchor, proof })
const secondary = count => ({ ...view(9), secondary: count })
const both = v => ({ A: v, B: v })
const paired = (A, B) => ({ A, B })
const actions = []
function step(id, site, action, expect, source) {
  actions.push({ id, site, action, expect, source })
}

step('empty', null, 'observe', both(view(0)))
step('issue', 'A', 'submit', paired(view(1), view(0)), 0)
step('copy-issue', 'B', 'pull', both(view(1)))
step('hold', 'A', 'submit', paired(view(2), view(1)), 1)
step('copy-hold', 'B', 'pull', both(view(2)))
const held = view(2, 2, true)
step('claim', 'B', 'anchor', paired(view(2), held))
step('copy-claim', 'A', 'pull', both(held))
step('release', 'A', 'submit', paired(view(3), held), 2)
step('copy-release', 'B', 'pull', both(view(3)))
step('exit', 'A', 'submit', paired(view(4), view(3)), 3)
step('retry-exit', 'A', 'retry', paired(view(4), view(3)), 3)
step('copy-exit', 'B', 'pull', both(view(4)))

step('scope-a', 'A', 'scope', both(view(4)))
step('scope-b', 'B', 'scope', both(view(4)))
step('lose-a', 'A', 'down', paired(null, view(4)))
step('transfer', 'B', 'submit', paired(null, view(5, 5, true, 'pending')), 4)
step('passport-proof', 'B', 'passport-proof', paired(null, view(5, 5, true, 'passport')))
step('colour-proof', 'B', 'colour-proof', paired(null, view(5)))
step('buyer-hold', 'B', 'submit', paired(null, view(6)), 5)
step('return-a', 'A', 'resume', paired(view(4), view(6)))
step('interrupt', 'A', 'passport', paired(view(6, 4), view(6)))
step('recover-a', 'A', 'pull', both(view(6)))

step('lose-b', 'B', 'down', paired(view(6), null))
step('buyer-release', 'A', 'submit', paired(view(7), null), 6)
step('return-b', 'B', 'resume', paired(view(7), view(6)))
step('recover-b', 'B', 'pull', both(view(7)))
step('alternate-b', 'B', 'submit', paired(view(7), view(8)), 7)
step('copy-b', 'A', 'pull', both(view(8)))
step('alternate-a', 'A', 'submit', paired(view(9), view(8)), 8)
step('copy-a', 'B', 'pull', both(view(9)))
step('steady', 'both', 'steady', both(view(9)))
step('withdraw-root', null, 'withdraw', both(view(9)))
step('second-issue', 'B', 'submit', paired(view(9), secondary(1)), 'second')
step('copy-second', 'A', 'pull', both(secondary(1)))
step('outside', 'A', 'submit', paired(secondary(2), secondary(1)), 'outside')
step('copy-outside', 'B', 'pull', both(secondary(2)))
for (const site of sites) {
  const suffix = site.toLowerCase()
  const change = v => ({ [site]: v, [other(site)]: secondary(2) })
  step('stop-' + suffix, site, 'down', change(null))
  step('blank-' + suffix, site, 'blank', change(view(0)))
  step('rebuild-' + suffix, site, 'pull', both(secondary(2)))
  step('repeat-' + suffix, site, 'pull', both(secondary(2)))
}
export const steps = actions
export const workFor = site => steps.filter(s => s.site === site || s.site === 'both')
export const needsPacket = step => ['submit', 'retry', 'anchor', 'passport-proof', 'colour-proof'].includes(step.action)
export const packetId = step => step.action === 'retry' ? 'exit' : step.id
export const convergence = [
  ['issue', 'copy-issue'], ['hold', 'copy-hold'], ['claim', 'copy-claim'],
  ['second-issue', 'copy-second'], ['outside', 'copy-outside'],
  ['release', 'copy-release'], ['exit', 'copy-exit'], ['alternate-b', 'copy-b'], ['alternate-a', 'copy-a'],
]
