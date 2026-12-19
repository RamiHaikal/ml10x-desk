"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { connectorName, loopsInMask, type Connection, type ConnectorMemory } from "@/lib/ml10x-memory";
import { bypassFeedsBack } from "@/lib/randomize-connections";

/**
 * On/off for the loops on one card; a switch is on when the loop is on. "On now"
 * switches the pedal at once and stores nothing. "On in this preset" is part of
 * the draft and waits for Save. The pedal never reports its live state, so "On
 * now" shows what this desk last sent or loaded.
 */
export function LoopBypass({
  loops,
  connections,
  connectors,
  bypass,
  liveBypass,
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
  /** Loops off on the pedal now, as far as the desk knows. */
  liveBypass: number;
  inputSplit: boolean;
  /** The pedal's Loop bypass panel setting. On, it ignores what presets have saved. */
  panelOn: boolean;
  disabled: boolean;
  onBypass: (group: number, bypassed: boolean) => void;
  onLive: (groups: readonly number[], bypassed: boolean) => void;
}) {
  const risky = [bypass ?? 0, liveBypass].some((mask) =>
    loops.some((group) => bypassFeedsBack(connections, [...new Set([...loopsInMask(mask), group])], inputSplit)),
  );
  return (
    <section data-loop-bypass="" aria-label="Bypass" className="shrink-0 border-b border-foreground/10 px-3 py-2">
      <ul className="flex flex-col gap-2">
        {loops.map((group) => {
          const name = connectorName(connectors, group);
          return (
            <li key={group} className="flex flex-col gap-1.5">
              {loops.length > 1 ? <p className="text-xs font-medium">{name}</p> : null}
              <Label className="text-xs font-normal">
                <Switch
                  checked={(liveBypass & (1 << group)) === 0}
                  disabled={disabled}
                  aria-label={`${name} on now`}
                  data-live-bypass={group}
                  onCheckedChange={(on) => onLive([group], !on)}
                />
                On now
              </Label>
              {bypass === null ? null : (
                <Label className="text-xs font-normal">
                  <Switch
                    checked={(bypass & (1 << group)) === 0}
                    disabled={disabled}
                    aria-label={`${name} on in this preset`}
                    data-saved-bypass={group}
                    onCheckedChange={(on) => onBypass(group, !on)}
                  />
                  On in this preset
                </Label>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[10px] text-muted-foreground">
        On now switches the pedal right away and is not saved. The pedal does not report it, so a change made
        outside this desk does not show here.
      </p>
      {bypass === null ? (
        <p className="mt-1.5 text-[10px] text-muted-foreground">Saving a loop as on or off here needs an advanced preset.</p>
      ) : panelOn ? (
        <p data-bypass-panel-note="" className="mt-1.5 text-[10px] text-muted-foreground">
          Loop bypass panel is on, so the pedal keeps On now across presets and ignores On in this preset. You can
          turn it off in Controller settings.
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
