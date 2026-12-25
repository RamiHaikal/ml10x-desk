/**
 * ML10X editor session, recovered from the official editor's USB conversation.
 * Manufacturer 00 21 24, model 7. A request is 18 bytes. Replies carry a
 * 7-bit length and a trailing XOR checksum. Parameter blocks start with 7F.
 */

export const ML10X_MODEL = 7;

/** Banks and presets the unit stores. A backup reads every slot from one dump. */
export const ML10X_BANK_COUNT = 4;
export const ML10X_PRESETS_PER_BANK = 128;

const HEADER = [0xf0, 0x00, 0x21, 0x24, ML10X_MODEL, 0x00];

export const ENTER_SESSION = [0, 0];
export const LEAVE_SESSION = [0, 1];

export function selectBank(bank: number) {
  return [0, 22, bank & 0x7f];
}

export function selectPreset(preset: number) {
  return [0, 18, preset & 0x7f];
}

/** Official editor Backup. The pedal streams every preset, then a finished message. */
export const REQUEST_BACKUP_DUMP = [0, 32];

/** Sent once the pedal accepts the session. Settings and the current preset, not a full backup. */
export const MEMORY_REQUESTS: readonly (readonly number[])[] = [
  [0, 24],
  [0, 19],
  [0, 21],
  [0, 16],
  [0, 17],
];

export type SysexField = {
  id: number;
  data: number[];
};

export type SysexView = {
  model: number;
  functions: number[];
  fields: SysexField[];
  continued: boolean;
};

export type Connection = {
  from: number;
  to: number;
  engaged: boolean;
  /**
   * Output tip/ring only: which of the two sum inputs this feed uses.
   * 0 = main (signals on this input are averaged), 1 = trail/sum companion.
   * Using both inputs sums them at the jack. Undefined is treated as 0.
   */
  sumSlot?: 0 | 1;
};

export type PresetMemory = {
  bank: number;
  preset: number;
  /** Shown on the unit. Field 32 of the preset save. Up to 12 characters. */
  name: string;
  advanced: boolean | null;
  tipTrails: number | null;
  ringTrails: number | null;
  connections: Connection[];
  /**
   * Field 19, packed the way the dump sends it: three 7-bit bytes.
   * Null when this body did not include that field.
   */
  bypass?: number | null;
  /**
   * Dump fields 48–63. One 3-byte mask per destination, index 0 through 15.
   * Null on a select reply, which lists sources in fields 0–15 instead.
   */
  matrix?: MatrixRow[] | null;
  /** True after the pedal has sent this preset's routing, not only its name. */
  hasBody: boolean;
};

/** One dump-matrix destination: three 7-bit bytes, bits 0–13 naming source jacks. */
export type MatrixRow = [number, number, number];

export type ConnectorMemory = {
  id: number;
  /** Loop name. SysEx field id is the connector id. Up to 16 characters. */
  name: string;
  /** Two characters shown on the unit in simple mode. Field id is connector id + 48. */
  shortName: string;
  /** Send label. Field id is connector id + 64. Up to 16 characters. */
  inputName: string;
  /** Return label. Field id is connector id + 80. Up to 16 characters. */
  outputName: string;
};

export type DeviceMemory = {
  connected: boolean;
  firmware: string | null;
  uuid: string | null;
  midiChannel: number | null;
  deviceId: number | null;
  inputSplit: boolean | null;
  loopBypassPersistent: boolean | null;
  /**
   * Field 33: connector spillover enable mask as `[high, low]` 7-bit bytes.
   * Combined value is `(high << 7) | low`; bit N is connector id N (A tip = 0
   * through Output ring = 13). Matches the official editor’s pack/unpack.
   */
  includeInTrails: number[] | null;
  connectors: ConnectorMemory[];
  presets: PresetMemory[];
  /** Banks whose name list has arrived. Empty names still count as loaded. */
  namedBanks: number[];
  packets: number;
  dumpComplete: boolean;
};

export const GROUP_LABELS: Record<number, string> = {
  0: "Input tip",
  1: "Input ring",
  2: "Output tip",
  3: "Output ring",
  4: "A tip",
  9: "A ring",
  5: "B tip",
  10: "B ring",
  6: "C tip",
  11: "C ring",
  7: "D tip",
  12: "D ring",
  8: "E tip",
  13: "E ring",
};

/** Input tip/ring — signal only leaves these jacks, so the board has no in port. */
export function isInputGroup(group: number) {
  return group === 0 || group === 1;
}

/** Output tip/ring — signal only enters these jacks (two sum inputs, no out port). */
export function isOutputGroup(group: number) {
  return group === 2 || group === 3;
}

/** Resolve which Output sum input a connection uses (main = 0, trail = 1). */
export function connectionSumSlot(connection: Connection) {
  return connection.sumSlot === 1 ? 1 : 0;
}

/**
 * Dual Output sum inputs, splits, and merges need the advanced destination→sources
 * message. A simple Save only stores one outgoing link per source, so a trail feed
 * (or a second wire into the same Output) would be dropped on the pedal.
 */
