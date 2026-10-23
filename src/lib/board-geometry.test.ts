import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  arrowControls,
  arrowMidpoint,
  connectionPath,
  cubicPoint,
  distanceToConnection,
  nearestWireIndex,
  portKey,
  WIRE_HIT,
} from "./board-geometry.ts";
import type { Connection } from "./ml10x-memory.ts";

const START = { x: 0, y: 0 };
const END = { x: 200, y: 0 };
const PORTS = {
  "out:4": { x: 0, y: 0 },
  "in:5": { x: 200, y: 0 },
  "out:6": { x: 0, y: 100 },
  "in:7": { x: 200, y: 100 },
  "in:2:1": { x: 200, y: 40 },
};

function close(actual: number, expected: number, tolerance = 0.5) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

describe("wire geometry", () => {
  it("bends a horizontal arrow through the middle", () => {
    const controls = arrowControls(START, END);
    assert.deepEqual(controls.controlStart, { x: 90, y: 0 });
    assert.deepEqual(controls.controlEnd, { x: 110, y: 0 });
    const mid = arrowMidpoint(START, END);
    close(mid.x, 100);
    close(mid.y, 0);
    const half = cubicPoint(START, END, 0.5);
    close(half.x, 100);
    close(half.y, 0);
  });

  it("mirrors the bend when the wire runs right to left", () => {
    const controls = arrowControls(END, START);
    assert.deepEqual(controls.controlStart, { x: 110, y: 0 });
    assert.deepEqual(controls.controlEnd, { x: 90, y: 0 });
    close(arrowMidpoint(END, START).x, 100);
  });

  it("measures distance to the curve and to the midpoint", () => {
    close(distanceToConnection({ x: 100, y: 10 }, START, END), 10);
    close(distanceToConnection({ x: 0, y: 0 }, START, END), 0);
    assert.equal(WIRE_HIT, 16);
  });

  it("keys output sum inputs apart from the main input", () => {
    assert.equal(portKey("out", 4), "out:4");
    assert.equal(portKey("in", 5), "in:5");
    assert.equal(portKey("in", 2), "in:2:0");
    assert.equal(portKey("in", 2, 1), "in:2:1");
  });

  it("draws a path between two measured ports", () => {
    const connection: Connection = { from: 4, to: 5, engaged: true };
    const drawn = connectionPath(connection, [connection], PORTS);
    assert.ok(drawn);
    assert.equal(drawn.start, PORTS["out:4"]);
    assert.equal(drawn.end, PORTS["in:5"]);
    assert.match(drawn.path, /^M/);
    close(drawn.mid.x, 100, 3);
  });

  it("returns null when a port has not been measured", () => {
    const connection: Connection = { from: 9, to: 5, engaged: true };
    assert.equal(connectionPath(connection, [connection], PORTS), null);
    assert.equal(nearestWireIndex({ x: 0, y: 0 }, [connection], PORTS), null);
  });

  it("offsets duplicate routes so both are reachable", () => {
    const first: Connection = { from: 4, to: 5, engaged: true };
    const second: Connection = { from: 4, to: 5, engaged: false };
    const pair = [first, second];
    const one = connectionPath(first, pair, PORTS);
    const two = connectionPath(second, pair, PORTS);
    assert.ok(one && two);
    close(one.mid.y, -6, 3);
    close(two.mid.y, 6, 3);
    assert.notEqual(one.path, two.path);
  });

  it("uses the trail sum port when the connection asks for it", () => {
    const connection: Connection = { from: 4, to: 2, engaged: true, sumSlot: 1 };
    const drawn = connectionPath(connection, [connection], PORTS);
    assert.ok(drawn);
    assert.equal(drawn.end, PORTS["in:2:1"]);
  });

  it("finds the nearest wire and ignores points past the threshold", () => {
    const top: Connection = { from: 4, to: 5, engaged: true };
    const bottom: Connection = { from: 6, to: 7, engaged: true };
    const wires = [top, bottom];
    assert.equal(nearestWireIndex({ x: 100, y: 5 }, wires, PORTS), 0);
    assert.equal(nearestWireIndex({ x: 100, y: 95 }, wires, PORTS), 1);
    assert.equal(nearestWireIndex({ x: 100, y: 50 }, wires, PORTS), null);
  });
});
