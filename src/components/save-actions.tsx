import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Discard, then Save at the far right, on every screen that writes the pedal. */
export function SaveActions({
  canSave,
  canDiscard,
  saving,
  onSave,
  onDiscard,
  children,
}: {
  canSave: boolean;
  canDiscard: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Other actions, placed before Discard. */
  children?: ReactNode;
}) {
  return (
    <div data-save-actions="" className="flex flex-wrap items-center justify-end gap-2">
      {children}
      <Button
        type="button"
        variant="ghost"
        title="Put back what the pedal has stored"
        disabled={!canDiscard || saving}
        onClick={onDiscard}
      >
        Discard
      </Button>
      <Button type="button" disabled={!canSave || saving} onClick={onSave}>
        {saving ? "Saving…" : "Save to pedal"}
      </Button>
    </div>
  );
}
