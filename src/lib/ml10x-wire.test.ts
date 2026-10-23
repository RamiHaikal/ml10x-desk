import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ENTER_SESSION,
  SysexReassembler,
  buildControllerSettings,
  buildPreset,
  buildRequest,
  emptyMemory,
  parseSysex,
  remember,
  sameConnectionSet,
  type Connection,
  type PresetMemory,
} from "./ml10x-memory.ts";

/**
 * Frames frozen from the desk's current encoder. They are not hardware captures:
 * they pin the bytes so a refactor cannot silently change the wire format, and
 * they are compared with an XOR written here, not with the production checksum.
 */
const ENTER_FRAME = [
  240, 0, 33, 36, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 114, 247,
];

const SIMPLE_FRAME = [
  240, 0, 33, 36, 7, 0, 6, 0, 127, 0, 0, 0, 0, 0, 0, 0, 127, 9, 2, 9, 127, 127, 10, 2, 10,
  127, 127, 6, 2, 6, 127, 127, 11, 2, 11, 127, 127, 7, 2, 7, 127, 127, 12, 2, 12, 127, 127,
  8, 2, 8, 127, 127, 13, 2, 13, 127, 127, 2, 2, 2, 127, 127, 3, 2, 3, 127, 127, 4, 3, 4, 5,
  0, 127, 20, 1, 0, 127, 32, 5, 67, 108, 101, 97, 110, 7, 247,
];

const ADVANCED_FRAME = [
  240, 0, 33, 36, 7, 0, 6, 2, 127, 0, 0, 0, 0, 0, 0, 0, 127, 4, 1, 0, 127, 2, 1, 4, 127, 14,
  1, 4, 127, 16, 1, 0, 127, 32, 4, 76, 101, 97, 100, 102, 247,
];

const SETTINGS_FRAME = [
  240, 0, 33, 36, 7, 0, 6, 1, 0, 0, 0, 0, 0, 0, 0, 0, 127, 0, 5, 68, 101, 108, 97, 121, 127,
  1, 6, 65, 32, 114, 105, 110, 103, 127, 2, 5, 66, 32, 116, 105, 112, 127, 3, 6, 66, 32, 114,
  105, 110, 103, 127, 4, 5, 67, 32, 116, 105, 112, 127, 5, 6, 67, 32, 114, 105, 110, 103,
  127, 6, 5, 68, 32, 116, 105, 112, 127, 7, 6, 68, 32, 114, 105, 110, 103, 127, 8, 5, 69, 32,
  116, 105, 112, 127, 9, 6, 69, 32, 114, 105, 110, 103, 127, 10, 9, 73, 110, 112, 117, 116,
  32, 116, 105, 112, 127, 11, 10, 73, 110, 112, 117, 116, 32, 114, 105, 110, 103, 127, 12,
  10, 79, 117, 116, 112, 117, 116, 32, 116, 105, 112, 127, 13, 11, 79, 117, 116, 112, 117,
  116, 32, 114, 105, 110, 103, 127, 48, 0, 127, 49, 0, 127, 50, 0, 127, 51, 0, 127, 52, 0,
  127, 53, 0, 127, 54, 0, 127, 55, 0, 127, 56, 0, 127, 57, 0, 127, 58, 0, 127, 59, 0, 127,
  60, 0, 127, 61, 0, 127, 64, 0, 127, 65, 0, 127, 66, 0, 127, 67, 0, 127, 68, 0, 127, 69, 0,
  127, 70, 0, 127, 71, 0, 127, 72, 0, 127, 73, 0, 127, 74, 0, 127, 75, 0, 127, 76, 0, 127,
  77, 0, 127, 80, 0, 127, 81, 0, 127, 82, 0, 127, 83, 0, 127, 84, 0, 127, 85, 0, 127, 86, 0,
  127, 87, 0, 127, 88, 0, 127, 89, 0, 127, 90, 0, 127, 91, 0, 127, 92, 0, 127, 93, 0, 127,
  32, 1, 4, 127, 33, 2, 0, 1, 85, 247,
];

function xorChecksum(bytes: readonly number[]) {
  let value = 0;
  for (let index = 0; index < bytes.length - 2; index += 1) value ^= bytes[index] ?? 0;
  return value & 0x7f;
}

function simplePreset(): PresetMemory {
  return {
    bank: 1,
    preset: 5,
    name: "Clean",
    advanced: false,
    tipTrails: null,
    ringTrails: null,
    connections: [{ from: 4, to: 5, engaged: true }],
    hasBody: true,
  };
}

function advancedPreset(): PresetMemory {
  return {
    bank: 1,
    preset: 5,
    name: "Lead",
    advanced: true,
    tipTrails: 0,
    ringTrails: null,
    connections: [
      { from: 0, to: 4, engaged: true },
      { from: 4, to: 2, engaged: true, sumSlot: 0 },
      { from: 4, to: 2, engaged: true, sumSlot: 1 },
    ],
    hasBody: true,
  };
}

/** One chunk of a longer transfer: length bytes stay 0, as the desk sends them. */
function chunkOf(frame: readonly number[], payload: readonly number[], continued: boolean) {
  const bytes = [...frame.slice(0, 16), ...payload, 0, 0xf7];
  bytes[14] = continued ? 0x40 : 0;
  bytes[15] = 0;
  bytes[bytes.length - 2] = xorChecksum(bytes);
  return bytes;
}

