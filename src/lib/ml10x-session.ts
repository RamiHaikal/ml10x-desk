/**
 * The ML10X editor conversation, independent of React and of Web MIDI.
 *
 * The hook owns MIDI access, port choice, and UI copy. This owns the message
 * order, the waits, the read-back comparison, and the memory snapshot. A
 * transport is anything with `send(bytes)`; feed replies in through
 * `receive(bytes)`. Tests use a fake transport and a fake clock.
 */

import {
  ENTER_SESSION,
  LEAVE_SESSION,
  MEMORY_REQUESTS,
  SysexReassembler,
  activePreset,
  buildControllerSettings,
  buildPreset,
  buildRequest,
  cleanPresetName,
  emptyMemory,
  keepOpenBankNames,
  mergeBankNames,
  presetNeedsAdvanced,
  remember,
  sameConnectionSet,
  selectBank,
  selectPreset,
  type Connection,
  type DeviceMemory,
  type PresetMemory,
  type SysexView,
} from "./ml10x-memory.ts";

export type SessionTransport = {
  send(bytes: number[]): void;
};

export type SessionClock = {
  now(): number;
  delay(ms: number): Promise<void>;
};

export const SESSION_TIMING = {
  /** How long the pedal gets to accept the session. */
  enter: 2000,
  /** Gap between the memory requests sent after the session opens. */
  requestGap: 30,
  /** Upper bound for the whole memory read. */
  readCap: 30000,
  /** The read is over after this long with no message. */
  readQuiet: 1200,
  /** After the dump-complete marker, a shorter quiet window is enough. */
  dumpQuiet: 450,
  /** Longest wait for a bank's names. */
  bankCap: 5000,
  bankQuiet: 1000,
  /** Longest wait for a preset body after selecting it. */
  presetBody: 1500,
  /** The pedal needs a moment to store a preset before it is read back. */
  saveSettle: 700,
  saveReadBack: 1500,
  /** Pause after a bank select before the preset select. */
  bankSelectSettle: 80,
  /** How long the settings read-back gets to answer. */
  settingsConfirm: 1500,
  /** How often the waits sample. */
  tick: 20,
} as const;

