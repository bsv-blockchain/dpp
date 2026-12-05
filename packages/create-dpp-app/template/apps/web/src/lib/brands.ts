// The brands the person looking is a member of, read once and shared. Pages
// that only need a brand's name, for a breadcrumb or a heading, read it from
// here and so never show the brand's slug where its name belongs.
import { api, type Brand } from './api'
import { useLoad, type Loaded } from './use-load'

let cached: Promise<Brand[]> | undefined

/** Forget what was read: after a brand is created, and when the person signs in or out. */
export function forgetBrands(): void {
  cached = undefined
}

function readBrands(): Promise<Brand[]> {
  if (cached == null) {
    const reading = api.brands()
    cached = reading
    // A failed read is not kept, so the next page asks again.
    reading.catch(() => {
      if (cached === reading) cached = undefined
    })
  }
  return cached
}

/** The brands, from the shared read. `fresh` asks the API again first, for the page that lists them. */
export function useBrands(options: { fresh?: boolean } = {}): Loaded<Brand[]> {
  const loaded = useLoad(() => {
    if (options.fresh) forgetBrands()
    return readBrands()
  }, [])
  return {
    ...loaded,
    reload: () => {
      forgetBrands()
      loaded.reload()
    },
  }
}

/** A brand's name for a label. Until the brands are read there is no name, and `loading` says so; a brand that is not among them is shown by its identifier. */
export function useBrandName(brandId: string | undefined): { name: string | undefined; loading: boolean } {
  const brands = useBrands()
  if (brandId == null || brandId === '') return { name: undefined, loading: false }
  if (brands.loading) return { name: undefined, loading: true }
  return { name: brands.data?.find((brand) => brand.id === brandId)?.name ?? brandId, loading: false }
}
