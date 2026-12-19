import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as lib from "./pedal-library.ts";
import { installFetch, installWindow, jsonResponse, memoryStorage } from "./testing/fake-dom.ts";

const pedal = { id: "p1", brand: "Boss", name: "DS-1", image: "/generics/output-jack.jpg" };

describe("pedal library store", () => {
  it("hydrates from the API and starts clean", async () => {
    const restore = installWindow(memoryStorage());
    const stub = installFetch(() => jsonResponse({ pedals: [pedal], assignments: { 0: ["p1"] }, links: [] }));
    try {
      await lib.hydratePedalLibrary();
      assert.equal(lib.getPedalSnapshot().pedals.length, 1);
      assert.equal(lib.isPedalLibraryDirty(), false);
      assert.equal(lib.pedalsOnConnector(lib.getPedalSnapshot(), 0).length, 1);
    } finally {
      stub.restore();
      restore();
    }
  });

  it("marks an edit dirty, flushes it, and clears the flag", async () => {
    const stub = installFetch(() => jsonResponse({}));
    try {
      lib.savePedal({ id: "p2", brand: "EHX", name: "Big Muff", image: "/generics/electric-guitar.jpg" });
      assert.equal(lib.isPedalLibraryDirty(), true);
      await lib.flushPedalLibrary();
      assert.equal(lib.isPedalLibraryDirty(), false);
      const body = JSON.parse(String(stub.calls.at(-1)?.init?.body)) as { pedals: Array<{ id: string }> };
      assert.ok(body.pedals.some((item) => item.id === "p2"));
    } finally {
      stub.restore();
    }
  });

  it("keeps the dirty flag when the flush is rejected", async () => {
    const stub = installFetch(() => jsonResponse({}, 500));
    try {
      lib.savePedal({ id: "p3", brand: "", name: "Chorus", image: "/generics/output-jack.jpg" });
      await assert.rejects(lib.flushPedalLibrary());
      assert.equal(lib.isPedalLibraryDirty(), true);
    } finally {
      stub.restore();
    }
  });

  it("reverts unsaved edits to the stored copy and clears the flag", async () => {
    const stub = installFetch(() => jsonResponse({ pedals: [pedal], assignments: {}, links: [] }));
    try {
      lib.linkConnectors(2, 3, "left");
      assert.equal(lib.isPedalLibraryDirty(), true);
      await lib.revertPedalLibrary();
      assert.equal(lib.isPedalLibraryDirty(), false);
      assert.deepEqual(lib.getPedalSnapshot().links, []);
    } finally {
      stub.restore();
    }
  });

  it("keeps unsaved edits when the revert cannot reach the database", async () => {
    const stub = installFetch(() => jsonResponse({}, 500));
    try {
      lib.linkConnectors(2, 3, "left");
      await assert.rejects(lib.revertPedalLibrary());
      assert.equal(lib.isPedalLibraryDirty(), true);
      lib.unlinkConnectors(2);
    } finally {
      stub.restore();
    }
  });

  it("adds, links, unlinks, and removes a pedal on a connector", () => {
    lib.addPedalToConnector(5, "p1");
    assert.equal(lib.pedalsOnConnector(lib.getPedalSnapshot(), 5).length, 1);

    lib.linkConnectors(0, 1, "left");
    const linked = lib.getPedalSnapshot();
    assert.deepEqual(linked.links, [{ left: 0, right: 1 }]);
    assert.equal(lib.chainChoiceFor(linked, 0, 1), "left");

    lib.unlinkConnectors(0);
    assert.equal(lib.getPedalSnapshot().links.length, 0);

    lib.removePedalFromConnector(5, 0);
    assert.equal(lib.pedalsOnConnector(lib.getPedalSnapshot(), 5).length, 0);
  });

  it("searches pedals only once the query is useful", () => {
    lib.savePedal(pedal);
    const pedals = lib.getPedalSnapshot().pedals;
    assert.deepEqual(lib.searchPedals(pedals, "d"), []);
    assert.equal(lib.searchPedals(pedals, "ds").length, 1);
    assert.equal(lib.pedalLabel(pedal), "Boss DS-1");
  });

  it("saves edits as they are made once autosave is on, and says when it could not", async () => {
    let ok = false;
    const stub = installFetch(() => jsonResponse({}, ok ? 200 : 500));
    try {
      lib.startPedalAutosave();
      lib.savePedal({ id: "auto-1", brand: "", name: "One", image: "/generics/output-jack.jpg" });
      assert.equal(await lib.savePedalLibrary(), false);
      assert.equal(lib.pedalLibrarySaveFailed(), true);
      assert.equal(lib.isPedalLibraryDirty(), true);
      ok = true;
      assert.equal(await lib.retryPedalLibrary(), true);
      assert.equal(lib.pedalLibrarySaveFailed(), false);
      assert.equal(lib.isPedalLibraryDirty(), false);
      lib.savePedal({ id: "auto-2", brand: "", name: "Two", image: "/generics/output-jack.jpg" });
      lib.savePedal({ id: "auto-3", brand: "", name: "Three", image: "/generics/output-jack.jpg" });
      assert.equal(await lib.savePedalLibrary(), true);
      const body = JSON.parse(String(stub.calls.at(-1)?.init?.body)) as { pedals: Array<{ id: string }> };
      assert.ok(body.pedals.some((item) => item.id === "auto-3"));
    } finally {
      stub.restore();
    }
  });
});
