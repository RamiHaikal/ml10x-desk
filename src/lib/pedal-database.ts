import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boardLayoutFromUnknown, type BoardLayout } from "./board-layout.ts";
import { cleanPresetName, sameConnectionSet, type Connection } from "./ml10x-memory.ts";
import { connectionsFromUnknown, PRESET_REVISION_LIMIT, type PresetRevision } from "./preset-revision.ts";
import { stereoLinksFromUnknown, type StereoLink } from "./stereo-link.ts";

type PedalRecord = { id: string; brand: string; name: string; image: string };
type PedalLibraryRecord = { pedals: PedalRecord[]; assignments: Record<string, string[]>; links: StereoLink[] };

function libraryFromUnknown(value: unknown): PedalLibraryRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { pedals?: unknown; assignments?: unknown; links?: unknown };
  const pedals = Array.isArray(record.pedals)
    ? record.pedals.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const pedal = item as Partial<PedalRecord>;
        if (typeof pedal.id !== "string" || typeof pedal.name !== "string" || typeof pedal.image !== "string") return [];
        return [{ id: pedal.id, brand: typeof pedal.brand === "string" ? pedal.brand : "", name: pedal.name, image: pedal.image }];
      })
    : [];
  const assignments: Record<string, string[]> = {};
  if (record.assignments && typeof record.assignments === "object" && !Array.isArray(record.assignments)) {
    for (const [key, pedalId] of Object.entries(record.assignments)) {
      const ids = Array.isArray(pedalId) ? pedalId.filter((item) => typeof item === "string") : typeof pedalId === "string" ? [pedalId] : [];
      if (ids.length > 0) assignments[key] = ids;
    }
  }
  return { pedals, assignments, links: stereoLinksFromUnknown(record.links) };
}

const PEDAL_TABLE = `
  CREATE TABLE IF NOT EXISTS pedals (
    id TEXT PRIMARY KEY,
    brand TEXT NOT NULL,
    name TEXT NOT NULL,
    image TEXT NOT NULL
  );
`;

const ASSIGNMENT_TABLE = `
  CREATE TABLE assignments (
    connector_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    pedal_id TEXT NOT NULL,
    PRIMARY KEY (connector_id, position)
  );
`;

const LINK_TABLE = `
  CREATE TABLE IF NOT EXISTS stereo_links (
    left_id INTEGER PRIMARY KEY,
    right_id INTEGER NOT NULL
  );
`;

const LAYOUT_TABLE = `
  CREATE TABLE IF NOT EXISTS connection_layouts (
    bank INTEGER NOT NULL,
    preset INTEGER NOT NULL,
    positions TEXT NOT NULL,
    benched TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (bank, preset)
  );
`;

const PRESET_REVISION_TABLE = `
  CREATE TABLE IF NOT EXISTS preset_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bank INTEGER NOT NULL,
    preset INTEGER NOT NULL,
    saved_at INTEGER NOT NULL,
    connections TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS preset_revisions_bank_preset ON preset_revisions (bank, preset, id DESC);
`;

export function pedalDatabasePath() {
  const configured = process.env.ML10X_DATA_DIR?.trim();
  const directory = configured ? configured : path.join(process.cwd(), "data");
  return path.join(directory, "ml10x-desk.sqlite");
}

function assignmentColumns(database: DatabaseSync) {
  return database.prepare("PRAGMA table_info(assignments)").all().flatMap((row: unknown) => {
    const record = row as { name?: unknown };
    return typeof record.name === "string" ? [record.name] : [];
  });
}

function tableColumns(database: DatabaseSync, table: string) {
  return database.prepare(`PRAGMA table_info(${table})`).all().flatMap((row: unknown) => {
    const record = row as { name?: unknown };
    return typeof record.name === "string" ? [record.name] : [];
  });
}

/** The first table was created before names were stored. Add the column on the open connection. */
function ensureRevisionNameColumn(database: DatabaseSync) {
  if (tableColumns(database, "preset_revisions").includes("name")) return;
  database.exec("ALTER TABLE preset_revisions ADD COLUMN name TEXT NOT NULL DEFAULT ''");
}

