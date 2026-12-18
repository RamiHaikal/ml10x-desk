import { BOARD_GROUPS } from "./connection-layout.ts";
import {
  connectionSumSlot,
  isInputGroup,
  isOutputGroup,
  sameConnectionSet,
  withConnection,
  type Connection,
} from "./ml10x-memory.ts";

/** Advanced presets keep at most 48 wires. A random board stays inside that. */
const CONNECTION_LIMIT = 48;

const INPUTS: readonly number[] = BOARD_GROUPS.filter((group) => isInputGroup(group));
const LOOPS: readonly number[] = BOARD_GROUPS.filter((group) => !isInputGroup(group) && !isOutputGroup(group));

const SINKS: Array<{ output: number; sumSlot: 0 | 1 }> = [
  { output: 2, sumSlot: 0 },
  { output: 2, sumSlot: 1 },
  { output: 3, sumSlot: 0 },
  { output: 3, sumSlot: 1 },
];

function shuffle<T>(items: readonly T[], rng: () => number) {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    const current = next[index];
    next[index] = next[swap] as T;
    next[swap] = current as T;
  }
  return next;
}

function sendPort(group: number) {
  return 100 + group;
}

function returnPort(group: number) {
  return 200 + group;
}

function outputPort(group: number, sumSlot: 0 | 1) {
  return 300 + group * 2 + sumSlot;
}

function sourcePort(connection: Connection) {
  return isInputGroup(connection.from) ? connection.from : returnPort(connection.from);
}

function destinationPort(connection: Connection) {
  if (isOutputGroup(connection.to)) return outputPort(connection.to, connectionSumSlot(connection));
  return sendPort(connection.to);
}

/**
 * True when a loop's return can meet its own send inside the matrix switch.
 * Ports tied to the same destination are one electrical node, and a jack that
 * feeds two destinations joins those nodes. Main and trail stay apart. An
 * engaged loop is only a one-way hop from its send to its return. Passing a
 * `bypassed` loops shorts each send to its return and takes the hop out, which
 * is how an advanced bypass turns a parallel split into a howl.
 */
function matrixFeedsBack(connections: readonly Connection[], inputSplit: boolean, bypassed: readonly number[] = []) {
  const parent = new Map<number, number>();
  function find(port: number): number {
    const known = parent.get(port);
    if (known === undefined) {
      parent.set(port, port);
      return port;
    }
    if (known === port) return port;
    const root = find(known);
    parent.set(port, root);
    return root;
  }
  function unite(left: number, right: number) {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(leftRoot, rightRoot);
  }

  if (inputSplit) unite(0, 1);
  for (const connection of connections) unite(sourcePort(connection), destinationPort(connection));
  for (const loop of bypassed) unite(sendPort(loop), returnPort(loop));

  const hops = new Map<number, number[]>();
  for (const loop of LOOPS) {
    if (bypassed.includes(loop)) continue;
    const from = find(sendPort(loop));
    const to = find(returnPort(loop));
    const list = hops.get(from);
    if (list) list.push(to);
    else hops.set(from, [to]);
  }

  function reaches(start: number, goal: number) {
    if (start === goal) return true;
    const seen = new Set<number>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const current = queue.pop();
      if (current === undefined) continue;
      for (const next of hops.get(current) ?? []) {
        if (next === goal) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return false;
  }

  return LOOPS.some((loop) => {
    if (bypassed.includes(loop)) return false;
    return reaches(find(returnPort(loop)), find(sendPort(loop)));
  });
}

/** Engaged routing, and the same routing with any one loop bypassed. */
export function routingFeedsBack(connections: readonly Connection[], inputSplit = false) {
  if (matrixFeedsBack(connections, inputSplit)) return true;
  return LOOPS.some((loop) => matrixFeedsBack(connections, inputSplit, [loop]));
}

/** True when bypassing these loops together lets another loop's return reach its own send. */
export function bypassFeedsBack(
  connections: readonly Connection[],
  bypassed: readonly number[],
  inputSplit = false,
) {
  return matrixFeedsBack(connections, inputSplit, bypassed);
}

function pairTaken(connections: readonly Connection[], from: number, to: number) {
  return connections.some((connection) => connection.from === from && connection.to === to);
}

function reachesGroup(start: number, goal: number, connections: readonly Connection[]) {
  const seen = new Set<number>();
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined || seen.has(current)) continue;
    if (current === goal) return true;
    seen.add(current);
    for (const connection of connections) {
      if (connection.from === current) queue.push(connection.to);
    }
  }
  return false;
}

