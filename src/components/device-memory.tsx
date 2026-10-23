"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConnectionBoard } from "@/components/connection-board";
import { EarlierSaves } from "@/components/earlier-saves";
import { PedalPicker } from "@/components/pedal-picker";
import {
  connectionNameShown,
  getHiddenConnectionNames,
  getHiddenConnectionNamesServer,
  setConnectionNameShown,
  setConnectionNamesShown,
  subscribeConnectionNames,
} from "@/lib/connection-names";
import {
  chainChoiceFor,
  flushPedalLibrary,
  getPedalServerSnapshot,
  getPedalSnapshot,
  isPedalLibraryDirty,
  linkConnectors,
  subscribePedals,
  unlinkConnectors,
} from "@/lib/pedal-library";
import { canLinkStereo, connectionCardGroups, STEREO_PAIRS, stereoPairFor } from "@/lib/stereo-link";
import { useDeviceMemory, type MemoryPhase } from "@/hooks/use-device-memory";
import { setStoredChannel } from "@/lib/channel-preference";
import { archivePresetRevision } from "@/lib/preset-revision-store";
import {
  CONNECTOR_NAME_LIMIT,
  CONNECTOR_SHORT_NAME_LIMIT,
  PRESET_NAME_LIMIT,
  channelLabel,
  cleanPresetName,
  connectorSpilloverEnabled,
  namedPresets,
  presetNameInput,
  presetNeedsAdvanced,
  replaceConnection,
  sameConnectionSet,
  withConnection,
  withConnectorSpillover,
  withoutConnection,
  type Connection,
  type ConnectorMemory,
  type PresetMemory,
} from "@/lib/ml10x-memory";

function presetLine(preset: PresetMemory) {
  const title = preset.name.trim() || `Preset ${preset.preset}`;
  const mode = preset.advanced ? "Advanced" : preset.connections.length > 0 ? "Simple" : "";
  return { title, mode };
}

function bankRows(
  memory: ReturnType<typeof useDeviceMemory>["memory"],
  bank: number,
  focus: { bank: number; preset: number } | null,
) {
  const named = namedPresets(memory, bank);
  const rows = named.length > 0
    ? named
    : memory.presets.filter((preset) => preset.bank === bank && preset.hasBody);
  if (!focus || focus.bank !== bank || rows.some((preset) => preset.preset === focus.preset)) return rows;
  const current = memory.presets.find(
    (preset) => preset.bank === bank && preset.preset === focus.preset && preset.hasBody,
  );
  if (!current) return rows;
  return [...rows, current].sort((left, right) => left.preset - right.preset);
}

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
    return () => window.removeEventListener("pagehide", leave);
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

function usePedal() {
  const value = useContext(PedalContext);
  if (!value) throw new Error("Controller data is only available inside the desk.");
  return value;
}

function cleanConnectorName(value: string, limit = CONNECTOR_NAME_LIMIT) {
  let name = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code > 126) continue;
    name += char;
    if (name.length === limit) break;
  }
  return name;
}

function usePedalLibraryDirty() {
  return useSyncExternalStore(subscribePedals, isPedalLibraryDirty, () => false);
}

function ConnectionNameField({
  label,
  value,
  ariaLabel,
  accessibleName,
  limit = CONNECTOR_NAME_LIMIT,
  onChange,
}: {
  label: string;
  value: string;
  ariaLabel?: string;
  accessibleName?: string;
  limit?: number;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{label}</p>
        <p className="text-[10px] text-muted-foreground tabular-nums">
          {value.length}/{limit}
        </p>
      </div>
      <Input
        value={value}
        aria-label={accessibleName ?? `Name for ${ariaLabel ?? label}`}
        maxLength={limit}
        onChange={(event) => onChange(cleanConnectorName(event.target.value, limit))}
      />
    </div>
  );
}

function SettingToggle({
  checked,
  label,
  title,
  ariaLabel,
  showConnectionName,
  connectorSpillover,
  onChange,
}: {
  checked: boolean;
  label: string;
  title?: string;
  ariaLabel: string;
  showConnectionName?: number | string;
  connectorSpillover?: number;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Label className="text-xs font-normal text-muted-foreground" title={title}>
      <Switch
        checked={checked}
        aria-label={ariaLabel}
        data-show-connection-name={showConnectionName}
        data-connector-spillover={connectorSpillover}
        onCheckedChange={onChange}
      />
      {label}
    </Label>
  );
}

