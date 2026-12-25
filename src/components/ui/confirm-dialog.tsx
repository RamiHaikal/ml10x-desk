"use client";

import type { ReactNode } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button } from "@/components/ui/button";

/**
 * Every question the desk asks, so a question never moves the page under it.
 * Ask before a step that cannot be undone, or when the desk needs a choice to
 * go on. Anything Undo covers should not ask.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  action,
  tone = "default",
  other,
  onConfirm,
  onCancel,
  ...props
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  /** Names what happens, e.g. "Replace presets". */
  action: string;
  /** "destructive" when the step overwrites something for good. */
  tone?: "default" | "destructive";
  /** A second way to go on, besides the action and Cancel. */
  other?: { label: string; onSelect: () => void };
  onConfirm: () => void;
  onCancel: () => void;
  /** Names this question for checks, e.g. data-first-write. */
  [data: `data-${string}`]: string;
}) {
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-dialog bg-background/80 transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup
          data-confirm-dialog=""
          {...props}
          className="fixed top-1/2 left-1/2 z-dialog flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl bg-popover p-5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          <AlertDialog.Title className="font-heading text-base font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="text-sm leading-6 text-muted-foreground">
            {children}
          </AlertDialog.Description>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <AlertDialog.Close render={<Button type="button" variant="ghost" />}>Cancel</AlertDialog.Close>
            {other ? (
              <Button type="button" variant="outline" data-other="" onClick={other.onSelect}>
                {other.label}
              </Button>
            ) : null}
            <Button type="button" variant={tone} data-confirm="" onClick={onConfirm}>
              {action}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
