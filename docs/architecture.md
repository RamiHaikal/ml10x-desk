# ML10X desk — architecture

Independent Next.js app for Rami Haikal’s Morningstar ML10X. It speaks the published PC/CC map for live control and an recovered editor SysEx session (model id `7`) to read and write device memory. It does **not** copy Morningstar’s editor, assets, or wording.

Work on Rami’s computer with the pedal plugged in. Cloud / remote agents cannot use Web MIDI against his hardware.

## Product surface (UI)

Single page (`src/app/page.tsx` → `Desk`). **App settings** holds a Style field that switches among four synth-software skins (Wavetable, Neon, Faceplate, Phosphor). The choice is stored in `localStorage` and applied before first paint. That tab stays available before Connect. **Connect** covers the desk with a loading overlay, reads the pedal, and opens Edit presets on the preset the unit is already using. Loops and Controller settings stay locked until that preset is on screen. The overlay then lifts.

| Tab | Role |
| --- | --- |
| **Connect** | On load, Web MIDI is probed so the output dropdown fills before Connect. Pick a device, then Connect. A loading overlay covers the desk until the active preset is on screen. MIDI channel is read from the pedal and used for live PC/CC; edit it under Controller settings. There is no channel picker on this tab. If the read fails, the overlay closes and the message stays on this tab. |
| **Edit presets** | Preset list from device memory, connection board, and a Name field for the open preset. The section tabs stay full height above the workspace. The workspace fills the rest of the viewable screen; the list and the board scroll inside it, and a tall board does not collapse the tabs. Save writes that name and the connections. After Connect, the board opens on the preset the pedal is already using. |
| **Loops** | Live CC engage / bypass / toggle for loops A–E tip/ring and all-loops (simple presets only) |
| **Controller settings** | One page, everything waits for Save. **MIDI & device** (MIDI channel, Device ID, Input split, Loop bypass panel) is a summary line that expands. **Jacks** is a table in signal order with a row per jack: pedal photo, Name, Screen (2-character short name), optional Send and Return names, and Spillover; loop pairs carry a Stereo pedal switch. Firmware, UUID, and port sit in a footer. Save writes device options, names, and spillover to the pedal and the pedal library (photos, stereo links) to SQLite, then reads the settings back: a match says saved, a different reply says the pedal kept different settings and leaves the form dirty, no reply says sent but unconfirmed. Discard drops pedal edits and reloads the library. Changing MIDI channel also updates the live PC/CC channel preference. |
| **App settings** | Style field for the four synth skins. The choice is local to this browser and does not need a pedal connection. |

`PedalConnection` wraps the desk: when an output is **ready** (Connect on the Connect tab) it opens a SysEx session, reads settings, the current bank’s names, and the active preset’s routing. The desk switches to Edit presets under the overlay and drops the overlay only once that preset’s board is visible. The session stays open until disconnect or page hide. `useWebMidi` probes ports on mount (`listed` / `empty`) so the dropdown is filled before Connect; Disconnect returns to `listed` without dropping MIDI access.

## Stack

- **Next.js 16** (App Router), **React 19**, **Tailwind 4**, **Base UI / shadcn-style** components under `src/components/ui/`
- Dev server: `npm run dev` → `http://127.0.0.1:4179` (also bound `0.0.0.0`). `allowedDevOrigins` includes `127.0.0.1` so hydration works when the host in the URL is not `localhost`.
- Desktop app: `npm run dist:win` builds Electron plus a private Next.js standalone server and a bundled Node binary, then copies that app to `%LOCALAPPDATA%\Programs\ML10X Desk` and adds a Start menu shortcut (**ML10X Desk**). The unpacked build stays at `dist-desktop/win-unpacked/`. `scripts/after-pack.cjs` copies `node_modules` into the standalone server because electron-builder omits that folder. The window listens on `127.0.0.1` (port 4179, or the next free port) and grants Web MIDI, including SysEx. `npm run desktop` opens that window from `desktop-build/` without copying it into Program files. `output: "standalone"` is enabled only when `DESKTOP_BUILD=1` (`scripts/build-desktop.mjs`). That script deletes `.next/server/route-cache` and `.next/cache` before the build so a saved page from an older compile cannot keep serving the previous stylesheet.
- Tests: Node’s built-in test runner (`npm test`) on pure modules under `src/lib/*.test.ts`
- Server-only persistence: Node `node:sqlite`. `npm run dev` uses `data/ml10x-desk.sqlite` in the project. The desktop app sets `ML10X_DATA_DIR` and uses `%APPDATA%\ML10X Desk\data\ml10x-desk.sqlite`. The first launch copies a seed of the project file when that file existed at build time and the app data file is not there yet. Later launches keep the app’s own file. Uninstall does not delete it.

