// Which entry of the main menu a page belongs to, and which brand the menu
// leads to.
import { expect, it } from 'vitest'
import type { Brand } from '@/lib/api'
import { openBrandOf } from '@/lib/brands'
import { switchPathOf } from '@/lib/products'
import { sectionOf } from '@/lib/site'

const brands = [{ id: 'first' }, { id: 'second' }] as Brand[]

it('knows which entry of the main menu a page belongs to', () => {
  expect(['/passports', '/brands/a%2Fb', '/brands/a/new', '/passports/x/update'].map(sectionOf)).toEqual(Array(4).fill('passports'))
  expect(['/products', '/brands/a/products', '/brands/a/products/09520000000011/lots/new'].map(sectionOf)).toEqual(Array(3).fill('products'))
  expect(['/', '/brands', '/events', '/wallet'].map(sectionOf)).toEqual([undefined, 'brands', 'events', 'wallet'])
})

it('opens the brand opened last, or the first when that one is gone', () => {
  expect(openBrandOf(brands, 'second')?.id).toBe('second')
  expect(openBrandOf(brands, 'left')?.id).toBe('first')
  expect(openBrandOf(brands, undefined)?.id).toBe('first')
  expect(openBrandOf([], 'first')).toBeUndefined()
  expect(openBrandOf(undefined, 'first')).toBeUndefined()
})

it('stays on the same list when the brand is changed', () => {
  expect(switchPathOf('second', '/brands/first/products/09520000000011')).toBe('/brands/second/products')
  expect(switchPathOf('second', '/brands/first/new')).toBe('/brands/second')
  expect(switchPathOf('a/b', '/events')).toBe('/brands/a%2Fb')
})
