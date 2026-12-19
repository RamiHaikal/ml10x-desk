"use client";

import { useEffect, useState } from "react";
import { usePedal } from "@/components/pedal-connection";
import type { StatusNote } from "@/components/status-line";
import type { SaveOutcome } from "@/lib/unsaved";
import { setStoredChannel } from "@/lib/channel-preference";
import { withConnectorSpillover } from "@/lib/ml10x-memory";

function spilloverMaskEqual(left: number[] | null, right: number[] | null) {
  if (left === right) return true;
  if (!left || !right || left.length < 2 || right.length < 2) return left === right;
  return (left[0] & 0x7f) === (right[0] & 0x7f) && (left[1] & 0x7f) === (right[1] & 0x7f);
}

export type NameField = "name" | "shortName" | "sendName" | "returnName";

/**
 * Draft state for Controller settings: device options, connector names, and spillover are edited
 * locally and written to the pedal on Save. Photos and stereo links are not part of it: they live on
 * this computer and save themselves (`savePedalLibrary`). Used by the Controller settings page.
 */
export function useControllerDraft() {
  const memoryRead = usePedal();
  const { memory } = memoryRead;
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
  /** The pedal these edits were made for. */
  const [editedFor, setEditedFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<StatusNote | null>(null);

  // Edits outlive a disconnect, but one unit's settings must not land on another.
  const dirty = namesDirty || spilloverDirty || globalsDirty;
  if (dirty && editedFor && memory.uuid && memory.uuid !== editedFor) {
    setEditedFor(null);
    setNamesDirty(false);
    setSpilloverDirty(false);
    setGlobalsDirty(false);
    setStatus({ tone: "info", text: "A different pedal is connected. Edits made for the other one were dropped." });
  }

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
  const canSave = pedalChanged && !saving;

  function edited() {
    if (memory.uuid) setEditedFor(memory.uuid);
    clearStatus();
  }

  function clearStatus() {
    setStatus((current) => (current?.keep ? current : null));
  }

  function editGlobal<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setGlobalsDirty(true);
      edited();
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
    edited();
  }

  function setConnectorSpillover(id: number, enabled: boolean) {
    setSpillover((current) => withConnectorSpillover(current, id, enabled));
    setSpilloverDirty(true);
    edited();
  }

  /** Drop every edit that was waiting for Save. */
  function discardAll() {
    setNamesDirty(false);
    setSpilloverDirty(false);
    setGlobalsDirty(false);
    setStatus({ tone: "info", text: "Changes discarded." });
  }

  /** Resolves to what the status line says, so closing the window can report it too. */
  async function save(): Promise<SaveOutcome> {
    setSaving(true);
    setStatus(null);
    const outcome = await write();
    setStatus({ tone: outcome.ok ? "info" : "error", text: outcome.text, keep: !outcome.ok });
    setSaving(false);
    return outcome;
  }

  async function write(): Promise<SaveOutcome> {
    let result: Awaited<ReturnType<typeof memoryRead.saveConnectorNames>>;
    try {
      result = await memoryRead.saveConnectorNames(names, {
        shortNames,
        sendNames,
        returnNames,
        includeInTrails: spillover,
        midiChannel,
        deviceId,
        inputSplit,
        loopBypassPersistent,
      });
    } catch {
      return { ok: false, text: "Not saved. The pedal could not be reached." };
    }
    if (result === "saved" || result === "unverified") {
      setNamesDirty(false);
      setSpilloverDirty(false);
      setGlobalsDirty(false);
      if (midiChannel !== null && midiChannel >= 1 && midiChannel <= 16) setStoredChannel(midiChannel);
    }
    if (result === "saved") return { ok: true, text: "Saved to the pedal." };
    if (result === "unverified") {
      return { ok: false, text: "Sent, but the pedal did not confirm it. Reconnect to check what it kept." };
    }
    if (result === "different") {
      return { ok: false, text: "The pedal kept different settings. Reconnect to read them." };
    }
    return { ok: false, text: "Not saved. Connect the pedal and try again." };
  }

  return {
    memoryRead,
    memory,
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
