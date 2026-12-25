"use client";

import { useState, useSyncExternalStore } from "react";
import { usePedal } from "@/components/pedal-connection";
import {
  chooseBackupDestination,
  failureLabel,
  progressLabel,
  readDeskSection,
  STOPPING,
  writeBackupFile,
} from "@/components/backup-restore";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { HelpText } from "@/components/ui/help-text";
import { Label } from "@/components/ui/label";
import { SectionHeading } from "@/components/ui/section-heading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusLine, type StatusNote } from "@/components/status-line";
import { buildBackupFile, pedalBackupFromCapture, type DeskBackupFile } from "@/lib/desk-backup";
import {
  differingSlots,
  identityMove,
  isIdentity,
  jackLabel,
  LOOP_GROUPS,
  LOOP_LETTERS,
  loopIndex,
  moveBackup,
  movedPresetAgrees,
  presetsTouched,
  ringOf,
  tipOf,
  validMove,
  withMonoMove,
  withStereoMove,
} from "@/lib/loop-migration";
import { connectorIdForGroup } from "@/lib/ml10x-memory";
import { pedalLabel, pedalsOnConnector } from "@/lib/pedal-library";
import { getPresetDrafts, getPresetDraftsServer, subscribePresetDrafts } from "@/lib/preset-drafts";
import { applyRestoredDesk } from "@/lib/restore-desk";
import { setRestoring, unsavedEntries } from "@/lib/unsaved";

type Row =
  | { kind: "mono"; group: number; label: string; empty: boolean }
  | { kind: "stereo"; tip: number; label: string; empty: boolean };

function slotLabel(bank: number, preset: number) {
  return `Bank ${bank + 1}, preset ${preset}`;
}

/** What sits on a jack before the move: its pedal photos, else its name on the pedal. */
function jackContents(file: DeskBackupFile, group: number) {
  const id = connectorIdForGroup(group);
  const pedals = file.desk ? pedalsOnConnector(file.desk.library, id).map(pedalLabel).filter(Boolean) : [];
  if (pedals.length > 0) return { label: pedals.join(" → "), empty: false };
  const name = file.pedal?.connectors.find((connector) => connector.id === id)?.name.trim() ?? "";
  return name ? { label: name, empty: false } : { label: "Empty", empty: true };
}

function stereoTips(file: DeskBackupFile) {
  return (file.desk?.library.links ?? []).filter((link) => link.left <= 9).map((link) => tipOf(link.left / 2));
}

function rowsFor(file: DeskBackupFile): Row[] {
  const tips = stereoTips(file);
  const rows: Row[] = [];
  for (let loop = 0; loop < 5; loop += 1) {
    const tip = tipOf(loop);
    const ring = ringOf(loop);
    if (tips.includes(tip)) {
      rows.push({ kind: "stereo", tip, ...jackContents(file, tip) });
    } else {
      rows.push({ kind: "mono", group: tip, ...jackContents(file, tip) });
      rows.push({ kind: "mono", group: ring, ...jackContents(file, ring) });
    }
  }
  return rows;
}