function ShowNameBox({
  checked,
  label,
  connectorId,
  onChange,
}: {
  checked: boolean;
  label: string;
  connectorId: number | string;
  onChange: (shown: boolean) => void;
}) {
  return (
    <SettingToggle
      checked={checked}
      label="Name on board"
      title="Show this connector’s name overlay on the preset board. Applies immediately."
      ariaLabel={`Show ${label} on the board`}
      showConnectionName={connectorId}
      onChange={onChange}
    />
  );
}

function SpilloverBox({
  checked,
  label,
  connectorId,
  onChange,
}: {
  checked: boolean;
  label: string;
  connectorId: number;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <SettingToggle
      checked={checked}
      label="Spillover"
      title="Allow this connector to trail into the next simple preset. Saved to the pedal with Save."
      ariaLabel={`Enable spillover for ${label}`}
      connectorSpillover={connectorId}
      onChange={onChange}
    />
  );
}

function ConnectionCards({
  connectors,
  names,
  shortNames,
  sendNames,
  returnNames,
  onName,
  onShortName,
  onSendName,
  onReturnName,
  spillover,
  onSpillover,
}: {
  connectors: ConnectorMemory[];
  names: Record<number, string>;
  shortNames: Record<number, string>;
  sendNames: Record<number, string>;
  returnNames: Record<number, string>;
  onName: (id: number, name: string) => void;
  onShortName: (id: number, name: string) => void;
  onSendName: (id: number, name: string) => void;
  onReturnName: (id: number, name: string) => void;
  spillover: number[] | null;
  onSpillover: (id: number, enabled: boolean) => void;
}) {
  const library = useSyncExternalStore(subscribePedals, getPedalSnapshot, getPedalServerSnapshot);
  const hiddenNames = useSyncExternalStore(subscribeConnectionNames, getHiddenConnectionNames, getHiddenConnectionNamesServer);
  const [pending, setPending] = useState<{ left: number; right: number; from: number } | null>(null);

  function requestLink(from: number) {
    const pair = stereoPairFor(from);
    if (!pair || !canLinkStereo(from)) return;
    if (library.links.some((link) => link.left === pair.left)) return;
    const choice = chainChoiceFor(library, pair.left, pair.right);
    if (choice === "ask") setPending({ left: pair.left, right: pair.right, from });
    else linkConnectors(pair.left, pair.right, choice);
  }

  const groups = connectionCardGroups(connectors);
  const cardShell = "flex h-full min-w-0 flex-col gap-2 rounded-lg bg-muted/60 px-3 py-3 ring-1 ring-foreground/10";

  function stereoConflict(asking: { left: number; right: number }, pairTitle: { leftJack: string; rightJack: string }) {
    return (
      <div className="flex flex-col gap-2 rounded-md bg-background px-2 py-2">
        <p className="text-xs leading-5">
          {pairTitle.leftJack} and {pairTitle.rightJack} have different pedals. Choose which photo this stereo pedal keeps.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              linkConnectors(asking.left, asking.right, "left");
              setPending(null);
            }}
          >
            Keep Left
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              linkConnectors(asking.left, asking.right, "right");
              setPending(null);
            }}
          >
            Keep Right
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  function monoJackCard(connector: ConnectorMemory) {
    return (
      <div key={connector.id} className={cardShell}>
        <ConnectionNameField
          label={connector.shortName || String(connector.id)}
          ariaLabel={connector.shortName || connector.name}
          value={names[connector.id] ?? connector.name}
          onChange={(name) => onName(connector.id, name)}
        />
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <ShowNameBox
            checked={connectionNameShown(hiddenNames, connector.id)}
            label={names[connector.id] ?? connector.name}
            connectorId={connector.id}
            onChange={(next) => setConnectionNameShown(connector.id, next)}
          />
          {spillover && connector.id <= 9 ? (
            <SpilloverBox
              checked={connectorSpilloverEnabled(spillover, connector.id)}
              label={names[connector.id] ?? connector.name}
              connectorId={connector.id}
              onChange={(enabled) => onSpillover(connector.id, enabled)}
            />
          ) : null}
        </div>
        <PedalPicker connectorId={connector.id} />
      </div>
    );
  }

  function loopNameFields(connector: ConnectorMemory, heading: string) {
    const id = connector.id;
    return (
      <div className="flex min-w-0 flex-col gap-2" data-loop-labels={id}>
        <ConnectionNameField
          label="Name"
          accessibleName={`Name for ${heading}`}
          value={names[id] ?? connector.name}
          onChange={(name) => onName(id, name)}
        />
        <ConnectionNameField
          label="Short"
          accessibleName={`Short name for ${heading}`}
          limit={CONNECTOR_SHORT_NAME_LIMIT}
          value={shortNames[id] ?? connector.shortName}
          onChange={(name) => onShortName(id, name)}
        />
        <ConnectionNameField
          label="Send"
          accessibleName={`Send name for ${heading}`}
          value={sendNames[id] ?? connector.inputName}
          onChange={(name) => onSendName(id, name)}
        />
        <ConnectionNameField
          label="Return"
          accessibleName={`Return name for ${heading}`}
          value={returnNames[id] ?? connector.outputName}
          onChange={(name) => onReturnName(id, name)}
        />
      </div>
    );
  }

  function stereoCard(left: ConnectorMemory, right: ConnectorMemory, pair: (typeof STEREO_PAIRS)[number]) {
    const shown = connectionNameShown(hiddenNames, left.id) && connectionNameShown(hiddenNames, right.id);
    const loop = left.id <= 9;
    return (
      <div key={`stereo-${left.id}`} data-stereo-link={left.id} className={cardShell}>
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{pair.title} · stereo</p>
          <button
            type="button"
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => unlinkConnectors(left.id)}
          >
            Unlink
          </button>
        </div>
        {loop ? (
          <div className="flex flex-col gap-3">
            <div className="flex min-w-0 flex-col gap-2">
              <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{pair.leftJack}</p>
              {loopNameFields(left, pair.leftJack)}
            </div>
            <div className="border-t border-foreground/10" />
            <div className="flex min-w-0 flex-col gap-2">
              <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{pair.rightJack}</p>
              {loopNameFields(right, pair.rightJack)}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <ConnectionNameField
              label="Tip"
              ariaLabel={pair.leftJack}
              value={names[left.id] ?? left.name}
              onChange={(name) => onName(left.id, name)}
            />
            <ConnectionNameField
              label="Ring"
              ariaLabel={pair.rightJack}
              value={names[right.id] ?? right.name}
              onChange={(name) => onName(right.id, name)}
            />
          </div>
        )}
        <ShowNameBox
          checked={shown}
          label={pair.title}
          connectorId={`stereo-${left.id}`}
          onChange={(next) => setConnectionNamesShown([left.id, right.id], next)}
        />
        {spillover && left.id <= 9 ? (
          <div className="grid grid-cols-2 gap-2">
            <SpilloverBox
              checked={connectorSpilloverEnabled(spillover, left.id)}
              label={names[left.id] ?? left.name}
              connectorId={left.id}
              onChange={(enabled) => onSpillover(left.id, enabled)}
            />
            <SpilloverBox
              checked={connectorSpilloverEnabled(spillover, right.id)}
              label={names[right.id] ?? right.name}
              connectorId={right.id}
              onChange={(enabled) => onSpillover(right.id, enabled)}
            />
          </div>
        ) : null}
        <PedalPicker connectorId={left.id} />
      </div>
    );
  }

  function jackSlot(connector: ConnectorMemory, heading: string) {
    return (
      <div key={connector.id} className="flex min-w-0 flex-col gap-2">
        <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{heading}</p>
        {loopNameFields(connector, heading)}
        <div className="flex flex-col gap-1.5">
          <ShowNameBox
            checked={connectionNameShown(hiddenNames, connector.id)}
            label={names[connector.id] ?? connector.name}
            connectorId={connector.id}
            onChange={(next) => setConnectionNameShown(connector.id, next)}
          />
          {spillover && connector.id <= 9 ? (
            <SpilloverBox
              checked={connectorSpilloverEnabled(spillover, connector.id)}
              label={names[connector.id] ?? connector.name}
              connectorId={connector.id}
              onChange={(enabled) => onSpillover(connector.id, enabled)}
            />
          ) : null}
        </div>
        <PedalPicker connectorId={connector.id} />
      </div>
    );
  }

  function loopPairColumn(pair: (typeof STEREO_PAIRS)[number]) {
    const tip = connectors.find((item) => item.id === pair.left);
    const ring = connectors.find((item) => item.id === pair.right);
    if (!tip && !ring) return null;
    const link = library.links.find((item) => item.left === pair.left);
    if (link && tip && ring) return stereoCard(tip, ring, pair);

    const asking =
      pending && (pending.left === pair.left || pending.from === pair.left || pending.from === pair.right)
        ? pending
        : null;

    return (
      <div key={`loop-${pair.title}`} className={cardShell} data-loop-pair={pair.title}>
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{pair.title}</p>
          {tip && ring && !asking ? (
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => requestLink(pair.left)}
            >
              Link stereo
            </button>
          ) : null}
        </div>
        {asking ? stereoConflict(asking, pair) : null}
        <div className="flex flex-col gap-3">
          {tip ? jackSlot(tip, pair.leftJack) : null}
          {tip && ring ? <div className="border-t border-foreground/10" /> : null}
          {ring ? jackSlot(ring, pair.rightJack) : null}
        </div>
      </div>
    );
  }

  const cardsFor = (items: ConnectorMemory[]) =>
    items.flatMap((connector) => {
      const pair = stereoPairFor(connector.id);
      const link = library.links.find((item) => item.left === connector.id || item.right === connector.id);
      if (link && connector.id === link.right) return [];
      if (link && pair && connector.id === link.left) {
        const right = connectors.find((item) => item.id === link.right);
        if (!right) return [];
        return [stereoCard(connector, right, pair)];
      }
      return [monoJackCard(connector)];
    });

  const loopPairs = STEREO_PAIRS.filter((pair) => pair.left <= 9);

  return (
    <div className="flex flex-col gap-4" data-connection-cards="">
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="flex flex-col gap-2" aria-label="Input">
          <h3 className="text-sm font-medium">Input</h3>
          <div className="grid gap-3 sm:grid-cols-2">{cardsFor(groups.input)}</div>
        </section>
        <section className="flex flex-col gap-2" aria-label="Output">
          <h3 className="text-sm font-medium">Output</h3>
          <div className="grid gap-3 sm:grid-cols-2">{cardsFor(groups.output)}</div>
        </section>
      </div>
      <section className="flex flex-col gap-2" aria-label="Loops">
        <h3 className="text-sm font-medium">Loops</h3>
        {!spillover ? (
          <p className="text-xs text-muted-foreground">
            Spillover toggles appear when the pedal reports that setting.
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5" data-loop-cards="">
          {loopPairs.map((pair) => loopPairColumn(pair))}
        </div>
      </section>
    </div>
  );
}

function spilloverMaskEqual(left: number[] | null, right: number[] | null) {
  if (left === right) return true;
  if (!left || !right || left.length < 2 || right.length < 2) return left === right;
  return (left[0] & 0x7f) === (right[0] & 0x7f) && (left[1] & 0x7f) === (right[1] & 0x7f);
}

const MIDI_CHANNEL_ITEMS = Array.from({ length: 17 }, (_, value) => ({
  value: String(value),
  label: channelLabel(value),
}));

const DEVICE_ID_ITEMS = Array.from({ length: 17 }, (_, value) => ({
  value: String(value),
  label: value === 0 ? "Omni" : String(value),
}));

const ON_OFF_ITEMS = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

export function ControllerSettings() {
  const memoryRead = usePedal();
  const { memory, phase } = memoryRead;
  const libraryDirty = usePedalLibraryDirty();
  const [names, setNames] = useState<Record<number, string>>({});
  const [shortNames, setShortNames] = useState<Record<number, string>>({});
  const [sendNames, setSendNames] = useState<Record<number, string>>({});
  const [returnNames, setReturnNames] = useState<Record<number, string>>({});
  const [namesDirty, setNamesDirty] = useState(false);
  const [spillover, setSpillover] = useState<number[] | null>(null);
  const [spilloverDirty, setSpilloverDirty] = useState(false);
  const [midiChannel, setMidiChannel] = useState<number | null>(null);
  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [inputSplit, setInputSplit] = useState<boolean | null>(null);
  const [loopBypassPersistent, setLoopBypassPersistent] = useState<boolean | null>(null);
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
    setMidiChannel(memory.midiChannel);
    setDeviceId(memory.deviceId);
    setInputSplit(memory.inputSplit);
    setLoopBypassPersistent(memory.loopBypassPersistent);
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
  const saveHint = [
    pedalChanged ? "pedal" : null,
    libraryDirty ? "photos" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  function markGlobalsDirty() {
    setGlobalsDirty(true);
    setStatus(null);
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

  return (
    <Card className="overflow-visible" data-memory-phase={phase}>
      <CardHeader>
        <CardTitle>Controller settings</CardTitle>
        <CardDescription>
          Pedal Save writes device options, names, and spillover. Photos and stereo links stay in this
          app. Loop names, send, and return are up to {CONNECTOR_NAME_LIMIT} characters. Short names are{" "}
          {CONNECTOR_SHORT_NAME_LIMIT} characters.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="sticky top-0 z-20 -mx-1 flex flex-col gap-2 border-b border-border/80 bg-card/95 px-1 py-3 backdrop-blur-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => void save()} disabled={!canSave}>
              {saving ? "Saving" : saveHint ? `Save ${saveHint}` : "Save"}
            </Button>
            {pedalChanged ? (
              <Badge variant="outline" title="Device options, names, and spillover write to the pedal">
                Pedal
              </Badge>
            ) : null}
            {libraryDirty ? (
              <Badge variant="outline" title="Photos and stereo links write to this app’s database">
                Photos & links
              </Badge>
            ) : null}
            {memoryRead.portLabel ? (
              <span className="text-sm text-muted-foreground">{memoryRead.portLabel}</span>
            ) : null}
            {phase === "reading" ? <Badge variant="outline">Reading</Badge> : null}
            {phase === "done" ? <Badge>Loaded</Badge> : null}
            {phase === "error" ? <Badge variant="destructive">No reply</Badge> : null}
          </div>
          <p className="text-sm text-muted-foreground" data-memory-detail="" aria-live="polite">
            {status ?? memoryRead.detail}
          </p>
        </div>

        {memory.packets > 0 ? (
          <section className="flex flex-col gap-3" aria-label="Device options">
            <div className="flex flex-wrap gap-2">
              <Setting label="Firmware" value={memory.firmware ?? "Not in the reply"} />
              <Setting label="UUID" value={memory.uuid ?? "Not in the reply"} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium text-foreground">Device options</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <DeviceOptionSelect
                  label="MIDI channel"
                  items={MIDI_CHANNEL_ITEMS}
                  value={midiChannel}
                  onChange={(value) => {
                    setMidiChannel(Number(value));
                    markGlobalsDirty();
                  }}
                />
                <DeviceOptionSelect
                  label="Device ID"
                  items={DEVICE_ID_ITEMS}
                  value={deviceId}
                  onChange={(value) => {
                    setDeviceId(Number(value));
                    markGlobalsDirty();
                  }}
                />
                <DeviceOptionSelect
                  label="Input split"
                  items={ON_OFF_ITEMS}
                  value={inputSplit === null ? null : inputSplit ? "on" : "off"}
                  onChange={(value) => {
                    setInputSplit(value === "on");
                    markGlobalsDirty();
                  }}
                />
                <DeviceOptionSelect
                  label="Loop bypass panel"
                  items={ON_OFF_ITEMS}
                  value={loopBypassPersistent === null ? null : loopBypassPersistent ? "on" : "off"}
                  onChange={(value) => {
                    setLoopBypassPersistent(value === "on");
                    markGlobalsDirty();
                  }}
                />
              </div>
            </div>
          </section>
        ) : null}

        {memory.connectors.length > 0 ? (
          <ConnectionCards
            connectors={memory.connectors}
            names={names}
            shortNames={shortNames}
            sendNames={sendNames}
            returnNames={returnNames}
            onName={(id, name) => {
              setNames((current) => ({ ...current, [id]: name }));
              setNamesDirty(true);
              setStatus(null);
            }}
            onShortName={(id, name) => {
              setShortNames((current) => ({ ...current, [id]: name }));
              setNamesDirty(true);
              setStatus(null);
            }}
            onSendName={(id, name) => {
              setSendNames((current) => ({ ...current, [id]: name }));
              setNamesDirty(true);
              setStatus(null);
            }}
            onReturnName={(id, name) => {
              setReturnNames((current) => ({ ...current, [id]: name }));
              setNamesDirty(true);
              setStatus(null);
            }}
            spillover={spillover}
            onSpillover={(id, enabled) => {
              setSpillover((current) => withConnectorSpillover(current, id, enabled));
              setSpilloverDirty(true);
              setStatus(null);
            }}
          />
        ) : null}

      </CardContent>
    </Card>
  );
}

export function PresetLibrary() {
  const memoryRead = usePedal();
  const { memory, outputName } = memoryRead;
  const bank = memoryRead.activeBank;
  const [query, setQuery] = useState("");
  const [queryBank, setQueryBank] = useState<number | null>(null);
  if (bank !== queryBank) {
    setQuery("");
    setQueryBank(bank);
  }

  return (
    <Card data-preset-library="" className="h-full min-h-0 flex-1">
      <CardHeader>
        <CardTitle>Presets</CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col">
        {memory.packets > 0 ? (
          <BankPresets
            memory={memory}
            bank={bank}
            bankLoading={memoryRead.bankLoading}
            focus={memoryRead.presetFocus}
            query={query}
            onQuery={setQuery}
            onBank={(next) => void memoryRead.loadBank(outputName, next)}
            onPreset={(preset) => void memoryRead.loadPreset(outputName, preset.bank, preset.preset)}
          />
        ) : (
          <p className="text-sm leading-6 text-muted-foreground">{memoryRead.detail}</p>
        )}
      </CardContent>
    </Card>
  );
}

function BankPresets({
  memory,
  bank,
  bankLoading,
  focus,
  query,
  onQuery,
  onBank,
  onPreset,
}: {
  memory: ReturnType<typeof useDeviceMemory>["memory"];
  bank: number | null;
  bankLoading: number | null;
  focus: ReturnType<typeof useDeviceMemory>["presetFocus"];
  query: string;
  onQuery: (value: string) => void;
  onBank: (bank: number) => void;
  onPreset: (preset: PresetMemory) => void;
}) {
  const loaded = bank !== null && memory.namedBanks.includes(bank);
  const refreshing = bank !== null && bankLoading === bank && loaded;
  const waiting = bank !== null && bankLoading === bank && !loaded;
  const rows = bank === null || !loaded ? [] : bankRows(memory, bank, focus);
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? rows.filter((preset) => {
        const line = presetLine(preset);
        return line.title.toLowerCase().includes(needle) || String(preset.preset).includes(needle);
      })
    : rows;

  useEffect(() => {
    if (!focus || bank === null || focus.bank !== bank) return;
    const option = document.getElementById(`preset-${focus.bank}-${focus.preset}`);
    if (!option) return;
    const reveal = () => {
      option.scrollIntoView({ block: "nearest" });
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || active.dataset.presetOption !== "true") return;
      option.focus();
    };
    const hidden = option.closest("[hidden]");
    if (!hidden) {
      reveal();
      return;
    }
    const observer = new MutationObserver(() => {
      if (option.closest("[hidden]")) return;
      reveal();
      observer.disconnect();
    });
    observer.observe(hidden, { attributes: true, attributeFilter: ["hidden"] });
    return () => observer.disconnect();
  }, [bank, focus]);

  function movePreset(current: PresetMemory, key: string) {
    if (bankLoading !== null) return;
    const index = visible.findIndex((preset) => preset.preset === current.preset);
    if (index < 0) return;
    const nextIndex =
      key === "ArrowDown" ? Math.min(visible.length - 1, index + 1)
      : key === "ArrowUp" ? Math.max(0, index - 1)
      : key === "Home" ? 0
      : visible.length - 1;
    const next = visible[nextIndex];
    if (!next || next.preset === current.preset) return;
    onPreset(next);
  }

  const bankItems = [0, 1, 2, 3].map((number) => {
    const known = memory.namedBanks.includes(number);
    const count = known ? namedPresets(memory, number).length : 0;
    const caption =
      bankLoading === number && !known ? "Loading"
      : bankLoading === number ? "Refreshing"
      : known ? (count === 1 ? "1 preset" : `${count} presets`)
      : "Not loaded";
    return { value: String(number), label: `Bank ${number + 1} · ${caption}` };
  });

  return (
    <section
      className="grid min-h-0 flex-1 items-stretch gap-4 max-lg:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)]"
      aria-label="Banks and presets"
    >
      <div className="flex h-full min-h-0 w-full min-w-0 flex-col gap-3 lg:w-60">
        <Select
          items={bankItems}
          value={bank === null ? null : String(bank)}
          onValueChange={(value) => {
            if (value === null) return;
            const next = Number(value);
            if (next === bank) return;
            onBank(next);
          }}
        >
          <SelectTrigger className="h-10 w-full" aria-label="Bank">
            <SelectValue placeholder="Choose a bank" />
          </SelectTrigger>
          <SelectContent>
            {bankItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex items-end justify-between gap-3">
            <h2 className="font-heading text-2xl leading-none">Presets</h2>
            {loaded ? (
              <p className="text-sm text-muted-foreground">
                {refreshing ? "Refreshing" : needle ? `${visible.length} of ${rows.length}` : `${rows.length}`}
              </p>
            ) : null}
          </div>
          {loaded && rows.length > 6 ? (
            <Input
              value={query}
              placeholder="Find a preset"
              aria-label="Find a preset"
              onChange={(event) => onQuery(event.target.value)}
            />
          ) : null}
          {bank === null ? (
            <p className="text-sm text-muted-foreground">Waiting for the pedal.</p>
          ) : waiting ? (
            <p className="text-sm text-muted-foreground">Loading bank {bank + 1}…</p>
          ) : !loaded ? null : visible.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {rows.length === 0 ? "No named presets in this bank." : "No match."}
            </p>
          ) : (
            <ul
              role="listbox"
              aria-label={`Presets in bank ${bank + 1}`}
              aria-busy={refreshing || focus?.phase === "loading"}
              className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto pr-1"
            >
              {visible.map((preset) => {
                const line = presetLine(preset);
                const selected = focus?.bank === preset.bank && focus.preset === preset.preset;
                return (
                  <li key={`${preset.bank}-${preset.preset}`}>
                    <button
                      id={`preset-${preset.bank}-${preset.preset}`}
                      type="button"
                      role="option"
                      data-preset-option="true"
                      aria-selected={selected}
                      disabled={bankLoading !== null}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60",
                        selected ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                      )}
                      onClick={() => onPreset(preset)}
                      onKeyDown={(event) => {
                        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
                        event.preventDefault();
                        movePreset(preset, event.key);
                      }}
                    >
                      <span className={cn("w-8 shrink-0 font-mono text-xs", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                        {preset.preset}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm">{line.title}</span>
                      {line.mode ? (
                        <span className={cn("shrink-0 text-xs", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                          {line.mode}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <PresetConnections memory={memory} focus={focus} />
    </section>
  );
}

function sameConnections(left: readonly Connection[], right: readonly Connection[]) {
  return sameConnectionSet(left, right);
}

function connectionKey(connections: readonly Connection[]) {
  return connections
    .map((connection) => `${connection.from}:${connection.to}:${connection.engaged ? 1 : 0}:${connection.sumSlot ?? 0}`)
    .join(",");
}

function PresetConnections({
  memory,
  focus,
}: {
  memory: ReturnType<typeof useDeviceMemory>["memory"];
  focus: ReturnType<typeof useDeviceMemory>["presetFocus"];
}) {
  const memoryRead = usePedal();
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedEpoch, setSavedEpoch] = useState(0);
  const [revisionRefresh, setRevisionRefresh] = useState(0);
  const [revisionApply, setRevisionApply] = useState<{ token: number; connections: Connection[] } | null>(null);
  const revisionToken = useRef(0);
  const openPreset = focus
    ? memory.presets.find((item) => item.bank === focus.bank && item.preset === focus.preset)
    : undefined;
  const loaded = openPreset?.connections ?? [];
  const loadedName = openPreset?.name ?? "";
  const identity = focus ? `${focus.bank}.${focus.preset}` : "";
  const loadedKey = connectionKey(loaded);
  const [seenIdentity, setSeenIdentity] = useState(identity);
  const [baseKey, setBaseKey] = useState(loadedKey);
  const [draft, setDraft] = useState<Connection[]>(loaded);
  const [baseName, setBaseName] = useState(loadedName);
  const [draftName, setDraftName] = useState(loadedName);
  const wiresFollowPedal = connectionKey(draft) === baseKey;
  const nameFollowsPedal = draftName === baseName;
  if (
    seenIdentity !== identity ||
    (baseKey !== loadedKey && wiresFollowPedal) ||
    (baseName !== loadedName && nameFollowsPedal)
  ) {
    const switched = seenIdentity !== identity;
    if (switched) {
      setSeenIdentity(identity);
      setStatus(null);
      setRevisionApply(null);
    }
    if (switched || wiresFollowPedal) {
      setBaseKey(loadedKey);
      setDraft(loaded);
    }
    if (switched || nameFollowsPedal) {
      setBaseName(loadedName);
      setDraftName(loadedName);
    }
  }

  if (!focus) {
    return (
      <section className="flex h-full min-h-0 flex-col justify-center overflow-hidden rounded-xl bg-muted/60 p-5 ring-1 ring-foreground/10">
        <h2 className="font-heading text-2xl">Connections</h2>
      </section>
    );
  }
  const preset = openPreset;
  const line = preset ? presetLine(preset) : null;
  const nameDirty = cleanPresetName(draftName) !== cleanPresetName(loadedName);
  const dirty = preset?.hasBody === true && (!sameConnections(draft, loaded) || nameDirty);
  const showFocusDetail = focus.phase === "loading" || focus.phase === "error";
  return (
    <section className="flex h-full min-h-0 flex-col gap-4 overflow-hidden rounded-xl bg-muted/60 p-5 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
            Bank {focus.bank + 1} · Preset {focus.preset}
            {line?.mode ? ` · ${line.mode}` : ""}
          </p>
          {preset?.hasBody ? (
            <div className="mt-2 flex w-64 flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor={`preset-name-${focus.bank}-${focus.preset}`} className="text-xs text-muted-foreground">
                  Name
                </Label>
                <p className="text-[10px] text-muted-foreground tabular-nums">
                  {draftName.length}/{PRESET_NAME_LIMIT}
                </p>
              </div>
              <Input
                id={`preset-name-${focus.bank}-${focus.preset}`}
                value={draftName}
                maxLength={PRESET_NAME_LIMIT}
                placeholder={`Preset ${focus.preset}`}
                aria-label="Preset name"
                data-preset-name=""
                disabled={saving}
                className="h-11 font-heading text-xl md:text-xl"
                onChange={(event) => {
                  setDraftName(presetNameInput(event.target.value));
                  setStatus(null);
                }}
              />
            </div>
          ) : (
            <h2 className="font-heading text-3xl leading-tight">{line?.title ?? `Preset ${focus.preset}`}</h2>
          )}
          {showFocusDetail ? <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">{focus.detail}</p> : null}
        </div>
        <div className="relative z-50 flex flex-col items-start gap-2">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              data-save-preset=""
              onClick={() => {
                const replaced = loaded.map((connection) => ({ ...connection }));
                const replacedName = cleanPresetName(loadedName);
                const bank = focus.bank;
                const presetNumber = focus.preset;
                setSaving(true);
                setStatus(null);
                const writtenName = cleanPresetName(draftName);
                void memoryRead.savePreset(bank, presetNumber, draft, writtenName).then((result) => {
                  setSaving(false);
                  if (result === "saved" || result === "name-rejected") {
                    setSavedEpoch((epoch) => epoch + 1);
                    if (result === "saved") {
                      setBaseName(writtenName);
                      setDraftName(writtenName);
                    }
                    const wiresChanged = !sameConnections(replaced, draft);
                    const nameChanged = result === "saved" && replacedName !== writtenName;
                    if (wiresChanged || nameChanged) {
                      void archivePresetRevision(bank, presetNumber, replaced, replacedName).then((stored) => {
                        if (stored) setRevisionRefresh((tick) => tick + 1);
                      });
                    }
                  }
                  setStatus(
                    result === "saved"
                      ? "Saved this preset on the pedal."
                      : result === "unavailable"
                        ? "Connect the pedal to store this preset on it."
                        : result === "name-rejected"
                          ? "Saved the connections. The pedal kept the previous name."
                          : "The pedal still has the previous connections.",
                  );
                });
              }}
              disabled={!dirty || saving}
            >
              Save
            </Button>
            {preset?.hasBody ? (
              <EarlierSaves
                bank={focus.bank}
                preset={focus.preset}
                disabled={saving}
                refreshKey={revisionRefresh}
                onRestore={(revision) => {
                  revisionToken.current += 1;
                  setRevisionApply({ token: revisionToken.current, connections: revision.connections });
                  setDraftName(revision.name);
                  setStatus(null);
                }}
              />
            ) : null}
          </div>
          <p className={cn("text-sm text-muted-foreground", !status && "sr-only")} aria-live="polite">
            {status ?? ""}
          </p>
        </div>
      </div>
      {preset?.hasBody ? (
        <ConnectionBoard
          bank={focus.bank}
          preset={focus.preset}
          connections={draft}
          connectors={memory.connectors}
          inputSplit={memory.inputSplit === true}
          saving={saving}
          savedEpoch={savedEpoch}
          revisionApply={revisionApply}
          onAdd={(connection) => {
            const asAdvanced =
              preset.advanced === true ||
              presetNeedsAdvanced(draft) ||
              presetNeedsAdvanced([...draft, connection]);
            const limit = asAdvanced ? 48 : 16;
            const next = withConnection(draft, connection, limit);
            if (next === draft) {
              if (draft.length >= limit) setStatus(`This preset already has ${limit} connections.`);
              return false;
            }
            setDraft(next);
            setStatus(null);
            return true;
          }}
          onRemove={(index) => {
            setDraft(withoutConnection(draft, index));
            setStatus(null);
            return true;
          }}
          onReplace={(index, connection) => {
            const next = replaceConnection(draft, index, connection);
            if (next === draft) return false;
            setDraft(next);
            setStatus(null);
            return true;
          }}
          onRestore={(next) => {
            setDraft(next);
            setStatus(null);
          }}
          onReplaceAll={(next) => {
            setDraft(next);
            setStatus(null);
          }}
          onClear={() => {
            if (draft.length === 0) return false;
            setDraft([]);
            setStatus(null);
            return true;
          }}
        />
      ) : null}
    </section>
  );
}

function Setting({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/60 px-3 py-2 ring-1 ring-foreground/10">
      <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{label}</p>
      <p className="text-sm">{value}</p>
    </div>
  );
}

function DeviceOptionSelect({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: ReadonlyArray<{ value: string; label: string }>;
  value: string | number | null;
  onChange: (value: string) => void;
}) {
  const selected = value === null ? null : String(value);
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select
        items={[...items]}
        value={selected}
        onValueChange={(next) => {
          if (next === null) return;
          onChange(next);
        }}
      >
        <SelectTrigger className="h-10 w-full" aria-label={label}>
          <SelectValue placeholder="Not in the reply" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
