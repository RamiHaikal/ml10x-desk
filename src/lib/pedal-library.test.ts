import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EMPTY_PEDAL_LIBRARY,
  pedalsOnConnector,
  searchPedals,
  withAddedPedal,
  withPedal,
  withRemovedPedal,
  withStereoLink,
  withoutStereoLink,
  libraryFromUnknown,
  type Pedal,
} from "./pedal-library.ts";

const timeline: Pedal = { id: "timeline", brand: "Strymon", name: "Timeline", image: "data:image/gif;base64,x" };
const eq: Pedal = { id: "eq", brand: "Boss", name: "GE-7", image: "data:image/gif;base64,y" };

describe("pedal library", () => {
  it("finds a pedal by brand or name", () => {
    const pedals = [timeline, eq];
    assert.deepEqual(searchPedals(pedals, "ge-7").map((pedal) => pedal.id), ["eq"]);
    assert.deepEqual(searchPedals(pedals, "strymon").map((pedal) => pedal.id), ["timeline"]);
    assert.equal(searchPedals(pedals, "missing").length, 0);
  });

  it("keeps pedals on a jack in the order they were added", () => {
    const saved = withPedal(withPedal(EMPTY_PEDAL_LIBRARY, timeline), eq);
    const first = withAddedPedal(saved, 4, "eq");
    const both = withAddedPedal(first, 4, "timeline");
    assert.deepEqual(pedalsOnConnector(both, 4).map((pedal) => pedal.name), ["GE-7", "Timeline"]);
    assert.deepEqual(pedalsOnConnector(both, 10), []);
    const removed = withRemovedPedal(both, 4, 0);
    assert.deepEqual(pedalsOnConnector(removed, 4).map((pedal) => pedal.name), ["Timeline"]);
    assert.equal(withRemovedPedal(removed, 4, 0).assignments["4"], undefined);
    assert.equal(removed.pedals.length, 2);
  });

  it("keeps the chosen chain on the left jack when a stereo link is added", () => {
    const linked = withStereoLink(
      { pedals: [], assignments: { "0": ["eq"], "1": ["timeline"] }, links: [] },
      0,
      1,
      "right",
    );
    assert.deepEqual(linked.links, [{ left: 0, right: 1 }]);
    assert.deepEqual(linked.assignments["0"], ["timeline"]);
    assert.equal(linked.assignments["1"], undefined);
    const split = withoutStereoLink(linked, 1);
    assert.deepEqual(split.links, []);
    assert.deepEqual(split.assignments["0"], ["timeline"]);
    assert.equal(withStereoLink(linked, 0, 2, "left"), linked);
    const input = { pedals: [], assignments: { "10": ["eq"], "11": ["timeline"] }, links: [] };
    assert.equal(withStereoLink(input, 10, 11, "left"), input);
    const output = { pedals: [], assignments: {}, links: [] };
    assert.equal(withStereoLink(output, 12, 13, "right"), output);
  });

  it("loads an older library that has no stereo links", () => {
    const library = libraryFromUnknown({ pedals: [], assignments: { "4": ["eq"] } });
    assert.deepEqual(library?.links, []);
    assert.deepEqual(library?.assignments["4"], ["eq"]);
  });
});
