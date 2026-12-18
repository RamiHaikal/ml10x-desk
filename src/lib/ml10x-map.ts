/**
 * Published ML10X program-change and control-change map.
 * Bank select is CC 0, value 0–3, and it is sent before the program change
 * when the bank changes. Engage values are inside 64–127. Bypass values are
 * inside 0–63. Scroll, mute, and per-loop toggle accept any value; this page
 * sends 127 for those.
 */

export const BANK_CC = 0;
export const ALL_LOOPS_CC = 4;
export const SCROLL_UP_CC = 5;
export const SCROLL_DOWN_CC = 6;
export const MUTE_CC = 7;
export const UNMUTE_CC = 8;
export const TOGGLE_MUTE_CC = 9;

export const BYPASS_VALUE = 0;
export const ENGAGE_VALUE = 127;
export const ANY_VALUE = 127;

export type LoopId =
  | "a-tip"
  | "a-ring"
  | "b-tip"
  | "b-ring"
  | "c-tip"
  | "c-ring"
  | "d-tip"
  | "d-ring"
  | "e-tip"
  | "e-ring";

export type LoopDef = {
  id: LoopId;
  pair: "A" | "B" | "C" | "D" | "E";
  contact: "Tip" | "Ring";
  engageCc: number;
  toggleCc: number;
};

export const LOOPS: readonly LoopDef[] = [
  { id: "a-tip", pair: "A", contact: "Tip", engageCc: 10, toggleCc: 20 },
  { id: "a-ring", pair: "A", contact: "Ring", engageCc: 11, toggleCc: 21 },
  { id: "b-tip", pair: "B", contact: "Tip", engageCc: 12, toggleCc: 22 },
  { id: "b-ring", pair: "B", contact: "Ring", engageCc: 13, toggleCc: 23 },
  { id: "c-tip", pair: "C", contact: "Tip", engageCc: 14, toggleCc: 24 },
  { id: "c-ring", pair: "C", contact: "Ring", engageCc: 15, toggleCc: 25 },
  { id: "d-tip", pair: "D", contact: "Tip", engageCc: 16, toggleCc: 26 },
  { id: "d-ring", pair: "D", contact: "Ring", engageCc: 17, toggleCc: 27 },
  { id: "e-tip", pair: "E", contact: "Tip", engageCc: 18, toggleCc: 28 },
  { id: "e-ring", pair: "E", contact: "Ring", engageCc: 19, toggleCc: 29 },
] as const;

/** The loop for a jack id: A–E tip are 4–8, A–E ring are 9–13. */
export function loopForGroup(group: number): LoopDef | undefined {
  if (group >= 4 && group <= 8) return LOOPS[(group - 4) * 2];
  if (group >= 9 && group <= 13) return LOOPS[(group - 9) * 2 + 1];
  return undefined;
}

export const PAIRS = ["A", "B", "C", "D", "E"] as const;

export type CcMessage = {
  type: "cc";
  controller: number;
  value: number;
  summary: string;
};

export type PcMessage = {
  type: "pc";
  program: number;
  summary: string;
};

export type MidiMessage = CcMessage | PcMessage;

function assertRange(value: number, min: number, max: number, label: string) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}.`);
  }
}

export function bankChange(bank: number): CcMessage {
  assertRange(bank, 1, 4, "Bank");
  return {
    type: "cc",
    controller: BANK_CC,
    value: bank - 1,
    summary: `Bank ${bank}`,
  };
}

export function programChange(preset: number): PcMessage {
  assertRange(preset, 0, 127, "Preset");
  return {
    type: "pc",
    program: preset,
    summary: `Preset ${preset}`,
  };
}

/** Bank CC is included only when the bank changed (or has not been sent). */
export function recallMessages(
  bank: number,
  preset: number,
  includeBank: boolean,
): MidiMessage[] {
  const program = programChange(preset);
  if (!includeBank) return [program];
  return [bankChange(bank), program];
}

export function allLoops(engage: boolean): CcMessage {
  return {
    type: "cc",
    controller: ALL_LOOPS_CC,
    value: engage ? ENGAGE_VALUE : BYPASS_VALUE,
    summary: engage ? "Engage all loops" : "Bypass all loops",
  };
}

export function scrollPreset(direction: "up" | "down"): CcMessage {
  return {
    type: "cc",
    controller: direction === "up" ? SCROLL_UP_CC : SCROLL_DOWN_CC,
    value: ANY_VALUE,
    summary: direction === "up" ? "Scroll up" : "Scroll down",
  };
}

export function muteMessage(kind: "mute" | "unmute" | "toggle"): CcMessage {
  const controller =
    kind === "mute" ? MUTE_CC : kind === "unmute" ? UNMUTE_CC : TOGGLE_MUTE_CC;
  const summary =
    kind === "mute" ? "Mute" : kind === "unmute" ? "Unmute" : "Toggle mute";
  return { type: "cc", controller, value: ANY_VALUE, summary };
}

export function loopEngage(loop: LoopDef, engage: boolean): CcMessage {
  return {
    type: "cc",
    controller: loop.engageCc,
    value: engage ? ENGAGE_VALUE : BYPASS_VALUE,
    summary: `${engage ? "Engage" : "Bypass"} ${loop.pair} ${loop.contact}`,
  };
}

export function loopToggle(loop: LoopDef): CcMessage {
  return {
    type: "cc",
    controller: loop.toggleCc,
    value: ANY_VALUE,
    summary: `Toggle ${loop.pair} ${loop.contact}`,
  };
}

export function encode(channel: number, message: MidiMessage): number[] {
  assertRange(channel, 1, 16, "Channel");
  const status = channel - 1;
  if (message.type === "cc") {
    assertRange(message.controller, 0, 127, "Controller");
    assertRange(message.value, 0, 127, "Value");
    return [0xb0 | status, message.controller, message.value];
  }
  assertRange(message.program, 0, 127, "Preset");
  return [0xc0 | status, message.program];
}

export function formatBytes(bytes: number[]): string {
  return bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(" ");
}
