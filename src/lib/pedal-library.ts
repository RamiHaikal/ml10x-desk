import { canLinkStereo, stereoChainChoice, stereoLinksFromUnknown, stereoPairFor, type StereoLink } from "./stereo-link.ts";

const LEGACY_STORAGE_KEY = "ml10x-desk.pedals";

export type Pedal = {
  id: string;
  brand: string;
  name: string;
  image: string;
};

export type PedalLibrary = {
  pedals: Pedal[];
  assignments: Record<string, string[]>;
  links: StereoLink[];
};

export const EMPTY_PEDAL_LIBRARY: PedalLibrary = { pedals: [], assignments: {}, links: [] };

let current = EMPTY_PEDAL_LIBRARY;
let loaded = false;
let revision = 0;
let savedRevision = 0;
let hydrating: Promise<void> | null = null;
/** The stored library has been read. Until then a save could replace it with less than it holds. */
let databaseRead = false;
/** Edits made before that, repeated on the stored library once it arrives. */
let early: Array<(library: PedalLibrary) => PedalLibrary> = [];
let autosave = false;
let autosaving: Promise<boolean> | null = null;
let saveFailed = false;
const listeners = new Set<() => void>();

export function pedalLabel(pedal: Pedal) {
  return [pedal.brand.trim(), pedal.name.trim()].filter(Boolean).join(" ");
}

export function searchPedals(pedals: readonly Pedal[], query: string) {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  return pedals
    .filter((pedal) => pedalLabel(pedal).toLowerCase().includes(needle))
    .sort((left, right) => pedalLabel(left).localeCompare(pedalLabel(right)))
    .slice(0, 12);
}

export function withPedal(library: PedalLibrary, pedal: Pedal): PedalLibrary {
  return {
    ...library,
    pedals: [...library.pedals.filter((item) => item.id !== pedal.id), pedal],
  };
}

export function withAddedPedal(library: PedalLibrary, connectorId: number, pedalId: string): PedalLibrary {
  const key = String(connectorId);
  return {
    ...library,
    assignments: { ...library.assignments, [key]: [...(library.assignments[key] ?? []), pedalId] },
  };
}

export function withRemovedPedal(library: PedalLibrary, connectorId: number, index: number): PedalLibrary {
  const key = String(connectorId);
  const remaining = (library.assignments[key] ?? []).filter((_, item) => item !== index);
  const assignments = { ...library.assignments };
  if (remaining.length === 0) delete assignments[key];
  else assignments[key] = remaining;
  return { ...library, assignments };
}

export function pedalsOnConnector(library: PedalLibrary, connectorId: number | null) {
  if (connectorId === null) return [];
  return (library.assignments[String(connectorId)] ?? []).flatMap((id) => {
    const pedal = library.pedals.find((item) => item.id === id);
    return pedal ? [pedal] : [];
  });
}

export function libraryFromUnknown(value: unknown): PedalLibrary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { pedals?: unknown; assignments?: unknown; links?: unknown };
  const pedals = Array.isArray(record.pedals)
    ? record.pedals.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const pedal = item as Partial<Pedal>;
        if (typeof pedal.id !== "string" || typeof pedal.name !== "string" || typeof pedal.image !== "string") return [];
        return [{ id: pedal.id, brand: typeof pedal.brand === "string" ? pedal.brand : "", name: pedal.name, image: pedal.image }];
      })
    : [];
  const assignments: Record<string, string[]> = {};
  if (record.assignments && typeof record.assignments === "object" && !Array.isArray(record.assignments)) {
    for (const [key, pedalId] of Object.entries(record.assignments)) {
      const ids = Array.isArray(pedalId) ? pedalId.filter((item) => typeof item === "string") : typeof pedalId === "string" ? [pedalId] : [];
      if (ids.length > 0) assignments[key] = ids;
    }
  }
  return { pedals, assignments, links: stereoLinksFromUnknown(record.links) };
}

