import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { boardLayoutFromUnknown, boardLayoutsFromUnknown, chooseBoardLayout } from "./board-layout.ts";

describe("board layout", () => {
  it("reads a position map from the older storage shape", () => {
    const layout = boardLayoutFromUnknown({ "4": { x: 12, y: 40 }, "2": { x: -5, y: 8 } });
    assert.deepEqual(layout, {
      positions: { 4: { x: 12, y: 40 }, 2: { x: 0, y: 8 } },
      benched: null,
      revision: 0,
    });
  });

  it("keeps an explicit empty bench list", () => {
    const layout = boardLayoutFromUnknown({ positions: {}, benched: [], revision: 3 });
    assert.deepEqual(layout, { positions: {}, benched: [], revision: 3 });
  });

  it("rejects a bench list that is not jack ids", () => {
    assert.equal(boardLayoutFromUnknown({ positions: {}, benched: ["a"] }), null);
  });

  it("reads a list of stored preset layouts", () => {
    const rows = boardLayoutsFromUnknown([
      { bank: 1, preset: 4, positions: { 0: { x: 16, y: 16 } }, benched: [9], revision: 2 },
      { bank: -1, preset: 0, positions: {}, benched: [], revision: 1 },
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.bank, 1);
    assert.equal(rows[0]?.layout.revision, 2);
    assert.deepEqual(rows[0]?.layout.benched, [9]);
  });

  it("keeps a newer saved copy", () => {
    const local = { positions: { 4: { x: 20, y: 20 } }, benched: [1], revision: 4 };
    const remote = { positions: { 4: { x: 16, y: 16 } }, benched: [1], revision: 3 };
    assert.equal(chooseBoardLayout(local, remote), local);
  });

  it("keeps an older browser copy that was never revisioned when its positions differ", () => {
    const local = { positions: { 4: { x: 80, y: 40 } }, benched: [1], revision: 0 };
    const remote = { positions: { 4: { x: 16, y: 16 } }, benched: [9], revision: 1 };
    assert.deepEqual(chooseBoardLayout(local, remote), { ...local, revision: 2 });
  });

  it("uses the database copy when the browser has nothing saved for that preset", () => {
    const local = { positions: {}, benched: null, revision: 0 };
    const remote = { positions: { 0: { x: 16, y: 16 } }, benched: [1], revision: 1 };
    assert.equal(chooseBoardLayout(local, remote), remote);
  });
});
