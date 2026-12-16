import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  backupFileFromUnknown,
  backupFileJson,
  buildBackupFile,
  type DeskBackupSection,
  type PedalBackup,
} from "./desk-backup.ts";

const PRESET = {
  bank: 0,
  preset: 1,
  name: "Clean",
  advanced: false,
  tipTrails: null,
  ringTrails: null,
  connections: [{ from: 4, to: 5, engaged: true }],
};

function connectors() {
  return Array.from({ length: 14 }, (_, id) => ({
    id,
    name: `Loop ${id}`,
    shortName: "",
    inputName: "",
    outputName: "",
  }));
}

function pedal(): PedalBackup {
  return {
    firmware: "1.2.1",
    uuid: "abc",
    midiChannel: 4,
    deviceId: 0,
    inputSplit: false,
    loopBypassPersistent: true,
    includeInTrails: [0, 1],
    connectors: connectors(),
    presets: [PRESET],
  };
}

function desk(): DeskBackupSection {
  return {
    library: { pedals: [], assignments: {}, links: [] },
    layouts: [{ bank: 0, preset: 1, layout: { positions: { 4: { x: 10, y: 20 } }, benched: [], revision: 2 } }],
    revisions: [{ bank: 0, preset: 1, savedAt: 10, name: "Old", connections: [] }],
    preferences: { synthTheme: "neon", hiddenConnectorNames: [3, 1] },
  };
}

describe("desk backup file", () => {
  it("round-trips a pedal section and a desk section", () => {
    const file = buildBackupFile({ createdAt: "2026-12-15T20:00:00.000Z", pedal: pedal(), desk: desk() });
    const parsed = backupFileFromUnknown(backupFileJson(file));
    assert.equal(parsed?.pedal?.presets[0]?.name, "Clean");
    assert.equal(parsed?.pedal?.firmware, "1.2.1");
    assert.equal(parsed?.desk?.layouts[0]?.layout.revision, 2);
    assert.deepEqual(parsed?.desk?.preferences.hiddenConnectorNames, [1, 3]);
    assert.equal(parsed?.desk?.preferences.synthTheme, "neon");
    assert.equal(parsed?.desk?.revisions[0]?.name, "Old");
  });

  it("keeps a desk-only file and rejects a Morningstar backup", () => {
    const file = buildBackupFile({ createdAt: "2026-12-15T20:00:00.000Z", pedal: null, desk: desk() });
    assert.equal(backupFileFromUnknown(backupFileJson(file))?.pedal, null);
    assert.equal(backupFileFromUnknown({ presetData: [] }), null);
    assert.equal(backupFileFromUnknown({ format: "ml10x-desk-backup", version: 1, createdAt: "t", pedal: null, desk: null }), null);
  });

  it("rejects a duplicated preset slot", () => {
    const broken = pedal();
    broken.presets = [PRESET, { ...PRESET }];
    const file = buildBackupFile({ createdAt: "2026-12-15T20:00:00.000Z", pedal: broken, desk: null });
    assert.equal(backupFileFromUnknown(backupFileJson(file)), null);
  });
});
