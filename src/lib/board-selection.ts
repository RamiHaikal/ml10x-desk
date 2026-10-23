export type SelectionPoint = { x: number; y: number };

export type SelectionRect = { x: number; y: number; width: number; height: number };

export type SelectionBox = SelectionRect & { id: number };

export function selectionRect(start: SelectionPoint, end: SelectionPoint): SelectionRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function groupsInside(rect: SelectionRect, boxes: readonly SelectionBox[]) {
  return boxes
    .filter(
      (box) =>
        rect.x < box.x + box.width &&
        rect.x + rect.width > box.x &&
        rect.y < box.y + box.height &&
        rect.y + rect.height > box.y,
    )
    .map((box) => box.id);
}

/** Move every selected pedal by the anchor's delta, stopping at the top-left edge together. */
export function movedSelection(
  origins: Record<number, SelectionPoint>,
  anchor: number,
  next: SelectionPoint,
): Record<number, SelectionPoint> {
  const origin = origins[anchor];
  if (!origin) return {};
  let dx = next.x - origin.x;
  let dy = next.y - origin.y;
  for (const point of Object.values(origins)) {
    dx = Math.max(dx, 8 - point.x);
    dy = Math.max(dy, 8 - point.y);
  }
  const moved: Record<number, SelectionPoint> = {};
  for (const [id, point] of Object.entries(origins)) {
    moved[Number(id)] = { x: point.x + dx, y: point.y + dy };
  }
  return moved;
}