export function presetNeedsAdvanced(connections: readonly Connection[]) {
  const outgoing = new Map<number, number>();
  const incoming = new Map<number, number>();
  for (const connection of connections) {
    if (connectionSumSlot(connection) === 1) return true;
    outgoing.set(connection.from, (outgoing.get(connection.from) ?? 0) + 1);
    incoming.set(connection.to, (incoming.get(connection.to) ?? 0) + 1);
  }
  for (const count of outgoing.values()) {
    if (count > 1) return true;
  }
  for (const count of incoming.values()) {
    if (count > 1) return true;
  }
  return false;
}

/**
 * Advanced SysEx field id for an Output sum input.
 * Output tip/ring main (normalize) stay on groups 2/3; the trail/sum companion
 * is stored on fields 14/15 (same mapping the official editor uses).
 */
export function outputSumFieldId(group: number, sumSlot: 0 | 1 = 0) {
  if (group === 2) return sumSlot === 1 ? 14 : 2;
  if (group === 3) return sumSlot === 1 ? 15 : 3;
  return null;
}

/** Map an advanced destination field back to a board connection (Output sum slots included). */
/**
 * The value a 1-byte trail field already is, or the value a 2-byte dump field stores.
 * A dump field whose first byte is 0 means 127. Any other first byte keeps the second.
 */
export function logicalTrail(data: readonly number[]): number | null {
  if (data.length === 0) return null;
  if (data.length === 1) return data[0] ?? 0;
  if ((data[0] ?? 0) === 0) return 127;
  return data[1] ?? 0;
}

/** Field 19's three bytes, low byte first. */
export function bypassFromBytes(data: readonly number[]): number | null {
  if (data.length < 3) return null;
  return ((data[2] & 0x7f) << 14) | ((data[1] & 0x7f) << 7) | (data[0] & 0x7f);
}

export function bypassToBytes(value: number): MatrixRow {
  return [value & 0x7f, (value >> 7) & 0x7f, (value >> 14) & 0x7f];
}

/** A loop jack: A–E tip (4–8) or ring (9–13). */
export function isLoopGroup(group: number) {
  return group >= 4 && group <= 13;
}

/**
 * Field 19 as the desk edits it: bit N is jack N, and a set bit is off. The
 * pedal also has bits for the Input and Output jacks, which silence the preset
 * when set. The desk has no control for those, so it reads loops only and
 * writes every other bit as on.
 */
export const LOOP_BYPASS_MASK = 0x3ff0;

/** The loops a preset has saved as bypassed. Simple presets keep theirs on each link. */
export function savedLoopBypass(preset: Pick<PresetMemory, "advanced" | "bypass"> | undefined) {
  if (preset?.advanced !== true) return 0;
  return (preset.bypass ?? 0) & LOOP_BYPASS_MASK;
}

/**
 * The bypass mask a save should send, or undefined to leave the pedal's alone. A
 * preset turning advanced still has the pedal's default mask, which is everything off.
 */
export function bypassToWrite(
  stored: Pick<PresetMemory, "advanced" | "bypass"> | undefined,
  connections: readonly Connection[],
  bypass: number,
) {
  if (stored?.advanced !== true) return presetNeedsAdvanced(connections) ? bypass : undefined;
  return bypass !== savedLoopBypass(stored) ? bypass : undefined;
}

/**
 * Whether a link counts as engaged. Only a loop can be bypassed. The pedal can
 * send a simple link into an output back with its bypass flag set, whatever the
 * save said, so that flag is not compared or shown.
 */
export function linkEngaged(connection: Pick<Connection, "to" | "engaged">) {
  return connection.engaged || !isLoopGroup(connection.to);
}

/** Loops a simple wiring bypasses. The flag on a link belongs to the loop it feeds. */
export function linkBypass(connections: readonly Connection[]) {
  return connections.reduce(
    (mask, connection) => (connection.engaged ? mask : withLoopBypass(mask, connection.to, true)),
    0,
  );
}

/**
 * Keep loop bypass where the save will look for it. A simple preset keeps it on
 * each link, an advanced one in field 19, and advanced links have no flag: the
 * pedal reads them back as engaged. Wiring that crosses over takes its bypass along.
 */
export function settleBypass(connections: readonly Connection[], bypass: number, advanced: boolean) {
  if (advanced) {
    if (connections.every((connection) => connection.engaged)) return { connections: [...connections], bypass };
    return {
      connections: connections.map((connection) => ({ ...connection, engaged: true })),
      bypass: bypass | linkBypass(connections),
    };
  }
  if ((bypass & LOOP_BYPASS_MASK) === 0) return { connections: [...connections], bypass: 0 };
  return {
    connections: connections.map((connection) =>
      isLoopGroup(connection.to) && (bypass & (1 << connection.to)) !== 0
        ? { ...connection, engaged: false }
        : connection,
    ),
    bypass: 0,
  };
}

export function loopsInMask(mask: number) {
  return [4, 5, 6, 7, 8, 9, 10, 11, 12, 13].filter((group) => (mask & (1 << group)) !== 0);
}

export function withLoopBypass(mask: number, group: number, bypassed: boolean) {
  if (!isLoopGroup(group)) return mask;
  return bypassed ? mask | (1 << group) : mask & ~(1 << group);
}

/**
 * Which loops are off on the pedal right now, as far as the desk can tell. The
 * pedal never reports it. With Loop bypass panel on, loading a preset leaves the
 * live state alone; with it off, the preset's saved bypass replaces it.
 */
