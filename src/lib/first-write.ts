/**
 * The first Save that writes the pedal asks once whether a backup was taken.
 * The answer is kept in localStorage, so it is asked once per install (per
 * browser profile in development).
 */
export const FIRST_WRITE_KEY = "ml10x-desk.first-write-acknowledged";

/** Window event that asks the desk to show one of its sections, e.g. "app". */
export const OPEN_SECTION_EVENT = "ml10x-desk:open-section";

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "setItem">;

export function firstWriteAcknowledged(storage: ReadStorage | null | undefined): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(FIRST_WRITE_KEY) === "1";
  } catch {
    return false;
  }
}

export function acknowledgeFirstWrite(storage: WriteStorage | null | undefined): void {
  if (!storage) return;
  try {
    storage.setItem(FIRST_WRITE_KEY, "1");
  } catch {
    // Storage can be full or blocked. The question then comes back next time.
  }
}

export function sectionFromEvent(event: Event): string | null {
  const detail = (event as CustomEvent<unknown>).detail;
  return typeof detail === "string" && detail.length > 0 ? detail : null;
}
