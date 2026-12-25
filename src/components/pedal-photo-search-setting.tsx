"use client";

import { useEffect, useSyncExternalStore } from "react";
import { HelpText } from "@/components/ui/help-text";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  PEDAL_PLAYGROUND_REPO,
  PEDAL_PLAYGROUND_SITE,
  getPedalPhotoSearchServerSnapshot,
  getPedalPhotoSearchSnapshot,
  hydratePedalPhotoSearch,
  setPedalPhotoSearch,
  subscribePedalPhotoSearch,
} from "@/lib/pedal-photo-search";

export function usePedalPhotoSearch() {
  useEffect(() => {
    hydratePedalPhotoSearch();
  }, []);
  return useSyncExternalStore(
    subscribePedalPhotoSearch,
    getPedalPhotoSearchSnapshot,
    getPedalPhotoSearchServerSnapshot,
  );
}

/** App settings › Pedal photos: turns the online Pedal Playground search on or off, and credits it. */
export function PedalPhotoSearchSetting() {
  const on = usePedalPhotoSearch();
  return (
    <div className="flex max-w-3xl flex-col gap-3 text-sm" data-pedal-photo-search-setting="">
      <Label className="font-normal">
        <Switch
          checked={on}
          data-pedal-photo-search=""
          onCheckedChange={(checked) => setPedalPhotoSearch(checked)}
        />
        Search pedal photos online
      </Label>
      <HelpText>
        When this is on, searching for a pedal under Controller settings downloads the{" "}
        <a className="underline underline-offset-2" href={PEDAL_PLAYGROUND_SITE} target="_blank" rel="noreferrer">
          Pedal Playground
        </a>{" "}
        catalog, and a photo you pick is copied into this desk. The catalog and its photos are collected by{" "}
        <a className="underline underline-offset-2" href={PEDAL_PLAYGROUND_REPO} target="_blank" rel="noreferrer">
          the Pedal Playground project and its contributors
        </a>
        . ML10X Desk is not part of Pedal Playground. When it is off, the catalog is not downloaded, and you can still
        add your own photo or a generic one. Photos you already picked stay.
      </HelpText>
    </div>
  );
}
