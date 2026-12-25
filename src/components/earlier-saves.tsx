"use client";

import { useEffect, useRef, useState } from "react";
import { StatusLine } from "@/components/status-line";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/list-row";
import { loadPresetRevisions } from "@/lib/preset-revision-store";
import type { PresetRevision } from "@/lib/preset-revision";

function revisionWhen(savedAt: number) {
  return new Date(savedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function revisionWires(count: number) {
  if (count === 0) return "No connections";
  if (count === 1) return "1 connection";
  return `${count} connections`;
}

export function EarlierSaves({
  bank,
  preset,
  disabled,
  refreshKey,
  onRestore,
}: {
  bank: number;
  preset: number;
  disabled: boolean;
  refreshKey: number;
  onRestore: (revision: PresetRevision) => void;
}) {
  const [open, setOpen] = useState(false);
  const [revisions, setRevisions] = useState<PresetRevision[] | null>(null);
  const [failed, setFailed] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [bank, preset]);

  useEffect(() => {
    let cancel = false;
    setRevisions(null);
    setFailed(false);
    void loadPresetRevisions(bank, preset).then((rows) => {
      if (cancel) return;
      if (!rows) {
        setFailed(true);
        setRevisions([]);
        return;
      }
      setRevisions(rows);
    });
    return () => {
      cancel = true;
    };
  }, [bank, preset, refreshKey]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!panelRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const loaded = revisions !== null;

  return (
    <div className="relative" ref={panelRef}>
      <Button
        type="button"
        variant="outline"
        data-earlier-saves=""
        aria-expanded={open}
        aria-controls="earlier-saves-list"
        onClick={() => setOpen((current) => !current)}
      >
        Earlier saves
      </Button>
      {open ? (
        <div
          id="earlier-saves-list"
          className="absolute top-full right-0 z-sticky mt-2 w-72 rounded-lg bg-popover p-2 shadow-lg ring-1 ring-foreground/10"
        >
          {!loaded ? <p className="px-2 py-1.5 text-sm text-muted-foreground">Loading earlier saves…</p> : null}
          {loaded && failed ? (
            <div className="px-2 py-1.5"><StatusLine note={{ tone: "error", text: "Earlier saves could not be loaded." }} /></div>
          ) : null}
          {loaded && !failed && revisions.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">No earlier saves for this preset.</p>
          ) : null}
          {loaded && !failed && revisions.length > 0 ? (
            <ul className="max-h-64 overflow-y-auto">
              {revisions.map((revision) => (
                <li key={revision.id}>
                  <ListRow
                    className="flex-col items-stretch gap-0"
                    data-earlier-save=""
                    data-revision-id={revision.id}
                    disabled={disabled}
                    onClick={() => {
                      onRestore({
                        ...revision,
                        connections: revision.connections.map((connection) => ({ ...connection })),
                      });
                      setOpen(false);
                    }}
                  >
                    <span className="truncate">{revision.name || "Unnamed"}</span>
                    <span className="text-xs text-muted-foreground">
                      {revisionWhen(revision.savedAt)} · {revisionWires(revision.connections.length)}
                    </span>
                  </ListRow>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
