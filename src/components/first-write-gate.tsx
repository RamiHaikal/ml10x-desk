"use client";

import { useCallback, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { OPEN_SECTION_EVENT, acknowledgeFirstWrite, firstWriteAcknowledged } from "@/lib/first-write";

function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Wraps a Save that writes the pedal. The first time, it shows a question next
 * to the button instead of writing. After "Save to the pedal" it never asks again.
 */
export function useFirstWriteGate() {
  const [pending, setPending] = useState<(() => void) | null>(null);

  const guard = useCallback((write: () => void) => {
    if (firstWriteAcknowledged(localStore())) {
      write();
      return;
    }
    setPending(() => write);
  }, []);

  const prompt = pending ? (
    <FirstWritePrompt
      onSave={() => {
        acknowledgeFirstWrite(localStore());
        setPending(null);
        pending();
      }}
      onBackUp={() => {
        setPending(null);
        window.dispatchEvent(new CustomEvent(OPEN_SECTION_EVENT, { detail: "app" }));
      }}
      onCancel={() => setPending(null)}
    />
  ) : null;

  return { guard, prompt };
}

function FirstWritePrompt({
  onSave,
  onBackUp,
  onCancel,
}: {
  onSave: () => void;
  onBackUp: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId}
      data-first-write=""
      className="flex max-w-md flex-col gap-3 rounded-md border border-primary/60 bg-card p-3 text-sm shadow-lg"
    >
      <p id={titleId} className="font-medium">
        Save writes to the pedal
      </p>
      <p className="text-muted-foreground">
        It replaces what the ML10X has stored. If you have not backed up the pedal yet, save a backup first under App
        settings. This desk is not made by Morningstar. This question is only asked once.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onSave}>
          Save to the pedal
        </Button>
        <Button type="button" variant="outline" onClick={onBackUp}>
          Back up first
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
