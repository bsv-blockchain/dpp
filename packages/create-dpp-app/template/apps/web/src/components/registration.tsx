import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, passportRef, type Health, type RegistrationReceipt } from '@/lib/api'
import { observeRegistration } from '@/lib/registrations'
import { Button } from './ui/button'
import { Mono, Notice } from './bits'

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
    // A reminder of an earlier item, above the form for the next one: its actions are never the page's filled button.
    <Notice
      role="status"
      tone={complete ? 'positive' : 'info'}
      title={complete ? (receipt.status === 'dry-run' ? 'Draft saved' : 'Registration accepted') : 'Checking registration'}
      action={!complete && !stopped ? undefined : (
        <>
          {complete ? (
            <Button asChild variant="outline" size="sm"><Link to={`/passports/${passportRef(receipt.passportId)}`}>View passport</Link></Button>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => { setStopped(false); setRound(round + 1) }}>Check again</Button>
          )}
          {stopped && <Button type="button" variant="ghost" size="sm" onClick={dismiss}>{complete ? 'Dismiss' : 'Hide this reminder'}</Button>}
        </>
      )}
    >
      {!complete && <p>{stopped ? 'The outcome is still unknown. Check again or give the operator this reference.' : 'Waiting for confirmation. You can leave and return to this page.'} Do not issue this item again.</p>}
      {receipt && <p>Item {receipt.itemReference}, <Mono>{receipt.passportId}</Mono></p>}
      <p className="type-meta text-muted-foreground">{network === 'main' ? 'Mainnet' : 'Testnet'} operation <Mono>{operationId}</Mono></p>
    </Notice>
  )
}