## Folder map

```
src/
  app/
    page.tsx              # Desk
    layout.tsx            # fonts, metadata, synth-theme boot script
    globals.css           # synth skin tokens (data-synth)
    api/pedals/route.ts   # GET/PUT pedal library (SQLite)
    api/layouts/route.ts  # GET/PUT board arrangements (same SQLite file)
  components/
    desk.tsx              # tabs, PC/CC live controls, MIDI log
    synth-theme-bar.tsx   # Style field on App settings
    pedal-connection.tsx  # PedalConnection provider and usePedal
    preset-library.tsx    # presets workspace: bank list, preset list, Save, board host
    controller-settings.tsx # MIDI & device summary, jack table (names, screen name, spillover, stereo, photos)
    use-controller-draft.ts # draft state, Save, and Discard for Controller settings
    device-memory.tsx     # barrel re-exporting the three screens
    connection-board.tsx  # zoomable routing graph: state, gestures, wires
    jack-card.tsx         # one board card: ports, trace frame, bench variant
    pedal-picker.tsx      # one-line pedal button that opens the assign panel (search, generic photos)
    ui/                   # Button, Card, Tabs, Select, …
  hooks/
    use-web-midi.ts       # MIDIAccess, output select, send (no SysEx here)
    use-device-memory.ts  # React adapter: MIDI access, ports, UI state around Ml10xSession
  lib/
    ml10x-map.ts          # published PC/CC encode helpers
    ml10x-memory.ts       # SysEx framing, parse, build preset/settings payloads
    ml10x-session.ts      # transport-agnostic conversation: read, load, save, read-back verify
    api-input.ts          # request parsing for /api routes, tested without a Next context
    connection-layout.ts  # auto-layout for board nodes
    board-layout.ts       # saved arrangement shape (positions, bench, revision)
    board-layout-store.ts # browser cache plus sync with /api/layouts
    board-session.ts      # pure board decisions: placement, save restore, undo plan, randomize layout
    board-geometry.ts     # wire curve, midpoint, and hit-testing math
    board-selection.ts    # marquee / multi-drag helpers
    stereo-link.ts        # tip/ring stereo pairing for the board UI
    pedal-library.ts      # in-browser store + hydrate/flush to API
    pedal-database.ts     # SQLite schema read/write
    pedal-playground.ts   # optional Pedal Playground catalog fetch
    channel-preference.ts # localStorage MIDI channel
    synth-theme.ts        # synth skin ids and localStorage choice
    connection-names.ts   # which connector names show on the board
    generic-photos.ts     # local stock images under public/generics/
  types/
    node-sqlite.d.ts
data/
  ml10x-desk.sqlite       # pedal library and board arrangements (created at runtime)
docs/                     # this documentation set
electron/main.cjs         # desktop window, MIDI permission, private server
scripts/build-desktop.mjs # standalone Next build, bundled node, database seed
scripts/after-pack.cjs    # copy standalone node_modules into the packaged app
scripts/install-desktop.mjs # current-user install and Start menu shortcut
public/generics/          # stock pedal/jack images
```

## Two MIDI paths

### 1. Live PC/CC (`ml10x-map.ts` + `use-web-midi.ts`)

Used by the Loops tab. Channel is 1–16 (stored in `localStorage`, overwritten when SysEx reports the unit’s channel or when Controller settings saves a channel 1–16). It is not editable on the Connect tab; edit it under Controller settings (0 = Ignore MIDI on the pedal). Choosing a preset on Edit presets uses the editor session.

