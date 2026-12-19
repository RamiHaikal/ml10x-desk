import type { Connection } from "./ml10x-memory.ts";

/**
 * Preset edits that have not been written to the pedal. They outlive switching
 * presets and losing the connection, and end with a Save, a Discard, or the
 * window closing. Kept per pedal, so one unit's edits never land on another.
 */
export type PresetDraft = {
  uuid: string;
  bank: number;
  preset: number;
  name: string;
  connections: Connection[];
  bypass: number;
};

type Slot = Pick<PresetDraft, "uuid" | "bank" | "preset">;

const drafts = new Map<string, PresetDraft>();
const listeners = new Set<() => void>();
const NONE: readonly PresetDraft[] = [];
let snapshot: readonly PresetDraft[] = NONE;

function slotKey(slot: Slot) {
  return `${slot.uuid}:${slot.bank}.${slot.preset}`;
}

function changed() {
  snapshot = [...drafts.values()].sort((left, right) => left.bank - right.bank || left.preset - right.preset);
  for (const listener of listeners) listener();
}

export function keepPresetDraft(draft: PresetDraft) {
  drafts.set(slotKey(draft), { ...draft, connections: draft.connections.map((connection) => ({ ...connection })) });
  changed();
}

export function dropPresetDraft(slot: Slot) {
  if (drafts.delete(slotKey(slot))) changed();
}

export function readPresetDraft(slot: Slot) {
  return drafts.get(slotKey(slot));
}

export function getPresetDrafts() {
  return snapshot;
}

export function getPresetDraftsServer() {
  return NONE;
}

export function subscribePresetDrafts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
