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
  buildPresetUpload,
  buildRequest,
  LOOP_BYPASS_MASK,
  cleanPresetName,
  emptyMemory,
  keepOpenBankNames,
  mergeBankNames,
  ML10X_BANK_COUNT,
  ML10X_PRESETS_PER_BANK,
  presetNeedsAdvanced,
  remember,
  sameConnectionSet,
  savedLoopBypass,
  settleBypass,
  takeSysexFrames,
  REQUEST_BACKUP_DUMP,
  type MatrixRow,
  selectBank,
  selectPreset,
  type Connection,
  type DeviceMemory,
  type PresetMemory,
  type SysexView,
} from "./ml10x-memory.ts";
import { encode, loopEngage, loopForGroup } from "./ml10x-map.ts";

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
  /** A bank change keeps the pedal busy for about 5.1 s. It answers a preset select only after that. */
  bankChange: 7000,
  /** How long the settings read-back gets to answer. */
  settingsConfirm: 1500,
  /** How often the waits sample. */
  tick: 20,
  /** Longest wait for the backup dump to finish. */
  dumpCap: 120000,
  /** How long a backup upload waits for the pedal to ask for the next preset. */
  dumpUpload: 5000,
  /** How long to wait after the finished signal. The pedal can still be storing. */
  dumpUploadEnd: 20000,
  /** Give up when the dump goes this long with no message before it finishes. */
  dumpStall: 2500,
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

export type SavePresetResult = "saved" | "name-rejected" | "bypass-rejected" | "rejected" | "unavailable" | "busy" | "cancelled";

export type SavePresetOptions = {
  /** Chooses the simple or advanced write. Omitted keeps the pedal's current mode. */
  advanced?: boolean;
  tipTrails?: number | null;
  ringTrails?: number | null;
  /** Loops to store as bypassed (advanced only). Omitted leaves the pedal's own mask alone. */
  bypass?: number;
};

export type PedalTransferProgress = {
  bank: number;
  preset: number;
  /** How many slots have been finished, counting from 1. */
  index: number;
  total: number;
};

/** One preset as stored in a desk backup. `advanced` is the mode to write back. */
export type CapturedPreset = {
  bank: number;
  preset: number;
  name: string;
  advanced: boolean;
  tipTrails: number | null;
  ringTrails: number | null;
  connections: Connection[];
  /** Field 19. Null when the body did not include it. */
  bypass: number | null;
  /** Dump fields 48–63. Null when the body listed sources in fields 0–15 instead. */
  matrix: MatrixRow[] | null;
};

/** Controller settings plus every preset a capture read. Firmware and UUID are identity, not something to write back. */
export type CapturedPedal = {
  firmware: string | null;
  uuid: string | null;
  midiChannel: number | null;
  deviceId: number | null;
  inputSplit: boolean | null;
  loopBypassPersistent: boolean | null;
  includeInTrails: number[] | null;
  connectors: DeviceMemory["connectors"];
  presets: CapturedPreset[];
};

export type PedalTransferResult =
  | { ok: true; pedal: CapturedPedal; log?: string }
  | {
      ok: false;
      reason:
        | "busy"
        | "cancelled"
        | "no-body"
        | "no-names"
        | "rejected"
        | "name-rejected"
        | "unavailable"
        | "different"
        | "no-reply"
        | "unfinished";
      bank?: number;
      preset?: number;
      /** MIDI lines from this transfer, for the restore screen. */
      log?: string;
    };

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
  target.bypass = source.bypass ?? null;
  target.connections = source.connections.map((connection) => ({ ...connection }));
  if (!target.name && source.name) target.name = source.name;
  presets.sort((left, right) => left.bank * 128 + left.preset - (right.bank * 128 + right.preset));
  return { ...memory, presets };
}

