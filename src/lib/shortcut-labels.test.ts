import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getShortcutLabelsServer, shortcutLabelsFor } from "./shortcut-labels.ts";

describe("shortcut labels", () => {
  it("names the Cmd keys on a Mac", () => {
    assert.deepEqual(shortcutLabelsFor("MacIntel"), { undo: "Cmd+Z", redo: "Cmd+Shift+Z" });
  });

  it("names the Ctrl keys everywhere else", () => {
    for (const platform of ["Win32", "Linux x86_64", ""]) {
      assert.deepEqual(shortcutLabelsFor(platform), { undo: "Ctrl+Z", redo: "Ctrl+Y" });
    }
  });

  it("hands React the same object every time", () => {
    assert.equal(shortcutLabelsFor("MacIntel"), shortcutLabelsFor("MacIntel"));
    assert.equal(getShortcutLabelsServer(), shortcutLabelsFor("Win32"));
  });
});
