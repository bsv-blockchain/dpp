import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ErrorNotice, Field, Loading, Notice, linkClass } from '@/components/bits'
import { Page } from '@/components/page'
import { authClient } from '@/lib/auth'
import { forgetBrands } from '@/lib/brands'
import { useHealth } from '@/lib/session'

export function SignIn({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const { health, loading, error: healthError } = useHealth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const signingUp = mode === 'sign-up'

  const heading = signingUp ? 'Sign up' : 'Sign in'
  if (loading) {
    return (
      <Page width="reading" title={heading}>
        <Loading />
      </Page>
    )
  }
  if (healthError != null) {
    return (
      <Page width="reading" title={heading}>
        <ErrorNotice error={healthError} title="The API is not answering" />
      </Page>
    )
  }
  if (!health?.signIn) {
    return (
      <Page width="reading" title={signingUp ? 'Sign up' : 'Sign in'}>
        <Notice title="Sign-in is off">
          <p>
            {health?.devSession == null ? 'This platform has no sign-in configured.' : 'You are the developer, a member of Sample brand. Configure MongoDB for sign-in.'}{' '}
            <Link to="/" className={linkClass}>
              Go to the home page
            </Link>
          </p>
        </Notice>
      </Page>
    )
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      const result = signingUp ? await authClient.signUp.email({ email, password, name }) : await authClient.signIn.email({ email, password })
      if (result.error != null) {
        setError(result.error.message ?? (signingUp ? 'Sign-up failed' : 'Sign-in failed'))
        return
      }
      forgetBrands()
      navigate('/brands')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page width="reading" documentTitle={signingUp ? 'Sign up' : 'Sign in'}>
      <Card className="mx-auto max-w-md shadow-elevation-2">
        <CardHeader>
          <CardTitle as="h1" className="type-title">
            {signingUp ? 'Sign up' : 'Sign in'}
          </CardTitle>
          <CardDescription>{signingUp ? 'Create an account to manage a brand’s passports.' : 'Use your email and password to open your workspace.'}</CardDescription>
          <p className="text-sm text-muted-foreground">
            No account needed to read a passport. You can{' '}
            <Link to="/verify" className={linkClass}>
              verify one here
            </Link>
            .
          </p>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            {signingUp ? (
              <Field label="Name" htmlFor="name" required>
                <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
              </Field>
            ) : null}
            <Field label="Email" htmlFor="email" required>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            </Field>
            <Field label="Password" htmlFor="password" required help={signingUp ? 'At least eight characters.' : undefined}>
              <Input id="password" aria-describedby={signingUp ? "password-help" : undefined} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={signingUp ? 8 : undefined} autoComplete={signingUp ? 'new-password' : 'current-password'} />
            </Field>
            {error == null ? null : <ErrorNotice error={new Error(error)} title={signingUp ? 'Sign-up failed' : 'Sign-in failed'} />}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="submit" disabled={busy}>
                {busy ? 'Working' : signingUp ? 'Sign up' : 'Sign in'}
              </Button>
              <Link to={signingUp ? '/sign-in' : '/sign-up'} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                {signingUp ? 'Have an account? Sign in' : 'New here? Sign up'}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </Page>
  )
}
