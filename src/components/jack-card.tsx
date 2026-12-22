"use client";

import type { CSSProperties, PointerEvent } from "react";
import { AudioLines, GitMerge, TriangleAlert } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import type { BoardNode } from "@/lib/board-session";
import { connectionSumSlot, isInputGroup, isOutputGroup, type Connection } from "@/lib/ml10x-memory";
import { pedalLabel, type Pedal } from "@/lib/pedal-library";

/**
 * One jack card on the preset board (or, without ports, on the reserve bench).
 * Position, selection, and the traced wire decide its frame; the ports are the
 * drag targets for adding and reconnecting wires.
 */
export function JackCard({
  node,
  name,
  showName,
  pedals,
  selected,
  traced,
  unused,
  ports,
  live,
  onAdd,
  onBeginWire,
  onMoveWire,
  onEndWire,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  style,
  className = "",
}: {
  node: BoardNode;
  name: string;
  showName: boolean;
  pedals: readonly Pedal[];
  selected: boolean;
  traced: Connection | null;
  unused: boolean;
  ports: boolean;
  /** Live on/off for the loop on this card. Absent on inputs, outputs, and unused cards. */
  live?: { on: boolean; disabled: boolean; risky: boolean; onChange: (on: boolean) => void };
  onAdd?: (connection: Connection) => void;
  onBeginWire?: (event: PointerEvent<HTMLElement>) => void;
  onMoveWire?: (event: PointerEvent<HTMLElement>) => void;
  onEndWire?: (event: PointerEvent<HTMLElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLElement>) => void;
  style?: CSSProperties;
  className?: string;
}) {
  const groups = node.ringGroup === null ? [node.tipGroup] : [node.tipGroup, node.ringGroup];
  const hitsFrom = traced !== null && groups.includes(traced.from);
  const hitsTo = traced !== null && groups.includes(traced.to);
  const traceRole = hitsFrom && hitsTo ? "both" : hitsFrom ? "from" : hitsTo ? "to" : null;
  const faded = traced !== null && traceRole === null && ports;
  const frame =
    traceRole === "from"
      ? "ring-2 ring-trace-from shadow-[0_0_0_4px_color-mix(in_oklch,var(--trace-from)_35%,transparent)]"
      : traceRole === "to"
        ? "ring-2 ring-trace-to shadow-[0_0_0_4px_color-mix(in_oklch,var(--trace-to)_35%,transparent)]"
        : traceRole === "both"
          ? "ring-2 ring-primary shadow-[0_0_0_4px_color-mix(in_oklch,var(--color-primary)_40%,transparent)]"
          : selected
            ? "ring-2 ring-primary"
            : unused
              ? "border border-dashed border-foreground/30"
              : "ring-1 ring-foreground/10";
  const tipIsOutput = isOutputGroup(node.tipGroup);
  const ringIsOutput = node.ringGroup !== null && isOutputGroup(node.ringGroup);
  const dot = (
    side: "in" | "out",
    group: number,
    label: string,
    place: string,
    sumSlot?: 0 | 1,
  ) => {
    const hot =
      traced !== null &&
      (side === "out"
        ? group === traced.from
        : group === traced.to &&
          (sumSlot === undefined || !isOutputGroup(group) || (sumSlot === 1 ? 1 : 0) === connectionSumSlot(traced)));
    return ports ? (
      <span
        data-port={side}
        data-group={group}
        data-sum-slot={sumSlot === undefined ? undefined : String(sumSlot)}
        data-traced-port={hot ? "true" : undefined}
        aria-label={label}
        role={side === "out" && onAdd ? "button" : undefined}
        tabIndex={side === "out" && onAdd ? 0 : undefined}
        className={`absolute z-20 flex size-5 -translate-y-1/2 items-center justify-center ${side === "out" ? "-right-2.5 cursor-crosshair" : "-left-2.5"} ${place}`}
        onPointerDown={side === "out" && onAdd && onBeginWire ? onBeginWire : (event) => event.stopPropagation()}
        onPointerMove={side === "out" && onAdd ? onMoveWire : undefined}
        onPointerUp={side === "out" && onAdd ? onEndWire : undefined}
      >
        <span
          className={`pointer-events-none rounded-full ring-2 ${
            hot
              ? side === "out"
                ? "size-3.5 bg-trace-from ring-background"
                : "size-3.5 bg-trace-to ring-background"
              : side === "out"
                ? "size-2.5 bg-foreground ring-background"
                : "size-2.5 bg-muted-foreground ring-background"
          }`}
        />
      </span>
    ) : null;
  };
  const sumMark = (slot: 0 | 1, place: string) =>
    ports ? (
      <span
        className={`pointer-events-none absolute left-1 z-10 flex -translate-y-1/2 items-center rounded-sm bg-card/90 px-0.5 text-muted-foreground ${place}`}
        title={slot === 0 ? "Main — feeds average together here" : "Trail — second sum input (spillover / boost)"}
        aria-hidden="true"
      >
        {slot === 0 ? <GitMerge className="size-2.5" strokeWidth={2.5} /> : <AudioLines className="size-2.5" strokeWidth={2.5} />}
      </span>
    ) : null;

  return (
    <article
      aria-label={name}
      aria-selected={selected}
      data-node={node.tipGroup}
      data-unused={unused ? "true" : "false"}
      data-selected={selected ? "true" : "false"}
      data-trace-role={traceRole ?? undefined}
      data-live={live ? (live.on ? "on" : "off") : undefined}
      className={`${traceRole ? "z-30" : "z-10"} w-fit cursor-grab touch-none rounded-md bg-card p-0.5 select-none active:cursor-grabbing ${faded ? "opacity-45" : ""} ${frame} ${className}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {traceRole ? (
        <span
          className={`pointer-events-none absolute -top-2.5 left-1/2 z-30 -translate-x-1/2 rounded-full px-1.5 py-px text-[9px] font-semibold tracking-wide whitespace-nowrap ${
            traceRole === "to"
              ? "bg-trace-to text-trace-to-foreground"
              : traceRole === "both"
                ? "bg-primary text-primary-foreground"
                : "bg-trace-from text-trace-from-foreground"
          }`}
        >
          {traceRole === "both" ? "From · To" : traceRole === "from" ? "From" : "To"}
        </span>
      ) : null}
      {live ? (
        // Straddles the top edge so the card keeps its size and its ports stay put.
        <span
          className="absolute -top-2 right-0 z-30 flex items-center gap-0.5"
          title={`${live.on ? "On. Click to bypass" : "Bypassed. Click to turn on"} on the pedal now. Not saved in the preset.${
            live.on && live.risky ? " Bypassing it can cause feedback with this wiring. Turn your volume down first." : ""
          }`}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {live.on && live.risky ? (
            <TriangleAlert data-live-risk="" className="size-3.5 rounded-sm bg-card text-destructive" aria-hidden="true" />
          ) : null}
          <Switch
            checked={live.on}
            disabled={live.disabled}
            aria-label={`${name} on now`}
            data-card-live={node.tipGroup}
            className="relative h-4 w-7 shadow-sm ring-2 ring-card after:absolute after:-inset-1 data-unchecked:bg-muted-foreground [&>[data-slot=switch-thumb]]:size-3 [&>[data-slot=switch-thumb]]:data-checked:translate-x-2.5"
            onCheckedChange={live.onChange}
          />
        </span>
      ) : null}
      {ports ? (
        tipIsOutput || ringIsOutput ? (
          node.ringGroup === null ? (
            <>
              {dot("in", node.tipGroup, `${name} main (average)`, "top-[32%]", 0)}
              {dot("in", node.tipGroup, `${name} trail (sum)`, "top-[68%]", 1)}
              {sumMark(0, "top-[32%]")}
              {sumMark(1, "top-[68%]")}
            </>
          ) : (
            <>
              {dot("in", node.tipGroup, "Left main (average)", "top-[18%]", 0)}
              {dot("in", node.tipGroup, "Left trail (sum)", "top-[36%]", 1)}
              {dot("in", node.ringGroup, "Right main (average)", "top-[64%]", 0)}
              {dot("in", node.ringGroup, "Right trail (sum)", "top-[82%]", 1)}
              {sumMark(0, "top-[18%]")}
              {sumMark(1, "top-[36%]")}
              {sumMark(0, "top-[64%]")}
              {sumMark(1, "top-[82%]")}
              <span className="pointer-events-none absolute top-[27%] left-5 z-10 -translate-y-1/2 rounded-sm bg-card/90 px-0.5 text-[9px] leading-none font-semibold">
                L
              </span>
              <span className="pointer-events-none absolute top-[73%] left-5 z-10 -translate-y-1/2 rounded-sm bg-card/90 px-0.5 text-[9px] leading-none font-semibold">
                R
              </span>
            </>
          )
        ) : node.ringGroup === null ? (
          <>
            {isInputGroup(node.tipGroup) ? null : dot("in", node.tipGroup, `${name} in`, "top-1/2")}
            {dot("out", node.tipGroup, `Connect from ${name}`, "top-1/2")}
          </>
        ) : (
          <>
            {isInputGroup(node.tipGroup) ? null : dot("in", node.tipGroup, "Left in", "top-[32%]")}
            {isInputGroup(node.ringGroup) ? null : dot("in", node.ringGroup, "Right in", "top-[68%]")}
            {dot("out", node.tipGroup, "Connect from left", "top-[32%]")}
            {dot("out", node.ringGroup, "Connect from right", "top-[68%]")}
            {isInputGroup(node.tipGroup) ? null : (
              <>
                <span className="pointer-events-none absolute top-[32%] left-1 z-10 -translate-y-1/2 rounded-sm bg-card/90 px-0.5 text-[9px] leading-none font-semibold">
                  L
                </span>
                <span className="pointer-events-none absolute top-[68%] left-1 z-10 -translate-y-1/2 rounded-sm bg-card/90 px-0.5 text-[9px] leading-none font-semibold">
                  R
                </span>
              </>
            )}
            <span className="pointer-events-none absolute top-[32%] right-1 z-10 -translate-y-1/2 rounded-sm bg-card/90 px-0.5 text-[9px] leading-none font-semibold">
              L
            </span>
            <span className="pointer-events-none absolute top-[68%] right-1 z-10 -translate-y-1/2 rounded-sm bg-card/90 px-0.5 text-[9px] leading-none font-semibold">
              R
            </span>
          </>
        )
      ) : null}
      {pedals.length > 0 ? (
        <span className="relative block">
          <span className={`flex items-center gap-0.5 ${live && !live.on ? "opacity-35 grayscale" : ""}`}>
            {pedals.map((pedal, index) => (
              <span key={`${pedal.id}-${index}`} className="flex items-center gap-0.5">
                {index > 0 ? (
                  <span className="text-[10px] text-muted-foreground" aria-hidden="true">
                    ›
                  </span>
                ) : null}
                <img src={pedal.image} alt={pedalLabel(pedal)} className="block h-24 w-auto" draggable={false} />
              </span>
            ))}
          </span>
          {showName ? (
            <span className="absolute inset-x-0 bottom-0 truncate bg-card/90 px-1 text-center text-[10px] leading-4">{name}</span>
          ) : null}
        </span>
      ) : (
        // One size whatever the name, and as tall as a photo card, so mixed boards line up and the ports keep their distance. The bench has no ports and stays compact.
        <span
          className={`flex w-32 items-center justify-center text-center text-sm leading-5 font-medium ${
            ports ? "h-24" : "h-12"
          } ${live && !live.on ? "opacity-45" : ""} ${
            // Keeps the name clear of the main and trail marks on an output, and of L and R on a stereo card.
            ports && (tipIsOutput || ringIsOutput)
              ? node.ringGroup === null
                ? "pr-2 pl-6"
                : "pr-4 pl-9"
              : node.ringGroup === null
                ? "px-3"
                : "px-5"
          }`}
        >
          <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]" title={name}>
            {name}
          </span>
        </span>
      )}
    </article>
  );
}
