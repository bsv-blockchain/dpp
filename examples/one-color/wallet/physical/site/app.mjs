import { trial, mode, origin } from './config.mjs'
import { outcomes, probe } from './probe.mjs'

const el = id => document.getElementById(id)
const form = el('form')
const options = form.querySelector('fieldset')
const details = form.querySelector('details')
const instructions = {
  desktop: 'Open the desktop wallet on this computer. Only its local HTTPS interface will be used.',
  mobile: 'Use the wallet’s own in-app browser on this phone. A QR pairing or an ordinary browser tab cannot replace it.',
}
const progress = {
  unavailable: 'Opening the selected connection',
  authentication: 'Unlock your test wallet',
  network: 'Checking the test network',
  identity: 'Reading the public identity',
  recheck: 'Confirm the same wallet',
  version: 'Checking the wallet version',
}
const safe = () => window.top === window && window.isSecureContext && location.protocol === 'https:' &&
  location.origin === origin && location.href === origin + '/' && !navigator.serviceWorker?.controller
let pending, answer, receipt
function status(title, message, kind = '') {
  el('status').textContent = title
  el('message').textContent = message
  form.querySelector('section').dataset.kind = kind
}
function reset() {
  pending?.abort()
  pending = answer = receipt = undefined
  form.reset()
  options.disabled = !safe() || typeof window.bsv?.WalletClient !== 'function'
  el('start').hidden = false
  el('start').disabled = true
  for (const id of ['cancel', 'again', 'save', 'restart']) el(id).hidden = true
  details.hidden = true
  details.open = false
  details.querySelector('pre').textContent = ''
  el('colour').textContent = ''
  el('route').textContent = 'Open this page on the device you are testing.'
  if (options.disabled) status('Check unavailable', 'Use the original HTTPS address in a top-level page on a clean origin.', 'stop')
  else status('Ready to start', 'Check the trial code with the operator before continuing.')
}
el('mode').textContent = mode === 'physical' ? 'Testnet only' : 'Rehearsal'
el('trial').textContent = trial.slice(0, 8)
options.addEventListener('change', () => {
  el('route').textContent = instructions[form.elements.device.value]
  el('start').disabled = false
})
el('again').onclick = () => {
  el('again').hidden = true
  answer?.()
  answer = undefined
}
el('cancel').onclick = () => pending?.abort()
el('restart').onclick = reset
window.addEventListener('pagehide', reset)
window.addEventListener('pageshow', e => { if (e.persisted) reset() })
form.onsubmit = async event => {
  event.preventDefault()
  if (pending || receipt || !safe() || options.disabled || !form.elements.device.value) return
  const device = form.elements.device.value
  options.disabled = true
  el('start').hidden = true
  el('cancel').hidden = false
  const controller = new AbortController()
  pending = controller
  const cwi = device === 'mobile' && window.CWI
  const result = await probe({
    device, signal: controller.signal,
    open: route => new window.bsv.WalletClient(route, location.hostname),
    isCurrent: () => safe() && (device !== 'mobile' || cwi === window.CWI),
    progress: stage => status(progress[stage], stage === 'recheck' ?
      'Lock and unlock the test wallet, then recheck here within one minute. Keep the same test identity.' :
      'You can cancel this check. Never approve a signature or transaction here.'),
    confirm: () => new Promise(resolve => {
      answer = resolve
      el('again').hidden = false
      el('again').focus()
    }),
  })
  if (pending !== controller) return
  pending = answer = undefined
  receipt = { format: 'dpp-device-check@1', trial, mode, ...result }
  el('again').hidden = el('cancel').hidden = true
  el('start').hidden = true
  el('restart').hidden = el('save').hidden = details.hidden = false
  details.querySelector('pre').textContent = JSON.stringify(receipt, null, 2)
  const ok = result.outcome === 'ready'
  status(ok ? 'Testnet connection checked' : 'Check stopped', outcomes[result.outcome], ok ? 'ready' : 'stop')
  if (ok) el('colour').textContent = result.colour === 'revision-4' ?
    'The wallet advertises BRC-207 revision 4. DPP processing still needs a separate test.' :
    'BRC-207 support is unconfirmed. Check the required DPP profile in the wallet.'
  el('save').focus()
}
el('save').onclick = () => {
  if (!receipt || !safe()) return
  const url = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2) + '\n'], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = receipt.device + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
reset()
