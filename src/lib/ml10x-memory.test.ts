import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activePreset,
  ENTER_SESSION,
  SysexReassembler,
  CONNECTOR_NAME_LIMIT,
  CONNECTOR_SHORT_NAME_LIMIT,
  buildControllerSettings,
  connectorSpilloverEnabled,
  withConnectorSpillover,
  buildPreset,
  buildRequest,
  sameConnectionSet,
  bypassToWrite,
  takeSysexFrames,
  channelLabel,
  checksum,
  connectorName,
  emptyMemory,
  keepOpenBankNames,
  liveBypassAfterLoad,
  mergeBankNames,
  outputSumFieldId,
  parseSysex,
  presetNeedsAdvanced,
  remember,
  savedLoopBypass,
  withLoopBypass,
  replaceConnection,
  withConnection,
  withoutConnection,
} from "./ml10x-memory.ts";

function finish(bytes: number[], continued = false) {
  const framed = [...bytes];
  const total = framed.length;
  framed[14] = ((total >> 7) & 0x3f) | (continued ? 0x40 : 0);
  framed[15] = total & 0x7f;
  framed[framed.length - 2] = checksum(framed);
  return framed;
}

describe("ML10X memory session", () => {
  it("builds the 18-byte enter request the editor sends", () => {
    const bytes = buildRequest(ENTER_SESSION);
    assert.equal(bytes.length, 18);
    assert.deepEqual(bytes.slice(0, 8), [0xf0, 0x00, 0x21, 0x24, 0x07, 0x00, 0x00, 0x00]);
    assert.equal(bytes[14], 0);
    assert.equal(bytes[15], 0);
    assert.equal(bytes[17], 0xf7);
    assert.equal(bytes[16], checksum(bytes));
    assert.equal(parseSysex(bytes)?.functions[0], 0);
  });

  it("reads the MIDI channel and a connector name from a settings reply", () => {
    const body = [
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 32, 1, 4,
      0x7f, 0, 5, 68, 101, 108, 97, 121,
      0x7f, 48, 2, 65, 43,
      0x7f, 64, 5, 73, 110, 112, 117, 116,
      0x7f, 80, 6, 79, 117, 116, 112, 117, 116,
      0x00, 0xf7,
    ];
    const view = parseSysex(finish(body));
    assert.ok(view);
    const memory = remember(emptyMemory(), view);
    assert.equal(memory.midiChannel, 4);
    assert.equal(channelLabel(4), "Channel 4");
    assert.equal(memory.connectors[0].name, "Delay");
    assert.equal(memory.connectors[0].shortName, "A+");
    assert.equal(memory.connectors[0].inputName, "Input");
    assert.equal(memory.connectors[0].outputName, "Output");
    assert.equal(connectorName(memory.connectors, 4), "Delay");
    assert.equal(connectorName(memory.connectors, 5), "B tip");
  });

  it("writes a connector name in the settings message and keeps the other settings", () => {
    const memory = emptyMemory();
    memory.midiChannel = 4;
    memory.includeInTrails = [1, 2];
    memory.deviceId = 0;
    memory.inputSplit = true;
    memory.loopBypassPersistent = false;
    memory.connectors[0].name = "Delay";
    memory.connectors[0].shortName = "Delay";
    memory.connectors[0].inputName = "Input";
    memory.connectors[0].outputName = "Output";
    const bytes = buildControllerSettings(memory);
    const view = parseSysex(bytes);
    assert.ok(view);
    assert.deepEqual(view.functions.slice(0, 2), [6, 1]);
    assert.equal(bytes[14], 0);
    assert.equal(bytes.at(-2), checksum(bytes));
    const name = view.fields.find((field) => field.id === 0);
    assert.deepEqual(name?.data, [68, 101, 108, 97, 121]);
    const shortName = view.fields.find((field) => field.id === 48);
    assert.deepEqual(shortName?.data, [68, 101]);
    assert.equal(shortName?.data.length, CONNECTOR_SHORT_NAME_LIMIT);
    assert.deepEqual(view.fields.find((field) => field.id === 64)?.data, [73, 110, 112, 117, 116]);
    assert.deepEqual(view.fields.find((field) => field.id === 80)?.data, [79, 117, 116, 112, 117, 116]);
    assert.equal(view.fields.find((field) => field.id === 32)?.data[0], 4);
    assert.deepEqual(view.fields.find((field) => field.id === 33)?.data, [1, 2]);
    assert.equal(view.fields.find((field) => field.id === 34)?.data[0], 0);
    assert.equal(view.fields.find((field) => field.id === 35)?.data[0], 127);
    assert.equal(view.fields.find((field) => field.id === 36)?.data[0], 0);
  });

  it("reads device id, input split, and loop bypass panel from settings", () => {
    const body = [
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 32, 1, 5,
      0x7f, 34, 1, 0,
      0x7f, 35, 1, 127,
      0x7f, 36, 1, 127,
      0x00, 0xf7,
    ];
    const view = parseSysex(finish(body));
    assert.ok(view);
    const memory = remember(emptyMemory(), view);
    assert.equal(memory.midiChannel, 5);
    assert.equal(memory.deviceId, 0);
    assert.equal(memory.inputSplit, true);
    assert.equal(memory.loopBypassPersistent, true);
  });

  it("reads and writes connector spillover bits in field 33", () => {
    // Official pack: [high, low] where combined = (high << 7) | low; bit N = connector N.
    assert.equal(connectorSpilloverEnabled([0, 1], 0), true);
    assert.equal(connectorSpilloverEnabled([0, 1], 1), false);
    assert.equal(connectorSpilloverEnabled([2, 0], 8), true);
    assert.deepEqual(withConnectorSpillover([0, 0], 0, true), [0, 1]);
    assert.deepEqual(withConnectorSpillover([0, 1], 9, true), [4, 1]);
    assert.deepEqual(withConnectorSpillover([4, 1], 0, false), [4, 0]);
    const memory = emptyMemory();
    memory.includeInTrails = withConnectorSpillover([0, 0], 2, true);
    const view = parseSysex(buildControllerSettings(memory));
    assert.deepEqual(view?.fields.find((field) => field.id === 33)?.data, [0, 4]);
    // Loops-only enable (bits 0–9) is what the official editor usually shows as “all on”.
    const loopsOn = withConnectorSpillover([0, 0], 0, true);
    let mask = loopsOn;
    for (let id = 1; id <= 9; id += 1) mask = withConnectorSpillover(mask, id, true);
    assert.deepEqual(mask, [7, 127]);
    assert.equal(connectorSpilloverEnabled(mask, 4), true);
    assert.equal(connectorSpilloverEnabled(mask, 10), false);
  });

  it("keeps the first 16 characters of a connection name", () => {
    const memory = emptyMemory();
    memory.connectors[0].name = "Source Audio - EQ2";
    const bytes = buildControllerSettings(memory);
    const view = parseSysex(bytes);
    assert.ok(view);
    const name = view.fields.find((field) => field.id === 0);
    const text = String.fromCharCode(...(name?.data ?? []));
    assert.equal(text, "Source Audio - E");
    assert.equal(text.length, CONNECTOR_NAME_LIMIT);
  });

  it("uses the connect read's routing body as the preset the pedal is using", () => {
    assert.equal(activePreset(emptyMemory()), null);
    const memory = remember(emptyMemory(), parseSysex(finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x00, 0x07, 0x01, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 0, 3, 0, 4, 0,
      0x00, 0xf7,
    ]))!);
    assert.equal(activePreset(memory)?.bank, 1);
    assert.equal(activePreset(memory)?.preset, 7);
  });

  it("stores preset names for one bank", () => {
    const body = [
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 7, 5, 67, 108, 101, 97, 110,
      0x00, 0xf7,
    ];
    const view = parseSysex(finish(body));
    assert.ok(view);
    const memory = remember(emptyMemory(), view);
    const preset = memory.presets.find((item) => item.bank === 2 && item.preset === 7);
    assert.equal(preset?.name, "Clean");
    assert.deepEqual(memory.namedBanks, [2]);

    const later = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 8, 4, 76, 101, 97, 100,
      0x00, 0xf7,
    ]);
    const both = remember(memory, parseSysex(later)!);
    assert.equal(both.presets.find((item) => item.preset === 7)?.name, "Clean");
    assert.equal(both.presets.find((item) => item.preset === 8)?.name, "Lead");

    const moved = keepOpenBankNames(both, 0);
    assert.equal(moved.presets.find((item) => item.bank === 0 && item.preset === 7)?.name, "Clean");
    assert.equal(moved.presets.find((item) => item.bank === 0 && item.preset === 8)?.name, "Lead");
    assert.equal(moved.presets.find((item) => item.bank === 2 && item.preset === 7)?.name ?? "", "");
    assert.deepEqual(moved.namedBanks, [0]);
  });

  it("joins a continued payload onto the final message", () => {
    const first = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x40, 0x00,
      0x7f, 32, 1, 8,
      0x00, 0xf7,
    ], true);
    const second = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x00, 0xf7,
    ]);
    const assembler = new SysexReassembler();
    assert.deepEqual(assembler.push(first), []);
    const [view] = assembler.push(second);
    assert.equal(view?.fields[0]?.data[0], 8);
  });

  it("keeps an earlier name chunk when a different message arrives", () => {
    const names = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x40, 0x00,
      0x7f, 0, 4, 67, 108, 101, 97,
      0x00, 0xf7,
    ], true);
    const body = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 0, 3, 0, 4, 0,
      0x00, 0xf7,
    ]);
    const assembler = new SysexReassembler();
    assert.deepEqual(assembler.push(names), []);
    const views = assembler.push(body);
    assert.equal(views.length, 2);
    assert.equal(views[0]?.functions[1], 2);
    assert.equal(views[0]?.fields[0]?.id, 0);
    assert.equal(views[1]?.functions[1], 0);
    assert.equal(views[1]?.fields[0]?.data[1], 4);
  });

  it("keeps earlier preset names when a later chunk arrives", () => {
    const early = parseSysex(finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 0, 4, 67, 108, 101, 97,
      0x00, 0xf7,
    ]))!;
    const late = parseSysex(finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 96, 4, 76, 101, 97, 100,
      0x00, 0xf7,
    ]))!;
    const first = remember(emptyMemory(), early);
    const both = mergeBankNames(first, 0, late.fields);
    assert.equal(both.presets.find((item) => item.preset === 0)?.name, "Clea");
    assert.equal(both.presets.find((item) => item.preset === 96)?.name, "Lead");
  });

  it("reads an advanced connection from the source into the jack", () => {
    const body = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 4, 1, 0,
      0x00, 0xf7,
    ]);
    const memory = remember(emptyMemory(), parseSysex(body)!);
    const preset = memory.presets.find((item) => item.bank === 0 && item.preset === 1);
    assert.equal(preset?.advanced, true);
    assert.deepEqual(preset?.connections, [{ from: 0, to: 4, engaged: true }]);
  });

  it("stores a simple preset chain and replaces it when the next body is empty", () => {
    const linked = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x00, 0x07, 0x01, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 0, 3, 0, 4, 0,
      0x00, 0xf7,
    ]);
    const first = remember(emptyMemory(), parseSysex(linked)!);
    const preset = first.presets.find((item) => item.bank === 1 && item.preset === 7);
    assert.equal(preset?.hasBody, true);
    assert.deepEqual(preset?.connections, [{ from: 0, to: 4, engaged: true }]);

    const cleared = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x00, 0x07, 0x01, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x00, 0xf7,
    ]);
    const second = remember(first, parseSysex(cleared)!);
    const again = second.presets.find((item) => item.bank === 1 && item.preset === 7);
    assert.deepEqual(again?.connections, []);
  });

  it("writes a simple preset back in the same connection slots", () => {
    const preset = {
      bank: 1,
      preset: 7,
      name: "Clean",
      advanced: false,
      tipTrails: 2,
      ringTrails: null,
      connections: [
        { from: 0, to: 4, engaged: true },
        { from: 4, to: 5, engaged: false },
      ],
      hasBody: true,
    };
    const view = parseSysex(buildPreset(preset));
    assert.ok(view);
    assert.deepEqual(view?.functions.slice(0, 3), [6, 0, 127]);
    const field = (id: number) => view?.fields.find((item) => item.id === id);
    assert.deepEqual(field(0)?.data, [0, 4, 0]);
    assert.deepEqual(field(4)?.data, [4, 5, 1]);
    assert.deepEqual(field(2)?.data, [2, 127]);
    assert.equal(field(5), undefined);
    assert.deepEqual(field(16)?.data, [2]);
    assert.deepEqual(field(20)?.data, [0]);
    assert.deepEqual(field(32)?.data, [67, 108, 101, 97, 110]);
    const longName = parseSysex(buildPreset({ ...preset, name: "Lead Rhythm Extra!" }));
    assert.equal(
      String.fromCharCode(...(longName?.fields.find((item) => item.id === 32)?.data ?? [])),
      "Lead Rhythm",
    );
    const emptyName = parseSysex(buildPreset({ ...preset, name: "   " }));
    assert.deepEqual(emptyName?.fields.find((item) => item.id === 32)?.data, []);
    const added = withConnection(preset.connections, { from: 5, to: 2, engaged: true });
    assert.deepEqual(added.at(-1), { from: 5, to: 2, engaged: true, sumSlot: 0 });
    assert.equal(withConnection(added, { from: 5, to: 2, engaged: true }), added);
    assert.equal(withConnection(added, { from: 4, to: 4, engaged: true }), added);
    assert.equal(withConnection(added, { from: 4, to: 0, engaged: true }), added);
    assert.equal(withConnection(added, { from: 2, to: 4, engaged: true }), added);
    assert.equal(withConnection(added, { from: 1, to: 2, engaged: true }, added.length), added);
    const trail = withConnection(added, { from: 5, to: 2, engaged: true, sumSlot: 1 });
    assert.deepEqual(trail.at(-1), { from: 5, to: 2, engaged: true, sumSlot: 1 });
    const moved = replaceConnection(added, added.length - 1, { from: 5, to: 3, engaged: true });
    assert.deepEqual(moved.at(-1), { from: 5, to: 3, engaged: true, sumSlot: 0 });
    assert.equal(replaceConnection(moved, moved.length - 1, { from: 4, to: 5, engaged: true }), moved);
    const removed = withoutConnection(preset.connections, 0);
    const after = parseSysex(buildPreset({ ...preset, connections: removed }));
    assert.deepEqual(after?.fields.find((item) => item.id === 4)?.data, [4, 5, 1]);
    assert.equal(after?.fields.some((item) => item.id === 0 && item.data[0] === 0 && item.data[1] === 4), false);
    const ring = parseSysex(buildPreset({ ...preset, connections: [{ from: 1, to: 9, engaged: true }] }));
    assert.deepEqual(ring?.fields.find((item) => item.id === 0)?.data, [1, 9, 0]);
  });

  it("writes an advanced preset as sources feeding each jack", () => {
    const preset = {
      bank: 0,
      preset: 1,
      name: "",
      advanced: true,
      tipTrails: null,
      ringTrails: null,
      connections: [
        { from: 0, to: 4, engaged: true },
        { from: 1, to: 4, engaged: true },
      ],
      hasBody: true,
    };
    const view = parseSysex(buildPreset(preset));
    assert.deepEqual(view?.functions.slice(0, 3), [6, 2, 127]);
    assert.deepEqual(view?.fields.find((field) => field.id === 4)?.data, [0, 1]);
    assert.equal(view?.fields.find((field) => field.id === 5), undefined);
  });

  it("stores Output trail feeds on field 14/15 and reloads them onto the sum slot", () => {
    assert.equal(outputSumFieldId(2, 0), 2);
    assert.equal(outputSumFieldId(2, 1), 14);
    assert.equal(outputSumFieldId(3, 1), 15);
    const preset = {
      bank: 0,
      preset: 1,
      name: "",
      advanced: true,
      tipTrails: null,
      ringTrails: null,
      connections: [
        { from: 5, to: 2, engaged: true, sumSlot: 1 as const },
        { from: 4, to: 2, engaged: true, sumSlot: 0 as const },
      ],
      hasBody: true,
    };
    const view = parseSysex(buildPreset(preset));
    assert.deepEqual(view?.fields.find((field) => field.id === 2)?.data, [4]);
    assert.deepEqual(view?.fields.find((field) => field.id === 14)?.data, [5]);
    const memory = remember(emptyMemory(), parseSysex(finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x06, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 2, 1, 4,
      0x7f, 14, 1, 5,
      0x00, 0xf7,
    ]))!);
    const loaded = memory.presets.find((item) => item.bank === 0 && item.preset === 1);
    assert.deepEqual(loaded?.connections, [
      { from: 4, to: 2, engaged: true, sumSlot: 0 },
      { from: 5, to: 2, engaged: true, sumSlot: 1 },
    ]);
  });

  it("saves a simple volume-boost draft as advanced with fields 2 and 14", () => {
    const connections = [
      { from: 0, to: 4, engaged: true },
      { from: 4, to: 2, engaged: true, sumSlot: 0 as const },
      { from: 4, to: 2, engaged: true, sumSlot: 1 as const },
    ];
    assert.equal(presetNeedsAdvanced(connections), true);
    const view = parseSysex(
      buildPreset({
        bank: 0,
        preset: 3,
        name: "Boost",
        advanced: false,
        tipTrails: null,
        ringTrails: null,
        connections,
        hasBody: true,
      }),
    );
    assert.deepEqual(view?.functions.slice(0, 3), [6, 2, 127]);
    assert.deepEqual(view?.fields.find((field) => field.id === 2)?.data, [4]);
    assert.deepEqual(view?.fields.find((field) => field.id === 14)?.data, [4]);
    assert.deepEqual(view?.fields.find((field) => field.id === 4)?.data, [0]);
    const memory = remember(
      emptyMemory(),
      parseSysex(
        finish([
          0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
          0x06, 0x00, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00,
          0x00, 0x00,
          0x7f, 2, 1, 4,
          0x7f, 14, 1, 4,
          0x7f, 4, 1, 0,
          0x00, 0xf7,
        ]),
      )!,
    );
    const loaded = memory.presets.find((item) => item.bank === 0 && item.preset === 3);
    assert.deepEqual(loaded?.connections, [
      { from: 4, to: 2, engaged: true, sumSlot: 0 },
      { from: 4, to: 2, engaged: true, sumSlot: 1 },
      { from: 0, to: 4, engaged: true },
    ]);
  });

  it("reloads a trail-only Output feed onto the sum slot", () => {
    const memory = remember(
      emptyMemory(),
      parseSysex(
        finish([
          0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
          0x06, 0x00, 0x02, 0x00, 0x01, 0x00, 0x00, 0x00,
          0x00, 0x00,
          0x7f, 14, 1, 5,
          0x00, 0xf7,
        ]),
      )!,
    );
    const loaded = memory.presets.find((item) => item.bank === 0 && item.preset === 2);
    assert.deepEqual(loaded?.connections, [{ from: 5, to: 2, engaged: true, sumSlot: 1 }]);
  });

  it("splits two messages that arrived in one buffer and ignores trailing junk", () => {
    const first = buildRequest(ENTER_SESSION);
    const second = buildRequest([0, 1]);
    const together = takeSysexFrames([...first, ...second, 1, 2, 3]);
    assert.equal(together.frames.length, 2);
    assert.deepEqual(together.frames[0], first);
    assert.deepEqual(together.frames[1], second);
    assert.deepEqual(together.rest, []);
    const longer = takeSysexFrames([...first, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(longer.frames.length, 1);
    assert.deepEqual(longer.frames[0], first);
  });

  it("reads dump masks, two-byte trails, and the bypass field", () => {
    const body = finish([
      0xf0, 0x00, 0x21, 0x24, 0x07, 0x00,
      0x07, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00,
      0x7f, 16, 2, 0, 9,
      0x7f, 17, 2, 1, 3,
      0x7f, 19, 3, 127, 127, 0,
      0x7f, 20, 1, 1,
      0x7f, 32, 5, 67, 108, 101, 97, 110,
      0x7f, 49, 3, 16, 0, 0,
      0x7f, 63, 3, 4, 0, 0,
      0x00, 0xf7,
    ]);
    const preset = remember(emptyMemory(), parseSysex(body)!).presets[0];
    assert.equal(preset?.name, "Clean");
    assert.equal(preset?.advanced, true);
    assert.equal(preset?.tipTrails, 127);
    assert.equal(preset?.ringTrails, 3);
    assert.equal(preset?.bypass, 16383);
    assert.equal(preset?.matrix?.[1]?.[0], 16);
    // Row 1 is Output ring and bit 4 B ring; row 15 is A tip and bit 2 Input tip.
    assert.deepEqual(preset?.connections, [
      { from: 10, to: 3, engaged: true, sumSlot: 0 },
      { from: 0, to: 4, engaged: true },
    ]);
  });

  it("rejects a bad checksum", () => {
    const bytes = buildRequest(ENTER_SESSION);
    bytes[16] ^= 0x01;
    assert.equal(parseSysex(bytes), null);
  });
});

