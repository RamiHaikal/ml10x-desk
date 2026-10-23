"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { AudioLines, GitMerge, Redo2, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  createBoardHistory,
  pushBoardEdit,
  sameBoardConnections,
  sameBoardSnapshot,
  type BoardHistory,
} from "@/lib/board-history";
import { ensureBoardLayouts, readBoardLayout, saveBoardLayout } from "@/lib/board-layout-store";
import { groupsInside, selectionRect, type SelectionRect } from "@/lib/board-selection";
import {
  BOARD_GROUPS,
  CONNECTION_ARRANGE_GAP_X,
  CONNECTION_ARRANGE_GAP_Y,
  CONNECTION_NODE_WIDTH,
  connectionArrow,
  connectionArrowEnds,
  alignedCardTops,
  layoutBoard,
  nodeInPreset,
  unusedTipGroups,
} from "@/lib/connection-layout";
import { randomizeConnections } from "@/lib/randomize-connections";
import { boardNodes } from "@/lib/stereo-link";
import {
  connectionNameShown,
  getHiddenConnectionNames,
  getHiddenConnectionNamesServer,
  subscribeConnectionNames,
} from "@/lib/connection-names";
import {
  connectionSumSlot,
  connectorIdForGroup,
  connectorName,
  isInputGroup,
  isOutputGroup,
  type Connection,
  type ConnectorMemory,
} from "@/lib/ml10x-memory";
import {
  getPedalServerSnapshot,
  getPedalSnapshot,
  pedalLabel,
  pedalsOnConnector,
  subscribePedals,
} from "@/lib/pedal-library";

type Point = { x: number; y: number };
type BoardNode = { tipGroup: number; ringGroup: number | null };
const MIN_ZOOM = 50;
const MAX_ZOOM = 200;
const ZOOM_STEP = 25;
const DEFAULT_BOARD_POS = { x: 24, y: 24 };

function nextZoom(current: number, delta: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current + delta));
}

function wireSignature(connections: readonly Connection[]) {
  return connections.map((connection) => `${connection.from}:${connection.to}`).join(",");
}

function placedState(
  bank: number,
  preset: number,
  connections: readonly Connection[],
  nodes: readonly BoardNode[],
) {
  const chain = layoutBoard(connections, nodes);
  const saved = readBoardLayout(bank, preset);
  const connected = new Set(Object.keys(chain).map(Number));
  const unused = unusedTipGroups(connections, nodes);
  const benched = (saved.benched ?? unused).filter((group) => !connected.has(group) && unused.includes(group));
  const benchedSet = new Set(benched);
  const positions: Record<number, Point> = { ...chain };
  for (const group of Object.keys(chain)) {
    const stored = saved.positions[Number(group)];
    if (stored) positions[Number(group)] = stored;
  }
  for (const group of unused) {
    if (benchedSet.has(group)) continue;
    positions[group] = saved.positions[group] ?? DEFAULT_BOARD_POS;
  }
  return { positions, benched };
}

function arrowControls(start: Point, end: Point) {
  const bend = Math.max(42, Math.abs(end.x - start.x) * 0.45);
  const direction = end.x >= start.x ? 1 : -1;
  return {
    controlStart: { x: start.x + bend * direction, y: start.y },
    controlEnd: { x: end.x - bend * direction, y: end.y },
  };
}

function arrowMidpoint(start: Point, end: Point) {
  const { controlStart, controlEnd } = arrowControls(start, end);
  return {
    x: 0.125 * start.x + 0.375 * controlStart.x + 0.375 * controlEnd.x + 0.125 * end.x,
    y: 0.125 * start.y + 0.375 * controlStart.y + 0.375 * controlEnd.y + 0.125 * end.y,
  };
}

function cubicPoint(start: Point, end: Point, t: number) {
  const { controlStart, controlEnd } = arrowControls(start, end);
  const u = 1 - t;
  return {
    x: u * u * u * start.x + 3 * u * u * t * controlStart.x + 3 * u * t * t * controlEnd.x + t * t * t * end.x,
    y: u * u * u * start.y + 3 * u * u * t * controlStart.y + 3 * u * t * t * controlEnd.y + t * t * t * end.y,
  };
}

const WIRE_HIT = 16;

/** Distance from a point to the curve, including the midpoint where × sits. */
function distanceToConnection(point: Point, start: Point, end: Point) {
  const mid = arrowMidpoint(start, end);
  let best = Math.hypot(point.x - mid.x, point.y - mid.y);
  for (let step = 0; step <= 24; step++) {
    const sample = cubicPoint(start, end, step / 24);
    const distance = Math.hypot(point.x - sample.x, point.y - sample.y);
    if (distance < best) best = distance;
  }
  return best;
}

function connectionSlotLabel(connection: Connection) {
  if (!isOutputGroup(connection.to)) return "";
  return connectionSumSlot(connection) === 1 ? " trail" : " main";
}

function pedalConnectionCopy(
  connectors: ConnectorMemory[],
  node: BoardNode,
  connection: Connection,
  direction: "to" | "from",
) {
  const other = direction === "to" ? connection.from : connection.to;
  const mine = direction === "to" ? connection.to : connection.from;
  const slot = connectionSlotLabel(connection);
  const otherName = `${connectorName(connectors, other)}${direction === "from" ? slot : ""}`;
  const through =
    node.ringGroup === null
      ? direction === "to" && slot
        ? `Into ${connectorName(connectors, mine)}${slot}`
        : ""
      : `${direction === "to" ? "Into" : "Out of"} ${connectorName(connectors, mine)}${direction === "to" ? slot : ""}`;
  return {
    title: otherName,
    detail: [through, connection.engaged ? "Engaged" : "Bypassed"].filter(Boolean).join(" · "),
  };
}

/** Same source, destination, and Output sum input. Engaged and bypassed copies still match. */
function connectionRouteKey(connection: Connection) {
  const slot = isOutputGroup(connection.to) ? connectionSumSlot(connection) : 0;
  return `${connection.from}:${connection.to}:${slot}`;
}

function duplicateRouteKeys(connections: readonly Connection[]) {
  const counts = new Map<string, number>();
  for (const connection of connections) {
    const key = connectionRouteKey(connection);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([key]) => key));
}

function nearestWireIndex(
  point: Point,
  connections: readonly Connection[],
  ports: Record<string, Point>,
  threshold = WIRE_HIT,
) {
  let best: number | null = null;
  let bestDistance = threshold;
  for (let index = 0; index < connections.length; index++) {
    const drawn = connectionPath(connections[index], connections, ports, portKey);
    if (!drawn) continue;
    const distance = distanceToConnection(point, drawn.curveStart, drawn.curveEnd);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

type ActiveWire =
  | { kind: "new"; from: number; x: number; y: number }
  | { kind: "retarget"; index: number; from: number; engaged: boolean; x: number; y: number }
  | {
      kind: "resource";
      index: number;
      to: number;
      sumSlot?: 0 | 1;
      engaged: boolean;
      x: number;
      y: number;
    };

function connectionPath(
  connection: Connection,
  connections: readonly Connection[],
  ports: Record<string, Point>,
  portKey: (side: "in" | "out", group: number, sumSlot?: 0 | 1) => string,
) {
  const start = ports[portKey("out", connection.from)];
  const end = ports[portKey("in", connection.to, connectionSumSlot(connection))];
  if (!start || !end) return null;
  const twins = connections.filter(
    (item) =>
      item.from === connection.from &&
      item.to === connection.to &&
      connectionSumSlot(item) === connectionSumSlot(connection),
  );
  const offset = (twins.indexOf(connection) - (twins.length - 1) / 2) * 12;
  const ends = connectionArrowEnds(
    { x: start.x, y: start.y + offset },
    { x: end.x, y: end.y + offset },
  );
  return {
    start,
    end,
    curveStart: ends.start,
    curveEnd: ends.end,
    path: connectionArrow(ends.start, ends.end),
    mid: arrowMidpoint(ends.start, ends.end),
  };
}

function pickClosestPort(ports: HTMLElement[], clientX: number, clientY: number) {
  return [...ports].sort((left, right) => {
    const leftRect = left.getBoundingClientRect();
    const rightRect = right.getBoundingClientRect();
    const leftDistance = Math.hypot(
      leftRect.x + leftRect.width / 2 - clientX,
      leftRect.y + leftRect.height / 2 - clientY,
    );
    const rightDistance = Math.hypot(
      rightRect.x + rightRect.width / 2 - clientX,
      rightRect.y + rightRect.height / 2 - clientY,
    );
    return leftDistance - rightDistance;
  })[0];
}

function hitPort(side: "in" | "out", clientX: number, clientY: number) {
  const hit = document.elementFromPoint(clientX, clientY);
  if (!(hit instanceof Element)) return null;
  const direct = hit.closest<HTMLElement>(`[data-port='${side}']`);
  const card = hit.closest<HTMLElement>("[data-node]");
  const candidates = direct
    ? [direct]
    : card
      ? [...card.querySelectorAll<HTMLElement>(`[data-port='${side}']`)]
      : [];
  return pickClosestPort(candidates, clientX, clientY) ?? null;
}

function portKey(side: "in" | "out", group: number, sumSlot?: 0 | 1) {
  if (side === "in" && isOutputGroup(group)) return `in:${group}:${sumSlot === 1 ? 1 : 0}`;
  return `${side}:${group}`;
}

function samePoints(left: Record<string, Point>, right: Record<string, Point>) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => left[key]?.x === right[key]?.x && left[key]?.y === right[key]?.y);
}

