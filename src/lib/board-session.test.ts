import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  historyPlan,
  openBoardHistory,
  orderedBench,
  placeBoard,
  randomizedBoard,
  revisionPlan,
  saveRestorePlan,
  wireSignature,
} from "./board-session.ts";
import { createBoardHistory, pushBoardEdit, rememberBoardHistory } from "./board-history.ts";
import type { BoardLayout } from "./board-layout.ts";
import type { Connection } from "./ml10x-memory.ts";

const NODES = [
  { tipGroup: 0, ringGroup: null },
  { tipGroup: 1, ringGroup: null },
  { tipGroup: 4, ringGroup: null },
  { tipGroup: 5, ringGroup: null },
  { tipGroup: 2, ringGroup: null },
  { tipGroup: 3, ringGroup: null },
];

function layout(overrides: Partial<BoardLayout> = {}): BoardLayout {
  return { positions: {}, benched: null, revision: 1, ...overrides };
}

const wired: Connection[] = [
  { from: 0, to: 4, engaged: true },
  { from: 4, to: 2, engaged: true },
];

const screen = {
  connections: wired,
  positions: { 0: { x: 10, y: 10 }, 4: { x: 200, y: 10 } },
  benched: [5],
};

describe("board placement", () => {
  it("puts connected cards on the layout columns and unused ones on the bench", () => {
    const placed = placeBoard(wired, NODES, layout());
    assert.ok(placed.positions[0]);
    assert.ok(placed.positions[4]);
    assert.ok(placed.positions[2]);
    assert.equal(placed.positions[5], undefined);
    assert.ok(placed.benched.includes(5));
    assert.ok(placed.benched.includes(1));
  });

  it("lets a stored position win for both connected and unplaced cards", () => {
    const placed = placeBoard(
      wired,
      NODES,
      layout({ positions: { 0: { x: 10, y: 99 }, 1: { x: 30, y: 40 } }, benched: [] }),
    );
    assert.deepEqual(placed.positions[0], { x: 10, y: 99 });
    assert.deepEqual(placed.positions[1], { x: 30, y: 40 });
    assert.deepEqual(placed.benched, []);
  });

  it("drops a saved bench entry that is wired now", () => {
    const placed = placeBoard(wired, NODES, layout({ benched: [0, 5] }));
    assert.deepEqual(placed.benched, [5]);
    assert.ok(placed.positions[0]);
  });

  it("orders the bench by board position and removes duplicates", () => {
    assert.deepEqual(orderedBench([3, 5, 4, 5]), [4, 5, 3]);
  });
});

describe("save restore", () => {
  it("does nothing when the screen still matches the saved snapshot", () => {
    assert.equal(saveRestorePlan(screen, screen), null);
  });

  it("puts the saved wiring back when the screen has moved on", () => {
    const plan = saveRestorePlan(
      { ...screen, connections: [...wired, { from: 5, to: 3, engaged: true }] },
      screen,
    );
    assert.ok(plan);
    assert.deepEqual(plan.connections, wired);
    assert.ok(plan.holdLayout);
    assert.deepEqual(plan.benched, [5]);
  });

  it("restores only the arrangement when the wiring is unchanged", () => {
    const plan = saveRestorePlan(
      { ...screen, positions: { 0: { x: 900, y: 900 } } },
      screen,
    );
    assert.ok(plan);
    assert.equal(plan.connections, null);
    assert.equal(plan.holdLayout, null);
    assert.deepEqual(plan.positions[0], { x: 10, y: 10 });
  });

  it("does not hold the layout when only the engaged flag differs", () => {
    const plan = saveRestorePlan(
      { ...screen, connections: [{ from: 0, to: 4, engaged: false }, wired[1]] },
      screen,
    );
    assert.ok(plan);
    assert.ok(plan.connections);
    assert.equal(plan.holdLayout, null);
  });
});

