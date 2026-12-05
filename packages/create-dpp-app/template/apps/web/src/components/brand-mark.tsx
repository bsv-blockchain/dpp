// The application's mark and name. The default mark is the DPP BSV logo, a
// fixed image in public/icons: it keeps its own colours in both themes and
// does not follow the accent. A brand replaces the files, or this component.
// The name is SITE_NAME in src/lib/site.ts.
import { cn } from 'cn'
import { SITE_NAME } from '@/lib/site'

export function BrandMark({ className }: { className?: string }) {
  return <img src="/icons/dpp-192.png" width={32} height={32} alt="" className={cn('size-8 shrink-0', className)} />
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <BrandMark />
      <span className="truncate font-[family-name:var(--font-heading)] text-[0.9375rem] font-semibold tracking-[-0.01em]">{SITE_NAME}</span>
    </span>
  )
}