| Action | Message |
| --- | --- |
| All loops engage/bypass | CC 4, 127 / 0 |
| Loop engage/bypass | CC 10–19 |
| Loop toggle | CC 20–29 |

`ml10x-map.ts` still encodes bank select (CC 0), program change, scroll (CC 5/6), and mute (CC 7/8/9). The desk has no controls for those.

Loop CCs only affect the **current simple** preset, and only loops that are in that chain. Messages without an open output are logged as not sent (“Held” behavior in the UI).

### 2. Editor SysEx session (`ml10x-memory.ts` + `ml10x-session.ts` + `use-device-memory.ts`)

Manufacturer `00 21 24`, **model `7`**. Enter/leave session, select bank/preset, request parameter blocks, parse replies (7-bit length + XOR checksum). Used to:

- Read firmware, UUID, MIDI channel, globals, connector names, preset names and routing bodies
- Write connector names, spillover, and device globals (`saveConnectorNames` → `buildControllerSettings`), then request the settings block again and compare the fields the pedal sends back
- Write a preset’s name and connections (`savePreset` / `buildPreset`), then read that preset back before calling it saved

`ml10x-session.ts` owns the message order, waits, memory snapshot, and the read-back comparison, behind a `send(bytes)` transport and an injectable clock. `use-device-memory.ts` is the React adapter: it asks the browser for MIDI, picks ports, feeds replies into the session, and maps results to UI copy. The session is tested with a fake transport and fake clock in `ml10x-session.test.ts`; `ml10x-wire.test.ts` pins the outbound frames.

This path needs SysEx permission in the browser. It is **not** the published MC controller `0x70` API and **not** the MC8 Pro community SDK.

Protocol survey and gaps: [morningstar-protocol.md](morningstar-protocol.md). Implementation detail lives in `ml10x-memory.ts` comments and tests.

### Preset connection message

`buildPreset` updates the preset that is already open. The preset number is not in the message. Length bytes stay 0, matching the other editor messages from `buildMessage`. `savePreset` selects that bank and preset first, then sends the update.

- **Simple:** function `[6, 0, 127]`. The third byte is 127 because that is the Save. A 0 only changes the open view and is discarded when the preset is loaded again. A kept connection is stored under its source group as `[from, to, engaged ? 0 : 1]` (`0` engaged, `1` bypassed). A connection that starts at the input ring uses field 0 and a leading `1`, the same field the input tip uses. Each loop or output group that is not in the chain is cleared with `[group, 127]`.
- **Advanced:** function `[6, 2, 127]`. Field id is the destination jack. Data bytes are the sources. Jacks with no sources are omitted. Direction is source → fed jack. Simple direction is upstream → downstream. Output tip/ring **main** (normalize) uses fields 2/3; the **trail/sum** companion uses fields **14/15** (same split the official editor writes). `sumSlot` 0 ↔ field 2 or 3; `sumSlot` 1 ↔ field 14 or 15. Do not fill empty advanced jacks with `[127]`: that save crashed the unit and made it restart.
- Tip trails and ring trails are included when the desk already stored them. Field 32 is the preset name: up to 12 printable ASCII characters, the length the unit displays. Save sends the name from the Edit presets Name field, including when only the name changed. A simple update also sends the advanced flag as 0.
- Save upgrades to the advanced message when the draft needs it (`presetNeedsAdvanced`): any trail sum slot, a split (two outs from one jack), or a merge (two ins into one jack). A simple Save only stores one outgoing link per source, so a second Output sum feed would otherwise be dropped on the pedal.

`savePreset` then selects the preset again and compares the reply with the draft. It does not mark the preset saved just because `send` returned.

| Reply | UI |
| --- | --- |
| Connections match the draft, and the reply’s name matches or the reply omits the name | “Saved this preset on the pedal.” The preset list shows the name that was written. |
| Connections match, and the reply includes a different name | “Saved the connections. The pedal kept the previous name.” |
| No open session, busy, or the preset was never read | “Connect the pedal to store this preset on it.” |
| No body comes back, or the body still has the old connections | “The pedal still has the previous connections.” The draft stays so Save can be tried again. |

