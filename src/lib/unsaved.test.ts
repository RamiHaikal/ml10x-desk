import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { isRestoring, setRestoring, setUnsaved, unsavedEntries } from "./unsaved.ts";

const save = async () => ({ ok: true, text: "Saved." });

describe("unsaved work", () => {
  afterEach(() => {
    setUnsaved("photos", null);
    setUnsaved("controller", null);
    setRestoring(false);
  });

  it("lists what is waiting, photos first, and forgets what was saved", () => {
    setUnsaved("controller", { label: "Controller settings: 1 change", pedal: true, save });
    setUnsaved("photos", { label: "Pedal photos", pedal: false, save });
    assert.deepEqual(
      unsavedEntries().map((entry) => entry.label),
      ["Pedal photos", "Controller settings: 1 change"],
    );
    setUnsaved("photos", null);
    assert.deepEqual(
      unsavedEntries().map((entry) => entry.label),
      ["Controller settings: 1 change"],
    );
  });

  it("knows when a restore is running", () => {
    assert.equal(isRestoring(), false);
    setRestoring(true);
    assert.equal(isRestoring(), true);
  });
});
