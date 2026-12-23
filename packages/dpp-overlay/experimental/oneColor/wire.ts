import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'

export const wireVersion = 'dpp-1color-overlay@1'
export type Endpoint = { url: string, submitToken?: string, proofToken?: string }
export type Capabilities = {
  version: typeof wireVersion, network: 'test', role: 'passport' | 'colour',
  coverage: string, topics: string[], services: string[], selectors: readonly string[],
  profiles: string[], history: 'snapshot' | 'asset-log', sync: 'gasp-and-repair' | 'replay',
}

const path = new URL('../../../../contracts/one-color/overlay.schema.json', import.meta.url)
const schema = JSON.parse(readFileSync(path, 'utf8'))
const compiler = new Ajv2020({ strict: true, ownProperties: true }).addSchema(schema)
const definition = (name: string) => compiler.getSchema(schema.$id + '#/$defs/' + name)!

export const validCapabilities = definition('capabilities')
export const validPassportLookup = definition('passportLookup')
export const validColourLookup = definition('colourLookup')
export const validColourHistory = definition('colourHistory')
export const validPassportExport = definition('passportExport')

export const discovery = 'tm_color'
export const serviceFor = (asset: string) => 'ls_color_' + asset
export const dot = (point: string) => point.replace(':', '.')
