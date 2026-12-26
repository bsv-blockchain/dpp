// The passports issued most recently, across every brand.
import { api, type Brand, type PassportView } from './api'
import { useLoad, type Loaded } from './use-load'

export interface Recent {
  brands: Brand[] | undefined
  items: PassportView[]
  /** Every brand answered. */
  complete: boolean
}

export function useRecentPassports(brands: Brand[] | undefined): Loaded<Recent> {
  return useLoad(async () => {
    const items: PassportView[] = []
    let complete = brands != null
    // Limit concurrent reads while including work from every brand.
    for (let start = 0; brands && start < brands.length; start += 4) {
      const batch = await Promise.allSettled(brands.slice(start, start + 4).map(({ id }) => api.brandPassports(id)))
      for (const result of batch) {
        if (result.status === 'fulfilled') items.push(...result.value)
        else complete = false
      }
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).splice(5)
    }
    return { brands, items, complete }
  }, [brands])
}
