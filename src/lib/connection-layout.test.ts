import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONNECTION_CARD_PITCH,
  CONNECTION_COLUMN_PITCH,
  CONNECTION_NODE_GAP_Y,
  connectionArrow,
  connectionArrowEnds,
  connectionLayers,
  alignedCardTops,
  layoutBoard,
  layoutConnectionNodes,
  unusedTipGroups,
} from "./connection-layout.ts";

describe("connection layout", () => {
  it("places a chain in columns from the source to the destination", () => {
    const layers = connectionLayers([
      { from: 0, to: 4 },
      { from: 4, to: 5 },
      { from: 5, to: 2 },
    ]);
    assert.deepEqual(layers, [[0], [4], [5], [2]]);
    const positions = layoutConnectionNodes([
      { from: 0, to: 4 },
      { from: 4, to: 5 },
      { from: 5, to: 2 },
    ]);
    assert.ok(positions[0].x < positions[4].x);
    assert.ok(positions[4].x < positions[5].x);
    assert.ok(positions[5].x < positions[2].x);
  });

  it("puts a split on the same column", () => {
    const layers = connectionLayers([
      { from: 4, to: 5 },
      { from: 4, to: 10 },
    ]);
    assert.deepEqual(layers, [[4], [5, 10]]);
  });

  it("keeps Input first and Output last when a short path shares a column", () => {
    const layers = connectionLayers([
      { from: 0, to: 4 },
      { from: 4, to: 5 },
      { from: 4, to: 2 },
    ]);
    assert.deepEqual(layers, [[0], [4], [5], [2]]);
    assert.ok(layers[0].every((group) => group === 0 || group === 1));
    assert.ok(layers[layers.length - 1].every((group) => group === 2 || group === 3));
  });

  it("stacks a tip feed above a ring feed in the next column", () => {
    // A tip → C tip, A ring → B tip: B is earlier in board order, but tip feed wins.
    const layers = connectionLayers([
      { from: 4, to: 6 },
      { from: 9, to: 5 },
    ]);
    assert.deepEqual(layers, [[4, 9], [6, 5]]);
    assert.ok(layoutConnectionNodes([
      { from: 4, to: 6 },
      { from: 9, to: 5 },
    ])[6].y < layoutConnectionNodes([
      { from: 4, to: 6 },
      { from: 9, to: 5 },
    ])[5].y);
  });

  it("stacks Output jacks by which side feeds them, not tip-before-ring", () => {
    const layers = connectionLayers([
      { from: 4, to: 3 },
      { from: 9, to: 2 },
    ]);
    assert.deepEqual(layers, [[4, 9], [3, 2]]);
  });

  it("keeps a loop without repeating the search", () => {
    const layers = connectionLayers([
      { from: 4, to: 5 },
      { from: 5, to: 4 },
    ]);
    assert.deepEqual(layers, [[4, 5]]);
  });

  it("leaves loops that are not in the chain off the board", () => {
    const nodes = [
      { tipGroup: 0, ringGroup: null },
      { tipGroup: 4, ringGroup: null },
      { tipGroup: 5, ringGroup: null },
      { tipGroup: 1, ringGroup: null },
    ];
    const positions = layoutBoard([{ from: 0, to: 4 }], nodes);
    assert.ok(positions[0].x < positions[4].x);
    assert.equal(positions[5], undefined);
    assert.equal(positions[1], undefined);
    assert.deepEqual(unusedTipGroups([{ from: 0, to: 4 }], nodes), [1, 5]);
  });

  it("keeps a stereo loop on its connected side", () => {
    const positions = layoutBoard([{ from: 0, to: 9 }], [
      { tipGroup: 0, ringGroup: null },
      { tipGroup: 4, ringGroup: 9 },
    ]);
    assert.ok(positions[0].x < positions[4].x);
    assert.equal(positions[0].y, positions[4].y);
  });

  it("keeps a simple chain on one horizontal rail", () => {
    const positions = layoutBoard(
      [
        { from: 0, to: 4 },
        { from: 4, to: 5 },
        { from: 4, to: 10 },
        { from: 5, to: 2 },
        { from: 10, to: 2 },
      ],
      [
        { tipGroup: 0, ringGroup: null },
        { tipGroup: 4, ringGroup: null },
        { tipGroup: 5, ringGroup: 10 },
        { tipGroup: 2, ringGroup: null },
      ],
    );
    assert.equal(positions[0].y, 16);
    assert.equal(positions[4].y, 16);
    assert.equal(positions[5].y, 16);
    assert.equal(positions[2].y, 16);
    assert.equal(positions[4].x - positions[0].x, CONNECTION_COLUMN_PITCH);
    assert.equal(positions[5].x - positions[4].x, CONNECTION_COLUMN_PITCH);
  });

  it("stacks tip-fed cards above ring-fed cards in the same column", () => {
    const positions = layoutBoard(
      [
        { from: 0, to: 4 },
        { from: 0, to: 9 },
        { from: 4, to: 5 },
        { from: 9, to: 6 },
      ],
      [
        { tipGroup: 0, ringGroup: null },
        { tipGroup: 4, ringGroup: 9 },
        { tipGroup: 5, ringGroup: null },
        { tipGroup: 6, ringGroup: null },
      ],
    );
    assert.ok(positions[0].x < positions[4].x);
    assert.ok(positions[4].x < positions[5].x);
    assert.equal(positions[5].x, positions[6].x);
    assert.ok(positions[5].y < positions[6].y);
    assert.equal(positions[6].y - positions[5].y, CONNECTION_CARD_PITCH + CONNECTION_NODE_GAP_Y);
  });

  it("puts every signal port on one rail, shifting taller cards up", () => {
    const tops = alignedCardTops({ 0: 40, 4: 70, 5: 110 });
    assert.equal(tops[0] + 40, tops[4] + 70);
    assert.equal(tops[4] + 70, tops[5] + 110);
    assert.equal(Math.min(tops[0], tops[4], tops[5]), 16);
    assert.ok(tops[5] < tops[4]);
    assert.ok(tops[4] < tops[0]);
  });

  it("draws a curve from the source point to the destination point", () => {
    const path = connectionArrow({ x: 10, y: 20 }, { x: 80, y: 40 });
    assert.match(path, /^M 10 20 C /);
    assert.match(path, /80 40$/);
  });

  it("insets arrow ends on the horizontal approach, not the steep chord", () => {
    const ends = connectionArrowEnds({ x: 10, y: 200 }, { x: 100, y: 20 });
    assert.equal(ends.start.y, 200);
    assert.equal(ends.end.y, 20);
    assert.ok(ends.start.x > 10);
    assert.ok(ends.end.x < 100);
    assert.equal(ends.start.y, 200);
  });
});