function hasPedals(library: PedalLibrary) {
  return library.pedals.length > 0 || Object.keys(library.assignments).length > 0 || library.links.length > 0;
}

function readLegacyLocal() {
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return EMPTY_PEDAL_LIBRARY;
    return libraryFromUnknown(JSON.parse(raw)) ?? EMPTY_PEDAL_LIBRARY;
  } catch {
    return EMPTY_PEDAL_LIBRARY;
  }
}

function readLegacyIndexed() {
  if (typeof indexedDB === "undefined") return Promise.resolve(EMPTY_PEDAL_LIBRARY);
  return new Promise<PedalLibrary>((resolve) => {
    const request = indexedDB.open("ml10x-desk");
    request.onerror = () => resolve(EMPTY_PEDAL_LIBRARY);
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("pedal-library")) {
        database.close();
        resolve(EMPTY_PEDAL_LIBRARY);
        return;
      }
      const read = database.transaction("pedal-library", "readonly").objectStore("pedal-library").get("current");
      read.onsuccess = () => {
        database.close();
        resolve(libraryFromUnknown(read.result) ?? EMPTY_PEDAL_LIBRARY);
      };
      read.onerror = () => {
        database.close();
        resolve(EMPTY_PEDAL_LIBRARY);
      };
    };
  });
}

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
}

function adopt(next: PedalLibrary) {
  current = next;
  loaded = true;
  for (const listener of listeners) listener();
}

function publish(edit: (library: PedalLibrary) => PedalLibrary) {
  revision += 1;
  if (!databaseRead) early.push(edit);
  adopt(edit(current));
  if (autosave) void savePedalLibrary();
}

/** Take a restored library as the saved copy and tell the open screens. */
export function replacePedalLibrary(library: PedalLibrary) {
  revision += 1;
  savedRevision = revision;
  databaseRead = true;
  early = [];
  saveFailed = false;
  adopt(library);
}

export function isPedalLibraryDirty() {
  ensureLoaded();
  return revision !== savedRevision;
}

export async function flushPedalLibrary() {
  ensureLoaded();
  const snapshot = current;
  const seen = revision;
  const response = await fetch("/api/pedals", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(snapshot),
  });
  if (!response.ok) throw new Error("Could not save the pedal library.");
  if (revision === seen) {
    savedRevision = seen;
    for (const listener of listeners) listener();
  }
}

function setSaveFailed(failed: boolean) {
  if (saveFailed === failed) return;
  saveFailed = failed;
  for (const listener of listeners) listener();
}

/**
 * Write photo and stereo edits to the database, including any made while a
 * write is under way. Resolves to false when they are still only on screen.
 */
export function savePedalLibrary(): Promise<boolean> {
  autosaving ??= writeUntilClean().finally(() => {
    autosaving = null;
  });
  return autosaving;
}

async function writeUntilClean() {
  try {
    while (isPedalLibraryDirty()) {
      if (!databaseRead) throw new Error("The stored pedal library was never read.");
      await flushPedalLibrary();
    }
    setSaveFailed(false);
    return true;
  } catch {
    setSaveFailed(true);
    return false;
  }
}

/** From here on, photo and stereo edits are written as they are made. */
export function startPedalAutosave() {
  autosave = true;
  if (databaseRead && isPedalLibraryDirty()) void savePedalLibrary();
}

export function pedalLibrarySaveFailed() {
  return saveFailed;
}

/** Try again after a failed save. If the library was never read, read it; those edits cannot be kept safely. */
export async function retryPedalLibrary() {
  if (databaseRead) return savePedalLibrary();
  try {
    await revertPedalLibrary();
    setSaveFailed(false);
    return true;
  } catch {
    return false;
  }
}