A simple preset stops at 16 connections. An advanced preset stops at 48. Duplicate and self connections are ignored. Confirmed on the unit: a deleted connection stays gone after Save and a reload.

A successful Save stores the name and wiring it replaced in `preset_revisions` (`data/ml10x-desk.sqlite`), up to 20 rows per bank and preset. A Save that only changes the preset name is kept. A second Save that replaces the same name and the same wiring does not add another row. **Earlier saves**, beside Save, lists those rows with the name, the time, and the connection count. Choosing one puts that name in the name field and that wiring on the board. Cards already on the board keep their places; a card the restored wiring uses comes back from the reserve bench, because a bench card has no ports and its wires could not be drawn. Save writes it to the pedal. That restore is one undoable edit. The list remains after a reload or a preset change.

## Connection board

Rendered on Edit presets once that preset’s body has been read, including a body with no connections. The board fills the height left in the Presets workspace, and the reserve bench and grid scroll inside that area. Wire positions are measured when the board has a real size, including the first time Connect reveals it. A measurement taken while the presets panel is still hidden is ignored and taken again when the board appears. Edits stay in a draft until Save. The Name field above the board is that same kind of draft: it edits the open preset’s name, and Save writes it with the wiring. On-screen copy stays minimal: **Undo** / **Redo**, a **Solid engaged · Dashed bypassed** legend next to **Arrange by signal path** / **Send unconnected to bench** / **Randomize all** / **Randomize selected** / **Clear connections**, plus load/error/save status. How-to (drag ports, bench, Output main/trail) is not spelled out in the UI — port `title` tooltips cover main vs trail.

The decisions a wrong move would cost a preset live in `board-session.ts` and are tested there: where cards start (`placeBoard`), what a finished Save restores (`saveRestorePlan`), what an earlier save puts back (`revisionPlan`), what Undo/Redo restores (`historyPlan`), and how a randomized board is packed (`randomizedBoard`). The wire curve, its midpoint, and hit-testing along it live in `board-geometry.ts` and are tested there too. The component keeps pointer gestures, measurement, and rendering.

