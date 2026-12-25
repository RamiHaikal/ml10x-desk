"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { BackupRestore } from "@/components/backup-restore";
import { MovePedals } from "@/components/move-pedals";
import { SynthThemeBar } from "@/components/synth-theme-bar";
import { AboutDesk } from "@/components/about-desk";
import { PedalPhotoSearchSetting } from "@/components/pedal-photo-search-setting";
import { OPEN_SECTION_EVENT, sectionFromEvent } from "@/lib/first-write";
import type { MemoryPhase } from "@/hooks/use-device-memory";
import { useWebMidi, type MidiPhase } from "@/hooks/use-web-midi";
import { ensureBoardLayouts } from "@/lib/board-layout-store";
import { CloseGuard } from "@/components/close-guard";

const CONNECT_LIMIT_MS = 45_000;
const CONNECT_STALLED =
  "Connect did not finish. Unplug the ML10X's USB cable for a few seconds, plug it back in, and connect again.";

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
  const [section, setSection] = useState("connect");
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

  // "Back up first" on the first Save asks for App settings.
  useEffect(() => {
    const open = (event: Event) => {
      const wanted = sectionFromEvent(event);
      if (wanted) setSection(wanted);
    };
    window.addEventListener(OPEN_SECTION_EVENT, open);
    return () => window.removeEventListener(OPEN_SECTION_EVENT, open);
  }, []);

  const selectedOutput = midi.outputs.find((port) => port.id === midi.outputId);
  const [hadConnection, setHadConnection] = useState(false);

  const connected = midi.phase === "ready";

  useEffect(() => {
    if (!opening || !session.presetReady || section !== "presets") return;
    // Poll on a timer as well as the next frame: a hidden tab or window
    // never runs requestAnimationFrame, and Connect would wait for ever.
    let frame = 0;
    let timer = 0;
    let cancelled = false;
    const look = () => {
      if (cancelled) return;
      const board = document.querySelector("[data-connection-board]");
      if (board && !board.closest("[hidden]")) {
        cancelled = true;
        setOpening(false);
        return;
      }
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      frame = requestAnimationFrame(look);
      timer = window.setTimeout(look, 100);
    };
    look();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [opening, session.presetReady, section]);

  // Connect must not cover the desk forever. The read alone is capped at 30 s.
  const watch = useRef<Record<string, unknown>>({});
  useEffect(() => {
    watch.current = { session, liveAttempt, attempt, section };
  });
  useEffect(() => {
    if (!opening) return;
    const timer = window.setTimeout(() => {
      const board = document.querySelector("[data-connection-board]");
      console.warn("ml10x-desk: Connect did not finish", {
        ...watch.current,
        board: Boolean(board),
        boardHidden: Boolean(board?.closest("[hidden]")),
      });
      setConnectFault(CONNECT_STALLED);
      setOpening(false);
    }, CONNECT_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [opening]);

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
  // A failed Connect is not a connection: close it, so Connect is there to press again.
  const { disconnect } = midi;
  useEffect(() => {
    if (connectFault && connected && !opening) disconnect();
  }, [connectFault, connected, opening, disconnect]);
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
          <CloseGuard />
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

            <TabsPanel value="settings">
              <ControllerSettings />
            </TabsPanel>

            <TabsPanel value="app" className="flex flex-col gap-4">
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
              <Card>
                <CardHeader>
                  <CardTitle>Pedal photos</CardTitle>
                  <CardDescription>Where the photos on the jack table can come from.</CardDescription>
                </CardHeader>
                <CardContent>
                  <PedalPhotoSearchSetting />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Backup and restore</CardTitle>
                  <CardDescription>
                    A file from this desk. It can hold the pedal, the saved desk, or both.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <BackupRestore />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Move pedals to other loops</CardTitle>
                  <CardDescription>
                    Rewires every preset after the pedals on the board change loops.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <MovePedals />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>About</CardTitle>
                  <CardDescription>Version, what this desk is, and where it keeps your files.</CardDescription>
                </CardHeader>
                <CardContent>
                  <AboutDesk />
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
      className="absolute inset-0 z-dialog flex items-center justify-center bg-background/85 p-6 backdrop-blur-sm outline-none"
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
