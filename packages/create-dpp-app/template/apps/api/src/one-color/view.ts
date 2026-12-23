import type { Passport, Snapshot } from './snapshot.js'

const base = '/api/one-color'
const escape = (input: unknown) => String(input).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const names: Record<string, string> = {
  bicycle: 'City bicycle', model: 'City bicycle model', rice: 'Rice lot', managed: 'Managed bicycle',
}
const style = `
:root{color-scheme:light;--ink:#15382f;--rule:#cbd7ce;--tint:#edf3ec}
*{box-sizing:border-box}body{margin:0;background:#fafbf7;color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main,nav{width:min(100% - 40px,960px);margin:auto}nav,.row{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap}
nav{border-bottom:2px solid;padding:20px 0;font-weight:650}nav a,.entry{text-decoration:none}a{color:inherit;text-underline-offset:4px}
main{padding:32px 0 60px}h1{font-size:clamp(32px,5vw,52px);letter-spacing:-.045em;line-height:1.08;margin:16px 0}
h2{font-size:22px;letter-spacing:-.02em;margin:32px 0 12px}p{max-width:72ch}small,.label{font:600 12px/1.5 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.08em}
.label{background:#f3e9bd;color:#604914;padding:5px 10px;border-radius:3px}form{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 30px}
input,button{font:inherit;border:1px solid #8da498;border-radius:5px;padding:12px 16px}input{flex:1 1 260px;min-width:0}button{background:var(--ink);color:white;cursor:pointer}
.entry,details{padding:18px 0;border-top:1px solid var(--rule)}.entry:hover,summary:hover{text-decoration:underline}.entry b{font-size:20px}
code,dd,span{overflow-wrap:anywhere}small,code{display:block;font-size:13px}code{padding-top:4px}summary{cursor:pointer}
dl{display:grid;grid-template-columns:minmax(110px,1fr) 3fr;gap:10px;padding:18px;background:var(--tint)}
dt{font-weight:650}dd{margin:0;min-width:0}.actions{display:flex;gap:18px;flex-wrap:wrap;margin:22px 0}
img{width:min(100%,380px);height:auto;border-radius:6px}footer{margin-top:32px;padding-top:16px;border-top:1px solid var(--rule);font-size:14px}
`

function record(p: Passport, data: Snapshot) {
  const tip = p.states[p.states.length - 1]
  const fields: [string, unknown][] = [['Subject', p.subject], ['Passport', p.passportId], ['Asset', p.assetId],
    ['Profile', p.profile], ['Status', tip.status], ['Open holds', tip.holds],
    ['Local output', p.localUnit ?? 'No remaining unit']]
  if (p.id === 'rice') fields.push(['GTIN', p.product.gtin], ['Lot', p.product.lotNumber], ['Net mass', String(p.product.netMassGrams) + ' g'])
  else fields.push(['Manufacturer', p.product.manufacturer], ['Care', p.product.careNote])
  const { report } = data.handover
  const inspection = p.id === 'bicycle' ? `<h2>Independent inspection</h2>
    <img src="${base}/photo/bicycle" alt="Public photograph of the demonstration bicycle">
    <p>The inspector recorded <strong>${escape(report.inspection.disposition)}</strong> during the hold.
    This observation applies to the inspected record only.</p><code>${escape(report.inspection.recordId)}</code>
    <p><a href="${base}/handover/bicycle">Download the public handover</a> · ${escape(report.cutoff)}</p>` : ''
  return `<small>${escape(p.profile)}</small><h1>${names[p.id]}</h1>
    <dl>${fields.map(([key, value]) => `<dt>${key}</dt><dd>${escape(value)}</dd>`).join('')}</dl>
    <div class="actions"><a href="${base}/record/${p.id}">Verification report</a><a href="${base}/proof/${p.id}">Proof data</a>
    <a href="${base}/export/${p.id}">Download public history</a></div>
    <h2>Record history</h2>
    <p>Signatures were verified at import. This view checks the transaction links and synthetic Merkle proofs.
    Private recipient decisions are undisclosed, so public continuity is incomplete.</p>
    ${p.states.map((s, index) => `<details><summary><strong>${index + 1}. ${s.op}</strong> · ${escape(s.reason ?? s.status)} · ${s.timestamp.slice(0, 10)}</summary>
    <p>${s.timestamp} · ${s.status} · Synthetic block ${s.height}</p>
    <small>Record</small><code>${s.recordId}</code><small>Digest</small><code>${s.recordDigest}</code>
    <small>Merkle root</small><code>${data.roots[s.height]}</code></details>`).join('')}${inspection}`
}

export function render(data: Snapshot, passport?: Passport) {
  const title = passport ? names[passport.id] : 'Explore a passport'
  const content = passport ? record(passport, data) : `<h1>${title}</h1>
    <p>Choose a sample or enter its exact passport, subject, asset, record or GS1 Digital Link. Lookups stay on this device's configured service.</p>
    <label for="scan">Scanned identifier</label>
    <form action="${base}" method="get"><input id="scan" name="scan" required maxlength="512" placeholder="Paste a demonstration identifier"><button>Look up</button></form>
    ${data.passports.map(p => `<a class="entry row" href="${base}/product/${p.id}"><span><b>${names[p.id]}</b>
    <code>${escape(p.scan)}</code></span><span>${p.states.length} records ↗</span></a>`).join('')}`
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} | 1Color demonstration</title><style>${style}</style></head><body>
    <nav><a href="${base}">1Color / Sample passports</a><span class="label">Test data · ${data.checkpoint}</span></nav>
    <main>${content}<footer>Fictional products and synthetic proofs. This historical view cannot confirm current ownership,
    settlement or spendability. No wallet action is available.</footer></main></body></html>`
}
