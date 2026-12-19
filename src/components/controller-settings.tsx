"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFirstWriteGate } from "@/components/first-write-gate";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusLine } from "@/components/status-line";
import { PedalPicker } from "@/components/pedal-picker";
import { useControllerDraft, type NameField } from "@/components/use-controller-draft";
import {
  chainChoiceFor,
  getPedalServerSnapshot,
  getPedalSnapshot,
  linkConnectors,
  pedalLabel,
  pedalsOnConnector,
  subscribePedals,
  unlinkConnectors,
  pedalLibrarySaveFailed,
  retryPedalLibrary,
} from "@/lib/pedal-library";
import { canLinkStereo, STEREO_PAIRS } from "@/lib/stereo-link";
import { setUnsaved } from "@/lib/unsaved";
import {
  CONNECTOR_NAME_LIMIT,
  CONNECTOR_SHORT_NAME_LIMIT,
  channelLabel,
  connectorSpilloverEnabled,
  type ConnectorMemory,
} from "@/lib/ml10x-memory";

const MIDI_CHANNEL_ITEMS = Array.from({ length: 17 }, (_, value) => ({
  value: String(value),
  label: channelLabel(value),
}));

const DEVICE_ID_ITEMS = Array.from({ length: 17 }, (_, value) => ({
  value: String(value),
  label: value === 0 ? "Omni" : String(value),
}));

/** Signal order: Input, loops A–E, Output. */
const PAIR_ORDER = ["Input", "A", "B", "C", "D", "E", "Output"] as const;
const ORDERED_PAIRS = PAIR_ORDER.map((title) => STEREO_PAIRS.find((pair) => pair.title === title)!);

type Pair = (typeof STEREO_PAIRS)[number];

const HELP = {
  midiChannel: "The channel the ML10X listens on for program and control changes. Ignore MIDI makes it skip incoming MIDI.",
  deviceId:
    "Only matters when a Morningstar controller drives several ML10X units with its ML10X message. Omni answers every ID. Not the same as the MIDI channel.",
  inputSplit:
    "In simple presets, splits the input tip to left and right at the start and ignores the input ring. Advanced presets use each input as you wire it.",
  loopBypassPanel:
    "On: the pedal keeps one live bypass state across presets and ignores the bypass saved in advanced presets. Off: each advanced preset loads its own. A preset whose saved bypass also turns off Input and Output is silent when this is Off; changing a loop’s saved bypass in this desk and saving fixes that preset.",
  name: "Full name of the jack, up to 16 characters. Shown in this desk and the Morningstar editor.",
  screen: "Two characters shown on the ML10X screen while the current preset is a simple preset.",
  send: "Name for the loop’s send jack (to the pedal input), up to 16 characters.",
  return: "Name for the loop’s return jack (from the pedal output), up to 16 characters.",
  spillover:
    "Lets this loop’s trail keep ringing into the next simple preset. Good for delay and reverb; leave it off for high-gain pedals, which add noise. Does not apply to advanced presets.",
  stereo: "Treat tip and ring as one stereo pedal. Only changes how this desk shows it; nothing is sent to the ML10X.",
} as const;

function cleanName(value: string, limit: number) {
  let name = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code > 126) continue;
    name += char;
    if (name.length === limit) break;
  }
  return name;
}

function defaultJackName(pair: Pair, id: number) {
  const side = id === pair.left ? "tip" : "ring";
  return pair.left <= 9 ? `Loop ${pair.title} ${side}` : `${pair.title} ${side}`;
}

function onOff(value: boolean | null) {
  return value === null ? "not reported" : value ? "On" : "Off";
}

