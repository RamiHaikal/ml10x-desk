import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as store from "./board-layout-store.ts";
import { installFetch, installWindow, jsonResponse, memoryStorage } from "./testing/fake-dom.ts";

describe("board layout upload", () => {
  it("uploads a browser-only layout that the database does not have", async () => {
    const storage = memoryStorage({
      "ml10x-desk.connection-layout.v3.3.4": JSON.stringify({
        positions: { 1: { x: 2, y: 3 } },
        benched: null,
        revision: 0,
      }),
    });
    const restoreWindow = installWindow(storage);
    const stub = installFetch((call) => (call.init ? jsonResponse({}) : jsonResponse([])));
    try {
      await store.ensureBoardLayouts();
      const put = stub.calls.find((call) => call.init?.method === "PUT");
      assert.ok(put);
      const body = JSON.parse(String(put.init?.body)) as { revision: number; bank: number; preset: number };
      assert.equal(body.bank, 3);
      assert.equal(body.preset, 4);
      assert.equal(body.revision, 1);
      const stored = JSON.parse(storage.getItem("ml10x-desk.connection-layout.v3.3.4") ?? "null");
      assert.equal(stored.revision, 1);
      assert.equal(store.readBoardLayout(3, 4).revision, 1);
    } finally {
      stub.restore();
      restoreWindow();
    }
  });
});
