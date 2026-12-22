import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { boardNodes, canLinkStereo, connectionCardGroups, connectorsInCardOrder, stereoChainChoice, stereoLinksFromUnknown, stereoCardName, stereoPartner, withoutSide } from "./stereo-link.ts";

describe("stereo links", () => {
  it("pairs each tip with its ring", () => {
    assert.equal(stereoPartner(0), 1);
    assert.equal(stereoPartner(1), 0);
    assert.equal(stereoPartner(8), 9);
    assert.equal(stereoPartner(10), 11);
    assert.equal(stereoPartner(13), 12);
    assert.equal(stereoPartner(14), null);
    assert.equal(canLinkStereo(0), true);
    assert.equal(canLinkStereo(9), true);
    assert.equal(canLinkStereo(10), false);
    assert.equal(canLinkStereo(11), false);
    assert.equal(canLinkStereo(12), false);
    assert.equal(canLinkStereo(13), false);
  });

  it("keeps natural pairs and drops any other link", () => {
    assert.deepEqual(stereoLinksFromUnknown([{ left: 0, right: 2 }, { left: 4, right: 5 }, { left: 4, right: 5 }]), [
      { left: 4, right: 5 },
    ]);
    assert.deepEqual(stereoLinksFromUnknown(undefined), []);
  });

  it("asks only when the two jacks have different pedals", () => {
    assert.equal(stereoChainChoice(["eq", "timeline"], ["eq", "timeline"]), "left");
    assert.equal(stereoChainChoice([], []), "left");
    assert.equal(stereoChainChoice(["eq"], []), "left");
    assert.equal(stereoChainChoice([], ["timeline"]), "right");
    assert.equal(stereoChainChoice(["eq"], ["timeline"]), "ask");
    assert.equal(stereoChainChoice(["eq", "timeline"], ["timeline", "eq"]), "ask");
  });

  it("puts input and output ahead of the loops", () => {
    const ordered = connectorsInCardOrder([
      { id: 0, name: "A tip" },
      { id: 10, name: "Input tip" },
      { id: 13, name: "Output ring" },
      { id: 12, name: "Output tip" },
      { id: 11, name: "Input ring" },
    ]);
    assert.deepEqual(
      ordered.map((connector) => connector.name),
      ["Input tip", "Input ring", "Output tip", "Output ring", "A tip"],
    );
    const groups = connectionCardGroups(ordered);
    assert.deepEqual(groups.input.map((connector) => connector.name), ["Input tip", "Input ring"]);
    assert.deepEqual(groups.output.map((connector) => connector.name), ["Output tip", "Output ring"]);
    assert.deepEqual(groups.loops.map((connector) => connector.name), ["A tip"]);
  });

  it("draws one board node for a linked tip and ring", () => {
    const nodes = boardNodes([4, 9, 5], [{ left: 0, right: 1 }]);
    assert.deepEqual(nodes, [
      { tipGroup: 4, ringGroup: 9 },
      { tipGroup: 5, ringGroup: null },
    ]);
    assert.deepEqual(boardNodes([9], [{ left: 0, right: 1 }]), [{ tipGroup: 4, ringGroup: 9 }]);
  });
});

describe("stereo card names", () => {
  it("drops the side word from a jack name", () => {
    assert.equal(withoutSide("TimeLine Left"), "TimeLine");
    assert.equal(withoutSide("R1 R"), "R1");
    assert.equal(withoutSide("Descent (L)"), "Descent");
    assert.equal(withoutSide("Output Tip"), "Output");
    assert.equal(withoutSide("Left"), "Left");
    assert.equal(withoutSide("Rail"), "Rail");
  });

  it("names the pedal once, then stereo", () => {
    assert.equal(stereoCardName("TimeLine Left", "TimeLine Right", ["Timeline"], 4), "TimeLine stereo");
    assert.equal(stereoCardName("R1 L", "r1 r", [], 0), "R1 stereo");
    assert.equal(stereoCardName("MercuryX", "", [], 4), "MercuryX stereo");
  });

  it("falls back to the photos, then the loop", () => {
    assert.equal(stereoCardName("Guitar", "Enzo", ["MercuryX"], 4), "MercuryX stereo");
    assert.equal(stereoCardName("", "", ["Golden Boy", "Katastrophe"], 2), "Golden Boy + Katastrophe stereo");
    assert.equal(stereoCardName("", "", [], 4), "Loop C stereo");
    assert.equal(stereoCardName("", "", [], 12), "Output stereo");
  });
});