export function MovePedals() {
  const pedal = usePedal();
  const pedalReady = pedal.phase === "done" && pedal.presetFocus?.phase === "done";
  const drafts = useSyncExternalStore(subscribePresetDrafts, getPresetDrafts, getPresetDraftsServer);
  const [source, setSource] = useState<DeskBackupFile | null>(null);
  const [move, setMove] = useState<number[]>(identityMove);
  const [busy, setBusy] = useState<"read" | "write" | null>(null);
  const [transfer, setTransfer] = useState<"running" | "stopping" | null>(null);
  const [note, setNote] = useState<StatusNote | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [moveScreenNames, setMoveScreenNames] = useState(false);

  const setStatus = (text: string) => setNote(text ? { tone: "info", text } : null);
  const setFailure = (text: string) => setNote({ tone: "error", text });

  const unsaved = unsavedEntries();
  const blocked = !pedalReady
    ? "Connect the pedal first."
    : drafts.length > 0
      ? `Save or discard the unsaved preset edits first (${drafts.length}).`
      : unsaved.length > 0
        ? `Save or discard ${unsaved.map((entry) => entry.label).join(" and ")} first.`
        : null;

  async function readSource() {
    const createdAt = new Date().toISOString();
    const destination = await chooseBackupDestination(createdAt);
    if (!destination) return;
    setBusy("read");
    setSource(null);
    setStatus("Reading the pedal…");
    try {
      setTransfer("running");
      const captured = await pedal
        .capturePedal((progress) => setStatus(`Reading ${progressLabel(progress)}`))
        .finally(() => setTransfer(null));
      if (!captured.ok) {
        setFailure(failureLabel(captured, "read"));
        return;
      }
      const file = buildBackupFile({ createdAt, pedal: pedalBackupFromCapture(captured.pedal), desk: await readDeskSection() });
      if (!file.pedal || file.pedal.presets.some((preset) => preset.matrix?.length !== 16)) {
        setFailure("The pedal did not send every preset in full. Nothing was changed.");
        return;
      }
      if (!(await writeBackupFile(file, destination))) {
        setFailure("The backup was not saved, so the move cannot start.");
        return;
      }
      setSource(file);
      setMove(identityMove());
      setStatus(`Backup saved with ${file.pedal.presets.length} presets. Pick where each pedal is now.`);
    } catch {
      setFailure("Could not read the pedal.");
    } finally {
      setBusy(null);
    }
  }

  async function write() {
    if (!source?.pedal || !source.desk) return;
    const moved = moveBackup(source, move, { screenNames: moveScreenNames });
    if (!moved.pedal || !moved.desk) return;
    const disagree = source.pedal.presets.find(
      (preset, index) => !movedPresetAgrees(preset, moved.pedal!.presets[index], move),
    );
    if (disagree) {
      setFailure(`${slotLabel(disagree.bank, disagree.preset)} did not move cleanly. Nothing was written.`);
      return;
    }
    setBusy("write");
    setRestoring(true);
    let started = false;
    try {
      setStatus("Starting the pedal upload…");
      setTransfer("running");
      started = true;
      const written = await pedal
        .restorePedal(moved.pedal, (progress) => setStatus(`Writing ${progressLabel(progress)}`))
        .finally(() => setTransfer(null));
      if (!written.ok) {
        setFailure(`${failureLabel(written, "write")} Restore the backup to put the old layout back.`);
        return;
      }
      setStatus("Moving photos, layouts, and earlier saves…");
      if (!(await applyRestoredDesk(moved.desk))) {
        setFailure("The pedal was updated, but this desk could not be. Restore the backup to put everything back.");
        return;
      }
      setStatus("Reading the pedal back…");
      setTransfer("running");
      const check = await pedal
        .capturePedal((progress) => setStatus(`Checking ${progressLabel(progress)}`))
        .finally(() => setTransfer(null));
      if (!check.ok) {
        setNote({ tone: "info", text: "Moved. The read-back did not finish, so the presets were not checked." });
      } else {
        const different = differingSlots(moved.pedal.presets, check.pedal.presets);
        if (different.length === 0) {
          setStatus(`Moved. All ${moved.pedal.presets.length} presets read back as written.`);
        } else {
          const listed = different.slice(0, 5).map((preset) => slotLabel(preset.bank, preset.preset)).join("; ");
          setFailure(`${different.length} presets read back differently: ${listed}${different.length > 5 ? "…" : ""}`);
        }
      }
    } catch {
      setFailure("Could not move the pedals. Restore the backup to put the old layout back.");
    } finally {
      // Once the upload started, the read in step 1 no longer matches the pedal: back to step 1.
      if (started) {
        setSource(null);
        setMove(identityMove());
        setMoveScreenNames(false);
      }
      setRestoring(false);
      setBusy(null);
    }
  }

  const tips = source ? stereoTips(source) : [];
  const rows = source ? rowsFor(source) : [];
  const ready = source !== null && validMove(move, tips) && !isIdentity(move);
  const touched = source?.pedal ? presetsTouched(source.pedal.presets, move) : 0;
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

  const jackItems = LOOP_GROUPS.map((group) => ({ value: String(group), label: jackLabel(group) }));
  const loopItems = LOOP_LETTERS.map((letter, loop) => ({ value: String(loop), label: `Loop ${letter} (stereo)` }));

  return (
    <div className="flex max-w-3xl flex-col gap-4" data-move-pedals="">
      <p className="text-sm text-muted-foreground">
        For when the pedals on the board moved to other loops. Every preset on all 4 banks keeps the same pedals
        in the same order. Names, spillover, photos, stereo links, board layouts, and earlier saves move with the pedals. Screen names stay on their jack unless you choose otherwise.
      </p>
      <div className="flex flex-col gap-2">
        <SectionHeading title="1. Read the pedal and save a backup" />
        <HelpText>
          The move starts from this read, and the backup is the way back. Restore it under Backup and restore to undo.
        </HelpText>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy !== null || blocked !== null} onClick={() => void readSource()}>
            Read and back up
          </Button>
          {busy !== null ? stopButton : null}
        </div>
        {blocked && busy === null ? <HelpText>{blocked}</HelpText> : null}
      </div>
      {source && busy !== "write" ? (
        <div className="flex flex-col gap-2">
          <SectionHeading title="2. Where is each pedal now?" />
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 font-normal">Pedal</th>
                <th className="py-1 font-normal">Was on</th>
                <th className="py-1 font-normal">Now on</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const from = row.kind === "stereo" ? row.tip : row.group;
                const target = move[from];
                const changed = target !== from;
                const wasLabel = row.kind === "stereo" ? `Loop ${LOOP_LETTERS[loopIndex(row.tip)]} (stereo)` : jackLabel(row.group);
                return (
                  <tr key={from} data-move-row={from} className={changed ? "font-medium" : undefined}>
                    <td className={`py-1 pr-2 ${row.empty ? "text-muted-foreground" : ""}`}>{row.label}</td>
                    <td className="py-1 pr-2 text-muted-foreground">{wasLabel}</td>
                    <td className="py-1">
                      <Select
                        items={row.kind === "stereo" ? loopItems : jackItems}
                        value={String(row.kind === "stereo" ? loopIndex(target) : target)}
                        disabled={busy !== null}
                        onValueChange={(next) => {
                          if (next === null) return;
                          const updated =
                            row.kind === "stereo"
                              ? withStereoMove(move, row.tip, Number(next))
                              : withMonoMove(move, row.group, Number(next), tips);
                          if (updated) setMove(updated);
                        }}
                      >
                        <SelectTrigger className="w-44" aria-label={`Where ${row.label} is now`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(row.kind === "stereo" ? loopItems : jackItems).map((item) => (
                            <SelectItem
                              key={item.value}
                              value={item.value}
                              disabled={row.kind === "mono" && withMonoMove(move, row.group, Number(item.value), tips) === null}
                            >
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <HelpText>
            Picking a jack that is taken swaps the two. A mono pedal cannot go on a jack a stereo pedal uses; move the
            stereo pedal first.
          </HelpText>
          <Label className="font-normal">
            <Checkbox
              checked={moveScreenNames}
              disabled={busy !== null}
              onCheckedChange={(checked) => setMoveScreenNames(checked)}
            />
            Move screen names with the pedals
          </Label>
          <HelpText>
            Off, each jack keeps its 2-character screen name (such as A+ for A tip), which the pedal shows for the loops a
            preset turns on. Turn it on if your screen names are pedal abbreviations.
          </HelpText>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="destructive" disabled={busy !== null || !ready} onClick={() => setConfirming(true)}>
              Move pedals…
            </Button>
            <Button type="button" variant="outline" disabled={busy !== null || isIdentity(move)} onClick={() => setMove(identityMove())}>
              Reset
            </Button>
            {ready ? (
              <span className="text-xs text-muted-foreground">{`${touched} of ${source.pedal?.presets.length ?? 0} presets use a loop that moves.`}</span>
            ) : null}
          </div>
        </div>
      ) : null}
      <StatusLine note={transfer === "stopping" && busy === "read" ? STOPPING : note} />
      <ConfirmDialog
        open={confirming}
        tone="destructive"
        title="Rewrite every preset for the new layout?"
        action="Move pedals"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void write();
        }}
      >
        {`All ${source?.pedal?.presets.length ?? 0} presets and the jack names on the pedal will be rewritten, and the photos, layouts, and earlier saves on this computer will move with the pedals. Then the desk reads the pedal back to check. The backup you just saved puts the old layout back.`}
      </ConfirmDialog>
    </div>
  );
}
