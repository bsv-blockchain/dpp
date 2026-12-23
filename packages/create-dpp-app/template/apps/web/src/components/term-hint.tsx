// A term of the journal with what it means, one press or hover away. It is a
// button, so a keyboard reaches it and a finger can press it, and the
// explanation opens on either.
import { useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function TermHint({
  term,
  children,
  className,
  inline = false,
}: {
  term: ReactNode
  children: ReactNode
  className?: string
  /** The term sits inside a sentence: it keeps the height of its line on a touch screen. */ inline?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-inline={inline ? '' : undefined}
          onClick={(event) => {
            event.preventDefault()
            setOpen(true)
          }}
          className={cn(
            'inline-flex min-h-7 cursor-help items-center rounded-sm text-left underline decoration-dotted decoration-muted-foreground underline-offset-4 hover:text-primary focus-visible:text-primary data-[state=instant-open]:text-primary touch:min-h-11',
            className
          )}
        >
          {term}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-left font-normal leading-relaxed">{children}</TooltipContent>
    </Tooltip>
  )
}