function pushWire(connections: readonly Connection[], from: number, to: number, sumSlot?: 0 | 1) {
  if (pairTaken(connections, from, to)) return null;
  const connection: Connection = { from, to, engaged: true };
  if (isOutputGroup(to)) connection.sumSlot = sumSlot === 1 ? 1 : 0;
  const next = withConnection(connections, connection, CONNECTION_LIMIT);
  if (next === connections) return null;
  return [...next];
}

/** One sink per chain, covering both output jacks and one trail sum. */
function leafSinks(count: number, rng: () => number) {
  const trailOnTip = rng() < 0.5;
  const pair = shuffle(
    [
      { output: 2, sumSlot: (trailOnTip ? 1 : 0) as 0 | 1 },
      { output: 3, sumSlot: (trailOnTip ? 0 : 1) as 0 | 1 },
    ],
    rng,
  );
  if (count <= 1) return pair;
  const rest = shuffle(
    [
      { output: 2, sumSlot: (trailOnTip ? 0 : 1) as 0 | 1 },
      { output: 3, sumSlot: (trailOnTip ? 1 : 0) as 0 | 1 },
    ],
    rng,
  );
  return [...pair, ...rest].slice(0, count);
}

function chooseLoops(rng: () => number, only?: readonly number[]) {
  const pool = only === undefined ? LOOPS : LOOPS.filter((loop) => only.includes(loop));
  return shuffle(pool, rng);
}

function dealBlocks(loops: readonly number[], blockCount: number, rng: () => number) {
  const blocks: number[][] = Array.from({ length: blockCount }, () => []);
  shuffle(loops, rng).forEach((loop, index) => {
    if (index < blockCount) blocks[index]?.push(loop);
    else blocks[Math.floor(rng() * blockCount)]?.push(loop);
  });
  return blocks;
}

/** The chosen loops in series from input tip, with input ring joined at the first send. */
function seriesFallback(loops: readonly number[], rng: () => number) {
  const chain = shuffle(loops, rng);
  let connections: Connection[] = [];
  const head = chain[0];
  if (head === undefined) return connections;
  for (const input of INPUTS) {
    const next = pushWire(connections, input, head);
    if (next) connections = next;
  }
  for (let index = 0; index < chain.length - 1; index += 1) {
    const from = chain[index];
    const to = chain[index + 1];
    if (from === undefined || to === undefined) continue;
    const next = pushWire(connections, from, to);
    if (next) connections = next;
  }
  const tail = chain[chain.length - 1];
  if (tail === undefined) return connections;
  for (const sink of leafSinks(1, rng)) {
    const next = pushWire(connections, tail, sink.output, sink.sumSlot);
    if (next) connections = next;
  }
  return connections;
}

/**
 * Parallel series chains, one from each input, each ending on its own sum.
 * Branches do not rejoin here, so the matrix check passes before extras are tried.
 */