export function ControllerSettings() {
  const draft = useControllerDraft();
  const firstWrite = useFirstWriteGate();
  const { memoryRead, memory, pedalChanged, canSave, saving, status } = draft;
  const library = useSyncExternalStore(subscribePedals, getPedalSnapshot, getPedalServerSnapshot);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [showSendReturn, setShowSendReturn] = useState(false);
  const [askingPair, setAskingPair] = useState<Pair | null>(null);
  const photosFailed = useSyncExternalStore(subscribePedals, pedalLibrarySaveFailed, () => false);

  const byId = new Map(memory.connectors.map((connector) => [connector.id, connector]));

  const valueOf = (field: NameField, connector: ConnectorMemory) => {
    const id = connector.id;
    if (field === "name") return draft.names[id] ?? connector.name;
    if (field === "shortName") return draft.shortNames[id] ?? connector.shortName;
    if (field === "sendName") return draft.sendNames[id] ?? connector.inputName;
    return draft.returnNames[id] ?? connector.outputName;
  };
  const savedOf = (field: NameField, connector: ConnectorMemory) =>
    field === "name"
      ? connector.name
      : field === "shortName"
        ? connector.shortName
        : field === "sendName"
          ? connector.inputName
          : connector.outputName;
  const spilloverChanged = (id: number) =>
    memory.includeInTrails !== null &&
    draft.spillover !== null &&
    connectorSpilloverEnabled(draft.spillover, id) !== connectorSpilloverEnabled(memory.includeInTrails, id);

  const globalsEdited = [
    draft.midiChannel !== memory.midiChannel,
    draft.deviceId !== memory.deviceId,
    draft.inputSplit !== memory.inputSplit,
    draft.loopBypassPersistent !== memory.loopBypassPersistent,
  ].filter(Boolean).length;
  let pedalEdits = globalsEdited;
  for (const connector of memory.connectors) {
    for (const field of ["name", "shortName", "sendName", "returnName"] as const) {
      if (valueOf(field, connector) !== savedOf(field, connector)) pedalEdits += 1;
    }
    if (connector.id <= 9 && spilloverChanged(connector.id)) pedalEdits += 1;
  }
  if (pedalChanged && pedalEdits === 0) pedalEdits = 1;

  const anyPending = pedalEdits > 0;
  const pendingLine = anyPending ? `${pedalEdits} ${pedalEdits === 1 ? "change" : "changes"}` : "";

  // The closing window needs to know about edits waiting here. While the pedal is
  // disconnected there is nothing to compare them with, so the last answer stands.
  const connected = memory.packets > 0;
  const saveRef = useRef(draft.save);
  useEffect(() => {
    saveRef.current = draft.save;
  });
  useEffect(() => {
    if (!connected) return;
    setUnsaved(
      "controller",
      pendingLine
        ? { label: `Controller settings: ${pendingLine}`, pedal: true, save: () => saveRef.current() }
        : null,
    );
  }, [connected, pendingLine]);

  // Send/Return columns open by themselves if one of those names was already edited.
  const sendReturnEdited = memory.connectors.some(
    (connector) =>
      valueOf("sendName", connector) !== connector.inputName || valueOf("returnName", connector) !== connector.outputName,
  );
  const sendReturnVisible = showSendReturn || sendReturnEdited;
  const columnCount = sendReturnVisible ? 7 : 5;

  function setStereo(pair: Pair, on: boolean) {
    if (!on) {
      unlinkConnectors(pair.left);
      return;
    }
    if (!canLinkStereo(pair.left)) return;
    const choice = chainChoiceFor(library, pair.left, pair.right);
    if (choice === "ask") setAskingPair(pair);
    else linkConnectors(pair.left, pair.right, choice);
  }

  return (
    <Card className="overflow-visible" data-memory-phase={memoryRead.phase}>
      <CardHeader>
        <CardTitle>Controller settings</CardTitle>
        <CardDescription>
          Names and options are written when you press Save to pedal. Pedal photos and stereo stay on this computer and save by themselves.
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-6">
        {/* Save bar */}
        <div className="sticky top-0 z-30 -mx-1 flex flex-wrap items-center gap-3 border-b border-border/80 bg-card/95 px-1 py-3 backdrop-blur-sm">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {anyPending ? (
              <p>
                <span className="mr-2 inline-block size-2 rounded-full bg-primary align-middle" aria-hidden="true" />
                {pendingLine} not saved
              </p>
            ) : null}
            <StatusLine note={status} />
            {photosFailed ? (
              <div className="flex items-center gap-2" data-photos-failed="">
                <StatusLine note={{ tone: "error", text: "Photo changes could not be saved on this computer." }} />
                <Button type="button" size="xs" variant="outline" onClick={() => void retryPedalLibrary()}>
                  Try again
                </Button>
              </div>
            ) : null}
          </div>
          <Button type="button" variant="ghost" disabled={!anyPending || saving} onClick={draft.discardAll}>
            Discard
          </Button>
          <Button
            type="button"
            data-save-controller=""
            onClick={() => firstWrite.guard(() => void draft.save())}
            disabled={!canSave}
          >
            {saving ? "Saving…" : "Save to pedal"}
          </Button>
          {firstWrite.prompt ? <div className="basis-full">{firstWrite.prompt}</div> : null}
        </div>

        {/* MIDI & device — set once, so collapsed to a summary */}
        {memory.packets > 0 ? (
          <section aria-label="MIDI & device" className="rounded-lg ring-1 ring-foreground/10">
            <button
              type="button"
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-muted/40"
              aria-expanded={deviceOpen}
              onClick={() => setDeviceOpen((open) => !open)}
            >
              <span className="text-sm font-semibold">MIDI & device</span>
              {globalsEdited > 0 ? (
                <span className="inline-block size-1.5 rounded-full bg-primary" title="Unsaved" aria-label="Unsaved" />
              ) : null}
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {draft.midiChannel === null ? "Channel not reported" : channelLabel(draft.midiChannel)} · Device ID{" "}
                {draft.deviceId === null ? "not reported" : draft.deviceId === 0 ? "Omni" : draft.deviceId} · Input split{" "}
                {onOff(draft.inputSplit)} · Bypass panel {onOff(draft.loopBypassPersistent)}
              </span>
              <span className="text-sm text-primary">{deviceOpen ? "Done" : "Edit"}</span>
            </button>
            {deviceOpen ? (
              <div className="grid gap-x-8 gap-y-5 border-t border-foreground/10 px-3 py-4 md:grid-cols-2">
                <OptionRow label="MIDI channel" help={HELP.midiChannel} changed={draft.midiChannel !== memory.midiChannel}>
                  <OptionSelect
                    label="MIDI channel"
                    items={MIDI_CHANNEL_ITEMS}
                    value={draft.midiChannel}
                    onChange={(value) => draft.setMidiChannel(Number(value))}
                  />
                </OptionRow>
                <OptionRow label="Device ID" help={HELP.deviceId} changed={draft.deviceId !== memory.deviceId}>
                  <OptionSelect
                    label="Device ID"
                    items={DEVICE_ID_ITEMS}
                    value={draft.deviceId}
                    onChange={(value) => draft.setDeviceId(Number(value))}
                  />
                </OptionRow>
                <OptionRow label="Input split" help={HELP.inputSplit} changed={draft.inputSplit !== memory.inputSplit}>
                  <OptionSwitch label="Input split" value={draft.inputSplit} onChange={draft.setInputSplit} />
                </OptionRow>
                <OptionRow
                  label="Loop bypass panel"
                  help={HELP.loopBypassPanel}
                  changed={draft.loopBypassPersistent !== memory.loopBypassPersistent}
                >
                  <OptionSwitch
                    label="Loop bypass panel"
                    value={draft.loopBypassPersistent}
                    onChange={draft.setLoopBypassPersistent}
                  />
                </OptionRow>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Jacks: one row per jack, everything about it in that row */}
        {memory.connectors.length > 0 ? (
          <section aria-label="Jacks" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold">Jacks</h3>
                <p className="text-sm text-muted-foreground">
                  Name each jack and pick the pedal on it. Hover <Info className="inline size-3.5 align-[-2px]" /> for
                  what a column does.
                </p>
              </div>
              <Label className="text-xs font-normal text-muted-foreground">
                <Switch
                  checked={sendReturnVisible}
                  disabled={sendReturnEdited}
                  aria-label="Show send and return names"
                  onCheckedChange={setShowSendReturn}
                />
                Send & return names
              </Label>
            </div>

            <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
              <table className="w-full min-w-[40rem] border-collapse text-sm" data-jack-table="">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b border-foreground/10">
                    <th className="sticky left-0 z-10 w-16 bg-card px-3 py-2 font-medium">
                      <span className="sr-only">Jack</span>
                    </th>
                    <th className="min-w-44 px-2 py-2 font-medium">Pedal</th>
                    <ColumnHead label="Name" help={HELP.name} />
                    <ColumnHead label="Screen" help={HELP.screen} className="w-20" />
                    {sendReturnVisible ? (
                      <>
                        <ColumnHead label="Send" help={HELP.send} />
                        <ColumnHead label="Return" help={HELP.return} />
                      </>
                    ) : null}
                    <ColumnHead label="Spillover" help={HELP.spillover} className="w-24 text-center" />
                  </tr>
                </thead>
                {ORDERED_PAIRS.map((pair) => {
                  const tip = byId.get(pair.left);
                  const ring = byId.get(pair.right);
                  if (!tip && !ring) return null;
                  const loop = pair.left <= 9;
                  const linked = Boolean(tip && ring && library.links.some((link) => link.left === pair.left));
                  const asking = askingPair?.left === pair.left;
                  const splitIgnoresRing = pair.title === "Input" && draft.inputSplit === true;
                  return (
                    <tbody key={pair.title} data-jack-group={pair.title}>
                      <tr className="border-t border-foreground/10 bg-muted/40">
                        <td colSpan={columnCount} className="px-3 py-1.5">
                          <div className="sticky left-3 flex w-fit max-w-[calc(100vw-4rem)] flex-wrap items-center gap-x-4 gap-y-1">
                            <span className="text-sm font-semibold">{loop ? `Loop ${pair.title}` : pair.title}</span>
                            {loop && tip && ring ? (
                              <Label className="text-xs font-normal text-muted-foreground" title={HELP.stereo}>
                                <Switch
                                  checked={linked}
                                  aria-label={`Loop ${pair.title} is one stereo pedal`}
                                  data-stereo-switch={pair.title}
                                  onCheckedChange={(on) => setStereo(pair, on)}
                                />
                                Stereo pedal
                              </Label>
                            ) : null}
                            {splitIgnoresRing ? (
                              <span className="text-xs text-muted-foreground">
                                Input split is on: in simple presets the tip feeds both sides and the ring is ignored.
                                Advanced presets use each input as you wire it.
                              </span>
                            ) : null}
                          </div>
                          {asking && tip && ring ? (
                            <StereoChoice
                              tipPedals={pedalsOnConnector(library, tip.id).map(pedalLabel).join(" › ")}
                              ringPedals={pedalsOnConnector(library, ring.id).map(pedalLabel).join(" › ")}
                              onPick={(keep) => {
                                linkConnectors(pair.left, pair.right, keep);
                                setAskingPair(null);
                              }}
                              onCancel={() => setAskingPair(null)}
                            />
                          ) : null}
                        </td>
                      </tr>
                      {[tip, ring].map((connector, index) => {
                        if (!connector) return null;
                        const isRing = index === 1;
                        const jack = defaultJackName(pair, connector.id);
                        return (
                          <tr
                            key={connector.id}
                            className="border-t border-foreground/5"
                            data-jack-row={connector.id}
                          >
                            <th
                              scope="row"
                              className="sticky left-0 z-10 bg-card px-3 py-1 text-left text-xs font-normal text-muted-foreground"
                            >
                              <span className="sr-only">{loop ? `Loop ${pair.title}` : pair.title} </span>
                              {isRing ? "Ring" : "Tip"}
                            </th>
                            {linked && isRing ? null : (
                              <td rowSpan={linked ? 2 : 1} className="px-1 py-1 align-middle">
                                <PedalPicker
                                  connectorId={connector.id}
                                  label={linked ? `Loop ${pair.title} (stereo)` : jack}
                                />
                              </td>
                            )}
                            {nameCell("name", connector, jack)}
                            {loop ? nameCell("shortName", connector, jack) : <td />}
                            {sendReturnVisible ? (
                              loop ? (
                                <>
                                  {nameCell("sendName", connector, jack)}
                                  {nameCell("returnName", connector, jack)}
                                </>
                              ) : (
                                <>
                                  <td />
                                  <td />
                                </>
                              )
                            ) : null}
                            <td className="px-3 py-1 text-center">
                              {loop && draft.spillover ? spilloverSwitch(connector, jack) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  );
                })}
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {!draft.spillover ? "The pedal did not report its spillover setting, so that column is empty. " : null}
              To hide or show a jack’s name on the preset board, click the pedal on Edit presets.
            </p>
          </section>
        ) : null}

        {memory.packets > 0 ? (
          <p className="border-t border-foreground/10 pt-3 text-xs text-muted-foreground">
            Firmware {memory.firmware ?? "not reported"} · UUID {memory.uuid ?? "not reported"}
            {memoryRead.portLabel ? ` · ${memoryRead.portLabel}` : ""}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );

  function nameCell(field: NameField, connector: ConnectorMemory, jack: string) {
    const screen = field === "shortName";
    const limit = screen ? CONNECTOR_SHORT_NAME_LIMIT : CONNECTOR_NAME_LIMIT;
    const value = valueOf(field, connector);
    const changed = value !== savedOf(field, connector);
    const what = field === "name" ? "Name" : screen ? "Screen name" : field === "sendName" ? "Send name" : "Return name";
    return (
      <td key={field} className="px-1 py-1">
        <div className="group relative">
          <Input
            value={value}
            maxLength={limit}
            placeholder={field === "name" ? jack : undefined}
            aria-label={`${what} for ${jack}`}
            data-changed={changed ? "" : undefined}
            className={
              "h-8 border-transparent bg-transparent shadow-none hover:border-input dark:bg-transparent " +
              (screen ? "w-14 text-center font-mono uppercase " : "pr-11 ") +
              (changed ? "bg-primary/10 dark:bg-primary/15" : "")
            }
            onChange={(event) => draft.setName(field, connector.id, cleanName(event.target.value, limit))}
          />
          {screen ? null : (
            <span
              className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums opacity-0 group-focus-within:opacity-100"
              aria-hidden="true"
            >
              {value.length}/{limit}
            </span>
          )}
        </div>
      </td>
    );
  }

  function spilloverSwitch(connector: ConnectorMemory, jack: string) {
    const changed = spilloverChanged(connector.id);
    return (
      <span className={"inline-flex rounded-full p-0.5 " + (changed ? "bg-primary/15" : "")}>
        <Switch
          checked={connectorSpilloverEnabled(draft.spillover, connector.id)}
          aria-label={`Spillover for ${jack}`}
          data-connector-spillover={connector.id}
          onCheckedChange={(enabled) => draft.setConnectorSpillover(connector.id, enabled)}
        />
      </span>
    );
  }
}

function ColumnHead({ label, help, className = "" }: { label: string; help: string; className?: string }) {
  return (
    <th className={`px-2 py-2 font-medium ${className}`}>
      <span className="inline-flex items-center gap-1" title={help}>
        {label}
        <Info className="size-3.5 opacity-60" aria-label={help} role="img" />
      </span>
    </th>
  );
}

function StereoChoice({
  tipPedals,
  ringPedals,
  onPick,
  onCancel,
}: {
  tipPedals: string;
  ringPedals: string;
  onPick: (keep: "left" | "right") => void;
  onCancel: () => void;
}) {
  return (
    <div className="sticky left-3 mt-2 flex w-fit max-w-[calc(100vw-4rem)] flex-col gap-2 rounded-md bg-background p-2 ring-1 ring-foreground/10">
      <p className="text-xs">Tip and ring have different pedals. Which one is the stereo pedal?</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => onPick("left")}>
          {tipPedals || "Tip’s pedal"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onPick("right")}>
          {ringPedals || "Ring’s pedal"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function OptionRow({
  label,
  help,
  changed,
  children,
}: {
  label: string;
  help: string;
  changed: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          {label}
          {changed ? (
            <span className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" title="Unsaved" />
          ) : null}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">{help}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function OptionSelect({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: ReadonlyArray<{ value: string; label: string }>;
  value: number | null;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={[...items]}
      value={value === null ? null : String(value)}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger className="h-9 w-40" aria-label={label}>
        <SelectValue placeholder="Not reported" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function OptionSwitch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean | null;
  onChange: (value: boolean) => void;
}) {
  if (value === null) return <span className="text-xs text-muted-foreground">Not reported</span>;
  return (
    <Label className="text-xs font-normal text-muted-foreground">
      {value ? "On" : "Off"}
      <Switch checked={value} aria-label={label} onCheckedChange={onChange} />
    </Label>
  );
}
