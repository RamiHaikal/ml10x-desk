"use client";

import { useRef, useState } from "react";
import { usePedal } from "@/components/pedal-connection";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { HelpText } from "@/components/ui/help-text";
import { Label } from "@/components/ui/label";
import { SectionHeading } from "@/components/ui/section-heading";
import { StatusLine, type StatusNote } from "@/components/status-line";
import { setRestoring } from "@/lib/unsaved";
import { getHiddenConnectionNames } from "@/lib/connection-names";
import { applyRestoredDesk } from "@/lib/restore-desk";
import {
  backupFileFromUnknown,
  backupFileJson,
  buildBackupFile,
  pedalBackupFromCapture,
  storedDeskFromUnknown,
  type DeskBackupFile,
  type DeskBackupSection,
} from "@/lib/desk-backup";
import { getSynthThemeSnapshot } from "@/lib/synth-theme";
import type { PedalTransferProgress, PedalTransferResult } from "@/lib/ml10x-session";
import "@/lib/desktop-bridge";

function slotLabel(bank: number, preset: number) {
  return `Bank ${bank + 1}, preset ${preset}`;
}

export function progressLabel(progress: PedalTransferProgress) {
  return `${slotLabel(progress.bank, progress.preset)} · ${progress.index} of ${progress.total}`;
}

export function failureLabel(result: Extract<PedalTransferResult, { ok: false }>, action: "read" | "write") {
  const where = result.bank !== undefined && result.preset !== undefined ? ` ${slotLabel(result.bank, result.preset)}.` : "";
  if (result.reason === "cancelled" && action === "read") return "Stopped. No backup was saved, and nothing on the pedal changed.";
  if (result.reason === "cancelled") return `Stopped.${where} Presets already written stay on the pedal.`;
  if (result.reason === "different") return "The pedal kept different controller settings. No presets were written.";
  if (result.reason === "unfinished") {
    return "The pedal did not finish receiving. Presets already written stay on the pedal.";
  }
  if (result.reason === "no-reply" && result.bank !== undefined) {
    return `The pedal did not ask for the next preset.${where} Presets already written stay on the pedal.`;
  }
  if (result.reason === "no-reply") return "The pedal did not confirm its controller settings. No presets were written.";
  if (result.reason === "unavailable") return "Connect the pedal before backing up or restoring it.";
  if (result.reason === "busy") return "The pedal is busy. Wait for the current read to finish.";
  if (result.reason === "name-rejected") return `The pedal kept a different name.${where}`;
  if (action === "read") return `The pedal did not send ${result.reason === "no-names" ? "that bank" : "that preset"}.${where}`;
  return `The pedal still has the previous preset.${where}`;
}

export async function readDeskSection(): Promise<DeskBackupSection> {
  const response = await fetch("/api/backup");
  if (!response.ok) throw new Error("Could not read the saved desk.");
  const stored = storedDeskFromUnknown(await response.json());
  if (!stored) throw new Error("Could not read the saved desk.");
  return {
    ...stored,
    preferences: {
      synthTheme: getSynthThemeSnapshot(),
      hiddenConnectorNames: [...getHiddenConnectionNames()],
    },
  };
}

function backupDate(createdAt: string) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? createdAt : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function backupFilename(createdAt: string) {
  const stamp = createdAt.slice(0, 19).replace(/[:T]/g, "-");
  return `ml10x-desk-backup-${stamp}.json`;
}

/** The pedal cannot be interrupted while it sends a backup. */
export const STOPPING: StatusNote = {
  tone: "info",
  text: "Stopping. The pedal finishes sending first, which can take about 20 seconds.",
};

/** Ask where to save before the dump. Windows will not show a dialog after that wait. */
export async function chooseBackupDestination(createdAt: string) {
  if (!window.ml10xDesk) return { kind: "download" as const };
  const filePath = await window.ml10xDesk.chooseBackupPath(backupFilename(createdAt));
  if (!filePath) return null;
  return { kind: "electron" as const, filePath };
}

