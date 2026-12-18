import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ENTER_SESSION,
  LEAVE_SESSION,
  MEMORY_REQUESTS,
  buildControllerSettings,
  buildRequest,
  emptyMemory,
  selectBank,
  selectPreset,
  type Connection,
} from "./ml10x-memory.ts";
import { Ml10xSession, copyPresetBody, type SessionClock, type SessionTransport } from "./ml10x-session.ts";

/** Fake clock: waiting advances time instantly, so no test sleeps. */
class FakeClock implements SessionClock {
  private time = 0;
  now() {
    return this.time;
  }
  async delay(ms: number) {
    this.time += ms;
  }
}

function xorChecksum(bytes: readonly number[]) {
  let value = 0;
  for (let index = 0; index < bytes.length - 2; index += 1) value ^= bytes[index] ?? 0;
  return value & 0x7f;
}

/** Build a pedal reply without going through the production encoder's field helpers. */
function frame(functions: readonly number[], fields: Array<[number, number[]]> = []) {
  const bytes = [0xf0, 0x00, 0x21, 0x24, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  functions.forEach((value, index) => {
    bytes[6 + index] = value & 0x7f;
  });
  for (const [id, data] of fields) {
    bytes.push(0x7f, id & 0x7f, data.length & 0x7f, ...data.map((byte) => byte & 0x7f));
  }
  bytes.push(0, 0xf7);
  bytes[bytes.length - 2] = xorChecksum(bytes);
  return bytes;
}

function text(value: string) {
  return [...value].map((char) => char.charCodeAt(0));
}

const CONNECT = frame([1, 0]);
const SETTINGS = frame([
  6,
  1,
], [
  [0, text("Delay")],
  [32, [4]],
  [33, [0, 1]],
]);

function namesFor(bank: number, names: Record<number, string>) {
  return frame(
    [6, 2, 0, bank],
    Object.entries(names).map(([preset, value]) => [Number(preset), text(value)]),
  );
}

function dumpPreset(preset: number, bank: number, name: string, done = false) {
  const sub = done ? 2 : preset === 0 && bank === 0 ? 0 : 1;
  return frame([7, sub, preset, bank, 0], [[32, text(name)]]);
}

function presetBody(
  preset: number,
  bank: number,
  connections: Connection[],
  name: string,
  advanced = false,
) {
  const fields: Array<[number, number[]]> = [];
  for (const connection of connections) {
    if (advanced) {
      const fieldId = connection.sumSlot === 1 ? 14 : connection.to;
      const existing = fields.find(([id]) => id === fieldId);
      if (existing) existing[1].push(connection.from);
      else fields.push([fieldId, [connection.from]]);
    } else {
      fields.push([connection.from, [connection.from, connection.to, connection.engaged ? 0 : 1]]);
    }
  }
  fields.push([32, text(name)]);
  if (advanced) fields.push([20, [1]]);
  return frame([6, 0, preset, bank, advanced ? 1 : 0], fields);
}

function equal(left: readonly number[], right: readonly number[]) {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

type Responder = (bytes: number[], session: Ml10xSession) => void;

function setup(respond: Responder = () => {}) {
  const clock = new FakeClock();
  const sent: number[][] = [];
  const sessionRef: { current: Ml10xSession | null } = { current: null };
  const transport: SessionTransport = {
    send: (bytes) => {
      sent.push(bytes);
      if (sessionRef.current) respond(bytes, sessionRef.current);
    },
  };
  const session = new Ml10xSession({ clock, transport });
  sessionRef.current = session;
  return { session, clock, sent };
}

const OPEN_CONNECTIONS: Connection[] = [{ from: 4, to: 5, engaged: true }];

/** A connected pedal on bank 0, preset 3, with one A tip to B tip link. */
function connectedResponder(options: { onSelect?: (session: Ml10xSession) => void } = {}): Responder {
  let replied = false;
  return (bytes, session) => {
    if (equal(bytes, buildRequest(ENTER_SESSION))) {
      session.receive(CONNECT);
      return;
    }
    if (!replied) {
      replied = true;
      session.receive(SETTINGS);
      session.receive(namesFor(0, { 3: "Clean" }));
      session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
      return;
    }
    if (options.onSelect && bytes[6] === 0 && bytes[7] === 18) {
      options.onSelect(session);
    }
  };
}

describe("ML10X session", () => {
  it("enters, sends the five memory requests, and keeps what the pedal answered", async () => {
    const { session, sent } = setup(connectedResponder());
    const result = await session.readAll();
    assert.equal(result.cancelled, false);
    assert.equal(result.openBank, 0);
    assert.ok(result.packets > 0);
    assert.equal(session.memory.connected, true);
    assert.equal(session.memory.midiChannel, 4);
    assert.equal(session.memory.connectors[0].name, "Delay");
    assert.equal(session.memory.presets.find((item) => item.bank === 0 && item.preset === 3)?.name, "Clean");
    assert.equal(sent.length, 1 + MEMORY_REQUESTS.length);
    assert.deepEqual(sent[0], buildRequest(ENTER_SESSION));
    assert.deepEqual(sent[1], buildRequest(MEMORY_REQUESTS[0]));
    assert.deepEqual(sent.at(-1), buildRequest(MEMORY_REQUESTS.at(-1)!));
  });

  it("selects the bank, waits for its reply, then selects the target preset", async () => {
    let sawBankSelect = false;
    const responder: Responder = (bytes, session) => {
      if (equal(bytes, buildRequest(ENTER_SESSION))) {
        session.receive(CONNECT);
        return;
      }
      if (equal(bytes, buildRequest(MEMORY_REQUESTS[0]))) {
        session.receive(SETTINGS);
        session.receive(namesFor(0, { 3: "Clean" }));
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        return;
      }
      if (equal(bytes, buildRequest(selectBank(1)))) {
        sawBankSelect = true;
        session.receive(presetBody(0, 1, [{ from: 5, to: 6, engaged: true }], "Bank one"));
        return;
      }
      if (sawBankSelect && equal(bytes, buildRequest(selectPreset(2)))) {
        session.receive(presetBody(2, 1, [{ from: 6, to: 7, engaged: true }], "Target"));
      }
    };
    const { session, sent } = setup(responder);
    await session.readAll();
    const result = await session.loadPreset(1, 2);
    assert.deepEqual(result, { ok: true, connections: 1 });
    const selected = sent.filter((bytes) => bytes[6] === 0 && bytes[7] === 18);
    assert.equal(selected.length, 1);
    assert.deepEqual(selected[0], buildRequest(selectPreset(2)));
    const preset = session.memory.presets.find((item) => item.bank === 1 && item.preset === 2);
    assert.equal(preset?.name, "Target");
  });

  it("reports no-body when the pedal does not answer the preset select", async () => {
    const { session } = setup(connectedResponder());
    await session.readAll();
    const result = await session.loadPreset(0, 5);
    assert.deepEqual(result, { ok: false, reason: "no-body" });
  });

  it("saves a preset and accepts it only after the read-back matches", async () => {
    const responder = connectedResponder({
      onSelect: (session) => {
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
      },
    });
    const { session, sent } = setup(responder);
    await session.readAll();
    const result = await session.savePreset(0, 3, OPEN_CONNECTIONS, "Clean");
    assert.equal(result, "saved");
    const kinds = sent.map((bytes) => [bytes[6], bytes[7], bytes[8]]);
    assert.deepEqual(kinds.at(-3), [0, 18, 3]);
    assert.deepEqual(kinds.at(-2), [6, 0, 127]);
    assert.deepEqual(kinds.at(-1), [0, 18, 3]);
  });

  it("rejects a save when the read-back still has the old wiring", async () => {
    const responder = connectedResponder({
      onSelect: (session) => {
        session.receive(presetBody(3, 0, [{ from: 9, to: 8, engaged: true }], "Clean"));
      },
    });
    const { session } = setup(responder);
    await session.readAll();
    const result = await session.savePreset(0, 3, OPEN_CONNECTIONS, "Clean");
    assert.equal(result, "rejected");
  });

  it("reports name-rejected when the pedal keeps its previous name", async () => {
    const responder = connectedResponder({
      onSelect: (session) => {
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Old name"));
      },
    });
    const { session } = setup(responder);
    await session.readAll();
    const result = await session.savePreset(0, 3, OPEN_CONNECTIONS, "New name");
    assert.equal(result, "name-rejected");
  });

  it("loads a bank's names and reports how many it got", async () => {
    const responder: Responder = (bytes, session) => {
      if (equal(bytes, buildRequest(ENTER_SESSION))) {
        session.receive(CONNECT);
        return;
      }
      if (equal(bytes, buildRequest(MEMORY_REQUESTS[0]))) {
        session.receive(SETTINGS);
        session.receive(namesFor(0, { 3: "Clean" }));
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        return;
      }
      if (equal(bytes, buildRequest(selectBank(2)))) {
        session.receive(namesFor(2, { 1: "A", 2: "B" }));
      }
    };
    const { session, sent } = setup(responder);
    await session.readAll();
    const result = await session.loadBank(2);
    assert.deepEqual(result, { ok: true, named: 2, connections: null });
    assert.deepEqual(sent.at(-1), buildRequest(selectBank(2)));
  });

  it("keeps a requested bank's names when the reply names another bank", async () => {
    const responder: Responder = (bytes, session) => {
      if (equal(bytes, buildRequest(ENTER_SESSION))) {
        session.receive(CONNECT);
        return;
      }
      if (equal(bytes, buildRequest(MEMORY_REQUESTS[0]))) {
        session.receive(SETTINGS);
        session.receive(namesFor(0, { 3: "Clean" }));
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        return;
      }
      if (equal(bytes, buildRequest(selectBank(2)))) {
        session.receive(namesFor(0, { 1: "A" }));
      }
    };
    const { session } = setup(responder);
    await session.readAll();
    const result = await session.loadBank(2);
    assert.deepEqual(result, { ok: true, named: 1, connections: null });
    assert.equal(session.memory.presets.find((item) => item.bank === 2 && item.preset === 1)?.name, "A");
  });

  it("reports no-names when a bank select is not answered", async () => {
    const { session } = setup(connectedResponder());
    await session.readAll();
    const result = await session.loadBank(2);
    assert.deepEqual(result, { ok: false, reason: "no-names" });
  });

  it("confirms controller settings when the read-back matches", async () => {
    const responder: Responder = (bytes, session) => {
      const [kind, sub] = [bytes[6], bytes[7]];
      if (kind === 0 && typeof sub === "number" && [24, 19, 21, 16, 17].includes(sub)) {
        session.receive(SETTINGS);
      }
    };
    const { session, sent } = setup(responder);
    const memory = emptyMemory();
    memory.midiChannel = 4;
    memory.includeInTrails = [0, 1];
    memory.connectors[0].name = "Delay";
    assert.equal(await session.confirmControllerSettings(memory), "confirmed");
    assert.equal(sent.length, MEMORY_REQUESTS.length);
  });

  it("reports different settings when the pedal kept another value", async () => {
    const responder: Responder = (bytes, session) => {
      if (bytes[6] === 0 && bytes[7] === 24) session.receive(SETTINGS);
    };
    const { session } = setup(responder);
    const memory = emptyMemory();
    memory.midiChannel = 5;
    assert.equal(await session.confirmControllerSettings(memory), "different");
  });

  it("reports no-reply when the pedal does not send settings back", async () => {
    const { session } = setup(() => {});
    assert.equal(await session.confirmControllerSettings(emptyMemory()), "no-reply");
  });

  it("refuses a second operation while one is running", async () => {
    const { session } = setup(() => {});
    const reading = session.readAll();
    const result = await session.loadPreset(0, 0);
    assert.deepEqual(result, { ok: false, reason: "busy" });
    await reading;
  });

  it("reads every requested slot and writes that capture back", async () => {
    let introduced = false;
    const bank = 0;
    const responder: Responder = (bytes, session) => {
      const kind = bytes[6];
      const sub = bytes[7];
      if (kind === 0 && sub === 0) {
        session.receive(CONNECT);
        return;
      }
      if (kind === 0 && typeof sub === "number" && [24, 19, 21, 16, 17].includes(sub)) {
        if (!introduced) {
          introduced = true;
          session.receive(SETTINGS);
          session.receive(namesFor(0, { 3: "Clean" }));
          session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        } else {
          session.receive(SETTINGS);
        }
        return;
      }
      if (kind === 0 && sub === 32) {
        session.receive(dumpPreset(0, bank, "Slot"));
        session.receive(dumpPreset(1, bank, "Slot", true));
        return;
      }
      if (kind === 0 && sub === 18) {
        session.receive(presetBody(bytes[8] ?? 0, bank, [], "Slot"));
      }
    };
    const { session } = setup(responder);
    await session.readAll();
    const captured = await session.capturePedal(undefined, { banks: 1, presets: 2 });
    assert.equal(captured.ok, true);
    if (!captured.ok) return;
    assert.equal(captured.pedal.presets.length, 2);
    assert.equal(captured.pedal.midiChannel, 4);
    assert.equal(captured.pedal.presets[0]?.name, "Slot");
    assert.equal(captured.pedal.connectors[0]?.name, "Delay");
    const restored = await session.restorePedal({ ...captured.pedal, presets: [captured.pedal.presets[0]!] });
    assert.equal(restored.ok, true);
  });

  it("returns to the open preset after the dump", async () => {
    let introduced = false;
    const responder: Responder = (bytes, session) => {
      const kind = bytes[6];
      const sub = bytes[7];
      if (kind === 0 && sub === 0) {
        session.receive(CONNECT);
        return;
      }
      if (kind === 0 && typeof sub === "number" && [24, 19, 21, 16, 17].includes(sub)) {
        if (!introduced) {
          introduced = true;
          session.receive(SETTINGS);
          session.receive(namesFor(0, { 3: "Clean" }));
          session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        }
        return;
      }
      if (kind === 0 && sub === 32) {
        session.receive(dumpPreset(0, 0, "One"));
        session.receive(dumpPreset(1, 0, "Two", true));
        return;
      }
      if (kind === 0 && sub === 18) {
        session.receive(presetBody(bytes[8] ?? 0, 0, OPEN_CONNECTIONS, "Clean"));
      }
    };
    const { session, sent } = setup(responder);
    await session.readAll();
    const captured = await session.capturePedal(undefined, { banks: 1, presets: 2 });
    assert.equal(captured.ok, true);
    if (!captured.ok) return;
    assert.equal(captured.pedal.presets[0]?.name, "One");
    assert.equal(captured.pedal.presets[1]?.name, "Two");
    const requests = sent.filter((bytes) => bytes[6] === 0);
    assert.equal(requests.filter((bytes) => bytes[7] === 32).length, 1);
    assert.deepEqual(
      requests.filter((bytes) => bytes[7] === 18).map((bytes) => bytes[8]),
      [3],
    );
  });

  it("reads a slot the dump skipped", async () => {
    let introduced = false;
    const responder: Responder = (bytes, session) => {
      const kind = bytes[6];
      const sub = bytes[7];
      if (kind === 0 && sub === 0) {
        session.receive(CONNECT);
        return;
      }
      if (kind === 0 && typeof sub === "number" && [24, 19, 21, 16, 17].includes(sub)) {
        if (!introduced) {
          introduced = true;
          session.receive(SETTINGS);
          session.receive(namesFor(0, { 3: "Clean" }));
          session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        }
        return;
      }
      if (kind === 0 && sub === 32) session.receive(dumpPreset(0, 0, "Slot", true));
      if (kind === 0 && sub === 18 && bytes[8] === 1) {
        session.receive(presetBody(1, 0, OPEN_CONNECTIONS, "Filled"));
      }
      if (kind === 0 && sub === 18 && bytes[8] === 3) {
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
      }
    };
    const { session } = setup(responder);
    await session.readAll();
    const captured = await session.capturePedal(undefined, { banks: 1, presets: 2 });
    assert.equal(captured.ok, true);
    if (!captured.ok) return;
    assert.equal(captured.pedal.presets[1]?.name, "Filled");
  });

  it("stops a capture when a skipped slot still does not answer", async () => {
    let introduced = false;
    const responder: Responder = (bytes, session) => {
      const kind = bytes[6];
      const sub = bytes[7];
      if (kind === 0 && sub === 0) {
        session.receive(CONNECT);
        return;
      }
      if (kind === 0 && typeof sub === "number" && [24, 19, 21, 16, 17].includes(sub)) {
        if (!introduced) {
          introduced = true;
          session.receive(SETTINGS);
          session.receive(namesFor(0, { 3: "Clean" }));
          session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        }
        return;
      }
      if (kind === 0 && sub === 32) session.receive(dumpPreset(0, 0, "Slot", true));
    };
    const { session } = setup(responder);
    await session.readAll();
    const captured = await session.capturePedal(undefined, { banks: 1, presets: 2 });
    assert.equal(captured.ok, false);
    if (captured.ok) return;
    assert.equal(captured.reason, "no-body");
    assert.equal(captured.preset, 1);
  });

  it("uploads dump masks when the pedal asks for the next preset", async () => {
    const matrix = Array.from({ length: 16 }, () => [0, 0, 0] as [number, number, number]);
    matrix[1] = [16, 0, 0];
    const responder: Responder = (bytes, session) => {
      const kind = bytes[6];
      const sub = bytes[7];
      if (kind === 0 && typeof sub === "number" && [24, 19, 21, 16, 17].includes(sub)) {
        session.receive(frame([6, 1], [[32, [4]]]));
        return;
      }
      if (kind === 8 && sub === 0) session.receive(frame([8, 2]));
      if (kind === 8 && sub === 2) session.receive(frame([8, 2]));
      if (kind === 6 && sub === 1) session.receive(frame([8, 2]));
      if (kind === 8 && sub === 1) session.receive(frame([8, 1]));
    };
    const { session, sent } = setup(responder);
    const restored = await session.restorePedal({
      firmware: null,
      uuid: null,
      midiChannel: 4,
      deviceId: null,
      inputSplit: null,
      loopBypassPersistent: null,
      includeInTrails: null,
      connectors: [],
      presets: [
        {
          bank: 0,
          preset: 0,
          name: "Clean",
          advanced: true,
          tipTrails: 127,
          ringTrails: 127,
          connections: [{ from: 4, to: 1, engaged: true }],
          bypass: 0,
          matrix,
        },
      ],
    });
    assert.equal(restored.ok, true);
    if (restored.ok) {
      assert.match(restored.log ?? "", /OUT 8\/0/);
      assert.match(restored.log ?? "", /IN 8\/1/);
    }
    const uploads = sent.filter((bytes) => bytes[6] === 8);
    assert.deepEqual(
      uploads.map((bytes) => bytes[7]),
      [0, 2, 1],
    );
    assert.equal(uploads[1]?.[10], 0);
    assert.equal(uploads[1]?.[11], 0);
    assert.deepEqual(
      sent
        .filter((bytes) => bytes[6] === 8 || (bytes[6] === 6 && bytes[7] === 1))
        .map((bytes) => [bytes[6], bytes[7]]),
      [
        [8, 0],
        [8, 2],
        [6, 1],
        [8, 1],
      ],
    );
  });

  it("does not spend a queued ask on the next preset", async () => {
    const matrix = Array.from({ length: 16 }, () => [0, 0, 0] as [number, number, number]);
    const preset = {
      bank: 0,
      preset: 0,
      name: "Clean",
      advanced: false,
      tipTrails: 127,
      ringTrails: 127,
      connections: [],
      bypass: 65535,
      matrix,
    };
    const responder: Responder = (bytes, session) => {
      if (bytes[6] === 8 && bytes[7] === 0) {
        session.receive(frame([8, 2]));
        session.receive(frame([8, 2]));
      }
    };
    const { session, sent } = setup(responder);
    const restored = await session.restorePedal({
      firmware: null,
      uuid: null,
      midiChannel: null,
      deviceId: null,
      inputSplit: null,
      loopBypassPersistent: null,
      includeInTrails: null,
      connectors: [],
      presets: [preset, { ...preset, preset: 1 }],
    });
    assert.equal(restored.ok, false);
    if (restored.ok) return;
    assert.equal(restored.preset, 1);
    assert.equal(sent.filter((bytes) => bytes[6] === 8 && bytes[7] === 2).length, 1);
  });

  it("stops a capture when asked", async () => {
    let introduced = false;
    const responder: Responder = (bytes, session) => {
      if (bytes[6] === 0 && bytes[7] === 0) {
        session.receive(CONNECT);
        return;
      }
      if (!introduced && bytes[6] === 0) {
        introduced = true;
        session.receive(SETTINGS);
        session.receive(namesFor(0, { 3: "Clean" }));
        session.receive(presetBody(3, 0, OPEN_CONNECTIONS, "Clean"));
        return;
      }
      if (bytes[6] === 0 && bytes[7] === 22) session.receive(namesFor(bytes[8] ?? 0, {}));
    };
    const { session } = setup(responder);
    await session.readAll();
    const running = session.capturePedal(undefined, { banks: 1, presets: 2 });
    session.requestCancel();
    const result = await running;
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "cancelled");
  });

  it("writes a simple preset when the backup says the slot is simple", async () => {
    const responder = connectedResponder({
      onSelect: (session) => {
        session.receive(presetBody(3, 0, [], "Clean", false));
      },
    });
    const { session, sent } = setup(responder);
    await session.readAll();
    const current = session.memory.presets.find((item) => item.bank === 0 && item.preset === 3);
    assert.ok(current);
    if (current) current.advanced = true;
    const result = await session.savePreset(0, 3, [], "Clean", { advanced: false, tipTrails: null, ringTrails: null });
    assert.equal(result, "saved");
    const write = sent.filter((bytes) => bytes[6] === 6 && bytes[8] === 127);
    assert.equal(write.at(-1)?.[7], 0);
  });

  it("leaves the session and sends nothing afterwards", async () => {
    const { session, sent } = setup(connectedResponder());
    session.leave();
    assert.deepEqual(sent.at(-1), buildRequest(LEAVE_SESSION));
    const count = sent.length;
    const result = await session.readAll();
    assert.equal(result.cancelled, true);
    assert.equal(sent.length, count);
  });

  it("stops a read when the session is cancelled", async () => {
    const { session } = setup(() => {});
    const reading = session.readAll();
    session.cancel();
    const result = await reading;
    assert.equal(result.cancelled, true);
  });

  it("sends controller settings and adopts them as the snapshot", async () => {
    const { session, sent } = setup();
    const memory = emptyMemory();
    memory.midiChannel = 7;
    memory.connectors[0].name = "Delay";
    assert.equal(session.saveControllerSettings(memory), true);
    assert.deepEqual(sent.at(-1), buildControllerSettings(memory));
    assert.equal(session.memory.midiChannel, 7);
  });
});

describe("copyPresetBody", () => {
  it("moves a body onto another bank without touching the source", () => {
    const source = emptyMemory();
    source.presets.push({
      bank: 0,
      preset: 1,
      name: "Source",
      advanced: null,
      tipTrails: null,
      ringTrails: null,
      connections: [{ from: 4, to: 5, engaged: true }],
      hasBody: true,
    });
    const next = copyPresetBody(source, 0, 1, 2, 4);
    assert.equal(next.presets.find((item) => item.bank === 2 && item.preset === 4)?.connections.length, 1);
    assert.equal(source.presets.some((item) => item.bank === 2), false);
  });
});

describe("loop bypass", () => {
  /** A pedal on bank 0 preset 3 holding an advanced preset, which stores field 19 when a save carries it. */
  function advancedPedal(options: { keepsBypass?: boolean } = {}) {
    let mask = [0x7f, 0x7f, 0x03];
    const base = connectedResponder();
    const harness = setup((bytes, session) => {
      if (bytes[6] === 6 && bytes[7] === 2) {
        const at = bytes.findIndex((byte, index) => byte === 0x7f && bytes[index + 1] === 19 && bytes[index + 2] === 3);
        if (at > 0 && options.keepsBypass !== false) mask = bytes.slice(at + 3, at + 6);
        return;
      }
      if (equal(bytes, buildRequest(selectPreset(3)))) {
        session.receive(frame([6, 0, 3, 0, 127], [[5, [4]], [19, mask], [20, [127]], [32, text("Clean")]]));
        return;
      }
      base(bytes, session);
    });
    return harness;
  }
  const saves = (sent: number[][]) => sent.filter((bytes) => bytes[6] === 6 && bytes[7] === 2);

  it("stores the loops to bypass and reads them back", async () => {
    const { session, sent } = advancedPedal();
    await session.readAll();
    await session.loadPreset(0, 3);
    assert.equal(await session.savePreset(0, 3, OPEN_CONNECTIONS, "Clean", { bypass: 1 << 9 }), "saved");
    assert.ok(saves(sent)[0]?.join(",").includes("127,19,3,0,4,0"));
    assert.equal(session.memory.presets.find((item) => item.preset === 3)?.bypass, 0x200);
  });

  it("leaves the pedal's mask out of a save that did not change it", async () => {
    const { session, sent } = advancedPedal();
    await session.readAll();
    await session.loadPreset(0, 3);
    assert.equal(await session.savePreset(0, 3, OPEN_CONNECTIONS, "Clean"), "saved");
    assert.equal(saves(sent)[0]?.join(",").includes("127,19,3"), false);
    assert.equal(session.memory.presets.find((item) => item.preset === 3)?.bypass, 0xffff);
  });

  it("says so when the pedal keeps its own mask", async () => {
    const { session } = advancedPedal({ keepsBypass: false });
    await session.readAll();
    await session.loadPreset(0, 3);
    assert.equal(await session.savePreset(0, 3, OPEN_CONNECTIONS, "Clean", { bypass: 0 }), "bypass-rejected");
  });

  it("sends the live CC for a loop on the pedal's channel", async () => {
    const { session, sent } = advancedPedal();
    assert.equal(session.sendLoopBypass(9, true), false);
    await session.readAll();
    assert.equal(session.sendLoopBypass(9, true), true);
    assert.deepEqual(sent.at(-1), [0xb3, 11, 0]);
    assert.equal(session.sendLoopBypass(8, false), true);
    assert.deepEqual(sent.at(-1), [0xb3, 18, 127]);
    assert.equal(session.sendLoopBypass(2, true), false);
  });
});