/**
 * A save frame carries 127 in the third function byte; the pedal's reply to a
 * preset select carries the preset number there, then the bank and the advanced
 * flag. Turn the outbound frame into that reply shape.
 */
function replyOf(frame: readonly number[], preset: number, bank: number, advanced: boolean) {
  const reply = [...frame];
  reply[7] = 0;
  reply[8] = preset;
  reply[9] = bank;
  reply[10] = advanced ? 1 : 0;
  reply[reply.length - 2] = xorChecksum(reply);
  return reply;
}

describe("frozen wire frames", () => {
  it("keeps the enter-session request byte for byte", () => {
    const frame = buildRequest(ENTER_SESSION);
    assert.deepEqual(frame, ENTER_FRAME);
    assert.equal(frame.length, 18);
    assert.equal(frame.at(-2), xorChecksum(frame));
    assert.deepEqual(parseSysex(frame)?.functions, [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("keeps the simple preset save byte for byte and round-trips it", () => {
    const frame = buildPreset(simplePreset());
    assert.deepEqual(frame, SIMPLE_FRAME);
    assert.equal(frame.at(-2), xorChecksum(frame));
    const view = parseSysex(replyOf(frame, 5, 1, false));
    assert.ok(view);
    const stored = remember(emptyMemory(), view);
    const preset = stored.presets.find((item) => item.bank === 1 && item.preset === 5);
    assert.ok(preset);
    assert.equal(preset.name, "Clean");
    assert.deepEqual(preset.connections, simplePreset().connections);
  });

  it("keeps the advanced preset save byte for byte, including the trail sum field", () => {
    const frame = buildPreset(advancedPreset());
    assert.deepEqual(frame, ADVANCED_FRAME);
    assert.equal(frame.at(-2), xorChecksum(frame));
    const view = parseSysex(frame);
    assert.ok(view);
    assert.deepEqual(view.functions.slice(0, 3), [6, 2, 127]);
    assert.deepEqual(view.fields.find((field) => field.id === 2)?.data, [4]);
    assert.deepEqual(view.fields.find((field) => field.id === 14)?.data, [4]);
    assert.deepEqual(view.fields.find((field) => field.id === 16)?.data, [0]);
  });

  it("keeps the controller-settings save byte for byte", () => {
    const memory = emptyMemory();
    memory.midiChannel = 4;
    memory.includeInTrails = [0, 1];
    memory.connectors[0].name = "Delay";
    const frame = buildControllerSettings(memory);
    assert.deepEqual(frame, SETTINGS_FRAME);
    assert.equal(frame.at(-2), xorChecksum(frame));
    const view = parseSysex(frame);
    assert.ok(view);
    assert.deepEqual(view.functions.slice(0, 2), [6, 1]);
    assert.equal(view.fields.find((field) => field.id === 32)?.data[0], 4);
    assert.deepEqual(view.fields.find((field) => field.id === 33)?.data, [0, 1]);
    assert.equal(view.fields.find((field) => field.id === 0)?.data.length, 5);
  });

  it("rejects a frame whose checksum does not match its bytes", () => {
    const corrupt = [...ENTER_FRAME];
    corrupt[15] = 1;
    assert.equal(parseSysex(corrupt), null);
  });

  it("reassembles one message split across two chunks", () => {
    const view = parseSysex(SETTINGS_FRAME);
    assert.ok(view);
    const payload = SETTINGS_FRAME.slice(16, -2);
    const split = Math.ceil(payload.length / 2);
    const reassembler = new SysexReassembler();
    assert.deepEqual(reassembler.push(chunkOf(SETTINGS_FRAME, payload.slice(0, split), true)), []);
    const [combined] = reassembler.push(chunkOf(SETTINGS_FRAME, payload.slice(split), false));
    assert.ok(combined);
    assert.equal(combined.continued, false);
    assert.deepEqual(combined.fields, view.fields);
  });

  it("flushes a pending chunk when a different transfer starts", () => {
    const payload = SETTINGS_FRAME.slice(16, -2);
    const split = Math.ceil(payload.length / 2);
    const reassembler = new SysexReassembler();
    assert.deepEqual(reassembler.push(chunkOf(SETTINGS_FRAME, payload.slice(0, split), true)), []);
    const flushed = reassembler.push(buildRequest(ENTER_SESSION));
    assert.equal(flushed.length, 2);
    // The abandoned transfer is handed back with the fields it did carry, then the new frame.
    assert.equal(flushed[0].fields[0]?.id, 0);
    assert.ok(flushed[0].fields.length > 0);
    assert.deepEqual(flushed[1].functions, [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("round-trips an advanced body with its trail slot intact", () => {
    const view = parseSysex(ADVANCED_FRAME);
    assert.ok(view);
    const stored = remember(emptyMemory(), parseSysex(replyOf(ADVANCED_FRAME, 5, 1, true))!);
    const preset = stored.presets.find((item) => item.bank === 1 && item.preset === 5);
    assert.ok(preset);
    const expected: Connection[] = advancedPreset().connections;
    assert.ok(sameConnectionSet(preset.connections, expected));
  });
});
