import type { Connection } from "@/lib/ml10x-memory";

export type BoardPoint = { x: number; y: number };

/** One visited arrangement of the preset board. */
export type BoardSnapshot = {
  /** The board's draft wiring is read-only upstream; history only needs to read it. */
  connections: readonly Connection[];
  positions: Record<number, BoardPoint>;
  benched: number[];
  /** Loops saved as bypassed. An edit that leaves it out keeps the previous one. */
  bypass?: number;
};

/**
 * Linear history for one visit to a preset.
 * Index 0 is the board when the preset was opened.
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
  entries.push(cloneBoardSnapshot({ ...snapshot, bypass: snapshot.bypass ?? current?.bypass }));
  return { entries, index: entries.length - 1 };
}
