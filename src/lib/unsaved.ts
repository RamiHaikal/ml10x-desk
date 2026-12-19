/**
 * What closing the window would lose or interrupt, apart from preset drafts
 * (`preset-drafts.ts`). Each screen reports its own; `close-guard.tsx` gathers it.
 */
export type UnsavedArea = "photos" | "controller";

export type SaveOutcome = { ok: boolean; text: string };

export type UnsavedEntry = {
  /** What would be lost, in the words the person sees. */
  label: string;
  /** Saving it writes to the pedal, not only to this computer. */
  pedal: boolean;
  save: () => Promise<SaveOutcome>;
};

const AREAS: readonly UnsavedArea[] = ["photos", "controller"];

const current: Partial<Record<UnsavedArea, UnsavedEntry>> = {};
let restoring = false;

export function setUnsaved(area: UnsavedArea, entry: UnsavedEntry | null) {
  if (entry) current[area] = entry;
  else delete current[area];
}

export function unsavedEntries() {
  return AREAS.flatMap((area) => current[area] ?? []);
}

/** A restore is writing. Closing now can leave the pedal partly written. */
export function setRestoring(running: boolean) {
  restoring = running;
}

export function isRestoring() {
  return restoring;
}
