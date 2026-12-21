import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectionsFromDumpMatrix, DUMP_BIT_FOR_GROUP, DUMP_ROW_FOR_GROUP, DUMP_TRAIL_ROW_FOR_OUTPUT, type MatrixRow } from "./ml10x-memory.ts";
import type { CapturedPreset } from "./ml10x-session.ts";
import type { BackupConnector } from "./desk-backup.ts";
import {
  differingSlots,
  identityMove,
  isIdentity,
  moveConnectors,
  moveDesk,
  moveLibrary,
  moveMaskBits,
  moveMatrix,
  movePreset,
  movedPresetAgrees,
  moveSpillover,
  presetsTouched,
  validMove,
  withMonoMove,
  withStereoMove,
} from "./loop-migration.ts";

/** A dump matrix from `[destination group, ...source groups]` lists; "2t"/"3t" are the Output trail inputs. */
function matrix(entries: Array<[number | "2t" | "3t", ...number[]]>): MatrixRow[] {
  const rows: MatrixRow[] = Array.from({ length: 16 }, () => [0, 0, 0]);
  for (const [destination, ...sources] of entries) {
    const row =
      destination === "2t" ? DUMP_TRAIL_ROW_FOR_OUTPUT[2] : destination === "3t" ? DUMP_TRAIL_ROW_FOR_OUTPUT[3] : DUMP_ROW_FOR_GROUP[destination];
    const bits = sources.reduce((mask, source) => mask | (1 << DUMP_BIT_FOR_GROUP[source]), rowValue(rows[row]));
    rows[row] = [bits & 0x7f, (bits >> 7) & 0x7f, (bits >> 14) & 0x7f];
  }
  return rows;
}

function rowValue(row: MatrixRow) {
  return row[0] | (row[1] << 7) | (row[2] << 14);
}

/** Raw rows as `row: bit|bit` pairs, the way the pedal sent them. */
function raw(entries: Array<[number, ...number[]]>): MatrixRow[] {
  const rows: MatrixRow[] = Array.from({ length: 16 }, () => [0, 0, 0]);
  for (const [row, ...bits] of entries) {
    const value = bits.reduce((mask, bit) => mask | (1 << bit), 0);
    rows[row] = [value & 0x7f, (value >> 7) & 0x7f, (value >> 14) & 0x7f];
  }
  return rows;
}

function wires(rows: MatrixRow[]) {
  return connectionsFromDumpMatrix(rows)
    .map(({ from, to, sumSlot }) => `${from}>${to}${sumSlot === 1 ? "t" : ""}`)
    .sort();
}

function preset(rows: MatrixRow[], bypass: number | null = 0): CapturedPreset {
  return {
    bank: 0,
    preset: 1,
    name: "Lead",
    advanced: true,
    tipTrails: null,
    ringTrails: null,
    connections: connectionsFromDumpMatrix(rows),
    bypass,
    matrix: rows,
  };
}

/** A tip (4) ↔ C tip (6). */
function swapAC() {
  const move = withMonoMove(identityMove(), 4, 6, []);
  assert.ok(move);
  return move;
}

describe("loop migration moves", () => {
  it("swaps two mono jacks and stays a full reshuffle", () => {
    const move = swapAC();
    assert.equal(move[4], 6);
    assert.equal(move[6], 4);
    assert.equal(validMove(move, []), true);
    assert.equal(isIdentity(move), false);
  });

  it("moves a stereo pedal as a pair, and what was there swaps in tip to tip", () => {
    const move = withStereoMove(identityMove(), 4, 3);
    assert.ok(move);
    assert.equal(move[4], 7);
    assert.equal(move[9], 12);
    assert.equal(move[7], 4);
    assert.equal(move[12], 9);
    assert.equal(validMove(move, [4]), true);
  });

  it("will not put a mono pedal on a jack a stereo pedal holds", () => {
    assert.equal(withMonoMove(identityMove(), 5, 9, [4]), null);
    const broken = identityMove();
    broken[4] = 9;
    broken[9] = 4;
    assert.equal(validMove(broken, [4]), false);
  });

  it("never moves Input or Output", () => {
    const move = identityMove();
    move[0] = 4;
    move[4] = 0;
    assert.equal(validMove(move, []), false);
  });
});

