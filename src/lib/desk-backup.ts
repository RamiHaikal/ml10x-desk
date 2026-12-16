/**
 * The desk's own backup file. It is not Morningstar's editor backup.
 * A file can hold the pedal, the local desk, or both. Restore applies the
 * sections the user picks.
 */

import { boardLayoutFromUnknown, isLayoutIndex, type BoardLayout } from "./board-layout.ts";
import { cleanPresetName, type Connection, type MatrixRow } from "./ml10x-memory.ts";
import { libraryFromUnknown, type PedalLibrary } from "./pedal-library.ts";
import { connectionsFromUnknown } from "./preset-revision.ts";
import type { CapturedPedal, CapturedPreset } from "./ml10x-session.ts";
import { isSynthThemeId, type SynthThemeId } from "./synth-theme.ts";

export const DESK_BACKUP_FORMAT = "ml10x-desk-backup";
export const DESK_BACKUP_VERSION = 1;

export type BackupConnector = {
  id: number;
  name: string;
  shortName: string;
  inputName: string;
  outputName: string;
};

export type PedalBackup = {
  firmware: string | null;
  uuid: string | null;
  midiChannel: number | null;
  deviceId: number | null;
  inputSplit: boolean | null;
  loopBypassPersistent: boolean | null;
  includeInTrails: [number, number] | null;
  connectors: BackupConnector[];
  presets: CapturedPreset[];
};

export type BackupLayout = {
  bank: number;
  preset: number;
  layout: BoardLayout;
};

export type BackupRevision = {
  bank: number;
  preset: number;
  savedAt: number;
  name: string;
  connections: Connection[];
};

export type DeskPreferences = {
  synthTheme: SynthThemeId | null;
  hiddenConnectorNames: number[];
};

/** What SQLite holds. Preferences live in the browser and are added when the file is saved. */
export type StoredDesk = {
  library: PedalLibrary;
  layouts: BackupLayout[];
  revisions: BackupRevision[];
};

export type DeskBackupSection = StoredDesk & {
  preferences: DeskPreferences;
};

export type DeskBackupFile = {
  format: typeof DESK_BACKUP_FORMAT;
  version: typeof DESK_BACKUP_VERSION;
  createdAt: string;
  pedal: PedalBackup | null;
  desk: DeskBackupSection | null;
};

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function integerIn(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function optionalText(value: unknown, limit: number) {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > limit) return undefined;
  return value;
}

function slotIndex(bank: unknown, preset: unknown) {
  return integerIn(bank, 0, 3) && integerIn(preset, 0, 127);
}

function connectorFromUnknown(value: unknown): BackupConnector | null {
  const item = record(value);
  if (!item || !integerIn(item.id, 0, 13)) return null;
  if (typeof item.name !== "string" || typeof item.shortName !== "string") return null;
  if (typeof item.inputName !== "string" || typeof item.outputName !== "string") return null;
  if (item.name.length > 16 || item.shortName.length > 2 || item.inputName.length > 16 || item.outputName.length > 16) {
    return null;
  }
  return {
    id: item.id as number,
    name: item.name,
    shortName: item.shortName,
    inputName: item.inputName,
    outputName: item.outputName,
  };
}

function presetFromUnknown(value: unknown): CapturedPreset | null {
  const item = record(value);
  if (!item || !slotIndex(item.bank, item.preset) || typeof item.name !== "string" || typeof item.advanced !== "boolean") {
    return null;
  }
  const connections = connectionsFromUnknown(item.connections);
  if (!connections) return null;
  const trail = (trailValue: unknown) => (trailValue === null || integerIn(trailValue, 0, 127) ? trailValue : undefined);
  const tipTrails = trail(item.tipTrails);
  const ringTrails = trail(item.ringTrails);
  if (tipTrails === undefined || ringTrails === undefined) return null;
  let bypass: number | null = null;
  if (item.bypass !== undefined && item.bypass !== null) {
    if (!integerIn(item.bypass, 0, 0x1fffff)) return null;
    bypass = item.bypass as number;
  }
  const matrix = matrixFromUnknown(item.matrix);
  if (matrix === undefined) return null;
  return {
    bank: item.bank as number,
    preset: item.preset as number,
    name: cleanPresetName(item.name),
    advanced: item.advanced,
    tipTrails: tipTrails as number | null,
    ringTrails: ringTrails as number | null,
    connections,
    bypass,
    matrix,
  };
}