/** Port dots inside a hidden or zero-size stage have no place to draw an arrow from. */
function measurePorts(stage: HTMLElement, zoom: number) {
  if (zoom <= 0 || stage.closest("[hidden]")) return null;
  const origin = stage.getBoundingClientRect();
  if (origin.width < 1 || origin.height < 1) return null;
  const next: Record<string, Point> = {};
  for (const port of stage.querySelectorAll<HTMLElement>("[data-port]")) {
    const group = port.dataset.group;
    const side = port.dataset.port;
    if (!group || !side) continue;
    const slot = port.dataset.sumSlot;
    const key = slot === undefined || slot === "" ? `${side}:${group}` : `${side}:${group}:${slot}`;
    const rect = port.getBoundingClientRect();
    next[key] = {
      x: Math.round((rect.left - origin.left + rect.width / 2) / zoom),
      y: Math.round((rect.top - origin.top + rect.height / 2) / zoom),
    };
  }
  return Object.keys(next).length > 0 ? next : null;
}

function sameGroups(left: readonly number[], right: readonly number[]) {
  if (left.length !== right.length) return false;
  return left.every((group, index) => group === right[index]);
}

function orderedBench(groups: readonly number[]) {
  const order = new Map<number, number>(BOARD_GROUPS.map((group, index) => [group, index]));
  return [...new Set(groups)].sort((left, right) => (order.get(left) ?? 99) - (order.get(right) ?? 99));
}

function pointInElement(clientX: number, clientY: number, element: Element | null) {
  if (!(element instanceof HTMLElement)) return false;
  const rect = element.getBoundingClientRect();
  return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
}

function JackCard({
  node,
  name,
  showName,
  pedals,
  selected,
  traced,
  unused,
  ports,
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
  pedals: ReturnType<typeof pedalsOnConnector>;
  selected: boolean;
  traced: Connection | null;
  unused: boolean;
  ports: boolean;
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
          <span className="flex items-center gap-0.5">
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
        <span className={`block py-1 text-xs leading-4 whitespace-nowrap ${node.ringGroup === null ? "px-1.5" : "px-4"}`}>
          {name}
        </span>
      )}
    </article>
  );
}

