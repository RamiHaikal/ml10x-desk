/**
 * Pure board decisions lifted out of the connection-board component. These are
 * the parts that can silently change a preset: how a saved layout is placed,
 * what a finished Save restores, what Undo puts back, and where a randomized
 * board packs its cards. Gestures and rendering stay in the component.
 */

import type { BoardLayout } from "./board-layout.ts";
import {
  amendBoardEntry,
  createBoardHistory,
  recallBoardHistory,
  sameBoardConnections,
  sameBoardSnapshot,
  type BoardHistory,
  type BoardSnapshot,
} from "./board-history.ts";
import { BOARD_GROUPS, layoutBoard, unusedTipGroups } from "./connection-layout.ts";
import type { Connection } from "./ml10x-memory.ts";
import { randomizeConnections } from "./randomize-connections.ts";

export type BoardNode = { tipGroup: number; ringGroup: number | null };
export type BoardPoint = { x: number; y: number };

export type BoardScreen = {
  connections: readonly Connection[];
  positions: Record<number, BoardPoint>;
  benched: number[];
};

/** A new wiring plus the arrangement that goes with it. */
export type BoardEdit = {
  connections: Connection[];
  positions: Record<number, BoardPoint>;
  benched: number[];
};

const DEFAULT_BOARD_POS: BoardPoint = { x: 24, y: 24 };

export function wireSignature(connections: readonly Connection[]) {
  return connections.map((connection) => `${connection.from}:${connection.to}`).join(",");
}

/** Bench order matches the board order, so a bench never shuffles for no reason. */
export function orderedBench(groups: readonly number[]) {
  const order = new Map<number, number>(BOARD_GROUPS.map((group, index) => [group, index]));
  return [...new Set(groups)].sort((left, right) => (order.get(left) ?? 99) - (order.get(right) ?? 99));
}

/**
 * Where the cards start: signal flow from `layoutBoard`, a stored position when
 * one exists, and unused jacks on the bench. A saved bench list wins unless it
 * names a jack that is connected now.
 */
export function placeBoard(
  connections: readonly Connection[],
  nodes: readonly BoardNode[],
  saved: BoardLayout,
): { positions: Record<number, BoardPoint>; benched: number[] } {
  const chain = layoutBoard(connections, nodes);
  const connected = new Set(Object.keys(chain).map(Number));
  const unused = unusedTipGroups(connections, nodes);
  const benched = (saved.benched ?? unused).filter(
    (group) => !connected.has(group) && unused.includes(group),
  );
  const benchedSet = new Set(benched);
  const positions: Record<number, BoardPoint> = { ...chain };
  for (const group of Object.keys(chain)) {
    const stored = saved.positions[Number(group)];
    if (stored) positions[Number(group)] = stored;
  }
  for (const group of unused) {
    if (benchedSet.has(group)) continue;
    positions[group] = saved.positions[group] ?? DEFAULT_BOARD_POS;
  }
  return { positions, benched };
}

export type SaveRestorePlan = {
  /** The wiring the board had when the save started, when the screen has since changed. */
  connections: Connection[] | null;
  positions: Record<number, BoardPoint>;
  benched: number[];
  /** Keep the restored layout even if the parent's connection change arrives after it. */
  holdLayout: { positions: Record<number, BoardPoint>; benched: number[] } | null;
};

/**
 * A successful Save leaves the history stack alone, so the board can drift from
 * the saved snapshot while the save is in flight. This decides whether that
 * snapshot has to be put back on screen.
 */
export function saveRestorePlan(
  screen: BoardScreen,
  snapshot: BoardSnapshot | undefined,
): SaveRestorePlan | null {
  if (!snapshot || sameBoardSnapshot(snapshot, screen)) return null;
  const connectionsChanged = !sameBoardConnections(screen.connections, snapshot.connections);
  const holdLayout =
    connectionsChanged &&
    wireSignature(screen.connections) !== wireSignature(snapshot.connections)
      ? { positions: snapshot.positions, benched: [...snapshot.benched] }
      : null;
  return {
    connections: connectionsChanged
      ? snapshot.connections.map((connection) => ({ ...connection }))
      : null,
    positions: snapshot.positions,
    benched: [...snapshot.benched],
    holdLayout,
  };
}

/**
 * Restoring an earlier save puts its wiring on the board. Cards that are already
 * placed stay where they are; cards on the bench that the restored wiring needs
 * come back to the board, because a bench card has no ports and its wires could
 * not be drawn or edited.
 */
export function revisionPlan(
  current: BoardScreen,
  nextConnections: readonly Connection[],
  nodes: readonly BoardNode[],
) {
  if (sameBoardConnections(current.connections, nextConnections)) return null;
  const placed = placeBoard(nextConnections, nodes, {
    positions: current.positions,
    benched: [...current.benched],
    revision: 0,
  });
  return {
    connections: nextConnections.map((connection) => ({ ...connection })),
    positions: placed.positions,
    benched: placed.benched,
    holdLayout: {
      positions: placed.positions,
      benched: [...placed.benched],
    },
  };
}

/**
 * The history a preset opens with: its earlier steps when they still lead to this
 * board, or a fresh one. Steps are refitted to the cards there are now, because a
 * stereo link made or removed since then changes which cards exist.
 */
export function openBoardHistory(key: string, now: BoardSnapshot, nodes: readonly BoardNode[]): BoardHistory {
  const kept = recallBoardHistory(key, now);
  if (!kept) return createBoardHistory(now);
  const entries = kept.entries.map((entry) => ({
    ...entry,
    ...placeBoard(entry.connections, nodes, {
      positions: entry.positions,
      benched: [...entry.benched],
      revision: 0,
    }),
  }));
  return amendBoardEntry({ entries, index: kept.index }, now);
}

/** What Undo/Redo puts back, and whether the parent has to hear about new wiring. */
export function historyPlan(
  history: BoardHistory,
  index: number,
  currentConnections: readonly Connection[],
) {
  if (index < 0 || index >= history.entries.length || index === history.index) return null;
  const snapshot = history.entries[index];
  const connectionsChanged = !sameBoardConnections(currentConnections, snapshot.connections);
  const holdLayout =
    connectionsChanged && wireSignature(currentConnections) !== wireSignature(snapshot.connections)
      ? { positions: snapshot.positions, benched: [...snapshot.benched] }
      : null;
  return {
    history: { entries: history.entries, index },
    snapshot,
    connectionsChanged,
    holdLayout,
  };
}

/**
 * A randomized board: new wiring, unused jacks on the bench, and connected cards
 * packed by signal path. Cards that are neither connected nor benched stay put.
 */
export function randomizedBoard(
  connections: readonly Connection[],
  nodes: readonly BoardNode[],
  rng: () => number,
  inputSplit: boolean,
  loops?: readonly number[],
): BoardEdit {
  const nextConnections = randomizeConnections(rng, connections, inputSplit, loops);
  const benched = orderedBench(unusedTipGroups(nextConnections, nodes));
  const positions: Record<number, BoardPoint> = { ...layoutBoard(nextConnections, nodes) };
  for (const group of benched) delete positions[group];
  for (const node of nodes) {
    if (benched.includes(node.tipGroup) || positions[node.tipGroup]) continue;
    positions[node.tipGroup] = { x: 16, y: 16 };
  }
  return { connections: nextConnections, positions, benched };
}
