"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePedal } from "@/components/pedal-connection";
import { firstWriteAcknowledged } from "@/lib/first-write";
import { isPedalLibraryDirty, savePedalLibrary, startPedalAutosave, subscribePedals } from "@/lib/pedal-library";
import { presetNeedsAdvanced, type DeviceMemory } from "@/lib/ml10x-memory";
import { getPresetDrafts } from "@/lib/preset-drafts";
import { archivePresetRevision } from "@/lib/preset-revision-store";
import { isRestoring, setUnsaved, unsavedEntries, type SaveOutcome } from "@/lib/unsaved";
import "@/lib/desktop-bridge";

function presetLabel(draft: { bank: number; preset: number; name: string }) {
  const name = draft.name.trim();
  return `Bank ${draft.bank + 1}, preset ${draft.preset}${name ? ` (${name})` : ""}`;
}

function unsavedLabels(memory: DeviceMemory) {
  const drafts = getPresetDrafts().map((draft) => {
    const stored = memory.presets.find((item) => item.bank === draft.bank && item.preset === draft.preset);
    const converts = stored?.hasBody === true && stored.advanced === false && presetNeedsAdvanced(draft.connections);
    return `${presetLabel(draft)}${converts ? ", changes from Simple to Advanced" : ""}`;
  });
  return [...drafts, ...unsavedEntries().map((entry) => entry.label)];
}

function localStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Answers the desktop window when it wants to close: what is unsaved, whether a
 * restore is running, and "save it all". A browser tab can only ask in its own words.
 */
export function CloseGuard() {
  const { memory, saveDraft, whenIdle } = usePedal();
  const photosDirty = useSyncExternalStore(subscribePedals, isPedalLibraryDirty, () => false);
  const [saving, setSaving] = useState<string | null>(null);
  const saveDraftRef = useRef(saveDraft);
  const memoryRef = useRef(memory);
  useEffect(() => {
    saveDraftRef.current = saveDraft;
    memoryRef.current = memory;
  });

  useEffect(() => startPedalAutosave(), []);

  useEffect(() => {
    setUnsaved(
      "photos",
      photosDirty
        ? {
            label: "Pedal photos and stereo links",
            pedal: false,
            save: async () =>
              (await savePedalLibrary())
                ? { ok: true, text: "Photos saved." }
                : { ok: false, text: "Pedal photos could not be saved on this computer." },
          }
        : null,
    );
  }, [photosDirty]);

  useEffect(() => {
    async function saveAll(): Promise<SaveOutcome> {
      const drafts = getPresetDrafts();
      const entries = unsavedEntries();
      const writesPedal = drafts.length > 0 || entries.some((entry) => entry.pedal);
      if (writesPedal && !firstWriteAcknowledged(localStore())) {
        return {
          ok: false,
          text: "This would be the first write to your pedal. Press Save to pedal in the desk, which asks about a backup first.",
        };
      }
      try {
        if (writesPedal) {
          setSaving("Waiting for the pedal…");
          if (!(await whenIdle())) return { ok: false, text: "The pedal is still busy. Try again in a moment." };
        }
        for (const entry of entries) {
          setSaving(entry.label);
          const result = await entry.save();
          if (!result.ok) return result;
        }
        for (const draft of drafts) {
          setSaving(presetLabel(draft));
          const result = await saveDraftRef.current(draft);
          if (!result.ok) return { ok: false, text: `${presetLabel(draft)}: ${result.text}` };
          await archivePresetRevision(draft.bank, draft.preset, result.replaced.connections, result.replaced.name);
        }
        return { ok: true, text: "" };
      } catch {
        return { ok: false, text: "Something went wrong while saving." };
      } finally {
        setSaving(null);
      }
    }
    window.ml10xDeskCloseState = () => ({ restoring: isRestoring(), unsaved: unsavedLabels(memoryRef.current) });
    window.ml10xDeskSaveAll = saveAll;
    const warn = (event: BeforeUnloadEvent) => {
      if (window.ml10xDesk || (!isRestoring() && unsavedLabels(memoryRef.current).length === 0)) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      delete window.ml10xDeskCloseState;
      delete window.ml10xDeskSaveAll;
      window.removeEventListener("beforeunload", warn);
    };
  }, [whenIdle]);

  if (!saving) return null;
  return (
    <div
      role="status"
      data-saving-all=""
      className="fixed inset-0 z-dialog flex flex-col items-center justify-center gap-3 bg-background/85 p-6 text-center"
    >
      <span className="size-8 animate-spin rounded-full border-2 border-foreground/20 border-t-foreground" />
      <p className="text-lg font-medium">Saving before closing</p>
      <p className="text-sm text-muted-foreground">{saving}</p>
    </div>
  );
}
