"use client";

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addPedalToConnector,
  getPedalServerSnapshot,
  getPedalSnapshot,
  hydratePedalLibrary,
  pedalLabel,
  pedalsOnConnector,
  removePedalFromConnector,
  savePedal,
  searchPedals,
  subscribePedals,
  type Pedal,
} from "@/lib/pedal-library";
import { GENERIC_PHOTOS, type GenericPhoto } from "@/lib/generic-photos";
import { loadPlaygroundCatalog } from "@/lib/pedal-playground";
import { PEDAL_PLAYGROUND_SITE } from "@/lib/pedal-photo-search";
import { usePedalPhotoSearch } from "@/components/pedal-photo-search-setting";

function usePedalLibrary() {
  const library = useSyncExternalStore(subscribePedals, getPedalSnapshot, getPedalServerSnapshot);
  useEffect(() => {
    void hydratePedalLibrary().then(() => keepRemotePhotosLocal());
  }, []);
  return library;
}

async function bitmapPhoto(source: Blob) {
  const bitmap = await createImageBitmap(source);
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale = Math.min(1, 280 / longest);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Could not read that photo.");
  }
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.82);
}

async function storedPedalPhoto(image: string) {
  if (image.startsWith("data:")) return image;
  const response = await fetch(image);
  if (!response.ok) throw new Error("Could not save that pedal photo.");
  return bitmapPhoto(await response.blob());
}

let photosLocal = false;

function keepRemotePhotosLocal() {
  if (photosLocal) return;
  photosLocal = true;
  const remote = getPedalSnapshot().pedals.filter((pedal) => pedal.image.startsWith("http"));
  void Promise.all(
    remote.map(async (pedal) => {
      try {
        const image = await storedPedalPhoto(pedal.image);
        savePedal({ ...pedal, image });
      } catch {
        // The name stays saved and the photo keeps its online address.
      }
    }),
  );
}

export function PedalFace({ connectorId }: { connectorId: number | null }) {
  const library = usePedalLibrary();
  const pedals = pedalsOnConnector(library, connectorId);
  if (pedals.length === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {pedals.map((pedal, index) => (
        <span key={`${pedal.id}-${index}`} className="flex items-center gap-1">
          {index > 0 ? (
            <span className="text-muted-foreground" aria-hidden="true">
              ›
            </span>
          ) : null}
          <img src={pedal.image} alt={pedalLabel(pedal)} className="h-12 w-auto max-w-24 shrink-0 object-contain" />
        </span>
      ))}
    </span>
  );
}

