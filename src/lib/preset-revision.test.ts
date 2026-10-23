import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectionsFromUnknown, presetRevisionsFromUnknown } from "./preset-revision.ts";

describe("preset revisions", () => {
  it("accepts an empty wiring and a trail sum connection", () => {
    assert.deepEqual(connectionsFromUnknown([]), []);
    assert.deepEqual(connectionsFromUnknown([{ from: 0, to: 2, engaged: false, sumSlot: 1 }]), [
      { from: 0, to: 2, engaged: false, sumSlot: 1 },
    ]);
  });

  it("rejects a jack, a sum slot, or a list the pedal cannot store", () => {
    assert.equal(connectionsFromUnknown([{ from: 14, to: 2, engaged: true }]), null);
    assert.equal(connectionsFromUnknown([{ from: 0, to: 2, engaged: true, sumSlot: 2 }]), null);
    assert.equal(connectionsFromUnknown(Array.from({ length: 49 }, () => ({ from: 0, to: 4, engaged: true }))), null);
    assert.equal(connectionsFromUnknown({ from: 0, to: 4, engaged: true }), null);
  });

  it("reads a revision list and rejects a row that is not a wiring", () => {
    assert.deepEqual(
      presetRevisionsFromUnknown({
        revisions: [{ id: 3, savedAt: 10, name: "Lead", connections: [{ from: 1, to: 4, engaged: true }] }],
      }),
      [{ id: 3, savedAt: 10, name: "Lead", connections: [{ from: 1, to: 4, engaged: true }] }],
    );
    assert.equal(presetRevisionsFromUnknown({ revisions: [{ id: 3, savedAt: 10, connections: [{}] }] }), null);
    assert.equal(presetRevisionsFromUnknown([]), null);
  });
});
