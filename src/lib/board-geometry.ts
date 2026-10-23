/**
 * Wire geometry for the connection board: the curve between a source and a
 * destination port, the point × sits at, and hit-testing along that curve.
 * Pure math, no DOM, so it can be tested without a browser.
 */

import { connectionArrow, connectionArrowEnds } from "./connection-layout.ts";
import { connectionSumSlot, isOutputGroup, type Connection } from "./ml10x-memory.ts";

export type Point = { x: number; y: number };

/** How close the pointer has to be to a wire to count as a hit. */
export const WIRE_HIT = 16;

export function arrowControls(start: Point, end: Point) {
  const bend = Math.max(42, Math.abs(end.x - start.x) * 0.45);
  const direction = end.x >= start.x ? 1 : -1;
  return {
    controlStart: { x: start.x + bend * direction, y: start.y },
    controlEnd: { x: end.x - bend * direction, y: end.y },
  };
}

export function arrowMidpoint(start: Point, end: Point) {
  const { controlStart, controlEnd } = arrowControls(start, end);
  return {
    x: 0.125 * start.x + 0.375 * controlStart.x + 0.375 * controlEnd.x + 0.125 * end.x,
    y: 0.125 * start.y + 0.375 * controlStart.y + 0.375 * controlEnd.y + 0.125 * end.y,
  };
}

export function cubicPoint(start: Point, end: Point, t: number) {
  const { controlStart, controlEnd } = arrowControls(start, end);
  const u = 1 - t;
  return {
    x: u * u * u * start.x + 3 * u * u * t * controlStart.x + 3 * u * t * t * controlEnd.x + t * t * t * end.x,
    y: u * u * u * start.y + 3 * u * u * t * controlStart.y + 3 * u * t * t * controlEnd.y + t * t * t * end.y,
  };
}

/** Distance from a point to the curve, including the midpoint where × sits. */
export function distanceToConnection(point: Point, start: Point, end: Point) {
  const mid = arrowMidpoint(start, end);
  let best = Math.hypot(point.x - mid.x, point.y - mid.y);
  for (let step = 0; step <= 24; step++) {
    const sample = cubicPoint(start, end, step / 24);
    const distance = Math.hypot(point.x - sample.x, point.y - sample.y);
    if (distance < best) best = distance;
  }
  return best;
}

export function portKey(side: "in" | "out", group: number, sumSlot?: 0 | 1) {
  if (side === "in" && isOutputGroup(group)) return `in:${group}:${sumSlot === 1 ? 1 : 0}`;
  return `${side}:${group}`;
}

type Ports = Record<string, Point>;

/**
 * The drawn curve for one connection. Identical routes (same source, destination,
 * and Output sum input) are offset so they do not sit on top of each other.
 */
export function connectionPath(
  connection: Connection,
  connections: readonly Connection[],
  ports: Ports,
) {
  const start = ports[portKey("out", connection.from)];
  const end = ports[portKey("in", connection.to, connectionSumSlot(connection))];
  if (!start || !end) return null;
  const twins = connections.filter(
    (item) =>
      item.from === connection.from &&
      item.to === connection.to &&
      connectionSumSlot(item) === connectionSumSlot(connection),
  );
  const offset = (twins.indexOf(connection) - (twins.length - 1) / 2) * 12;
  const ends = connectionArrowEnds(
    { x: start.x, y: start.y + offset },
    { x: end.x, y: end.y + offset },
  );
  return {
    start,
    end,
    curveStart: ends.start,
    curveEnd: ends.end,
    path: connectionArrow(ends.start, ends.end),
    mid: arrowMidpoint(ends.start, ends.end),
  };
}

/** Index of the wire nearest to a stage point, or null when none is close enough. */
export function nearestWireIndex(
  point: Point,
  connections: readonly Connection[],
  ports: Ports,
  threshold = WIRE_HIT,
) {
  let best: number | null = null;
  let bestDistance = threshold;
  for (let index = 0; index < connections.length; index++) {
    const drawn = connectionPath(connections[index], connections, ports);
    if (!drawn) continue;
    const distance = distanceToConnection(point, drawn.curveStart, drawn.curveEnd);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}