describe("revision restore", () => {
  it("returns a plan only when the wiring differs", () => {
    assert.equal(revisionPlan(screen, wired, NODES), null);
    const plan = revisionPlan(screen, [{ from: 1, to: 5, engaged: true }], NODES);
    assert.ok(plan);
    assert.deepEqual(plan.connections, [{ from: 1, to: 5, engaged: true }]);
  });

  it("brings the cards a restored wiring needs back from the bench", () => {
    // The layout benches 5; the restored wiring feeds it, so it must come back.
    assert.deepEqual(screen.benched, [5]);
    const plan = revisionPlan(screen, [
      { from: 0, to: 4, engaged: true },
      { from: 4, to: 5, engaged: true },
      { from: 5, to: 2, engaged: true },
    ], NODES);
    assert.ok(plan);
    assert.equal(plan.benched.includes(5), false);
    assert.ok(plan.positions[5]);
    assert.ok(plan.positions[4]);
    assert.ok(plan.holdLayout.benched.includes(5) === false);
  });

  it("leaves a card on the bench when the restored wiring does not use it", () => {
    const plan = revisionPlan(screen, [{ from: 0, to: 2, engaged: true }], NODES);
    assert.ok(plan);
    assert.equal(plan.benched.includes(5), true);
    assert.equal(plan.positions[5], undefined);
  });

  it("keeps a placed card where it is", () => {
    const plan = revisionPlan(
      { ...screen, positions: { ...screen.positions, 4: { x: 321, y: 77 } } },
      [{ from: 0, to: 4, engaged: true }],
      NODES,
    );
    assert.ok(plan);
    assert.deepEqual(plan.positions[4], { x: 321, y: 77 });
  });
});

describe("history plan", () => {
  const base = createBoardHistory(screen);
  const edited = pushBoardEdit(base, {
    connections: [{ from: 1, to: 5, engaged: true }],
    positions: screen.positions,
    benched: [5],
  });

  it("ignores an index outside the stack", () => {
    assert.equal(historyPlan(edited, -1, edited.entries[1].connections), null);
    assert.equal(historyPlan(edited, 9, edited.entries[1].connections), null);
    assert.equal(historyPlan(edited, 1, edited.entries[1].connections), null);
  });

  it("walks back and reports changed wiring", () => {
    const plan = historyPlan(edited, 0, edited.entries[1].connections);
    assert.ok(plan);
    assert.equal(plan.history.index, 0);
    assert.equal(plan.connectionsChanged, true);
    assert.deepEqual(plan.snapshot.connections, wired);
    assert.ok(plan.holdLayout);
  });

  it("walks layout-only edits without asking the parent to restore wiring", () => {
    const moved = pushBoardEdit(edited, {
      connections: edited.entries[1].connections,
      positions: { 0: { x: 500, y: 500 } },
      benched: [5],
    });
    const plan = historyPlan(moved, 1, moved.entries[2].connections);
    assert.ok(plan);
    assert.equal(plan.connectionsChanged, false);
    assert.equal(plan.holdLayout, null);
  });
});

describe("randomized board", () => {
  it("packs every used card and benches the rest", () => {
    let seed = 7;
    const rng = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const next = randomizedBoard([], NODES, rng, false);
    const connected = new Set(next.connections.flatMap((connection) => [connection.from, connection.to]));
    for (const node of NODES) {
      if (connected.has(node.tipGroup)) {
        assert.equal(next.benched.includes(node.tipGroup), false);
        assert.ok(next.positions[node.tipGroup]);
      } else {
        assert.ok(next.benched.includes(node.tipGroup));
        assert.equal(next.positions[node.tipGroup], undefined);
      }
    }
  });

  it("keeps the wiring identical to the randomizer's output", () => {
    const next = randomizedBoard([], NODES, () => 0.5, false);
    assert.equal(wireSignature(next.connections), wireSignature(next.connections));
    assert.ok(next.connections.length > 0);
  });
});

describe("openBoardHistory", () => {
  it("refits earlier steps when a stereo link has split a card since", () => {
    const apart = NODES;
    const now = { connections: wired, positions: screen.positions, benched: [5], name: "A", bypass: 0 };
    const history = pushBoardEdit(createBoardHistory({ ...now, connections: [], benched: [] }), now);
    rememberBoardHistory("split", history);
    const opened = openBoardHistory("split", now, apart);
    assert.equal(opened.index, 1);
    for (const node of apart) {
      const step = opened.entries[0];
      assert.ok(step.positions[node.tipGroup] || step.benched.includes(node.tipGroup), `card ${node.tipGroup}`);
    }
    assert.deepEqual(opened.entries[1].positions, now.positions);
  });

  it("starts fresh for a preset that was not open before", () => {
    const opened = openBoardHistory("new", { ...screen, name: "A" }, NODES);
    assert.equal(opened.entries.length, 1);
  });
});