describe("saved loop bypass", () => {
  it("reads loops only, and nothing from a simple preset", () => {
    assert.equal(savedLoopBypass({ advanced: true, bypass: 0xffff }), 0x3ff0);
    assert.equal(savedLoopBypass({ advanced: true, bypass: null }), 0);
    assert.equal(savedLoopBypass({ advanced: false, bypass: 0xffff }), 0);
  });

  it("sets and clears one loop, and ignores Input and Output", () => {
    assert.equal(withLoopBypass(0, 9, true), 0x200);
    assert.equal(withLoopBypass(0x210, 9, false), 0x10);
    assert.equal(withLoopBypass(0x10, 2, true), 0x10);
  });
});

describe("liveBypassAfterLoad", () => {
  const advanced = { advanced: true, bypass: 0x3fff, connections: [] };

  it("keeps the live state while the Loop bypass panel is on or unknown", () => {
    assert.equal(liveBypassAfterLoad(1 << 9, { loopBypassPersistent: true }, advanced), 1 << 9);
    assert.equal(liveBypassAfterLoad(1 << 9, { loopBypassPersistent: null }, advanced), 1 << 9);
  });

  it("takes the loops the preset saved when the panel is off", () => {
    assert.equal(liveBypassAfterLoad(1 << 9, { loopBypassPersistent: false }, advanced), 0x3ff0);
    assert.equal(liveBypassAfterLoad(1 << 9, { loopBypassPersistent: false }, { ...advanced, bypass: 0 }), 0);
    assert.equal(liveBypassAfterLoad(1 << 9, { loopBypassPersistent: false }, null), 1 << 9);
  });

  it("reads a simple preset's bypass from its links", () => {
    const connections = [
      { from: 0, to: 4, engaged: false },
      { from: 4, to: 2, engaged: false },
      { from: 1, to: 9, engaged: true },
    ];
    const simple = { advanced: false, bypass: null, connections };
    assert.equal(liveBypassAfterLoad(0, { loopBypassPersistent: false }, simple), 1 << 4);
  });
});

