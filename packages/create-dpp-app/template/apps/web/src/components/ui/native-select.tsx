import type { ComponentProps } from 'react'
import { cn } from 'cn'

/** The browser's own select, drawn as the app's: for forms with many of them, and for a list a phone shows better itself. An empty choice writes nothing. */
export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'select-arrow h-10 w-full min-w-0 rounded-md border border-input bg-card py-1 pr-9 pl-3 text-base outline-none transition-[border-color] duration-150 hover:border-foreground focus-visible:border-ring disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-muted-foreground dark:bg-well',
        className
      )}
      {...props}
    >
      {children}
    </select>
  )
}
