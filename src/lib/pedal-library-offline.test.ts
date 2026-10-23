import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as lib from "./pedal-library.ts";
import { installFetch, installWindow, memoryStorage } from "./testing/fake-dom.ts";

const pedal = { id: "p1", brand: "Boss", name: "DS-1", image: "/generics/output-jack.jpg" };

describe("pedal library offline", () => {
  it("falls back to the browser copy when the API cannot be reached", async () => {
    const storage = memoryStorage({
      "ml10x-desk.pedals": JSON.stringify({ pedals: [pedal], assignments: {}, links: [] }),
    });
    const restore = installWindow(storage);
    const stub = installFetch(() => {
      throw new Error("offline");
    });
    try {
      await lib.hydratePedalLibrary();
      assert.equal(lib.getPedalSnapshot().pedals.length, 1);
      assert.equal(stub.calls.length, 1);
    } finally {
      stub.restore();
      restore();
    }
  });
});
