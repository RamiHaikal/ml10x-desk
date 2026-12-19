import {
  boardLayoutFromUnknown,
  boardLayoutsFromUnknown,
  chooseBoardLayout,
  type BoardLayout,
  type BoardPoint,
} from "./board-layout.ts";
import { forgetBoardHistories } from "./board-history.ts";

const EMPTY_LAYOUT: BoardLayout = { positions: {}, benched: null, revision: 0 };

const memory = new Map<string, BoardLayout>();
let syncing: Promise<void> | null = null;
let layoutEpoch = 0;
const layoutListeners = new Set<() => void>();

export function subscribeBoardLayouts(listener: () => void) {
  layoutListeners.add(listener);
  return () => layoutListeners.delete(listener);
}

export function boardLayoutEpoch() {
  return layoutEpoch;
}

function layoutsChanged() {
  layoutEpoch += 1;
  for (const listener of layoutListeners) listener();
}

function layoutId(bank: number, preset: number) {
  return `${bank}.${preset}`;
}

function storageKey(bank: number, preset: number) {
  return `ml10x-desk.connection-layout.v3.${bank}.${preset}`;
}

function legacyStorageKey(bank: number, preset: number) {
  return `ml10x-desk.connection-layout.v2.${bank}.${preset}`;
}

function readStorage(key: string): BoardLayout | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return boardLayoutFromUnknown(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readLocal(bank: number, preset: number): BoardLayout {
  if (typeof window === "undefined") return EMPTY_LAYOUT;
  return readStorage(storageKey(bank, preset)) ?? readStorage(legacyStorageKey(bank, preset)) ?? EMPTY_LAYOUT;
}

function writeLocal(bank: number, preset: number, layout: BoardLayout) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(bank, preset), JSON.stringify(layout));
    window.localStorage.removeItem(legacyStorageKey(bank, preset));
  } catch {
    // SQLite still receives the layout when the request can be sent.
  }
}

function readAllLocal() {
  if (typeof window === "undefined") return [];
  const found = new Map<string, { bank: number; preset: number; layout: BoardLayout }>();
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key) continue;
    const modern = /^ml10x-desk\.connection-layout\.v3\.(\d+)\.(\d+)$/.exec(key);
    const legacy = /^ml10x-desk\.connection-layout\.v2\.(\d+)\.(\d+)$/.exec(key);
    const match = modern ?? legacy;
    if (!match) continue;
    const bank = Number(match[1]);
    const preset = Number(match[2]);
    const id = layoutId(bank, preset);
    if (legacy && found.has(id)) continue;
    const layout = readStorage(key);
    if (!layout) continue;
    if (modern || !found.has(id)) found.set(id, { bank, preset, layout });
  }
  return [...found.values()];
}

function remembered(bank: number, preset: number) {
  return memory.get(layoutId(bank, preset)) ?? readLocal(bank, preset);
}

function adopt(bank: number, preset: number, layout: BoardLayout) {
  const current = memory.get(layoutId(bank, preset));
  if (current && current.revision > layout.revision) return;
  memory.set(layoutId(bank, preset), layout);
  writeLocal(bank, preset, layout);
}

async function putLayout(bank: number, preset: number, layout: BoardLayout) {
  const response = await fetch("/api/layouts", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bank, preset, ...layout }),
    keepalive: true,
  });
  if (!response.ok) throw new Error("Could not save the board layout.");
}

async function syncBoardLayouts() {
  let remote: { bank: number; preset: number; layout: BoardLayout }[] = [];
  try {
    const response = await fetch("/api/layouts");
    if (!response.ok) return;
    remote = boardLayoutsFromUnknown(await response.json());
  } catch {
    return;
  }
  const seen = new Set<string>();
  for (const row of remote) {
    const id = layoutId(row.bank, row.preset);
    seen.add(id);
    const chosen = chooseBoardLayout(remembered(row.bank, row.preset), row.layout);
    if (chosen !== row.layout) {
      adopt(row.bank, row.preset, chosen);
      void putLayout(row.bank, row.preset, chosen).catch(() => {});
      continue;
    }
    adopt(row.bank, row.preset, row.layout);
  }
  for (const row of readAllLocal()) {
    if (seen.has(layoutId(row.bank, row.preset))) continue;
    const revision = Math.max(row.layout.revision, remembered(row.bank, row.preset).revision, 1);
    const layout = { ...row.layout, revision };
    adopt(row.bank, row.preset, layout);
    void putLayout(row.bank, row.preset, layout).catch(() => {});
  }
}

/** The layout the board can draw immediately. SQLite is copied in by `ensureBoardLayouts`. */
export function readBoardLayout(bank: number, preset: number) {
  return remembered(bank, preset);
}

export function saveBoardLayout(
  bank: number,
  preset: number,
  positions: Record<number, BoardPoint>,
  benched: readonly number[],
) {
  const layout: BoardLayout = {
    positions,
    benched: [...benched],
    revision: remembered(bank, preset).revision + 1,
  };
  memory.set(layoutId(bank, preset), layout);
  writeLocal(bank, preset, layout);
  void putLayout(bank, preset, layout).catch(() => {});
}

/** Drop the browser copies so a restored database is the one the board draws. */
export function clearBoardLayoutStorage() {
  memory.clear();
  if (typeof window === "undefined") return;
  const keys: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key) continue;
    if (key.startsWith("ml10x-desk.connection-layout.v3.") || key.startsWith("ml10x-desk.connection-layout.v2.")) {
      keys.push(key);
    }
  }
  for (const key of keys) window.localStorage.removeItem(key);
}

/** Replace the cached arrangements with a restored backup and tell the open board. */
export function installRestoredLayouts(layouts: readonly { bank: number; preset: number; layout: BoardLayout }[]) {
  clearBoardLayoutStorage();
  forgetBoardHistories();
  for (const row of layouts) adopt(row.bank, row.preset, row.layout);
  layoutsChanged();
}

/** Pull every saved arrangement from SQLite and upload any browser-only copy. */
export function ensureBoardLayouts() {
  if (typeof window === "undefined") return Promise.resolve();
  syncing ??= syncBoardLayouts();
  return syncing;
}