function matrixFromUnknown(value: unknown): MatrixRow[] | null | undefined {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length !== 16) return undefined;
  const rows: MatrixRow[] = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length < 3) return undefined;
    if (!integerIn(entry[0], 0, 127) || !integerIn(entry[1], 0, 127) || !integerIn(entry[2], 0, 127)) return undefined;
    rows.push([entry[0], entry[1], entry[2]]);
  }
  return rows;
}

export function pedalBackupFromUnknown(value: unknown): PedalBackup | null {
  const item = record(value);
  if (!item) return null;
  const firmware = optionalText(item.firmware, 64);
  const uuid = optionalText(item.uuid, 64);
  if (firmware === undefined || uuid === undefined) return null;
  if (item.midiChannel !== null && !integerIn(item.midiChannel, 0, 16)) return null;
  if (item.deviceId !== null && !integerIn(item.deviceId, 0, 16)) return null;
  if (item.inputSplit !== null && typeof item.inputSplit !== "boolean") return null;
  if (item.loopBypassPersistent !== null && typeof item.loopBypassPersistent !== "boolean") return null;
  let includeInTrails: [number, number] | null = null;
  if (item.includeInTrails !== null) {
    if (!Array.isArray(item.includeInTrails) || item.includeInTrails.length < 2) return null;
    if (!integerIn(item.includeInTrails[0], 0, 127) || !integerIn(item.includeInTrails[1], 0, 127)) return null;
    includeInTrails = [item.includeInTrails[0], item.includeInTrails[1]];
  }
  if (!Array.isArray(item.connectors) || item.connectors.length !== 14) return null;
  const connectors = item.connectors.flatMap((entry) => {
    const connector = connectorFromUnknown(entry);
    return connector ? [connector] : [];
  });
  if (connectors.length !== 14 || new Set(connectors.map((connector) => connector.id)).size !== 14) return null;
  if (!Array.isArray(item.presets)) return null;
  const presets: CapturedPreset[] = [];
  const seen = new Set<string>();
  for (const entry of item.presets) {
    const preset = presetFromUnknown(entry);
    if (!preset) return null;
    const key = `${preset.bank}.${preset.preset}`;
    if (seen.has(key)) return null;
    seen.add(key);
    presets.push(preset);
  }
  return {
    firmware,
    uuid,
    midiChannel: item.midiChannel as number | null,
    deviceId: item.deviceId as number | null,
    inputSplit: item.inputSplit as boolean | null,
    loopBypassPersistent: item.loopBypassPersistent as boolean | null,
    includeInTrails,
    connectors,
    presets,
  };
}

function layoutEntry(value: unknown): BackupLayout | null {
  const item = record(value);
  if (!item || typeof item.bank !== "number" || typeof item.preset !== "number") return null;
  if (!isLayoutIndex(item.bank) || !isLayoutIndex(item.preset)) return null;
  const layout = boardLayoutFromUnknown({
    positions: item.positions,
    benched: item.benched,
    revision: item.revision,
  });
  if (!layout) return null;
  return { bank: item.bank, preset: item.preset, layout };
}

function revisionEntry(value: unknown): BackupRevision | null {
  const item = record(value);
  if (!item || typeof item.bank !== "number" || typeof item.preset !== "number") return null;
  if (!isLayoutIndex(item.bank) || !isLayoutIndex(item.preset)) return null;
  if (typeof item.savedAt !== "number" || !Number.isFinite(item.savedAt)) return null;
  if (typeof item.name !== "string") return null;
  const connections = connectionsFromUnknown(item.connections);
  if (!connections) return null;
  return {
    bank: item.bank,
    preset: item.preset,
    savedAt: item.savedAt,
    name: cleanPresetName(item.name),
    connections,
  };
}

export function preferencesFromUnknown(value: unknown): DeskPreferences | null {
  const item = record(value);
  if (!item) return null;
  if (item.synthTheme !== null && (typeof item.synthTheme !== "string" || !isSynthThemeId(item.synthTheme))) return null;
  if (!Array.isArray(item.hiddenConnectorNames)) return null;
  const hiddenConnectorNames = new Set<number>();
  for (const id of item.hiddenConnectorNames) {
    if (!integerIn(id, 0, 13)) return null;
    hiddenConnectorNames.add(id);
  }
  return {
    synthTheme: item.synthTheme as SynthThemeId | null,
    hiddenConnectorNames: [...hiddenConnectorNames].sort((left, right) => left - right),
  };
}

