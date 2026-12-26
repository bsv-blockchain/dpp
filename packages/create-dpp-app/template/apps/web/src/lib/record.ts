// How a passport's data is read back: under the names and in the sections
// the form that wrote it uses, so a member finds a value where they entered
// it. What only a machine needs, such as contexts and types, is kept apart.
// Nothing is left out: a value no section names goes to one at the end.
import type { Profile } from './api'
import { sectorFormFor } from './bound/forms'
import { isObject, labelsOf } from './bound/form-model'
import { humanise } from './format'

export interface FieldGroup {
  id: string
  title: string
  keys: string[]
}

/** The parts of a product document that identify it to a machine. The page's heading already gives the ones a person needs. */
export const TECHNICAL_KEYS = new Set(['@context', 'id', '@id', 'type', '@type', 'oec:granularityLevel', 'gs1:gtin', 'gs1:hasSerialNumber', 'schema:serialNumber'])

/** The sections of a sector form, for a product document under a binding. */
export const sectorGroups = (profileId: string): FieldGroup[] => (sectorFormFor(profileId)?.sections ?? []).map((section) => ({ id: section.title, title: section.title, keys: section.fields.map((field) => field.key) }))

/** The names a sector form gives the properties it writes. */
export const sectorLabels = (profileId: string): Map<string, string> => {
  const form = sectorFormFor(profileId)
  return form == null ? new Map() : labelsOf(form)
}

/** The sections and names of a profile that lists its own fields, with the words of its code lists. */
export interface ManifestReading {
  groups: FieldGroup[]
  label: (key: string) => string
  /** The unit a number was entered in, when it has one. */
  unit: (key: string) => string | undefined
  /** A coded value by the words the form offers for it. One the list does not have is left as it is. */
  words: (key: string, value: unknown) => unknown
}

export function manifestReading(profile: Profile | undefined): ManifestReading {
  const fields = profile?.format === 'manifest' ? profile.fields : []
  const byKey = new Map(fields.map((field) => [field.key, field]))
  const groups = new Map<string, FieldGroup>()
  for (const field of fields) {
    const id = field.group ?? 'other'
    const group = groups.get(id) ?? { id, title: humanise(id), keys: [] }
    group.keys.push(field.key)
    groups.set(id, group)
  }
  const word = (key: string, value: unknown): unknown => byKey.get(key)?.codeList?.options.find((option) => option.value === value)?.label ?? value
  return {
    groups: [...groups.values()],
    label: (key) => byKey.get(key)?.label ?? humanise(key),
    unit: (key) => byKey.get(key)?.unit,
    words: (key, value) => (Array.isArray(value) ? value.map((item) => word(key, item)) : word(key, value)),
  }
}

/** The fields given, in their sections and in the order the form asks for them. A section with nothing in it is left out. */
export function inGroups<T extends { key: string }>(fields: T[], groups: FieldGroup[], rest = 'Other details'): Array<{ id: string; title: string; fields: T[] }> {
  const named = new Set(groups.flatMap((group) => group.keys))
  const sorted = groups.map(({ id, title, keys }) => ({ id, title, fields: keys.flatMap((key) => fields.filter((field) => field.key === key)) }))
  return [...sorted, { id: 'rest', title: rest, fields: fields.filter((field) => !named.has(field.key)) }].filter((group) => group.fields.length > 0)
}

/** Whether a value needs a row to itself: a structure of its own, or text too long for half a card. */
export function isWide(value: unknown): boolean {
  if (typeof value === 'string') return value.length > 140
  if (Array.isArray(value)) return value.some((item) => isObject(item) && !Object.hasOwn(item, '@value') && Object.keys(item).length > 1) || value.some(isWide)
  if (!isObject(value)) return false
  if (Object.hasOwn(value, '@value')) return isWide(value['@value'])
  const members = Object.entries(value).filter(([key]) => !['type', '@type'].includes(key))
  return members.length > 3 || members.some(([, member]) => isWide(member)) || (members.length > 1 && members.some(([, member]) => isObject(member) || Array.isArray(member)))
}
