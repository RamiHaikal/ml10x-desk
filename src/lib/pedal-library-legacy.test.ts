import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as lib from "./pedal-library.ts";
import { installFetch, installWindow, jsonResponse, memoryStorage } from "./testing/fake-dom.ts";

const pedal = { id: "p1", brand: "Boss", name: "DS-1", image: "/generics/output-jack.jpg" };
const empty = { pedals: [], assignments: {}, links: [] };

describe("pedal library legacy migration", () => {
  it("copies a browser-only library into the database and clears the old key", async () => {
    const storage = memoryStorage({
      "ml10x-desk.pedals": JSON.stringify({ pedals: [pedal], assignments: { 2: ["p1"] }, links: [] }),
    });
    const restore = installWindow(storage);
    const stub = installFetch((call) => (call.init ? jsonResponse({}) : jsonResponse(empty)));
    try {
      await lib.hydratePedalLibrary();
      assert.equal(lib.getPedalSnapshot().pedals.length, 1);
      assert.equal(lib.pedalsOnConnector(lib.getPedalSnapshot(), 2).length, 1);
      assert.equal(storage.getItem("ml10x-desk.pedals"), null);
      assert.ok(stub.calls.some((call) => call.init?.method === "PUT"));
    } finally {
      stub.restore();
      restore();
    }
  });
});
