import { demoReference, gs1CheckDigit } from '@/lib/bound/identity'
import { useState } from 'react'
import { Link } from 'react-router'
import { api, type ProductRecord } from '@/lib/api'
import { useLoad } from '@/lib/use-load'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ErrorNotice } from '@/components/bits'

export function Products({ brandId }: { brandId: string }) {
  const products = useLoad(() => api.products(brandId), [brandId])
  const [edit, setEdit] = useState<ProductRecord | null>()
  const numbers = useLoad(() => api.productNumbers(brandId), [brandId])
  const [existing, setExisting] = useState(false)
  const [number, setNumber] = useState('')
  const [reference, setReference] = useState('')
  const policy = numbers.data
  const digits = 12 - (policy?.prefix.length ?? 3)
  const body = '0' + (policy?.prefix ?? '') + reference
  const preview = edit?.gtin ?? (existing ? (/^(\d{8}|\d{12,14})$/.test(number) ? number.padStart(14, '0') : '') :
    /^\d{13}$/.test(body) ? body + gs1CheckDigit(body) : '')
  function add() {
    setEdit(null)
    setError(undefined)
    setNumber('')
    setExisting(!policy?.demonstration)
    setReference(policy?.demonstration ? demoReference(policy.prefix) : '')
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  return <section className="space-y-3">
    <div className="flex items-center justify-between">
      <h2 className="text-lg font-medium">Products</h2>
      <Button variant="outline" onClick={add} disabled={busy || !policy}>Add product</Button>
    </div>
    {numbers.error && <ErrorNotice title="Could not load product numbers" error={numbers.error} />}
    {products.error && <ErrorNotice title="Could not load products" error={products.error} />}
    {products.data?.map(product => <div key={product.gtin} className="flex flex-wrap items-center gap-4 rounded-card border p-4">
      <div className="grow"><strong>{product.name}</strong><p className="text-sm">GTIN {product.gtin} · {product.published ? 'Published v' + product.published.revision : 'Private draft'}
        {product.published && product.revision !== product.published.revision && ' · Unpublished changes'}</p></div>
      {product.published && <>
        <Link className="underline" to={'/passport/01/' + product.gtin}>View product</Link>
        <Link className="underline" to={'/brands/' + encodeURIComponent(brandId) + '/new?product=' + product.gtin}>Register serial</Link>
      </>}
      <Button variant="outline" disabled={busy} onClick={() => { setEdit(product); setError(undefined) }}>Edit</Button>
      {product.published && <Lots brandId={brandId} product={product} reload={products.reload} />}
    </div>)}
    {edit !== undefined && <form key={edit?.gtin ?? 'new'} className="space-y-4 rounded-card border p-4" onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      const form = new FormData(event.currentTarget)
      const publish = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'publish'
      setBusy(true)
      try {
        await api.saveProduct(brandId, {
          ...(edit ? { itemReference: edit.itemReference } : existing ? { gtin: number } : { itemReference: reference }),
          name: String(form.get('name')), description: String(form.get('description')),
          expectedRevision: edit?.revision ?? null, publish,
        })
        products.reload()
        setEdit(undefined)
        setError(undefined)
      } catch (cause) {
        setError(cause)
      } finally {
        setBusy(false)
      }
    }}>
      <fieldset className="space-y-3" disabled={busy}>
        <legend className="font-medium">Master product number (GTIN)</legend>
        {!edit && policy && <>
          {(policy.companyPrefix || policy.gtins || !policy.demonstration) && (
            <label className="flex gap-2">
              <input type="checkbox" checked={existing} onChange={event => setExisting(event.target.checked)} />
              Use my existing GS1 GTIN
            </label>
          )}
          {existing ? policy.gtins ?
            <label className="block">Licensed GTIN
              <select className="block rounded-md border p-2" required value={number} onChange={event => setNumber(event.target.value)}>
                <option value="">Choose a number</option>
                {policy.gtins.map(code => <option key={code}>{code}</option>)}
              </select>
            </label> :
            <label className="block">Existing GTIN<Input required inputMode="numeric" value={number} onChange={event => setNumber(event.target.value.trim())} /></label> :
            <label className="block">Item reference<Input required inputMode="numeric" value={reference} onChange={event => setReference(event.target.value.trim())} />
              {digits} digits after prefix {policy.prefix}. Keep leading zeroes.</label>}
        </>}
        {preview && <div aria-live="polite"><p className="font-mono text-lg">{preview}</p>
          <p className="font-mono text-sm">/01/{preview}</p>
          <p>{preview.slice(1, 4) === '952' ? 'Demonstration number' : 'The server checks this number against the configured allocation.'}</p>
        </div>}
      </fieldset>
      <label className="block">Product name<Input name="name" required maxLength={128} defaultValue={edit?.name} /></label>
      <label className="block">Description<Input name="description" maxLength={2000} defaultValue={edit?.description} /></label>
      <p>Publishing makes the GTIN, name and description public. A draft leaves the current public version unchanged.</p>
      {error != null && <ErrorNotice title="Could not save product" error={error} />}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="outline" disabled={busy}>Save draft</Button>
        <Button type="submit" value="publish" disabled={busy}>Publish product</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setEdit(undefined)}>Cancel</Button>
      </div>
    </form>}
  </section>
}

function Lots({ brandId, product, reload }: { brandId: string; product: ProductRecord; reload: () => void }) {
  const [error, setError] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const revision = product.published?.revision
  if (!revision) return null
  return <details className="w-full">
    <summary className="cursor-pointer">Lots (optional)</summary>
    {product.lots?.map(lot => <p className="mt-2" key={lot.number}>
      <Link className="underline" to={'/passport/01/' + product.gtin + '/10/' + encodeURIComponent(lot.number)}>
        Lot {lot.number} · Product version {lot.revision}
      </Link>
    </p>)}
    <form className="mt-3 space-y-3" onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      const form = event.currentTarget
      const data = new FormData(form)
      setBusy(true)
      try {
        await api.publishLot(brandId, product.gtin, { revision, number: String(data.get('number')), details: String(data.get('details')) })
        setError(undefined)
        form.reset()
        reload()
      } catch (cause) {
        setError(cause)
      } finally {
        setBusy(false)
      }
    }}>
      <p>Publish a production batch for version {revision}. The lot number and details will be public. Serial membership stays private.</p>
      <label className="block">Lot number<Input name="number" maxLength={20} required /></label>
      <label className="block">Public details<Input name="details" maxLength={2000} required /></label>
      {error != null && <ErrorNotice title="Could not publish lot" error={error} />}
      <Button type="submit" disabled={busy}>Publish lot</Button>
    </form>
  </details>
}
