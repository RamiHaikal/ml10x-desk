export const CONNECTION_NODE_WIDTH = 112;
export const CONNECTION_NODE_GAP_X = 64;
export const CONNECTION_NODE_GAP_Y = 20;
/** Horizontal gap between card columns after arrange (stereo pedals need room). */
export const CONNECTION_COLUMN_PITCH = 280;
/** Space left for wires between packed columns after arrange. */
export const CONNECTION_ARRANGE_GAP_X = 56;
/** Space between cards stacked in one packed column. */
export const CONNECTION_ARRANGE_GAP_Y = 16;
/** Vertical pitch between cards stacked in one column. */
export const CONNECTION_CARD_PITCH = 160;

/** Input, each loop tip then ring, then output. */
export const BOARD_GROUPS = [0, 1, 4, 9, 5, 10, 6, 11, 7, 12, 8, 13, 2, 3] as const;

const GROUP_ORDER = new Map<number, number>(BOARD_GROUPS.map((group, index) => [group, index]));

type Endpoint = {
  from: number;
  to: number;
};

type BoardSlot = { tipGroup: number; ringGroup: number | null };

function byBoardOrder(left: number, right: number) {
  return (GROUP_ORDER.get(left) ?? 99) - (GROUP_ORDER.get(right) ?? 99);
}

function isInputGroup(group: number) {
  return group === 0 || group === 1;
}

function isOutputGroup(group: number) {
  return group === 2 || group === 3;
}

function uniqueInOrder(groups: readonly number[]) {
  const seen = new Set<number>();
  const result: number[] = [];
  for (const group of groups) {
    if (seen.has(group)) continue;
    seen.add(group);
    result.push(group);
  }
  return result;
}

function portBias(group: number, nodes: readonly BoardSlot[]) {
  for (const node of nodes) {
    if (node.tipGroup === group) return 0;
    if (node.ringGroup === group) return 1;
  }
  return isInputGroup(group) || group === 2 || (group >= 4 && group <= 8) ? 0 : 1;
}

function cardIdForGroup(group: number, nodes: readonly BoardSlot[]) {
  for (const node of nodes) {
    if (node.tipGroup === group || node.ringGroup === group) return node.tipGroup;
  }
  return null;
}

/**
 * Keep Input in the first column and Output in the last so the board
 * always reads left-to-right as signal flow, even when a short path
 * would otherwise share a column with a longer parallel chain.
 */
function pinSignalEnds(layers: number[][]): number[][] {
  if (layers.length === 0) return layers;
  const inputs = uniqueInOrder(layers.flat().filter(isInputGroup));
  const outputs = uniqueInOrder(layers.flat().filter(isOutputGroup));
  const middle = layers
    .map((layer) => layer.filter((group) => !isInputGroup(group) && !isOutputGroup(group)))
    .filter((layer) => layer.length > 0);
  const pinned: number[][] = [];
  if (inputs.length > 0) pinned.push(inputs);
  pinned.push(...middle);
  if (outputs.length > 0) pinned.push(outputs);
  return pinned.length > 0 ? pinned : layers;
}

function neighborScore(group: number, neighbors: ReadonlyMap<number, readonly number[]>, rank: ReadonlyMap<number, number>) {
  const linked = neighbors.get(group) ?? [];
  const ranks = linked.map((item) => rank.get(item)).filter((value): value is number => value !== undefined);
  if (ranks.length === 0) return null;
  return ranks.reduce((sum, value) => sum + value, 0) / ranks.length;
}

/**
 * Within each column, put jacks fed by a higher (tip / L) neighbour above
 * those fed by a lower (ring / R) neighbour so parallel wires do not cross.
 */
function orderLayersToReduceCrossings(layers: number[][], connections: readonly Endpoint[]): number[][] {
  if (layers.length <= 1) return layers.map((layer) => [...layer]);

  const predecessors = new Map<number, number[]>();
  const successors = new Map<number, number[]>();
  for (const connection of connections) {
    if (connection.from === connection.to) continue;
    const incoming = predecessors.get(connection.to) ?? [];
    incoming.push(connection.from);
    predecessors.set(connection.to, incoming);
    const outgoing = successors.get(connection.from) ?? [];
    outgoing.push(connection.to);
    successors.set(connection.from, outgoing);
  }

  const ordered = layers.map((layer) => [...layer]);
  const rank = new Map<number, number>();

  function assignRanks(layer: readonly number[]) {
    layer.forEach((group, index) => {
      rank.set(group, index);
    });
  }

  function sortLayer(layer: number[], neighbors: ReadonlyMap<number, readonly number[]>) {
    layer.sort((left, right) => {
      const leftScore = neighborScore(left, neighbors, rank);
      const rightScore = neighborScore(right, neighbors, rank);
      if (leftScore !== null && rightScore !== null && leftScore !== rightScore) {
        return leftScore - rightScore;
      }
      if (leftScore !== null && rightScore === null) return -1;
      if (leftScore === null && rightScore !== null) return 1;
      return byBoardOrder(left, right);
    });
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let index = 0; index < ordered.length; index++) {
      if (index > 0) sortLayer(ordered[index], predecessors);
      assignRanks(ordered[index]);
    }
    for (let index = ordered.length - 1; index >= 0; index--) {
      if (index < ordered.length - 1) sortLayer(ordered[index], successors);
      assignRanks(ordered[index]);
    }
  }

  return ordered;
}

