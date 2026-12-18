import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BOARD_GROUPS, layoutBoard } from "./connection-layout.ts";
import { isInputGroup, isOutputGroup, presetNeedsAdvanced, sameConnectionSet, type Connection } from "./ml10x-memory.ts";
import { bypassFeedsBack, randomizeConnections, routingFeedsBack } from "./randomize-connections.ts";
import { boardNodes } from "./stereo-link.ts";

const INPUTS = [0, 1];
const OUTPUTS = [2, 3];
const LOOPS = [4, 9, 5, 10, 6, 11, 7, 12, 8, 13];

function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function reachable(starts: readonly number[], connections: readonly Connection[], reverse = false) {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined) continue;
    for (const connection of connections) {
      const from = reverse ? connection.to : connection.from;
      const to = reverse ? connection.from : connection.to;
      if (from !== current || seen.has(to)) continue;
      seen.add(to);
      queue.push(to);
    }
  }
  return seen;
}

function assertAcyclic(connections: readonly Connection[]) {
  const color = new Map<number, number>();
  function visit(group: number): boolean {
    const mark = color.get(group) ?? 0;
    if (mark === 1) return false;
    if (mark === 2) return true;
    color.set(group, 1);
    for (const connection of connections) {
      if (connection.from === group && !visit(connection.to)) return false;
    }
    color.set(group, 2);
    return true;
  }
  for (const group of BOARD_GROUPS) {
    if (!visit(group)) assert.fail(`cycle through ${group}`);
  }
}

function wire(from: number, to: number, sumSlot?: 0 | 1): Connection {
  const connection: Connection = { from, to, engaged: true };
  if (sumSlot !== undefined) connection.sumSlot = sumSlot;
  return connection;
}

function usedLoops(connections: readonly Connection[]) {
  const used = new Set<number>();
  for (const connection of connections) {
    if (LOOPS.includes(connection.from)) used.add(connection.from);
    if (LOOPS.includes(connection.to)) used.add(connection.to);
  }
  return used;
}

function assertPlayable(
  connections: readonly Connection[],
  inputSplit = false,
  loops: readonly number[] = LOOPS,
) {
  assert.ok(connections.length > 0);
  assert.ok(connections.length <= 48);
  if (!presetNeedsAdvanced(connections)) assert.ok(connections.length <= 16);
  const seen = new Set<string>();
  for (const connection of connections) {
    assert.equal(connection.engaged, true);
    assert.notEqual(connection.from, connection.to);
    assert.ok(connection.from >= 0 && connection.from <= 13);
    assert.ok(connection.to >= 0 && connection.to <= 13);
    assert.equal(isInputGroup(connection.to), false);
    assert.equal(isOutputGroup(connection.from), false);
    if (isOutputGroup(connection.to)) assert.ok(connection.sumSlot === 0 || connection.sumSlot === 1);
    else assert.equal(connection.sumSlot, undefined);
    const key = `${connection.from}:${connection.to}`;
    assert.equal(seen.has(key), false);
    seen.add(key);
  }

  for (const input of INPUTS) {
    assert.ok(connections.some((connection) => connection.from === input));
  }
  for (const output of OUTPUTS) {
    assert.ok(connections.some((connection) => connection.to === output));
  }

  const used = usedLoops(connections);
  assert.equal(used.size, loops.length);
  for (const loop of loops) assert.ok(used.has(loop), `missing loop ${loop}`);
  for (const loop of LOOPS) {
    if (!loops.includes(loop)) assert.equal(used.has(loop), false);
  }
  for (const loop of LOOPS) {
    const present = connections.some((connection) => connection.from === loop || connection.to === loop);
    assert.equal(present, used.has(loop));
  }

  const fromInputs = reachable(INPUTS, connections);
  const toOutputs = reachable(OUTPUTS, connections, true);
  for (const group of [...used, ...OUTPUTS]) assert.ok(fromInputs.has(group), `input never reaches ${group}`);
  for (const group of [...used, ...INPUTS]) assert.ok(toOutputs.has(group), `${group} never reaches an output`);
  assertAcyclic(connections);
  assert.equal(routingFeedsBack(connections, inputSplit), false);
  assert.ok(connections.some((connection) => connection.sumSlot === 1));

  const positions = layoutBoard(connections, boardNodes(BOARD_GROUPS, []));
  for (const group of [...INPUTS, ...OUTPUTS, ...used]) {
    assert.ok(positions[group], `no column for ${group}`);
  }
  const inputX = Math.max(...INPUTS.map((group) => positions[group]?.x ?? 0));
  const outputX = Math.min(...OUTPUTS.map((group) => positions[group]?.x ?? 0));
  assert.ok(inputX < outputX);
  for (const loop of used) {
    const x = positions[loop]?.x ?? 0;
    assert.ok(x > inputX);
    assert.ok(x < outputX);
  }
}

