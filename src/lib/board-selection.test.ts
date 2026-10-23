import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupsInside, movedSelection, selectionRect } from "./board-selection.ts";

describe("board selection", () => {
  it("selects every pedal the drag rectangle touches", () => {
    const rect = selectionRect({ x: 40, y: 30 }, { x: 10, y: 80 });
    assert.deepEqual(rect, { x: 10, y: 30, width: 30, height: 50 });
    const boxes = [
      { id: 4, x: 0, y: 0, width: 20, height: 20 },
      { id: 5, x: 20, y: 40, width: 30, height: 30 },
      { id: 6, x: 80, y: 40, width: 30, height: 30 },
    ];
    assert.deepEqual(groupsInside(rect, boxes), [5]);
  });

  it("moves the selected pedals by the same distance", () => {
    const moved = movedSelection({ 4: { x: 10, y: 20 }, 5: { x: 40, y: 20 } }, 4, { x: 25, y: 50 });
    assert.deepEqual(moved[4], { x: 25, y: 50 });
    assert.deepEqual(moved[5], { x: 55, y: 50 });
  });

  it("keeps the whole selection inside the grid", () => {
    const moved = movedSelection({ 4: { x: 10, y: 20 }, 5: { x: 30, y: 12 } }, 5, { x: 0, y: 0 });
    assert.equal(moved[4].x, 8);
    assert.equal(moved[5].y, 8);
    assert.equal(moved[5].x - moved[4].x, 20);
  });
});
