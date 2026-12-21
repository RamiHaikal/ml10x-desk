/**
 * Moving pedals to other loops. When the physical board is rewired, every preset
 * still names loops by number, so each one would now route through the wrong
 * pedals. A move says where each loop jack's pedal went; applying it to a backup
 * renumbers presets, controller names, spillover, photos, stereo links, board
 * layouts, earlier saves, and hidden names, and the result is written back with
 * the normal restore.
 *
 * Numbering: presets use groups (Input 0/1, Output 2/3, A–E tip 4–8, A–E ring
 * 9–13). Controller settings and the desk library use connector ids (A tip 0,
 * A ring 1 … E ring 9, Input 10/11, Output 12/13).
 */

import type { BackupConnector, BackupLayout, BackupRevision, DeskBackupFile, DeskBackupSection, PedalBackup } from "./desk-backup.ts";
import type { BoardLayout, BoardPoint } from "./board-layout.ts";
import {
  connectionsFromDumpMatrix,
  connectorIdForGroup,
  DUMP_BIT_FOR_GROUP,
  DUMP_ROW_FOR_GROUP,
  groupForConnector,
  sameConnectionSet,
  type Connection,
  type MatrixRow,
} from "./ml10x-memory.ts";
import type { CapturedPreset } from "./ml10x-session.ts";
import type { PedalLibrary } from "./pedal-library.ts";
import type { StereoLink } from "./stereo-link.ts";

export const LOOP_LETTERS = ["A", "B", "C", "D", "E"] as const;
export const LOOP_GROUPS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;

/** Index is the old group, value the new one. Groups 0–3 (Input, Output) never move. */
export type JackMove = readonly number[];

export function identityMove(): number[] {
  return Array.from({ length: 14 }, (_, group) => group);
}

export function isLoopGroup(group: number) {
  return group >= 4 && group <= 13;
}

export function isTip(group: number) {
  return group >= 4 && group <= 8;
}

/** 0 for loop A through 4 for loop E. */
export function loopIndex(group: number) {
  return isTip(group) ? group - 4 : group - 9;
}

export function tipOf(loop: number) {
  return 4 + loop;
}

export function ringOf(loop: number) {
  return 9 + loop;
}

export function jackLabel(group: number) {
  if (!isLoopGroup(group)) return `Port ${group}`;
  return `${LOOP_LETTERS[loopIndex(group)]} ${isTip(group) ? "tip" : "ring"}`;
}

export function moveGroup(move: JackMove, group: number) {
  return group >= 0 && group < move.length ? move[group] : group;
}

/** Connector-id view of a group move. */
export function moveConnector(move: JackMove, connectorId: number) {
  const group = groupForConnector(connectorId);
  if (group === null) return connectorId;
  return connectorIdForGroup(moveGroup(move, group)) ?? connectorId;
}

export function isIdentity(move: JackMove) {
  return move.every((target, group) => target === group);
}

/**
 * A usable move: Input and Output stay, every loop jack lands on exactly one
 * loop jack, and a stereo pair (given by its tip group) lands tip on tip and
 * ring on ring of one loop.
 */
export function validMove(move: JackMove, stereoTips: readonly number[]) {
  if (move.length !== 14) return false;
  for (let group = 0; group < 4; group += 1) if (move[group] !== group) return false;
  const targets = new Set<number>();
  for (const group of LOOP_GROUPS) {
    const target = move[group];
    if (!isLoopGroup(target) || targets.has(target)) return false;
    targets.add(target);
  }
  return stereoTips.every((tip) => {
    const ring = ringOf(loopIndex(tip));
    return isTip(move[tip]) && move[ring] === ringOf(loopIndex(move[tip]));
  });
}

function sourceOf(move: JackMove, target: number) {
  return move.findIndex((value) => value === target);
}

/**
 * Put one mono pedal on another jack. Whatever was going there takes this
 * pedal's place. Refused (null) when that jack is held by a stereo pedal.
 */
export function withMonoMove(move: JackMove, group: number, target: number, stereoTips: readonly number[]): number[] | null {
  if (!isLoopGroup(group) || !isLoopGroup(target)) return null;
  const next = [...move];
  const other = sourceOf(move, target);
  if (other === group) return next;
  if (other < 0) return null;
  const otherLoop = loopIndex(other);
  if (stereoTips.includes(tipOf(otherLoop))) return null;
  next[other] = move[group];
  next[group] = target;
  return next;
}

