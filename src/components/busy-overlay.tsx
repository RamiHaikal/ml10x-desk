"use client";

import { useEffect, useRef } from "react";

/** Covers the desk while it works and nothing else may be pressed. Takes the focus. */
export function BusyOverlay({ title, detail, ...props }: { title: string; detail: string; [data: `data-${string}`]: string }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    frame.current?.focus();
  }, []);
  return (
    <div
      ref={frame}
      tabIndex={-1}
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="fixed inset-0 z-dialog flex items-center justify-center bg-background/85 p-6 backdrop-blur-sm outline-none"
      {...props}
    >
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <span className="size-8 animate-spin rounded-full border-2 border-foreground/20 border-t-foreground" />
        <h2 className="font-heading text-2xl">{title}</h2>
        <p className="text-sm leading-6 text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}
