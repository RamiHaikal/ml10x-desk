import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseOutput } from "./midi-output.ts";

const pedal = { id: "a", name: "Morningstar ML10X" };
const other = { id: "b", name: "Morningstar MC6 Pro" };
const none = { current: null, picked: null, connected: false };

describe("MIDI output choice", () => {
  it("goes back to the ML10X after another device stood in for it", () => {
    const standIn = chooseOutput([other], { ...none, current: "a" });
    assert.equal(standIn, "b");
    assert.equal(chooseOutput([other, pedal], { ...none, current: standIn }), "a");
  });

  it("keeps a port the person picked, and an open connection", () => {
    assert.equal(chooseOutput([pedal, other], { ...none, picked: "b" }), "b");
    assert.equal(chooseOutput([pedal, other], { current: "b", picked: "a", connected: true }), "b");
  });

  it("has nothing to choose from an empty list", () => {
    assert.equal(chooseOutput([], none), null);
  });
});
