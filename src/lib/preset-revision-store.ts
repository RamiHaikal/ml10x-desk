import { presetRevisionsFromUnknown, type PresetRevision } from "@/lib/preset-revision";
import type { Connection } from "@/lib/ml10x-memory";

/** Earlier saves for one preset. `null` means the desk could not read them. */
export async function loadPresetRevisions(bank: number, preset: number): Promise<PresetRevision[] | null> {
  try {
    const response = await fetch(`/api/revisions?bank=${bank}&preset=${preset}`, { cache: "no-store" });
    if (!response.ok) return null;
    return presetRevisionsFromUnknown(await response.json());
  } catch {
    return null;
  }
}

/** Remember the wiring a Save just replaced. Returns false when the write did not land. */
export async function archivePresetRevision(
  bank: number,
  preset: number,
  connections: readonly Connection[],
  name: string,
): Promise<boolean> {
  try {
    const response = await fetch("/api/revisions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bank, preset, name, connections }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
