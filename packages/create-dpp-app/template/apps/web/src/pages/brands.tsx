import { useEffect, useState, type FormEvent } from 'react'
import { Building2, ChevronRight, Plus } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Copyable, EmptyState, ErrorNotice, Field, Loading, Time } from '@/components/bits'
import { DevNote } from '@/components/developer'
import { Page } from '@/components/page'
import { RequireAccount } from '@/components/layout'
import { api } from '@/lib/api'
import { useBrands } from '@/lib/brands'
import { shortKey } from '@/lib/format'

export function Brands() {
  return (
    <RequireAccount>
      <BrandsPage />
    </RequireAccount>
  )
}

function BrandsPage() {
  const brands = useBrands({ fresh: true })
  const { state, key } = useLocation()
  const [creating, setCreating] = useState(false)
  // A link here can ask for a new brand, from this page as well: the brand switcher has one.
  useEffect(() => {
    if (state?.create === true) setCreating(true)
  }, [state, key])
  const newBrand = (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      New brand
    </Button>
  )

  return (
    <Page title="Brands" description="Choose a brand to see its passports and products. Only members can issue passports for a brand." actions={brands.data?.length ? newBrand : undefined}>
      {brands.loading ? (
        <Loading what="Loading your brands" shape="table" />
      ) : brands.error != null || brands.data == null ? (
        <ErrorNotice
          error={brands.error ?? new Error('no answer')}
          title="Your brands could not be loaded"
          action={
            <Button variant="outline" size="sm" onClick={brands.reload}>
              Try again
            </Button>
          }
        />
      ) : brands.data.length === 0 ? (
        <EmptyState icon={Building2} title="You are not a member of any brand yet" action={newBrand}>
          Create one and you become its first member. Then you can issue its first passport.
        </EmptyState>
      ) : (
        <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
          {brands.data.map((brand) => (
            <li key={brand.id} className="relative flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-accent sm:px-5">
              <div className="min-w-0 flex-1 space-y-1">
                {/* The link covers the row, so the whole row opens the brand; the copy button sits above it. */}
                <Link to={`/brands/${encodeURIComponent(brand.id)}`} className="type-label after:absolute after:inset-0">
                  {brand.name}
                </Link>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <span>
                    Created <Time iso={brand.createdAt} date />
                  </span>
                  <span className="relative z-10 inline-flex items-center gap-1">
                    Identity key
                    <Copyable text={brand.identityKey} label={`Copy the identity key of ${brand.name}`}>
                      {shortKey(brand.identityKey)}
                    </Copyable>
                  </span>
                </div>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </li>
          ))}
        </ul>
      )}
      {brands.data == null || brands.data.length === 0 ? null : (
        <p className="text-sm text-muted-foreground">The identity key is what readers see as the issuer of a brand's passports.</p>
      )}
      <DevNote
        page="apps/web/src/pages/brands.tsx"
        title="Where brands come from"
        flow={[['Sign-in', 'keeps each brand as an organisation'], ['Brand', 'lets its members act for it'], ['Key', 'is derived by the platform']]}
        summary="With no database there is one stand-in brand and everyone is its member."
        routes={['GET /api/brands', 'POST /api/brands']}
        settings={['BRAND_ROOT_SECRET']}
        refs={['custody', 'api']}
      />
      {creating ? <NewBrandDialog onClose={() => setCreating(false)} onCreated={brands.reload} /> : null}
    </Page>
  )
}

function NewBrandDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  async function create(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      const brand = await api.createBrand(name.trim())
      onCreated()
      toast.success(`${brand.name} created`)
      void navigate(`/brands/${encodeURIComponent(brand.id)}`)
    } catch (cause) {
      setError(cause)
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New brand</DialogTitle>
          <DialogDescription>Creating a brand makes you its first member. You can then issue passports in its name.</DialogDescription>
        </DialogHeader>
        <form onSubmit={create} className="space-y-4">
          <Field label="Brand name" htmlFor="brand-name" required help="The name people know the brand by. It is shown wherever the brand is.">
            <Input id="brand-name" value={name} onChange={(e) => setName(e.target.value)} required pattern=".*\S.*" disabled={busy} autoComplete="organization" />
          </Field>
          {error == null ? null : <ErrorNotice error={error} title="The brand was not created" />}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create the brand
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