describe("bypassToWrite", () => {
  const split = [
    { from: 0, to: 4, engaged: true },
    { from: 0, to: 5, engaged: true },
  ];

  it("is left out when an advanced preset's mask did not change", () => {
    assert.equal(bypassToWrite({ advanced: true, bypass: 1 << 4 }, split, 1 << 4), undefined);
    assert.equal(bypassToWrite({ advanced: true, bypass: 1 << 4 }, split, 0), 0);
  });

  it("is always sent when a simple preset turns advanced, and never for a simple save", () => {
    assert.equal(bypassToWrite({ advanced: false, bypass: null }, split, 0), 0);
    assert.equal(bypassToWrite({ advanced: false, bypass: null }, split.slice(0, 1), 1 << 4), undefined);
  });
});

describe("the reply after a Save", () => {
  it("counts a source once when the pedal repeats a field as its list grows", () => {
    const fields = [
      { id: 8, data: [9] },
      { id: 8, data: [9, 10] },
      { id: 8, data: [9, 10, 11] },
      { id: 14, data: [8] },
      { id: 20, data: [127] },
    ];
    const memory = remember(emptyMemory(), { model: 7, functions: [6, 0, 126, 0, 127, 0, 0, 0], fields, continued: false });
    const stored = memory.presets.find((item) => item.preset === 126);
    assert.ok(stored);
    assert.ok(
      sameConnectionSet(stored.connections, [
        { from: 9, to: 8, engaged: true },
        { from: 10, to: 8, engaged: true },
        { from: 11, to: 8, engaged: true },
        { from: 8, to: 2, engaged: true, sumSlot: 1 },
      ]),
    );
  });
});