/** Columns of connection endpoints, sources on the left. A loop stays in the last column. */
export function connectionLayers(connections: readonly Endpoint[]): number[][] {
  const nodes = new Set<number>();
  const pending = new Map<number, Set<number>>();
  for (const connection of connections) {
    nodes.add(connection.from);
    nodes.add(connection.to);
    if (connection.from === connection.to) continue;
    const sources = pending.get(connection.to) ?? new Set<number>();
    sources.add(connection.from);
    pending.set(connection.to, sources);
  }

  const placed = new Set<number>();
  let frontier = [...nodes].filter((group) => (pending.get(group)?.size ?? 0) === 0).sort(byBoardOrder);
  const layers: number[][] = [];
  while (frontier.length > 0) {
    layers.push(frontier);
    const next: number[] = [];
    for (const group of frontier) {
      placed.add(group);
      for (const sources of pending.values()) {
        sources.delete(group);
      }
    }
    for (const group of nodes) {
      if (placed.has(group)) continue;
      if ((pending.get(group)?.size ?? 0) === 0) next.push(group);
    }
    frontier = next.sort(byBoardOrder);
  }

  const leftover = [...nodes].filter((group) => !placed.has(group)).sort(byBoardOrder);
  if (leftover.length > 0) layers.push(leftover);
  return orderLayersToReduceCrossings(pinSignalEnds(layers), connections);
}

export function layoutConnectionNodes(connections: readonly Endpoint[]): Record<number, { x: number; y: number }> {
  const positions: Record<number, { x: number; y: number }> = {};
  connectionLayers(connections).forEach((layer, column) => {
    layer.forEach((group, row) => {
      positions[group] = {
        x: 16 + column * (CONNECTION_NODE_WIDTH + CONNECTION_NODE_GAP_X),
        y: 16 + row * (120 + CONNECTION_NODE_GAP_Y),
      };
    });
  });
  return positions;
}

/** True when either side of the card is an endpoint in the preset. */
export function nodeInPreset(node: BoardSlot, connections: readonly Endpoint[]) {
  return connections.some(
    (connection) =>
      connection.from === node.tipGroup ||
      connection.to === node.tipGroup ||
      (node.ringGroup !== null && (connection.from === node.ringGroup || connection.to === node.ringGroup)),
  );
}

/**
 * Sort cards in a column by tip/L vs ring/R feed so parallel wires stay uncrossed.
 * Rank = average (sourceColumnRow + sourcePortBias).
 */
function sortCardsByPortFeed(
  cards: readonly number[],
  connections: readonly Endpoint[],
  nodes: readonly BoardSlot[],
  cardRank: ReadonlyMap<number, number>,
) {
  const groupToCard = new Map<number, number>();
  for (const node of nodes) {
    groupToCard.set(node.tipGroup, node.tipGroup);
    if (node.ringGroup !== null) groupToCard.set(node.ringGroup, node.tipGroup);
  }

  function score(card: number) {
    const ranks: number[] = [];
    for (const connection of connections) {
      if (cardIdForGroup(connection.to, nodes) !== card) continue;
      const sourceCard = groupToCard.get(connection.from);
      if (sourceCard === undefined) continue;
      const base = cardRank.get(sourceCard);
      if (base === undefined) continue;
      ranks.push(base + portBias(connection.from, nodes) * 0.25);
    }
    if (ranks.length === 0) return null;
    return ranks.reduce((sum, value) => sum + value, 0) / ranks.length;
  }

  return [...cards].sort((left, right) => {
    const leftScore = score(left);
    const rightScore = score(right);
    if (leftScore !== null && rightScore !== null && leftScore !== rightScore) {
      return leftScore - rightScore;
    }
    if (leftScore !== null && rightScore === null) return -1;
    if (leftScore === null && rightScore !== null) return 1;
    return byBoardOrder(left, right);
  });
}

/**
 * Place each board card (stereo tip+ring = one card) in signal-path columns
 * on a shared horizontal rail when a column has a single card — no staircase.
 */
