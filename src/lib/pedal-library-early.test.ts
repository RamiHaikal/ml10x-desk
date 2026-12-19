import assert from "node:assert/strict";
import { it } from "node:test";
import * as lib from "./pedal-library.ts";
import { installFetch, installWindow, jsonResponse, memoryStorage } from "./testing/fake-dom.ts";

const pedal = { id: "p1", brand: "Boss", name: "DS-1", image: "/generics/output-jack.jpg" };

it("adds edits made before the stored library arrives to it, instead of replacing it", async () => {
  const restore = installWindow(memoryStorage());
  const stub = installFetch(() => jsonResponse({ pedals: [pedal], assignments: { 0: ["p1"] }, links: [] }));
  try {
    lib.startPedalAutosave();
    const reading = lib.hydratePedalLibrary();
    lib.linkConnectors(2, 3, "left");
    await reading;
    assert.equal(await lib.savePedalLibrary(), true);
    const body = JSON.parse(String(stub.calls.at(-1)?.init?.body)) as lib.PedalLibrary;
    assert.equal(body.pedals.length, 1);
    assert.deepEqual(body.assignments, { 0: ["p1"] });
    assert.deepEqual(body.links, [{ left: 2, right: 3 }]);
    assert.equal(lib.pedalLibrarySaveFailed(), false);
  } finally {
    stub.restore();
    restore();
  }
});
