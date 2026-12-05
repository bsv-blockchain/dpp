import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/*
 * Shape says what kind of thing a badge is. A round pill (`status-*`) is a state, a square tag
 * (`tag*`) is a label, and `count` is a number beside a name. Fill says whether there is an
 * answer: filled means answered, a dashed outline means not yet. Hue is kept for the two
 * answers that need it, pass and fail. The accent is never a status.
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden border border-transparent text-xs font-medium whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "rounded-full bg-primary px-2 py-0.5 text-primary-foreground [&>svg]:size-3",
        secondary: "rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground [&>svg]:size-3",
        destructive: "rounded-full bg-destructive px-2 py-0.5 text-white dark:text-[#0b0e14] [&>svg]:size-3",
        outline: "rounded-full border-border px-2 py-0.5 text-foreground [&>svg]:size-3",
        "status-positive": "h-6 gap-[5px] rounded-full bg-positive-surface pr-[9px] pl-[7px] text-[0.78125rem] text-positive [&>svg]:size-3.5",
        "status-negative": "h-6 gap-[5px] rounded-full bg-destructive-surface pr-[9px] pl-[7px] text-[0.78125rem] text-destructive [&>svg]:size-3.5",
        "status-neutral": "h-6 gap-[5px] rounded-full bg-muted pr-[9px] pl-[7px] text-[0.78125rem] text-neutral-status [&>svg]:size-3.5",
        "status-open": "h-6 gap-[5px] rounded-full border-dashed border-input bg-transparent pr-[9px] pl-[7px] text-[0.78125rem] text-neutral-status [&>svg]:size-3.5",
        tag: "h-[1.375rem] rounded-[4px] border-border bg-card px-1.5 text-foreground [&>svg]:size-[0.8125rem]",
        "tag-demo": "h-[1.375rem] rounded-[4px] border-caution-border bg-caution-surface px-1.5 text-caution [&>svg]:size-[0.8125rem]",
        "tag-restricted": "h-[1.375rem] rounded-[4px] border-muted bg-muted px-1.5 text-neutral-status [&>svg]:size-[0.8125rem]",
        "tag-supplied": "h-[1.375rem] rounded-[4px] border-dashed border-input bg-transparent px-1.5 text-neutral-status [&>svg]:size-[0.8125rem]",
        count: "h-5 min-w-5 rounded-full bg-secondary px-1.5 font-semibold tabular-nums text-neutral-status",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