export function liveBypassAfterLoad(
  current: number,
  memory: Pick<DeviceMemory, "loopBypassPersistent">,
  preset: Pick<PresetMemory, "advanced" | "bypass" | "connections"> | null | undefined,
) {
  if (memory.loopBypassPersistent !== false || !preset) return current;
  if (preset.advanced === true) return savedLoopBypass(preset);
  return linkBypass(preset.connections);
}

/**
 * Dump fields 48–63 are the pedal's switching matrix, not jack numbers: field
 * 48 + row is one destination and bit N of its three 7-bit bytes is one
 * source, both in the order the pedal wires them. Recovered on the
 * maintainer's unit (firmware 1.2.0.251124441) by comparing the masks with
 * the source lists a preset select returns for the same presets. Row 10 is
 * Input tip as a destination, which no preset uses; row 0 and bits 5, 7, 8,
 * and 14 name nothing the desk knows.
 */
export const DUMP_ROW_FOR_GROUP: Readonly<Record<number, number>> = {
  2: 8,
  3: 1,
  4: 15,
  5: 11,
  6: 7,
  7: 2,
  8: 5,
  9: 12,
  10: 13,
  11: 14,
  12: 3,
  13: 4,
};

/** Rows for the Output trail (second sum) inputs. */
export const DUMP_TRAIL_ROW_FOR_OUTPUT: Readonly<Record<number, number>> = { 2: 9, 3: 6 };

export const DUMP_BIT_FOR_GROUP: Readonly<Record<number, number>> = {
  0: 2,
  1: 3,
  4: 1,
  5: 15,
  6: 11,
  7: 13,
  8: 9,
  9: 0,
  10: 4,
  11: 6,
  12: 12,
  13: 10,
};

function invert(map: Readonly<Record<number, number>>) {
  const inverse = new Map<number, number>();
  for (const [key, value] of Object.entries(map)) inverse.set(value, Number(key));
  return inverse;
}

const GROUP_FOR_DUMP_ROW = invert(DUMP_ROW_FOR_GROUP);
const OUTPUT_FOR_TRAIL_ROW = invert(DUMP_TRAIL_ROW_FOR_OUTPUT);
const GROUP_FOR_DUMP_BIT = invert(DUMP_BIT_FOR_GROUP);

/** The jack a dump row feeds, or null for a row the desk does not know. */
export function dumpRowTarget(row: number): { to: number; sumSlot: 0 | 1 } | null {
  const group = GROUP_FOR_DUMP_ROW.get(row);
  if (group !== undefined) return { to: group, sumSlot: 0 };
  const output = OUTPUT_FOR_TRAIL_ROW.get(row);
  if (output !== undefined) return { to: output, sumSlot: 1 };
  return null;
}

/** The jack a dump bit names as a source, or null for a bit the desk does not know. */
export function dumpBitSource(bit: number) {
  return GROUP_FOR_DUMP_BIT.get(bit) ?? null;
}

/** Wires named by a dump matrix. Unknown rows and bits are skipped. */
export function connectionsFromDumpMatrix(rows: readonly (readonly number[])[]): Connection[] {
  const connections: Connection[] = [];
  rows.forEach((row, rowIndex) => {
    if (rowIndex > 15) return;
    const target = dumpRowTarget(rowIndex);
    if (!target) return;
    const mask = (row[0] ?? 0) | ((row[1] ?? 0) << 7) | ((row[2] ?? 0) << 14);
    for (let bit = 0; bit < 21; bit += 1) {
      if ((mask & (1 << bit)) === 0) continue;
      const from = dumpBitSource(bit);
      if (from === null) continue;
      connections.push(
        target.sumSlot === 1
          ? { from, to: target.to, engaged: true, sumSlot: 1 }
          : target.to === 2 || target.to === 3
            ? { from, to: target.to, engaged: true, sumSlot: 0 }
            : { from, to: target.to, engaged: true },
      );
    }
  });
  return connections;
}

export function connectionFromAdvancedField(fieldId: number, source: number): Connection | null {
  if (source === 127 || source < 0 || source > 13) return null;
  if (fieldId === 14) return { from: source, to: 2, engaged: true, sumSlot: 1 };
  if (fieldId === 15) return { from: source, to: 3, engaged: true, sumSlot: 1 };
  if (fieldId === 2) return { from: source, to: 2, engaged: true, sumSlot: 0 };
  if (fieldId === 3) return { from: source, to: 3, engaged: true, sumSlot: 0 };
  if (fieldId >= 0 && fieldId <= 13) return { from: source, to: fieldId, engaged: true };
  return null;
}

/** Whether two connection lists match, ignoring order. */
export function sameConnectionSet(left: readonly Connection[], right: readonly Connection[]) {
  if (left.length !== right.length) return false;
  const key = (connection: Connection) =>
    `${connection.from}:${connection.to}:${linkEngaged(connection) ? 1 : 0}:${connectionSumSlot(connection)}`;
  const counts = new Map<string, number>();
  for (const connection of left) {
    const id = key(connection);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const connection of right) {
    const id = key(connection);
    const next = (counts.get(id) ?? 0) - 1;
    if (next < 0) return false;
    counts.set(id, next);
  }
  return true;
}

