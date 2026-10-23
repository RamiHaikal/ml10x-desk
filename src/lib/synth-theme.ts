export const SYNTH_THEME_KEY = "ml10x-desk.synth-theme";

/** Original skins. Names point at the synth-software look they follow, not copied assets. */
export const SYNTH_THEMES = [
  {
    id: "wavetable",
    name: "Wavetable",
    inspiredBy: "Serum",
    blurb: "Compact plugin window. Sora, underlined tabs, mono readouts.",
    swatches: ["#23272c", "#3ddec4", "#8dff7a"],
  },
  {
    id: "neon",
    name: "Neon",
    inspiredBy: "Massive",
    blurb: "Dense and square. Rajdhani, uppercase, square tabs.",
    swatches: ["#0a0a0a", "#ff5c00", "#e2ff3d"],
  },
  {
    id: "faceplate",
    name: "Faceplate",
    inspiredBy: "Moog and Arturia hardware apps",
    blurb: "Hardware panel. Condensed legends, chunky type, wood rails.",
    swatches: ["#1c1814", "#f3e6c8", "#ffb000"],
  },
  {
    id: "phosphor",
    name: "Phosphor",
    inspiredBy: "Roland Jupiter-style digital",
    blurb: "LCD menu. Monospace, text keys, a framed screen, scanlines.",
    swatches: ["#07141c", "#5dff6a", "#ff7a18"],
  },
] as const;

export type SynthThemeId = (typeof SYNTH_THEMES)[number]["id"];

export const DEFAULT_SYNTH_THEME: SynthThemeId = "wavetable";

const IDS = new Set<string>(SYNTH_THEMES.map((theme) => theme.id));

export function isSynthThemeId(value: string | null | undefined): value is SynthThemeId {
  return value != null && IDS.has(value);
}

let current: SynthThemeId = DEFAULT_SYNTH_THEME;
const listeners = new Set<() => void>();

function readStoredTheme(): SynthThemeId {
  try {
    const raw = window.localStorage.getItem(SYNTH_THEME_KEY);
    if (isSynthThemeId(raw)) return raw;
    if (raw) window.localStorage.removeItem(SYNTH_THEME_KEY);
  } catch {
    // Storage can be blocked. Fall through to the attribute set before paint.
  }
  const fromDom = document.documentElement.dataset.synth;
  if (isSynthThemeId(fromDom)) return fromDom;
  return DEFAULT_SYNTH_THEME;
}

function notify() {
  for (const listener of listeners) listener();
}

/** First client snapshot matches the server (default). Call once after mount. */
export function hydrateSynthTheme() {
  if (typeof window === "undefined") return;
  const stored = readStoredTheme();
  document.documentElement.dataset.synth = stored;
  if (stored === current) return;
  current = stored;
  notify();
}

export function subscribeSynthTheme(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSynthThemeSnapshot() {
  return current;
}

export function getSynthThemeServerSnapshot() {
  return DEFAULT_SYNTH_THEME;
}

export function synthThemeById(id: SynthThemeId) {
  return SYNTH_THEMES.find((theme) => theme.id === id) ?? SYNTH_THEMES[0];
}

export function applySynthTheme(id: SynthThemeId) {
  current = id;
  if (typeof document !== "undefined") document.documentElement.dataset.synth = id;
  try {
    window.localStorage.setItem(SYNTH_THEME_KEY, id);
  } catch {
    // The attribute still applies for this visit.
  }
  notify();
}