- Every jack exists as a card: Input tip/ring, A–E tip/ring, Output tip/ring. A stereo link draws the tip and ring as one card with L and R ports. Input cards have only an out port (nothing feeds into them). Output cards have no out port — only two in ports for the jack’s summing circuit: **main** (merge icon, signals on this input are averaged) and **trail** (waveform icon, second sum input for spillover or a level boost). Dropping a wire onto either port sets `sumSlot` 0 or 1 on that connection.
- Jacks that are in the preset sit on the board in columns, sources on the left. Jacks that are not start on the **reserve bench** — a vertical column to the left of the board, one pedal per row (dashed cards, no ports). Drag a bench card onto the board to place it; drop an unconnected board card on the bench to park it. The dotted grid fills the visible board, so that drop lands anywhere in the panel. Placing a card beyond the pedals already there grows the grid, and the panel scrolls. **Arrange by signal path** places connected cards left-to-right, packs the columns tight (each column is as wide as its widest card plus a 56 px wire gap; stacked cards sit 16 px apart), and shifts each card so its signal port (not the card’s top corner) sits on one horizontal rail — a taller pedal moves up so its jack lines up with a shorter one. A second card in the same column stacks under the first. Dragging always moves only the card you grabbed. **Send unconnected to bench** moves every unused card off the board in one step. Connected cards cannot be benched.
- **Add** a connection by dragging from a right-hand dot onto another card. That appends `{ from, to, engaged: true }` (and `sumSlot` when the target is an Output).
- **Reconnect** by dragging the handle in the gap near either end of a wire (handles sit under cards so they do not block pedal moves): destination end retargets the input, source end changes the output. Drop on a valid port to replace that wire; drop on empty space to cancel.
- **Remove** by hovering near the curve until **×** appears at the middle, then clicking ×. While a wire is traced, **×** stays on that wire only — overlapping arrows do not show their own. **Clear connections** drops every wire in one step and leaves the cards where they are. Solid arrows are engaged. Dashed arrows are bypassed.
- **Trace** a connection by clicking its arrow (the pointer changes on the shaft; the ends stay the reconnect handles). That wire draws on top, thicker, with a halo, and a label at the middle names both ends. The other wires fade, and cards that are not on that wire fade too. The source card is marked **From** (blue) and the destination **To** (amber); a stereo card that is both ends reads **From · To**. The two jacks enlarge in those colors. On an Output, the label and the legend line add **main** or **trail**. The legend line also names the two ends while a wire is traced. **×** stays visible on the traced wire and is hidden on every other wire. Click that arrow again, click empty grid, press Escape, or click a card to clear it. Dragging that starts on an arrow does not marquee-select cards. Tracing is not an edit.
- **Pedal connections** open in a panel floating over the right side of the board when one card is selected, on the board or the reserve bench. The board keeps its width. The panel lists every wire **to** that pedal and every wire **from** it under two headings, **To this pedal** (amber) and **From this pedal** (blue), set larger than the rows beneath them. Each row names the other jack, engaged or bypassed, and main or trail when the wire lands on an Output. A route that appears more than once — the same source, destination, and Output sum input — is marked **Duplicate** on every copy. Engaged and bypassed copies of that route still count. Main and trail do not. A stereo card notes which side the wire uses. Click a row to trace that wire; the panel stays open. The × beside that name removes the wire. That removal is an undoable edit, and the panel stays on the same pedal. The panel header has a **Name on card** switch that hides or shows that card’s jack name (both jacks on a stereo card); it applies immediately and stores hidden ids in `ml10x-desk.connection-name-hidden`. A marquee that selects several cards does not open the panel. Close it with the panel’s ×, Escape, or a click on empty grid. Opening the panel is not an edit.
- **Randomize all** replaces the draft with a new routing that uses every loop, plus both inputs and both outputs. **Randomize selected** does the same using only the selected loop cards, including cards on the reserve bench, and parks every loop that was not selected. A stereo card brings both of its jacks. The button stays disabled until at least one loop is selected. Every path starts at an input and ends at an output: both inputs feed the chain, both outputs are fed, and every loop that was drawn sits between them. The roll adds splits, merges, and at least one trail sum input, so Save writes the advanced message. Each pair of jacks is linked once: an Output’s main and trail inputs never both take a wire from the same jack. A roll is kept only when no loop’s return can reach that loop’s send through the matrix switch. Ties on one sum input are undirected; main and trail stay separate nodes. The same test is repeated with each loop shorted in turn, so a parallel split that would howl if one branch were bypassed is discarded too. When Controller settings has Input split on, the two inputs are one source for that test. The cards that were drawn are packed the same way as **Arrange by signal path**: inputs on the left, outputs on the right, columns tight, signal ports on one rail. Nothing is written to the pedal until Save. Undo restores the previous wires and arrangement in one step.
- **Move** a card by dragging it. Each drag moves only that card, and it can pass the cards around it. Click a card to select it. Shift-click adds or removes that card, on the board or the reserve bench. Drag on empty grid to marquee-select; hold Shift while dragging to add those cards to the selection. A plain click on empty grid clears the selection.
- **Zoom** is 50–200% in steps of 25, default 100%, from the magnifier at the top right of the board. The level lasts for the visit only.
- **Undo** and **Redo** walk edits from this visit: wires added, removed, or reconnected, **Clear connections**, **Randomize all**, **Randomize selected**, card moves, bench transfers, **Arrange by signal path**, **Send unconnected to bench**, and restoring an earlier save. The floor is the board when the preset was opened. Undo can walk back past a Save to that floor; the board is unsaved again, and another Save writes the restored wiring to the pedal. Redo stops at the newest edit on the current branch. A successful Save leaves the stack in place, including edits from before that Save and any that were still ahead of it. An edit after Undo drops the abandoned redo branch. A failed Save leaves the stack as it was. Ctrl+Z undoes; Ctrl+Y or Ctrl+Shift+Z redoes (Cmd on a Mac). The shortcuts are ignored while a text field is focused. Zoom, marquee selection, and tracing a wire are not edits. Switching presets, or changing a stereo link, starts a fresh history. History lasts for the visit.
- Board positions and which cards are on the bench are stored per bank and preset in `data/ml10x-desk.sqlite` (`connection_layouts`). The browser keeps a copy under `ml10x-desk.connection-layout.v3.{bank}.{preset}` so the board can draw before that read returns. On open, the higher revision wins. A copy saved before revisions existed is uploaded when the database has none, and it replaces the database row when its positions differ. Older `v2` position-only keys are read once and treated as “bench every unused jack”. Nothing is written to the pedal.
- “Spillover” is the global connector spillover flag (SysEx field 33). The pedal stores `[high, low]` where the 14-bit value is `(high << 7) | low` and bit N is connector id N. The desk reads that on connect, edits loop connectors A–E tip/ring (ids 0–9, same surface as the official editor), and writes the mask with names on Save. Input and Output rows leave the Spillover cell empty. The control appears only when the pedal included field 33 in the reply; otherwise a short note explains why. Per-preset Output Spillover is separate (`tipTrails` / `ringTrails`).
- **Controller settings** (`controller-settings.tsx`, draft in `use-controller-draft.ts`). Everything on it waits for Save. The sticky bar counts unsaved changes; **Discard** drops pedal edits and reloads pedal photos and stereo links from the database (`revertPedalLibrary`). **MIDI & device** is a one-line summary that expands to the four options with help text taken from the ML10X manual (Loop bypass panel is not in the manual, and the help says so). **Jacks** is one table in signal order (Input, Loop A–E, Output): a group row per pair with a **Stereo pedal** switch on loops, then a Tip and a Ring row with a compact pedal picker (`PedalPicker`; one cell spanning both rows when the pair is stereo), Name, Screen (2-character short name), and Spillover. **Send & return names** are two extra columns behind a switch, shown automatically once one is edited. Name inputs look like plain text until hovered, show a character count while focused, use the default jack name as placeholder, and are tinted when edited. Column headers carry ⓘ tooltips. With Input split on, the Input group row notes that split applies to simple presets (tip feeds both sides, ring ignored) and that advanced presets use each input as wired. Tested on Rami’s unit: an advanced preset with Input tip and Input ring wired to separate outputs passes both signals with split on or off. Hiding a jack name on the board is done from the board’s pedal panel (**Name on card**), not here. Firmware, UUID, and port are a footer line. Device options map to SysEx fields 32 (MIDI channel, 0 = Ignore MIDI), 34 (Device ID, 0 = Omni), 35 (Input split), and 36 (Loop bypass panel). Name is field id = connector id (16 characters), Screen is id + 48 (2), Send id + 64 (16), Return id + 80 (16); Input and Output rows edit Name only and write their other values back unchanged. Stereo is not a MIDI message: turning it off keeps the photo on the tip and clears the ring’s chain; when tip and ring hold different pedals, the desk asks which one the stereo pedal is, with the pedal names as buttons. A link already stored for Input or Output still draws one board card.

