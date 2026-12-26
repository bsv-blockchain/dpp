// The product number a form is about to save, the state a product is shown in,
// and a number shown with its unit.
import { expect, it } from 'vitest'
import { withUnit } from '@/lib/format'
import { issuePathOf, numberFromGtin, numberFromReference, productPathOf, productStateOf, publicProductPathOf } from '@/lib/products'

it('builds a product number from the prefix, the reference and its check digit', () => {
  expect(numberFromReference('952', '000000001')).toEqual({ gtin: '09520000000011' })
  expect(numberFromReference('952', '1')).toEqual({ problem: 'Enter 9 digits. Keep any leading zeroes.' })
  expect(numberFromReference('952', '00000000A')).toHaveProperty('problem')
})

it('accepts a whole product number of any length and refuses a mistyped one', () => {
  expect(numberFromGtin('9520000000011')).toEqual({ gtin: '09520000000011' })
  expect(numberFromGtin('09520000000011')).toEqual({ gtin: '09520000000011' })
  for (const mistyped of ['9520000000012', '9520000000101', '952', '95200000000AB', '']) expect(numberFromGtin(mistyped)).toHaveProperty('problem')
})

it('tells a draft from a published product and one with later edits', () => {
  const published = { revision: 2, name: 'City bag', description: '' }
  expect(productStateOf({ revision: 1 })).toBe('draft')
  expect(productStateOf({ revision: 2, published })).toBe('published')
  expect(productStateOf({ revision: 3, published })).toBe('changed')
})

it('escapes what goes into an address', () => {
  expect(publicProductPathOf('09520000000011', 'RUN/1')).toBe('/passport/01/09520000000011/10/RUN%2F1')
  expect(productPathOf('a/b', '09520000000011', 'edit')).toBe('/brands/a%2Fb/products/09520000000011/edit')
  expect(issuePathOf('a b', '09520000000011')).toBe('/brands/a%20b/new?product=09520000000011')
})

it('shows a number with its unit and leaves everything else as it was', () => {
  expect(withUnit(820, 'g')).toBe('820 g')
  expect(withUnit('25', 'years')).toBe('25 years')
  expect(withUnit(1, 'years')).toBe('1 year')
  expect(withUnit(40, '%')).toBe('40%')
  expect(withUnit('Every two years', 'years')).toBe('Every two years')
  expect(withUnit(820, undefined)).toBe(820)
})