const DEFAULT_CONNECTORS = [
  "A tip",
  "A ring",
  "B tip",
  "B ring",
  "C tip",
  "C ring",
  "D tip",
  "D ring",
  "E tip",
  "E ring",
  "Input tip",
  "Input ring",
  "Output tip",
  "Output ring",
];

export function emptyMemory(): DeviceMemory {
  return {
    connected: false,
    firmware: null,
    uuid: null,
    midiChannel: null,
    deviceId: null,
    inputSplit: null,
    loopBypassPersistent: null,
    includeInTrails: null,
    connectors: DEFAULT_CONNECTORS.map((name, id) => ({
      id,
      name,
      shortName: "",
      inputName: "",
      outputName: "",
    })),
    presets: [],
    namedBanks: [],
    packets: 0,
    dumpComplete: false,
  };
}

export function checksum(bytes: number[]) {
  let value = bytes[0] ?? 0;
  const end = bytes.length - 2;
  for (let index = 1; index < end; index += 1) value ^= bytes[index];
  return value & 0x7f;
}

export function buildRequest(functions: readonly number[]) {
  return buildMessage(functions, []);
}

/** The pedal keeps the first 16 characters of a connection name, send name, or return name. */
export const CONNECTOR_NAME_LIMIT = 16;

/** The unit displays 12 characters for a preset name. */
export const PRESET_NAME_LIMIT = 12;

/** Printable ASCII, capped at the preset-name length. Keeps a trailing space so the next character can follow it. */
export function presetNameInput(value: string) {
  let name = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code > 126) continue;
    name += char;
    if (name.length === PRESET_NAME_LIMIT) break;
  }
  return name;
}

/** The name written to the pedal: the input text, without trailing spaces. */
export function cleanPresetName(name: string) {
  return presetNameInput(name).replace(/\s+$/g, "");
}

/** Short names shown on the unit in simple mode are two characters. */
export const CONNECTOR_SHORT_NAME_LIMIT = 2;

export function connectorNameBytes(name: string, limit = CONNECTOR_NAME_LIMIT) {
  const bytes: number[] = [];
  for (const char of name) {
    const code = char.charCodeAt(0);
    if (code < 32 || code > 126) continue;
    bytes.push(code);
    if (bytes.length === limit) break;
  }
  return bytes;
}

function addField(payload: number[], id: number, data: number[]) {
  payload.push(0x7f, id & 0x7f, data.length & 0x7f, ...data.map((byte) => byte & 0x7f));
}

function buildMessage(functions: readonly number[], payload: number[]) {
  const bytes = [...HEADER, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...payload, 0, 0xf7];
  for (let index = 0; index < 8; index += 1) bytes[6 + index] = (functions[index] ?? 0) & 0x7f;
  bytes[bytes.length - 2] = checksum(bytes);
  return bytes;
}

/** The settings message the editor sends when a connector name is saved. */
export function buildControllerSettings(memory: DeviceMemory) {
  const payload: number[] = [];
  const connectors = [...memory.connectors].sort((left, right) => left.id - right.id);
  for (const connector of connectors) addField(payload, connector.id, connectorNameBytes(connector.name));
  for (const connector of connectors) {
    addField(payload, connector.id + 48, connectorNameBytes(connector.shortName, CONNECTOR_SHORT_NAME_LIMIT));
  }
  for (const connector of connectors) addField(payload, connector.id + 64, connectorNameBytes(connector.inputName));
  for (const connector of connectors) addField(payload, connector.id + 80, connectorNameBytes(connector.outputName));
  if (memory.midiChannel !== null) addField(payload, 32, [memory.midiChannel]);
  if (memory.includeInTrails && memory.includeInTrails.length >= 2) {
    addField(payload, 33, memory.includeInTrails.slice(0, 2));
  }
  if (memory.deviceId !== null) addField(payload, 34, [memory.deviceId]);
  if (memory.inputSplit !== null) addField(payload, 35, [memory.inputSplit ? 127 : 0]);
  if (memory.loopBypassPersistent !== null) addField(payload, 36, [memory.loopBypassPersistent ? 127 : 0]);
  return buildMessage([6, 1], payload);
}

export function withoutConnection(connections: readonly Connection[], index: number) {
  return connections.filter((_, item) => item !== index);
}

function normalizedConnection(connection: Connection): Connection | null {
  if (connection.from === connection.to) return null;
  if (connection.from < 0 || connection.from > 13 || connection.to < 0 || connection.to > 13) return null;
  if (isInputGroup(connection.to)) return null;
  if (isOutputGroup(connection.from)) return null;
  const next: Connection = { from: connection.from, to: connection.to, engaged: connection.engaged };
  if (isOutputGroup(connection.to)) next.sumSlot = connectionSumSlot(connection);
  return next;
}

function connectionExists(connections: readonly Connection[], connection: Connection) {
  const sumSlot = isOutputGroup(connection.to) ? connectionSumSlot(connection) : undefined;
  return connections.some(
    (item) =>
      item.from === connection.from &&
      item.to === connection.to &&
      (!isOutputGroup(connection.to) || connectionSumSlot(item) === sumSlot),
  );
}

