"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePedal } from "@/components/pedal-connection";
import { flushPedalLibrary, isPedalLibraryDirty, revertPedalLibrary, subscribePedals } from "@/lib/pedal-library";
import { setStoredChannel } from "@/lib/channel-preference";
import { withConnectorSpillover } from "@/lib/ml10x-memory";

function usePedalLibraryDirty() {
  return useSyncExternalStore(subscribePedals, isPedalLibraryDirty, () => false);
}

function spilloverMaskEqual(left: number[] | null, right: number[] | null) {
  if (left === right) return true;
  if (!left || !right || left.length < 2 || right.length < 2) return left === right;
  return (left[0] & 0x7f) === (right[0] & 0x7f) && (left[1] & 0x7f) === (right[1] & 0x7f);
}

export type NameField = "name" | "shortName" | "sendName" | "returnName";

/**
 * Draft state for Controller settings: device options, connector names, and spillover are edited
 * locally and written to the pedal on Save; the pedal library (photos, stereo links) is flushed to
 * SQLite in the same Save. Used by the Controller settings page.
 */
export function useControllerDraft() {
  const memoryRead = usePedal();
  const { memory } = memoryRead;
  const libraryDirty = usePedalLibraryDirty();
  const [names, setNames] = useState<Record<number, string>>({});
  const [shortNames, setShortNames] = useState<Record<number, string>>({});
  const [sendNames, setSendNames] = useState<Record<number, string>>({});
  const [returnNames, setReturnNames] = useState<Record<number, string>>({});
  const [namesDirty, setNamesDirty] = useState(false);
  const [spillover, setSpillover] = useState<number[] | null>(null);
  const [spilloverDirty, setSpilloverDirty] = useState(false);
  const [midiChannel, setMidiChannelState] = useState<number | null>(null);
  const [deviceId, setDeviceIdState] = useState<number | null>(null);
  const [inputSplit, setInputSplitState] = useState<boolean | null>(null);
  const [loopBypassPersistent, setLoopBypassState] = useState<boolean | null>(null);
  const [globalsDirty, setGlobalsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (namesDirty) return;
    const nextNames: Record<number, string> = {};
    const nextShort: Record<number, string> = {};
    const nextSend: Record<number, string> = {};
    const nextReturn: Record<number, string> = {};
    for (const connector of memory.connectors) {
      nextNames[connector.id] = connector.name;
      nextShort[connector.id] = connector.shortName;
      nextSend[connector.id] = connector.inputName;
      nextReturn[connector.id] = connector.outputName;
    }
    setNames(nextNames);
    setShortNames(nextShort);
    setSendNames(nextSend);
    setReturnNames(nextReturn);
  }, [memory, namesDirty]);

  useEffect(() => {
    if (spilloverDirty) return;
    setSpillover(
      memory.includeInTrails && memory.includeInTrails.length >= 2
        ? [memory.includeInTrails[0] & 0x7f, memory.includeInTrails[1] & 0x7f]
        : null,
    );
  }, [memory, spilloverDirty]);

  useEffect(() => {
    if (globalsDirty) return;
    setMidiChannelState(memory.midiChannel);
    setDeviceIdState(memory.deviceId);
    setInputSplitState(memory.inputSplit);
    setLoopBypassState(memory.loopBypassPersistent);
  }, [memory, globalsDirty]);

  const namesChanged = memory.connectors.some((connector) => {
    const id = connector.id;
    return (
      (names[id] ?? connector.name) !== connector.name ||
      (shortNames[id] ?? connector.shortName) !== connector.shortName ||
      (sendNames[id] ?? connector.inputName) !== connector.inputName ||
      (returnNames[id] ?? connector.outputName) !== connector.outputName
    );
  });
  const spilloverChanged = !spilloverMaskEqual(spillover, memory.includeInTrails);
  const globalsChanged =
    midiChannel !== memory.midiChannel ||
    deviceId !== memory.deviceId ||
    inputSplit !== memory.inputSplit ||
    loopBypassPersistent !== memory.loopBypassPersistent;
  const pedalChanged = namesChanged || spilloverChanged || globalsChanged;
  const canSave = (pedalChanged || libraryDirty) && !saving;

  function editGlobal<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setGlobalsDirty(true);
      setStatus(null);
    };
  }

  function setName(field: NameField, id: number, value: string) {
    const setter =
      field === "name"
        ? setNames
        : field === "shortName"
          ? setShortNames
          : field === "sendName"
            ? setSendNames
            : setReturnNames;
    setter((current) => ({ ...current, [id]: value }));
    setNamesDirty(true);
    setStatus(null);
  }

  function setConnectorSpillover(id: number, enabled: boolean) {
    setSpillover((current) => withConnectorSpillover(current, id, enabled));
    setSpilloverDirty(true);
    setStatus(null);
  }

  /** Drop pedal edits and reload photos and stereo links from the database. */
  async function discardAll() {
    setNamesDirty(false);
    setSpilloverDirty(false);
    setGlobalsDirty(false);
    if (!libraryDirty) {
      setStatus("Changes discarded.");
      return;
    }
    try {
      await revertPedalLibrary();
      setStatus("Changes discarded.");
    } catch {
      setStatus("Pedal changes discarded. Photo and stereo changes could not be reloaded.");
    }
  }

  async function save() {
    setSaving(true);
    setStatus(null);
    let librarySaved = false;
    let pedalResult: "saved" | "different" | "unverified" | "unavailable" = "unavailable";
    try {
      if (libraryDirty) {
        await flushPedalLibrary();
        librarySaved = true;
      }
      if (pedalChanged) {
        pedalResult = await memoryRead.saveConnectorNames(names, {
          shortNames,
          sendNames,
          returnNames,
          includeInTrails: spillover,
          midiChannel,
          deviceId,
          inputSplit,
          loopBypassPersistent,
        });
      }
    } catch {
      setStatus(librarySaved ? "Photos saved. Pedal settings were not." : "Could not save.");
      setSaving(false);
      return;
    }
    if (pedalResult === "saved" || pedalResult === "unverified") {
      setNamesDirty(false);
      setSpilloverDirty(false);
      setGlobalsDirty(false);
      if (midiChannel !== null && midiChannel >= 1 && midiChannel <= 16) {
        setStoredChannel(midiChannel);
      }
    }
    if (pedalResult === "saved" && librarySaved) setStatus("Saved to the pedal and this app’s database.");
    else if (pedalResult === "saved") setStatus("Saved to the pedal.");
    else if (pedalResult === "unverified") {
      setStatus(
        librarySaved
          ? "Photos saved. Settings were sent; the pedal did not send them back."
          : "Settings sent. The pedal did not send them back to confirm.",
      );
    } else if (pedalResult === "different") {
      setStatus(
        librarySaved
          ? "Photos saved. The pedal kept different settings; reconnect to read them."
          : "The pedal kept different settings. Reconnect to read them.",
      );
    } else if (librarySaved && pedalChanged) {
      setStatus("Photos saved. Connect the pedal to store device options, names, and spillover.");
    } else if (librarySaved) setStatus("Saved photos and links to this app’s database.");
    else if (pedalChanged) {
      setStatus("Connect the pedal to store device options, names, and spillover.");
    }
    setSaving(false);
  }

  return {
    memoryRead,
    memory,
    libraryDirty,
    names,
    shortNames,
    sendNames,
    returnNames,
    spillover,
    midiChannel,
    deviceId,
    inputSplit,
    loopBypassPersistent,
    setMidiChannel: editGlobal(setMidiChannelState),
    setDeviceId: editGlobal(setDeviceIdState),
    setInputSplit: editGlobal(setInputSplitState),
    setLoopBypassPersistent: editGlobal(setLoopBypassState),
    setName,
    setConnectorSpillover,
    discardAll,
    pedalChanged,
    globalsChanged,
    canSave,
    saving,
    status,
    save,
  };
}
