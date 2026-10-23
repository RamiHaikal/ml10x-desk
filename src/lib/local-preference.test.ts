import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as channel from "./channel-preference.ts";
import * as names from "./connection-names.ts";
import * as theme from "./synth-theme.ts";
import { installDocument, installWindow, memoryStorage } from "./testing/fake-dom.ts";

// One instance per module: V8 coverage only credits the first URL of a module,
// so a cache-busted import would leave the real file looking untested.

describe("channel preference", () => {
  it("defaults to channel 1 with no window", () => {
    assert.equal(channel.getChannelSnapshot(), 1);
    assert.equal(channel.getChannelServerSnapshot(), 1);
  });

  it("reads a stored channel once a window exists", () => {
    const restore = installWindow(memoryStorage({ "ml10x-desk.channel": "7" }));
    try {
      assert.equal(channel.getChannelSnapshot(), 7);
    } finally {
      restore();
    }
  });

  it("stores a new channel and notifies subscribers once per change", () => {
    const storage = memoryStorage();
    const restore = installWindow(storage);
    try {
      let calls = 0;
      const off = channel.subscribeChannel(() => {
        calls += 1;
      });
      channel.setStoredChannel(5);
      assert.equal(storage.getItem("ml10x-desk.channel"), "5");
      assert.equal(channel.getChannelSnapshot(), 5);
      assert.equal(calls, 1);
      off();
      channel.setStoredChannel(6);
      assert.equal(calls, 1);
    } finally {
      restore();
    }
  });
});

describe("synth theme", () => {
  it("knows the four ids and falls back for unknown ones", () => {
    assert.equal(theme.SYNTH_THEMES.length, 4);
    assert.equal(theme.isSynthThemeId("phosphor"), true);
    assert.equal(theme.isSynthThemeId("spectral"), false);
    assert.equal(theme.isSynthThemeId(null), false);
    assert.equal(theme.synthThemeById("neon").name, "Neon");
    assert.equal(theme.getSynthThemeSnapshot(), "wavetable");
    assert.equal(theme.getSynthThemeServerSnapshot(), "wavetable");
  });

  it("applies, hydrates, and drops an unknown stored id", () => {
    const storage = memoryStorage();
    const restoreWindow = installWindow(storage);
    const doc = installDocument();
    try {
      let calls = 0;
      const off = theme.subscribeSynthTheme(() => {
        calls += 1;
      });
      theme.applySynthTheme("faceplate");
      assert.equal(doc.document.documentElement.dataset.synth, "faceplate");
      assert.equal(storage.getItem("ml10x-desk.synth-theme"), "faceplate");
      assert.equal(theme.getSynthThemeSnapshot(), "faceplate");
      assert.equal(calls, 1);

      storage.setItem("ml10x-desk.synth-theme", "neon");
      theme.hydrateSynthTheme();
      assert.equal(doc.document.documentElement.dataset.synth, "neon");
      assert.equal(theme.getSynthThemeSnapshot(), "neon");

      storage.setItem("ml10x-desk.synth-theme", "spectral");
      theme.hydrateSynthTheme();
      assert.equal(storage.getItem("ml10x-desk.synth-theme"), null);
      assert.equal(theme.getSynthThemeSnapshot(), "neon");
      off();
    } finally {
      doc.restore();
      restoreWindow();
    }
  });
});

describe("connection name visibility", () => {
  it("starts with an empty server snapshot", () => {
    assert.deepEqual(names.getHiddenConnectionNamesServer(), []);
  });

  it("hides and shows names, persisting the list", () => {
    const storage = memoryStorage({ "ml10x-desk.connection-name-hidden": "[3,1,99]" });
    const restore = installWindow(storage);
    try {
      assert.deepEqual(names.getHiddenConnectionNames(), [1, 3]);
      assert.equal(names.connectionNameShown(names.getHiddenConnectionNames(), 3), false);

      let calls = 0;
      const off = names.subscribeConnectionNames(() => {
        calls += 1;
      });
      names.setConnectionNameShown(4, false);
      assert.deepEqual(names.getHiddenConnectionNames(), [1, 3, 4]);
      assert.equal(storage.getItem("ml10x-desk.connection-name-hidden"), "[1,3,4]");

      names.setConnectionNameShown(3, true);
      assert.deepEqual(names.getHiddenConnectionNames(), [1, 4]);
      assert.equal(calls, 2);

      off();
      names.setConnectionNameShown(1, true);
      assert.equal(calls, 2);
    } finally {
      restore();
    }
  });
});