export function withConnection<T extends readonly Connection[]>(
  connections: T,
  connection: Connection,
  limit = 16,
): T | Connection[] {
  const next = normalizedConnection(connection);
  if (!next) return connections;
  if (connectionExists(connections, next)) return connections;
  if (connections.length >= limit) return connections;
  return [...connections, next];
}

/** Move an existing wire’s endpoints. Keeps engaged state unless the replacement sets it. */
export function replaceConnection<T extends readonly Connection[]>(
  connections: T,
  index: number,
  connection: Connection,
): T | Connection[] {
  if (index < 0 || index >= connections.length) return connections;
  const current = connections[index];
  const next = normalizedConnection({
    ...connection,
    engaged: linkEngaged({ to: connection.to, engaged: connection.engaged ?? current.engaged }),
  });
  if (!next) return connections;
  const rest = withoutConnection(connections, index);
  if (connectionExists(rest, next)) return connections;
  return connections.map((item, itemIndex) => (itemIndex === index ? next : item));
}

function presetTextBytes(name: string) {
  return [...cleanPresetName(name)].map((char) => char.charCodeAt(0));
}

/** Loop and output groups the editor clears when they are not in the simple chain. */
const SIMPLE_CLEAR_GROUPS = [4, 9, 5, 10, 6, 11, 7, 12, 8, 13, 2, 3];

/**
 * The message the editor sends when Save is pressed for the preset that is already open.
 * The third function byte is 127. A 0 there only updates the open editor view and is discarded on reload.
 * The preset number is not in this message; select that preset first.
 * A simple link is stored under its source group, except a link that starts
 * at the input ring, which shares field 0 with the input tip and is marked by a leading 1.
 */
export function buildPreset(preset: PresetMemory) {
  const payload: number[] = [];
  const advanced = preset.advanced === true || presetNeedsAdvanced(preset.connections);
  if (advanced) {
    const byField = new Map<number, number[]>();
    for (const connection of preset.connections) {
      if (connection.to < 0 || connection.to > 13) continue;
      const fieldId = isOutputGroup(connection.to)
        ? outputSumFieldId(connection.to, connectionSumSlot(connection))
        : connection.to;
      if (fieldId === null) continue;
      const sources = byField.get(fieldId) ?? [];
      const source = connection.from & 0x7f;
      if (!sources.includes(source)) sources.push(source);
      byField.set(fieldId, sources);
    }
    for (const [fieldId, sources] of byField) {
      if (sources.length > 0) addField(payload, fieldId, sources);
    }
    if (preset.tipTrails !== null) addField(payload, 16, [preset.tipTrails & 0x7f]);
    if (preset.ringTrails !== null) addField(payload, 17, [preset.ringTrails & 0x7f]);
    // Left out, the pedal keeps the mask it already has.
    if (typeof preset.bypass === "number") addField(payload, 19, bypassToBytes(preset.bypass));
    addField(payload, 32, presetTextBytes(preset.name));
    return buildMessage([6, 2, 127], payload);
  }
  const used = new Set<number>();
  for (const connection of preset.connections) {
    used.add(connection.from);
    used.add(connection.to);
  }
  for (const group of SIMPLE_CLEAR_GROUPS) {
    if (!used.has(group)) addField(payload, group, [group, 127]);
  }
  for (const connection of preset.connections) {
    const flag = linkEngaged(connection) ? 0 : 1;
    const from = connection.from & 0x7f;
    const to = connection.to & 0x7f;
    addField(payload, from === 1 ? 0 : from, [from, to, flag]);
  }
  if (preset.tipTrails !== null) addField(payload, 16, [preset.tipTrails & 0x7f]);
  if (preset.ringTrails !== null) addField(payload, 17, [preset.ringTrails & 0x7f]);
  addField(payload, 20, [0]);
  addField(payload, 32, presetTextBytes(preset.name));
  return buildMessage([6, 0, 127], payload);
}

export function channelLabel(channel: number) {
  if (channel === 0) return "Ignore MIDI";
  if (channel >= 1 && channel <= 16) return `Channel ${channel}`;
  return `Channel ${channel}`;
}

/** Pack field 33’s two bytes into the 14-bit connector mask. */
export function spilloverMaskValue(mask: readonly number[] | null | undefined) {
  if (!mask || mask.length < 2) return 0;
  return ((mask[0] & 0x7f) << 7) | (mask[1] & 0x7f);
}

/** Whether connector id 0–13 is enabled for simple-mode spillover (field 33). */
export function connectorSpilloverEnabled(mask: readonly number[] | null | undefined, connectorId: number) {
  if (connectorId < 0 || connectorId > 13) return false;
  return (spilloverMaskValue(mask) & (1 << connectorId)) !== 0;
}

/** Return a new field-33 `[high, low]` mask with one connector’s spillover bit set or cleared. */
export function withConnectorSpillover(
  mask: readonly number[] | null | undefined,
  connectorId: number,
  enabled: boolean,
) {
  let combined = spilloverMaskValue(mask);
  if (connectorId >= 0 && connectorId <= 13) {
    if (enabled) combined |= 1 << connectorId;
    else combined &= ~(1 << connectorId);
  }
  return [(combined >> 7) & 0x7f, combined & 0x7f];
}

export function groupLabel(group: number) {
  return GROUP_LABELS[group] ?? `Port ${group}`;
}