export function openPedalDatabase(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec(PEDAL_TABLE);
  database.exec(LINK_TABLE);
  database.exec(LAYOUT_TABLE);
  database.exec(PRESET_REVISION_TABLE);
  ensureRevisionNameColumn(database);
  const columns = assignmentColumns(database);
  if (columns.length === 0) {
    database.exec(ASSIGNMENT_TABLE);
  } else if (!columns.includes("position")) {
    database.exec(`
      CREATE TABLE assignments_ordered (
        connector_id INTEGER NOT NULL,
        position INTEGER NOT NULL,
        pedal_id TEXT NOT NULL,
        PRIMARY KEY (connector_id, position)
      );
      INSERT INTO assignments_ordered (connector_id, position, pedal_id)
      SELECT connector_id, 0, pedal_id FROM assignments;
      DROP TABLE assignments;
      ALTER TABLE assignments_ordered RENAME TO assignments;
    `);
  }
  return database;
}

export function readPedalLibrary(database: DatabaseSync) {
  const pedals = database.prepare("SELECT id, brand, name, image FROM pedals ORDER BY brand, name").all();
  const rows = database.prepare("SELECT connector_id, pedal_id FROM assignments ORDER BY connector_id, position").all();
  const assignments: Record<string, string[]> = {};
  for (const row of rows) {
    const record = row as { connector_id?: unknown; pedal_id?: unknown };
    if (typeof record.connector_id !== "number" || typeof record.pedal_id !== "string") continue;
    const key = String(record.connector_id);
    assignments[key] = [...(assignments[key] ?? []), record.pedal_id];
  }
  const linkRows = database.prepare("SELECT left_id, right_id FROM stereo_links ORDER BY left_id").all();
  const links = linkRows.flatMap((row) => {
    const record = row as { left_id?: unknown; right_id?: unknown };
    if (typeof record.left_id !== "number" || typeof record.right_id !== "number") return [];
    return [{ left: record.left_id, right: record.right_id }];
  });
  return libraryFromUnknown({ pedals, assignments, links }) ?? { pedals: [], assignments: {}, links: [] };
}

export function writePedalLibrary(database: DatabaseSync, value: unknown) {
  const library = libraryFromUnknown(value);
  if (!library) throw new Error("Expected a pedal library.");
  const known = new Set(library.pedals.map((pedal) => pedal.id));
  const insertPedal = database.prepare("INSERT INTO pedals (id, brand, name, image) VALUES (?, ?, ?, ?)");
  const insertAssignment = database.prepare("INSERT INTO assignments (connector_id, position, pedal_id) VALUES (?, ?, ?)");
  const insertLink = database.prepare("INSERT INTO stereo_links (left_id, right_id) VALUES (?, ?)");
  database.exec("BEGIN");
  try {
    database.exec("DELETE FROM assignments");
    database.exec("DELETE FROM pedals");
    database.exec("DELETE FROM stereo_links");
    for (const pedal of library.pedals) insertPedal.run(pedal.id, pedal.brand, pedal.name, pedal.image);
    for (const [connector, pedalIds] of Object.entries(library.assignments)) {
      const connectorId = Number(connector);
      if (!Number.isInteger(connectorId)) continue;
      let position = 0;
      for (const pedalId of pedalIds) {
        if (!known.has(pedalId)) continue;
        insertAssignment.run(connectorId, position, pedalId);
        position += 1;
      }
    }
    for (const link of library.links) insertLink.run(link.left, link.right);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return library;
}

let shared: DatabaseSync | null = null;

function sharedDatabase() {
  shared ??= openPedalDatabase(pedalDatabasePath());
  return shared;
}

export function readSharedPedalLibrary() {
  return readPedalLibrary(sharedDatabase());
}

export function writeSharedPedalLibrary(value: unknown) {
  return writePedalLibrary(sharedDatabase(), value);
}

function layoutRow(row: unknown): { bank: number; preset: number; layout: BoardLayout } | null {
  const record = row as { bank?: unknown; preset?: unknown; positions?: unknown; benched?: unknown; revision?: unknown };
  if (typeof record.bank !== "number" || typeof record.preset !== "number") return null;
  if (typeof record.positions !== "string" || typeof record.benched !== "string") return null;
  let positions: unknown;
  let benched: unknown;
  try {
    positions = JSON.parse(record.positions);
    benched = JSON.parse(record.benched);
  } catch {
    return null;
  }
  const layout = boardLayoutFromUnknown({ positions, benched, revision: record.revision });
  if (!layout) return null;
  return { bank: record.bank, preset: record.preset, layout };
}

export function readConnectionLayouts(database: DatabaseSync) {
  const rows = database
    .prepare("SELECT bank, preset, positions, benched, revision FROM connection_layouts ORDER BY bank, preset")
    .all();
  return rows.flatMap((row) => {
    const layout = layoutRow(row);
    return layout ? [layout] : [];
  });
}

export function readConnectionLayout(database: DatabaseSync, bank: number, preset: number) {
  const row = database
    .prepare("SELECT bank, preset, positions, benched, revision FROM connection_layouts WHERE bank = ? AND preset = ?")
    .get(bank, preset);
  return row ? layoutRow(row) : null;
}

export function writeConnectionLayout(database: DatabaseSync, bank: number, preset: number, layout: BoardLayout) {
  database
    .prepare(
      `INSERT INTO connection_layouts (bank, preset, positions, benched, revision)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (bank, preset) DO UPDATE SET
         positions = excluded.positions,
         benched = excluded.benched,
         revision = excluded.revision`,
    )
    .run(bank, preset, JSON.stringify(layout.positions), JSON.stringify(layout.benched), layout.revision);
  return layout;
}

export function readSharedConnectionLayouts() {
  return readConnectionLayouts(sharedDatabase());
}

export function writeSharedConnectionLayout(bank: number, preset: number, layout: BoardLayout) {
  return writeConnectionLayout(sharedDatabase(), bank, preset, layout);
}

function revisionRow(row: unknown): PresetRevision | null {
  const record = row as { id?: unknown; saved_at?: unknown; name?: unknown; connections?: unknown };
  if (typeof record.id !== "number" || typeof record.saved_at !== "number" || typeof record.connections !== "string") {
    return null;
  }
  if (record.name !== undefined && typeof record.name !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.connections);
  } catch {
    return null;
  }
  const connections = connectionsFromUnknown(parsed);
  if (!connections) return null;
  return { id: record.id, savedAt: record.saved_at, name: record.name ?? "", connections };
}

