"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { useDeviceMemory, type MemoryPhase } from "@/hooks/use-device-memory";
import { setStoredChannel } from "@/lib/channel-preference";
import "@/lib/desktop-bridge";

type PedalValue = ReturnType<typeof useDeviceMemory> & { outputName: string | null };

const PedalContext = createContext<PedalValue | null>(null);

export function PedalConnection({
  outputId,
  outputName,
  onSession,
  children,
}: {
  outputId: string | null;
  outputName: string | null;
  onSession?: (session: { phase: MemoryPhase; detail: string; presetReady: boolean }) => void;
  children: ReactNode;
}) {
  const memoryRead = useDeviceMemory();
  const readFor = useRef<string | null>(null);
  const { memory, phase, detail, presetFocus } = memoryRead;
  const presetReady =
    phase === "done" &&
    presetFocus?.phase === "done" &&
    memory.presets.some(
      (preset) => preset.bank === presetFocus.bank && preset.preset === presetFocus.preset && preset.hasBody,
    );

  useEffect(() => {
    if (!outputId) {
      readFor.current = null;
      memoryRead.releaseDevice();
      return;
    }
    if (readFor.current === outputId) return;
    readFor.current = outputId;
    void memoryRead.readDevice(outputName);
  }, [outputId, outputName, memoryRead.readDevice, memoryRead.releaseDevice]);

  useEffect(() => {
    const leave = () => memoryRead.closeSession();
    window.addEventListener("pagehide", leave);
    // The desktop app asks for this before it closes the window, so the pedal
    // leaves the editor session while the MIDI port is still open.
    window.ml10xDeskLeave = () => {
      leave();
      return true;
    };
    return () => {
      window.removeEventListener("pagehide", leave);
      delete window.ml10xDeskLeave;
    };
  }, [memoryRead.closeSession]);

  useEffect(() => {
    onSession?.({ phase, detail, presetReady });
  }, [onSession, phase, detail, presetReady]);

  useEffect(() => {
    if (phase !== "done" || memory.midiChannel === null) return;
    if (memory.midiChannel >= 1 && memory.midiChannel <= 16) {
      setStoredChannel(memory.midiChannel);
    }
  }, [phase, memory.midiChannel]);

  return (
    <PedalContext.Provider value={{ ...memoryRead, outputName }}>
      {children}
    </PedalContext.Provider>
  );
}

export function usePedal() {
  const value = useContext(PedalContext);
  if (!value) throw new Error("Controller data is only available inside the desk.");
  return value;
}
