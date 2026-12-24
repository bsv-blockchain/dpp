import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, passportRef, type Health, type RegistrationReceipt } from '@/lib/api'
import { observeRegistration } from '@/lib/registrations'
import { Button } from './ui/button'
import { Mono, Section } from './bits'

export function Registration({ brandId, network, operationId, initial, dismiss }: {
  brandId: string
  network: Health['network']
  operationId: string
  initial?: RegistrationReceipt
  dismiss: () => void
}) {
  const [receipt, setReceipt] = useState(initial)
  const [stopped, setStopped] = useState(false)
  const [round, setRound] = useState(0)
  useEffect(() => observeRegistration(
    () => api.registration(brandId, operationId, network),
    (result, done) => {
      if (result) setReceipt(result)
      setStopped(done)
    },
  ), [brandId, operationId, network, round])
  const complete = receipt && receipt.status !== 'pending'
  return (
    <Section title={complete ? (receipt.status === 'dry-run' ? 'Draft saved' : 'Registration accepted') : 'Checking registration'}>
      <p className="break-all text-sm">{network === 'main' ? 'Mainnet' : 'Testnet'} · Operation <Mono>{operationId}</Mono></p>
      {receipt && <p className="break-all text-sm">Item {receipt.itemReference} · {receipt.passportId}</p>}
      <div role="status">
        {complete ? (
          <Link className="underline" to={`/passports/${passportRef(receipt.passportId)}`}>View passport</Link>
        ) : (
          <p>{stopped ? 'The outcome is still unknown. Check again or give the operator this reference.' : 'Waiting for confirmation. You can leave and return to this page.'} Do not issue this item again.</p>
        )}
      </div>
      {stopped && !complete && <Button type="button" onClick={() => { setStopped(false); setRound(round + 1) }}>Check again</Button>}
      {stopped && <Button type="button" variant="ghost" onClick={dismiss}>{complete ? 'Dismiss' : 'Hide this reminder'}</Button>}
    </Section>
  )
}
