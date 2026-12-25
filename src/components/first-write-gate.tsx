"use client";

import { useCallback, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { OPEN_SECTION_EVENT, acknowledgeFirstWrite, firstWriteAcknowledged } from "@/lib/first-write";

function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Wraps a Save that writes the pedal. The first time, it asks in a
 * pop-up instead of writing. After "Save to the pedal" it never asks again.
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

  const prompt = (
    <ConfirmDialog
      open={pending !== null}
      title="Save writes to the pedal"
      action="Save to the pedal"
      other={{
        label: "Back up first",
        onSelect: () => {
          setPending(null);
          window.dispatchEvent(new CustomEvent(OPEN_SECTION_EVENT, { detail: "app" }));
        },
      }}
      onConfirm={() => {
        acknowledgeFirstWrite(localStore());
        setPending(null);
        pending?.();
      }}
      onCancel={() => setPending(null)}
      data-first-write=""
    >
      It replaces what the ML10X has stored. If you have not backed up the pedal yet, save a backup first under App
      settings. This desk is not made by Morningstar. This question is only asked once.
    </ConfirmDialog>
  );

  return { guard, prompt };
}
