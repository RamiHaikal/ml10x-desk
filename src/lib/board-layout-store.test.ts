import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as store from "./board-layout-store.ts";
import { installFetch, installWindow, jsonResponse, memoryStorage } from "./testing/fake-dom.ts";

// One module instance, so V8 credits the coverage to the real file. The upload
// case needs a fresh `syncing` promise and lives in board-layout-upload.test.ts.

describe("board layout store", () => {
  it("does nothing without a window", async () => {
    await store.ensureBoardLayouts();
    assert.deepEqual(store.readBoardLayout(0, 0), { positions: {}, benched: null, revision: 0 });
  });

  it("writes a layout to localStorage and to the API", async () => {
    const storage = memoryStorage();
    const restoreWindow = installWindow(storage);
    const stub = installFetch(() => jsonResponse({}));
    try {
      store.saveBoardLayout(1, 2, { 0: { x: 10, y: 20 } }, [4]);
      const stored = JSON.parse(storage.getItem("ml10x-desk.connection-layout.v3.1.2") ?? "null");
      assert.deepEqual(stored, {
        positions: { 0: { x: 10, y: 20 } },
        benched: [4],
        revision: 1,
      });
      assert.equal(stub.calls[0]?.url, "/api/layouts");
      assert.equal(stub.calls[0]?.init?.method, "PUT");
      assert.equal(store.readBoardLayout(1, 2).revision, 1);
    } finally {
      stub.restore();
      restoreWindow();
    }
  });

  it("keeps the higher revision when SQLite has a newer one", async () => {
    const restoreWindow = installWindow(memoryStorage());
    const stub = installFetch((call) =>
      call.init
        ? jsonResponse({})
        : jsonResponse([
            { bank: 1, preset: 2, positions: { 0: { x: 9, y: 9 } }, benched: [4], revision: 5 },
          ]),
    );
    try {
      await store.ensureBoardLayouts();
      const layout = store.readBoardLayout(1, 2);
      assert.equal(layout.revision, 5);
      assert.deepEqual(layout.positions, { 0: { x: 9, y: 9 } });
      assert.deepEqual(layout.benched, [4]);
    } finally {
      stub.restore();
      restoreWindow();
    }
  });
});
