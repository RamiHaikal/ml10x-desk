import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSysex, settleBypass, type Connection, type MatrixRow } from "./ml10x-memory.ts";
import { Ml10xSession, type CapturedPedal, type CapturedPreset } from "./ml10x-session.ts";

/** Waiting delivers the replies that are due, so an answer is never there before the wait starts. */
class PedalClock {
  private time = 0;
  private due: Array<{ at: number; run: () => void }> = [];
  now() {
    return this.time;
  }
  later(run: () => void, ms = 10) {
    this.due.push({ at: this.time + ms, run });
  }
  async delay(ms: number) {
    this.time += ms;
    const ready = this.due.filter((item) => item.at <= this.time);
    this.due = this.due.filter((item) => item.at > this.time);
    for (const item of ready) item.run();
  }
}

function frame(functions: readonly number[], fields: Array<[number, number[]]> = []) {
  const bytes = [0xf0, 0x00, 0x21, 0x24, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  functions.forEach((value, index) => {
    bytes[6 + index] = value;
  });
  for (const [id, data] of fields) bytes.push(0x7f, id, data.length, ...data);
  const sum = bytes.reduce((value, byte) => value ^ byte, 0) & 0x7f;
  return [...bytes, sum, 0xf7];
}

const text = (value: string) => [...value].map((char) => char.charCodeAt(0));
const EMPTY_MATRIX = Array.from({ length: 16 }, (): MatrixRow => [0, 0, 0]);
const DUMPED = 8;

type Slot = { advanced: boolean; fields: Array<[number, number[]]> };

/** A pedal that stores what a save sends and answers from that store. */
async function connectedPedal(
  stored: Record<number, Slot> = {},
  { dumpGap = 0, bankChange = 0, drops = -1 } = {},
) {
  const clock = new PedalClock();
  const slots = new Map(Object.entries(stored).map(([key, slot]) => [Number(key), slot]));
  const at = { bank: 0, preset: 1 };
  const sent: number[][] = [];
  let dumping = 0;
  const slotKey = () => at.bank * 128 + at.preset;
  const body = () => {
    const slot = slots.get(slotKey()) ?? { advanced: false, fields: [[0, [0, 4, 0]], [4, [4, 2, 0]], [32, text("Old")]] };
    session.receive(
      frame([6, 0, at.preset, at.bank, slot.advanced ? 1 : 0], [...slot.fields, [20, [slot.advanced ? 127 : 0]]]),
    );
  };
  const names = () => session.receive(frame([6, 2, 0, at.bank], [[1, text(slots.has(1) ? "New" : "Old")]]));
  const handle = (bytes: number[]): void => {
    // Like the real pedal: nothing else is answered until the dump is over.
    if (clock.now() < dumping) return clock.later(() => handle(bytes), dumping - clock.now());
    const [kind, sub, value = 0] = bytes.slice(6, 9);
    if (kind === 0 && sub === 0) session.receive(frame([1, 0]));
    if (kind === 0 && sub === 24) {
      session.receive(frame([6, 1], [[32, [1]]]));
      names();
      body();
    }
    if (kind === 0 && sub === 22) {
      at.bank = value;
      at.preset = 0;
      body();
      dumping = clock.now() + bankChange;
      clock.later(names, bankChange);
    }
    if (kind === 0 && sub === 18) {
      at.preset = value;
      body();
    }
    if (kind === 0 && sub === 32) {
      dumping = clock.now() + DUMPED * dumpGap;
      for (let preset = 0; preset < DUMPED; preset += 1) {
        if (preset === drops) continue;
        const send = () => session.receive(
          frame([7, preset === DUMPED - 1 ? 2 : 1, preset, 0], [
            [19, [0, 0, 0]],
            [20, [0]],
            [32, text("Dump")],
            ...EMPTY_MATRIX.map((row, index): [number, number[]] => [48 + index, row]),
          ]),
        );
        if (dumpGap === 0) send();
        else clock.later(send, (preset + 1) * dumpGap);
      }
    }
    if (kind === 6 && (sub === 0 || sub === 2)) {
      const fields = parseSysex(bytes)?.fields ?? [];
      slots.set(slotKey(), {
        advanced: sub === 2,
        fields: fields.filter((field) => field.id !== 20).map((field) => [field.id, field.data]),
      });
    }
    if (kind === 8 && sub === 2) slots.set((bytes[10] ?? 0) * 128 + (bytes[11] ?? 0), { advanced: true, fields: [[32, text("New")]] });
    if ((kind === 8 && sub !== 1) || (kind === 6 && sub === 1)) session.receive(frame([8, 2]));
    if (kind === 8 && sub === 1) session.receive(frame([8, 1]));
  };
  const session: Ml10xSession = new Ml10xSession({
    clock,
    transport: {
      send: (bytes) => {
        sent.push(bytes);
        clock.later(() => handle(bytes));
      },
    },
  });
  await session.readAll();
  return { session, at, sent, slots };
}

const CHAIN: Connection[] = [
  { from: 0, to: 4, engaged: true },
  { from: 4, to: 2, engaged: true, sumSlot: 0 },
];
const BOUNDS = { banks: 1, presets: DUMPED };

function backup(session: Ml10xSession, preset: Partial<CapturedPreset>): CapturedPedal {
  return {
    firmware: null,
    uuid: null,
    midiChannel: 1,
    deviceId: null,
    inputSplit: null,
    loopBypassPersistent: null,
    includeInTrails: null,
    connectors: session.memory.connectors,
    presets: [
      {
        bank: 0,
        preset: 1,
        name: "New",
        advanced: true,
        tipTrails: null,
        ringTrails: null,
        connections: CHAIN,
        bypass: 0,
        matrix: null,
        ...preset,
      },
    ],
  };
}

describe("backup and restore around an open preset", () => {
  it("goes back to the preset that was open, not the highest one read", async () => {
    const { session, at } = await connectedPedal();
    await session.loadPreset(0, 5);
    await session.loadPreset(0, 2);
    for (let round = 0; round < 2; round += 1) {
      assert.equal((await session.capturePedal(undefined, BOUNDS)).ok, true);
      assert.deepEqual(at, { bank: 0, preset: 2 });
      assert.deepEqual(session.openPreset, { bank: 0, preset: 2 });
    }
  });

  it("ignores Stop when nothing is running", async () => {
    const { session } = await connectedPedal();
    session.requestCancel();
    assert.equal((await session.loadPreset(0, 3)).ok, true);
    assert.equal(await session.savePreset(0, 3, CHAIN, "New"), "saved");
  });

  it("still loads and saves after Stop is pressed twice", async () => {
    const { session, at } = await connectedPedal();
    const running = session.capturePedal(undefined, BOUNDS);
    session.requestCancel();
    session.requestCancel();
    assert.equal((await running).ok, false);
    session.requestCancel();
    assert.deepEqual(at, { bank: 0, preset: 1 });
    assert.equal((await session.loadPreset(0, 3)).ok, true);
  });

  it("waits for the pedal to finish sending before Stop is over", async () => {
    const { session, at } = await connectedPedal({}, { dumpGap: 400 });
    const running = session.capturePedal(undefined, BOUNDS);
    session.requestCancel();
    const stopped = await running;
    assert.equal(!stopped.ok && stopped.reason, "cancelled");
    assert.equal(session.memory.dumpComplete, true);
    assert.deepEqual(at, { bank: 0, preset: 1 });
    assert.equal((await session.loadPreset(0, 3)).ok, true);
  });

  it("reads a dropped slot in another bank, and comes back, though a bank change takes 5 s", async () => {
    const { session, at } = await connectedPedal({}, { bankChange: 5100, drops: 3 });
    assert.equal((await session.loadPreset(1, 6)).ok, true);
    const captured = await session.capturePedal(undefined, BOUNDS);
    assert.equal(captured.ok && captured.pedal.presets.length, DUMPED);
    assert.deepEqual(at, { bank: 1, preset: 6 });
    assert.equal(await session.savePreset(0, 3, CHAIN, "New"), "saved");
  });

  it("restores the saved bypass when it writes presets one by one", async () => {
    const { session, slots } = await connectedPedal();
    // This pedal answers a settings request with a preset as well, as the real one does.
    assert.equal((await session.restorePedal(backup(session, { bypass: 1 << 9 }))).ok, true);
    assert.deepEqual(slots.get(1)?.fields.find(([id]) => id === 19)?.[1], [0, 4, 0]);
  });

  it("turns every jack on when an old file has no bypass", async () => {
    const { session, slots } = await connectedPedal();
    assert.equal((await session.restorePedal(backup(session, { bypass: null }))).ok, true);
    assert.deepEqual(slots.get(1)?.fields.find(([id]) => id === 19)?.[1], [0, 0, 0]);
  });

  it("reads the names again after a restore and forgets what was there before", async () => {
    const { session, at } = await connectedPedal();
    await session.loadPreset(0, 5);
    await session.loadPreset(0, 1);
    assert.equal((await session.restorePedal(backup(session, { matrix: EMPTY_MATRIX }))).ok, true);
    assert.equal(session.memory.presets.find((item) => item.preset === 1)?.name, "New");
    assert.equal(session.memory.presets.some((item) => item.preset === 5), false);
    assert.deepEqual(at, { bank: 0, preset: 1 });
  });
});

describe("a simple save", () => {
  const DIRECT: Connection[] = [{ from: 0, to: 2, engaged: true, sumSlot: 0 }];

  /** Like the unit: a link into an output comes back flagged as bypassed. */
  function flagOutputs(slots: Map<number, Slot>) {
    const set = slots.set.bind(slots);
    slots.set = (key, slot) =>
      set(key, {
        ...slot,
        fields: slot.fields.map(([id, data]): [number, number[]] =>
          !slot.advanced && data.length === 3 && (data[1] === 2 || data[1] === 3) ? [id, [data[0] ?? 0, data[1], 1]] : [id, data],
        ),
      });
  }

  it("is saved when the pedal flags a link into an output", async () => {
    const { session, slots } = await connectedPedal({ 1: { advanced: false, fields: [[32, text("Empty")]] } });
    flagOutputs(slots);
    assert.equal(await session.savePreset(0, 1, DIRECT, "Direct"), "saved");
    assert.deepEqual(slots.get(1)?.fields.find(([id]) => id === 0)?.[1], [0, 2, 1]);
    const stored = session.memory.presets.find((item) => item.bank === 0 && item.preset === 1);
    assert.equal(stored?.advanced, false);
    assert.deepEqual(stored?.connections, DIRECT);
  });

  it("is still rejected when a loop comes back bypassed", async () => {
    const { session, slots } = await connectedPedal({ 1: { advanced: false, fields: [[32, text("Empty")]] } });
    const set = slots.set.bind(slots);
    slots.set = (key, slot) =>
      set(key, { ...slot, fields: slot.fields.map(([id, data]): [number, number[]] => [id, data[1] === 4 ? [data[0] ?? 0, 4, 1] : data]) });
    assert.equal(await session.savePreset(0, 1, CHAIN, "Chain"), "rejected");
  });
});

describe("loop bypass between simple and advanced", () => {
  const bypassed: Connection[] = [{ ...CHAIN[0]!, engaged: false }, CHAIN[1]!];
  const split: Connection = { from: 0, to: 3, engaged: true, sumSlot: 0 };

  it("moves link flags into the mask, and back", () => {
    const advanced = settleBypass([...bypassed, split], 0, true);
    assert.equal(advanced.bypass, 1 << 4);
    assert.ok(advanced.connections.every((connection) => connection.engaged));
    assert.deepEqual(settleBypass(advanced.connections.slice(0, 2), advanced.bypass, false), {
      connections: bypassed,
      bypass: 0,
    });
  });

  it("keeps a loop off when a split makes the preset advanced, and reports it saved", async () => {
    const { session, slots } = await connectedPedal({
      1: { advanced: false, fields: [[0, [0, 4, 1]], [4, [4, 2, 0]], [32, text("Old")]] },
    });
    const loaded = session.memory.presets.find((item) => item.preset === 1)?.connections ?? [];
    assert.equal(await session.savePreset(0, 1, [...loaded, split], "Old", { bypass: 0 }), "saved");
    assert.equal(slots.get(1)?.advanced, true);
    assert.deepEqual(slots.get(1)?.fields.find(([id]) => id === 19)?.[1], [16, 0, 0]);
  });
});
