import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BOARD_HISTORY_LIMIT,
  createBoardHistory,
  endNameEdit,
  forgetBoardHistories,
  pushBoardEdit,
  pushNameEdit,
  recallBoardHistory,
  rememberBoardHistory,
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

describe("name edits", () => {
  const names = (history: { entries: BoardSnapshot[] }) => history.entries.map((entry) => entry.name);

  it("makes one step of a typed name, and none when it is typed back", () => {
    let history = createBoardHistory(snapshot(4, { name: "Lead" }));
    for (const name of ["Lea", "Le", "Les", "Less"]) history = pushNameEdit(history, name);
    assert.deepEqual(names(history), ["Lead", "Less"]);
    history = pushNameEdit(history, "Lead");
    assert.deepEqual(names(history), ["Lead"]);
    assert.equal(history.index, 0);
  });

  it("starts a new step after a wire edit or a Save, and wiring keeps the name", () => {
    let history = pushNameEdit(createBoardHistory(snapshot(4, { name: "A" })), "B");
    history = pushBoardEdit(history, snapshot(5));
    assert.equal(history.entries[2].name, "B");
    history = endNameEdit(pushNameEdit(history, "C"));
    history = pushNameEdit(history, "D");
    assert.deepEqual(names(history), ["A", "B", "B", "C", "D"]);
  });

  it("drops the redo branch when typing after Undo", () => {
    let history = pushNameEdit(createBoardHistory(snapshot(4, { name: "A" })), "B");
    history = pushNameEdit({ ...history, index: 0 }, "C");
    assert.deepEqual(names(history), ["A", "C"]);
  });
});

describe("history across presets", () => {
  it("comes back only while it still ends at what is on the board", () => {
    const history = pushBoardEdit(createBoardHistory(snapshot(4, { name: "A", bypass: 0 })), snapshot(5));
    rememberBoardHistory("a", history);
    const now = snapshot(5, { name: "A", bypass: 0 });
    assert.equal(recallBoardHistory("a", now)?.entries.length, 2);
    assert.equal(recallBoardHistory("b", now), undefined);
    assert.equal(recallBoardHistory("a", snapshot(6, { name: "A", bypass: 0 })), undefined);
    assert.equal(recallBoardHistory("a", { ...now, name: "Z" }), undefined);
    assert.equal(recallBoardHistory("a", { ...now, bypass: 16 }), undefined);
    forgetBoardHistories();
    assert.equal(recallBoardHistory("a", now), undefined);
  });

  it("keeps the newest steps when it is full", () => {
    let history = createBoardHistory(snapshot(0));
    for (let id = 1; id <= BOARD_HISTORY_LIMIT + 5; id += 1) history = pushBoardEdit(history, snapshot(id));
    assert.equal(history.entries.length, BOARD_HISTORY_LIMIT);
    assert.equal(history.index, BOARD_HISTORY_LIMIT - 1);
    assert.equal(history.entries[history.index].connections[0].to, BOARD_HISTORY_LIMIT + 5);
  });
});
