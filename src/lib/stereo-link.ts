import { connectorIdForGroup, groupForConnector } from "./ml10x-memory.ts";

export type StereoLink = { left: number; right: number };

export type StereoPair = {
  left: number;
  right: number;
  title: string;
  leftJack: string;
  rightJack: string;
};

export const STEREO_PAIRS: readonly StereoPair[] = [
  { left: 0, right: 1, title: "A", leftJack: "A tip", rightJack: "A ring" },
  { left: 2, right: 3, title: "B", leftJack: "B tip", rightJack: "B ring" },
  { left: 4, right: 5, title: "C", leftJack: "C tip", rightJack: "C ring" },
  { left: 6, right: 7, title: "D", leftJack: "D tip", rightJack: "D ring" },
  { left: 8, right: 9, title: "E", leftJack: "E tip", rightJack: "E ring" },
  { left: 10, right: 11, title: "Input", leftJack: "Input tip", rightJack: "Input ring" },
  { left: 12, right: 13, title: "Output", leftJack: "Output tip", rightJack: "Output ring" },
];

export type BoardNode = { tipGroup: number; ringGroup: number | null };

export { groupForConnector };

const CONNECTION_CARD_ORDER = [10, 11, 12, 13, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export function connectorsInCardOrder<T extends { id: number }>(connectors: readonly T[]) {
  return [...connectors].sort((left, right) => {
    const leftIndex = CONNECTION_CARD_ORDER.indexOf(left.id);
    const rightIndex = CONNECTION_CARD_ORDER.indexOf(right.id);
    return (leftIndex === -1 ? left.id + 100 : leftIndex) - (rightIndex === -1 ? right.id + 100 : rightIndex);
  });
}

export function connectionCardGroups<T extends { id: number }>(connectors: readonly T[]) {
  const ordered = connectorsInCardOrder(connectors);
  return {
    input: ordered.filter((connector) => connector.id === 10 || connector.id === 11),
    output: ordered.filter((connector) => connector.id === 12 || connector.id === 13),
    loops: ordered.filter((connector) => connector.id <= 9),
  };
}

export function stereoPairFor(connectorId: number) {
  return STEREO_PAIRS.find((pair) => pair.left === connectorId || pair.right === connectorId) ?? null;
}

/** Loop pairs A–E can be linked. Input and Output stay separate jacks. */
export function canLinkStereo(connectorId: number) {
  const pair = stereoPairFor(connectorId);
  return pair !== null && pair.left <= 9;
}

export function stereoPartner(connectorId: number) {
  const pair = stereoPairFor(connectorId);
  if (!pair) return null;
  return pair.left === connectorId ? pair.right : pair.left;
}

export function stereoLinksFromUnknown(value: unknown): StereoLink[] {
  if (!Array.isArray(value)) return [];
  const links: StereoLink[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { left?: unknown; right?: unknown };
    if (typeof record.left !== "number" || typeof record.right !== "number") continue;
    const pair = stereoPairFor(record.left);
    if (!pair || pair.left !== record.left || pair.right !== record.right) continue;
    if (links.some((link) => link.left === pair.left || link.right === pair.right)) continue;
    links.push({ left: pair.left, right: pair.right });
  }
  return links;
}

/** Identical chains and a chain on only one side can link immediately. Different chains need a choice. */
export function stereoChainChoice(leftIds: readonly string[], rightIds: readonly string[]): "left" | "right" | "ask" {
  const same = leftIds.length === rightIds.length && leftIds.every((id, index) => id === rightIds[index]);
  if (same || rightIds.length === 0) return "left";
  if (leftIds.length === 0) return "right";
  return "ask";
}

export function boardNodes(groups: readonly number[], links: readonly StereoLink[]): BoardNode[] {
  const present = new Set(groups);
  const emitted = new Set<number>();
  const nodes: BoardNode[] = [];
  for (const group of groups) {
    if (emitted.has(group)) continue;
    const connectorId = connectorIdForGroup(group);
    const link = connectorId === null ? undefined : links.find((item) => item.left === connectorId || item.right === connectorId);
    if (!link) {
      nodes.push({ tipGroup: group, ringGroup: null });
      emitted.add(group);
      continue;
    }
    const tipGroup = groupForConnector(link.left);
    const ringGroup = groupForConnector(link.right);
    if (tipGroup === null || ringGroup === null) {
      nodes.push({ tipGroup: group, ringGroup: null });
      emitted.add(group);
      continue;
    }
    if (!present.has(tipGroup) && !present.has(ringGroup)) continue;
    nodes.push({ tipGroup, ringGroup });
    emitted.add(tipGroup);
    emitted.add(ringGroup);
  }
  return nodes;
}

const SIDE_SUFFIX = /[\s\-_/.(]*\b(?:left|right|l|r|tip|ring)\b\)?\s*$/i;

/** A jack name without a trailing side word: "TimeLine Left" → "TimeLine". */
export function withoutSide(name: string) {
  const trimmed = name.trim();
  const base = trimmed.replace(SIDE_SUFFIX, "").trim();
  return base || trimmed;
}

/**
 * The label of a stereo card: the pedal's name, then "stereo".
 * The name is the part both jack names share once Left/Right (L/R, Tip/Ring) is dropped, or the one jack name
 * given; else the names of the pedal photos on the tip jack; else the pair's own name ("Loop C").
 */
export function stereoCardName(leftName: string, rightName: string, photoNames: readonly string[], leftConnectorId: number | null) {
  const left = leftName.trim() ? withoutSide(leftName) : "";
  const right = rightName.trim() ? withoutSide(rightName) : "";
  let name = "";
  if (left && right) {
    if (left.toLowerCase() === right.toLowerCase()) name = left;
  } else {
    name = left || right;
  }
  if (!name) name = photoNames.map((photo) => photo.trim()).filter(Boolean).join(" + ");
  if (!name) {
    const pair = STEREO_PAIRS.find((item) => item.left === leftConnectorId);
    name = pair ? (pair.left < 10 ? `Loop ${pair.title}` : pair.title) : "Loop";
  }
  return `${name} stereo`;
}
