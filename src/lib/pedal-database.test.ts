import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  appendPresetRevision,
  openPedalDatabase,
  pedalDatabasePath,
  readConnectionLayout,
  readDeskArchive,
  readPedalLibrary,
  readPresetRevisions,
  replaceDeskArchive,
  writeConnectionLayout,
  writePedalLibrary,
} from "./pedal-database.ts";
import type { Connection } from "./ml10x-memory.ts";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ml10x-pedals-"));
const database = openPedalDatabase(path.join(directory, "pedals.sqlite"));

after(() => {
  database.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("pedal database", () => {
  it("keeps the desk file in the project data folder unless the desktop app sets a folder", () => {
    const previous = process.env.ML10X_DATA_DIR;
    delete process.env.ML10X_DATA_DIR;
    assert.equal(pedalDatabasePath(), path.join(process.cwd(), "data", "ml10x-desk.sqlite"));
    process.env.ML10X_DATA_DIR = `  ${directory}  `;
    try {
      assert.equal(pedalDatabasePath(), path.join(directory, "ml10x-desk.sqlite"));
    } finally {
      if (previous === undefined) delete process.env.ML10X_DATA_DIR;
      else process.env.ML10X_DATA_DIR = previous;
    }
  });

  it("stores a pedal and the jack it is set on", () => {
    writePedalLibrary(database, {
      pedals: [{ id: "timeline", brand: "Strymon", name: "Timeline", image: "data:image/webp;base64,abc" }],
      assignments: { "1": "timeline" },
    });
    const library = readPedalLibrary(database);
    assert.equal(library.pedals[0]?.name, "Timeline");
    assert.equal(library.pedals[0]?.image, "data:image/webp;base64,abc");
    assert.deepEqual(library.assignments["1"], ["timeline"]);
  });

  it("keeps several pedals on one jack in the order they were saved", () => {
    writePedalLibrary(database, {
      pedals: [
        { id: "eq", brand: "Boss", name: "GE-7", image: "data:image/webp;base64,a" },
        { id: "timeline", brand: "Strymon", name: "Timeline", image: "data:image/webp;base64,b" },
      ],
      assignments: { "4": ["eq", "timeline"] },
    });
    assert.deepEqual(readPedalLibrary(database).assignments["4"], ["eq", "timeline"]);
  });

  it("keeps an older single-pedal jack as the first pedal in the chain", () => {
    const file = path.join(directory, "legacy.sqlite");
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE pedals (id TEXT PRIMARY KEY, brand TEXT NOT NULL, name TEXT NOT NULL, image TEXT NOT NULL);
      CREATE TABLE assignments (connector_id INTEGER PRIMARY KEY, pedal_id TEXT NOT NULL);
    `);
    legacy.prepare("INSERT INTO pedals (id, brand, name, image) VALUES (?, ?, ?, ?)").run("eq", "Boss", "GE-7", "data:image/webp;base64,a");
    legacy.prepare("INSERT INTO assignments (connector_id, pedal_id) VALUES (?, ?)").run(2, "eq");
    legacy.close();
    const upgraded = openPedalDatabase(file);
    assert.deepEqual(readPedalLibrary(upgraded).assignments["2"], ["eq"]);
    upgraded.close();
  });

  it("drops a jack that points at a pedal the library does not have", () => {
    writePedalLibrary(database, {
      pedals: [],
      assignments: { "4": "missing" },
    });
    assert.deepEqual(readPedalLibrary(database), { pedals: [], assignments: {}, links: [] });
  });

  it("stores a stereo link on the left jack and leaves the right jack empty", () => {
    writePedalLibrary(database, {
      pedals: [{ id: "guitar", brand: "", name: "Guitar", image: "data:image/webp;base64,g" }],
      assignments: { "0": ["guitar"] },
      links: [{ left: 0, right: 1 }, { left: 0, right: 2 }],
    });
    const library = readPedalLibrary(database);
    assert.deepEqual(library.links, [{ left: 0, right: 1 }]);
    assert.deepEqual(library.assignments["0"], ["guitar"]);
    assert.equal(library.assignments["1"], undefined);
  });

  it("stores a board arrangement per bank and preset without touching the pedal library", () => {
    writePedalLibrary(database, {
      pedals: [{ id: "timeline", brand: "Strymon", name: "Timeline", image: "data:image/webp;base64,abc" }],
      assignments: { "4": ["timeline"] },
      links: [],
    });
    writeConnectionLayout(database, 0, 3, {
      positions: { 0: { x: 16, y: 20 }, 4: { x: 180, y: 20 } },
      benched: [9, 5],
      revision: 4,
    });
    writeConnectionLayout(database, 0, 3, {
      positions: { 0: { x: 16, y: 24 } },
      benched: null,
      revision: 5,
    });
    const stored = readConnectionLayout(database, 0, 3);
    assert.equal(stored?.layout.revision, 5);
    assert.equal(stored?.layout.benched, null);
    assert.deepEqual(stored?.layout.positions[0], { x: 16, y: 24 });
    assert.equal(readConnectionLayout(database, 1, 0), null);
    writePedalLibrary(database, { pedals: [], assignments: {}, links: [] });
    assert.equal(readConnectionLayout(database, 0, 3)?.layout.revision, 5);
    assert.deepEqual(readPedalLibrary(database), { pedals: [], assignments: {}, links: [] });
  });

  it("keeps the wiring a save replaced, newest first, and leaves the pedal library alone", () => {
    const older: Connection[] = [{ from: 0, to: 4, engaged: true }];
    const newer: Connection[] = [{ from: 0, to: 2, engaged: true, sumSlot: 1 }];
    appendPresetRevision(database, 0, 3, older, { name: "Old", savedAt: 1_000 });
    appendPresetRevision(database, 0, 3, newer, { name: "New", savedAt: 2_000 });
    appendPresetRevision(database, 0, 3, newer, { name: "New", savedAt: 3_000 });
    appendPresetRevision(database, 0, 3, newer, { name: "Renamed", savedAt: 3_500 });
    const stored = readPresetRevisions(database, 0, 3);
    assert.equal(stored.length, 3);
    assert.equal(stored[0]?.savedAt, 3_500);
    assert.equal(stored[0]?.name, "Renamed");
    assert.deepEqual(stored[1]?.connections, newer);
    assert.equal(stored[2]?.name, "Old");
    appendPresetRevision(database, 1, 0, [], { savedAt: 4_000 });
    assert.equal(readPresetRevisions(database, 1, 0)[0]?.connections.length, 0);
    assert.equal(readPresetRevisions(database, 0, 3).length, 3);
    writePedalLibrary(database, { pedals: [], assignments: {}, links: [] });
    assert.equal(readPresetRevisions(database, 0, 3).length, 3);
  });

  it("drops the oldest wiring once a preset has more than 20 earlier saves", () => {
    for (let index = 0; index < 21; index += 1) {
      appendPresetRevision(
        database,
        2,
        1,
        Array.from({ length: index + 1 }, (_, wire) => ({ from: wire % 12, to: (wire % 12) + 1, engaged: true })),
        { name: `Take ${index}`, savedAt: index },
      );
    }
    const stored = readPresetRevisions(database, 2, 1);
    assert.equal(stored.length, 20);
    assert.equal(stored[0]?.connections.length, 21);
    assert.equal(stored.at(-1)?.connections.length, 2);
  });

  it("reads a row that was stored before preset names were kept", () => {
    const file = path.join(directory, "unnamed-revisions.sqlite");
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE preset_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bank INTEGER NOT NULL,
        preset INTEGER NOT NULL,
        saved_at INTEGER NOT NULL,
        connections TEXT NOT NULL
      );
    `);
    legacy.prepare("INSERT INTO preset_revisions (bank, preset, saved_at, connections) VALUES (?, ?, ?, ?)").run(
      0,
      1,
      9,
      JSON.stringify([{ from: 0, to: 4, engaged: true }]),
    );
    legacy.close();
    const upgraded = openPedalDatabase(file);
    const stored = readPresetRevisions(upgraded, 0, 1);
    assert.equal(stored[0]?.name, "");
    assert.equal(stored[0]?.connections[0]?.to, 4);
    upgraded.close();
  });

  it("replaces the library, layouts, and earlier saves from a backup", () => {
    writePedalLibrary(database, {
      pedals: [{ id: "old", brand: "Boss", name: "DS-1", image: "data:image/webp;base64,old" }],
      assignments: { "0": ["old"] },
      links: [],
    });
    const restored = replaceDeskArchive(database, {
      library: {
        pedals: [{ id: "timeline", brand: "Strymon", name: "Timeline", image: "data:image/webp;base64,new" }],
        assignments: { "4": ["timeline"] },
        links: [],
      },
      layouts: [{ bank: 1, preset: 2, layout: { positions: { 4: { x: 8, y: 9 } }, benched: [2], revision: 4 } }],
      revisions: [
        { bank: 1, preset: 2, savedAt: 1, name: "First", connections: [] },
        { bank: 1, preset: 2, savedAt: 2, name: "Second", connections: [{ from: 4, to: 5, engaged: true }] },
      ],
    });
    assert.equal(restored.library.pedals.some((pedal) => pedal.id === "old"), false);
    assert.equal(restored.library.pedals[0]?.name, "Timeline");
    assert.equal(restored.layouts[0]?.layout.revision, 4);
    assert.equal(readDeskArchive(database).revisions.at(-1)?.name, "Second");
  });
});
