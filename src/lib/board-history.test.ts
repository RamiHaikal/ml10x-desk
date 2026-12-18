import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createBoardHistory,
  pushBoardEdit,
  sameBoardSnapshot,
  type BoardSnapshot,
} from "./board-history.ts";

function snapshot(id: number, extras?: Partial<BoardSnapshot>): BoardSnapshot {
  return {
    connections: [{ from: 0, to: id, engaged: true }],
    positions: { 0: { x: id, y: 8 } },
    benched: [],
    ...extras,
  };
}

describe("board history", () => {
  it("starts at the saved snapshot and ignores an identical edit", () => {
    const saved = snapshot(1);
    const history = createBoardHistory(saved);
    assert.equal(history.index, 0);
    assert.equal(pushBoardEdit(history, snapshot(1)), history);
  });

  it("undo stops at the opened snapshot and redo stops at the newest edit", () => {
    let history = createBoardHistory(snapshot(1));
    history = pushBoardEdit(history, snapshot(2));
    history = pushBoardEdit(history, snapshot(3));
    assert.equal(history.index, 2);
    history = { ...history, index: 0 };
    assert.equal(history.entries[history.index].connections[0].to, 1);
    history = { ...history, index: history.entries.length - 1 };
    assert.equal(history.entries[history.index].connections[0].to, 3);
  });

  it("drops the redo branch when a new edit is made", () => {
    let history = createBoardHistory(snapshot(1));
    history = pushBoardEdit(history, snapshot(2));
    history = pushBoardEdit(history, snapshot(3));
    history = { ...history, index: 1 };
    history = pushBoardEdit(history, snapshot(4));
    assert.deepEqual(
      history.entries.map((entry) => entry.connections[0].to),
      [1, 2, 4],
    );
    assert.equal(history.index, 2);
  });

  it("treats engaged state, sum slot, card position, and bench membership as edits", () => {
    const saved = snapshot(2);
    assert.equal(
      sameBoardSnapshot(saved, snapshot(2, { connections: [{ from: 0, to: 2, engaged: false }] })),
      false,
    );
    assert.equal(
      sameBoardSnapshot(saved, snapshot(2, { connections: [{ from: 0, to: 2, engaged: true, sumSlot: 1 }] })),
      false,
    );
    assert.equal(sameBoardSnapshot(saved, snapshot(2, { positions: { 0: { x: 40, y: 8 } } })), false);
    assert.equal(sameBoardSnapshot(saved, snapshot(2, { benched: [4] })), false);
  });

  it("keeps earlier edits when later ones are still on the stack", () => {
    let history = createBoardHistory(snapshot(1));
    history = pushBoardEdit(history, snapshot(2));
    history = pushBoardEdit(history, snapshot(3));
    history = { ...history, index: 1 };
    assert.equal(history.entries[0].connections[0].to, 1);
    assert.equal(history.entries[history.index].connections[0].to, 2);
    history = { ...history, index: history.entries.length - 1 };
    assert.equal(history.entries[history.index].connections[0].to, 3);
  });
});

describe("bypass in board history", () => {
  const board = (bypass?: number) => ({ connections: [], positions: {}, benched: [], bypass });

  it("records a bypass change and keeps it through a wiring edit", () => {
    const start = createBoardHistory(board(0));
    const bypassed = pushBoardEdit(start, board(0x200));
    assert.equal(bypassed.index, 1);
    const wired = pushBoardEdit(bypassed, {
      connections: [{ from: 0, to: 9, engaged: true }],
      positions: {},
      benched: [],
    });
    assert.deepEqual(wired.entries.map((entry) => entry.bypass), [0, 0x200, 0x200]);
  });
});