## Pedal library (UI overlay, not on the pedal)

Users attach branded pedal photos (Pedal Playground catalog and/or local generics) to connectors, and can stereo-link loop tip/ring pairs (A–E) for layout. Input and Output cannot be linked.

- Client store: `pedal-library.ts` (subscribe/snapshot pattern for `useSyncExternalStore`)
- Persist: `PUT /api/pedals` → `pedal-database.ts` → `data/ml10x-desk.sqlite` (tables: `pedals`, `assignments`, `stereo_links`)
- Board arrangements are a separate table in that file (`connection_layouts`, via `GET`/`PUT /api/layouts`). Saving a layout does not rewrite the pedal library, and saving the library does not remove layouts.
- Earlier saves are another table in that file (`preset_revisions`, via `GET`/`POST /api/revisions`). A successful preset Save stores the name and wiring it replaced, including a Save that only changes the name. Saving a layout or the pedal library does not remove those rows.
- Dirty flag + `flushPedalLibrary()` so the board can save without blocking every drag
- `revertPedalLibrary()` reloads the stored copy and clears the dirty flag (Controller settings Discard)

This data is **desk-local**. It does not write photos or assignments into ML10X flash.

## Browser localStorage keys (non-exhaustive)

| Key pattern | Purpose |
| --- | --- |
| `ml10x-desk.output` | Last MIDI output id |
| Channel preference module | MIDI channel |
| `ml10x-desk.connection-layout.v3.{bank}.{preset}` | Browser copy of one preset’s board arrangement. The durable copy is `connection_layouts` in `data/ml10x-desk.sqlite` |
| Legacy `ml10x-desk.connection-layout.v2.{bank}.{preset}` | Position-only; migrated on read (unused jacks go to the bench) and uploaded with the v3 copy |
| `ml10x-desk.connection-name-hidden` | Connector ids whose name overlay is hidden on the board |
| `ml10x-desk.synth-theme` | Active synth skin (`wavetable`, `neon`, `faceplate`, `phosphor`). Default is `wavetable`. A stored Spectral or Modular id is dropped |
| Legacy `ml10x-desk.pedals` | Migrated into the SQLite-backed library |

