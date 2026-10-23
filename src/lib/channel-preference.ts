const CHANNEL_KEY = "ml10x-desk.channel";

let current = 1;
let loaded = false;
const listeners = new Set<() => void>();

function readStoredChannel() {
  try {
    const raw = window.localStorage.getItem(CHANNEL_KEY);
    const value = Number(raw);
    if (Number.isInteger(value) && value >= 1 && value <= 16) return value;
  } catch {
    // Storage can be blocked. Channel 1 remains the default.
  }
  return 1;
}

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  current = readStoredChannel();
  loaded = true;
}

export function subscribeChannel(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getChannelSnapshot() {
  ensureLoaded();
  return current;
}

export function getChannelServerSnapshot() {
  return 1;
}

export function setStoredChannel(next: number) {
  current = next;
  loaded = true;
  try {
    window.localStorage.setItem(CHANNEL_KEY, String(next));
  } catch {
    // The in-memory channel still updates for this visit.
  }
  for (const listener of listeners) listener();
}