/** Connection endpoints use group numbers. Connector names are stored by connector id. */
const GROUP_CONNECTOR_ID: Record<number, number> = {
  0: 10,
  1: 11,
  2: 12,
  3: 13,
  4: 0,
  5: 2,
  6: 4,
  7: 6,
  8: 8,
  9: 1,
  10: 3,
  11: 5,
  12: 7,
  13: 9,
};

export function connectorIdForGroup(group: number) {
  const id = GROUP_CONNECTOR_ID[group];
  return id === undefined ? null : id;
}

export function groupForConnector(connectorId: number) {
  const found = Object.entries(GROUP_CONNECTOR_ID).find(([, id]) => id === connectorId);
  return found ? Number(found[0]) : null;
}

export function connectorName(connectors: ConnectorMemory[], group: number) {
  const id = connectorIdForGroup(group);
  const connector = id === null ? undefined : connectors[id];
  const name = connector?.name.trim() ?? "";
  return name || groupLabel(group);
}

function text(data: number[]) {
  return String.fromCharCode(...data.map((byte) => byte & 0x7f))
    .replace(/\u0000/g, "")
    .replace(/\s+$/g, "");
}

function readFields(bytes: number[], start: number): SysexField[] {
  const fields: SysexField[] = [];
  const end = bytes.length - 2;
  let index = start;
  while (index + 2 < end && bytes[index] === 0x7f) {
    const id = bytes[index + 1];
    const length = bytes[index + 2];
    const data = bytes.slice(index + 3, index + 3 + length);
    if (data.length !== length) break;
    fields.push({ id, data });
    index += 3 + length;
  }
  return fields;
}

/**
 * Pull every complete SysEx message out of a MIDI buffer. A dump can deliver
 * two messages in one packet, or a packet that is longer than the length field.
 * `rest` is an unfinished message to keep until the next packet.
 */
export function takeSysexFrames(bytes: number[]): { frames: number[][]; rest: number[] } {
  const frames: number[][] = [];
  let index = 0;
  while (index < bytes.length) {
    if (bytes[index] !== 0xf0) {
      index += 1;
      continue;
    }
    if (index + 16 > bytes.length) return { frames, rest: bytes.slice(index) };
    const length = ((bytes[index + 14] & 0x3f) << 7) | (bytes[index + 15] ?? 0);
    if (length >= 18) {
      if (index + length > bytes.length) return { frames, rest: bytes.slice(index) };
      if (bytes[index + length - 1] === 0xf7) {
        const frame = bytes.slice(index, index + length);
        if (checksum(frame) === frame[frame.length - 2]) {
          frames.push(frame);
          index += length;
          continue;
        }
      }
    }
    let end = -1;
    for (let scan = index + 1; scan < bytes.length; scan += 1) {
      if (bytes[scan] === 0xf0) break;
      if (bytes[scan] === 0xf7) {
        end = scan;
        break;
      }
    }
    if (end < 0) return { frames, rest: bytes.slice(index) };
    const frame = bytes.slice(index, end + 1);
    if (frame.length >= 18 && checksum(frame) === frame[frame.length - 2]) frames.push(frame);
    index = end + 1;
  }
  return { frames, rest: [] };
}

export function parseSysex(bytes: number[]): SysexView | null {
  if (bytes.length < 18 || bytes[0] !== 0xf0 || bytes[bytes.length - 1] !== 0xf7) return null;
  if (bytes[1] !== 0x00 || bytes[2] !== 0x21 || bytes[3] !== 0x24) return null;
  if (checksum(bytes) !== bytes[bytes.length - 2]) return null;
  const continued = (bytes[14] & 0x40) !== 0;
  // The length field usually matches the buffer. One dump preset arrived longer
  // than that field while its checksum still covered the whole message.
  return {
    model: bytes[4],
    functions: bytes.slice(6, 14),
    fields: readFields(bytes, 16),
    continued,
  };
}

export class SysexReassembler {
  private payload: number[] = [];
  private header: number[] | null = null;

  push(bytes: number[]): SysexView[] {
    const view = parseSysex(bytes);
    if (!view || view.model !== ML10X_MODEL) return [];
    const chunk = bytes.slice(16, -2);
    if (view.continued) {
      if (!this.header) this.header = bytes.slice(0, 16);
      this.payload.push(...chunk);
      return [];
    }
    if (this.payload.length === 0 || !this.header) {
      this.header = null;
      this.payload = [];
      return [view];
    }
    const pendingHeader = this.header;
    const pendingPayload = this.payload;
    this.header = null;
    this.payload = [];
    const sameTransfer = pendingHeader.slice(6, 14).every((byte, index) => byte === bytes[6 + index]);
    if (!sameTransfer) {
      const prior = finishSysex(pendingHeader, pendingPayload);
      return prior ? [prior, view] : [view];
    }
    const combined = finishSysex(bytes.slice(0, 16), [...pendingPayload, ...chunk]);
    return combined ? [combined] : [view];
  }

  clear() {
    this.payload = [];
    this.header = null;
  }
}

function finishSysex(header: number[], payload: number[]): SysexView | null {
  const assembled = [...header.slice(0, 16), ...payload, 0, 0xf7];
  const total = assembled.length;
  assembled[14] = (total >> 7) & 0x3f;
  assembled[15] = total & 0x7f;
  assembled[assembled.length - 2] = checksum(assembled);
  return parseSysex(assembled);
}