function hexBytes(bytes: number[]) {
  return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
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
  /** Set by a backup or restore the user stopped. Waits return early; the session stays open. */
  private cancelRequested = false;
  /** The bank the pedal is currently on. Saves and loads select it first. */
  private bank: number | null = null;
  /** When the last bank change was sent. */
  private bankSentAt: number | null = null;
  /** The preset the pedal was last told to open. */
  private open: { bank: number; preset: number } | null = null;
  /** A backup or restore is under way, so there is something for Stop to stop. */
  private transferring = false;
  /** Bytes of a SysEx message that arrived split across MIDI packets. */
  private pendingSysex: number[] = [];
  /** While a restore upload is running, MIDI lines are kept for the App settings log. */
  private traceEnabled = false;
  private traceLines: string[] = [];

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
    const taken = takeSysexFrames(this.pendingSysex.concat(bytes));
    this.pendingSysex = taken.rest;
    if (this.traceEnabled && taken.frames.length === 0 && bytes.includes(0xf0)) {
      this.trace(`IN unparsed len ${bytes.length} ${hexBytes(bytes.slice(0, 16))}`);
    }
    for (const frame of taken.frames) {
      const views = this.assembler.push(frame);
      if (this.traceEnabled && views.length === 0) this.trace(`IN held len ${frame.length}`);
      for (const view of views) {
        if (this.traceEnabled) {
          const [kind = 0, sub = 0, preset = 0, bank = 0] = view.functions;
          this.trace(`IN ${kind}/${sub} bank ${bank} preset ${preset} len ${frame.length}`);
        }
        this.state = remember(this.state, view);
        this.onMemory?.(this.state, view);
        this.handler?.(view);
      }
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
      this.open = open ? { bank: open.bank, preset: open.preset } : null;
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
        this.sendBank(bank);
        await this.waitUntilQuiet(() => bankReply.seen, () => lastMessageAt, 1200, 120);
        if (this.stopped) return { ok: false, reason: "cancelled" };
        this.bank = bank;
        if (!gotBody) {
          armed = true;
          this.transport.send(buildRequest(selectPreset(preset)));
          await this.waitFor(() => gotBody, this.afterBankChange(SESSION_TIMING.presetBody), SESSION_TIMING.tick);
        }
      } else {
        this.transport.send(buildRequest(selectPreset(preset)));
        await this.waitFor(() => gotBody, this.afterBankChange(SESSION_TIMING.presetBody), SESSION_TIMING.tick);
      }
      if (this.stopped) return { ok: false, reason: "cancelled" };
      if (!gotBody) return { ok: false, reason: "no-body" };
      this.open = { bank, preset };
      const loaded = this.state.presets.find((item) => item.bank === bank && item.preset === preset);
      return { ok: true, connections: loaded?.connections.length ?? 0 };
    } finally {
      this.handler = null;
      this.running = false;
    }
  }

  private sendBank(bank: number) {
    this.bankSentAt = this.clock.now();
    this.transport.send(buildRequest(selectBank(bank)));
  }

  /** How long to wait for a reply, with what is left of a bank change added. */
  private afterBankChange(limit: number) {
    if (this.bankSentAt === null) return limit;
    return limit + Math.max(0, this.bankSentAt + SESSION_TIMING.bankChange - this.clock.now());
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
      this.sendBank(bank);
      await this.waitUntilQuiet(
        () => sawNames,
        () => lastMessageAt,
        SESSION_TIMING.bankCap,
        SESSION_TIMING.bankQuiet,
      );
      if (this.stopped) return { ok: false, reason: "cancelled" };
      this.bank = bank;
      // Selecting a bank opens its first preset.
      this.open = { bank, preset: 0 };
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
    draft: readonly Connection[],
    name: string,
    options?: SavePresetOptions,
  ): Promise<SavePresetResult> {
    if (this.stopped) return "cancelled";
    if (this.running) return "busy";
    const existing = this.state.presets.find(
      (item) => item.bank === bank && item.preset === preset && item.hasBody,
    );
    if (!existing && options?.advanced === undefined) return "unavailable";
    const writtenName = cleanPresetName(name);
    const advanced = options?.advanced ?? (existing?.advanced === true || presetNeedsAdvanced(draft));
    // Bypass flags still on the links of an advanced save move into its mask.
    const flagged = advanced && draft.some((connection) => !connection.engaged);
    const settled = flagged ? settleBypass(draft, options?.bypass ?? savedLoopBypass(existing), true) : null;
    const connections = settled?.connections ?? draft;
    const nextPreset: PresetMemory = {
      bank,
      preset,
      name: writtenName,
      advanced,
      tipTrails: options && "tipTrails" in options ? options.tipTrails ?? null : existing?.tipTrails ?? null,
      ringTrails: options && "ringTrails" in options ? options.ringTrails ?? null : existing?.ringTrails ?? null,
      bypass: advanced ? settled?.bypass ?? options?.bypass ?? null : null,
      hasBody: existing?.hasBody ?? false,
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
        this.sendBank(bank);
        await this.clock.delay(SESSION_TIMING.bankSelectSettle);
        if (this.stopped) return "cancelled";
      }
      this.bank = bank;
      gotBody = false;
      this.transport.send(buildRequest(selectPreset(preset)));
      await this.waitFor(() => gotBody, this.afterBankChange(1200), SESSION_TIMING.tick);
      if (this.stopped) return "cancelled";
      gotBody = false;
      this.transport.send(buildPreset(nextPreset));
      await this.clock.delay(SESSION_TIMING.saveSettle);
      if (this.stopped) return "cancelled";
      gotBody = false;
      captureName = true;
      sawNameField = false;
      this.transport.send(buildRequest(selectPreset(preset)));
      await this.waitFor(() => gotBody, this.afterBankChange(SESSION_TIMING.saveReadBack), SESSION_TIMING.tick);
      if (this.stopped) return "cancelled";
      if (!gotBody) return "rejected";
      this.open = { bank, preset };
      const stored = this.state.presets.find((item) => item.bank === bank && item.preset === preset);
      if (!stored || !sameConnectionSet(stored.connections, connections)) return "rejected";
      if (
        typeof nextPreset.bypass === "number" &&
        (typeof stored.bypass !== "number" ||
          (stored.bypass & LOOP_BYPASS_MASK) !== (nextPreset.bypass & LOOP_BYPASS_MASK))
      ) {
        return "bypass-rejected";
      }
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

  /**
   * Engage or bypass one loop of the current preset now, with the published CC.
   * Nothing is stored and the pedal does not report the result.
   */
  sendLoopBypass(group: number, bypassed: boolean) {
    const channel = this.state.midiChannel;
    const loop = loopForGroup(group);
    if (this.running || this.stopped || !loop || !channel) return false;
    this.transport.send(encode(channel, loopEngage(loop, !bypassed)));
    return true;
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

  /** The bank the pedal was last told to open. */
  get openBank() {
    return this.bank;
  }

  /** The preset the pedal was last told to open, or the one it was on at Connect. */
  get openPreset() {
    return this.open;
  }

  /**
   * Ask the in-progress backup or restore to stop after the current wait. The session
   * stays open. Ignored when nothing is running: a flag left set would end every later wait.
   */
  requestCancel() {
    if (this.transferring) this.cancelRequested = true;
  }

  /**
   * Read controller settings and every preset slot from the pedal's backup dump.
   * Nothing is written. `bounds` is for tests; the desk expects all 512 slots.
   * A slot missing from the dump is read on its own. The preset that was open is selected again.
   */
  async capturePedal(
    report?: (progress: PedalTransferProgress) => void,
    bounds: { banks: number; presets: number } = { banks: ML10X_BANK_COUNT, presets: ML10X_PRESETS_PER_BANK },
  ): Promise<PedalTransferResult> {
    if (this.running) return { ok: false, reason: "busy" };
    if (this.stopped) return { ok: false, reason: "cancelled" };
    this.cancelRequested = false;
    const banks = Math.min(ML10X_BANK_COUNT, Math.max(0, bounds.banks));
    const presetsPerBank = Math.min(ML10X_PRESETS_PER_BANK, Math.max(0, bounds.presets));
    const total = banks * presetsPerBank;
    const home = this.open;
    const seen = new Set<number>();
    this.running = true;
    this.transferring = true;
    this.state = { ...this.state, dumpComplete: false };
    let lastMessageAt = 0;
    this.handler = (message) => {
      lastMessageAt = this.clock.now();
      const [kind, , preset = 0, bank = 0] = message.functions;
      if (kind !== 7 || bank >= banks || preset >= presetsPerBank) return;
      const key = bank * ML10X_PRESETS_PER_BANK + preset;
      if (seen.has(key)) return;
      seen.add(key);
      report?.({ bank, preset, index: seen.size, total });
    };
    try {
      this.transport.send(buildRequest(REQUEST_BACKUP_DUMP));
      const started = this.clock.now();
      let quiet = 0;
      while (this.clock.now() - started < SESSION_TIMING.dumpCap) {
        if (this.cancelRequested) return { ok: false, reason: "cancelled" };
        if (this.stopped) return { ok: false, reason: "cancelled" };
        if (this.state.dumpComplete && quiet >= SESSION_TIMING.dumpQuiet) break;
        const mark = lastMessageAt;
        await this.clock.delay(SESSION_TIMING.tick);
        quiet = mark !== 0 && mark === lastMessageAt ? quiet + SESSION_TIMING.tick : 0;
        if (!this.state.dumpComplete && quiet >= SESSION_TIMING.dumpStall) break;
      }
      if (this.cancelRequested || this.stopped) return { ok: false, reason: "cancelled" };
      this.handler = null;
      this.running = false;
      for (let bank = 0; bank < banks; bank += 1) {
        for (let preset = 0; preset < presetsPerBank; preset += 1) {
          const key = bank * ML10X_PRESETS_PER_BANK + preset;
          if (seen.has(key)) continue;
          if (this.cancelRequested) return { ok: false, reason: "cancelled", bank, preset };
          const loaded = await this.loadPreset(bank, preset);
          if (this.cancelRequested) return { ok: false, reason: "cancelled", bank, preset };
          if (!loaded.ok) return { ok: false, reason: loaded.reason, bank, preset };
          seen.add(key);
          report?.({ bank, preset, index: seen.size, total });
        }
      }
      const captured: CapturedPreset[] = [];
      for (let bank = 0; bank < banks; bank += 1) {
        for (let preset = 0; preset < presetsPerBank; preset += 1) {
          const body = this.state.presets.find((item) => item.bank === bank && item.preset === preset && item.hasBody);
          if (!body) return { ok: false, reason: "no-body", bank, preset };
          captured.push({
            bank,
            preset,
            name: body.name,
            advanced: body.advanced === true,
            tipTrails: body.tipTrails,
            ringTrails: body.ringTrails,
            connections: body.connections.map((connection) => ({ ...connection })),
            bypass: body.bypass ?? null,
            matrix: body.matrix ? body.matrix.map((row): MatrixRow => [row[0] ?? 0, row[1] ?? 0, row[2] ?? 0]) : null,
          });
        }
      }
      return { ok: true, pedal: this.capturedPedal(captured) };
    } finally {
      const stopping = this.cancelRequested;
      this.transferring = false;
      this.cancelRequested = false;
      if (stopping) await this.waitOutDump();
      this.handler = null;
      this.running = false;
      if (home && !this.stopped) await this.loadPreset(home.bank, home.preset);
    }
  }

  /**
   * The pedal cannot be told to stop a dump. It sends the rest (about 20 s from the
   * start) and answers nothing else until then, so a preset picked earlier fails.
   */
  private async waitOutDump() {
    let heard = false;
    this.handler = () => {
      heard = true;
    };
    const started = this.clock.now();
    let quiet = 0;
    while (!this.stopped && !this.state.dumpComplete && quiet < SESSION_TIMING.dumpStall) {
      if (this.clock.now() - started >= SESSION_TIMING.dumpCap) return;
      heard = false;
      await this.clock.delay(SESSION_TIMING.tick);
      quiet = heard ? 0 : quiet + SESSION_TIMING.tick;
    }
  }

  /**
   * Write each preset in `pedal.presets`. A capture that still has every dump mask
   * uses the pedal's upload: `[8, 0]`, one preset each time the pedal asks, controller
   * settings on the next ask, then `[8, 1]`. An older file writes settings, reads
   * them back, and saves each preset on its own. Stops at the first missed reply.
   * Slots already written stay written. What was read before no longer holds then, so
   * it is dropped, and the open bank's names and the open preset are read again.
   */
  async restorePedal(
    pedal: CapturedPedal,
    report?: (progress: PedalTransferProgress) => void,
  ): Promise<PedalTransferResult> {
    if (this.running) return { ok: false, reason: "busy" };
    if (this.stopped) return { ok: false, reason: "cancelled" };
    this.cancelRequested = false;
    this.transferring = true;
    const home = this.open;
    const total = pedal.presets.length;
    try {
      if (pedal.presets.length > 0 && pedal.presets.every((preset) => preset.matrix?.length === 16)) {
        return await this.uploadCapturedPresets(pedal, report);
      }
      const next = this.settingsFromCapture(pedal);
      if (!this.saveControllerSettings(next)) return { ok: false, reason: "busy" };
      const confirmed = await this.confirmControllerSettings(next);
      if (this.cancelRequested) return { ok: false, reason: "cancelled" };
      if (confirmed !== "confirmed") return { ok: false, reason: confirmed };
      for (let index = 0; index < pedal.presets.length; index += 1) {
        const preset = pedal.presets[index];
        if (!preset) continue;
        if (this.cancelRequested) return { ok: false, reason: "cancelled", bank: preset.bank, preset: preset.preset };
        const written = await this.savePreset(preset.bank, preset.preset, preset.connections, preset.name, {
          advanced: preset.advanced,
          tipTrails: preset.tipTrails,
          ringTrails: preset.ringTrails,
          // A slot that was empty or simple has every jack saved as off. Left out, the
          // pedal keeps that and the restored preset is silent.
          bypass: preset.bypass ?? 0,
        });
        if (this.cancelRequested) return { ok: false, reason: "cancelled", bank: preset.bank, preset: preset.preset };
        if (written !== "saved") {
          const reason =
            written === "busy" ? "unavailable" : written === "bypass-rejected" ? "rejected" : written;
          return { ok: false, reason, bank: preset.bank, preset: preset.preset };
        }
        report?.({ bank: preset.bank, preset: preset.preset, index: index + 1, total });
      }
      return { ok: true, pedal };
    } finally {
      this.transferring = false;
      this.cancelRequested = false;
      if (home && !this.stopped) {
        this.state = { ...this.state, presets: [], namedBanks: [] };
        await this.loadBank(home.bank);
        await this.loadPreset(home.bank, home.preset);
      }
    }
  }

  /**
   * Write presets that still have the dump masks. The pedal replies kind 8 sub 2
   * each time it is ready for another message. Controller settings go out on the
   * ask after the last preset. Kind 8 sub 1 from the pedal ends the upload.
   */
  private async uploadCapturedPresets(
    pedal: CapturedPedal,
    report?: (progress: PedalTransferProgress) => void,
  ): Promise<PedalTransferResult> {
    const presets = pedal.presets;
    let ready = 0;
    let finished = false;
    this.traceLines = [];
    this.traceEnabled = true;
    this.running = true;
    const send = (bytes: number[], label: string) => {
      this.trace(`OUT ${label} len ${bytes.length}`);
      this.transport.send(bytes);
    };
    const withLog = <T extends PedalTransferResult>(result: T): T => ({ ...result, log: this.traceLines.join("\n") });
    this.handler = (message) => {
      const [kind, sub] = message.functions;
      if (kind === 8 && sub === 2) ready += 1;
      if (kind === 8 && sub === 1) finished = true;
    };
    const waitForAsk = async (since: number, preset: CapturedPreset) => {
      const got = await this.waitFor(() => ready > since, SESSION_TIMING.dumpUpload, SESSION_TIMING.tick);
      if (this.cancelRequested || this.stopped) {
        return { ok: false as const, reason: "cancelled" as const, bank: preset.bank, preset: preset.preset };
      }
      if (!got) return { ok: false as const, reason: "no-reply" as const, bank: preset.bank, preset: preset.preset };
      return null;
    };
    try {
      let seen = ready;
      send(buildRequest([8, 0, 0]), "8/0");
      for (let index = 0; index < presets.length; index += 1) {
        const preset = presets[index];
        const matrix = preset?.matrix;
        if (!preset || !matrix) continue;
        const stalled = await waitForAsk(seen, preset);
        if (stalled) return withLog(stalled);
        seen = ready;
        send(buildPresetUpload({ ...preset, matrix }), `8/2 bank ${preset.bank} preset ${preset.preset}`);
        report?.({ bank: preset.bank, preset: preset.preset, index: index + 1, total: presets.length });
      }
      const last = presets[presets.length - 1];
      if (last && !finished) {
        const stalled = await waitForAsk(seen, last);
        if (stalled && !finished) return withLog(stalled);
        seen = ready;
      }
      const settings = this.settingsFromCapture(pedal);
      send(buildControllerSettings(settings), "6/1 settings");
      this.state = settings;
      this.emit();
      if (last && !finished) {
        const stalled = await waitForAsk(seen, last);
        if (stalled && !finished) return withLog({ ok: false, reason: "unfinished" });
      }
      send(buildRequest([8, 1, 0]), "8/1");
      const ended = finished || (await this.waitFor(() => finished, SESSION_TIMING.dumpUploadEnd, SESSION_TIMING.tick));
      if (this.cancelRequested || this.stopped) return withLog({ ok: false, reason: "cancelled" });
      if (!ended) return withLog({ ok: false, reason: "unfinished" });
      return withLog({ ok: true, pedal });
    } finally {
      this.traceEnabled = false;
      this.handler = null;
      this.running = false;
    }
  }

  private capturedPedal(presets: CapturedPreset[]): CapturedPedal {
    return {
      firmware: this.state.firmware,
      uuid: this.state.uuid,
      midiChannel: this.state.midiChannel,
      deviceId: this.state.deviceId,
      inputSplit: this.state.inputSplit,
      loopBypassPersistent: this.state.loopBypassPersistent,
      includeInTrails: this.state.includeInTrails ? [...this.state.includeInTrails] : null,
      connectors: this.state.connectors.map((connector) => ({ ...connector })),
      presets,
    };
  }

  private settingsFromCapture(pedal: CapturedPedal): DeviceMemory {
    const byId = new Map(pedal.connectors.map((connector) => [connector.id, connector]));
    return {
      ...this.state,
      midiChannel: pedal.midiChannel,
      deviceId: pedal.deviceId,
      inputSplit: pedal.inputSplit,
      loopBypassPersistent: pedal.loopBypassPersistent,
      includeInTrails: pedal.includeInTrails ? [...pedal.includeInTrails] : this.state.includeInTrails,
      connectors: this.state.connectors.map((connector) => {
        const next = byId.get(connector.id);
        return next ? { ...connector, ...next } : connector;
      }),
    };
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

  private trace(line: string) {
    this.traceLines.push(line);
  }

  private emit() {
    // A state change without a new message still has to reach the UI.
    this.onMemory?.(this.state, null);
  }

  private async waitFor(ready: () => boolean, cap: number, tick: number) {
    const started = this.clock.now();
    while (!ready() && this.clock.now() - started < cap) {
      if (this.stopped || this.cancelRequested) return false;
      await this.clock.delay(tick);
      if (this.stopped || this.cancelRequested) return false;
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