export function ConnectionBoard({
  bank,
  preset,
  connections,
  connectors,
  onAdd,
  onRemove,
  onReplace,
  onRestore,
  onReplaceAll,
  onClear,
  inputSplit = false,
  saving = false,
  savedEpoch = 0,
  revisionApply = null,
}: {
  bank: number;
  preset: number;
  connections: readonly Connection[];
  connectors: ConnectorMemory[];
  onAdd?: (connection: Connection) => boolean;
  onRemove?: (index: number) => boolean;
  onReplace?: (index: number, connection: Connection) => boolean;
  onRestore?: (connections: Connection[]) => void;
  onReplaceAll?: (connections: Connection[]) => void;
  onClear?: () => boolean;
  /** Pedal global: input tip is copied onto input ring, so those jacks are one source. */
  inputSplit?: boolean;
  saving?: boolean;
  savedEpoch?: number;
  /** Put this wiring on the board as one undoable edit. Cards stay where they are. */
  revisionApply?: { token: number; connections: Connection[] } | null;
}) {
  const library = useSyncExternalStore(subscribePedals, getPedalSnapshot, getPedalServerSnapshot);
  const hiddenNames = useSyncExternalStore(
    subscribeConnectionNames,
    getHiddenConnectionNames,
    getHiddenConnectionNamesServer,
  );
  const markerId = useId().replace(/:/g, "");
  const stageRef = useRef<HTMLDivElement>(null);
  const benchRef = useRef<HTMLElement | null>(null);
  const wireRef = useRef<ActiveWire | null>(null);
  const reconnectPointerId = useRef<number | null>(null);
  const nodes = boardNodes(BOARD_GROUPS, library.links);
  const linkKey = library.links.map((link) => `${link.left}:${link.right}`).join(",");
  const drag = useRef<{
    group: number;
    offsetX: number;
    offsetY: number;
    origins: Record<number, Point>;
    fromBench: boolean;
    pointerId: number;
  } | null>(null);
  const marqueeDrag = useRef<Point | null>(null);
  const marqueeAdditive = useRef(false);
  const marqueeBase = useRef<number[]>([]);
  const wirePress = useRef<number | null>(null);
  const overBench = useRef(false);
  const [benchHot, setBenchHot] = useState(false);
  const identity = `${bank}.${preset}.${linkKey}`;
  const signature = `${identity}.${connections.map((connection) => `${connection.from}:${connection.to}`).join(",")}`;
  const initial = placedState(bank, preset, connections, nodes);
  const [applied, setApplied] = useState(signature);
  const [seenIdentity, setSeenIdentity] = useState(identity);
  const [positions, setPositions] = useState<Record<number, Point>>(() => initial.positions);
  const [benched, setBenched] = useState<number[]>(() => initial.benched);
  const [history, setHistory] = useState<BoardHistory>(() =>
    createBoardHistory({
      connections,
      positions: initial.positions,
      benched: initial.benched,
    }),
  );
  const [ports, setPorts] = useState<Record<string, Point>>({});
  const [selection, setSelection] = useState<number[]>([]);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [marquee, setMarquee] = useState<SelectionRect | null>(null);
  const [wire, setWire] = useState<ActiveWire | null>(null);
  const [hoveredArrow, setHoveredArrow] = useState<number | null>(null);
  const [selectedWire, setSelectedWire] = useState<number | null>(null);
  wireRef.current = wire;
  const [benchLift, setBenchLift] = useState<{ group: number; x: number; y: number } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const zoom = zoomPercent / 100;
  const positionsRef = useRef(positions);
  const benchedRef = useRef(benched);
  const connectionsRef = useRef(connections);
  const nodesRef = useRef(nodes);
  positionsRef.current = positions;
  benchedRef.current = benched;
  connectionsRef.current = connections;
  nodesRef.current = nodes;
  const historyRef = useRef(history);
  historyRef.current = history;
  const connectionEdit = useRef(false);
  const skipConnectionRecord = useRef(false);
  const holdLayout = useRef<{ positions: Record<number, Point>; benched: number[] } | null>(null);
  const wasSaving = useRef(false);
  const saveAnchorRef = useRef<string | null>(null);
  const appliedSaveRef = useRef(savedEpoch);
  const appliedRevisionRef = useRef(0);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const undoRef = useRef(() => {});
  const redoRef = useRef(() => {});
  const tightenSignature = useRef<string | null>(null);

  if (saving && !wasSaving.current) {
    saveAnchorRef.current = identity;
  }
  if (!saving && wasSaving.current && appliedSaveRef.current === savedEpoch) {
    saveAnchorRef.current = null;
  }
  wasSaving.current = saving;

  if (seenIdentity !== identity) {
    const next = placedState(bank, preset, connections, nodes);
    setSeenIdentity(identity);
    setApplied(signature);
    setPositions(next.positions);
    setBenched(next.benched);
    setHistory(
      createBoardHistory({
        connections,
        positions: next.positions,
        benched: next.benched,
      }),
    );
    setSelection([]);
    setSelectedWire(null);
    setMarquee(null);
    setBenchLift(null);
    connectionEdit.current = false;
    holdLayout.current = null;
    skipConnectionRecord.current = true;
    tightenSignature.current = null;
  } else if (applied !== signature) {
    const held = holdLayout.current;
    holdLayout.current = null;
    const next = held ?? placedState(bank, preset, connections, nodes);
    setApplied(signature);
    setPositions(next.positions);
    setBenched(next.benched);
    if (selection.length !== 1) setSelection([]);
    setSelectedWire(null);
    setMarquee(null);
    setBenchLift(null);
    if (connectionEdit.current && !held) {
      connectionEdit.current = false;
      skipConnectionRecord.current = true;
      setHistory((current) =>
        pushBoardEdit(current, {
          connections,
          positions: next.positions,
          benched: next.benched,
        }),
      );
    }
  }

  useEffect(() => {
    let cancel = false;
    void ensureBoardLayouts().then(() => {
      if (cancel || drag.current) return;
      const current = historyRef.current;
      if (current.index !== 0 || current.entries.length !== 1) return;
      const next = placedState(bank, preset, connectionsRef.current, nodesRef.current);
      const snapshot = {
        connections: connectionsRef.current,
        positions: next.positions,
        benched: next.benched,
      };
      if (sameBoardSnapshot(current.entries[0], snapshot)) return;
      setHistory(createBoardHistory(snapshot));
      setPositions(next.positions);
      setBenched(next.benched);
    });
    return () => {
      cancel = true;
    };
  }, [bank, preset]);

  useEffect(() => {
    if (skipConnectionRecord.current) {
      skipConnectionRecord.current = false;
      connectionEdit.current = false;
      return;
    }
    if (connectionEdit.current) {
      connectionEdit.current = false;
      setHistory((current) =>
        pushBoardEdit(current, {
          connections: connectionsRef.current,
          positions: positionsRef.current,
          benched: benchedRef.current,
        }),
      );
      return;
    }
    setHistory((current) => {
      const entry = current.entries[current.index];
      if (!entry || sameBoardConnections(entry.connections, connectionsRef.current)) return current;
      // A save is in flight. Leave this stack alone until it finishes.
      if (saveAnchorRef.current) return current;
      return createBoardHistory({
        connections: connectionsRef.current,
        positions: positionsRef.current,
        benched: benchedRef.current,
      });
    });
  }, [connections]);

  useEffect(() => {
    if (appliedSaveRef.current === savedEpoch) return;
    appliedSaveRef.current = savedEpoch;
    const mark = saveAnchorRef.current;
    saveAnchorRef.current = null;
    if (mark !== identity) return;
    const snapshot = historyRef.current.entries[historyRef.current.index];
    if (!snapshot) return;
    const screen = {
      connections: connectionsRef.current,
      positions: positionsRef.current,
      benched: benchedRef.current,
    };
    if (sameBoardSnapshot(snapshot, screen)) return;
    if (!sameBoardConnections(screen.connections, snapshot.connections)) {
      skipConnectionRecord.current = true;
      if (wireSignature(screen.connections) !== wireSignature(snapshot.connections)) {
        holdLayout.current = {
          positions: snapshot.positions,
          benched: [...snapshot.benched],
        };
      }
      onRestoreRef.current?.(snapshot.connections.map((connection) => ({ ...connection })));
    }
    setPositions(snapshot.positions);
    setBenched([...snapshot.benched]);
    saveBoardLayout(bank, preset, snapshot.positions, snapshot.benched);
  }, [savedEpoch, identity, bank, preset]);

  useEffect(() => {
    const request = revisionApply;
    if (!request || request.token === appliedRevisionRef.current) return;
    appliedRevisionRef.current = request.token;
    const nextConnections = request.connections.map((connection) => ({ ...connection }));
    if (sameBoardConnections(connectionsRef.current, nextConnections)) return;
    const nextHistory = pushBoardEdit(historyRef.current, {
      connections: nextConnections,
      positions: positionsRef.current,
      benched: [...benchedRef.current],
    });
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    holdLayout.current = {
      positions: positionsRef.current,
      benched: [...benchedRef.current],
    };
    skipConnectionRecord.current = true;
    connectionEdit.current = false;
    setSelectedWire(null);
    setSelection([]);
    setMarquee(null);
    onRestoreRef.current?.(nextConnections);
  }, [revisionApply]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const apply = () => {
      const next = measurePorts(stage, zoom);
      if (!next) return;
      setPorts((current) => (samePoints(current, next) ? current : next));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [positions, library, signature, zoom, benched]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
      }
      if (event.key === "Escape") {
        setSelectedWire(null);
        setSelection([]);
        return;
      }
      const command = event.ctrlKey || event.metaKey;
      if (!command || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undoRef.current();
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        redoRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    function onWindowPointerUp(event: globalThis.PointerEvent) {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      if (active.fromBench) finishBenchDrag(event.clientX, event.clientY);
      else finishBoardDrag(event.clientX, event.clientY);
    }
    function onWindowPointerMove(event: globalThis.PointerEvent) {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      const onBench = pointInElement(event.clientX, event.clientY, benchRef.current);
      overBench.current = onBench;
      setBenchHot(onBench);
      const node = nodesRef.current.find((item) => item.tipGroup === active.group);
      const unused = node !== undefined && !nodeInPreset(node, connectionsRef.current);
      if (active.fromBench || unused) {
        setBenchLift({ group: active.group, x: event.clientX, y: event.clientY });
      } else {
        const moved = placedMove(event.clientX, event.clientY);
        if (moved) setPositions((current) => ({ ...current, ...moved }));
      }
    }
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerUp);
    window.addEventListener("pointermove", onWindowPointerMove);
    return () => {
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
      window.removeEventListener("pointermove", onWindowPointerMove);
    };
  });

  const benchedSet = new Set(benched);
  const boardNodesList = nodes.filter((node) => !benchedSet.has(node.tipGroup));
  const benchNodes = orderedBench(benched)
    .map((group) => nodes.find((node) => node.tipGroup === group))
    .filter((node): node is BoardNode => node !== undefined);
  const connectedOnBoard = boardNodesList.filter((node) => nodeInPreset(node, connections)).length;
  const unconnectedOnBoard = boardNodesList.length - connectedOnBoard;

  const nodePosition = (node: BoardNode) =>
    positions[node.tipGroup] ?? (node.ringGroup === null ? undefined : positions[node.ringGroup]);
  const width = Math.max(640, ...boardNodesList.map((node) => (nodePosition(node)?.x ?? 0) + 220));
  const height = Math.max(360, ...boardNodesList.map((node) => (nodePosition(node)?.y ?? 0) + 160));

  function stagePoint(clientX: number, clientY: number) {
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return null;
    return {
      x: (clientX - stage.left) / zoom,
      y: (clientY - stage.top) / zoom,
    };
  }

  function nodeBoxes() {
    const stage = stageRef.current;
    if (!stage) return [];
    const origin = stage.getBoundingClientRect();
    return [...stage.querySelectorAll<HTMLElement>("[data-node]")].flatMap((node) => {
      const id = Number(node.dataset.node);
      if (!Number.isInteger(id)) return [];
      const rect = node.getBoundingClientRect();
      return [
        {
          id,
          x: (rect.left - origin.left) / zoom,
          y: (rect.top - origin.top) / zoom,
          width: rect.width / zoom,
          height: rect.height / zoom,
        },
      ];
    });
  }

  function persist(nextPositions: Record<number, Point>, nextBenched: readonly number[]) {
    saveBoardLayout(bank, preset, nextPositions, nextBenched);
  }

  function commitLayout(nextPositions: Record<number, Point>, nextBenched: readonly number[], clearSelection = false) {
    const nextHistory = pushBoardEdit(historyRef.current, {
      connections: connectionsRef.current,
      positions: nextPositions,
      benched: [...nextBenched],
    });
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setPositions(nextPositions);
    setBenched([...nextBenched]);
    if (clearSelection) setSelection([]);
    persist(nextPositions, nextBenched);
  }

  function applyHistory(index: number) {
    const current = historyRef.current;
    if (index < 0 || index >= current.entries.length || index === current.index) return;
    const snapshot = current.entries[index];
    const nextHistory = { entries: current.entries, index };
    historyRef.current = nextHistory;
    const nextConnections = snapshot.connections.map((connection) => ({ ...connection }));
    if (!sameBoardConnections(connectionsRef.current, nextConnections)) {
      skipConnectionRecord.current = true;
      if (wireSignature(connectionsRef.current) !== wireSignature(nextConnections)) {
        holdLayout.current = {
          positions: snapshot.positions,
          benched: [...snapshot.benched],
        };
      }
      onRestoreRef.current?.(nextConnections);
    }
    setHistory(nextHistory);
    setPositions(snapshot.positions);
    setBenched([...snapshot.benched]);
    setSelection([]);
    setSelectedWire(null);
    setMarquee(null);
    persist(snapshot.positions, snapshot.benched);
  }

  function undo() {
    applyHistory(historyRef.current.index - 1);
  }

  function redo() {
    applyHistory(historyRef.current.index + 1);
  }

  undoRef.current = undo;
  redoRef.current = redo;

  function placedMove(clientX: number, clientY: number) {
    const active = drag.current;
    if (!active || active.fromBench) return null;
    const point = stagePoint(clientX, clientY);
    if (!point) return null;
    // Only the card under the pointer. Moving the whole selection together
    // pinned every pedal to the highest one, so a later pedal could never pass it.
    return {
      [active.group]: {
        x: Math.max(8, point.x - active.offsetX),
        y: Math.max(8, point.y - active.offsetY),
      },
    };
  }

  function clearDragChrome() {
    overBench.current = false;
    setBenchHot(false);
    setBenchLift(null);
  }

  function finishBoardDrag(clientX: number, clientY: number) {
    const active = drag.current;
    if (!active || active.fromBench) return;
    const currentNodes = nodesRef.current;
    const currentConnections = connectionsRef.current;
    const currentPositions = positionsRef.current;
    const currentBenched = benchedRef.current;
    const node = currentNodes.find((item) => item.tipGroup === active.group);
    const unused = node !== undefined && !nodeInPreset(node, currentConnections);
    const dropOnBench = unused && (overBench.current || pointInElement(clientX, clientY, benchRef.current));
    const moved = unused ? null : placedMove(clientX, clientY);
    drag.current = null;
    clearDragChrome();
    if (dropOnBench) {
      const moving = Object.keys(active.origins).map(Number);
      const eligible = moving.filter((group) => {
        const item = currentNodes.find((entry) => entry.tipGroup === group);
        return item !== undefined && !nodeInPreset(item, currentConnections);
      });
      if (eligible.length > 0) {
        const nextBenched = orderedBench([...currentBenched, ...eligible]);
        const cleaned = { ...currentPositions };
        for (const group of eligible) delete cleaned[group];
        commitLayout(cleaned, nextBenched, true);
        return;
      }
    }
    if (unused && pointInElement(clientX, clientY, stageRef.current)) {
      const point = stagePoint(clientX, clientY) ?? DEFAULT_BOARD_POS;
      const nextPositions = {
        ...currentPositions,
        [active.group]: { x: Math.max(0, point.x - 56), y: Math.max(0, point.y - 48) },
      };
      commitLayout(nextPositions, currentBenched);
      return;
    }
    if (!moved) return;
    const nextPositions = { ...currentPositions, ...moved };
    commitLayout(nextPositions, currentBenched);
  }

  function finishBenchDrag(clientX: number, clientY: number) {
    const active = drag.current;
    if (!active || !active.fromBench) return;
    const currentPositions = positionsRef.current;
    const currentBenched = benchedRef.current;
    drag.current = null;
    clearDragChrome();
    if (pointInElement(clientX, clientY, stageRef.current)) {
      const point = stagePoint(clientX, clientY) ?? DEFAULT_BOARD_POS;
      const nextBenched = orderedBench(currentBenched.filter((group) => group !== active.group));
      const nextPositions = {
        ...currentPositions,
        [active.group]: { x: Math.max(0, point.x - 56), y: Math.max(0, point.y - 48) },
      };
      commitLayout(nextPositions, nextBenched);
    }
  }

  function pointerDown(event: PointerEvent<HTMLElement>, group: number, fromBench: boolean) {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelectedWire(null);
    if (event.shiftKey) {
      setSelection((current) =>
        current.includes(group) ? current.filter((item) => item !== group) : [...current, group],
      );
      return;
    }
    const node = nodes.find((item) => item.tipGroup === group);
    const unused = node !== undefined && !nodeInPreset(node, connections);
    const pos =
      positions[group] ??
      (node?.ringGroup != null ? positions[node.ringGroup] : undefined) ??
      DEFAULT_BOARD_POS;
    setSelection([group]);
    if (fromBench || unused) {
      drag.current = {
        group,
        offsetX: 0,
        offsetY: 0,
        origins: fromBench ? {} : { [group]: pos },
        fromBench,
        pointerId: event.pointerId,
      };
      overBench.current = fromBench || pointInElement(event.clientX, event.clientY, benchRef.current);
      setBenchHot(overBench.current);
      setBenchLift({ group, x: event.clientX, y: event.clientY });
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // The pointer can already be gone.
      }
      return;
    }
    const point = stagePoint(event.clientX, event.clientY);
    if (!point) return;
    drag.current = {
      group,
      offsetX: point.x - pos.x,
      offsetY: point.y - pos.y,
      origins: { [group]: pos },
      fromBench: false,
      pointerId: event.pointerId,
    };
    overBench.current = false;
    setBenchHot(false);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer can already be gone.
    }
  }

  function pointerMove(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const onBench = pointInElement(event.clientX, event.clientY, benchRef.current);
    overBench.current = onBench;
    setBenchHot(onBench);
    const node = nodes.find((item) => item.tipGroup === active.group);
    const unused = node !== undefined && !nodeInPreset(node, connections);
    if (active.fromBench || unused) {
      setBenchLift({ group: active.group, x: event.clientX, y: event.clientY });
      return;
    }
    const moved = placedMove(event.clientX, event.clientY);
    if (!moved) return;
    setPositions((current) => ({ ...current, ...moved }));
  }

  function pointerUp(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (active.fromBench) finishBenchDrag(event.clientX, event.clientY);
    else finishBoardDrag(event.clientX, event.clientY);
  }

  function beginMarquee(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest?.("[data-node]")) return;
    const point = stagePoint(event.clientX, event.clientY);
    if (!point) return;
    const hit = nearestWireIndex(point, connections, ports);
    wirePress.current = hit;
    marqueeDrag.current = point;
    marqueeAdditive.current = event.shiftKey;
    marqueeBase.current = event.shiftKey ? [...selectionRef.current] : [];
    if (hit === null) setMarquee(selectionRect(point, point));
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer can already be gone.
    }
  }

  function moveMarquee(event: PointerEvent<HTMLElement>) {
    if (wirePress.current !== null) return;
    const start = marqueeDrag.current;
    const point = stagePoint(event.clientX, event.clientY);
    if (!start || !point) return;
    const rect = selectionRect(start, point);
    setMarquee(rect);
    if (rect.width < 4 && rect.height < 4) return;
    setSelection(selectionFromMarquee(rect));
  }

  function endMarquee(event: PointerEvent<HTMLElement>) {
    const pressedWire = wirePress.current;
    wirePress.current = null;
    const start = marqueeDrag.current;
    marqueeDrag.current = null;
    const point = stagePoint(event.clientX, event.clientY);
    setMarquee(null);
    if (!start || !point) return;
    const rect = selectionRect(start, point);
    if (pressedWire !== null && rect.width < 4 && rect.height < 4) {
      if (!marqueeAdditive.current) setSelection([]);
      setSelectedWire((current) => (current === pressedWire ? null : pressedWire));
      return;
    }
    if (pressedWire !== null) return;
    if (rect.width < 4 && rect.height < 4) {
      if (!marqueeAdditive.current) {
        setSelection([]);
        setSelectedWire(null);
      }
      return;
    }
    setSelectedWire(null);
    setSelection(selectionFromMarquee(rect));
  }

  function selectionFromMarquee(rect: SelectionRect) {
    const inside = groupsInside(rect, nodeBoxes());
    if (!marqueeAdditive.current) return inside;
    return [...new Set([...marqueeBase.current, ...inside])];
  }

  function showArrow(index: number) {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    setHoveredArrow(index);
  }

  function hideArrow() {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setHoveredArrow(null), 400);
  }

  function beginWire(event: PointerEvent<HTMLElement>) {
    if (!onAdd || event.button !== 0) return;
    event.stopPropagation();
    const group = Number(event.currentTarget.dataset.group);
    const point = stagePoint(event.clientX, event.clientY);
    if (!Number.isInteger(group) || !point) return;
    const next: ActiveWire = { kind: "new", from: group, x: point.x, y: point.y };
    wireRef.current = next;
    setWire(next);
    setSelectedWire(null);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer can already be gone.
    }
  }

  function moveWire(event: PointerEvent<HTMLElement>) {
    const active = wireRef.current;
    if (!active || active.kind !== "new") return;
    const point = stagePoint(event.clientX, event.clientY);
    if (!point) return;
    const next: ActiveWire = { ...active, x: point.x, y: point.y };
    wireRef.current = next;
    setWire(next);
  }

  function endWire(event: PointerEvent<HTMLElement>) {
    const active = wireRef.current;
    wireRef.current = null;
    setWire(null);
    if (!active || active.kind !== "new" || !onAdd) return;
    const port = hitPort("in", event.clientX, event.clientY);
    const to = Number(port?.dataset.group);
    if (!Number.isInteger(to)) return;
    const slotRaw = port?.dataset.sumSlot;
    const sumSlot = slotRaw === "1" ? 1 : slotRaw === "0" ? 0 : undefined;
    const next: Connection = { from: active.from, to, engaged: true };
    if (isOutputGroup(to) && sumSlot !== undefined) next.sumSlot = sumSlot;
    else if (isOutputGroup(to)) next.sumSlot = 0;
    if (onAdd(next)) connectionEdit.current = true;
  }

  function beginReconnect(
    event: PointerEvent<SVGElement>,
    index: number,
    end: "start" | "finish",
  ) {
    if (!onReplace || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const point = stagePoint(event.clientX, event.clientY);
    const connection = connections[index];
    if (!point || !connection) return;
    const next: ActiveWire =
      end === "finish"
        ? {
            kind: "retarget",
            index,
            from: connection.from,
            engaged: connection.engaged,
            x: point.x,
            y: point.y,
          }
        : {
            kind: "resource",
            index,
            to: connection.to,
            sumSlot: isOutputGroup(connection.to) ? connectionSumSlot(connection) : undefined,
            engaged: connection.engaged,
            x: point.x,
            y: point.y,
          };
    // Track on window — the handle unmounts while the rubber-band is shown.
    reconnectPointerId.current = event.pointerId;
    wireRef.current = next;
    setWire(next);
    setHoveredArrow(null);
    setSelectedWire(null);
  }

  function finishReconnect(clientX: number, clientY: number) {
    const active = wireRef.current;
    reconnectPointerId.current = null;
    wireRef.current = null;
    setWire(null);
    if (!active || active.kind === "new" || !onReplace) return;
    if (active.kind === "retarget") {
      const port = hitPort("in", clientX, clientY);
      const to = Number(port?.dataset.group);
      if (!Number.isInteger(to)) return;
      const slotRaw = port?.dataset.sumSlot;
      const sumSlot = slotRaw === "1" ? 1 : slotRaw === "0" ? 0 : undefined;
      const next: Connection = { from: active.from, to, engaged: active.engaged };
      if (isOutputGroup(to) && sumSlot !== undefined) next.sumSlot = sumSlot;
      else if (isOutputGroup(to)) next.sumSlot = 0;
      if (onReplace(active.index, next)) connectionEdit.current = true;
      return;
    }
    const port = hitPort("out", clientX, clientY);
    const from = Number(port?.dataset.group);
    if (!Number.isInteger(from)) return;
    const next: Connection = { from, to: active.to, engaged: active.engaged };
    if (active.sumSlot !== undefined) next.sumSlot = active.sumSlot;
    if (onReplace(active.index, next)) connectionEdit.current = true;
  }

  useEffect(() => {
    function stageFromClient(clientX: number, clientY: number) {
      const stage = stageRef.current?.getBoundingClientRect();
      if (!stage) return null;
      return {
        x: (clientX - stage.left) / zoom,
        y: (clientY - stage.top) / zoom,
      };
    }
    function onReconnectMove(event: globalThis.PointerEvent) {
      const active = wireRef.current;
      if (!active || active.kind === "new") return;
      if (reconnectPointerId.current !== event.pointerId) return;
      const point = stageFromClient(event.clientX, event.clientY);
      if (!point) return;
      const next: ActiveWire = { ...active, x: point.x, y: point.y };
      wireRef.current = next;
      setWire(next);
    }
    function onReconnectUp(event: globalThis.PointerEvent) {
      if (reconnectPointerId.current !== event.pointerId) return;
      finishReconnect(event.clientX, event.clientY);
    }
    function onWireHover(event: globalThis.PointerEvent) {
      if (drag.current || wireRef.current) return;
      const point = stageFromClient(event.clientX, event.clientY);
      if (!point) return;
      const stage = stageRef.current?.getBoundingClientRect();
      if (!stage) return;
      const inside =
        event.clientX >= stage.left &&
        event.clientX <= stage.right &&
        event.clientY >= stage.top &&
        event.clientY <= stage.bottom;
      const nearest = inside ? nearestWireIndex(point, connections, ports) : null;
      setHoveredArrow((current) => (current === nearest ? current : nearest));
    }
    window.addEventListener("pointermove", onReconnectMove);
    window.addEventListener("pointermove", onWireHover);
    window.addEventListener("pointerup", onReconnectUp);
    window.addEventListener("pointercancel", onReconnectUp);
    return () => {
      window.removeEventListener("pointermove", onReconnectMove);
      window.removeEventListener("pointermove", onWireHover);
      window.removeEventListener("pointerup", onReconnectUp);
      window.removeEventListener("pointercancel", onReconnectUp);
    };
  });

  function sendUnconnectedToBench() {
    const nextBenched = orderedBench([...benched, ...unusedTipGroups(connections, nodes)]);
    if (sameGroups(nextBenched, benched)) return;
    const cleaned = { ...positions };
    for (const group of nextBenched) delete cleaned[group];
    commitLayout(cleaned, nextBenched, true);
  }

  function selectedLoopGroups() {
    const groups: number[] = [];
    const seen = new Set<number>();
    for (const tip of selection) {
      const node = nodes.find((item) => item.tipGroup === tip);
      if (!node) continue;
      for (const group of [node.tipGroup, node.ringGroup]) {
        if (group === null || isInputGroup(group) || isOutputGroup(group) || seen.has(group)) continue;
        seen.add(group);
        groups.push(group);
      }
    }
    return groups;
  }

  function randomizeBoard(loops?: readonly number[]) {
    if (!onReplaceAll || saving) return;
    if (loops && loops.length === 0) return;
    const nextConnections = randomizeConnections(Math.random, connectionsRef.current, inputSplit, loops);
    const nextBenched = orderedBench(unusedTipGroups(nextConnections, nodes));
    const nextPositions: Record<number, Point> = { ...layoutBoard(nextConnections, nodes) };
    for (const group of nextBenched) delete nextPositions[group];
    for (const node of nodes) {
      if (nextBenched.includes(node.tipGroup) || nextPositions[node.tipGroup]) continue;
      nextPositions[node.tipGroup] = { x: 16, y: 16 };
    }
    const nextHistory = pushBoardEdit(historyRef.current, {
      connections: nextConnections,
      positions: nextPositions,
      benched: nextBenched,
    });
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setPositions(nextPositions);
    setBenched(nextBenched);
    if (wireSignature(connectionsRef.current) !== wireSignature(nextConnections)) {
      holdLayout.current = { positions: nextPositions, benched: nextBenched };
    }
    skipConnectionRecord.current = true;
    connectionEdit.current = false;
    tightenSignature.current = wireSignature(nextConnections);
    wireRef.current = null;
    setWire(null);
    setHoveredArrow(null);
    setSelectedWire(null);
    onReplaceAll(nextConnections);
    persist(nextPositions, nextBenched);
  }

  function clearConnections() {
    if (connections.length === 0 || !onClear) return;
    holdLayout.current = {
      positions: positionsRef.current,
      benched: [...benchedRef.current],
    };
    connectionEdit.current = true;
    if (!onClear()) {
      holdLayout.current = null;
      connectionEdit.current = false;
      return;
    }
    wireRef.current = null;
    setWire(null);
    setHoveredArrow(null);
    setSelectedWire(null);
    setSelection([]);
  }

  function signalPortOffset(node: BoardNode) {
    const stage = stageRef.current;
    const card = stage?.querySelector<HTMLElement>(`[data-node='${node.tipGroup}']`);
    if (!card) return 48;
    const cardRect = card.getBoundingClientRect();
    const incoming = connections.filter(
      (connection) => connection.to === node.tipGroup || connection.to === node.ringGroup,
    );
    const feeds = incoming.length > 0
      ? incoming
      : connections.filter((connection) => connection.from === node.tipGroup || connection.from === node.ringGroup);
    const side = incoming.length > 0 ? "in" : "out";
    const offsets: number[] = [];
    for (const connection of feeds) {
      const group = side === "in" ? connection.to : connection.from;
      const slot = side === "in" && isOutputGroup(group) ? connectionSumSlot(connection) : undefined;
      const selector =
        slot === undefined
          ? `[data-port='${side}'][data-group='${group}']`
          : `[data-port='${side}'][data-group='${group}'][data-sum-slot='${slot}']`;
      const port = card.querySelector<HTMLElement>(selector);
      if (!port) continue;
      const rect = port.getBoundingClientRect();
      offsets.push((rect.top - cardRect.top + rect.height / 2) / zoom);
    }
    if (offsets.length === 0) return cardRect.height / zoom / 2;
    return offsets.reduce((sum, value) => sum + value, 0) / offsets.length;
  }

  function packedSignalPositions() {
    const chain = layoutBoard(connections, nodes);
    const ids = Object.keys(chain).map(Number);
    if (ids.length === 0) return null;
    const offsets: Record<number, number> = {};
    for (const id of ids) {
      const node = nodes.find((item) => item.tipGroup === id);
      offsets[id] = node ? signalPortOffset(node) : 48;
    }
    const tops = alignedCardTops(offsets);
    const byColumn = new Map<number, number[]>();
    for (const id of ids) {
      const column = chain[id]?.x ?? 16;
      const list = byColumn.get(column) ?? [];
      list.push(id);
      byColumn.set(column, list);
    }
    const cardSize = (id: number) => {
      const card = stageRef.current?.querySelector<HTMLElement>(`[data-node='${id}']`);
      if (!card) return { width: CONNECTION_NODE_WIDTH, height: 110 };
      const rect = card.getBoundingClientRect();
      return { width: rect.width / zoom, height: rect.height / zoom };
    };
    const nextPositions: Record<number, Point> = {};
    let columnX = 16;
    for (const column of [...byColumn.keys()].sort((left, right) => left - right)) {
      const group = byColumn.get(column) ?? [];
      group.sort((left, right) => (chain[left]?.y ?? 0) - (chain[right]?.y ?? 0));
      let cursor = tops[group[0]] ?? 16;
      let columnWidth = 0;
      for (const id of group) {
        const size = cardSize(id);
        nextPositions[id] = { x: columnX, y: cursor };
        cursor += size.height + CONNECTION_ARRANGE_GAP_Y;
        columnWidth = Math.max(columnWidth, size.width);
      }
      columnX += columnWidth + CONNECTION_ARRANGE_GAP_X;
    }
    for (const node of nodes) {
      if (nextPositions[node.tipGroup] !== undefined || benched.includes(node.tipGroup)) continue;
      if (positions[node.tipGroup]) nextPositions[node.tipGroup] = positions[node.tipGroup];
    }
    return nextPositions;
  }

  function arrangeBySignalPath() {
    const nextPositions = packedSignalPositions();
    if (!nextPositions) return;
    commitLayout(nextPositions, benched, true);
  }

  useLayoutEffect(() => {
    if (tightenSignature.current === null) return;
    if (wireSignature(connections) !== tightenSignature.current) return;
    const packed = packedSignalPositions();
    if (!packed) return;
    tightenSignature.current = null;
    const positionsCopy: Record<number, Point> = {};
    for (const [key, point] of Object.entries(packed)) {
      positionsCopy[Number(key)] = { x: point.x, y: point.y };
    }
    setPositions(positionsCopy);
    const current = historyRef.current;
    const entry = current.entries[current.index];
    if (!entry) return;
    const entries = current.entries.slice();
    entries[current.index] = {
      ...entry,
      positions: positionsCopy,
      benched: [...entry.benched],
    };
    const nextHistory = { entries, index: current.index };
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    persist(positionsCopy, entry.benched);
  });

  const rewiringIndex = wire && wire.kind !== "new" ? wire.index : null;
  const wirePreview = (() => {
    if (!wire) return null;
    if (wire.kind === "new" || wire.kind === "retarget") {
      const start = ports[`out:${wire.from}`];
      if (!start) return null;
      return connectionArrow(start, { x: wire.x, y: wire.y });
    }
    const end = ports[portKey("in", wire.to, wire.sumSlot)];
    if (!end) return null;
    return connectionArrow({ x: wire.x, y: wire.y }, end);
  })();
  const canEditWires = Boolean(onAdd || onReplace || onRemove);
  const liftedNode = benchLift ? nodes.find((node) => node.tipGroup === benchLift.group) : null;
  const traced = selectedWire !== null ? (connections[selectedWire] ?? null) : null;
  const tracedFrom = traced ? connectorName(connectors, traced.from) : "";
  const tracedTo = traced ? connectorName(connectors, traced.to) : "";
  const tracedSlot =
    traced && isOutputGroup(traced.to) ? (connectionSumSlot(traced) === 1 ? " trail" : " main") : "";
  const tracedDrawn = traced ? connectionPath(traced, connections, ports, portKey) : null;
  const selectedNode = selection.length === 1 ? (nodes.find((node) => node.tipGroup === selection[0]) ?? null) : null;
  const selectedGroups =
    selectedNode === null ? [] : selectedNode.ringGroup === null ? [selectedNode.tipGroup] : [selectedNode.tipGroup, selectedNode.ringGroup];
  const selectedTitle =
    selectedNode === null
      ? ""
      : selectedNode.ringGroup === null
        ? connectorName(connectors, selectedNode.tipGroup)
        : `${connectorName(connectors, selectedNode.tipGroup)} · ${connectorName(connectors, selectedNode.ringGroup)}`;
  const incoming = connections.flatMap((connection, index) =>
    selectedGroups.includes(connection.to) ? [{ connection, index }] : [],
  );
  const outgoing = connections.flatMap((connection, index) =>
    selectedGroups.includes(connection.from) ? [{ connection, index }] : [],
  );
  const duplicateRoutes = duplicateRouteKeys(connections);

  function renderWire(index: number, emphasis: "rest" | "hover" | "selected") {
    const connection = connections[index];
    if (!connection || rewiringIndex === index) return null;
    const drawn = connectionPath(connection, connections, ports, portKey);
    if (!drawn) return null;
    const color = connection.engaged || emphasis === "selected" ? "text-primary" : "text-muted-foreground";
    const width = emphasis === "selected" ? 3.5 : emphasis === "hover" ? 3 : 2;
    const opacity = emphasis === "selected" ? 1 : traced ? (emphasis === "hover" ? 0.72 : 0.28) : 1;
    return (
      <g
        key={`stroke-${connection.from}-${connection.to}-${index}`}
        data-wire={index}
        data-traced={emphasis === "selected" ? "true" : "false"}
        opacity={opacity}
        className="pointer-events-none"
      >
        {emphasis === "selected" ? (
          <path
            d={drawn.path}
            fill="none"
            stroke="currentColor"
            strokeWidth="12"
            strokeLinecap="round"
            className="text-primary opacity-35"
          />
        ) : null}
        {emphasis === "hover" ? (
          <path
            d={drawn.path}
            fill="none"
            stroke="currentColor"
            strokeWidth="8"
            strokeLinecap="round"
            className={`${color} opacity-30`}
          />
        ) : null}
        <path
          d={drawn.path}
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
          strokeDasharray={connection.engaged ? undefined : "6 5"}
          markerEnd={`url(#${emphasis === "selected" ? `${markerId}-trace` : markerId})`}
          className={color}
        />
      </g>
    );
  }

  function renderCard(node: BoardNode, options: { absolute: boolean; ports: boolean; className?: string }): ReactNode {
    const connectorId = connectorIdForGroup(node.tipGroup);
    const ringId = node.ringGroup === null ? null : connectorIdForGroup(node.ringGroup);
    const pedals = pedalsOnConnector(library, connectorId);
    const leftText = connectorId === null ? "" : (connectors.find((item) => item.id === connectorId)?.name.trim() ?? "");
    const rightText = ringId === null ? "" : (connectors.find((item) => item.id === ringId)?.name.trim() ?? "");
    const name =
      ringId === null ? connectorName(connectors, node.tipGroup) : leftText || rightText || connectorName(connectors, node.tipGroup);
    const showName =
      ringId === null
        ? connectionNameShown(hiddenNames, connectorId)
        : connectionNameShown(hiddenNames, connectorId) && connectionNameShown(hiddenNames, ringId);
    const unused = !nodeInPreset(node, connections);
    const pos = nodePosition(node) ?? DEFAULT_BOARD_POS;
    return (
      <JackCard
        key={node.ringGroup === null ? node.tipGroup : `stereo-${node.tipGroup}`}
        node={node}
        name={name}
        showName={showName}
        pedals={pedals}
        selected={selection.includes(node.tipGroup)}
        traced={traced}
        unused={unused}
        ports={options.ports}
        onAdd={onAdd}
        onBeginWire={beginWire}
        onMoveWire={moveWire}
        onEndWire={endWire}
        className={`${options.absolute ? "pointer-events-auto absolute" : "relative"} ${options.className ?? ""}`}
        style={options.absolute ? { left: pos.x, top: pos.y } : undefined}
        onPointerDown={(event) => pointerDown(event, node.tipGroup, !options.absolute)}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-connection-board="" data-traced-wire={traced ? String(selectedWire) : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-undo=""
            aria-keyshortcuts="Control+Z Meta+Z"
            title="Ctrl+Z"
            disabled={history.index <= 0}
            onClick={undo}
          >
            <Undo2 />
            Undo
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-redo=""
            aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z"
            title="Ctrl+Y"
            disabled={history.index >= history.entries.length - 1}
            onClick={redo}
          >
            <Redo2 />
            Redo
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-arrange-by-signal-path=""
            disabled={connectedOnBoard === 0}
            onClick={arrangeBySignalPath}
          >
            Arrange by signal path
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-send-unconnected-to-bench=""
            disabled={unconnectedOnBoard === 0}
            onClick={sendUnconnectedToBench}
          >
            Send unconnected to bench
            {unconnectedOnBoard > 0 ? ` (${unconnectedOnBoard})` : ""}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-randomize-connections=""
            title="Wire every loop between the inputs and the outputs"
            disabled={saving || !onReplaceAll}
            onClick={() => randomizeBoard()}
          >
            Randomize all
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-randomize-selected=""
            title="Rewire the selected pedals between the inputs and the outputs. Other loops go to the reserve bench"
            disabled={saving || !onReplaceAll || selectedLoopGroups().length === 0}
            onClick={() => randomizeBoard(selectedLoopGroups())}
          >
            Randomize selected
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-clear-connections=""
            disabled={connections.length === 0 || !onClear}
            onClick={clearConnections}
          >
            Clear connections
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Solid engaged · Dashed bypassed
          {traced ? (
            <span data-traced-summary="" className="ml-2 text-foreground">
              <span className="font-medium text-trace-from">From</span> {tracedFrom}
              <span className="text-muted-foreground"> → </span>
              <span className="font-medium text-trace-to">To</span> {tracedTo}
              {tracedSlot}
            </span>
          ) : null}
        </p>
        <p className="sr-only" aria-live="polite">
          {traced ? `Tracing ${tracedFrom} to ${tracedTo}${tracedSlot}` : ""}
        </p>
      </div>
      <div className="relative flex min-h-0 flex-1 gap-2">
        <section
          ref={benchRef}
          data-reserve-bench=""
          aria-label="Reserve bench"
          className={`flex h-full w-fit min-w-[8.5rem] max-w-[13rem] shrink-0 flex-col overflow-hidden rounded-xl bg-muted/40 ring-1 ${benchHot ? "ring-2 ring-primary" : "ring-foreground/10"}`}
        >
          <div className="shrink-0 border-b border-foreground/10 px-2 py-2">
            <h3 className="text-sm font-medium">Reserve bench</h3>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {benchNodes.length === 0 ? null : (
              <div className="flex flex-col items-center gap-2">
                {benchNodes.map((node) =>
                  renderCard(node, {
                    absolute: false,
                    ports: false,
                    className: benchLift?.group === node.tipGroup ? "opacity-40" : "",
                  }),
                )}
              </div>
            )}
          </div>
        </section>
        <div className="relative min-w-0 flex-1 overflow-hidden rounded-xl bg-background ring-1 ring-foreground/10">
          <div
            className={`absolute top-2 z-40 flex items-center gap-0.5 rounded-lg bg-card p-0.5 ring-1 ring-foreground/10 ${selectedNode ? "right-[19.25rem]" : "right-2"}`}
            data-board-zoom=""
            role="group"
            aria-label="Zoom"
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Zoom out"
              disabled={zoomPercent <= MIN_ZOOM}
              onClick={() => setZoomPercent((current) => nextZoom(current, -ZOOM_STEP))}
            >
              <ZoomOut />
            </Button>
            <span className="w-11 text-center text-xs tabular-nums">{zoomPercent}%</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Zoom in"
              disabled={zoomPercent >= MAX_ZOOM}
              onClick={() => setZoomPercent((current) => nextZoom(current, ZOOM_STEP))}
            >
              <ZoomIn />
            </Button>
          </div>
          <div className="h-full overflow-auto">
            <div
              ref={stageRef}
              data-board-stage=""
              className={`relative min-h-full min-w-full touch-none ${hoveredArrow !== null ? "cursor-pointer" : ""}`}
              style={{
                width: width * zoom,
                height: height * zoom,
                backgroundImage: `radial-gradient(circle, var(--color-border) ${zoom}px, transparent ${zoom}px)`,
                backgroundSize: `${18 * zoom}px ${18 * zoom}px`,
              }}
              onPointerDown={beginMarquee}
              onPointerMove={moveMarquee}
              onPointerUp={endMarquee}
              onPointerCancel={endMarquee}
            >
              <div
                className="pointer-events-none absolute top-0 left-0 origin-top-left"
                style={{ width, height, transform: `scale(${zoom})` }}
              >
                <svg className="pointer-events-none absolute inset-0 z-[1] h-full w-full">
                  <defs>
                    <marker
                      id={markerId}
                      viewBox="0 0 10 10"
                      refX="10"
                      refY="5"
                      markerWidth="10"
                      markerHeight="10"
                      orient="auto"
                      markerUnits="userSpaceOnUse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
                    </marker>
                    <marker
                      id={`${markerId}-trace`}
                      viewBox="0 0 12 12"
                      refX="11"
                      refY="6"
                      markerWidth="12"
                      markerHeight="12"
                      orient="auto"
                      markerUnits="userSpaceOnUse"
                    >
                      <path d="M 0 0 L 12 6 L 0 12 z" fill="context-stroke" />
                    </marker>
                  </defs>
                  {connections.map((_, index) =>
                    index === selectedWire ? null : renderWire(index, hoveredArrow === index ? "hover" : "rest"),
                  )}
                  {selectedWire !== null ? renderWire(selectedWire, "selected") : null}
                  {wirePreview ? (
                    <path
                      d={wirePreview}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeDasharray="4 4"
                      className="pointer-events-none text-primary"
                    />
                  ) : null}
                </svg>
                {/* Handles under cards so pedal drags win; grab them in the gap near a port. */}
                <svg className="pointer-events-none absolute inset-0 z-[5] h-full w-full">
                  {canEditWires
                    ? connections.map((connection, index) => {
                        if (rewiringIndex === index) return null;
                        const drawn = connectionPath(connection, connections, ports, portKey);
                        if (!drawn) return null;
                        return (
                          <g key={`ends-${connection.from}-${connection.to}-${index}`}>
                            {onReplace ? (
                              <>
                                <circle
                                  cx={drawn.curveStart.x}
                                  cy={drawn.curveStart.y}
                                  r="10"
                                  fill="transparent"
                                  className="pointer-events-auto cursor-grab"
                                  onPointerDown={(event) => beginReconnect(event, index, "start")}
                                />
                                <circle
                                  cx={drawn.curveEnd.x}
                                  cy={drawn.curveEnd.y}
                                  r="10"
                                  fill="transparent"
                                  className="pointer-events-auto cursor-grab"
                                  onPointerDown={(event) => beginReconnect(event, index, "finish")}
                                />
                              </>
                            ) : null}
                          </g>
                        );
                      })
                    : null}
                </svg>
                {boardNodesList.map((node) =>
                  renderCard(node, {
                    absolute: true,
                    ports: true,
                    className:
                      benchLift?.group === node.tipGroup && !nodeInPreset(node, connections) ? "opacity-40" : "",
                  }),
                )}
                {onRemove
                  ? connections.map((connection, index) => {
                      if (rewiringIndex === index) return null;
                      const drawn = connectionPath(connection, connections, ports, portKey);
                      if (!drawn) return null;
                      // A traced wire keeps the only ×, so an overlapping arrow cannot offer its own.
                      const visible = selectedWire !== null ? index === selectedWire : hoveredArrow === index;
                      return (
                        <button
                          key={`remove-${connection.from}-${connection.to}-${index}`}
                          type="button"
                          data-remove-connection={index}
                          aria-label={`Remove ${connectorName(connectors, connection.from)} to ${connectorName(connectors, connection.to)}`}
                          className={`absolute flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-card text-xs leading-none ring-1 ring-foreground/30 ${index === selectedWire ? "z-30" : "z-20"} ${visible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
                          style={{ left: drawn.mid.x, top: drawn.mid.y }}
                          onPointerEnter={() => showArrow(index)}
                          onPointerLeave={hideArrow}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() => {
                            if (onRemove(index)) connectionEdit.current = true;
                          }}
                        >
                          ×
                        </button>
                      );
                    })
                  : null}
                {traced && tracedDrawn ? (
                  <span
                    data-traced-label=""
                    className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-full bg-card px-2 py-0.5 text-[10px] font-medium whitespace-nowrap shadow-sm ring-1 ring-foreground/15"
                    style={{ left: tracedDrawn.mid.x, top: tracedDrawn.mid.y - 16 }}
                  >
                    <span className="text-trace-from">{tracedFrom}</span>
                    <span className="text-muted-foreground"> → </span>
                    <span className="text-trace-to">
                      {tracedTo}
                      {tracedSlot}
                    </span>
                  </span>
                ) : null}
                {marquee ? (
                  <span
                    data-marquee=""
                    className="pointer-events-none absolute z-20 border border-primary bg-primary/15"
                    style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
        {selectedNode ? (
          <aside
            data-pedal-panel=""
            aria-label={`Connections for ${selectedTitle}`}
            className="absolute top-2 right-2 bottom-2 z-30 flex w-72 flex-col overflow-hidden rounded-xl bg-card shadow-lg ring-1 ring-foreground/10"
          >
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-foreground/10 px-3 py-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-medium">{selectedTitle}</h3>
                <p className="text-[10px] text-muted-foreground">
                  {`${incoming.length + outgoing.length} connection${incoming.length + outgoing.length === 1 ? "" : "s"}`}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Close connections"
                onClick={() => setSelection([])}
              >
                <X />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-2">
              {(
                [
                  ["To this pedal", incoming, "to"],
                  ["From this pedal", outgoing, "from"],
                ] as const
              ).map(([heading, rows, direction]) => (
                <section key={heading} className={direction === "from" ? "mt-3" : ""}>
                  <h4
                    className={`px-3 py-2 text-base font-semibold ${
                      direction === "to" ? "bg-trace-to/15 text-trace-to" : "bg-trace-from/15 text-trace-from"
                    }`}
                  >
                    {heading}
                  </h4>
                  {rows.length === 0 ? (
                    <p className="px-3 py-1 text-xs text-muted-foreground">None</p>
                  ) : (
                    <ul>
                      {rows.map(({ connection, index }) => {
                        const copy = pedalConnectionCopy(connectors, selectedNode, connection, direction);
                        const active = selectedWire === index;
                        const duplicate = duplicateRoutes.has(connectionRouteKey(connection));
                        const removeLabel = `Remove ${connectorName(connectors, connection.from)} to ${connectorName(connectors, connection.to)}`;
                        return (
                          <li
                            key={`${direction}-${index}`}
                            className={`flex items-start hover:bg-muted ${active ? "bg-muted" : ""}`}
                          >
                            <button
                              type="button"
                              data-pedal-connection={index}
                              data-direction={direction}
                              data-duplicate={duplicate ? "true" : undefined}
                              aria-pressed={active}
                              className="flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-1.5 text-left"
                              onClick={() => setSelectedWire(index)}
                            >
                              <span className="flex items-center gap-1.5">
                                <span className={`text-sm ${connection.engaged ? "text-foreground" : "text-muted-foreground"}`}>
                                  {copy.title}
                                </span>
                                {duplicate ? (
                                  <span
                                    data-duplicate-chip=""
                                    className="rounded-full bg-destructive/15 px-1.5 py-px text-[9px] font-semibold tracking-wide text-destructive uppercase"
                                  >
                                    Duplicate
                                  </span>
                                ) : null}
                              </span>
                              <span className="text-[10px] text-muted-foreground">{copy.detail}</span>
                            </button>
                            {onRemove ? (
                              <button
                                type="button"
                                data-remove-panel-connection={index}
                                aria-label={removeLabel}
                                className="mt-1.5 mr-2 flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                                onClick={() => {
                                  if (onRemove(index)) connectionEdit.current = true;
                                }}
                              >
                                <X className="size-3" />
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          </aside>
        ) : null}
      </div>
      {liftedNode && benchLift ? (
        <div
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 opacity-90"
          style={{ left: benchLift.x, top: benchLift.y }}
        >
          {renderCard(liftedNode, { absolute: false, ports: false })}
        </div>
      ) : null}
      <ul className="sr-only">
        {connections.map((connection, index) => (
          <li key={`${connection.from}-${connection.to}-${index}`}>
            {connectorName(connectors, connection.from)} to {connectorName(connectors, connection.to)},{" "}
            {connection.engaged ? "engaged" : "bypassed"}
          </li>
        ))}
      </ul>
    </div>
  );
}