export function storedDeskFromUnknown(value: unknown): StoredDesk | null {
  const item = record(value);
  if (!item) return null;
  const library = libraryFromUnknown(item.library);
  if (!library || !Array.isArray(item.layouts) || !Array.isArray(item.revisions)) return null;
  const layouts: BackupLayout[] = [];
  const layoutKeys = new Set<string>();
  for (const entry of item.layouts) {
    const layout = layoutEntry(entry);
    if (!layout) return null;
    const key = `${layout.bank}.${layout.preset}`;
    if (layoutKeys.has(key)) return null;
    layoutKeys.add(key);
    layouts.push(layout);
  }
  const revisions: BackupRevision[] = [];
  for (const entry of item.revisions) {
    const revision = revisionEntry(entry);
    if (!revision) return null;
    revisions.push(revision);
  }
  return { library, layouts, revisions };
}

export function deskSectionFromUnknown(value: unknown): DeskBackupSection | null {
  const stored = storedDeskFromUnknown(value);
  const item = record(value);
  if (!stored || !item) return null;
  const preferences = preferencesFromUnknown(item.preferences);
  if (!preferences) return null;
  return { ...stored, preferences };
}

export function backupFileFromUnknown(value: unknown): DeskBackupFile | null {
  const item = record(value);
  if (!item || item.format !== DESK_BACKUP_FORMAT || item.version !== DESK_BACKUP_VERSION) return null;
  if (typeof item.createdAt !== "string" || item.createdAt.length === 0 || item.createdAt.length > 40) return null;
  const pedal = item.pedal === null ? null : pedalBackupFromUnknown(item.pedal);
  const desk = item.desk === null ? null : deskSectionFromUnknown(item.desk);
  if (item.pedal !== null && !pedal) return null;
  if (item.desk !== null && !desk) return null;
  if (!pedal && !desk) return null;
  return { format: DESK_BACKUP_FORMAT, version: DESK_BACKUP_VERSION, createdAt: item.createdAt, pedal, desk };
}

export function pedalBackupFromCapture(capture: CapturedPedal): PedalBackup {
  const include = capture.includeInTrails;
  return {
    firmware: capture.firmware,
    uuid: capture.uuid,
    midiChannel: capture.midiChannel,
    deviceId: capture.deviceId,
    inputSplit: capture.inputSplit,
    loopBypassPersistent: capture.loopBypassPersistent,
    includeInTrails: include && include.length >= 2 ? [include[0] & 0x7f, include[1] & 0x7f] : null,
    connectors: capture.connectors.map((connector) => ({
      id: connector.id,
      name: connector.name,
      shortName: connector.shortName,
      inputName: connector.inputName,
      outputName: connector.outputName,
    })),
    presets: capture.presets.map((preset) => ({
      ...preset,
      connections: preset.connections.map((connection) => ({ ...connection })),
    })),
  };
}

export function buildBackupFile(options: {
  createdAt: string;
  pedal: PedalBackup | null;
  desk: DeskBackupSection | null;
}): DeskBackupFile {
  return {
    format: DESK_BACKUP_FORMAT,
    version: DESK_BACKUP_VERSION,
    createdAt: options.createdAt,
    pedal: options.pedal,
    desk: options.desk,
  };
}

/** The on-disk shape. Layouts are flat so a file can be read without the nested store type. */
export function backupFileJson(file: DeskBackupFile) {
  return {
    format: file.format,
    version: file.version,
    createdAt: file.createdAt,
    pedal: file.pedal,
    desk: file.desk
      ? {
          library: file.desk.library,
          layouts: file.desk.layouts.map(layoutRecord),
          revisions: file.desk.revisions,
          preferences: file.desk.preferences,
        }
      : null,
  };
}

/** Flatten a stored layout so the file lists bank, preset, and the arrangement together. */
export function layoutRecord(entry: BackupLayout) {
  return {
    bank: entry.bank,
    preset: entry.preset,
    positions: entry.layout.positions,
    benched: entry.layout.benched,
    revision: entry.layout.revision,
  };
}
