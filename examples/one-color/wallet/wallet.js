// Only the local wallet host can supply a review. Use plain text for every
// product value, claim and identifier, including the signed JSON inspector.
const get = id => document.getElementById(id)
const selector = get('passport')
const modal = get('dialog')
const message = get('message')
const root = get('contents')
const refresh = get('sync')
const names = {
  hold: 'Place hold', release: 'Release hold', transfer: 'Transfer passport', retire: 'Retire passport',
  exit: 'Leave managed custody', correct: 'Review correction', recover: 'Review recovery', receive: 'Resume receipt',
}
const approvals = {
  'accept-issue': 'Accept direct issue', 'fund-direct-issue': 'Fund direct issue',
  hold: 'Place hold', release: 'Release hold', transfer: 'Transfer passport',
  'accept-offer': 'Accept transfer', receive: 'Receive passport', 'retire-and-burn': 'Retire passport',
  'accept-exit': 'Accept personal custody', 'exit-custody': 'Release managed custody', 'receive-exit': 'Receive in personal wallet',
  'delegated-correction': 'Approve delegated correction', 'accept-recovery': 'Accept restricted passport',
  'transfer-recovery': 'Transfer with holds', 'receive-recovery': 'Receive with holds',
}
const roles = {
  'accept-offer': 'Receiving wallet', 'accept-issue': 'First holder', 'fund-direct-issue': 'Issuer wallet',
  'accept-exit': 'Controller wallet', 'exit-custody': 'Custodian wallet', 'accept-recovery': 'Replacement wallet',
}
let current
let selectedTab = 'Product'
let busy = false
function el(tag, text, css) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (css) node.className = css
  return node
}
function button(label, click, css = 'quiet') {
  const b = el('button', label, css)
  b.onclick = click
  return b
}
const pretty = value => JSON.stringify(value, null, 2)
const human = key => key.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase())
const stamp = iso => new Date(iso).toLocaleString('en-AU', {
  timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short',
}) + ' UTC'
function list(values) {
  const table = el('dl')
  for (const [label, value] of Object.entries(values)) {
    if (value == null) continue
    const row = el('div', undefined, 'row')
    row.append(el('dt', label), el('dd', typeof value === 'object' ? JSON.stringify(value) : value))
    table.append(row)
  }
  return table
}
function detail(label, value) {
  const item = el('details')
  item.append(el('summary', label), el('pre', typeof value === 'string' ? value : pretty(value)))
  return item
}
function img(data, label) {
  const image = el('img')
  image.src = data
  image.alt = label
  return image
}
function dialog(label, title, ...nodes) {
  const heading = el('h2', title)
  heading.id = 'title'
  modal.replaceChildren(el('div', label, 'eyebrow'), heading, ...nodes)
  modal.returnValue = ''
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
function controls(...nodes) {
  const group = el('div', undefined, 'actions')
  group.append(...nodes)
  return group
}
const close = () => {
  modal.close()
  modal.replaceChildren()
}
const closeButton = () => button('Close', close, '')
modal.oncancel = event => {
  event.preventDefault()
  close()
}
modal.onclose = () => { if (!modal.open) modal.replaceChildren() }
function showImage(src, name) {
  dialog('Product evidence', name, img(src, name), controls(closeButton()))
}

// Called in the trusted test window. Decline, cancellation and approval are
// separate decisions. Neither reading a field nor pressing Escape approves.
window.reviewInWallet = review => new Promise(resolve => {
  const title = approvals[review.approval]
  if (!title || modal.open) return resolve('decline')
  const product = JSON.parse(review.publicJSON)
  const receiving = review.approval.startsWith('receive')
  const role = roles[review.approval] ?? (receiving ? 'Receiving wallet' : review.custodianBefore ? 'Custodian wallet' : 'Holder wallet')
  const notice = review.irreversibleBurn ? 'This permanently consumes the only unit. The signed history will remain readable.' :
    receiving ? 'Credit the existing signed record once. Declining leaves the transfer intact.' :
      review.operation === 'TRANSFER' ? 'The old wallet loses spend control. Access to private documents is checked separately.' :
        'This decision applies only to the transaction shown below.'
  const transfer = review.controllerAfter && review.controllerAfter !== review.controllerBefore
  const lines = list({
    Product: product.name + ' · ' + product.serialNumber, Passport: review.passportId,
    Operation: review.operation, Authority: review.actorRole, 'Requested by': review.originator,
    'New controller': transfer ? review.controllerAfter : undefined,
    'Network fee': review.feeSatoshis + ' sat', 'Data access': 'Public fields only',
    'Current controller': review.controllerBefore, Actor: review.actor, Network: review.network,
    'Custodian before': review.custodianBefore ?? 'None', 'Custodian after': review.custodianAfter ?? 'None',
    'Resulting status': review.statusAfter, 'Open holds': review.holdsAfter, Findings: review.findingsAfter,
    'Previous care note': review.correction?.before, 'New care note': review.correction?.after,
    'Target record': review.target, 'Recovery authority': review.recoveryAuthority,
    'Carrier value': review.carrierSatoshis + ' sat', 'Change returned': review.changeSatoshis + ' sat',
    'Spends output': review.input, 'Destination script': review.destinationScript || 'Unspendable receipt',
    'Request expiry': stamp(review.expiresAt),
  })
  const answer = value => button(value === 'approve' ? title : human(value), () => modal.close(value),
    value === 'approve' ? review.irreversibleBurn ? 'danger' : '' : 'quiet')
  modal.addEventListener('close', () => resolve(modal.returnValue || 'cancel'), { once: true })
  dialog(role, title, el('p', notice, review.irreversibleBurn ? 'warning' : ''), lines,
    ...[review.carriedHolds && detail('Holds carried forward', review.carriedHolds),
      review.delegation && detail('Delegation evidence', review.delegation)].filter(Boolean),
    detail('Full review and layout digest', review), controls(answer('approve'), answer('decline'), answer('cancel')))
  // A default keyboard action must not approve a spend.
  modal.querySelector('button:last-child').focus({ preventScroll: true })
})

async function perform(task, success = '') {
  if (busy) return
  busy = true
  root.inert = true
  selector.disabled = refresh.disabled = true
  message.className = ''
  message.textContent = 'Checking wallet evidence…'
  try {
    await task()
    rerender(await window.passport('read', selector.value))
    message.textContent = success
  } catch (error) {
    message.className = 'error'
    const decision = error.message.includes('cancelled') ? 'Cancelled.' : error.message.includes('declined') ? 'Declined.' : ''
    if (!current) {
      message.textContent = error.message.includes('gs1-artefacts-unavailable')
        ? 'The pinned GS1 files are missing or changed. Verify the local files before starting.'
        : (decision || 'Wallet unavailable.') + ' Refresh to start again.'
      return
    }
    try {
      rerender(await window.passport('read', selector.value))
      message.textContent = (decision || 'Action unavailable. Check the current record before trying again.') +
        (current.next === 'receive' ? ' Transfer signed. Resume receipt without resending.' : '')
    } catch {
      root.replaceChildren()
      current = undefined
      message.textContent = 'The providers could not confirm this history. Refresh when the evidence is available.'
    }
  } finally {
    busy = false
    root.inert = false
    selector.disabled = refresh.disabled = false
  }
}

function product(panel, view) {
  const fields = Object.fromEntries(Object.entries(view.product).map(([k, v]) => [human(k), v]))
  panel.append(el('h2', 'Product details'), list(fields), detail('Original product JSON', view.history.at(-1).body.publicJSON),
    detail('Passport and wallet identities', {
      passportId: view.passportId, subject: view.subject, assetId: view.assetId, issuer: view.issuer, publisher: view.publisher,
      profile: view.profile, profileDigest: view.profileDigest, recordId: view.recordId, controller: view.controller,
      custodian: view.custody, spendingWallet: view.heldBy, roles: view.roles, holds: view.holds, findings: view.findings,
    }))
}
function activity(panel, view) {
  panel.append(el('h2', 'Signed history'), el('p', 'Newest first. Open a record to inspect every signed field and its digest.'))
  for (const [i, s] of Array.from(view.history.entries()).reverse()) {
    const reason = s.body.event?.changeReason?.replace('profile:', '').replaceAll('-', ' ') ?? s.body.op.toLowerCase()
    const line = detail((i + 1) + '. ' + human(reason) + ' · ' + s.body.status, s)
    line.querySelector('summary').append(el('p', stamp(s.body.timestamp)))
    panel.append(line)
  }
}
async function openDocument() {
  const at = current.view.recordId
  dialog('Restricted evidence', 'Workshop report', el('p', 'Confirming recipient permission…'), controls(closeButton()))
  const page = modal.firstChild
  try {
    const data = await window.passport('document', selector.value, at)
    if (!modal.open || modal.firstChild !== page) return
    dialog('Restricted evidence', 'Workshop report', el('p', data.note), img(data.photo, 'Workshop wheel photograph'), controls(closeButton()))
  } catch {
    if (modal.open && modal.firstChild === page) dialog('Restricted evidence', 'Access unavailable',
      el('p', 'A current permission for this wallet and transfer is required.'), controls(closeButton()))
  }
}
function evidence(panel) {
  const { inspection, observation, delivery, image, canOpen } = current
  function file(title, status, handle, label = 'Open') {
    const row = el('div', undefined, 'attachment')
    const info = el('div')
    info.append(el('strong', title), el('p', status))
    row.append(info)
    if (handle) row.append(button(label, handle))
    panel.append(row)
  }
  panel.append(el('h2', 'Evidence and access'))
  if (image) file('Product photograph', delivery ? 'Version 1 · Signed inventory' : 'Checked against the retained digest',
    () => showImage(image, 'Product photograph'))
  else file('Product photograph', delivery?.report.photo ?? 'No photo supplied for this example')
  if (delivery) {
    file('Optional photograph', delivery.report.optionalPhoto, delivery.optional &&
      (() => showImage(delivery.optional, 'Optional photograph')))
    file('Workshop report', canOpen ? 'Restricted · Check permission on open' : 'Restricted · No current access',
      canOpen && openDocument, 'Open report')
    panel.append(detail('Delivery checks', delivery.report))
  }
  if (current.anchor === 'unavailable') panel.append(el('p', 'Showing retained evidence. The live anchor could not be checked.', 'warning'))
  if (inspection) {
    panel.append(detail('Signed inspection', JSON.parse(inspection.claim)), detail('Original EPCIS source', JSON.parse(inspection.source)),
      detail('Anchor and proof', { anchor: inspection.anchor, proof: inspection.proof }))
  } else if (delivery || observation) panel.append(el('p', 'Inspection evidence unavailable.'))
  else panel.append(el('p', 'No inspection recorded for this state.'))
  if (observation) panel.append(detail('Inspection checks', observation))
}

function share(view) {
  const options = el('div')
  const selected = new Set()
  const preview = button('Preview selection', async () => {
    const page = modal.firstChild
    try {
      const value = await window.passport('preview', selector.value, view.recordId, [...selected])
      if (!modal.open || modal.firstChild !== page) return
      const save = button('Save JSON locally', () => {
        const url = URL.createObjectURL(new Blob([pretty(value)], { type: 'application/json' }))
        const link = el('a')
        link.href = url
        link.download = 'passport-excerpt.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        close()
      }, '')
      dialog('Selected public fields', 'Review your copy',
        el('p', 'This unsigned copy includes both public identifiers. Anyone with them may be able to find the full public history.'),
        el('pre', pretty(value)), controls(save, closeButton()))
    } catch {
      if (modal.open && modal.firstChild === page) dialog('Copy unavailable', 'Refresh your passport', controls(closeButton()))
    }
  }, '')
  preview.disabled = true
  for (const field of Object.keys(view.product)) {
    const label = el('label')
    const box = el('input')
    box.type = 'checkbox'
    box.onchange = () => {
      if (box.checked) selected.add(field)
      else selected.delete(field)
      preview.disabled = selected.size === 0
    }
    label.append(box, human(field))
    options.append(label)
  }
  dialog('Local export', 'Choose public fields', el('p', 'No private documents, permissions or wallet keys are included.'),
    options, controls(preview, closeButton()))
}

function rerender(result) {
  current = result
  const { view, image, next, primary, blocked } = current
  const { name, serialNumber, manufacturer, modelIdentifier } = view.product
  const hero = el('section', undefined, 'hero')
  const visual = el('div', undefined, 'visual')
  if (image) {
    const photo = button('', () => showImage(image, 'Product photograph'), '')
    photo.append(img(image, 'Product photograph'))
    visual.append(photo)
  } else {
    visual.append(el('p', 'No verified image for this record', 'missing'))
  }
  visual.append(el('span', serialNumber, 'number'))
  const summary = el('div', undefined, 'summary')
  const chips = el('div', undefined, 'chips')
  chips.append(el('span', view.status, 'state ' + view.status), el('span', view.profile, 'eyebrow'))
  const receipt = next === 'receive'
  const historical = !['current', 'retired'].includes(view.standing)
  const role = [view.roles.controller && 'Controller', view.roles.issuer && 'Issuer'].filter(Boolean).join(' and ')
  const control = historical ? 'Unconfirmed' : !view.heldBy ? 'No spendable unit' : receipt ? 'Awaiting wallet receipt' :
    view.custody ? 'Managed by custodian' : view.roles.spender ? 'Personal wallet' : 'Another wallet'
  summary.append(chips, el('h1', name), el('p', manufacturer + ' · ' + modelIdentifier),
    list({ 'Wallet role': role || 'Reader', 'Spend control': control, 'Open holds': view.holds.length, 'Last record': stamp(view.asOf),
      'History': human(view.continuity) + ' · ' + view.history.length + (view.history.length === 1 ? ' record' : ' records') }))
  if (historical) summary.append(el('p', 'Stored history only. Providers could not confirm the latest state. Refresh before acting.', 'warning'))
  if (blocked) summary.append(el('p', 'Uncertain wallet result. Reconcile the signed action before proceeding.', 'warning'))
  const copy = button('Select fields', () => share(view))
  const actions = controls()
  if (next) {
    const action = button(names[next], () => perform(() => window.passport('act', selector.value, view.recordId, next)),
      next === 'retire' ? 'danger' : '')
    action.id = 'action'
    actions.append(action)
  }
  actions.append(copy)
  summary.append(actions)
  if (primary === false) {
    const restore = button('Restore provider', () => perform(() => window.passport('restore', selector.value),
      'Restored and checked both providers against the signed history.'))
    restore.id = 'restore'
    summary.append(controls(el('p', 'Provider A offline · Using B'), restore))
  }
  hero.append(visual, summary)
  const nav = el('nav')
  const panel = el('section', undefined, 'panel')
  const tabs = { Product: product, History: activity, Evidence: evidence }
  function select(name) {
    selectedTab = name
    for (const tab of nav.children) tab.setAttribute('aria-pressed', String(name === tab.textContent))
    panel.replaceChildren()
    tabs[name](panel, view)
  }
  for (const key of Object.keys(tabs)) nav.append(button(key, () => select(key), ''))
  select(selectedTab)
  root.replaceChildren(hero, nav, panel)
}
selector.onchange = () => {
  selectedTab = 'Product'
  current = undefined
  root.replaceChildren()
  perform(async () => {})
}
refresh.onclick = () => perform(async () => {}, 'Signed history checked.')
if (window.shared) selector.length = 1
get('surface').textContent = human(window.surface)
selector.onchange()
