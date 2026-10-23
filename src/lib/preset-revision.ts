import type { Connection } from "@/lib/ml10x-memory";

/** How many replaced wirings to keep for one bank and preset. */
export const PRESET_REVISION_LIMIT = 20;

const MAX_CONNECTIONS = 48;

export type PresetRevision = {
  id: number;
  savedAt: number;
  name: string;
  connections: Connection[];
};

function jack(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 13;
}

/** A connection list the desk can store. An empty list is a preset with no wires. */
export function connectionsFromUnknown(value: unknown): Connection[] | null {
  if (!Array.isArray(value) || value.length > MAX_CONNECTIONS) return null;
  const connections: Connection[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as { from?: unknown; to?: unknown; engaged?: unknown; sumSlot?: unknown };
    if (!jack(record.from) || !jack(record.to) || typeof record.engaged !== "boolean") return null;
    const next: Connection = { from: record.from, to: record.to, engaged: record.engaged };
    if (record.sumSlot !== undefined) {
      if (record.sumSlot !== 0 && record.sumSlot !== 1) return null;
      next.sumSlot = record.sumSlot;
    }
    connections.push(next);
  }
  return connections;
}

export function presetRevisionsFromUnknown(value: unknown): PresetRevision[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { revisions?: unknown };
  if (!Array.isArray(record.revisions)) return null;
  const revisions: PresetRevision[] = [];
  for (const item of record.revisions) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as { id?: unknown; savedAt?: unknown; name?: unknown; connections?: unknown };
    if (typeof row.id !== "number" || !Number.isInteger(row.id) || row.id < 1) return null;
    if (typeof row.savedAt !== "number" || !Number.isInteger(row.savedAt) || row.savedAt < 0) return null;
    if (row.name !== undefined && typeof row.name !== "string") return null;
    const connections = connectionsFromUnknown(row.connections);
    if (!connections) return null;
    revisions.push({ id: row.id, savedAt: row.savedAt, name: row.name ?? "", connections });
  }
  return revisions;
}
