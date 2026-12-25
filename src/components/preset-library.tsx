"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "cn";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFirstWriteGate } from "@/components/first-write-gate";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConnectionBoard } from "@/components/connection-board";
import { EarlierSaves } from "@/components/earlier-saves";
import { useDeviceMemory } from "@/hooks/use-device-memory";
import {
  PRESET_NAME_LIMIT,
  cleanPresetName,
  namedPresets,
  presetNameInput,
  presetNeedsAdvanced,
  replaceConnection,
  sameConnectionSet,
  withConnection,
  withoutConnection,
  type Connection,
  type PresetMemory,
  bypassToWrite,
  savedLoopBypass,
  settleBypass,
} from "@/lib/ml10x-memory";
import { boardLayoutEpoch, subscribeBoardLayouts } from "@/lib/board-layout-store";
import { archivePresetRevision } from "@/lib/preset-revision-store";
import {
  dropPresetDraft,
  getPresetDrafts,
  getPresetDraftsServer,
  keepPresetDraft,
  readPresetDraft,
  subscribePresetDrafts,
} from "@/lib/preset-drafts";
import { Badge } from "@/components/ui/badge";
import { StatusLine, type StatusNote } from "./status-line";
import { usePedal } from "./pedal-connection";
function presetLine(preset: PresetMemory) {
  const title = preset.name.trim() || `Preset ${preset.preset}`;
  // Known only once the preset has been read, so only the open preset shows it.
  const mode = !preset.hasBody || preset.advanced === null ? "" : preset.advanced ? "Advanced" : "Simple";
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
  const drafts = useSyncExternalStore(subscribePresetDrafts, getPresetDrafts, getPresetDraftsServer);
  const edited = new Set(
    drafts.filter((draft) => draft.uuid === (memory.uuid ?? "")).map((draft) => `${draft.bank}.${draft.preset}`),
  );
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
    const reveal = (block: ScrollLogicalPosition) => {
      option.scrollIntoView({ block });
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || active.dataset.presetOption !== "true") return;
      option.focus();
    };
    const list = option.closest("ul");
    if (!list) return;
    // A hidden tab loses the list's scroll position. Find the preset again each time the
    // list is shown, once it has its height: before that there is nothing to scroll within.
    let shown = list.clientHeight > 0;
    if (shown) reveal("nearest");
    const observer = new ResizeObserver(() => {
      const visible = list.clientHeight > 0;
      if (visible && !shown) reveal("center");
      shown = visible;
    });
    observer.observe(list);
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
                      {edited.has(`${preset.bank}.${preset.preset}`) ? (
                        <span
                          data-preset-edited=""
                          role="img"
                          aria-label="Not saved"
                          title="Not saved to the pedal"
                          className={cn("size-2 shrink-0 rounded-full", selected ? "bg-primary-foreground" : "bg-primary")}
                        />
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
  const [status, setStatus] = useState<StatusNote | null>(null);
  // An edit clears a routine line, but not a failed save.
  const clearStatus = () => setStatus((current) => (current?.keep ? current : null));
  const [saving, setSaving] = useState(false);
  /** The preset whose save is waiting for a yes to becoming advanced. */
  const [askAdvanced, setAskAdvanced] = useState<string | null>(null);
  const firstWrite = useFirstWriteGate();
  const [savedEpoch, setSavedEpoch] = useState(0);
  const [revisionRefresh, setRevisionRefresh] = useState(0);
  const restoredLayouts = useSyncExternalStore(subscribeBoardLayouts, boardLayoutEpoch, () => 0);
  const seenLayouts = useRef(restoredLayouts);
  useEffect(() => {
    if (restoredLayouts === seenLayouts.current) return;
    seenLayouts.current = restoredLayouts;
    setRevisionRefresh((tick) => tick + 1);
  }, [restoredLayouts]);
  const [revisionApply, setRevisionApply] = useState<{
    token: number;
    connections: Connection[];
    name: string;
    bypass?: number;
  } | null>(null);
  const [nameEdit, setNameEdit] = useState<{ token: number; name: string } | null>(null);
  const revisionToken = useRef(0);
  const openPreset = focus
    ? memory.presets.find((item) => item.bank === focus.bank && item.preset === focus.preset)
    : undefined;
  const loaded = openPreset?.connections ?? [];
  const loadedName = openPreset?.name ?? "";
  const bodyReady = openPreset?.hasBody === true;
  const uuid = memory.uuid ?? "";
  const slot = focus ? `${uuid}.${focus.bank}.${focus.preset}` : "";
  // An unsaved edit comes back once there is stored wiring to compare it with.
  const identity = bodyReady ? `${slot}.ready` : slot;
  const slotRef = useRef(slot);
  useEffect(() => {
    slotRef.current = slot;
  });
  const loadedKey = connectionKey(loaded);
  const [seenIdentity, setSeenIdentity] = useState(identity);
  const [baseKey, setBaseKey] = useState(loadedKey);
  const [draft, setDraft] = useState<Connection[]>(loaded);
  const [baseName, setBaseName] = useState(loadedName);
  const [draftName, setDraftName] = useState(loadedName);
  const loadedBypass = savedLoopBypass(openPreset);
  const [baseBypass, setBaseBypass] = useState(loadedBypass);
  const [draftBypass, setDraftBypass] = useState(loadedBypass);
  const bypassFollowsPedal = draftBypass === baseBypass;
  const wiresFollowPedal = connectionKey(draft) === baseKey;
  const nameFollowsPedal = draftName === baseName;
  if (
    seenIdentity !== identity ||
    baseKey !== loadedKey ||
    baseName !== loadedName ||
    baseBypass !== loadedBypass
  ) {
    const switched = seenIdentity !== identity;
    const kept =
      switched && focus && bodyReady ? readPresetDraft({ uuid, bank: focus.bank, preset: focus.preset }) : undefined;
    if (switched) {
      setSeenIdentity(identity);
      setStatus(null);
      setRevisionApply(null);
    }
    // The base is always the last stored version seen. Left behind after a Save, it
    // made an Undo back to the old wiring look untouched, and the saved one replaced it.
    setBaseKey(loadedKey);
    setBaseBypass(loadedBypass);
    setBaseName(loadedName);
    if (switched || wiresFollowPedal) setDraft(kept?.connections ?? loaded);
    if (switched || bypassFollowsPedal) setDraftBypass(kept?.bypass ?? loadedBypass);
    if (switched || nameFollowsPedal) setDraftName(kept?.name ?? loadedName);
  }

  const nameDirty = cleanPresetName(draftName) !== cleanPresetName(loadedName);
  // Simple presets keep bypass on each link, so the mask only applies once the save is advanced.
  const savesAdvanced = openPreset?.advanced === true || presetNeedsAdvanced(draft);
  const bypassDirty = savesAdvanced && draftBypass !== loadedBypass;
  const dirty = openPreset?.hasBody === true && (!sameConnections(draft, loaded) || nameDirty || bypassDirty);
  const focusBank = focus?.bank ?? null;
  const focusPreset = focus?.preset ?? null;
  useEffect(() => {
    if (!bodyReady || focusBank === null || focusPreset === null) return;
    const at = { uuid, bank: focusBank, preset: focusPreset };
    if (dirty) keepPresetDraft({ ...at, connections: draft, name: draftName, bypass: draftBypass });
    else dropPresetDraft(at);
  }, [bodyReady, uuid, focusBank, focusPreset, dirty, draft, draftName, draftBypass]);

  // Undo, Redo, and Earlier saves can bring back links from before the preset was advanced.
  const draftAdvanced = openPreset?.advanced === true || presetNeedsAdvanced(draft);
  if (draftAdvanced && draft.some((connection) => !connection.engaged)) {
    const settled = settleBypass(draft, draftBypass, true);
    setDraft(settled.connections);
    setDraftBypass(settled.bypass);
  }

  /** New wiring from an edit. Crossing between simple and advanced takes the loop bypass along. */
  function editWires(next: readonly Connection[]) {
    const settled = settleBypass(next, draftBypass, openPreset?.advanced === true || presetNeedsAdvanced(next));
    setDraft(settled.connections);
    setDraftBypass(settled.bypass);
    clearStatus();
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
  const turnsAdvanced = preset?.hasBody === true && preset.advanced === false && savesAdvanced;
  const mode = line?.mode ?? "";
  const openAt = focus;

  function saveOpenPreset() {
    const replaced = loaded.map((connection) => ({ ...connection }));
    const replacedName = cleanPresetName(loadedName);
    const bank = openAt.bank;
    const presetNumber = openAt.preset;
    setSaving(true);
    setStatus(null);
    const writtenName = cleanPresetName(draftName);
    void memoryRead.savePreset(bank, presetNumber, draft, writtenName, bypassToWrite(preset, draft, draftBypass)).then((result) => {
      setSaving(false);
      // Another preset may have been opened while this one was being written.
      const stillOpen = slotRef.current === slot;
      if (result === "saved" || result === "name-rejected" || result === "bypass-rejected") {
        setSavedEpoch((epoch) => epoch + 1);
        if (result === "saved" && !stillOpen) dropPresetDraft({ uuid, bank, preset: presetNumber });
        if (result === "saved" && stillOpen) {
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
      const failure =
        result === "saved"
          ? null
          : result === "unavailable"
            ? "Not saved. Connect the pedal and try again."
            : result === "bypass-rejected"
              ? "Saved the connections, but the pedal kept its previous bypass."
              : result === "name-rejected"
                ? "Saved the connections, but the pedal kept the previous name."
                : "Not saved. The pedal still has the previous connections.";
      if (!failure && !stillOpen) return;
      setStatus(
        failure
          ? { tone: "error", text: stillOpen ? failure : `Preset ${presetNumber}: ${failure}`, keep: true }
          : { tone: "info", text: "Saved to the pedal." },
      );
    });
  }

  /** Turning a preset advanced cannot be undone from the desk, so it is asked first. */
  function requestSave() {
    if (turnsAdvanced) setAskAdvanced(slot);
    else saveOpenPreset();
  }

  const showFocusDetail = focus.phase === "loading" || focus.phase === "error";
  return (
    <section className="flex h-full min-h-0 flex-col gap-4 overflow-hidden rounded-xl bg-muted/60 p-5 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
            Bank {focus.bank + 1} · Preset {focus.preset}
          </p>
          {preset?.hasBody ? (
            <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
            <div className="flex w-64 flex-col gap-1">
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
                  const typed = presetNameInput(event.target.value);
                  setDraftName(typed);
                  setNameEdit((current) => ({ token: (current?.token ?? 0) + 1, name: typed }));
                  clearStatus();
                }}
              />
            </div>
            {mode ? (
              <div data-preset-mode={mode} className="flex min-h-11 max-w-60 flex-col justify-center gap-1">
                <p className="flex items-center gap-1.5">
                  <Badge variant={mode === "Advanced" ? "default" : "outline"} className="h-6 px-2.5 text-sm">
                    {mode}
                  </Badge>
                  {turnsAdvanced ? (
                    <>
                      <ArrowRight className="size-4 text-muted-foreground" aria-label="changes to" />
                      <Badge className="h-6 px-2.5 text-sm">Advanced</Badge>
                    </>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {turnsAdvanced
                    ? "This wiring needs an advanced preset."
                    : mode === "Advanced"
                      ? "Splits and merges allowed."
                      : "One chain, no splits or merges."}
                </p>
              </div>
            ) : null}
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
              onClick={() => firstWrite.guard(requestSave)}
              disabled={!dirty || saving}
            >
              {saving ? "Saving…" : "Save to pedal"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              data-discard-preset=""
              title="Put back what the pedal has stored"
              disabled={!dirty || saving}
              onClick={() => {
                revisionToken.current += 1;
                setRevisionApply({ token: revisionToken.current, connections: loaded, name: loadedName, bypass: loadedBypass });
                setStatus(null);
              }}
            >
              Discard
            </Button>
            {preset?.hasBody ? (
              <EarlierSaves
                bank={focus.bank}
                preset={focus.preset}
                disabled={saving}
                refreshKey={revisionRefresh}
                onRestore={(revision) => {
                  revisionToken.current += 1;
                  setRevisionApply({ token: revisionToken.current, connections: revision.connections, name: revision.name });
                  setStatus(null);
                }}
              />
            ) : null}
          </div>
          {firstWrite.prompt}
          {askAdvanced === slot && turnsAdvanced && dirty && !saving ? (
            <div
              role="alertdialog"
              aria-labelledby="ask-advanced-title"
              data-ask-advanced=""
              className="flex max-w-md flex-col gap-3 rounded-md border border-primary/60 bg-card p-3 text-sm shadow-lg"
            >
              <p id="ask-advanced-title" className="font-medium">
                Change this preset to Advanced?
              </p>
              <p className="text-muted-foreground">
                This wiring has a split, a merge, or a second feed into an output, which a simple preset cannot hold.
                Advanced presets can only be edited in an editor, not on the pedal, and this desk cannot change one back
                to Simple.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => {
                    setAskAdvanced(null);
                    saveOpenPreset();
                  }}
                >
                  Save as Advanced
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAskAdvanced(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
          <StatusLine note={status} />
        </div>
      </div>
      {preset?.hasBody ? (
        <ConnectionBoard
          historyKey={slot}
          bank={focus.bank}
          preset={focus.preset}
          name={draftName}
          onName={(next) => {
            setDraftName(next);
            clearStatus();
          }}
          nameEdit={nameEdit}
          connections={draft}
          connectors={memory.connectors}
          inputSplit={memory.inputSplit === true}
          bypass={savesAdvanced ? draftBypass : null}
          bypassPanelOn={memory.loopBypassPersistent === true}
          onBypass={(mask) => {
            setDraftBypass(mask);
            clearStatus();
          }}
          liveBypass={memoryRead.liveBypass}
          onLiveBypass={(groups, bypassed) => {
            const sent = groups.every((group) => memoryRead.sendLoopBypass(group, bypassed));
            if (sent) clearStatus();
            else {
              setStatus({
                tone: "error",
                text: "Not switched. Check that the pedal is connected and has a MIDI channel.",
              });
            }
          }}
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
              if (draft.length >= limit) setStatus({ tone: "info", text: `This preset already has ${limit} connections.` });
              return false;
            }
            editWires(next);
            return true;
          }}
          onRemove={(index) => {
            editWires(withoutConnection(draft, index));
            return true;
          }}
          onReplace={(index, connection) => {
            const next = replaceConnection(draft, index, connection);
            if (next === draft) return false;
            editWires(next);
            return true;
          }}
          onRestore={(next) => {
            setDraft(next);
            clearStatus();
          }}
          onReplaceAll={(next) => {
            setDraft(next);
            clearStatus();
          }}
          onClear={() => {
            if (draft.length === 0) return false;
            editWires([]);
            return true;
          }}
        />
      ) : null}
    </section>
  );
}
