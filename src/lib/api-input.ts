/**
 * Request parsing for the API routes. Kept out of the route files so the rules
 * can be tested without a Next request context; the routes only map a `null`
 * result to a 400 and shape the response.
 */

import { boardLayoutFromUnknown, isLayoutIndex, type BoardLayout } from "./board-layout.ts";
import { cleanPresetName, type Connection } from "./ml10x-memory.ts";
import { connectionsFromUnknown } from "./preset-revision.ts";

export type LayoutRequest = {
  bank: number;
  preset: number;
  layout: BoardLayout;
};

export function layoutRequest(body: unknown): LayoutRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as { bank?: unknown; preset?: unknown };
  if (typeof record.bank !== "number" || typeof record.preset !== "number") return null;
  if (!isLayoutIndex(record.bank) || !isLayoutIndex(record.preset)) return null;
  const layout = boardLayoutFromUnknown(body);
  if (!layout) return null;
  return { bank: record.bank, preset: record.preset, layout };
}

export type RevisionQuery = {
  bank: number;
  preset: number;
};

export function revisionQuery(search: URLSearchParams): RevisionQuery | null {
  const rawBank = search.get("bank");
  const rawPreset = search.get("preset");
  if (rawBank === null || rawPreset === null) return null;
  if (rawBank.trim() === "" || rawPreset.trim() === "") return null;
  const bank = Number(rawBank);
  const preset = Number(rawPreset);
  if (!isLayoutIndex(bank) || !isLayoutIndex(preset)) return null;
  return { bank, preset };
}

export type RevisionRequest = RevisionQuery & {
  name: string;
  connections: Connection[];
};

export function revisionRequest(body: unknown): RevisionRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as { bank?: unknown; preset?: unknown; name?: unknown; connections?: unknown };
  const connections = connectionsFromUnknown(record.connections);
  if (!connections) return null;
  if (typeof record.bank !== "number" || typeof record.preset !== "number") return null;
  if (!isLayoutIndex(record.bank) || !isLayoutIndex(record.preset)) return null;
  if (record.name !== undefined && typeof record.name !== "string") return null;
  return {
    bank: record.bank,
    preset: record.preset,
    name: cleanPresetName(record.name ?? ""),
    connections,
  };
}
