import type { ReactNode } from "react"
import { cn } from "cn"

/** A titled part inside a card. The card itself uses CardTitle. */
function SectionHeading({
  title,
  description,
  action,
  as: Heading = "h3",
  className,
}: {
  title: ReactNode
  description?: ReactNode
  /** Sits on the right, e.g. a count or a switch. */
  action?: ReactNode
  as?: "h2" | "h3" | "h4"
  className?: string
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-2", className)}>
      <div className="flex min-w-0 flex-col gap-1">
        <Heading data-slot="section-heading" className="font-heading text-sm leading-snug font-semibold">
          {title}
        </Heading>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}

export { SectionHeading }
