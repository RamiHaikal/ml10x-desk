import * as React from "react"
import { cn } from "cn"

/** A row you can click: a preset, an earlier save, a search result. */
function ListRow({
  className,
  selected = false,
  type = "button",
  ...props
}: React.ComponentProps<"button"> & { selected?: boolean }) {
  return (
    <button
      type={type}
      data-slot="list-row"
      data-selected={selected ? "" : undefined}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
        selected ? "bg-primary text-primary-foreground" : "hover:bg-muted",
        className
      )}
      {...props}
    />
  )
}

export { ListRow }
