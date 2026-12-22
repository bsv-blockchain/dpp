// The two implementations receive the same pinned inputs. The issuer,
// service and scenario code stays outside the device installation.
export const readerFiles = ['wire', 'profiles', 'reader', 'funding', 'events', 'inspection', 'handover',
  'remote', 'peers', 'allocation', 'relations'].map(name => name + '.mjs')
export const walletFiles = ['installation', 'device', 'claims', 'portable', 'proposal', 'payments', 'plans', 'portfolio', 'vault']
  .map(name => 'wallet/' + name + '.mjs')

const examples = 'packages/dpp-protocol/test/oneColor/'
export const pins = {
  'contracts/one-color/overlay.schema.json': 'contracts/one-color/overlay.schema.json',
  'contracts/paginated-history.schema.json': 'contracts/paginated-history.schema.json',
  'general.json': examples + 'delivery/public/profiles/general.json',
  'public.schema.json': examples + 'delivery/public/profiles/public.schema.json',
  'lot-approval.json': examples + 'lot-approval.json',
  'allocation-approval.json': examples + 'allocation/approval.json',
}
