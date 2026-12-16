import { installRestoredLayouts } from "./board-layout-store.ts";
import { layoutRecord, type DeskBackupSection } from "./desk-backup.ts";
import { replaceHiddenConnectionNames } from "./connection-names.ts";
import { replacePedalLibrary } from "./pedal-library.ts";
import { applySynthTheme } from "./synth-theme.ts";

/**
 * Write the desk section and apply it to the open page. The MIDI session stays up;
 * a page reload would drop it.
 */
export async function applyRestoredDesk(desk: DeskBackupSection): Promise<boolean> {
  const response = await fetch("/api/backup", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      library: desk.library,
      layouts: desk.layouts.map(layoutRecord),
      revisions: desk.revisions,
    }),
  });
  if (!response.ok) return false;
  replacePedalLibrary(desk.library);
  if (desk.preferences.synthTheme) applySynthTheme(desk.preferences.synthTheme);
  replaceHiddenConnectionNames(desk.preferences.hiddenConnectorNames);
  installRestoredLayouts(desk.layouts);
  return true;
}