function presetKey(bank: number, preset: number) {
  return bank * 128 + preset;
}

function ensurePreset(memory: DeviceMemory, bank: number, preset: number) {
  const existing = memory.presets.find((item) => item.bank === bank && item.preset === preset);
  if (existing) return existing;
  const created: PresetMemory = {
    bank,
    preset,
    name: "",
    advanced: null,
    tipTrails: null,
    ringTrails: null,
    connections: [],
    hasBody: false,
  };
  memory.presets.push(created);
  memory.presets.sort((left, right) => presetKey(left.bank, left.preset) - presetKey(right.bank, right.preset));
  return created;
}

function rememberConnections(preset: PresetMemory, fields: SysexField[], advanced: boolean) {
  const connections: Connection[] = [];
  const fed = new Set<string>();
  for (const field of fields) {
    if (field.id < 0 || field.id > 15) continue;
    if (advanced) {
      // Right after a Save the pedal repeats a field while its list grows: 8[9], 8[9 10], 8[9 10 11].
      // Field id is the jack being fed. Output trail/sum uses 14 (tip) / 15 (ring).
      for (const source of field.data) {
        const connection = connectionFromAdvancedField(field.id, source);
        if (!connection || fed.has(`${field.id}:${source}`)) continue;
        fed.add(`${field.id}:${source}`);
        connections.push(connection);
      }
      continue;
    }
    if (field.data.length < 2 || field.data[1] === 127) continue;
    const connection: Connection = {
      from: field.data[0],
      to: field.data[1],
      engaged: linkEngaged({ to: field.data[1], engaged: field.data[2] !== 1 }),
    };
    if (isOutputGroup(connection.to)) connection.sumSlot = 0;
    connections.push(connection);
  }
  preset.connections = connections;
}

function rememberPresetFields(preset: PresetMemory, fields: SysexField[], advanced: boolean) {
  preset.hasBody = true;
  preset.advanced = advanced;
  preset.bypass = null;
  const matrix: MatrixRow[] | null = fields.some((field) => field.id >= 48 && field.id <= 63)
    ? Array.from({ length: 16 }, () => [0, 0, 0])
    : null;
  for (const field of fields) {
    if (field.id === 16 && field.data.length > 0) preset.tipTrails = logicalTrail(field.data);
    if (field.id === 17 && field.data.length > 0) preset.ringTrails = logicalTrail(field.data);
    if (field.id === 19) {
      const bypass = bypassFromBytes(field.data);
      if (bypass !== null) preset.bypass = bypass;
    }
    if (field.id === 20 && field.data[0] !== undefined) preset.advanced = field.data[0] !== 0;
    if (field.id === 32) preset.name = text(field.data);
    if (matrix && field.id >= 48 && field.id <= 63) {
      matrix[field.id - 48] = [field.data[0] ?? 0, field.data[1] ?? 0, field.data[2] ?? 0];
    }
  }
  preset.matrix = matrix;
  const listedSources = fields.some((field) => field.id >= 0 && field.id <= 15 && field.data.length > 0);
  if (matrix && !listedSources) preset.connections = connectionsFromDumpMatrix(matrix);
  else rememberConnections(preset, fields, preset.advanced === true);
}

/**
 * One preset in the editor's backup upload. The pedal asks for the next message
 * with kind 8 sub 2. Fields 48–63 are the dump masks, not the source lists a
 * normal Save sends.
 */
export function buildPresetUpload(preset: {
  bank: number;
  preset: number;
  name: string;
  advanced: boolean;
  tipTrails: number | null;
  ringTrails: number | null;
  bypass?: number | null;
  matrix: readonly (readonly number[])[];
}) {
  const payload: number[] = [];
  addField(payload, 16, [(preset.tipTrails ?? 127) & 0x7f]);
  addField(payload, 17, [(preset.ringTrails ?? 127) & 0x7f]);
  addField(payload, 19, bypassToBytes(preset.bypass ?? 0));
  addField(payload, 20, [preset.advanced ? 127 : 0]);
  addField(payload, 32, presetTextBytes(preset.name));
  preset.matrix.forEach((row, index) => {
    if (index > 15) return;
    addField(payload, 48 + index, [(row[0] ?? 0) & 0x7f, (row[1] ?? 0) & 0x7f, (row[2] ?? 0) & 0x7f]);
  });
  return buildMessage([8, 2, 0, 0, preset.bank & 0x7f, preset.preset & 0x7f], payload);
}

function rememberController(memory: DeviceMemory, fields: SysexField[]) {
  for (const field of fields) {
    if (field.id >= 0 && field.id <= 13 && field.data.length > 0) {
      memory.connectors[field.id].name = text(field.data);
    }
    if (field.id >= 48 && field.id <= 61) {
      memory.connectors[field.id - 48].shortName = text(field.data);
    }
    if (field.id >= 64 && field.id <= 77) {
      memory.connectors[field.id - 64].inputName = text(field.data);
    }
    if (field.id >= 80 && field.id <= 93) {
      memory.connectors[field.id - 80].outputName = text(field.data);
    }
    if (field.id === 32 && field.data[0] !== undefined && field.data[0] <= 16) {
      memory.midiChannel = field.data[0];
    }
    if (field.id === 33 && field.data.length >= 2) {
      memory.includeInTrails = [field.data[0] & 0x7f, field.data[1] & 0x7f];
    }
    if (field.id === 34 && field.data[0] !== undefined && field.data[0] <= 16) {
      memory.deviceId = field.data[0];
    }
    if (field.id === 35 && field.data[0] !== undefined) memory.inputSplit = field.data[0] !== 0;
    if (field.id === 36 && field.data[0] !== undefined) {
      memory.loopBypassPersistent = field.data[0] !== 0;
    }
  }
}