export function readPresetRevisions(database: DatabaseSync, bank: number, preset: number) {
  ensureRevisionNameColumn(database);
  const rows = database
    .prepare(
      `SELECT id, saved_at, name, connections FROM preset_revisions
       WHERE bank = ? AND preset = ? ORDER BY id DESC`,
    )
    .all(bank, preset);
  return rows.flatMap((row) => {
    const revision = revisionRow(row);
    return revision ? [revision] : [];
  });
}

/** Store the name and wiring a Save just replaced. An identical newest row is left as it is. */
export function appendPresetRevision(
  database: DatabaseSync,
  bank: number,
  preset: number,
  connections: readonly Connection[],
  options?: { name?: string; savedAt?: number },
) {
  const name = cleanPresetName(options?.name ?? "");
  const savedAt = options?.savedAt ?? Date.now();
  const current = readPresetRevisions(database, bank, preset);
  if (current[0] && current[0].name === name && sameConnectionSet(current[0].connections, connections)) return current;
  const insert = database.prepare(
    `INSERT INTO preset_revisions (bank, preset, saved_at, connections, name) VALUES (?, ?, ?, ?, ?)`,
  );
  database.exec("BEGIN");
  try {
    insert.run(bank, preset, savedAt, JSON.stringify(connections), name);
    const stale = database
      .prepare(
        `SELECT id FROM preset_revisions WHERE bank = ? AND preset = ? ORDER BY id DESC LIMIT -1 OFFSET ?`,
      )
      .all(bank, preset, PRESET_REVISION_LIMIT);
    const remove = database.prepare("DELETE FROM preset_revisions WHERE id = ?");
    for (const row of stale) {
      const id = (row as { id?: unknown }).id;
      if (typeof id === "number") remove.run(id);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return readPresetRevisions(database, bank, preset);
}

export function readSharedPresetRevisions(bank: number, preset: number) {
  return readPresetRevisions(sharedDatabase(), bank, preset);
}

export function appendSharedPresetRevision(
  bank: number,
  preset: number,
  connections: readonly Connection[],
  name = "",
) {
  return appendPresetRevision(sharedDatabase(), bank, preset, connections, { name });
}

export type ArchiveRevision = {
  bank: number;
  preset: number;
  savedAt: number;
  name: string;
  connections: Connection[];
};

function archiveRevision(row: unknown): ArchiveRevision | null {
  const record = row as { bank?: unknown; preset?: unknown; saved_at?: unknown; name?: unknown; connections?: unknown };
  if (typeof record.bank !== "number" || typeof record.preset !== "number" || typeof record.saved_at !== "number") {
    return null;
  }
  if (typeof record.connections !== "string") return null;
  if (record.name !== undefined && typeof record.name !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.connections);
  } catch {
    return null;
  }
  const connections = connectionsFromUnknown(parsed);
  if (!connections) return null;
  return {
    bank: record.bank,
    preset: record.preset,
    savedAt: record.saved_at,
    name: record.name ?? "",
    connections,
  };
}

export function readArchiveRevisions(database: DatabaseSync) {
  ensureRevisionNameColumn(database);
  const rows = database
    .prepare(
      `SELECT bank, preset, saved_at, name, connections FROM preset_revisions ORDER BY saved_at, id`,
    )
    .all();
  return rows.flatMap((row) => {
    const revision = archiveRevision(row);
    return revision ? [revision] : [];
  });
}

export type DeskArchive = {
  library: ReturnType<typeof readPedalLibrary>;
  layouts: ReturnType<typeof readConnectionLayouts>;
  revisions: ArchiveRevision[];
};

export function readDeskArchive(database: DatabaseSync): DeskArchive {
  return {
    library: readPedalLibrary(database),
    layouts: readConnectionLayouts(database),
    revisions: readArchiveRevisions(database),
  };
}

/** Replace the library, board layouts, and earlier saves. Keeps the newest 20 revisions of each preset. */
export function replaceDeskArchive(database: DatabaseSync, archive: DeskArchive) {
  const groups = new Map<string, ArchiveRevision[]>();
  for (const revision of archive.revisions) {
    const key = `${revision.bank}.${revision.preset}`;
    const list = groups.get(key) ?? [];
    list.push(revision);
    groups.set(key, list);
  }
  const revisions: ArchiveRevision[] = [];
  for (const list of groups.values()) {
    const newest = [...list].sort((left, right) => left.savedAt - right.savedAt).slice(-PRESET_REVISION_LIMIT);
    revisions.push(...newest);
  }
  revisions.sort((left, right) => left.savedAt - right.savedAt || left.bank - right.bank || left.preset - right.preset);
  const insertPedal = database.prepare("INSERT INTO pedals (id, brand, name, image) VALUES (?, ?, ?, ?)");
  const insertAssignment = database.prepare(
    "INSERT INTO assignments (connector_id, position, pedal_id) VALUES (?, ?, ?)",
  );
  const insertLink = database.prepare("INSERT INTO stereo_links (left_id, right_id) VALUES (?, ?)");
  const insertLayout = database.prepare(
    `INSERT INTO connection_layouts (bank, preset, positions, benched, revision) VALUES (?, ?, ?, ?, ?)`,
  );
  const insertRevision = database.prepare(
    `INSERT INTO preset_revisions (bank, preset, saved_at, connections, name) VALUES (?, ?, ?, ?, ?)`,
  );
  const known = new Set(archive.library.pedals.map((pedal) => pedal.id));
  database.exec("BEGIN");
  try {
    database.exec("DELETE FROM assignments");
    database.exec("DELETE FROM pedals");
    database.exec("DELETE FROM stereo_links");
    database.exec("DELETE FROM connection_layouts");
    database.exec("DELETE FROM preset_revisions");
    for (const pedal of archive.library.pedals) insertPedal.run(pedal.id, pedal.brand, pedal.name, pedal.image);
    for (const [connector, pedalIds] of Object.entries(archive.library.assignments)) {
      const connectorId = Number(connector);
      if (!Number.isInteger(connectorId)) continue;
      let position = 0;
      for (const pedalId of pedalIds) {
        if (!known.has(pedalId)) continue;
        insertAssignment.run(connectorId, position, pedalId);
        position += 1;
      }
    }
    for (const link of archive.library.links) insertLink.run(link.left, link.right);
    for (const entry of archive.layouts) {
      insertLayout.run(
        entry.bank,
        entry.preset,
        JSON.stringify(entry.layout.positions),
        JSON.stringify(entry.layout.benched),
        entry.layout.revision,
      );
    }
    for (const revision of revisions) {
      insertRevision.run(revision.bank, revision.preset, revision.savedAt, JSON.stringify(revision.connections), revision.name);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return readDeskArchive(database);
}

export function readSharedDeskArchive() {
  return readDeskArchive(sharedDatabase());
}

export function replaceSharedDeskArchive(archive: DeskArchive) {
  return replaceDeskArchive(sharedDatabase(), archive);
}
