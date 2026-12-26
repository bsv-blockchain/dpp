import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Copyable, DefinitionList, ErrorNotice, Field, Loading, Mono, YesNo } from '@/components/bits'
import { DevNote } from '@/components/developer'
import { Page } from '@/components/page'
import { RequireAccount } from '@/components/layout'
import { api, type FundingAddress } from '@/lib/api'
import { useLoad } from '@/lib/use-load'

export function Wallet() {
  return (
    <RequireAccount>
      <WalletPage />
    </RequireAccount>
  )
}

function WalletPage() {
  const wallet = useLoad(() => api.wallet(), [])
  const [funding, setFunding] = useState<FundingAddress>()
  const [fundingBusy, setFundingBusy] = useState(false)
  const [fundingError, setFundingError] = useState<unknown>()
  const [txid, setTxid] = useState('')
  const [taking, setTaking] = useState(false)
  const [taken, setTaken] = useState<number>()
  const [takeError, setTakeError] = useState<unknown>()

  async function newAddress() {
    setFundingBusy(true)
    setFundingError(undefined)
    setTaken(undefined)
    try {
      setFunding(await api.fundingAddress())
      toast.success('New funding address made')
    } catch (cause) {
      setFundingError(cause)
    } finally {
      setFundingBusy(false)
    }
  }

  async function takeIn(event: FormEvent) {
    event.preventDefault()
    if (funding == null) return
    setTaking(true)
    setTakeError(undefined)
    setTaken(undefined)
    try {
      const answer = await api.internalize(txid.trim(), funding)
      setTaken(answer.satoshis)
      toast.success(`Took in ${answer.satoshis.toLocaleString('en-AU')} satoshis`)
      setTxid('')
      wallet.reload()
    } catch (cause) {
      setTakeError(cause)
    } finally {
      setTaking(false)
    }
  }

  return (
    <Page title="Wallet" description="The operator’s wallet pays for publishing. The operator also holds the keys that let the current holder request changes.">
      {wallet.loading ? (
        <Loading what="Loading the wallet" />
      ) : wallet.error != null || wallet.data == null ? (
        <ErrorNotice
          error={wallet.error ?? new Error('no answer')}
          title="The wallet could not be loaded"
          action={
            <Button variant="outline" size="sm" onClick={wallet.reload}>
              Try again
            </Button>
          }
        />
      ) : (
        <div className="max-w-form rounded-card border bg-card px-4 py-1 shadow-elevation-1 sm:px-5">
        <DefinitionList
          entries={[
            ['Kind', wallet.data.kind === 'toolbox' ? 'Toolbox: a wallet with a root key' : 'Test: fixed keys, and nothing reaches the chain'],
            ['Network', wallet.data.network],
            [
              'Identity key',
              <Copyable key="k" text={wallet.data.identityKey} label="Copy the identity key" />,
            ],
            ['Balance', <span key="b" className="tabular-nums">{wallet.data.balance.toLocaleString('en-AU')} satoshis</span>],
            [
              'Live publishing',
              <span key="l" className="flex flex-col gap-1">
                <YesNo value={wallet.data.livePublishing} />
                {wallet.data.livePublishing ? null : <span className="text-xs text-muted-foreground">Publishing is off. The service checks drafts locally and stops before sending them to the blockchain.</span>}
              </span>,
            ],
          ]}
        />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Fund the wallet</CardTitle>
            <CardDescription>Create a payment address on the network shown above. Keep both the prefix and suffix with the address to identify your payment.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* The first step until there is an address to pay, then the lesser one. */}
            <Button onClick={newAddress} disabled={fundingBusy} variant={funding == null ? 'default' : 'outline'}>
              {fundingBusy ? 'Working' : 'New funding address'}
            </Button>
            {fundingError == null ? null : <ErrorNotice error={fundingError} title="No address" />}
            {funding == null ? null : (
              <DefinitionList
                entries={[
                  [
                    'Address',
                    <Copyable key="a" text={funding.address} label="Copy the address" />,
                  ],
                  ['Derivation prefix', <Mono key="p">{funding.derivationPrefix}</Mono>],
                  ['Derivation suffix', <Mono key="s">{funding.derivationSuffix}</Mono>],
                  ['Sender identity key', <Mono key="i">{funding.senderIdentityKey}</Mono>],
                ]}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Take in a payment</CardTitle>
            <CardDescription>Use the transaction ID from the payment to the latest funding address.</CardDescription>
          </CardHeader>
          <CardContent>
            {funding == null ? <p className="text-sm">Create a funding address first. The payment must go to it.</p> : <form onSubmit={takeIn} className="space-y-4">
              <Field label="Transaction ID (txid)" htmlFor="txid" required help={`Enter 64 characters using 0 to 9 and a to f for the payment to ${funding.address}.`}>
                <Input id="txid" aria-describedby="txid-help" value={txid} onChange={(e) => setTxid(e.target.value)} required pattern="[0-9a-fA-F]{64}" title="A transaction ID is 64 characters, the digits 0 to 9 and the letters a to f." spellCheck={false} autoComplete="off" />
              </Field>
              {takeError == null ? null : <ErrorNotice error={takeError} title="The payment couldn’t be added. Check its transaction ID and network." />}
              {taken == null ? null : (
                <p className="text-sm" role="status">
                  Took in {taken.toLocaleString('en-AU')} satoshis.
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={taking}>
                  {taking ? 'Working' : 'Take in'}
                </Button>
              </div>
            </form>}
          </CardContent>
        </Card>
      </div>
      <DevNote
        page="apps/web/src/pages/wallet.tsx"
        title="What the wallet is for"
        flow={[['Entry', 'is ready to write'], ['Wallet', 'pays about 100 satoshis'], ['Network', 'publishes it']]}
        summary="One wallet for the whole platform. Brands and recipients never hold funds."
        commands={[['npm run go-live', 'Makes it and says how to fund it']]}
        settings={['WALLET_ROOT_KEY', 'SPEND_CAP_SATOSHIS']}
        refs={['goLive', 'custody', 'api']}
      />
    </Page>
  )
}