describe("moving a preset", () => {
  it("reads the pedal's own matrix order (masks taken from the unit)", () => {
    // "Direct": Output tip row 8 holds the Input tip bit 2.
    assert.deepEqual(wires(raw([[8, 2]])), ["0>2"]);
    // "Clean" before the move: Input → EQ2 (A tip) → Timeline stereo (B) → Output tip and ring.
    assert.deepEqual(wires(raw([[1, 4], [8, 15], [11, 1], [13, 1], [15, 2]])), ["0>4", "10>3", "4>10", "4>5", "5>2"]);
    // Preset 127 read live: E ring → Output ring, B ring → Output ring trail.
    assert.deepEqual(
      wires(raw([[1, 10], [6, 4], [7, 2], [8, 0], [12, 9], [14, 2]])),
      ["0>11", "0>6", "10>3t", "13>3", "8>9", "9>2"],
    );
  });

  it("renumbers sends (rows) and returns (bits) in the dump matrix", () => {
    // Input tip → A tip → B tip → Output tip, B tip also to the Output trail.
    const rows = matrix([[4, 0], [5, 4], [2, 5], ["2t", 5]]);
    assert.deepEqual(wires(moveMatrix(rows, swapAC())), ["0>6", "5>2", "5>2t", "6>5"]);
  });

  it("leaves rows and bits it does not know where they are", () => {
    const rows = raw([[0, 5], [10, 3], [8, 2]]);
    assert.deepEqual(moveMatrix(rows, swapAC()), rows);
  });

  it("moves the saved bypass bits and keeps Input and Output bits", () => {
    const mask = (1 << 4) | (1 << 2) | (1 << 17);
    assert.equal(moveMaskBits(mask, swapAC()), (1 << 6) | (1 << 2) | (1 << 17));
  });

  it("agrees with its own wiring after the move", () => {
    const before = preset(matrix([[4, 0], [6, 4], [2, 6], [9, 1], [3, 9]]), 1 << 6);
    const move = withStereoMove(withMonoMove(identityMove(), 6, 8, []) ?? [], 4, 2);
    assert.ok(move);
    const after = movePreset(before, move);
    assert.equal(movedPresetAgrees(before, after, move), true);
    assert.equal(after.bypass, 1 << 8);
    assert.equal(presetsTouched([before], move), 1);
    assert.equal(presetsTouched([preset(matrix([[2, 0]]))], move), 0);
  });

  it("spots a read-back that differs", () => {
    const written = preset(matrix([[4, 0], [2, 4]]));
    assert.deepEqual(differingSlots([written], [written]), []);
    assert.equal(differingSlots([written], [preset(matrix([[5, 0], [2, 5]]))]).length, 1);
    assert.equal(differingSlots([written], []).length, 1);
  });
});

describe("moving controller settings and the desk", () => {
  const connectors: BackupConnector[] = Array.from({ length: 14 }, (_, id) => ({
    id,
    name: `Jack ${id}`,
    shortName: String(id).padStart(2, "0"),
    inputName: "",
    outputName: "",
  }));

  it("names go with the pedal (A tip is connector 0, C tip connector 4)", () => {
    const moved = moveConnectors(connectors, swapAC());
    assert.equal(moved[4].name, "Jack 0");
    assert.equal(moved[4].id, 4);
    assert.equal(moved[0].name, "Jack 4");
    assert.equal(moved[10].name, "Jack 10");
  });

  it("screen names stay on their jack unless asked to move", () => {
    assert.equal(moveConnectors(connectors, swapAC())[4].shortName, "04");
    assert.equal(moveConnectors(connectors, swapAC())[0].shortName, "00");
    assert.equal(moveConnectors(connectors, swapAC(), { screenNames: true })[4].shortName, "00");
  });

  it("spillover bits go with the pedal", () => {
    const value = (1 << 0) | (1 << 12);
    const moved = moveSpillover([(value >> 7) & 0x7f, value & 0x7f], swapAC());
    assert.ok(moved);
    assert.equal(((moved[0] << 7) | moved[1]), (1 << 4) | (1 << 12));
  });

  it("photos, stereo links, layouts, earlier saves, and hidden names move", () => {
    const move = withStereoMove(identityMove(), 4, 4);
    assert.ok(move);
    const library = moveLibrary(
      { pedals: [], assignments: { "0": ["klon"], "1": ["klon"], "8": ["delay"] }, links: [{ left: 0, right: 1 }] },
      move,
    );
    assert.deepEqual(library.assignments, { "8": ["klon"], "9": ["klon"], "0": ["delay"] });
    assert.deepEqual(library.links, [{ left: 8, right: 9 }]);
    const desk = moveDesk(
      {
        library: { pedals: [], assignments: {}, links: [] },
        layouts: [{ bank: 0, preset: 1, layout: { positions: { 4: { x: 10, y: 20 } }, benched: [9], revision: 3 } }],
        revisions: [{ bank: 0, preset: 1, savedAt: 1, name: "Lead", connections: [{ from: 0, to: 4, engaged: true }] }],
        preferences: { synthTheme: null, hiddenConnectorNames: [0, 10] },
      },
      move,
    );
    assert.deepEqual(desk.layouts[0].layout, { positions: { 8: { x: 10, y: 20 } }, benched: [13], revision: 3 });
    assert.deepEqual(desk.revisions[0].connections, [{ from: 0, to: 8, engaged: true }]);
    assert.deepEqual(desk.preferences.hiddenConnectorNames, [8, 10]);
  });
});
