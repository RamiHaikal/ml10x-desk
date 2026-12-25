import * as React from "react"
import { cn } from "cn"

/** Explains the control it sits under. Text that must be read is body text (text-sm). */
function HelpText({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p data-slot="help-text" className={cn("text-xs leading-5 text-muted-foreground", className)} {...props} />
  )
}

export { HelpText }