/** Put a stereo pedal (by its tip group) on another loop. What was going there swaps in, tip to tip and ring to ring. */
export function withStereoMove(move: JackMove, tip: number, targetLoop: number): number[] | null {
  if (!isTip(tip) || targetLoop < 0 || targetLoop > 4) return null;
  const ring = ringOf(loopIndex(tip));
  const next = [...move];
  const fromTip = move[tip];
  const fromRing = move[ring];
  const toTip = tipOf(targetLoop);
  const toRing = ringOf(targetLoop);
  if (fromTip === toTip) return next;
  const otherTip = sourceOf(move, toTip);
  const otherRing = sourceOf(move, toRing);
  if (otherTip < 0 || otherRing < 0) return null;
  next[otherTip] = fromTip;
  next[otherRing] = fromRing;
  next[tip] = toTip;
  next[ring] = toRing;
  return next;
}

/** Move bits 4–13 of a jack mask. Bits 0–3 and anything above 13 stay where they are. */
export function moveMaskBits(mask: number, move: JackMove) {
  let next = mask & ~0x3ff0;
  for (const group of LOOP_GROUPS) {
    if ((mask & (1 << group)) !== 0) next |= 1 << moveGroup(move, group);
  }
  return next;
}

function rowBits(row: readonly number[]) {
  return ((row[0] ?? 0) & 0x7f) | (((row[1] ?? 0) & 0x7f) << 7) | (((row[2] ?? 0) & 0x7f) << 14);
}

function bitsRow(bits: number): MatrixRow {
  return [bits & 0x7f, (bits >> 7) & 0x7f, (bits >> 14) & 0x7f];
}

/**
 * Dump fields 48–63 are the pedal's switching matrix (`DUMP_ROW_FOR_GROUP`,
 * `DUMP_BIT_FOR_GROUP`): a loop's send is one row and its return one bit, in
 * the pedal's own order. A move carries each loop's row and bit to the row and
 * bit of the loop it lands on. Input, Output, trail rows, and anything the
 * desk does not know stay where they are.
 */
export function moveMatrix(rows: readonly (readonly number[])[], move: JackMove): MatrixRow[] {
  const rowTarget = new Map<number, number>();
  const bitTarget = new Map<number, number>();
  for (const group of LOOP_GROUPS) {
    rowTarget.set(DUMP_ROW_FOR_GROUP[group], DUMP_ROW_FOR_GROUP[moveGroup(move, group)]);
    bitTarget.set(DUMP_BIT_FOR_GROUP[group], DUMP_BIT_FOR_GROUP[moveGroup(move, group)]);
  }
  const next: MatrixRow[] = rows.map(() => [0, 0, 0]);
  rows.forEach((row, index) => {
    const source = rowBits(row);
    let bits = 0;
    for (let bit = 0; bit < 21; bit += 1) {
      if ((source & (1 << bit)) !== 0) bits |= 1 << (bitTarget.get(bit) ?? bit);
    }
    const target = index <= 15 ? rowTarget.get(index) ?? index : index;
    next[target] = bitsRow(bits);
  });
  return next;
}

export function moveConnections(connections: readonly Connection[], move: JackMove): Connection[] {
  return connections.map((connection) => ({
    ...connection,
    from: moveGroup(move, connection.from),
    to: moveGroup(move, connection.to),
  }));
}

export function movePreset(preset: CapturedPreset, move: JackMove): CapturedPreset {
  return {
    ...preset,
    connections: moveConnections(preset.connections, move),
    bypass: preset.bypass === null ? null : moveMaskBits(preset.bypass, move),
    matrix: preset.matrix ? moveMatrix(preset.matrix, move) : null,
  };
}

export type MoveOptions = {
  /**
   * Move the 2-character screen names with the pedals. Off by default: they are
   * often jack labels ("A+" for A tip), and the pedal shows them for the loops a
   * preset turns on.
   */
  screenNames?: boolean;
};

/** Each connector's names go with its pedal; screen names stay on their jack unless asked. Ids stay in order 0–13. */
export function moveConnectors(connectors: readonly BackupConnector[], move: JackMove, options: MoveOptions = {}): BackupConnector[] {
  const next = connectors.map((connector) => ({ ...connector }));
  for (const connector of connectors) {
    const target = moveConnector(move, connector.id);
    const index = next.findIndex((item) => item.id === target);
    if (index < 0) continue;
    const staying = connectors.find((item) => item.id === target);
    next[index] = {
      ...connector,
      id: target,
      shortName: options.screenNames ? connector.shortName : staying?.shortName ?? connector.shortName,
    };
  }
  return next;
}

