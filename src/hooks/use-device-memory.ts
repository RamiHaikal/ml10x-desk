"use client";

import { useCallback, useRef, useState } from "react";
import {
  activePreset,
  bypassToWrite,
  emptyMemory,
  liveBypassAfterLoad,
  LOOP_BYPASS_MASK,
  withLoopBypass,
  type Connection,
  type DeviceMemory,
} from "@/lib/ml10x-memory";
import type { PresetDraft } from "@/lib/preset-drafts";
import { Ml10xSession, type CapturedPedal, type PedalTransferProgress } from "@/lib/ml10x-session";

export type MemoryPhase = "idle" | "reading" | "done" | "error";

export type PresetFocus = {
  bank: number;
  preset: number;
  phase: "loading" | "done" | "error";
  detail: string;
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function portName(port: MIDIPort) {
  return port.name?.trim() || "Untitled port";
}

/** Loops this desk last switched off, kept so reopening the window still shows them. */
const LIVE_BYPASS_KEY = "ml10x-desk.live-bypass";

/** Stored as `mask@bank.preset`, the preset being the one that was loaded at the time. */
function storedLiveBypass() {
  try {
    const [mask, preset = ""] = (window.localStorage.getItem(LIVE_BYPASS_KEY) ?? "").split("@");
    return { mask: Number(mask) & LOOP_BYPASS_MASK, preset };
  } catch {
    return { mask: 0, preset: "" };
  }
}

type LivePort = {
  input: MIDIInput;
  handler: (event: MIDIMessageEvent) => void;
};

export function useDeviceMemory() {
  const [phase, setPhase] = useState<MemoryPhase>("idle");
  const [detail, setDetail] = useState(
    "Connect an output. The banks, preset names, and MIDI channel load from the pedal.",
  );
  const [memory, setMemory] = useState<DeviceMemory>(emptyMemory);
  const [portLabel, setPortLabel] = useState<string | null>(null);
  const [presetFocus, setPresetFocus] = useState<PresetFocus | null>(null);
  const [activeBank, setActiveBank] = useState<number | null>(null);
  const [bankLoading, setBankLoading] = useState<number | null>(null);
  /** Loops off on the pedal now, one bit per jack. The desk's own record: the pedal does not report it. */
  const [liveBypass, setLiveBypass] = useState(0);
  const liveBypassRef = useRef(0);
  const livePresetRef = useRef("");
  const busy = useRef(false);
  const generation = useRef(0);
  const queuedName = useRef<string | null | undefined>(undefined);
  const sessionRef = useRef<Ml10xSession | null>(null);
  /** A pedal backup or restore skips per-message redraws so a reply is not missed. */
  const holdMemory = useRef(false);
  const portRef = useRef<LivePort | null>(null);
  const portNameRef = useRef<string | null>(null);

  const recordLiveBypass = useCallback((mask: number) => {
    liveBypassRef.current = mask;
    setLiveBypass(mask);
    try {
      window.localStorage.setItem(LIVE_BYPASS_KEY, `${mask}@${livePresetRef.current}`);
    } catch {
      // Storage can be blocked. The record still holds for this visit.
    }
  }, []);

  /** The pedal just loaded this preset (or, without one, the last preset it sent). */
  const presetLoaded = useCallback((snapshot: DeviceMemory, bank?: number, preset?: number) => {
    const loaded =
      bank === undefined
        ? activePreset(snapshot)
        : snapshot.presets.find((item) => item.bank === bank && item.preset === preset && item.hasBody);
    if (loaded) livePresetRef.current = `${loaded.bank}.${loaded.preset}`;
    recordLiveBypass(liveBypassAfterLoad(liveBypassRef.current, snapshot, loaded));
  }, [recordLiveBypass]);

  const closeSession = useCallback(() => {
    sessionRef.current?.leave();
    sessionRef.current = null;
    portNameRef.current = null;
    const port = portRef.current;
    if (port) {
      port.input.removeEventListener("midimessage", port.handler);
      portRef.current = null;
    }
  }, []);

  const releaseDevice = useCallback(() => {
    generation.current += 1;
    queuedName.current = undefined;
    closeSession();
    busy.current = false;
    const blank = emptyMemory();
    setMemory(blank);
    setPhase("idle");
    setPortLabel(null);
    setPresetFocus(null);
    setActiveBank(null);
    setBankLoading(null);
    setDetail("Connect an output. The banks, preset names, and MIDI channel load from the pedal.");
  }, [closeSession]);

  const readDevice = useCallback(async (preferredName: string | null) => {
    if (busy.current) {
      queuedName.current = preferredName;
      return;
    }
    const token = generation.current;
    const abandoned = () => generation.current !== token;
    if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
      setPhase("error");
      setDetail("This browser cannot open MIDI. Use Chrome, Edge, Opera, or Brave.");
      return;
    }

    busy.current = true;
    setPhase("reading");
    setMemory(emptyMemory());
    setActiveBank(null);
    setPresetFocus(null);
    setDetail("Asking the browser for System Exclusive access…");
    const reopening = sessionRef.current !== null;
    closeSession();

    let output: MIDIOutput | null = null;

    try {
      if (reopening) {
        await delay(200);
        if (abandoned()) return;
      }
      const access = await navigator.requestMIDIAccess({ sysex: true });
      if (abandoned()) return;
      const outputs = [...access.outputs.values()];
      const inputs = [...access.inputs.values()];
      output =
        outputs.find((port) => preferredName && portName(port) === preferredName) ??
        outputs.find((port) => /ml10x/i.test(portName(port))) ??
        outputs[0] ??
        null;
      if (!output) {
        setPhase("error");
        setDetail("No MIDI output is available. Plug in the ML10X and try again.");
        return;
      }
      const midiOutput = output;
      const outputName = portName(midiOutput);
      const input =
        inputs.find((port) => portName(port) === outputName) ??
        inputs.find((port) => /ml10x/i.test(portName(port))) ??
        null;
      if (!input) {
        setPhase("error");
        setPortLabel(outputName);
        setDetail(`${outputName} has no matching MIDI input, so the pedal cannot answer.`);
        return;
      }

      setPortLabel(`${outputName}`);
      setDetail(`Opening ${outputName} and requesting the stored banks…`);
      portNameRef.current = outputName;

      const session = new Ml10xSession({
        transport: { send: (bytes) => midiOutput.send(bytes) },
        onMemory: (snapshot, view) => {
          if (abandoned() || holdMemory.current) return;
          setMemory(snapshot);
          if (!view) return;
          const [kind, sub, , bankNumber = 0] = view.functions;
          if (kind === 6 && sub === 2) setActiveBank(bankNumber);
          setDetail(
            snapshot.dumpComplete
              ? `Received ${snapshot.packets} messages. The pedal finished the dump.`
              : `Received ${snapshot.packets} messages from the pedal.`,
          );
        },
      });
      sessionRef.current = session;

      const handler = (event: MIDIMessageEvent) => {
        const data = event.data;
        if (!data || data.length === 0) return;
        session.receive([...data]);
      };
      input.addEventListener("midimessage", handler);
      portRef.current = { input, handler };

      const result = await session.readAll();
      if (abandoned()) return;
      if (result.cancelled) return;
      if (result.packets === 0) {
        closeSession();
        setPhase("error");
        setDetail("The pedal did not answer. Close the official editor if it is open, then connect again.");
        return;
      }

      const snapshot = session.memory;
      setActiveBank(result.openBank);
      // Connecting does not reload the preset, so the last record still holds if the pedal is on the same one.
      const stored = storedLiveBypass();
      const current = activePreset(snapshot);
      liveBypassRef.current = stored.mask;
      if (current && stored.preset === `${current.bank}.${current.preset}`) {
        livePresetRef.current = stored.preset;
        recordLiveBypass(stored.mask);
      } else {
        presetLoaded(snapshot);
      }
      setMemory(snapshot);
      const open = activePreset(snapshot);
      if (open) {
        const count = open.connections.length;
        setPresetFocus({
          bank: open.bank,
          preset: open.preset,
          phase: "done",
          detail:
            count === 0
              ? `Bank ${open.bank + 1}, preset ${open.preset} has no connections.`
              : `Bank ${open.bank + 1}, preset ${open.preset} has ${count} connection${count === 1 ? "" : "s"}.`,
        });
      }
      setPhase("done");
      const channel =
        snapshot.midiChannel === null
          ? "The MIDI channel was not in the reply."
          : snapshot.midiChannel === 0
            ? "The pedal is set to ignore MIDI."
            : `The pedal is on channel ${snapshot.midiChannel}.`;
      setDetail(`Read ${result.packets} messages from ${outputName}. ${channel}`);
    } catch (caught) {
      if (abandoned()) return;
      closeSession();
      setPhase("error");
      setDetail(caught instanceof Error ? caught.message : "The browser refused MIDI access.");
    } finally {
      if (abandoned()) return;
      busy.current = false;
      if (queuedName.current !== undefined) {
        const nextName = queuedName.current;
        queuedName.current = undefined;
        void readDevice(nextName);
      }
    }
  }, [closeSession, presetLoaded, recordLiveBypass]);

  const loadPreset = useCallback(async (preferredName: string | null, bank: number, preset: number) => {
    if (busy.current) {
      setPresetFocus({
        bank,
        preset,
        phase: "error",
        detail: "The pedal is still finishing the connection read.",
      });
      return;
    }
    const session = sessionRef.current;
    if (!session || (preferredName !== null && portNameRef.current !== preferredName)) {
      setPresetFocus({
        bank,
        preset,
        phase: "error",
        detail: "The pedal session is not open. Connect the output again.",
      });
      return;
    }

    const token = generation.current;
    const abandoned = () => generation.current !== token;
    busy.current = true;
    setPresetFocus({
      bank,
      preset,
      phase: "loading",
      detail: `Loading bank ${bank + 1}, preset ${preset}…`,
    });

    try {
      const result = await session.loadPreset(bank, preset);
      if (abandoned()) return;
      if (!result.ok) {
        setPresetFocus({
          bank,
          preset,
          phase: "error",
          detail:
            result.reason === "no-body"
              ? `Bank ${bank + 1}, preset ${preset} did not send its connections.`
              : "The pedal is still finishing another request.",
        });
        return;
      }
      presetLoaded(session.memory, bank, preset);
      setPresetFocus({
        bank,
        preset,
        phase: "done",
        detail:
          result.connections === 0
            ? `Bank ${bank + 1}, preset ${preset} has no connections.`
            : `Bank ${bank + 1}, preset ${preset} has ${result.connections} connection${result.connections === 1 ? "" : "s"}.`,
      });
    } catch (caught) {
      if (abandoned()) return;
      setPresetFocus({
        bank,
        preset,
        phase: "error",
        detail: caught instanceof Error ? caught.message : "The browser refused MIDI access.",
      });
    } finally {
      if (abandoned()) return;
      busy.current = false;
      if (queuedName.current !== undefined) {
        const nextName = queuedName.current;
        queuedName.current = undefined;
        void readDevice(nextName);
      }
    }
  }, [readDevice, presetLoaded]);

  const loadBank = useCallback(async (preferredName: string | null, bank: number) => {
    if (busy.current) return;
    const session = sessionRef.current;
    if (!session || (preferredName !== null && portNameRef.current !== preferredName)) {
      setPresetFocus({
        bank,
        preset: 0,
        phase: "error",
        detail: "The pedal session is not open. Connect the output again.",
      });
      return;
    }

    const token = generation.current;
    const abandoned = () => generation.current !== token;
    busy.current = true;
    setActiveBank(bank);
    setBankLoading(bank);
    setPresetFocus({
      bank,
      preset: 0,
      phase: "loading",
      detail: `Loading bank ${bank + 1}…`,
    });

    try {
      const result = await session.loadBank(bank);
      if (abandoned()) return;
      if (!result.ok) {
        setPresetFocus({
          bank,
          preset: 0,
          phase: "error",
          detail:
            result.reason === "no-names"
              ? `Bank ${bank + 1} did not send its presets.`
              : "The pedal is still finishing another request.",
        });
        return;
      }
      presetLoaded(session.memory, bank, 0);
      const presetLine =
        result.connections === null
          ? ""
          : result.connections === 0
            ? " Preset 0 has no connections."
            : ` Preset 0 has ${result.connections} connection${result.connections === 1 ? "" : "s"}.`;
      setPresetFocus({
        bank,
        preset: 0,
        phase: "done",
        detail: `Bank ${bank + 1} loaded ${result.named} named preset${result.named === 1 ? "" : "s"}.${presetLine}`,
      });
    } catch (caught) {
      if (abandoned()) return;
      setPresetFocus({
        bank,
        preset: 0,
        phase: "error",
        detail: caught instanceof Error ? caught.message : "The browser refused MIDI access.",
      });
    } finally {
      if (abandoned()) return;
      setBankLoading(null);
      busy.current = false;
      if (queuedName.current !== undefined) {
        const nextName = queuedName.current;
        queuedName.current = undefined;
        void readDevice(nextName);
      }
    }
  }, [readDevice, presetLoaded]);

  const saveConnectorNames = useCallback(async (
    names: Readonly<Record<number, string>>,
    options?: {
      shortNames?: Readonly<Record<number, string>>;
      sendNames?: Readonly<Record<number, string>>;
      returnNames?: Readonly<Record<number, string>>;
      includeInTrails?: readonly number[] | null;
      midiChannel?: number | null;
      deviceId?: number | null;
      inputSplit?: boolean | null;
      loopBypassPersistent?: boolean | null;
    },
  ) => {
    const session = sessionRef.current;
    const current = session?.memory;
    if (!session || !current || busy.current || current.packets === 0) {
      return "unavailable" as const;
    }
    const includeInTrails = options?.includeInTrails;
    const next: DeviceMemory = {
      ...current,
      connectors: current.connectors.map((connector) => ({
        ...connector,
        name: names[connector.id] ?? connector.name,
        shortName: options?.shortNames?.[connector.id] ?? connector.shortName,
        inputName: options?.sendNames?.[connector.id] ?? connector.inputName,
        outputName: options?.returnNames?.[connector.id] ?? connector.outputName,
      })),
      includeInTrails:
        includeInTrails === undefined
          ? current.includeInTrails
          : includeInTrails && includeInTrails.length >= 2
            ? [includeInTrails[0] & 0x7f, includeInTrails[1] & 0x7f]
            : null,
      midiChannel:
        options?.midiChannel === undefined ? current.midiChannel : options.midiChannel,
      deviceId: options?.deviceId === undefined ? current.deviceId : options.deviceId,
      inputSplit:
        options?.inputSplit === undefined ? current.inputSplit : options.inputSplit,
      loopBypassPersistent:
        options?.loopBypassPersistent === undefined
          ? current.loopBypassPersistent
          : options.loopBypassPersistent,
    };
    if (!session.saveControllerSettings(next)) return "unavailable" as const;
    busy.current = true;
    try {
      const result = await session.confirmControllerSettings(next);
      if (result === "confirmed") return "saved" as const;
      if (result === "different") return "different" as const;
      return "unverified" as const;
    } finally {
      busy.current = false;
    }
  }, []);

  const savePreset = useCallback(async (
    bank: number,
    presetNumber: number,
    connections: readonly Connection[],
    name: string,
    bypass?: number,
  ) => {
    const session = sessionRef.current;
    const current = session?.memory;
    if (!session || !current || busy.current || current.packets === 0) return "unavailable" as const;
    busy.current = true;
    try {
      const result = await session.savePreset(bank, presetNumber, connections, name, { bypass });
      if (result === "busy" || result === "cancelled") return "unavailable" as const;
      presetLoaded(session.memory, bank, presetNumber);
      return result;
    } finally {
      busy.current = false;
    }
  }, [presetLoaded]);

  /** Wait for a read or save already under way. False when it is still going after 20 s. */
  const whenIdle = useCallback(async () => {
    const limit = Date.now() + 20_000;
    while (busy.current && Date.now() < limit) await delay(50);
    return !busy.current;
  }, []);

  /**
   * Write a draft of a preset that may not be the one on screen. The pedal opens
   * it first, so the save starts from what the pedal has stored now.
   */
  const saveDraft = useCallback(async (draft: PresetDraft) => {
    const failed = (text: string) => ({ ok: false as const, text });
    const session = sessionRef.current;
    if (!session || session.memory.packets === 0) return failed("The pedal is not connected.");
    if (busy.current) return failed("The pedal is still busy. Try again in a moment.");
    if ((session.memory.uuid ?? "") !== draft.uuid) return failed("A different pedal is connected.");
    const { bank, preset } = draft;
    busy.current = true;
    try {
      if (session.openBank !== bank && !(await session.loadBank(bank)).ok) return failed("The pedal did not open that bank.");
      if (!(await session.loadPreset(bank, preset)).ok) return failed("The pedal did not open that preset.");
      setActiveBank(bank);
      setPresetFocus({ bank, preset, phase: "done", detail: "" });
      const stored = session.memory.presets.find((item) => item.bank === bank && item.preset === preset && item.hasBody);
      if (!stored) return failed("The pedal did not send that preset.");
      const replaced = { connections: stored.connections.map((connection) => ({ ...connection })), name: stored.name };
      const result = await session.savePreset(bank, preset, draft.connections, draft.name, {
        bypass: bypassToWrite(stored, draft.connections, draft.bypass),
      });
      presetLoaded(session.memory, bank, preset);
      if (result !== "saved") return failed("The pedal did not accept all of it.");
      return { ok: true as const, text: "", replaced };
    } finally {
      busy.current = false;
    }
  }, [presetLoaded]);

  /** Live engage or bypass of one loop. Nothing is stored in the preset. */
  const sendLoopBypass = useCallback((group: number, bypassed: boolean) => {
    const session = sessionRef.current;
    if (!session || busy.current || session.memory.packets === 0) return false;
    if (!session.sendLoopBypass(group, bypassed)) return false;
    recordLiveBypass(withLoopBypass(liveBypassRef.current, group, bypassed));
    return true;
  }, [recordLiveBypass]);

  const capturePedal = useCallback(async (onProgress?: (progress: PedalTransferProgress) => void) => {
    const session = sessionRef.current;
    if (!session || busy.current || session.memory.packets === 0) return { ok: false as const, reason: "unavailable" as const };
    busy.current = true;
    holdMemory.current = true;
    try {
      return await session.capturePedal(onProgress);
    } finally {
      holdMemory.current = false;
      busy.current = false;
      setMemory(session.memory);
      presetLoaded(session.memory);
    }
  }, [presetLoaded]);

  const restorePedal = useCallback(async (
    pedal: CapturedPedal,
    onProgress?: (progress: PedalTransferProgress) => void,
  ) => {
    const session = sessionRef.current;
    if (!session || busy.current || session.memory.packets === 0) return { ok: false as const, reason: "unavailable" as const };
    busy.current = true;
    holdMemory.current = true;
    try {
      return await session.restorePedal(pedal, onProgress);
    } finally {
      holdMemory.current = false;
      busy.current = false;
      setMemory(session.memory);
      presetLoaded(session.memory);
    }
  }, [presetLoaded]);

  const cancelPedalTransfer = useCallback(() => {
    sessionRef.current?.requestCancel();
  }, []);

  return {
    phase,
    detail,
    memory,
    portLabel,
    readDevice,
    loadPreset,
    loadBank,
    saveConnectorNames,
    savePreset,
    saveDraft,
    whenIdle,
    sendLoopBypass,
    liveBypass,
    capturePedal,
    restorePedal,
    cancelPedalTransfer,
    closeSession,
    releaseDevice,
    presetFocus,
    activeBank,
    bankLoading,
  };
}
