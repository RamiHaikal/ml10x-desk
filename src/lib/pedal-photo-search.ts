/**
 * Online pedal photo search (the Pedal Playground catalog). Off until the user turns it on in App settings,
 * because it fetches the catalog and photos from GitHub and jsDelivr. Stored in this browser.
 */
export const PEDAL_PHOTO_SEARCH_KEY = "ml10x-desk.pedal-photo-search";

export const PEDAL_PLAYGROUND_SITE = "https://www.pedalplayground.com";
export const PEDAL_PLAYGROUND_REPO = "https://github.com/PedalPlayground/pedalplayground";

let current = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function readStored() {
  try {
    return window.localStorage.getItem(PEDAL_PHOTO_SEARCH_KEY) === "on";
  } catch {
    return false;
  }
}

/** First client snapshot matches the server (off). Call once after mount. */
export function hydratePedalPhotoSearch() {
  if (typeof window === "undefined") return;
  const stored = readStored();
  if (stored === current) return;
  current = stored;
  notify();
}

export function subscribePedalPhotoSearch(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPedalPhotoSearchSnapshot() {
  return current;
}

export function getPedalPhotoSearchServerSnapshot() {
  return false;
}

export function setPedalPhotoSearch(on: boolean) {
  current = on;
  try {
    if (on) window.localStorage.setItem(PEDAL_PHOTO_SEARCH_KEY, "on");
    else window.localStorage.removeItem(PEDAL_PHOTO_SEARCH_KEY);
  } catch {
    // Storage can be blocked. The choice still holds for this visit.
  }
  notify();
}
