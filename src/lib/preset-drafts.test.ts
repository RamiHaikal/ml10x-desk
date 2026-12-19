import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  dropPresetDraft,
  getPresetDrafts,
  keepPresetDraft,
  readPresetDraft,
  subscribePresetDrafts,
} from "./preset-drafts.ts";

const draft = (uuid: string, bank: number, preset: number) => ({
  uuid,
  bank,
  preset,
  name: "Edited",
  connections: [{ from: 0, to: 4, engaged: true }],
  bypass: 0,
});

describe("preset drafts", () => {
  afterEach(() => {
    for (const item of getPresetDrafts()) dropPresetDraft(item);
  });

  it("keeps one draft per preset, in bank order", () => {
    keepPresetDraft(draft("a", 1, 3));
    keepPresetDraft(draft("a", 0, 9));
    keepPresetDraft({ ...draft("a", 1, 3), name: "Again" });
    assert.deepEqual(
      getPresetDrafts().map((item) => [item.bank, item.preset, item.name]),
      [
        [0, 9, "Edited"],
        [1, 3, "Again"],
      ],
    );
  });

  it("does not offer one pedal's draft to another", () => {
    keepPresetDraft(draft("a", 0, 1));
    assert.equal(readPresetDraft({ uuid: "b", bank: 0, preset: 1 }), undefined);
  });

  it("holds a copy of the wiring, including an emptied one", () => {
    const edited = draft("a", 0, 1);
    keepPresetDraft(edited);
    edited.connections.length = 0;
    assert.equal(readPresetDraft(edited)?.connections.length, 1);
    keepPresetDraft(edited);
    assert.equal(readPresetDraft(edited)?.connections.length, 0);
  });

  it("tells listeners only when something changed", () => {
    let calls = 0;
    const stop = subscribePresetDrafts(() => {
      calls += 1;
    });
    dropPresetDraft(draft("a", 0, 1));
    assert.equal(calls, 0);
    keepPresetDraft(draft("a", 0, 1));
    dropPresetDraft(draft("a", 0, 1));
    assert.equal(calls, 2);
    stop();
  });
});