/** Throw away unsaved edits: reload the library from the database and mark it clean. */
export async function revertPedalLibrary() {
  const response = await fetch("/api/pedals");
  if (!response.ok) throw new Error("Could not reload the pedal library.");
  const stored = libraryFromUnknown(await response.json()) ?? EMPTY_PEDAL_LIBRARY;
  revision += 1;
  savedRevision = revision;
  databaseRead = true;
  early = [];
  adopt(stored);
}

export function hydratePedalLibrary() {
  if (typeof window === "undefined") return Promise.resolve();
  hydrating ??= (async () => {
    const seen = revision;
    let stored = EMPTY_PEDAL_LIBRARY;
    let reachedDatabase = false;
    try {
      const response = await fetch("/api/pedals");
      if (response.ok) {
        stored = libraryFromUnknown(await response.json()) ?? EMPTY_PEDAL_LIBRARY;
        reachedDatabase = true;
      }
    } catch {
      stored = readLegacyLocal();
    }
    // A restore or a reload replaced the library while this was reading.
    if (databaseRead) return;
    if (reachedDatabase && !hasPedals(stored)) {
      const legacy = hasPedals(readLegacyLocal()) ? readLegacyLocal() : await readLegacyIndexed();
      if (databaseRead) return;
      if (hasPedals(legacy)) {
        databaseRead = true;
        adopt(early.reduce((library, edit) => edit(library), legacy));
        early = [];
        await flushPedalLibrary();
        try {
          window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        } catch {
          // The database copy is the one the app keeps.
        }
        return;
      }
    }
    if (!reachedDatabase) {
      if (revision !== seen) return;
      adopt(stored);
      savedRevision = revision;
      return;
    }
    databaseRead = true;
    const edits = early;
    early = [];
    adopt(edits.reduce((library, edit) => edit(library), stored));
    if (edits.length === 0) savedRevision = revision;
    else if (autosave) void savePedalLibrary();
  })();
  return hydrating;
}

export function subscribePedals(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPedalSnapshot() {
  ensureLoaded();
  return current;
}

export function getPedalServerSnapshot() {
  return EMPTY_PEDAL_LIBRARY;
}

export function savePedal(pedal: Pedal) {
  ensureLoaded();
  publish((library) => withPedal(library, pedal));
}

export function addPedalToConnector(connectorId: number, pedalId: string) {
  ensureLoaded();
  publish((library) => withAddedPedal(library, connectorId, pedalId));
}

export function removePedalFromConnector(connectorId: number, index: number) {
  ensureLoaded();
  publish((library) => withRemovedPedal(library, connectorId, index));
}

export function withStereoLink(library: PedalLibrary, left: number, right: number, keep: "left" | "right"): PedalLibrary {
  const pair = stereoPairFor(left);
  if (!pair || pair.right !== right || !canLinkStereo(left)) return library;
  const source = keep === "right" ? right : left;
  const kept = library.assignments[String(source)] ?? [];
  const assignments = { ...library.assignments };
  delete assignments[String(right)];
  if (kept.length > 0) assignments[String(left)] = [...kept];
  else delete assignments[String(left)];
  const links = library.links.filter((link) => link.left !== left && link.right !== right);
  return { ...library, assignments, links: [...links, { left, right }] };
}

export function withoutStereoLink(library: PedalLibrary, connectorId: number): PedalLibrary {
  const link = library.links.find((item) => item.left === connectorId || item.right === connectorId);
  if (!link) return library;
  const assignments = { ...library.assignments };
  delete assignments[String(link.right)];
  return { ...library, assignments, links: library.links.filter((item) => item.left !== link.left) };
}

export function linkConnectors(left: number, right: number, keep: "left" | "right") {
  ensureLoaded();
  publish((library) => withStereoLink(library, left, right, keep));
}

export function unlinkConnectors(connectorId: number) {
  ensureLoaded();
  publish((library) => withoutStereoLink(library, connectorId));
}

export function chainChoiceFor(library: PedalLibrary, left: number, right: number) {
  return stereoChainChoice(library.assignments[String(left)] ?? [], library.assignments[String(right)] ?? []);
}
