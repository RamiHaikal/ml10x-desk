"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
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
import { setStoredChannel } from "@/lib/channel-preference";
import {
  CONNECTOR_NAME_LIMIT,
  CONNECTOR_SHORT_NAME_LIMIT,
  channelLabel,
  connectorSpilloverEnabled,
  withConnectorSpillover,
  type ConnectorMemory,
} from "@/lib/ml10x-memory";
import { usePedal } from "./pedal-connection";

export { PedalConnection } from "./pedal-connection";
export { PresetLibrary } from "./preset-library";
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
