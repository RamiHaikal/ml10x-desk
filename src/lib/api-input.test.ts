import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { layoutRequest, revisionQuery, revisionRequest } from "./api-input.ts";

describe("layout request", () => {
  it("accepts a bank, preset, and layout", () => {
    const parsed = layoutRequest({
      bank: 1,
      preset: 2,
      positions: { 0: { x: 10, y: 20 } },
      benched: [4],
      revision: 3,
    });
    assert.ok(parsed);
    assert.equal(parsed.bank, 1);
    assert.equal(parsed.preset, 2);
    assert.deepEqual(parsed.layout.positions, { 0: { x: 10, y: 20 } });
    assert.deepEqual(parsed.layout.benched, [4]);
    assert.equal(parsed.layout.revision, 3);
  });

  it("rejects a bank or preset outside the layout range", () => {
    assert.equal(layoutRequest({ bank: 256, preset: 0, positions: {} }), null);
    assert.equal(layoutRequest({ bank: 0, preset: -1, positions: {} }), null);
    assert.equal(layoutRequest({ bank: "1", preset: 0, positions: {} }), null);
  });

  it("rejects a body that is not a layout", () => {
    assert.equal(layoutRequest(null), null);
    assert.equal(layoutRequest([]), null);
    assert.equal(layoutRequest({ bank: 0, preset: 0 }), null);
    assert.equal(layoutRequest({ bank: 0, preset: 0, positions: "nope" }), null);
    assert.equal(layoutRequest({ bank: 0, preset: 0, positions: {}, benched: [300] }), null);
  });

  it("accepts the older bare position map", () => {
    const parsed = layoutRequest({ bank: 0, preset: 3, 4: { x: 1, y: 2 } });
    assert.ok(parsed);
    assert.deepEqual(parsed.layout.positions, { 4: { x: 1, y: 2 } });
    assert.equal(parsed.layout.benched, null);
  });
});

describe("revision query", () => {
  it("reads bank and preset from the search string", () => {
    assert.deepEqual(revisionQuery(new URLSearchParams("bank=2&preset=7")), { bank: 2, preset: 7 });
  });

  it("rejects missing or out-of-range values", () => {
    assert.equal(revisionQuery(new URLSearchParams("")), null);
    assert.equal(revisionQuery(new URLSearchParams("bank=abc&preset=1")), null);
    assert.equal(revisionQuery(new URLSearchParams("bank=1")), null);
    assert.equal(revisionQuery(new URLSearchParams("bank=-4&preset=1")), null);
  });
});

describe("revision request", () => {
  const connections = [{ from: 4, to: 5, engaged: true }];

  it("accepts a bank, preset, name, and wiring", () => {
    const parsed = revisionRequest({ bank: 1, preset: 2, name: "Clean  ", connections });
    assert.ok(parsed);
    assert.equal(parsed.name, "Clean");
    assert.deepEqual(parsed.connections, connections);
  });

  it("defaults a missing name to an empty string", () => {
    const parsed = revisionRequest({ bank: 0, preset: 0, connections: [] });
    assert.ok(parsed);
    assert.equal(parsed.name, "");
    assert.deepEqual(parsed.connections, []);
  });

  it("rejects bad wiring, a bad name, or a bad index", () => {
    assert.equal(revisionRequest({ bank: 0, preset: 0, connections: "no" }), null);
    assert.equal(revisionRequest({ bank: 0, preset: 0, connections: [{ from: 99, to: 1, engaged: true }] }), null);
    assert.equal(
      revisionRequest({ bank: 0, preset: 0, name: 4, connections }),
      null,
    );
    assert.equal(revisionRequest({ bank: 999, preset: 0, connections }), null);
    assert.equal(revisionRequest({ bank: 0, preset: 0, connections: new Array(49).fill(connections[0]) }), null);
  });
});
