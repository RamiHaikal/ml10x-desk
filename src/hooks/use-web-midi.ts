"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chooseOutput, type MidiPortInfo } from "@/lib/midi-output";

export type MidiPhase =
  | "requesting"
  | "unsupported"
  | "error"
  | "empty"
  | "listed"
  | "ready";

/** An output the person chose. The older `ml10x-desk.output` also held stand-ins, so it is not read. */
const OUTPUT_KEY = "ml10x-desk.output-picked";

function storedOutput() {
  try {
    return window.localStorage.getItem(OUTPUT_KEY);
  } catch {
    return null;
  }
}

export function midiTimestamp() {
  return performance.now();
}

export function useWebMidi() {
  const accessRef = useRef<MIDIAccess | null>(null);
  const outputsRef = useRef<Map<string, MIDIOutput>>(new Map());
  const outputIdRef = useRef<string | null>(null);
  const pickedRef = useRef<string | null>(null);
  const phaseRef = useRef<MidiPhase>("requesting");
  const [phase, setPhase] = useState<MidiPhase>("requesting");
  const [error, setError] = useState<string | null>(null);
  const [outputs, setOutputs] = useState<MidiPortInfo[]>([]);
  const [outputId, setOutputId] = useState<string | null>(null);

  const setPhaseBoth = useCallback((next: MidiPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const applyOutput = useCallback((id: string | null) => {
    outputIdRef.current = id;
    setOutputId(id);
  }, []);

  const refresh = useCallback(
    (access: MIDIAccess) => {
      const next = new Map<string, MIDIOutput>();
      const list: MidiPortInfo[] = [];
      access.outputs.forEach((port) => {
        next.set(port.id, port);
        list.push({ id: port.id, name: port.name?.trim() || "Untitled output" });
      });
      outputsRef.current = next;
      setOutputs(list);
      if (list.length === 0) {
        applyOutput(null);
        setPhaseBoth("empty");
        return;
      }
      const current = outputIdRef.current;
      applyOutput(
        chooseOutput(list, {
          current,
          picked: pickedRef.current ?? storedOutput(),
          connected: phaseRef.current === "ready",
        }),
      );
      // Keep an open output open across hotplug refresh; otherwise stay on the
      // picker so Connect opens the device the user chose.
      if (phaseRef.current === "ready" && current && next.has(current)) {
        setPhaseBoth("ready");
        return;
      }
      if (phaseRef.current === "ready") {
        setPhaseBoth("listed");
        return;
      }
      setPhaseBoth("listed");
    },
    [applyOutput, setPhaseBoth],
  );

  const probe = useCallback(async () => {
    if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
      setPhaseBoth("unsupported");
      setError(null);
      return;
    }
    setPhaseBoth("requesting");
    setError(null);
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      accessRef.current = access;
      access.onstatechange = () => refresh(access);
      refresh(access);
    } catch (caught) {
      setPhaseBoth("error");
      setError(
        caught instanceof Error
          ? caught.message
          : "The browser refused MIDI access.",
      );
    }
  }, [refresh, setPhaseBoth]);

  useEffect(() => {
    void probe();
  }, [probe]);

  const disconnect = useCallback(() => {
    // Leave MIDIAccess alive so the port list stays filled; only close the open output.
    if (outputsRef.current.size === 0) {
      setPhaseBoth("empty");
      return;
    }
    setPhaseBoth("listed");
  }, [setPhaseBoth]);

  const connect = useCallback(() => {
    const id = outputIdRef.current;
    if (!id || !outputsRef.current.has(id)) return;
    setPhaseBoth("ready");
  }, [setPhaseBoth]);

  const selectOutput = useCallback(
    (id: string) => {
      if (!outputsRef.current.has(id)) return;
      const changed = outputIdRef.current !== id;
      pickedRef.current = id;
      try {
        window.localStorage.setItem(OUTPUT_KEY, id);
      } catch {
        // Storage can be blocked. The choice still holds for this visit.
      }
      applyOutput(id);
      // Another output is another connection: it starts with Connect, like the first.
      if (changed && phaseRef.current === "ready") setPhaseBoth("listed");
    },
    [applyOutput, setPhaseBoth],
  );

  const send = useCallback((bytes: number[], timestamp: number) => {
    const id = outputIdRef.current;
    const port = id ? outputsRef.current.get(id) : undefined;
    if (!port || port.state === "disconnected") return false;
    if (phaseRef.current !== "ready") return false;
    port.send(bytes, timestamp);
    return true;
  }, []);

  return {
    phase,
    error,
    outputs,
    outputId,
    probe,
    connect,
    disconnect,
    selectOutput,
    send,
  };
}
