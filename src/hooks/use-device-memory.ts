"use client";

import { useCallback, useRef, useState } from "react";
import {
  ENTER_SESSION,
  LEAVE_SESSION,
  MEMORY_REQUESTS,
  SysexReassembler,
  buildControllerSettings,
  buildPreset,
  cleanPresetName,
  presetNeedsAdvanced,
  sameConnectionSet,
  buildRequest,
  activePreset,
  emptyMemory,
  keepOpenBankNames,
  remember,
  mergeBankNames,
  selectBank,
  selectPreset,
  type Connection,
  type DeviceMemory,
  type SysexView,
} from "@/lib/ml10x-memory";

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

async function waitUntilQuiet(
  ready: () => boolean,
  lastMessageAt: () => number,
  cap: number,
  quietFor: number,
) {
  const started = Date.now();
  while (!ready() && Date.now() - started < cap) await delay(20);
  let quiet = 0;
  while (Date.now() - started < cap && quiet < quietFor) {
    const mark = lastMessageAt();
    await delay(20);
    quiet = mark === lastMessageAt() ? quiet + 20 : 0;
  }
}

function copyPresetBody(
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

function portName(port: MIDIPort) {
  return port.name?.trim() || "Untitled port";
}

type LiveLink = {
  output: MIDIOutput;
  input: MIDIInput;
  name: string;
  assembler: SysexReassembler;
  listeners: Set<(message: SysexView) => void>;
  handler: (event: MIDIMessageEvent) => void;
  bank: number | null;
};

function openLink(output: MIDIOutput, input: MIDIInput, name: string): LiveLink {
  const link: LiveLink = {
    output,
    input,
    name,
    assembler: new SysexReassembler(),
    listeners: new Set(),
    handler: () => undefined,
    bank: null,
  };
  link.handler = (event: MIDIMessageEvent) => {
    const data = event.data;
    if (!data || data[0] !== 0xf0) return;
    const views = link.assembler.push([...data]);
    for (const view of views) {
      for (const listener of link.listeners) listener(view);
    }
  };
  input.addEventListener("midimessage", link.handler);
  return link;
}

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
  const busy = useRef(false);
  const generation = useRef(0);
  const queuedName = useRef<string | null | undefined>(undefined);
  const memoryRef = useRef(memory);
  const linkRef = useRef<LiveLink | null>(null);

  const closeSession = useCallback(() => {
    const link = linkRef.current;
    if (!link) return;
    linkRef.current = null;
    try {
      link.output.send(buildRequest(LEAVE_SESSION));
    } catch {
      // The port may already be gone.
    }
    link.input.removeEventListener("midimessage", link.handler);
  }, []);

  const releaseDevice = useCallback(() => {
    generation.current += 1;
    queuedName.current = undefined;
    closeSession();
    busy.current = false;
    const blank = emptyMemory();
    memoryRef.current = blank;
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
    memoryRef.current = emptyMemory();
    setActiveBank(null);
    setPresetFocus(null);
    setDetail("Asking the browser for System Exclusive access…");
    const reopening = linkRef.current !== null;
    closeSession();

    let snapshot = emptyMemory();
    let pending = 0;
    let link: LiveLink | null = null;
    let output: MIDIOutput | null = null;

    const note = (message: SysexView) => {
      if (abandoned()) return;
      snapshot = remember(snapshot, message);
      pending += 1;
      memoryRef.current = snapshot;
      const [kind, sub, , bankNumber = 0] = message.functions;
      if (kind === 6 && sub === 2) setActiveBank(bankNumber);
      setMemory(snapshot);
      setDetail(
        snapshot.dumpComplete
          ? `Received ${snapshot.packets} messages. The pedal finished the dump.`
          : `Received ${snapshot.packets} messages from the pedal.`,
      );
    };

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

      link = openLink(midiOutput, input, outputName);
      link.listeners.add(note);
      linkRef.current = link;

      const send = (functions: readonly number[]) => {
        midiOutput.send(buildRequest(functions));
      };

      send(ENTER_SESSION);
      const started = Date.now();
      while (!snapshot.connected && Date.now() - started < 2000) {
        await delay(50);
        if (abandoned()) return;
      }
      if (abandoned()) return;
      for (const request of MEMORY_REQUESTS) {
        if (abandoned()) return;
        send(request);
        await delay(30);
      }
      if (abandoned()) return;

      let quietFor = 0;
      const limit = Date.now() + 30000;
      while (Date.now() < limit && quietFor < 1200) {
        if (abandoned()) return;
        const seen = pending;
        await delay(150);
        if (abandoned()) return;
        if (pending === seen) quietFor += 150;
        else quietFor = 0;
        if (snapshot.dumpComplete && quietFor >= 450) break;
      }
      if (abandoned()) return;
      link.listeners.delete(note);

      const open = activePreset(snapshot);
      const openBank = open?.bank ?? 0;
      snapshot = keepOpenBankNames(snapshot, openBank);
      setActiveBank(openBank);
      setMemory(snapshot);
      memoryRef.current = snapshot;
      if (snapshot.packets === 0) {
        closeSession();
        setPhase("error");
        setDetail("The pedal did not answer. Close the official editor if it is open, then connect again.");
        return;
      }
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
      if (link) link.bank = openBank;
      setPhase("done");
      const channel =
        snapshot.midiChannel === null
          ? "The MIDI channel was not in the reply."
          : snapshot.midiChannel === 0
            ? "The pedal is set to ignore MIDI."
            : `The pedal is on channel ${snapshot.midiChannel}.`;
      setDetail(`Read ${snapshot.packets} messages from ${outputName}. ${channel}`);
    } catch (caught) {
      if (abandoned()) return;
      closeSession();
      setPhase("error");
      setDetail(caught instanceof Error ? caught.message : "The browser refused MIDI access.");
    } finally {
      link?.listeners.delete(note);
      if (abandoned()) return;
      busy.current = false;
      if (queuedName.current !== undefined) {
        const nextName = queuedName.current;
        queuedName.current = undefined;
        void readDevice(nextName);
      }
    }
  }, [closeSession]);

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
    const link = linkRef.current;
    if (!link || (preferredName !== null && link.name !== preferredName)) {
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

    let snapshot = memoryRef.current;
    let gotBody = false;
    let armed = link.bank === bank;
    let lastMessageAt = 0;
    const bankReply = { seen: false, bank: 0, preset: 0 };

    const note = (message: SysexView) => {
      if (abandoned()) return;
      snapshot = remember(snapshot, message);
      lastMessageAt = Date.now();
      const [kind, sub, presetNumber = 0, bankNumber = 0] = message.functions;
      if (kind === 6 && sub === 0) {
        if (!armed) {
          bankReply.seen = true;
          bankReply.bank = bankNumber;
          bankReply.preset = presetNumber;
          if (bankNumber === bank && presetNumber === preset) gotBody = true;
        } else if (bankNumber !== bank || presetNumber !== preset) {
          snapshot = copyPresetBody(snapshot, bankNumber, presetNumber, bank, preset);
          gotBody = true;
        } else {
          gotBody = true;
        }
      }
      memoryRef.current = snapshot;
      setMemory(snapshot);
    };

    link.listeners.add(note);
    try {
      const send = (functions: readonly number[]) => {
        link.output.send(buildRequest(functions));
      };
      if (link.bank !== bank) {
        send(selectBank(bank));
        await waitUntilQuiet(() => bankReply.seen, () => lastMessageAt, 1200, 120);
        if (abandoned()) return;
        link.bank = bank;
        if (!gotBody) {
          armed = true;
          send(selectPreset(preset));
          const limit = Date.now() + 1500;
          while (!gotBody && Date.now() < limit) {
            await delay(20);
            if (abandoned()) return;
          }
        }
      } else {
        send(selectPreset(preset));
        const limit = Date.now() + 1500;
        while (!gotBody && Date.now() < limit) {
          await delay(20);
          if (abandoned()) return;
        }
      }
      if (abandoned()) return;

      if (!gotBody) {
        setPresetFocus({
          bank,
          preset,
          phase: "error",
          detail: `Bank ${bank + 1}, preset ${preset} did not send its connections.`,
        });
        return;
      }
      const loaded = snapshot.presets.find((item) => item.bank === bank && item.preset === preset);
      const count = loaded?.connections.length ?? 0;
      setPresetFocus({
        bank,
        preset,
        phase: "done",
        detail:
          count === 0
            ? `Bank ${bank + 1}, preset ${preset} has no connections.`
            : `Bank ${bank + 1}, preset ${preset} has ${count} connection${count === 1 ? "" : "s"}.`,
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
      link.listeners.delete(note);
      if (abandoned()) return;
      busy.current = false;
      if (queuedName.current !== undefined) {
        const nextName = queuedName.current;
        queuedName.current = undefined;
        void readDevice(nextName);
      }
    }
  }, [readDevice]);

  const loadBank = useCallback(async (preferredName: string | null, bank: number) => {
    if (busy.current) return;
    const link = linkRef.current;
    if (!link || (preferredName !== null && link.name !== preferredName)) {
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

    let snapshot = memoryRef.current;
    let sawNames = false;
    let lastMessageAt = 0;

    const note = (message: SysexView) => {
      if (abandoned()) return;
      lastMessageAt = Date.now();
      const [kind, sub, presetNumber = 0, bankNumber = 0] = message.functions;
      if (kind === 6 && sub === 2) {
        sawNames = true;
        snapshot = mergeBankNames(snapshot, bank, message.fields);
        memoryRef.current = snapshot;
        setMemory(snapshot);
        return;
      }
      snapshot = remember(snapshot, message);
      if (kind === 6 && sub === 0 && (bankNumber !== bank || presetNumber !== 0)) {
        snapshot = copyPresetBody(snapshot, bankNumber, presetNumber, bank, 0);
      }
      memoryRef.current = snapshot;
      setMemory(snapshot);
    };

    link.listeners.add(note);
    try {
      link.output.send(buildRequest(selectBank(bank)));
      await waitUntilQuiet(() => sawNames, () => lastMessageAt, 5000, 1000);
      if (abandoned()) return;
      link.bank = bank;
      if (!sawNames) {
        setPresetFocus({
          bank,
          preset: 0,
          phase: "error",
          detail: `Bank ${bank + 1} did not send its presets.`,
        });
        return;
      }
      const named = snapshot.presets.filter((item) => item.bank === bank && item.name.trim().length > 0).length;
      const body = snapshot.presets.find((item) => item.bank === bank && item.preset === 0 && item.hasBody);
      const connections = body?.connections.length ?? 0;
      const presetLine = body
        ? connections === 0
          ? " Preset 0 has no connections."
          : ` Preset 0 has ${connections} connection${connections === 1 ? "" : "s"}.`
        : "";
      setPresetFocus({
        bank,
        preset: 0,
        phase: "done",
        detail: `Bank ${bank + 1} loaded ${named} named preset${named === 1 ? "" : "s"}.${presetLine}`,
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
      link.listeners.delete(note);
      if (abandoned()) return;
      setBankLoading(null);
      busy.current = false;
      if (queuedName.current !== undefined) {
        const nextName = queuedName.current;
        queuedName.current = undefined;
        void readDevice(nextName);
      }
    }
  }, [readDevice]);

  const saveConnectorNames = useCallback((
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
    const link = linkRef.current;
    const current = memoryRef.current;
    if (!link || busy.current || current.packets === 0) return false;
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
    link.output.send(buildControllerSettings(next));
    memoryRef.current = next;
    setMemory(next);
    return true;
  }, []);

  const savePreset = useCallback(async (
    bank: number,
    presetNumber: number,
    connections: readonly Connection[],
    name: string,
  ) => {
    const link = linkRef.current;
    const current = memoryRef.current;
    if (!link || busy.current || current.packets === 0) return "unavailable" as const;
    const existing = current.presets.find((item) => item.bank === bank && item.preset === presetNumber && item.hasBody);
    if (!existing) return "unavailable" as const;
    const writtenName = cleanPresetName(name);
    const advanced = existing.advanced === true || presetNeedsAdvanced(connections);
    const nextPreset = {
      ...existing,
      name: writtenName,
      advanced,
      connections: connections.map((connection) => ({ ...connection })),
    };
    busy.current = true;
    let snapshot = current;
    let gotBody = false;
    let captureName = false;
    let sawNameField = false;
    let replyName = "";
    const note = (message: SysexView) => {
      snapshot = remember(snapshot, message);
      const [kind, sub, replyPreset = 0, replyBank = 0] = message.functions;
      if (((kind === 6 && sub === 0) || kind === 7) && replyBank === bank && replyPreset === presetNumber) {
        gotBody = true;
        if (!captureName) return;
        const nameField = message.fields.find((field) => field.id === 32);
        sawNameField = nameField !== undefined;
        replyName = nameField ? cleanPresetName(String.fromCharCode(...nameField.data)) : "";
      }
    };
    link.listeners.add(note);
    try {
      if (link.bank !== bank) {
        link.output.send(buildRequest(selectBank(bank)));
        await delay(80);
      }
      link.bank = bank;
      gotBody = false;
      link.output.send(buildRequest(selectPreset(presetNumber)));
      let limit = Date.now() + 1200;
      while (!gotBody && Date.now() < limit) await delay(20);
      gotBody = false;
      link.output.send(buildPreset(nextPreset));
      await delay(700);
      gotBody = false;
      captureName = true;
      sawNameField = false;
      link.output.send(buildRequest(selectPreset(presetNumber)));
      limit = Date.now() + 1500;
      while (!gotBody && Date.now() < limit) await delay(20);
      if (!gotBody) return "rejected" as const;
      link.bank = bank;
      const stored = snapshot.presets.find((item) => item.bank === bank && item.preset === presetNumber);
      const kept = stored !== undefined && sameConnectionSet(stored.connections, connections);
      if (!kept) {
        memoryRef.current = snapshot;
        setMemory(snapshot);
        return "rejected" as const;
      }
      if (sawNameField && replyName !== writtenName) {
        memoryRef.current = snapshot;
        setMemory(snapshot);
        return "name-rejected" as const;
      }
      snapshot = {
        ...snapshot,
        presets: snapshot.presets.map((item) =>
          item.bank === bank && item.preset === presetNumber ? { ...item, name: writtenName } : item,
        ),
      };
      memoryRef.current = snapshot;
      setMemory(snapshot);
      return "saved" as const;
    } finally {
      link.listeners.delete(note);
      busy.current = false;
    }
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
    closeSession,
    releaseDevice,
    presetFocus,
    activeBank,
    bankLoading,
  };
}
