"use client";

import { useEffect, useId, useSyncExternalStore } from "react";
import { cn } from "cn";
import { HelpText } from "@/components/ui/help-text";
import { Label } from "@/components/ui/label";
import {
  SYNTH_THEMES,
  applySynthTheme,
  getSynthThemeServerSnapshot,
  getSynthThemeSnapshot,
  hydrateSynthTheme,
  subscribeSynthTheme,
  synthThemeById,
} from "@/lib/synth-theme";

export function SynthThemeBar() {
  const labelId = useId();
  useEffect(() => {
    hydrateSynthTheme();
  }, []);
  const current = useSyncExternalStore(
    subscribeSynthTheme,
    getSynthThemeSnapshot,
    getSynthThemeServerSnapshot,
  );
  const active = synthThemeById(current);

  return (
    <div data-style-bar="" className="flex max-w-3xl flex-col gap-2">
      <Label id={labelId}>Style</Label>
      <div
        data-style-options=""
        className="flex flex-wrap items-center gap-2"
        role="radiogroup"
        aria-labelledby={labelId}
      >
        {SYNTH_THEMES.map((theme) => {
          const selected = theme.id === current;
          return (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-synth-option={theme.id}
              title={`${theme.inspiredBy}. ${theme.blurb}`}
              onClick={() => applySynthTheme(theme.id)}
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-md border px-2.5 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-foreground hover:bg-muted",
              )}
            >
              <span data-style-swatch="" className="flex overflow-hidden rounded-sm ring-1 ring-black/25" aria-hidden>
                {theme.swatches.map((color) => (
                  <span key={color} className="h-3.5 w-2.5" style={{ backgroundColor: color }} />
                ))}
              </span>
              {theme.name}
            </button>
          );
        })}
      </div>
      <HelpText data-synth-blurb="">
        <span className="text-foreground">{active.name}</span>
        {` · ${active.inspiredBy}. ${active.blurb}`}
      </HelpText>
    </div>
  );
}
