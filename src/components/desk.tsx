"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { ControllerSettings, PedalConnection, PresetLibrary } from "@/components/device-memory";
import { SynthThemeBar } from "@/components/synth-theme-bar";
import type { MemoryPhase } from "@/hooks/use-device-memory";
import { midiTimestamp, useWebMidi, type MidiPhase } from "@/hooks/use-web-midi";
import { ensureBoardLayouts } from "@/lib/board-layout-store";
import {
  getChannelServerSnapshot,
  getChannelSnapshot,
  subscribeChannel,
} from "@/lib/channel-preference";
import {
  LOOPS,
  PAIRS,
  encode,
  formatBytes,
  loopEngage,
  loopToggle,
  allLoops,
  type LoopDef,
  type MidiMessage,
} from "@/lib/ml10x-map";

type LogLine = {
  bytes: string;
  summary: string;
};

type LogEntry = {
  id: number;
  time: string;
  sent: boolean;
  lines: LogLine[];
  note?: string;
};

type LoopMark = "engage" | "bypass" | "toggle";

type PedalSession = {
  phase: MemoryPhase;
  detail: string;
  presetReady: boolean;
};

const IDLE_SESSION: PedalSession = {
  phase: "idle",
  detail: "",
  presetReady: false,
};

const PHASE_LABEL: Record<MidiPhase, string> = {
  requesting: "Looking for MIDI",
  unsupported: "Web MIDI unavailable",
  error: "MIDI error",
  empty: "No outputs",
  listed: "Not connected",
  ready: "Connected",
};

function phaseBadgeVariant(phase: MidiPhase) {
  if (phase === "ready") return "default" as const;
  if (phase === "error" || phase === "unsupported") return "destructive" as const;
  return "outline" as const;
}