/** Field 33 as `[high, low]`; bit N is connector id N. */
export function moveSpillover(mask: readonly [number, number] | null, move: JackMove): [number, number] | null {
  if (!mask) return null;
  const value = ((mask[0] & 0x7f) << 7) | (mask[1] & 0x7f);
  let next = value & ~0x3ff;
  for (let id = 0; id <= 9; id += 1) {
    if ((value & (1 << id)) !== 0) next |= 1 << moveConnector(move, id);
  }
  return [(next >> 7) & 0x7f, next & 0x7f];
}

export function movePedalBackup(pedal: PedalBackup, move: JackMove, options: MoveOptions = {}): PedalBackup {
  return {
    ...pedal,
    includeInTrails: moveSpillover(pedal.includeInTrails, move),
    connectors: moveConnectors(pedal.connectors, move, options),
    presets: pedal.presets.map((preset) => movePreset(preset, move)),
  };
}

export function moveLibrary(library: PedalLibrary, move: JackMove): PedalLibrary {
  const assignments: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(library.assignments)) {
    const id = Number(key);
    const target = Number.isInteger(id) ? moveConnector(move, id) : id;
    assignments[String(target)] = [...ids];
  }
  const links: StereoLink[] = library.links.map((link) => ({
    left: moveConnector(move, link.left),
    right: moveConnector(move, link.right),
  }));
  return { pedals: library.pedals.map((pedal) => ({ ...pedal })), assignments, links };
}

/** Board cards are keyed by group. A pedal's card keeps its place on each preset's board. */
export function moveLayout(layout: BoardLayout, move: JackMove): BoardLayout {
  const positions: Record<number, BoardPoint> = {};
  for (const [key, point] of Object.entries(layout.positions)) {
    positions[moveGroup(move, Number(key))] = { ...point };
  }
  return {
    positions,
    benched: layout.benched ? layout.benched.map((group) => moveGroup(move, group)) : null,
    revision: layout.revision,
  };
}

export function moveDesk(desk: DeskBackupSection, move: JackMove): DeskBackupSection {
  return {
    library: moveLibrary(desk.library, move),
    layouts: desk.layouts.map((entry): BackupLayout => ({ ...entry, layout: moveLayout(entry.layout, move) })),
    revisions: desk.revisions.map((entry): BackupRevision => ({
      ...entry,
      connections: moveConnections(entry.connections, move),
    })),
    preferences: {
      ...desk.preferences,
      hiddenConnectorNames: desk.preferences.hiddenConnectorNames
        .map((id) => moveConnector(move, id))
        .sort((left, right) => left - right),
    },
  };
}

export function moveBackup(file: DeskBackupFile, move: JackMove, options: MoveOptions = {}): DeskBackupFile {
  return {
    ...file,
    pedal: file.pedal ? movePedalBackup(file.pedal, move, options) : null,
    desk: file.desk ? moveDesk(file.desk, move) : null,
  };
}

/** Presets whose wiring touches a loop that moves. */
export function presetsTouched(presets: readonly CapturedPreset[], move: JackMove) {
  const moving = new Set<number>(LOOP_GROUPS.filter((group) => move[group] !== group));
  return presets.filter((preset) =>
    (preset.matrix ? connectionsFromDumpMatrix(preset.matrix) : preset.connections).some(
      (connection) => moving.has(connection.from) || moving.has(connection.to),
    ),
  ).length;
}

/**
 * Check a moved preset against its source: the wires decoded from the moved
 * matrix must be the source's wires with the move applied.
 */
export function movedPresetAgrees(before: CapturedPreset, after: CapturedPreset, move: JackMove) {
  if (!before.matrix || !after.matrix) return sameConnectionSet(moveConnections(before.connections, move), after.connections);
  return sameConnectionSet(
    moveConnections(connectionsFromDumpMatrix(before.matrix), move),
    connectionsFromDumpMatrix(after.matrix),
  );
}

/** Slots whose read-back differs from what was written: wiring, saved loop bypass, or name. */
export function differingSlots(expected: readonly CapturedPreset[], actual: readonly CapturedPreset[]) {
  const byKey = new Map(actual.map((preset) => [`${preset.bank}.${preset.preset}`, preset]));
  return expected.filter((preset) => {
    const found = byKey.get(`${preset.bank}.${preset.preset}`);
    if (!found) return true;
    if (found.name !== preset.name) return true;
    if (preset.bypass !== null && found.bypass !== null && (preset.bypass & 0x3ff0) !== (found.bypass & 0x3ff0)) return true;
    if (preset.matrix && found.matrix) {
      return preset.matrix.some((row, index) => rowBits(row) !== rowBits(found.matrix?.[index] ?? [0, 0, 0]));
    }
    return !sameConnectionSet(preset.connections, found.connections);
  });
}
