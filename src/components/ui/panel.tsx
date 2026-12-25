import * as React from "react"
import { cn } from "cn"

const TONES = {
  /** On the page or a card, slightly raised. */
  muted: "bg-muted/60",
  /** A well that holds other things, like the board. */
  sunken: "bg-background",
  /** Floats over other content. */
  floating: "bg-card shadow-lg",
} as const

/** A framed area inside a card. */
function Panel({
  className,
  tone = "muted",
  ...props
}: React.ComponentProps<"div"> & { tone?: keyof typeof TONES }) {
  return (
    <div
      data-slot="panel"
      className={cn("rounded-xl ring-1 ring-foreground/10", TONES[tone], className)}
      {...props}
    />
  )
}

export { Panel }