/** One-line button (thumbnails + names) that opens the assign panel. Sized for a table row. */
export function PedalPicker({
  connectorId,
  label,
}: {
  connectorId: number;
  /** Jack name for the button's accessible label. */
  label?: string;
}) {
  const library = usePedalLibrary();
  const assigned = pedalsOnConnector(library, connectorId);
  const listId = useId();
  const [assigning, setAssigning] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [genericsOpen, setGenericsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [brand, setBrand] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Pedal[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const searchOnline = usePedalPhotoSearch();
  const matches = searchOnline ? searchPedals(catalog ?? [], query) : [];

  function closeAssign() {
    setAssigning(false);
    setOpen(false);
    setGenericsOpen(false);
    setAdding(false);
    setQuery("");
    setBrand("");
    setName("");
    setError(null);
  }

  function chooseGeneric(photo: GenericPhoto) {
    savePedal({ id: photo.id, brand: "", name: photo.name, image: photo.image });
    addPedalToConnector(connectorId, photo.id);
    setGenericsOpen(false);
    setError(null);
  }

  function openSearch() {
    setOpen(true);
    setGenericsOpen(false);
    if (!searchOnline || catalog) return;
    setCatalogError(null);
    void loadPlaygroundCatalog()
      .then(setCatalog)
      .catch((caught) => {
        setCatalogError(caught instanceof Error ? caught.message : "Pedal Playground did not answer.");
      });
  }

  async function choose(pedal: Pedal) {
    setSaving(true);
    setError(null);
    try {
      const image = await storedPedalPhoto(pedal.image);
      savePedal({ ...pedal, image });
      addPedalToConnector(connectorId, pedal.id);
      setQuery("");
      setAdding(false);
      setOpen(false);
    } catch (caught) {
      savePedal(pedal);
      addPedalToConnector(connectorId, pedal.id);
      setQuery("");
      setAdding(false);
      setOpen(false);
      setError(caught instanceof Error ? caught.message : "Could not save that pedal photo.");
    } finally {
      setSaving(false);
    }
  }

  function startAdd() {
    setName(query.trim());
    setBrand("");
    setAdding(true);
    setOpen(false);
    setError(null);
  }

  async function addFromFile(file: File | undefined) {
    const pedalName = name.trim();
    if (!pedalName || !file) return;
    try {
      const image = await bitmapPhoto(file);
      const pedal = { id: crypto.randomUUID(), brand: brand.trim(), name: pedalName, image };
      savePedal(pedal);
      addPedalToConnector(connectorId, pedal.id);
      setQuery("");
      setAdding(false);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not read that photo.");
    }
  }

  if (!assigning) {
    const names = assigned.map(pedalLabel).join(" › ");
    return (
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-muted"
        aria-label={assigned.length > 0 ? `Change pedal on ${label ?? "this jack"}: ${names}` : `Assign a pedal to ${label ?? "this jack"}`}
        data-pedal-picker={connectorId}
        onClick={() => {
          setAssigning(true);
          setError(null);
        }}
      >
        {assigned.length > 0 ? (
          <>
            <span className="flex shrink-0 items-center gap-0.5">
              {assigned.slice(0, 3).map((pedal, index) => (
                <img key={`${pedal.id}-${index}`} src={pedal.image} alt="" className="h-8 w-auto max-w-10 object-contain" />
              ))}
            </span>
            <span className="truncate">{names}</span>
          </>
        ) : (
          <span className="text-muted-foreground">+ Pedal</span>
        )}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-md bg-background px-2 py-2 ring-1 ring-foreground/10">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Assign a pedal photo</p>
        <Button type="button" variant="ghost" size="sm" onClick={closeAssign}>
          Done
        </Button>
      </div>

      {assigned.map((pedal, index) => (
        <div key={`${pedal.id}-${index}`} className="flex items-center gap-2">
          <img src={pedal.image} alt="" className="h-12 w-auto max-w-full object-contain" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{pedalLabel(pedal)}</p>
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => removePedalFromConnector(connectorId, index)}
            >
              Remove
            </button>
          </div>
        </div>
      ))}

      <div className="relative">
        <Input
          value={query}
          placeholder={
            searchOnline
              ? assigned.length > 0
                ? "Add another pedal"
                : "Search Pedal Playground"
              : "Pedal name"
          }
          aria-label="Search pedals"
          aria-expanded={open}
          aria-controls={listId}
          role="combobox"
          autoFocus
          onChange={(event) => {
            setQuery(event.target.value);
            setAdding(false);
            openSearch();
          }}
          onFocus={openSearch}
          onBlur={() => setOpen(false)}
        />
        {open ? (
          <ul
            id={listId}
            role="listbox"
            className="absolute z-10 mt-1 flex max-h-64 w-full flex-col overflow-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
          >
            {!searchOnline ? (
              <li className="px-2 py-1.5 text-xs text-muted-foreground" data-photo-search-off="">
                Online photo search is off. Turn it on in App settings › Pedal photos.
              </li>
            ) : null}
            {searchOnline && catalogError ? <li className="px-2 py-1.5 text-sm text-destructive">{catalogError}</li> : null}
            {searchOnline && !catalog && !catalogError ? (
              <li className="px-2 py-1.5 text-sm text-muted-foreground">Loading Pedal Playground…</li>
            ) : null}
            {catalog && query.trim().length < 2 ? (
              <li className="px-2 py-1.5 text-sm text-muted-foreground">Type a brand or pedal name.</li>
            ) : null}
            {catalog && query.trim().length >= 2 && matches.length === 0 ? (
              <li className="px-2 py-1.5 text-sm text-muted-foreground">No pedal with that name.</li>
            ) : null}
            {matches.map((pedal) => (
              <li key={pedal.id}>
                <button
                  type="button"
                  role="option"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(pedal)}
                >
                  <img src={pedal.image} alt="" className="h-8 w-auto max-w-12 object-contain" />
                  <span className="truncate">{pedalLabel(pedal)}</span>
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                onMouseDown={(event) => event.preventDefault()}
                onClick={startAdd}
              >
                {query.trim() ? `Add “${query.trim()}”` : "Add a pedal"}
              </button>
            </li>
            {searchOnline && catalog ? (
              <li className="px-2 pt-1 pb-0.5 text-[10px] text-muted-foreground" data-photo-credit="">
                Photos from{" "}
                <a
                  className="underline underline-offset-2"
                  href={PEDAL_PLAYGROUND_SITE}
                  target="_blank"
                  rel="noreferrer"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  Pedal Playground
                </a>{" "}
                and its contributors
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>

      {adding ? (
        <div className="flex flex-col gap-2">
          <Input
            value={name}
            aria-label="Pedal name"
            placeholder="Pedal name"
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            value={brand}
            aria-label="Pedal brand"
            placeholder="Brand"
            onChange={(event) => setBrand(event.target.value)}
          />
          <Input
            type="file"
            accept="image/*"
            aria-label="Pedal photo"
            disabled={!name.trim()}
            onChange={(event) => void addFromFile(event.target.files?.[0])}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <button
          type="button"
          className="w-fit text-xs text-muted-foreground underline-offset-2 hover:underline"
          aria-expanded={genericsOpen}
          onClick={() => {
            setGenericsOpen((current) => !current);
            setOpen(false);
            setAdding(false);
          }}
        >
          Generic photo
        </button>
        {genericsOpen ? (
          <ul className="flex flex-col gap-1">
            {GENERIC_PHOTOS.map((photo) => (
              <li key={photo.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-muted"
                  onClick={() => chooseGeneric(photo)}
                >
                  <img src={photo.image} alt="" className="h-10 w-10 shrink-0 object-contain" />
                  <span>{photo.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {saving ? <p className="text-xs text-muted-foreground">Saving the photo.</p> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
