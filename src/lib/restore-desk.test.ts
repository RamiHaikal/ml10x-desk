import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readBoardLayout } from "./board-layout-store.ts";
import { getHiddenConnectionNames } from "./connection-names.ts";
import { getPedalSnapshot } from "./pedal-library.ts";
import { applyRestoredDesk } from "./restore-desk.ts";
import { getSynthThemeSnapshot } from "./synth-theme.ts";
import { installDocument, installFetch, installWindow, jsonResponse, memoryStorage } from "./testing/fake-dom.ts";
import type { DeskBackupSection } from "./desk-backup.ts";

describe("apply restored desk", () => {
  it("updates the open desk and does not reload the page", async () => {
    const storage = memoryStorage({
      "ml10x-desk.connection-layout.v3.0.1": JSON.stringify({
        positions: { 4: { x: 1, y: 1 } },
        benched: [],
        revision: 9,
      }),
    });
    const restoreWindow = installWindow(storage);
    const document = installDocument();
    let reloaded = false;
    const windowRecord = globalThis.window as Window & { location?: { reload: () => void } };
    windowRecord.location = {
      reload: () => {
        reloaded = true;
      },
    };
    const desk: DeskBackupSection = {
      library: {
        pedals: [{ id: "delay", brand: "Strymon", name: "Timeline", image: "timeline.png" }],
        assignments: { "4": ["delay"] },
        links: [],
      },
      layouts: [
        {
          bank: 0,
          preset: 3,
          layout: { positions: { 4: { x: 30, y: 40 } }, benched: [8], revision: 2 },
        },
      ],
      revisions: [],
      preferences: { synthTheme: "neon", hiddenConnectorNames: [2] },
    };
    const stub = installFetch(() => jsonResponse({ ok: true }));
    try {
      const applied = await applyRestoredDesk(desk);
      assert.equal(applied, true);
      assert.equal(reloaded, false);
      assert.equal(getPedalSnapshot().pedals[0]?.name, "Timeline");
      assert.equal(readBoardLayout(0, 1).revision, 0);
      assert.deepEqual(readBoardLayout(0, 3), desk.layouts[0]?.layout);
      assert.deepEqual(getHiddenConnectionNames(), [2]);
      assert.equal(getSynthThemeSnapshot(), "neon");
      assert.equal(stub.calls[0]?.init?.method, "PUT");
    } finally {
      stub.restore();
      document.restore();
      restoreWindow();
    }
  });
});
