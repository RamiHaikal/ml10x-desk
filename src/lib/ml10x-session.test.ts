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