function buildBase(loops: readonly number[], rng: () => number, inputSplit: boolean) {
  const blockCount = Math.min(loops.length, 2 + Math.floor(rng() * 3));
  const blocks = dealBlocks(loops, blockCount, rng);
  const sinks = leafSinks(blocks.length, rng);
  let connections: Connection[] = [];
  const add = (from: number, to: number, sumSlot?: 0 | 1) => {
    const next = pushWire(connections, from, to, sumSlot);
    if (next) connections = next;
  };

  blocks.forEach((block, index) => {
    const head = block[0];
    if (head === undefined) return;
    const input = index === 0 ? 0 : index === 1 ? 1 : rng() < 0.5 ? 0 : 1;
    add(input, head);
    for (let step = 0; step < block.length - 1; step += 1) {
      const from = block[step];
      const to = block[step + 1];
      if (from === undefined || to === undefined) continue;
      add(from, to);
    }
    const tail = block[block.length - 1];
    const sink = sinks[index];
    if (tail === undefined || !sink) return;
    add(tail, sink.output, sink.sumSlot);
  });

  if (blocks.length === 1) {
    const tail = blocks[0]?.at(-1);
    if (tail !== undefined) {
      for (const sink of sinks.slice(1)) add(tail, sink.output, sink.sumSlot);
    }
  }

  const head = blocks.find((block) => block[0] !== undefined)?.[0];
  if (head !== undefined) {
    for (const input of INPUTS) {
      if (!connections.some((connection) => connection.from === input)) add(input, head);
    }
  }

  if (routingFeedsBack(connections, inputSplit)) return seriesFallback(loops, rng);
  return connections;
}

function candidateEdges(loops: readonly number[]) {
  const sources = [...INPUTS, ...loops];
  const edges: Array<{ from: number; to: number; sumSlot?: 0 | 1 }> = [];
  for (const from of sources) {
    for (const to of loops) {
      if (from !== to) edges.push({ from, to });
    }
    for (const sink of SINKS) edges.push({ from, to: sink.output, sumSlot: sink.sumSlot });
  }
  return edges;
}

function loopsInRouting(connections: readonly Connection[]) {
  const used = new Set<number>();
  for (const connection of connections) {
    if (LOOPS.includes(connection.from)) used.add(connection.from);
    if (LOOPS.includes(connection.to)) used.add(connection.to);
  }
  return used;
}

function usesChosenLoops(connections: readonly Connection[], loops: readonly number[]) {
  const used = loopsInRouting(connections);
  return loops.length === used.size && loops.every((loop) => used.has(loop));
}

function roll(rng: () => number, inputSplit: boolean, only?: readonly number[]) {
  const loops = chooseLoops(rng, only);
  if (loops.length === 0) return [];
  let connections = buildBase(loops, rng, inputSplit);
  const target = Math.min(CONNECTION_LIMIT, connections.length + 3 + Math.floor(rng() * 8));
  for (const candidate of shuffle(candidateEdges(loops), rng)) {
    if (connections.length >= target) break;
    if (pairTaken(connections, candidate.from, candidate.to)) continue;
    if (reachesGroup(candidate.to, candidate.from, connections)) continue;
    const trial = pushWire(connections, candidate.from, candidate.to, candidate.sumSlot);
    if (!trial || routingFeedsBack(trial, inputSplit)) continue;
    connections = trial;
  }
  if (routingFeedsBack(connections, inputSplit) || !usesChosenLoops(connections, loops)) {
    return seriesFallback(loops, rng);
  }
  return connections;
}

/**
 * A fresh routing. Both inputs and both outputs are always wired.
 * Omit `loops` to use every loop. Pass loop jacks to rewire only those pedals.
 * No loop can feed itself through the matrix — including after any one loop is bypassed.
 * `inputSplit` ties input tip and input ring the way the pedal's global does.
 * Pass `avoid` to ask for a different drawing than the one on screen.
 */
export function randomizeConnections(
  rng: () => number = Math.random,
  avoid?: readonly Connection[],
  inputSplit = false,
  loops?: readonly number[],
) {
  if (loops && loops.length === 0) return [];
  let next = roll(rng, inputSplit, loops);
  if (!avoid) return next;
  for (let attempt = 0; attempt < 8 && sameConnectionSet(next, avoid); attempt += 1) {
    next = roll(rng, inputSplit, loops);
  }
  return next;
}
