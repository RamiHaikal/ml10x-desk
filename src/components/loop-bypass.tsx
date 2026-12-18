"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { connectorName, type Connection, type ConnectorMemory } from "@/lib/ml10x-memory";
import { bypassFeedsBack } from "@/lib/randomize-connections";

const LOOPS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

/**
 * Bypass for the loops on one card. The switch is on when the loop is on. It is
 * part of the preset draft and waits for Save. The buttons act on the pedal at once. The pedal never reports
 * its live state, so the buttons do not claim to show it.
 */
export function LoopBypass({
  loops,
  connections,
  connectors,
  bypass,
  inputSplit,
  panelOn,
  disabled,
  onBypass,
  onLive,
}: {
  loops: readonly number[];
  connections: readonly Connection[];
  connectors: ConnectorMemory[];
  /** Loops saved as bypassed, one bit per jack. Null when the preset is simple. */
  bypass: number | null;
  inputSplit: boolean;
  /** The pedal's Loop bypass panel setting. On, it ignores what presets have saved. */
  panelOn: boolean;
  disabled: boolean;
  onBypass: (group: number, bypassed: boolean) => void;
  onLive: (group: number, bypassed: boolean) => boolean;
}) {
  const [sent, setSent] = useState<string | null>(null);
  const saved = LOOPS.filter((group) => ((bypass ?? 0) & (1 << group)) !== 0);
  const risky = loops.some((group) =>
    bypassFeedsBack(connections, [...new Set([...saved, group])], inputSplit),
  );
  return (
    <section data-loop-bypass="" aria-label="Bypass" className="shrink-0 border-b border-foreground/10 px-3 py-2">
      <ul className="flex flex-col gap-2">
        {loops.map((group) => {
          const name = connectorName(connectors, group);
          return (
            <li key={group} className="flex flex-col gap-1.5">
              {bypass === null ? (
                <p className="text-xs">{name}</p>
              ) : (
                <Label className="text-xs font-normal">
                  <Switch
                    checked={(bypass & (1 << group)) === 0}
                    disabled={disabled}
                    aria-label={`${name} on in this preset`}
                    data-saved-bypass={group}
                    onCheckedChange={(on) => onBypass(group, !on)}
                  />
                  {loops.length > 1 ? `${name}: on in this preset` : "On in this preset"}
                </Label>
              )}
              <div className="flex items-center gap-1.5">
                {[false, true].map((next) => (
                  <Button
                    key={String(next)}
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={disabled}
                    data-live-bypass={`${group}:${next ? "bypass" : "engage"}`}
                    aria-label={`${next ? "Bypass" : "Engage"} ${name} on the pedal now`}
                    onClick={() =>
                      setSent(
                        onLive(group, next)
                          ? `Sent ${next ? "bypass" : "engage"} for ${name}.`
                          : "Not sent. Check that the pedal is connected and has a MIDI channel.",
                      )
                    }
                  >
                    {next ? "Bypass now" : "Engage now"}
                  </Button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <p aria-live="polite" className={sent ? "mt-1.5 text-[10px] text-muted-foreground" : "sr-only"}>
        {sent ?? ""}
      </p>
      {bypass === null ? (
        <p className="mt-1.5 text-[10px] text-muted-foreground">Saving a loop as on or off here needs an advanced preset.</p>
      ) : panelOn ? (
        <p data-bypass-panel-note="" className="mt-1.5 text-[10px] text-muted-foreground">
          Loop bypass panel is on, so the pedal keeps the live on/off state across presets and ignores this switch.
          You can turn it off in Controller settings.
        </p>
      ) : null}
      {risky ? (
        <p data-bypass-feedback="" className="mt-1.5 text-[10px] text-destructive">
          Bypassing {loops.length > 1 ? "these loops" : "this loop"} can cause feedback with this wiring. Turn your volume down first.
        </p>
      ) : null}
    </section>
  );
}