export function Desk() {
  const midi = useWebMidi();
  const channel = useSyncExternalStore(
    subscribeChannel,
    getChannelSnapshot,
    getChannelServerSnapshot,
  );
  const [section, setSection] = useState("connect");
  const [loopMarks, setLoopMarks] = useState<Partial<Record<LoopDef["id"], LoopMark>>>({});
  const [groupMark, setGroupMark] = useState<"engage" | "bypass" | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const logId = useRef(1);
  const [sendError, setSendError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [connectFault, setConnectFault] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [liveAttempt, setLiveAttempt] = useState(0);
  const [session, setSession] = useState<PedalSession>(IDLE_SESSION);
  const onSession = useCallback((next: PedalSession) => {
    setSession((current) =>
      current.phase === next.phase && current.detail === next.detail && current.presetReady === next.presetReady
        ? current
        : next,
    );
  }, []);

  useEffect(() => {
    void ensureBoardLayouts();
  }, []);

  function transmit(messages: MidiMessage[]) {
    const started = midiTimestamp();
    let sent = true;
    let note: string | undefined;
    const lines = messages.map((message, index) => {
      const bytes = encode(channel, message);
      try {
        const ok = midi.send(bytes, started + index * 20);
        if (!ok) sent = false;
      } catch (caught) {
        sent = false;
        note = caught instanceof Error ? caught.message : "The output rejected the message.";
      }
      return { bytes: formatBytes(bytes), summary: message.summary };
    });
    if (!sent && !note) {
      note = "Not transmitted. No MIDI output is open.";
    }
    setSendError(sent ? null : note ?? "Not transmitted.");
    const id = logId.current++;
    setLog((current) =>
      [
        ...current,
        {
          id,
          time: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          }),
          sent,
          lines,
          note,
        },
      ].slice(-12),
    );
    return sent;
  }

  function markLoops(mark: LoopMark, ids: LoopDef["id"][]) {
    setLoopMarks((current) => {
      const next = { ...current };
      for (const id of ids) next[id] = mark;
      return next;
    });
  }

  const selectedOutput = midi.outputs.find((port) => port.id === midi.outputId);
  const [hadConnection, setHadConnection] = useState(false);

  const connected = midi.phase === "ready";

  useEffect(() => {
    if (!opening || !session.presetReady || section !== "presets") return;
    let frame = 0;
    let cancelled = false;
    const look = () => {
      if (cancelled) return;
      const board = document.querySelector("[data-connection-board]");
      if (board && !board.closest("[hidden]")) {
        setOpening(false);
        return;
      }
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [opening, session.presetReady, section]);

  function beginConnect() {
    if (!selectedOutput) return;
    setConnectFault(null);
    setSession(IDLE_SESSION);
    setAttempt((current) => current + 1);
    setOpening(true);
    midi.connect();
  }

  if (connected && !hadConnection) setHadConnection(true);
  if (!connected && hadConnection) {
    setHadConnection(false);
    if (section !== "connect" && section !== "app") setSection("connect");
  } else if (!connected && section !== "connect" && section !== "app") {
    setSection("connect");
  }
  if (!connected && opening) setOpening(false);
  const attemptLive = liveAttempt === attempt;
  if (opening && session.phase === "reading" && !attemptLive) setLiveAttempt(attempt);
  if (opening && attemptLive && session.phase === "error") {
    setConnectFault(session.detail);
    setOpening(false);
  } else if (opening && attemptLive && session.phase === "done" && !session.presetReady) {
    setConnectFault("The pedal did not send its current preset.");
    setOpening(false);
  } else if (opening && attemptLive && session.presetReady && section !== "presets") {
    setSection("presets");
  }

  const connectCaption =
    session.phase === "reading" || session.phase === "done"
      ? session.detail
      : "Reading the pedal…";

  return (
    <div data-desk-shell="" data-section={section} className="flex min-h-full flex-col text-foreground">
      <div className="relative flex flex-1 flex-col">
      <main
        className="flex w-full flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6"
        inert={opening ? true : undefined}
      >
        <PedalConnection
          outputId={connected ? midi.outputId : null}
          outputName={connected ? (selectedOutput?.name ?? null) : null}
          onSession={onSession}
        >
          <Tabs
            value={section}
            onValueChange={(value) => {
              if (typeof value === "string") setSection(value);
            }}
          >
            <TabsList aria-label="Desk sections">
              <TabsTab value="connect">Connect</TabsTab>
              <TabsTab value="presets" disabled={!connected || (opening && !session.presetReady)}>
                Edit presets
              </TabsTab>
              <TabsTab value="loops" disabled={!connected || opening}>
                Loops
              </TabsTab>
              <TabsTab value="settings" disabled={!connected || opening}>
                Controller settings
              </TabsTab>
              <TabsTab value="app">App settings</TabsTab>
            </TabsList>

            <TabsPanel value="connect">
        <Card data-midi-phase={midi.phase}>
          <CardHeader>
            <CardTitle>Output</CardTitle>
            <CardDescription>
              Connect reads the pedal and needs System Exclusive permission.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={phaseBadgeVariant(midi.phase)}>{PHASE_LABEL[midi.phase]}</Badge>
              {midi.phase === "ready" && selectedOutput ? (
                <span className="text-sm text-muted-foreground">{selectedOutput.name}</span>
              ) : null}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="midi-output">MIDI output</Label>
              <Select
                items={midi.outputs.map((port) => ({ value: port.id, label: port.name }))}
                value={midi.outputId}
                disabled={midi.outputs.length === 0}
                onValueChange={(value) => {
                  if (value) midi.selectOutput(value);
                }}
              >
                <SelectTrigger
                  id="midi-output"
                  className="h-11 w-full min-w-0"
                  disabled={midi.outputs.length === 0}
                >
                  <SelectValue
                    placeholder={
                      midi.phase === "empty"
                        ? "No MIDI outputs found"
                        : midi.phase === "requesting"
                          ? "Looking for MIDI outputs…"
                          : midi.outputs.length > 0
                            ? "Choose an output"
                            : "No MIDI outputs yet"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {midi.outputs.map((port) => (
                    <SelectItem key={port.id} value={port.id}>
                      {port.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <ConnectionBody
              phase={midi.phase}
              error={midi.error}
              outputName={selectedOutput?.name ?? null}
              onConnect={beginConnect}
              onProbe={() => void midi.probe()}
              onDisconnect={midi.disconnect}
            />
            {connectFault ? (
              <p className="text-sm leading-6 text-destructive">{connectFault}</p>
            ) : null}
          </CardContent>
        </Card>
            </TabsPanel>

            <TabsPanel value="presets" data-preset-panel="">
        <PresetLibrary />
            </TabsPanel>

            <TabsPanel value="loops">
        <Card>
          <CardHeader>
            <CardTitle>Loops</CardTitle>
            <CardDescription>
              Marks show the last command from this page, not a state read from the unit.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant={groupMark === "engage" ? "default" : "outline"}
                className="h-11"
                aria-pressed={groupMark === "engage"}
                onClick={() => {
                  setGroupMark("engage");
                  markLoops("engage", LOOPS.map((loop) => loop.id));
                  transmit([allLoops(true)]);
                }}
              >
                Engage all
              </Button>
              <Button
                type="button"
                variant="outline"
                className={cn(
                  "h-11",
                  groupMark === "bypass" &&
                    "bg-foreground text-background hover:bg-foreground/90 hover:text-background",
                )}
                aria-pressed={groupMark === "bypass"}
                onClick={() => {
                  setGroupMark("bypass");
                  markLoops("bypass", LOOPS.map((loop) => loop.id));
                  transmit([allLoops(false)]);
                }}
              >
                Bypass all
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {PAIRS.map((pair) => (
                <section
                  key={pair}
                  className="flex flex-col gap-3 rounded-xl bg-muted/60 p-3 ring-1 ring-foreground/10"
                  aria-label={`Loop ${pair}`}
                >
                  <div className="flex items-baseline justify-between">
                    <h2 className="font-heading text-3xl leading-none">{pair}</h2>
                    <span className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                      TRS
                    </span>
                  </div>
                  {LOOPS.filter((loop) => loop.pair === pair).map((loop) => (
                    <LoopStrip
                      key={loop.id}
                      loop={loop}
                      mark={loopMarks[loop.id] ?? null}
                      onEngage={() => {
                        setGroupMark(null);
                        markLoops("engage", [loop.id]);
                        transmit([loopEngage(loop, true)]);
                      }}
                      onBypass={() => {
                        setGroupMark(null);
                        markLoops("bypass", [loop.id]);
                        transmit([loopEngage(loop, false)]);
                      }}
                      onToggle={() => {
                        setGroupMark(null);
                        markLoops("toggle", [loop.id]);
                        transmit([loopToggle(loop)]);
                      }}
                    />
                  ))}
                </section>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Messages</CardTitle>
            <CardDescription>Held means not transmitted.</CardDescription>
          </CardHeader>
          <CardContent>
            {sendError ? (
              <p className="mb-3 text-sm text-destructive" role="status">
                {sendError}
              </p>
            ) : null}
            {log.length === 0 ? (
              <p className="text-sm text-muted-foreground">No messages yet.</p>
            ) : (
              <ol className="flex max-h-72 flex-col gap-3 overflow-auto" aria-live="polite">
                {log.map((entry) => (
                  <li key={entry.id} className="font-mono text-xs leading-5 sm:text-sm">
                    <div className="mb-1 flex items-center gap-2 text-muted-foreground">
                      <span>{entry.time}</span>
                      <Badge variant={entry.sent ? "default" : "outline"}>
                        {entry.sent ? "Sent" : "Held"}
                      </Badge>
                    </div>
                    {entry.lines.map((line) => (
                      <div key={`${entry.id}-${line.bytes}-${line.summary}`}>
                        <span className="text-foreground">{line.bytes}</span>
                        <span className="text-muted-foreground"> · {line.summary}</span>
                      </div>
                    ))}
                    {entry.note ? (
                      <p className="text-muted-foreground">{entry.note}</p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
            </TabsPanel>

            <TabsPanel value="settings">
              <ControllerSettings />
            </TabsPanel>

            <TabsPanel value="app">
              <Card>
                <CardHeader>
                  <CardTitle>Appearance</CardTitle>
                  <CardDescription>
                    The skin applies to the whole desk and stays in this browser.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <SynthThemeBar />
                </CardContent>
              </Card>
            </TabsPanel>
          </Tabs>
        </PedalConnection>
      </main>
      {opening ? (
        <ConnectOverlay
          title={selectedOutput ? `Connecting to ${selectedOutput.name}` : "Connecting"}
          detail={connectCaption}
        />
      ) : null}
      </div>
    </div>
  );
}

function ConnectOverlay({ title, detail }: { title: string; detail: string }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    frame.current?.focus();
  }, []);
  return (
    <div
      ref={frame}
      tabIndex={-1}
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="absolute inset-0 z-50 flex items-center justify-center bg-background/85 p-6 backdrop-blur-sm outline-none"
    >
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <span className="size-8 animate-spin rounded-full border-2 border-foreground/20 border-t-foreground" />
        <h2 className="font-heading text-3xl">{title}</h2>
        <p className="text-sm leading-6 text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}

function ConnectionBody({
  phase,
  error,
  outputName,
  onConnect,
  onProbe,
  onDisconnect,
}: {
  phase: MidiPhase;
  error: string | null;
  outputName: string | null;
  onConnect: () => void;
  onProbe: () => void;
  onDisconnect: () => void;
}) {
  if (phase === "requesting") {
    return (
      <p className="text-sm leading-6" role="status">
        Looking for MIDI outputs…
      </p>
    );
  }

  if (phase === "unsupported") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-6">
          This browser does not expose Web MIDI. Open the page in Chrome, Edge, Opera, or
          Brave, then try again.
        </p>
        <Button type="button" variant="outline" className="h-11 sm:w-fit" onClick={onProbe}>
          Try again
        </Button>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-6 text-destructive">
          MIDI access failed{error ? `: ${error}` : "."}
        </p>
        <Button type="button" className="h-11 sm:w-fit" onClick={onProbe}>
          Try again
        </Button>
      </div>
    );
  }

  if (phase === "empty") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-6">
          No MIDI output ports are present. Plug in the ML10X or another interface, then
          check again.
        </p>
        <Button type="button" variant="outline" className="h-11 sm:w-fit" onClick={onProbe}>
          Check ports
        </Button>
      </div>
    );
  }

  if (phase === "listed") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-6">
          {outputName
            ? `Pick the ML10X above if needed, then Connect to ${outputName}.`
            : "Pick an output above, then Connect."}{" "}
          Nothing is sent until you connect. Connecting starts the pedal read and needs
          System Exclusive permission.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="h-11 sm:w-fit"
            disabled={!outputName}
            onClick={onConnect}
          >
            Connect
          </Button>
          <Button type="button" variant="outline" className="h-11 sm:w-fit" onClick={onProbe}>
            Refresh ports
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Button type="button" variant="outline" className="h-11 sm:w-fit" onClick={onDisconnect}>
      Disconnect
    </Button>
  );
}

function LoopStrip({
  loop,
  mark,
  onEngage,
  onBypass,
  onToggle,
}: {
  loop: LoopDef;
  mark: LoopMark | null;
  onEngage: () => void;
  onBypass: () => void;
  onToggle: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-card p-2 ring-1 ring-foreground/10">
      <div className="flex items-center gap-2">
        <span className="relative inline-flex h-7 w-3.5 shrink-0" aria-hidden>
          <span className="absolute inset-x-0 top-0 h-2.5 rounded-t-full border border-foreground/50" />
          <span className="absolute top-2.5 left-1/2 h-4 w-px -translate-x-1/2 bg-foreground/50" />
        </span>
        <span className="text-sm font-medium">{loop.contact}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={mark === "engage" ? "default" : "outline"}
          className="h-10"
          aria-pressed={mark === "engage"}
          onClick={onEngage}
        >
          Engage
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn(
            "h-10",
            mark === "bypass" &&
              "bg-foreground text-background hover:bg-foreground/90 hover:text-background",
          )}
          aria-pressed={mark === "bypass"}
          onClick={onBypass}
        >
          Bypass
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mark === "toggle" ? "secondary" : "outline"}
          className="col-span-2 h-10"
          aria-pressed={mark === "toggle"}
          onClick={onToggle}
        >
          Toggle
        </Button>
      </div>
      <p className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
        CC {loop.engageCc} · toggle {loop.toggleCc}
        {mark ? ` · ${mark}` : ""}
      </p>
    </div>
  );
}
