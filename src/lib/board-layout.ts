export type BoardPoint = { x: number; y: number };

export type BoardLayout = {
  positions: Record<number, BoardPoint>;
  benched: number[] | null;
  revision: number;
};

const MAX_COORD = 100_000;
const MAX_ENTRIES = 64;

export function isLayoutIndex(value: number) {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

function pointFromUnknown(value: unknown): BoardPoint | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const point = value as { x?: unknown; y?: unknown };
  if (typeof point.x !== "number" || typeof point.y !== "number") return null;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return {
    x: Math.min(MAX_COORD, Math.max(0, point.x)),
    y: Math.min(MAX_COORD, Math.max(0, point.y)),
  };
}

export function positionsFromUnknown(value: unknown): Record<number, BoardPoint> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const positions: Record<number, BoardPoint> = {};
  for (const [key, point] of Object.entries(value)) {
    if (Object.keys(positions).length >= MAX_ENTRIES) break;
    const group = Number(key);
    if (!isLayoutIndex(group)) continue;
    const parsed = pointFromUnknown(point);
    if (parsed) positions[group] = parsed;
  }
  return positions;
}

function benchedFromUnknown(value: unknown): number[] | null | undefined {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) return undefined;
  if (!value.every((item) => typeof item === "number" && isLayoutIndex(item))) return undefined;
  return [...value];
}

function revisionFromUnknown(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000_000) return 0;
  return value;
}

/** Accepts a saved `{ positions, benched, revision }` or an older bare position map. */
export function boardLayoutFromUnknown(value: unknown): BoardLayout | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { positions?: unknown; benched?: unknown; revision?: unknown };
  const wrapped = "positions" in record || "benched" in record || "revision" in record;
  if (!wrapped) {
    const positions = positionsFromUnknown(value);
    if (Object.keys(positions).length === 0) return null;
    return { positions, benched: null, revision: 0 };
  }
  if (
    record.positions !== undefined &&
    (typeof record.positions !== "object" || record.positions === null || Array.isArray(record.positions))
  ) {
    return null;
  }
  const benched = benchedFromUnknown(record.benched);
  if (benched === undefined) return null;
  return {
    positions: positionsFromUnknown(record.positions),
    benched,
    revision: revisionFromUnknown(record.revision),
  };
}

function samePositions(left: Record<number, BoardPoint>, right: Record<number, BoardPoint>) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => {
    const group = Number(key);
    return left[group]?.x === right[group]?.x && left[group]?.y === right[group]?.y;
  });
}

function sameBench(left: number[] | null, right: number[] | null) {
  if (left === null || right === null) return left === right;
  if (left.length !== right.length) return false;
  return left.every((group, index) => group === right[index]);
}

function hasSavedArrangement(layout: BoardLayout) {
  return Object.keys(layout.positions).length > 0 || layout.benched !== null;
}

/** Pick the arrangement to keep. A browser copy that has never been revisioned wins when it differs. */
export function chooseBoardLayout(local: BoardLayout, remote: BoardLayout): BoardLayout {
  if (local.revision > remote.revision) return local;
  const positionsDiffer = !samePositions(local.positions, remote.positions);
  const benchDiffers = local.benched !== null && !sameBench(local.benched, remote.benched);
  if (local.revision === 0 && hasSavedArrangement(local) && (positionsDiffer || benchDiffers)) {
    return { ...local, revision: remote.revision + 1 };
  }
  return remote;
}

export function boardLayoutsFromUnknown(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { bank?: unknown; preset?: unknown };
    if (typeof row.bank !== "number" || typeof row.preset !== "number") return [];
    if (!isLayoutIndex(row.bank) || !isLayoutIndex(row.preset)) return [];
    const layout = boardLayoutFromUnknown(item);
    if (!layout) return [];
    return [{ bank: row.bank, preset: row.preset, layout }];
  });
}
