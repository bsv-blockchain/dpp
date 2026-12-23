// The demo reads the same reviewed public checkpoints as the starter.
// The live verifier, GS1 resolver and writer stay on their own routes.
import { preview } from '@dpp/service/one-color/route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const enabled = process.env.NETWORK === 'test' && process.env.NEXT_PUBLIC_NETWORK === 'test'
  const result = await preview(request.method, request.url, enabled)
  return new Response(request.method === 'HEAD' ? null :
    typeof result.body === 'string' ? result.body : new Uint8Array(result.body),
  { status: result.status, headers: result.headers })
}

export const HEAD = GET
