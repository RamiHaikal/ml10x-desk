const STORAGE_KEY = "ml10x-desk.connection-name-hidden";
const EMPTY: readonly number[] = [];

let hidden: readonly number[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

export function hiddenConnectorIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<number>();
  for (const item of value) {
    if (typeof item === "number" && Number.isInteger(item) && item >= 0 && item <= 13) ids.add(item);
  }
  return [...ids].sort((left, right) => left - right);
}

export function withConnectionNameShown(hiddenIds: readonly number[], connectorId: number, shown: boolean) {
  if (shown) return hiddenIds.filter((id) => id !== connectorId);
  return hiddenConnectorIds([...hiddenIds, connectorId]);
}

export function connectionNameShown(hiddenIds: readonly number[], connectorId: number | null) {
  if (connectorId === null) return true;
  return !hiddenIds.includes(connectorId);
}

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    hidden = raw ? hiddenConnectorIds(JSON.parse(raw)) : EMPTY;
  } catch {
    hidden = EMPTY;
  }
}

function sameIds(left: readonly number[], right: readonly number[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

export function subscribeConnectionNames(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getHiddenConnectionNames() {
  ensureLoaded();
  return hidden;
}

export function getHiddenConnectionNamesServer() {
  return EMPTY;
}

function storeHidden(next: readonly number[]) {
  if (sameIds(hidden, next)) return;
  hidden = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(hidden));
  } catch {
    // The choice still applies for this visit.
  }
  for (const listener of listeners) listener();
}

export function setConnectionNameShown(connectorId: number, shown: boolean) {
  ensureLoaded();
  storeHidden(withConnectionNameShown(hidden, connectorId, shown));
}

/** Replace the hidden-name list. Used when a backup is restored. */
export function replaceHiddenConnectionNames(ids: readonly number[]) {
  ensureLoaded();
  storeHidden(hiddenConnectorIds(ids));
}

export function setConnectionNamesShown(connectorIds: readonly number[], shown: boolean) {
  ensureLoaded();
  let next = hidden;
  for (const connectorId of connectorIds) next = withConnectionNameShown(next, connectorId, shown);
  storeHidden(next);
}
