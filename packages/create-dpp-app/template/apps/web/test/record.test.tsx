// How a passport's data and history are read back on its pages.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { StructuredValue } from '@/components/bound/structured-value'
import { FieldSections, manifestFields } from '@/components/record-details'
import type { ManifestProfile } from '@/lib/api'
import { describeValue } from '@/lib/bound/display'
import { measured } from '@/lib/bound/units'
import { standingOf } from '@/lib/history'
import { inGroups, isWide, manifestReading, sectorGroups, sectorLabels } from '@/lib/record'

const field = (key: string, label: string, group: string, more = {}) => ({ key, label, group, valueType: 'text', accessTier: 'public', obligation: 'optional' as const, ...more })
const profile = {
  id: 'sample@1', format: 'manifest', title: 'Sample', publicSchema: {}, restrictedSchema: {}, sample: {},
  fields: [
    field('name', 'Product name', 'identification'),
    field('weight', 'Weight', 'identification', { unit: 'g' }),
    field('method', 'How it was made', 'making', { codeList: { closed: false, options: [{ value: 'handmade', label: 'Made by hand' }] } }),
  ],
} as unknown as ManifestProfile

describe('a passport’s data', () => {
  it('is in the form’s sections and order, and a value no section names is kept', () => {
    const groups = manifestReading(profile).groups
    const shown = inGroups([{ key: 'brandNew' }, { key: 'method' }, { key: 'weight' }, { key: 'name' }], groups)
    expect(shown.map((group) => [group.title, group.fields.map((entry) => entry.key)])).toEqual([
      ['Identification', ['name', 'weight']],
      ['Making', ['method']],
      ['Other details', ['brandNew']],
    ])
  })

  it('uses the form’s names, units and words, and leaves out the stamps', () => {
    const manifest = manifestReading(profile)
    const fields = manifestFields({ notice: 'n', profile: 'sample', profile_version: 1, name: 'Satchel', weight: 820, method: 'handmade', brandNew: 'kept' }, manifest)
    expect(fields.map((entry) => entry.label)).toEqual(['Product name', 'Weight', 'How it was made', 'Brand new'])
    const html = renderToStaticMarkup(<TooltipProvider><FieldSections openFirst title="Public details" fields={fields} groups={manifest.groups} /></TooltipProvider>)
    expect(html).toContain('820 g')
    // A shut section still says what is in it.
    expect(html).toContain('How it was made')
    expect(renderToStaticMarkup(<>{fields[2].value}</>)).toContain('Made by hand')
  })

  it('goes by the keys when the profile is not one this app holds', () => {
    const manifest = manifestReading(undefined)
    expect(manifest.groups).toEqual([])
    expect(manifestFields({ endOfLife: 'x' }, manifest)[0].label).toBe('End of life')
  })

  it('names a property by the one it sits in, so a material is not given the battery’s category', () => {
    expect(sectorGroups('eu-battery@2')[0].title).toBe('The battery')
    const labels = sectorLabels('eu-battery@2')
    expect(labels.get('schema:category')).toBe('Battery category')
    const material = describeValue([{ type: 'eubat:BatteryMaterial', 'schema:category': { '@id': 'eubat:ActiveMaterial' } }], labels, 'eubat:hasMaterialComposition')
    expect(material).toMatchObject({ items: [{ entries: [{ label: 'Kind of material' }] }] })
  })

  it('gives a structure a row to itself, however deep it is', () => {
    expect(isWide('short')).toBe(false)
    expect(isWide([{ '@value': 'Name', '@language': 'en' }])).toBe(false)
    expect(isWide({ type: 'gs1:QuantitativeValue', 'gs1:value': '5', 'gs1:unitCode': 'KGM' })).toBe(false)
    expect(isWide({ 'oea:hasResult': [{ a: 1, b: 2 }] })).toBe(true)
  })

  it('says a measurement and a country in words', () => {
    expect([measured('1', 'ANN'), measured('46.5', 'KGM'), measured('-20', 'CEL'), measured('42', 'C62'), measured('3', 'XYZ')]).toEqual(['1 year', '46.5 kilograms', '-20 degrees Celsius', '42', '3 XYZ'])
    expect(renderToStaticMarkup(<StructuredValue shown={describeValue({ type: 'gs1:Country', 'gs1:countryCode': 'AU' })} />)).toContain('Australia')
  })
})

describe('an entry of the history', () => {
  const entry = { index: 'admitted', network: 'accepted', proven: true, proofPushed: true }
  it('is only called proven when it is on the blockchain and the index has the proof', () => {
    expect(standingOf(entry).word).toBe('Proven')
    expect(standingOf({ ...entry, proofPushed: false }).kind).toBe('open')
    expect(standingOf({ ...entry, proven: false }).word).toBe('Waiting for a block')
    expect(standingOf({ ...entry, network: 'dry-run' })).toMatchObject({ word: 'Test proof', kind: 'neutral' })
  })
  it('says what stopped it before anything else', () => {
    expect(standingOf({ ...entry, network: 'refused', index: 'refused' })).toMatchObject({ word: 'Refused by the network', kind: 'negative' })
    expect(standingOf({ ...entry, index: 'unauthorised' }).kind).toBe('negative')
    expect(standingOf({ ...entry, network: 'unanswered' }).word).toBe('Waiting for the network')
    expect(standingOf({ ...entry, network: 'not-sent' }).word).toBe('Not sent')
    expect(standingOf({ ...entry, index: 'unreachable' }).word).toBe('Waiting for the index')
  })
})
