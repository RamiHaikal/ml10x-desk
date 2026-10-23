import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { playgroundCatalog, playgroundImageUrl, playgroundPedal } from "./pedal-playground.ts";

describe("pedal playground catalog", () => {
  it("maps a catalog record to a pedal and its photo", () => {
    const pedal = playgroundPedal({ Brand: "Boss", Name: "GE-7", Width: 2.9, Height: 4.7, Image: "boss-ge-7.png" });
    assert.equal(pedal?.id, "playground:boss-ge-7.png");
    assert.equal(pedal?.brand, "Boss");
    assert.equal(pedal?.name, "GE-7");
    assert.equal(pedal?.image, playgroundImageUrl("boss-ge-7.png"));
  });

  it("drops records that have no name or photo", () => {
    const pedals = playgroundCatalog([{ Brand: "Boss" }, { Name: "GE-7", Image: "boss-ge-7.png" }, { Name: "  ", Image: "x.png" }]);
    assert.deepEqual(
      pedals.map((pedal) => pedal.name),
      ["GE-7"],
    );
  });
});