const realClock: SessionClock = {
  now: () => Date.now(),
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export type ReadResult = {
  cancelled: boolean;
  /** Messages the pedal sent, including names and the active preset. */
  packets: number;
  /** The bank the active preset belongs to, when one was sent. */
  openBank: number;
};

export type PresetLoadResult =
  | { ok: true; connections: number }
  | { ok: false; reason: "busy" | "cancelled" | "no-body" };

export type BankLoadResult =
  | { ok: true; named: number; connections: number | null }
  | { ok: false; reason: "busy" | "cancelled" | "no-names" };

export type SavePresetResult = "saved" | "name-rejected" | "rejected" | "unavailable" | "busy" | "cancelled";

/** Move a body the pedal sent for one preset onto another, for a bank the pedal has not selected yet. */
export function copyPresetBody(
  memory: DeviceMemory,
  fromBank: number,
  fromPreset: number,
  bank: number,
  preset: number,
) {
  const source = memory.presets.find((item) => item.bank === fromBank && item.preset === fromPreset);
  if (!source?.hasBody) return memory;
  const presets = memory.presets.map((item) => ({
    ...item,
    connections: item.connections.map((connection) => ({ ...connection })),
  }));
  let target = presets.find((item) => item.bank === bank && item.preset === preset);
  if (!target) {
    target = {
      bank,
      preset,
      name: "",
      advanced: null,
      tipTrails: null,
      ringTrails: null,
      connections: [],
      hasBody: false,
    };
    presets.push(target);
  }
  target.hasBody = true;
  target.advanced = source.advanced;
  target.tipTrails = source.tipTrails;
  target.ringTrails = source.ringTrails;
  target.connections = source.connections.map((connection) => ({ ...connection }));
  if (!target.name && source.name) target.name = source.name;
  presets.sort((left, right) => left.bank * 128 + left.preset - (right.bank * 128 + right.preset));
  return { ...memory, presets };
}

export class Ml10xSession {
  private readonly transport: SessionTransport;
  private readonly clock: SessionClock;
  private readonly onMemory?: (memory: DeviceMemory, view: SysexView | null) => void;
  private readonly assembler = new SysexReassembler();
  private state: DeviceMemory = emptyMemory();
  private handler: ((view: SysexView) => void) | null = null;
  private running = false;
  private stopped = false;
  /** The bank the pedal is currently on. Saves and loads select it first. */
  private bank: number | null = null;

  constructor(options: {
    transport: SessionTransport;
    clock?: SessionClock;
    /** Called for every message the pedal sends, after it is merged into memory. A null view is a state-only update. */
    onMemory?: (memory: DeviceMemory, view: SysexView | null) => void;
  }) {
    this.transport = options.transport;
    this.clock = options.clock ?? realClock;
    this.onMemory = options.onMemory;
  }

  get memory(): DeviceMemory {
    return this.state;
  }

  get busy(): boolean {
    return this.running;
  }

  /** Feed one SysEx message from the pedal. Chunks are reassembled first. */
  receive(bytes: number[]) {
    for (const view of this.assembler.push(bytes)) {
      this.state = remember(this.state, view);
      this.onMemory?.(this.state, view);
      this.handler?.(view);
    }
  }

  /** Enter the session, ask for settings and names, and wait for the pedal to go quiet. */
  async readAll(): Promise<ReadResult> {
    if (this.running || this.stopped) return { cancelled: true, packets: 0, openBank: 0 };
    this.running = true;
    this.state = emptyMemory();
    let pending = 0;
    this.handler = () => {
      pending += 1;
    };
    try {
      this.transport.send(buildRequest(ENTER_SESSION));
      const entered = await this.waitFor(() => this.state.connected, SESSION_TIMING.enter, 50);
      if (!entered) return { cancelled: this.stopped, packets: 0, openBank: 0 };
      for (const request of MEMORY_REQUESTS) {
        if (this.stopped) return { cancelled: true, packets: 0, openBank: 0 };
        this.transport.send(buildRequest(request));
        await this.clock.delay(SESSION_TIMING.requestGap);
      }
      let quietFor = 0;
      const limit = this.clock.now() + SESSION_TIMING.readCap;
      while (this.clock.now() < limit && quietFor < SESSION_TIMING.readQuiet) {
        if (this.stopped) return { cancelled: true, packets: 0, openBank: 0 };
        const seen = pending;
        await this.clock.delay(150);
        if (pending === seen) quietFor += 150;
        else quietFor = 0;
        if (this.state.dumpComplete && quietFor >= SESSION_TIMING.dumpQuiet) break;
      }
      const open = activePreset(this.state);
      const openBank = open?.bank ?? 0;
      this.state = keepOpenBankNames(this.state, openBank);
      this.bank = openBank;
      this.emit();
      return { cancelled: this.stopped, packets: this.state.packets, openBank };
    } finally {
      this.handler = null;
      this.running = false;
    }
  }

  /** Select a bank and preset and wait for that preset's routing. */
  async loadPreset(bank: number, preset: number): Promise<PresetLoadResult> {
    if (this.running) return { ok: false, reason: "busy" };
    this.running = true;
    let gotBody = false;
    let armed = this.bank === bank;
    let lastMessageAt = 0;
    const bankReply = { seen: false };
    this.handler = (message) => {
      lastMessageAt = this.clock.now();
      const [kind, sub, presetNumber = 0, bankNumber = 0] = message.functions;
      if (kind !== 6 || sub !== 0) return;
      if (!armed) {
        bankReply.seen = true;
        if (bankNumber === bank && presetNumber === preset) gotBody = true;
      } else if (bankNumber !== bank || presetNumber !== preset) {
        this.state = copyPresetBody(this.state, bankNumber, presetNumber, bank, preset);
        this.emit();
        gotBody = true;
      } else {
        gotBody = true;
      }
    };
    try {
      if (this.bank !== bank) {
        this.transport.send(buildRequest(selectBank(bank)));
        await this.waitUntilQuiet(() => bankReply.seen, () => lastMessageAt, 1200, 120);
        if (this.stopped) return { ok: false, reason: "cancelled" };
        this.bank = bank;
        if (!gotBody) {
          armed = true;
          this.transport.send(buildRequest(selectPreset(preset)));
          await this.waitFor(() => gotBody, SESSION_TIMING.presetBody, SESSION_TIMING.tick);
        }
      } else {
        this.transport.send(buildRequest(selectPreset(preset)));
        await this.waitFor(() => gotBody, SESSION_TIMING.presetBody, SESSION_TIMING.tick);
      }
      if (this.stopped) return { ok: false, reason: "cancelled" };
      if (!gotBody) return { ok: false, reason: "no-body" };
      const loaded = this.state.presets.find((item) => item.bank === bank && item.preset === preset);
      return { ok: true, connections: loaded?.connections.length ?? 0 };
    } finally {
      this.handler = null;
      this.running = false;
    }
  }

  /** Select a bank and wait for its preset-name list. */
  async loadBank(bank: number): Promise<BankLoadResult> {
    if (this.running) return { ok: false, reason: "busy" };
    this.running = true;
    let sawNames = false;
    let lastMessageAt = 0;
    this.handler = (message) => {
      lastMessageAt = this.clock.now();
      const [kind, sub] = message.functions;
      if (kind === 6 && sub === 2) {
        sawNames = true;
        // The reply can name a different bank than the one requested; keep the
        // requested bank's list, as the desk has always done for a bank load.
        this.state = mergeBankNames(this.state, bank, message.fields);
        this.emit();
      }
    };
    try {
      this.transport.send(buildRequest(selectBank(bank)));
      await this.waitUntilQuiet(
        () => sawNames,
        () => lastMessageAt,
        SESSION_TIMING.bankCap,
        SESSION_TIMING.bankQuiet,
      );
      if (this.stopped) return { ok: false, reason: "cancelled" };
      this.bank = bank;
      if (!sawNames) return { ok: false, reason: "no-names" };
      const named = this.state.presets.filter(
        (item) => item.bank === bank && item.name.trim().length > 0,
      ).length;
      const body = this.state.presets.find(
        (item) => item.bank === bank && item.preset === 0 && item.hasBody,
      );
      return { ok: true, named, connections: body ? body.connections.length : null };
    } finally {
      this.handler = null;
      this.running = false;
    }
  }

  /**
   * Write the preset that is open, then select it again and compare the reply with
   * what was sent. Returns "saved" only when the read-back matches.
   */
  async savePreset(
    bank: number,
    preset: number,
    connections: readonly Connection[],
    name: string,
  ): Promise<SavePresetResult> {
    if (this.stopped) return "cancelled";
    if (this.running) return "busy";
    const existing = this.state.presets.find(
      (item) => item.bank === bank && item.preset === preset && item.hasBody,
    );
    if (!existing) return "unavailable";
    const writtenName = cleanPresetName(name);
    const advanced = existing.advanced === true || presetNeedsAdvanced(connections);
    const nextPreset: PresetMemory = {
      ...existing,
      name: writtenName,
      advanced,
      connections: connections.map((connection) => ({ ...connection })),
    };
    this.running = true;
    let gotBody = false;
    let captureName = false;
    let sawNameField = false;
    let replyName = "";
    this.handler = (message) => {
      const [kind, sub, replyPreset = 0, replyBank = 0] = message.functions;
      if (!((kind === 6 && sub === 0) || kind === 7)) return;
      if (replyBank !== bank || replyPreset !== preset) return;
      gotBody = true;
      if (!captureName) return;
      const nameField = message.fields.find((field) => field.id === 32);
      sawNameField = nameField !== undefined;
      replyName = nameField ? cleanPresetName(String.fromCharCode(...nameField.data)) : "";
    };
    try {
      if (this.bank !== bank) {
        this.transport.send(buildRequest(selectBank(bank)));
        await this.clock.delay(SESSION_TIMING.bankSelectSettle);
        if (this.stopped) return "cancelled";
      }
      this.bank = bank;
      gotBody = false;
      this.transport.send(buildRequest(selectPreset(preset)));
      await this.waitFor(() => gotBody, 1200, SESSION_TIMING.tick);
      if (this.stopped) return "cancelled";
      gotBody = false;
      this.transport.send(buildPreset(nextPreset));
      await this.clock.delay(SESSION_TIMING.saveSettle);
      if (this.stopped) return "cancelled";
      gotBody = false;
      captureName = true;
      sawNameField = false;
      this.transport.send(buildRequest(selectPreset(preset)));
      await this.waitFor(() => gotBody, SESSION_TIMING.saveReadBack, SESSION_TIMING.tick);
      if (this.stopped) return "cancelled";
      if (!gotBody) return "rejected";
      const stored = this.state.presets.find((item) => item.bank === bank && item.preset === preset);
      if (!stored || !sameConnectionSet(stored.connections, connections)) return "rejected";
      if (sawNameField && replyName !== writtenName) return "name-rejected";
      this.state = {
        ...this.state,
        presets: this.state.presets.map((item) =>
          item.bank === bank && item.preset === preset ? { ...item, name: writtenName } : item,
        ),
      };
      this.emit();
      return "saved";
    } finally {
      this.handler = null;
      this.running = false;
    }
  }

  /** Send the settings message built from `memory`, and adopt it as the session state. */
  saveControllerSettings(memory: DeviceMemory) {
    if (this.running || this.stopped) return false;
    this.transport.send(buildControllerSettings(memory));
    this.state = memory;
    this.emit();
    return true;
  }

  /**
   * Ask the pedal for its settings and compare the fields it sends back with the
   * memory that was written. Only the fields present in the reply are compared.
   * "no-reply" means the pedal did not send a settings block, not that the write failed.
   */
  async confirmControllerSettings(expected: DeviceMemory): Promise<"confirmed" | "different" | "no-reply"> {
    if (this.running || this.stopped) return "no-reply";
    this.running = true;
    let settingsSeen = false;
    const seen = new Set<number>();
    this.handler = (message) => {
      const [kind, sub] = message.functions;
      if (kind !== 6 || sub !== 1) return;
      settingsSeen = true;
      for (const field of message.fields) seen.add(field.id);
    };
    try {
      for (const request of MEMORY_REQUESTS) {
        if (this.stopped) return "no-reply";
        this.transport.send(buildRequest(request));
        await this.clock.delay(SESSION_TIMING.requestGap);
      }
      await this.waitFor(() => settingsSeen, SESSION_TIMING.settingsConfirm, 50);
      if (this.stopped || !settingsSeen || seen.size === 0) return "no-reply";
      return this.settingsMatch(expected, seen) ? "confirmed" : "different";
    } finally {
      this.handler = null;
      this.running = false;
    }
  }

  private settingsMatch(expected: DeviceMemory, seen: ReadonlySet<number>) {
    const text = (value: string | undefined) => (value ?? "").trim();
    for (let id = 0; id < 14; id += 1) {
      const actual = this.state.connectors[id];
      const wanted = expected.connectors[id];
      if (!actual || !wanted) continue;
      if (seen.has(id) && text(actual.name) !== text(wanted.name)) return false;
      if (seen.has(id + 48) && text(actual.shortName) !== text(wanted.shortName)) return false;
      if (seen.has(id + 64) && text(actual.inputName) !== text(wanted.inputName)) return false;
      if (seen.has(id + 80) && text(actual.outputName) !== text(wanted.outputName)) return false;
    }
    if (seen.has(32) && this.state.midiChannel !== expected.midiChannel) return false;
    if (
      seen.has(33) &&
      (this.state.includeInTrails?.[0] ?? 0) !== (expected.includeInTrails?.[0] ?? 0)
    ) {
      return false;
    }
    if (
      seen.has(33) &&
      (this.state.includeInTrails?.[1] ?? 0) !== (expected.includeInTrails?.[1] ?? 0)
    ) {
      return false;
    }
    if (seen.has(34) && this.state.deviceId !== expected.deviceId) return false;
    if (seen.has(35) && this.state.inputSplit !== expected.inputSplit) return false;
    if (seen.has(36) && this.state.loopBypassPersistent !== expected.loopBypassPersistent) return false;
    return true;
  }

  /** Leave the editor session. Safe to call more than once. */
  leave() {
    if (this.stopped) return;
    this.stopped = true;
    this.handler = null;
    try {
      this.transport.send(buildRequest(LEAVE_SESSION));
    } catch {
      // The port may already be gone.
    }
  }

  /** Stop waiting without sending anything. Used when the port disappears. */
  cancel() {
    this.stopped = true;
    this.handler = null;
  }

  private emit() {
    // A state change without a new message still has to reach the UI.
    this.onMemory?.(this.state, null);
  }

  private async waitFor(ready: () => boolean, cap: number, tick: number) {
    const started = this.clock.now();
    while (!ready() && this.clock.now() - started < cap) {
      await this.clock.delay(tick);
      if (this.stopped) return false;
    }
    return ready();
  }

  private async waitUntilQuiet(
    ready: () => boolean,
    lastMessageAt: () => number,
    cap: number,
    quietFor: number,
  ) {
    const started = this.clock.now();
    await this.waitFor(ready, cap, 20);
    let quiet = 0;
    while (this.clock.now() - started < cap && quiet < quietFor) {
      const mark = lastMessageAt();
      await this.clock.delay(20);
      quiet = mark === lastMessageAt() ? quiet + 20 : 0;
    }
  }
}