## Design / UI notes

The desk is skinned as synth software, not a paper document. Four skins live in `globals.css` under `[data-synth]`. They share the shadcn color tokens, and each one also changes type, root size, control shape, and how the section tabs sit. `layout.tsx` runs a boot script that sets `data-synth` from `ml10x-desk.synth-theme` before paint. The Style field on App settings (`synth-theme-bar.tsx`) writes that key.

| Skin | Feel |
| --- | --- |
| Wavetable (default) | Serum-like plugin window. Sora at 15px, IBM Plex Mono readouts, full-width underlined tabs, faint grid |
| Neon | Massive-like and dense. Rajdhani uppercase at 14.5px, square tabs and style keys |
| Faceplate | Hardware panel. Barlow Condensed legends at 16.5px, centered Style field, wood rails |
| Phosphor | LCD menu. Share Tech Mono, framed screen, text keys, scanlines |

Prefer those tokens and the `data-desk-shell` / `data-desk-tabs` / `data-style-bar` hooks rather than hard-coded colors, so a skin still reaches type, placement, and the board traces.

## Out of scope unless Rami asks

- MC6 Pro editor (published `0x70` with model `0x06` is the starting point; full editor needs a capture)
- ML10X full backup/restore file format
- Decompiling or copying `editor.morningstar.io`
- Treating [benemon/morningstar-sdk](https://github.com/benemon/morningstar-sdk) (MC8 Pro) as support for ML10X or MC6 Pro

## Commands

```bash
npm install
npm run dev      # http://127.0.0.1:4179
npm test
npm run coverage
npm run lint
npm run build
npm run desktop      # window only, after desktop-build exists
npm run desktop:build
npm run dist:win     # build, then install for the current user (Start menu)
```

`npm test` and `npm run coverage` collect `src/lib/*.test.ts` by glob. The coverage gate (90% lines, 75% branches, 88% functions) measures every `src/lib` module the tests load; components and API routes are outside that denominator (their request parsing lives in `api-input.ts`, which is tested). Do not cache-bust a module import in a test (`?v=…`): V8 credits coverage to the first URL, so the real file would look untested. Split the test file when a store's module state needs a fresh start. `.github/workflows/ci.yml` runs install, test, coverage, lint, and build on Node 22 for every push to `main` and every pull request. `src/lib/ml10x-wire.test.ts` freezes the outbound wire frames and checks them with an XOR written in the test, not the production checksum, so an encoder regression is caught even though those frames are not hardware captures.

`npm run build` type-checks the app, so `tsconfig.json` keeps `allowImportingTsExtensions` on: the Node test runner imports modules as `./name.ts`, and those imports also appear in bundled modules. `npm run lint` reports the React Compiler rules (`react-hooks/refs`, `set-state-in-effect`, `immutability`, `preserve-manual-memoization`) as warnings because the compiler is not enabled; those reports are the work to do before turning it on.

## Doc maintenance

When behavior, APIs, storage, tabs, or protocol assumptions change, update this file and any other docs that would mislead the next agent. See `.cursor/rules/keep-docs-current.mdc`.