export function layoutBoard(connections: readonly Endpoint[], nodes: readonly BoardSlot[]) {
  const groupToCard = new Map<number, number>();
  for (const node of nodes) {
    groupToCard.set(node.tipGroup, node.tipGroup);
    if (node.ringGroup !== null) groupToCard.set(node.ringGroup, node.tipGroup);
  }

  const cardEdges: Endpoint[] = [];
  const seen = new Set<string>();
  for (const connection of connections) {
    const from = groupToCard.get(connection.from);
    const to = groupToCard.get(connection.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}->${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cardEdges.push({ from, to });
  }

  const involved = new Set<number>();
  for (const edge of cardEdges) {
    involved.add(edge.from);
    involved.add(edge.to);
  }
  // Cards that only touch the graph via a jack still need a slot.
  for (const connection of connections) {
    const from = groupToCard.get(connection.from);
    const to = groupToCard.get(connection.to);
    if (from !== undefined) involved.add(from);
    if (to !== undefined) involved.add(to);
  }

  const layers = connectionLayers(cardEdges).map((layer) => layer.filter((card) => involved.has(card)));
  const filtered = layers.filter((layer) => layer.length > 0);

  // Pin input/output cards to the ends using tip groups (card ids).
  const pinned = pinSignalEnds(
    filtered.map((layer) =>
      layer.map((card) => {
        // pinSignalEnds keys off jack groups 0–3; card ids for those jacks are the tip groups.
        return card;
      }),
    ),
  );

  const cardRank = new Map<number, number>();
  const ordered = pinned.map((layer) => {
    const sorted = sortCardsByPortFeed(layer, connections, nodes, cardRank);
    sorted.forEach((card, row) => {
      cardRank.set(card, row);
    });
    return sorted;
  });

  // Second pass now that ranks exist for every column.
  const ranked = ordered.map((layer) => sortCardsByPortFeed(layer, connections, nodes, cardRank));
  ranked.forEach((layer) => {
    layer.forEach((card, row) => {
      cardRank.set(card, row);
    });
  });

  const positions: Record<number, { x: number; y: number }> = {};
  ranked.forEach((layer, column) => {
    const x = 16 + column * CONNECTION_COLUMN_PITCH;
    layer.forEach((card, row) => {
      // Single-card columns share the top rail so a simple chain stays in one line.
      positions[card] = {
        x,
        y: 16 + row * (CONNECTION_CARD_PITCH + CONNECTION_NODE_GAP_Y),
      };
    });
  });
  return positions;
}

/**
 * Shift card tops so each card's signal port lands on one horizontal rail.
 * A port that sits lower inside a taller card gets a higher top — otherwise
 * every card slams into the top edge and the wires stay stepped.
 */
export function alignedCardTops(portOffsets: Record<number, number>, minTop = 16) {
  const offsets = Object.values(portOffsets);
  const rail = minTop + (offsets.length > 0 ? Math.max(...offsets) : 0);
  const tops: Record<number, number> = {};
  for (const [id, offset] of Object.entries(portOffsets)) {
    tops[Number(id)] = rail - offset;
  }
  return tops;
}

/** Re-pack cards that share a column so row gaps from stereo jack pairs disappear. */
export function compactCardColumns(positions: Record<number, { x: number; y: number }>) {
  const byColumn = new Map<number, number[]>();
  for (const [key, point] of Object.entries(positions)) {
    const group = Number(key);
    const list = byColumn.get(point.x) ?? [];
    list.push(group);
    byColumn.set(point.x, list);
  }
  const next: Record<number, { x: number; y: number }> = {};
  for (const [x, groups] of byColumn) {
    groups.sort((left, right) => {
      const dy = (positions[left]?.y ?? 0) - (positions[right]?.y ?? 0);
      return dy !== 0 ? dy : left - right;
    });
    groups.forEach((group, row) => {
      next[group] = { x, y: 16 + row * (CONNECTION_CARD_PITCH + CONNECTION_NODE_GAP_Y) };
    });
  }
  return next;
}

/** Tip groups for cards that are not in the preset, in board order. */
export function unusedTipGroups(connections: readonly Endpoint[], nodes: readonly BoardSlot[]) {
  return [...nodes]
    .filter((node) => !nodeInPreset(node, connections))
    .sort((left, right) => byBoardOrder(left.tipGroup, right.tipGroup))
    .map((node) => node.tipGroup);
}

/**
 * The board curve leaves and enters on a horizontal tangent. Inset along x so the
 * arrowhead stays on the port when the straight chord is steeply diagonal.
 */
export function connectionArrowEnds(
  start: { x: number; y: number },
  end: { x: number; y: number },
  startInset = 6,
  endInset = 2,
) {
  const direction = end.x >= start.x ? 1 : -1;
  return {
    start: { x: start.x + direction * startInset, y: start.y },
    end: { x: end.x - direction * endInset, y: end.y },
  };
}

export function connectionArrow(start: { x: number; y: number }, end: { x: number; y: number }) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  // Longer horizontal reach when the vertical gap is large, so the hook into the port stays short.
  const bend = Math.max(42, Math.abs(dx) * 0.45, Math.min(120, Math.abs(dy) * 0.35));
  const direction = dx >= 0 ? 1 : -1;
  return `M ${start.x} ${start.y} C ${start.x + bend * direction} ${start.y}, ${end.x - bend * direction} ${end.y}, ${end.x} ${end.y}`;
}
