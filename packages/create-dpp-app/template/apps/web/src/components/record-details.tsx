// A passport's data as its pages show it: the sections of the form that
// wrote it, each folded under its name, then one place at the end for what
// only a machine needs. The brand's page and the public page both use it, so
// a value is found in the same place on either.
import type { ReactNode } from 'react'
import { CopyButton, DefinitionList, Mono, Section, ToneBadge, ValueView } from '@/components/bits'
import { DocSection } from '@/components/doc'
import { Fold, FoldList, FoldText, ToggleAll, useFolds } from '@/components/fold'
import { STAMP_KEYS, isRecord, withUnit } from '@/lib/format'
import { inGroups, isWide, type FieldGroup, type ManifestReading } from '@/lib/record'

export interface RecordField {
  key: string
  label: string
  value: ReactNode
  /** Takes a row to itself: a structure, or long text. */
  wide?: boolean
  /** It is in the public data although the profile does not list it as public. */
  disclosed?: boolean
}

/** The fields of a payload under a profile that lists them, by the names and in the words of its form. */
export function manifestFields(payload: unknown, manifest: ManifestReading): RecordField[] {
  if (!isRecord(payload)) return []
  return Object.entries(payload)
    .filter(([key]) => !STAMP_KEYS.has(key))
    .map(([key, value]) => ({ key, label: manifest.label(key), wide: isWide(value), value: <ValueView value={withUnit(manifest.words(key, value), manifest.unit(key))} /> }))
}

interface FieldSectionsProps {
  title: string
  description?: ReactNode
  fields: RecordField[]
  groups: FieldGroup[]
  /** Open the first section from the start. */
  openFirst?: boolean
  /** Drawn as a section of the document sheet, on the public page. */
  sheet?: boolean
  as?: 'h2' | 'h3'
}

export function FieldSections({ title, description, fields, groups, openFirst = false, sheet = false, as = 'h2' }: FieldSectionsProps) {
  const shown = inGroups(fields, groups, groups.length === 0 ? 'Product details' : undefined)
  const folds = useFolds(
    shown.map((group) => group.id),
    openFirst && shown.length > 0 ? [shown[0].id] : []
  )
  const all = shown.length < 2 ? null : <ToggleAll folds={folds} about={title.toLowerCase()} className="-mr-2.5 ml-auto" />
  const list =
    shown.length === 0 ? (
      <p className="text-sm text-muted-foreground">Nothing was entered.</p>
    ) : (
      <FoldList flat={sheet}>
        {shown.map((group) => (
          <Fold key={group.id} as={as === 'h2' ? 'h3' : 'h4'} title={group.title} count={group.fields.length} summary={group.fields.map((field) => field.label).join(', ')} open={folds.isOpen(group.id)} onOpenChange={(open) => folds.set(group.id, open)}>
            <DefinitionList
              twoUp={!sheet}
              entries={[...group.fields.filter((field) => !field.wide), ...group.fields.filter((field) => field.wide)].map((field) => [
                field.disclosed ? (
                  <span key={field.key} className="flex flex-col items-start gap-1">
                    {field.label}
                    <ToneBadge tone="fail">Not listed as public</ToneBadge>
                  </span>
                ) : (
                  field.label
                ),
                field.value,
                field.wide,
              ])}
            />
          </Fold>
        ))}
      </FoldList>
    )
  return sheet ? (
    <DocSection title={title} description={description} as={as}>
      {all == null ? null : <div className="-mb-2 flex justify-end">{all}</div>}
      {list}
    </DocSection>
  ) : (
    <Section title={title} description={description} action={all} as={as}>
      {list}
    </Section>
  )
}

interface TechnicalDetailsProps {
  /** Facts about the record: its link, its profile, its keys. */
  facts: Array<[ReactNode, ReactNode]>
  /** Every field's name on the page and in the data. */
  codes: Array<{ key: string; label: string }>
  /** The data as it was written, whole. */
  exact: Array<{ title: string; value: unknown }>
  summary: string
  flat?: boolean
  as?: 'h2' | 'h3' | 'h4'
}

/** What a developer or an auditor looks for, in one place: the names and the values exactly as the record holds them. */
export function TechnicalDetails({ facts, codes, exact, summary, flat, as = 'h2' }: TechnicalDetailsProps) {
  return (
    <FoldList flat={flat}>
      <Fold as={as} title="Technical details" summary={summary}>
        <DefinitionList entries={facts} />
        {codes.length === 0 ? null : (
          <FoldText title="Field codes" className="border-t py-1.5">
            <dl className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
              {codes.map((field) => (
                <div key={field.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1">
                  <dt className="text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0">
                    <Mono>{field.key}</Mono>
                  </dd>
                </div>
              ))}
            </dl>
          </FoldText>
        )}
        {exact.map(({ title, value }) => {
          const text = JSON.stringify(value, null, 2)
          return (
            <FoldText key={title} title={title} className="border-t py-1.5">
              <div className="relative">
                <pre className="max-h-96 overflow-auto rounded-lg bg-well p-3 pr-14 text-xs whitespace-pre-wrap" tabIndex={0} role="region" aria-label={title}>
                  {text}
                </pre>
                <CopyButton text={text} label={`Copy ${title.toLowerCase()}`} className="absolute top-1.5 right-1.5 bg-card" />
              </div>
            </FoldText>
          )
        })}
      </Fold>
    </FoldList>
  )
}
