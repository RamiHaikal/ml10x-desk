import { sameConnectionSet, type Connection } from "./ml10x-memory.ts";

export type BoardPoint = { x: number; y: number };

/** One visited arrangement of the preset board. */
export type BoardSnapshot = {
  /** The board's draft wiring is read-only upstream; history only needs to read it. */
  connections: readonly Connection[];
  positions: Record<number, BoardPoint>;
  benched: number[];
  /** Loops saved as bypassed. An edit that leaves it out keeps the previous one. */
  bypass?: number;
  /** The preset name. An edit that leaves it out keeps the previous one. */
  name?: string;
  /** Still being typed: the next keystroke changes this entry instead of adding one. */
  typing?: true;
};

/** Enough for a long session on one preset. The oldest edits fall off first. */
export const BOARD_HISTORY_LIMIT = 200;

/**
 * Linear history for one preset, kept until the window closes.
 * Index 0 is the board when the preset was first opened.
 * Entries after the index are edits that can still be redone.
 * A Save leaves this stack in place, so Undo can walk back past it.
 */
export type BoardHistory = {
  entries: BoardSnapshot[];
  index: number;
};

function cloneConnections(connections: readonly Connection[]): Connection[] {
  return connections.map((connection) => {
    const next: Connection = {
      from: connection.from,
      to: connection.to,
      engaged: connection.engaged,
    };
    if (connection.sumSlot !== undefined) next.sumSlot = connection.sumSlot;
    return next;
  });
}

function clonePositions(positions: Readonly<Record<number, BoardPoint>>): Record<number, BoardPoint> {
  const next: Record<number, BoardPoint> = {};
  for (const [key, point] of Object.entries(positions)) {
    next[Number(key)] = { x: point.x, y: point.y };
  }
  return next;
}

export function cloneBoardSnapshot(snapshot: BoardSnapshot): BoardSnapshot {
  const next: BoardSnapshot = {
    connections: cloneConnections(snapshot.connections),
    positions: clonePositions(snapshot.positions),
    benched: [...snapshot.benched],
  };
  if (snapshot.bypass !== undefined) next.bypass = snapshot.bypass;
  if (snapshot.name !== undefined) next.name = snapshot.name;
  return next;
}

export function sameBoardConnections(left: readonly Connection[], right: readonly Connection[]) {
  if (left.length !== right.length) return false;
  return left.every((connection, index) => {
    const other = right[index];
    return (
      connection.from === other.from &&
      connection.to === other.to &&
      connection.engaged === other.engaged &&
      (connection.sumSlot ?? 0) === (other.sumSlot ?? 0)
    );
  });
}

function samePositions(left: Readonly<Record<number, BoardPoint>>, right: Readonly<Record<number, BoardPoint>>) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => {
    const other = right[Number(key)];
    const point = left[Number(key)];
    return other !== undefined && point !== undefined && point.x === other.x && point.y === other.y;
  });
}

export function sameBoardSnapshot(left: BoardSnapshot, right: BoardSnapshot) {
  if (!sameBoardConnections(left.connections, right.connections)) return false;
  if (left.bypass !== undefined && right.bypass !== undefined && left.bypass !== right.bypass) return false;
  if (left.name !== undefined && right.name !== undefined && left.name !== right.name) return false;
  if (left.benched.length !== right.benched.length) return false;
  if (left.benched.some((group, index) => group !== right.benched[index])) return false;
  return samePositions(left.positions, right.positions);
}

export function createBoardHistory(snapshot: BoardSnapshot): BoardHistory {
  return { entries: [cloneBoardSnapshot(snapshot)], index: 0 };
}

/** Append an edit and drop the redo branch. Identical snapshots are ignored. */
export function pushBoardEdit(history: BoardHistory, snapshot: BoardSnapshot): BoardHistory {
  const current = history.entries[history.index];
  if (current && sameBoardSnapshot(current, snapshot)) return history;
  const entries = history.entries.slice(0, history.index + 1);
  entries.push(
    cloneBoardSnapshot({
      ...snapshot,
      bypass: snapshot.bypass ?? current?.bypass,
      name: snapshot.name ?? current?.name,
    }),
  );
  const kept = entries.slice(-BOARD_HISTORY_LIMIT);
  return { entries: kept, index: kept.length - 1 };
}

/** Correct the current entry without adding a step, for changes that are not edits. */
export function amendBoardEntry(history: BoardHistory, change: Partial<BoardSnapshot>): BoardHistory {
  const entries = history.entries.slice();
  entries[history.index] = { ...entries[history.index], ...change };
  return { entries, index: history.index };
}

/** Typing a name is one step, however many keys it took. */
export function pushNameEdit(history: BoardHistory, name: string): BoardHistory {
  const current = history.entries[history.index];
  if (!current || current.name === name) return history;
  const newest = history.index === history.entries.length - 1;
  if (!current.typing || !newest) {
    const next = pushBoardEdit(history, { ...current, name });
    return amendBoardEntry(next, { typing: true });
  }
  const before = history.entries[history.index - 1];
  if (before && before.name === name) {
    return { entries: history.entries.slice(0, -1), index: history.index - 1 };
  }
  return amendBoardEntry(history, { name });
}

/** After a Save or on coming back, more typing is a new step. */
export function endNameEdit(history: BoardHistory): BoardHistory {
  return history.entries[history.index]?.typing ? amendBoardEntry(history, { typing: undefined }) : history;
}

const visited = new Map<string, BoardHistory>();

/** Keep a preset's history while another preset is open or the pedal is disconnected. */
export function rememberBoardHistory(key: string, history: BoardHistory) {
  visited.set(key, history);
}

/**
 * The history to carry on with, when it still ends at what is on the board now.
 * Anything else means the preset changed elsewhere, and old steps would mislead.
 */
export function recallBoardHistory(key: string, now: BoardSnapshot): BoardHistory | undefined {
  const history = visited.get(key);
  const current = history?.entries[history.index];
  if (!history || !current) return undefined;
  if (!sameConnectionSet(current.connections, now.connections)) return undefined;
  if ((current.bypass ?? 0) !== (now.bypass ?? 0) || current.name !== now.name) return undefined;
  return endNameEdit(history);
}

/** A restored backup replaced the arrangements these steps point at. */
export function forgetBoardHistories() {
  visited.clear();
}