export async function writeBackupFile(file: DeskBackupFile, destination: { kind: "download" } | { kind: "electron"; filePath: string }) {
  const contents = JSON.stringify(backupFileJson(file), null, 2);
  if (destination.kind === "electron") return window.ml10xDesk?.writeBackup(destination.filePath, contents) ?? false;
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = backupFilename(file.createdAt);
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function BackupRestore() {
  const pedal = usePedal();
  const fileInput = useRef<HTMLInputElement>(null);
  const pedalReady = pedal.phase === "done" && pedal.presetFocus?.phase === "done";
  const [includePedal, setIncludePedal] = useState(true);
  const [busy, setBusy] = useState<"save" | "restore" | null>(null);
  /** Stop only means something while the pedal is sending or receiving, and only once. */
  const [transfer, setTransfer] = useState<"running" | "stopping" | null>(null);
  const [note, setNote] = useState<StatusNote | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [midiLog, setMidiLog] = useState("");
  const [copyLabel, setCopyLabel] = useState("Copy");
  const [picked, setPicked] = useState<DeskBackupFile | null>(null);
  const [restorePedalSection, setRestorePedalSection] = useState(false);
  const [restoreDeskSection, setRestoreDeskSection] = useState(false);

  const setStatus = (text: string) => setNote(text ? { tone: "info", text } : null);
  const setFailure = (text: string) => setNote({ tone: "error", text });

  async function saveBackup() {
    const createdAt = new Date().toISOString();
    const destination = await chooseBackupDestination(createdAt);
    if (!destination) {
      setStatus("");
      return;
    }
    setBusy("save");
    setStatus(includePedal && pedalReady ? "Reading the pedal…" : "Saving the desk…");
    try {
      let pedalSection = null;
      if (includePedal && pedalReady) {
        setTransfer("running");
        const captured = await pedal
          .capturePedal((progress) => setStatus(`Reading ${progressLabel(progress)}`))
          .finally(() => setTransfer(null));
        if (!captured.ok) {
          setFailure(failureLabel(captured, "read"));
          return;
        }
        pedalSection = pedalBackupFromCapture(captured.pedal);
      }
      const desk = await readDeskSection();
      const saved = await writeBackupFile(
        buildBackupFile({ createdAt, pedal: pedalSection, desk }),
        destination,
      );
      if (!saved) {
        setFailure("The backup was not saved.");
        return;
      }
      setStatus(pedalSection ? "Backup saved. It includes the pedal and this desk." : "Backup saved. It includes this desk.");
    } catch {
      setFailure("Could not save the backup.");
    } finally {
      setBusy(null);
    }
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    try {
      const parsed = backupFileFromUnknown(JSON.parse(await file.text()));
      if (!parsed) {
        setPicked(null);
        setFailure("This file is not an ML10X Desk backup.");
        return;
      }
      setPicked(parsed);
      setRestorePedalSection(parsed.pedal !== null);
      setRestoreDeskSection(parsed.desk !== null);
      setStatus("");
    } catch {
      setPicked(null);
      setFailure("This file is not an ML10X Desk backup.");
    }
  }

  async function restore() {
    if (!picked) return;
    const writePedal = restorePedalSection && picked.pedal !== null;
    const writeDesk = restoreDeskSection && picked.desk !== null;
    if (!writePedal && !writeDesk) return;
    setBusy("restore");
    setRestoring(true);
    let started = false;
    try {
      if (writePedal && picked.pedal) {
        setStatus("Starting the pedal upload…");
        setMidiLog("");
        setTransfer("running");
        started = true;
        const written = await pedal
          .restorePedal(picked.pedal, (progress) => setStatus(`Writing ${progressLabel(progress)}`))
          .finally(() => setTransfer(null));
        if (written.log) setMidiLog(written.log);
        if (!written.ok) {
          setFailure(failureLabel(written, "write"));
          return;
        }
      }
      if (writeDesk && picked.desk) {
        setStatus("Restoring this desk…");
        started = true;
        const applied = await applyRestoredDesk(picked.desk);
        if (!applied) {
          setFailure(writePedal ? "The pedal was updated. This desk could not be restored." : "This desk could not be restored.");
          return;
        }
      }
      setStatus(writePedal ? "Restored. The pedal stays connected." : "Restored.");
    } catch {
      setFailure("Could not restore the backup.");
    } finally {
      // Once anything was written, start again from Choose a backup file.
      if (started) {
        setPicked(null);
        setRestorePedalSection(false);
        setRestoreDeskSection(false);
      }
      setRestoring(false);
      setBusy(null);
    }
  }

  const connectedUuid = pedal.memory.uuid;
  const differentUnit =
    picked?.pedal?.uuid && connectedUuid && picked.pedal.uuid !== connectedUuid ? picked.pedal.uuid : null;
  const stopButton = transfer ? (
    <Button
      type="button"
      variant="outline"
      disabled={transfer === "stopping"}
      onClick={() => {
        setTransfer("stopping");
        pedal.cancelPedalTransfer();
      }}
    >
      {transfer === "stopping" ? "Stopping…" : "Stop"}
    </Button>
  ) : null;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-2">
        <SectionHeading title="Save a backup" />
        <Label className="font-normal">
          <Checkbox
            checked={includePedal && pedalReady}
            disabled={!pedalReady || busy !== null}
            onCheckedChange={(checked) => setIncludePedal(checked)}
          />
          Include the pedal (all 4 banks, every preset, and controller settings)
        </Label>
        <HelpText>
          {pedalReady
            ? "The pedal shows Data dump backup and counts while it sends every preset. The file also keeps photos, stereo links, board layouts, earlier saves, the skin, and hidden jack names from this desk."
            : "Connect the pedal to include it. A backup saved now keeps this desk only."}
        </HelpText>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy !== null} onClick={() => void saveBackup()}>
            Save a backup
          </Button>
          {busy === "save" ? stopButton : null}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <SectionHeading title="Restore" />
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void chooseFile(file);
          }}
        />
        <div>
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
            Choose a backup file
          </Button>
        </div>
        {picked ? (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-muted-foreground">Saved {backupDate(picked.createdAt)}.</p>
            {picked.pedal ? (
              <Label className="font-normal">
                <Checkbox
                  checked={restorePedalSection}
                  disabled={!pedalReady || busy !== null}
                  onCheckedChange={(checked) => setRestorePedalSection(checked)}
                />
                {`Pedal · ${picked.pedal.presets.length} presets${picked.pedal.firmware ? ` · firmware ${picked.pedal.firmware}` : ""}`}
              </Label>
            ) : null}
            {picked.desk ? (
              <Label className="font-normal">
                <Checkbox
                  checked={restoreDeskSection}
                  disabled={busy !== null}
                  onCheckedChange={(checked) => setRestoreDeskSection(checked)}
                />
                This desk · photos, layouts, earlier saves, skin, hidden names
              </Label>
            ) : null}
            {differentUnit ? (
              <HelpText>
                {`This backup is from a different unit (${differentUnit}). The connected pedal is ${connectedUuid}.`}
              </HelpText>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                disabled={busy !== null || (!restorePedalSection && !restoreDeskSection) || (restorePedalSection && !pedalReady)}
                data-restore=""
                onClick={() => setConfirming(true)}
              >
                Restore…
              </Button>
              {busy === "restore" ? stopButton : null}
            </div>
          </div>
        ) : null}
      </div>
      <StatusLine note={transfer === "stopping" && busy === "save" ? STOPPING : note} />
      {picked ? (
        <ConfirmDialog
          open={confirming}
          tone="destructive"
          title={restorePedalSection && picked.pedal ? "Replace what is on the pedal?" : "Replace this desk’s saved data?"}
          action={restorePedalSection && picked.pedal ? "Replace and restore" : "Replace"}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void restore();
          }}
        >
          {restorePedalSection && picked.pedal
            ? `${picked.pedal.presets.length} presets and the controller settings on the pedal will be overwritten with the backup from ${backupDate(picked.createdAt)}. `
            : ""}
          {restoreDeskSection && picked.desk
            ? "The photos, board layouts, and earlier saves on this computer will be replaced. "
            : ""}
          This cannot be undone.
        </ConfirmDialog>
      ) : null}
      {midiLog ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <SectionHeading title="MIDI log" />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const text = midiLog;
                void (async () => {
                  const copied = window.ml10xDesk
                    ? await window.ml10xDesk.copyText(text)
                    : await navigator.clipboard.writeText(text).then(() => true, () => false);
                  setCopyLabel(copied ? "Copied" : "Could not copy");
                  window.setTimeout(() => setCopyLabel("Copy"), 1500);
                })();
              }}
            >
              {copyLabel}
            </Button>
          </div>
          <pre className="max-h-48 overflow-auto rounded-md border p-2 text-xs">{midiLog}</pre>
        </div>
      ) : null}
    </div>
  );
}