function rememberNames(memory: DeviceMemory, bank: number, fields: SysexField[]) {
  if (bank < 0 || bank > 3) return;
  for (const field of fields) {
    if (field.id < 0 || field.id > 127) continue;
    ensurePreset(memory, bank, field.id).name = text(field.data);
  }
  if (fields.length > 0 && !memory.namedBanks.includes(bank)) memory.namedBanks.push(bank);
}

function cloneMemory(memory: DeviceMemory): DeviceMemory {
  return {
    ...memory,
    connectors: memory.connectors.map((connector) => ({ ...connector })),
    presets: memory.presets.map((preset) => ({
      ...preset,
      connections: preset.connections.map((connection) => ({ ...connection })),
    })),
    namedBanks: [...memory.namedBanks],
  };
}

/** Add name fields to one bank. Presets missing from this chunk keep the name they already have. */
export function mergeBankNames(memory: DeviceMemory, bank: number, fields: SysexField[]) {
  if (bank < 0 || bank > 3 || fields.length === 0) return memory;
  const next = cloneMemory(memory);
  rememberNames(next, bank, fields);
  return next;
}

/** The connection read sends one bank. Keep that list on the open bank. */
export function keepOpenBankNames(memory: DeviceMemory, openBank: number) {
  if (openBank < 0 || openBank > 3) return memory;
  const sources = memory.namedBanks.filter((bank) => bank !== openBank);
  if (sources.length === 0) return memory;
  const next = cloneMemory(memory);
  for (const preset of next.presets) {
    if (!sources.includes(preset.bank) || preset.name.trim().length === 0) continue;
    ensurePreset(next, openBank, preset.preset).name = preset.name;
    preset.name = "";
  }
  next.namedBanks = next.namedBanks.filter((bank) => !sources.includes(bank));
  if (!next.namedBanks.includes(openBank)) next.namedBanks.push(openBank);
  return next;
}

function rememberInfo(memory: DeviceMemory, view: SysexView) {
  const kind = view.functions[1];
  if (kind === 1) {
    const major = view.fields.find((field) => field.id === 0)?.data[0];
    const minor = view.fields.find((field) => field.id === 1)?.data[0];
    const patch = view.fields.find((field) => field.id === 2)?.data[0];
    const build = view.fields.find((field) => field.id === 3)?.data;
    if (major === undefined || minor === undefined || patch === undefined) return;
    let version = `${major}.${minor}.${patch}`;
    if (build && build.length === 4) {
      const extra = (build[0] << 21) | (build[1] << 14) | (build[2] << 7) | build[3];
      version += `.${extra}`;
    }
    memory.firmware = version;
    return;
  }
  if (kind !== 0) return;
  const packed = view.fields.find((field) => field.id === 0)?.data;
  if (!packed || packed.length !== 32) return;
  const bytes: number[] = [];
  for (let index = 0; index < 32; index += 2) {
    bytes.push(((packed[index] & 0x0f) << 4) | (packed[index + 1] & 0x0f));
  }
  memory.uuid = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function remember(memory: DeviceMemory, view: SysexView): DeviceMemory {
  const next: DeviceMemory = {
    ...memory,
    connectors: memory.connectors.map((connector) => ({ ...connector })),
    presets: memory.presets.map((preset) => ({
      ...preset,
      connections: preset.connections.map((connection) => ({ ...connection })),
      hasBody: preset.hasBody,
    })),
    namedBanks: [...memory.namedBanks],
    packets: memory.packets + 1,
  };
  const [kind, sub, presetNumber = 0, bank = 0, advancedFlag = 0] = view.functions;
  if (kind === 1 && sub === 0) next.connected = true;
  if (kind === 17) rememberInfo(next, view);
  if (kind === 6 && sub === 1) rememberController(next, view.fields);
  if (kind === 6 && sub === 2) rememberNames(next, bank, view.fields);
  if ((kind === 6 && sub === 0) || kind === 7) {
    const preset = ensurePreset(next, bank, presetNumber);
    rememberPresetFields(preset, view.fields, advancedFlag > 0);
  }
  if (kind === 7 && sub === 2) next.dumpComplete = true;
  return next;
}

export function namedPresets(memory: DeviceMemory, bank: number) {
  return memory.presets.filter((preset) => preset.bank === bank && preset.name.trim().length > 0);
}

/**
 * The connect read includes one routing body: the preset the pedal is using. Only
 * true of that read. Once others have been loaded, ask the session's `openPreset`.
 */
export function activePreset(memory: DeviceMemory) {
  return memory.presets.filter((preset) => preset.hasBody).at(-1) ?? null;
}
