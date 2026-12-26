// The brands the person looking is a member of, read once and shared, and
// which of them is open. Pages that only need a brand's name, for a heading
// or a sentence, read it from here and so never show the brand's slug where
// its name belongs.
import { useEffect, useSyncExternalStore } from 'react'
import { api, type Brand } from './api'
import { useLoad, type Loaded } from './use-load'

const listeners = new Set<() => void>()
const notify = (): void => listeners.forEach((listener) => listener())
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let cached: Promise<Brand[]> | undefined
let reads = 0

/** Forget what was read: after a brand is created, and when the person signs in or out. Whatever shows the brands reads them again, the menu included. */
export function forgetBrands(): void {
  cached = undefined
  reads += 1
  notify()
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
export function useBrands({ fresh = false }: { fresh?: boolean } = {}): Loaded<Brand[]> {
  useEffect(() => {
    if (fresh) forgetBrands()
  }, [fresh])
  const read = useSyncExternalStore(subscribe, () => reads)
  return { ...useLoad(readBrands, [read]), reload: forgetBrands }
}

/** A brand's name for a label. Until the brands are read there is no name, and `loading` says so; a brand that is not among them is shown by its identifier. */
export function useBrandName(brandId: string | undefined): { name: string | undefined; loading: boolean } {
  const brands = useBrands()
  if (brandId == null || brandId === '') return { name: undefined, loading: false }
  if (brands.data == null && brands.loading) return { name: undefined, loading: true }
  return { name: brands.data?.find((brand) => brand.id === brandId)?.name ?? brandId, loading: false }
}

/** Where this browser keeps which brand was open last. */
const OPEN_BRAND = 'dpp.open-brand'

function lastOpened(): string | undefined {
  try {
    return localStorage.getItem(OPEN_BRAND) ?? undefined
  } catch {
    return undefined
  }
}

let opened = lastOpened()

/** The open brand among the ones the person is a member of: the last one they opened, or the first. */
export const openBrandOf = (brands: Brand[] | undefined, last: string | undefined): Brand | undefined => brands?.find((brand) => brand.id === last) ?? brands?.[0]

/** The brand that Passports and Products lead to. */
export function useOpenBrand(): { brands: Loaded<Brand[]>; open: Brand | undefined } {
  const brands = useBrands()
  const last = useSyncExternalStore(subscribe, () => opened)
  return { brands, open: openBrandOf(brands.data, last) }
}

/** A page about one brand opens it. A brand the person is not a member of is passed over, because a recipient can be looking at a passport of any brand. */
export function useOpensBrand(brandId: string | undefined): void {
  const { data } = useBrands()
  const member = data?.some((brand) => brand.id === brandId) === true
  useEffect(() => {
    if (!member || brandId == null || brandId === opened) return
    opened = brandId
    try {
      localStorage.setItem(OPEN_BRAND, brandId)
    } catch {
      // Nothing is kept for the next visit. The brand is still open in this one.
    }
    notify()
  }, [member, brandId])
}