describe("randomize connections", () => {
  it("builds a full input-to-output routing for many draws", () => {
    for (let seed = 1; seed <= 40; seed += 1) assertPlayable(randomizeConnections(mulberry32(seed)));
  });

  it("stays valid when the coin always lands on the same side", () => {
    assertPlayable(randomizeConnections(() => 0));
    assertPlayable(randomizeConnections(() => 0.999));
  });

  it("draws a different board from a different seed", () => {
    const left = randomizeConnections(mulberry32(1));
    const right = randomizeConnections(mulberry32(2));
    assert.equal(sameConnectionSet(left, right), false);
  });

  it("can avoid repeating the routing already on the board", () => {
    const current = randomizeConnections(mulberry32(4));
    const next = randomizeConnections(mulberry32(8), current);
    assert.equal(sameConnectionSet(current, next), false);
    assertPlayable(next);
  });

  it("stays quiet when input split ties the two inputs", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      assertPlayable(randomizeConnections(mulberry32(seed), undefined, true), true);
    }
    assertPlayable(randomizeConnections(() => 0, undefined, true), true);
    assertPlayable(randomizeConnections(() => 0.999, undefined, true), true);
  });

  it("rejects the manual's dry path around one pedal", () => {
    const around = [
      wire(0, 4),
      wire(0, 2, 0),
      wire(4, 2, 0),
    ];
    assert.equal(routingFeedsBack(around), true);
  });

  it("rejects two loops split and merged on one sum, because bypassing one feeds the other", () => {
    const parallel = [
      wire(0, 4),
      wire(0, 9),
      wire(4, 2, 0),
      wire(9, 2, 0),
    ];
    assert.equal(routingFeedsBack(parallel), true);
  });

  it("accepts a series chain of every loop", () => {
    const loops = [...LOOPS];
    const series = [wire(0, loops[0] as number), wire(1, loops[0] as number)];
    for (let index = 0; index < loops.length - 1; index += 1) {
      series.push(wire(loops[index] as number, loops[index + 1] as number));
    }
    series.push(wire(loops[loops.length - 1] as number, 2, 0));
    series.push(wire(loops[loops.length - 1] as number, 3, 1));
    assert.equal(routingFeedsBack(series), false);
    assert.equal(routingFeedsBack(series, true), false);
  });

  it("accepts a tip trunk merged with a ring trunk at one output", () => {
    const merged = [
      wire(0, 4),
      wire(4, 2, 0),
      wire(1, 9),
      wire(9, 2, 0),
    ];
    assert.equal(routingFeedsBack(merged), false);
    assert.equal(routingFeedsBack(merged, true), true);
  });

  it("wires only the loops it was given", () => {
    const chosen = [4, 9, 5];
    for (let seed = 1; seed <= 20; seed += 1) {
      assertPlayable(randomizeConnections(mulberry32(seed), undefined, false, chosen), false, chosen);
    }
    assertPlayable(randomizeConnections(() => 0, undefined, false, [4]), false, [4]);
    assertPlayable(randomizeConnections(() => 0.999, undefined, true, chosen), true, chosen);
    assert.equal(randomizeConnections(mulberry32(1), undefined, false, []).length, 0);
  });

  it("still wires every loop when no list is given", () => {
    for (let seed = 1; seed <= 20; seed += 1) assertPlayable(randomizeConnections(mulberry32(seed)));
    assert.equal(usedLoops(randomizeConnections(() => 0)).size, LOOPS.length);
    assert.equal(usedLoops(randomizeConnections(() => 0.999)).size, LOOPS.length);
  });

  it("still places a stereo card when one of its jacks is in the chain", () => {
    let connections = randomizeConnections(mulberry32(11));
    for (let seed = 12; seed <= 40; seed += 1) {
      const usesPair = connections.some(
        (connection) =>
          connection.from === 4 || connection.to === 4 || connection.from === 9 || connection.to === 9,
      );
      if (usesPair) break;
      connections = randomizeConnections(mulberry32(seed));
    }
    const nodes = boardNodes(BOARD_GROUPS, [{ left: 0, right: 1 }]);
    const positions = layoutBoard(connections, nodes);
    const stereo = nodes.find((node) => node.ringGroup === 9);
    assert.ok(stereo);
    const inChain = connections.some(
      (connection) => connection.from === 4 || connection.to === 4 || connection.from === 9 || connection.to === 9,
    );
    assert.equal(inChain, true);
    assert.ok(positions[stereo.tipGroup]);
    assert.equal(positions[9], undefined);
  });
});

describe("bypassFeedsBack", () => {
  it("flags a parallel split, not a series chain", () => {
    const wire = (from: number, to: number) => ({ from, to, engaged: true });
    const series = [wire(0, 4), wire(4, 5), wire(5, 2)];
    assert.equal(bypassFeedsBack(series, [4, 5]), false);
    const parallel = [wire(0, 4), wire(0, 5), wire(4, 6), wire(5, 6), wire(6, 2)];
    assert.equal(bypassFeedsBack(parallel, []), false);
    assert.equal(bypassFeedsBack(parallel, [4]), true);
  });
});
