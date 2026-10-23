import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BYPASS_VALUE,
  ENGAGE_VALUE,
  LOOPS,
  allLoops,
  bankChange,
  encode,
  formatBytes,
  loopEngage,
  loopToggle,
  muteMessage,
  programChange,
  recallMessages,
  scrollPreset,
} from "./ml10x-map.ts";

describe("ML10X published map", () => {
  it("maps banks 1–4 to CC 0 values 0–3 and sends that before the program change", () => {
    for (const bank of [1, 2, 3, 4]) {
      const message = bankChange(bank);
      assert.equal(message.controller, 0);
      assert.equal(message.value, bank - 1);
    }

    const recall = recallMessages(3, 12, true);
    assert.deepEqual(
      recall.map((message) => message.type),
      ["cc", "pc"],
    );
    assert.equal(recall[0].type === "cc" && recall[0].value, 2);
    assert.equal(recall[1].type === "pc" && recall[1].program, 12);

    const sameBank = recallMessages(3, 13, false);
    assert.equal(sameBank.length, 1);
    assert.equal(sameBank[0].type, "pc");
  });

  it("encodes channel 1 and channel 16 without SysEx", () => {
    assert.equal(formatBytes(encode(1, bankChange(1))), "B0 00 00");
    assert.equal(formatBytes(encode(16, bankChange(4))), "BF 00 03");
    assert.equal(formatBytes(encode(1, programChange(0))), "C0 00");
    assert.equal(formatBytes(encode(16, programChange(127))), "CF 7F");

    const bytes = recallMessages(2, 40, true).flatMap((message) => encode(5, message));
    assert.equal(bytes.includes(0xf0), false);
    assert.equal(bytes.includes(0xf7), false);
  });

  it("covers all-loops, scroll, and mute", () => {
    assert.deepEqual(allLoops(true), {
      type: "cc",
      controller: 4,
      value: ENGAGE_VALUE,
      summary: "Engage all loops",
    });
    assert.equal(allLoops(false).value, BYPASS_VALUE);
    assert.ok(allLoops(true).value >= 64 && allLoops(true).value <= 127);
    assert.ok(allLoops(false).value >= 0 && allLoops(false).value <= 63);
    assert.equal(scrollPreset("up").controller, 5);
    assert.equal(scrollPreset("down").controller, 6);
    assert.equal(muteMessage("mute").controller, 7);
    assert.equal(muteMessage("unmute").controller, 8);
    assert.equal(muteMessage("toggle").controller, 9);
  });

  it("maps A tip through E ring to CC 10–19 and toggle CC 20–29", () => {
    assert.deepEqual(
      LOOPS.map((loop) => [loop.engageCc, loop.toggleCc]),
      [
        [10, 20],
        [11, 21],
        [12, 22],
        [13, 23],
        [14, 24],
        [15, 25],
        [16, 26],
        [17, 27],
        [18, 28],
        [19, 29],
      ],
    );
    assert.equal(loopEngage(LOOPS[0], true).value, 127);
    assert.equal(loopEngage(LOOPS[9], false).controller, 19);
    assert.equal(loopEngage(LOOPS[9], false).value, 0);
    assert.equal(loopToggle(LOOPS[4]).controller, 24);
  });

  it("rejects values outside the published ranges", () => {
    assert.throws(() => bankChange(0));
    assert.throws(() => bankChange(5));
    assert.throws(() => programChange(-1));
    assert.throws(() => programChange(128));
    assert.throws(() => encode(0, programChange(1)));
    assert.throws(() => encode(17, programChange(1)));
  });
});
