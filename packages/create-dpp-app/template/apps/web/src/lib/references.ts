// Where to read more. Every reference the app shows is here, so a link is
// kept right, or pointed at your own documentation, in one place. A
// reference is a page on the web or a file of this project: the project's
// own documents are not served by the web app, so they are named by their
// path and section for whoever has the code open.

export interface Reference {
  label: string
  /** What the reader finds there, in a sentence. */
  about: string
  /** A page on the web. */
  href?: string
  /** A file of this project, from its root. */
  file?: string
  /** The section of the file to read. */
  section?: string
}

export const REFERENCES = {
  standard: { label: 'The Digital Product Passport standard', href: 'https://bsvblockchain.com/dpp', about: 'What a passport is and who it is for.' },
  repository: { label: 'bsv-blockchain/dpp on GitHub', href: 'https://github.com/bsv-blockchain/dpp', about: 'The specification and the packages this app uses.' },
  profiles: { label: 'Profiles, and writing your own', href: 'https://github.com/bsv-blockchain/dpp/blob/main/docs/packages/dpp-profiles.md', about: 'How a profile describes a product, and writing your own.' },
  digitalLink: { label: 'GS1 Digital Link', href: 'https://www.gs1.org/standards/gs1-digital-link', about: 'The web address format of a passport identifier.' },
  epcis: { label: 'GS1 EPCIS', href: 'https://www.gs1.org/standards/epcis', about: 'The standard for events in a product\'s life.' },
  licence: { label: 'Apache License 2.0', href: 'https://www.apache.org/licenses/LICENSE-2.0', about: 'The licence this starter is under.' },
  readme: { label: 'The project README', file: 'README.md', about: 'What this app is made of, and how to run and change it.' },
  customise: { label: 'A starter, yours to change', file: 'README.md', section: 'A starter, yours to change', about: 'The name, the colours and the sample product.' },
  whatYouHave: { label: 'What you have', file: 'README.md', section: 'What you have', about: 'The parts of this app and what each does.' },
  firstRun: { label: 'First run', file: 'README.md', section: 'First run', about: 'Running the tests and the app with no services.' },
  writes: { label: 'How a write works', file: 'README.md', section: 'How a write works', about: 'The six steps every entry goes through.' },
  custody: { label: 'Custody: who signs', file: 'README.md', section: 'Custody: who signs', about: 'Which keys sign, and why a recipient needs only a code.' },
  identifiers: { label: 'Identifiers', file: 'README.md', section: 'Identifiers', about: 'How a product\'s number and web address are made, and how to use your own numbers.' },
  bindings: { label: 'Product documents under a binding', file: 'README.md', section: 'Product documents under a binding', about: 'How sector profiles split public from restricted data.' },
  claims: { label: 'Lifecycle claims', file: 'README.md', section: 'Lifecycle claims', about: 'What a claim is, and the grant needed to sign one.' },
  epcisExchange: { label: 'EPCIS exchange', file: 'README.md', section: 'EPCIS exchange', about: 'Importing events, and why they are kept apart.' },
  goLive: { label: 'Going live', file: 'README.md', section: 'Going live', about: 'Everything a real write needs, and the command that checks it.' },
  connectIndex: { label: 'Connect an index', file: 'README.md', section: 'Connect an index', about: 'The index readers use: hosted, another, or your own.' },
  deploy: { label: 'Deploy', file: 'README.md', section: 'Deploy', about: 'Building the image and running it with its database.' },
  nextSteps: { label: 'Next steps', file: 'README.md', section: 'Next steps', about: 'What this starter leaves to you.' },
  api: { label: 'The API\'s routes', file: 'apps/api/API.md', about: 'Every route the web app calls.' },
  brand: { label: 'Your brand', file: 'apps/web/src/brand.css', about: 'Accent, radius, fonts and grey tint.' },
} as const satisfies Record<string, Reference>

export type ReferenceKey = keyof typeof REFERENCES
