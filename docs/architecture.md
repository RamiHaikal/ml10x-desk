# ML10X desk — architecture

Independent, open-source (MIT) Next.js and Electron app for the Morningstar ML10X. It uses a recovered editor SysEx session (model id `7`) to read and write device memory. It does **not** copy Morningstar’s editor, assets, or wording.

Work on a computer with the pedal plugged in. Cloud and remote agents cannot use Web MIDI against a pedal they cannot reach.

## Product surface (UI)

Single page (`src/app/page.tsx` → `Desk`). **App settings** holds a Style field that switches among four synth-software skins (Wavetable, Neon, Faceplate, Phosphor). The choice is stored in `localStorage` and applied before first paint. That tab stays available before Connect. **Connect** covers the desk with a loading overlay, reads the pedal, and opens Edit presets on the preset the unit is already using. Controller settings stays locked until that preset is on screen. The overlay then lifts.

| Tab | Role |
| --- | --- |
| **Connect** | On load, Web MIDI is probed so the output dropdown fills before Connect. Pick a device, then Connect. A loading overlay covers the desk until the active preset is on screen. MIDI channel is read from the pedal; edit it under Controller settings. There is no channel picker on this tab. If the read fails, the overlay closes and the message stays on this tab. |
| **Edit presets** | Preset list from device memory, connection board, and a Name field for the open preset. The section tabs stay full height above the workspace. The workspace fills the rest of the viewable screen; the list and the board scroll inside it, and a tall board does not collapse the tabs. Save writes that name and the connections. After Connect, the board opens on the preset the pedal is already using. |
| **Controller settings** | One page. What goes to the pedal waits for **Save to pedal**; photos and stereo links save themselves. **MIDI & device** (MIDI channel, Device ID, Input split, Loop bypass panel) is a summary line that expands. **Jacks** is a table in signal order with a row per jack: pedal photo, Name, Screen (2-character short name), optional Send and Return names, and Spillover; loop pairs carry a Stereo pedal switch. Firmware, UUID, and port sit in a footer. Save to pedal writes device options, names, and spillover, then reads the settings back: a match says saved, a different reply says the pedal kept different settings and leaves the form dirty, no reply says sent but unconfirmed. Discard drops those edits. Changing MIDI channel also updates the stored MIDI channel preference. |
| **App settings** | Style field for the four synth skins, Pedal photos (optional Pedal Playground search, off by default), backup and restore, Move pedals to other loops, and About (version, unofficial notice, data folder, problem link, third-party notices). The skin is local to this browser and does not need a pedal connection. A backup file can include the pedal, this desk, or both. |

`PedalConnection` wraps the desk: when an output is **ready** (Connect on the Connect tab) it opens a SysEx session, reads settings, the current bank’s names, and the active preset’s routing. The desk switches to Edit presets under the overlay and drops the overlay only once that preset’s board is visible. The session stays open until disconnect or page hide. `useWebMidi` probes ports on mount (`listed` / `empty`) so the dropdown is filled before Connect; Disconnect returns to `listed` without dropping MIDI access. Connect does not depend on the window being in front: the desktop window and `npm run dev:midi` turn off background throttling (a covered or minimized window otherwise slowed the read's timers and never ran the next frame, so Connect stayed on Read 141 messages), and the desk polls for the board on a timer as well as the next frame, which also covers a hidden browser tab. Connect gives up after 45 s with a message to replug the pedal, and logs what it was waiting for to the console. Closing the desktop window first asks the page to leave the pedal’s editor session (`window.ml10xDeskLeave`), waiting at most 1.5 s.

## Stack

- **Next.js 16** (App Router), **React 19**, **Tailwind 4**, **Base UI / shadcn-style** components under `src/components/ui/`
- Dev server: `npm run dev` → `http://127.0.0.1:4179` (this computer only, like the desktop app). `allowedDevOrigins` includes `127.0.0.1` so hydration works when the host in the URL is not `localhost`.
- Live checks: `npm run dev:midi` (`scripts/dev-midi-window.cjs`) opens a dev-only Electron window onto that server and grants `midi` and `midiSysex`, the same permission the installed app grants. It does not start a second server and it is not packaged. Remote debugging is `http://127.0.0.1:9229`. Cursor’s built-in browser has Web MIDI and refuses the permission, with no Allow button, so Connect for a feature check goes through this window. Select the ML10X, click Connect, and wait until Edit presets shows the preset the pedal is already using. Save, restore, and Controller settings writes run only when that write is the behavior under test.
- Desktop app: `npm run dist:win` builds Electron plus a private Next.js standalone server and a bundled Node binary, then copies that app to `%LOCALAPPDATA%\Programs\ML10X Desk` and adds a Start menu shortcut (**ML10X Desk**). The unpacked build stays at `dist-desktop/win-unpacked/`. `npm run dist:setup` builds the downloadable setup `dist-desktop/ML10X-Desk-Setup-<version>.exe`: an assisted NSIS wizard (just me or all users, install folder, Finish page that can start the app), listed in Settings > Apps. The per-user default folder is `%LOCALAPPDATA%\Programs\ML10X Desk`, the folder `dist:win` copies into, so `dist:win` updates an installed copy in place. Uninstall removes the program and leaves `%APPDATA%\ML10X Desk`. The setup is unsigned (`signExecutable: false`), so the exe still receives the product name and version, and SmartScreen will warn until a certificate is configured. `scripts/patch-electron-builder.cjs` changes two things in electron-builder 26 before packing, and stops the build if electron-builder no longer has the code it expects: it runs the uninstaller stub from the system temp folder with the full environment (on the maintainer’s PC any NSIS setup started from a second drive exits 2 with “Error writing temporary file”, while the same file runs from `C:`; the cause on that drive is not known), and it unpacks the app with `Nsis7z::ExtractWithCallback` between two hooks in `scripts/installer.nsh`. 7-Zip sets the progress bar from 0 to the top of its range; the hooks move the range so that fill starts where the install had got to, then end the range there so the copy that follows shows full. The line above the bar shows “Unpacking files: N%”, then “Copying files into the install folder…”. The Electron package holds only `electron/` and `package.json` (`build.files` excludes `node_modules`: the main process loads no npm package, and the server’s packages ship in the standalone bundle), and only the `en-US` Chromium locale (`electronLanguages`). The app, setup and uninstaller icon is `build/icon.ico`, generated by `npm run icon` (`scripts/make-icon.mjs`, run first by `dist:win` and `dist:setup`; `/build` is gitignored) from `assets/icon/icon.svg`, with the simpler `assets/icon/icon-small.svg` for 16–32 px. That keeps the setup near 137 MB and the install near 423 MB. A zip payload (`useZip`) is not used: electron-builder’s `nsisunz` plugin crashed partway through the unzip. `scripts/installer.nsh` deletes the standalone route cache after the setup copies files. `scripts/after-pack.cjs` copies `node_modules` into the standalone server because electron-builder omits that folder. The window listens on `127.0.0.1` (port 4179, or the next free port; it also asks whether something already answers there, because Windows lets `127.0.0.1` be bound on a port another program holds on every address). The port is part of the page’s origin, so another port means empty `localStorage`. The server ends when its stdin closes, so one left behind by a killed window does not hold the port. It and grants Web MIDI, including SysEx. `npm run desktop` opens that window from `desktop-build/` without copying it into Program files. `output: "standalone"` is enabled only when `DESKTOP_BUILD=1` (`scripts/build-desktop.mjs`). That script deletes `.next/server/route-cache` and `.next/cache` before the build so a saved page from an older compile cannot keep serving the previous screen. The installer also deletes `%LOCALAPPDATA%\Programs\ML10X Desk\resources\standalone\.next\server\route-cache` before copying, because that copy leaves files from the previous install in place and Next serves that saved page ahead of the one just built.
- Tests: Node’s built-in test runner (`npm test`) on pure modules under `src/lib/*.test.ts`
- macOS desktop app (first tried on a Mac by the maintainer on 2026-12-20, 0.9.6-beta): `npm run dist:mac` packs the same bundle as a `.dmg` per architecture (`mac` in `package.json`: ad-hoc signature `"identity": "-"`, `hardenedRuntime: false`, icon `build/icon-mac.png` at 1024 px from `npm run icon`). The bundled server binary is `resources/node/node` (`node.exe` on Windows), and `scripts/after-pack.cjs` copies `node_modules` into `ML10X Desk.app/Contents/Resources/standalone`. Data lives in `~/Library/Application Support/ML10X Desk`. `electron/main.cjs` sets a macOS menu (app, Edit, Window) and stops the server on `will-quit` instead of `before-quit`, because Cmd+Q fires `before-quit` before the close guard can cancel. `electronLanguages` lists `en` as well as `en-US`, which is the name of the macOS locale folder.
- Server-only persistence: Node `node:sqlite`. `npm run dev` uses `data/ml10x-desk.sqlite` in the project. The desktop app sets `ML10X_DATA_DIR` and uses `%APPDATA%\ML10X Desk\data\ml10x-desk.sqlite`. A `dist:win` first launch copies a seed of the project file when that file existed at build time and the app data file is not there yet. `dist:setup` passes `--release` and does not copy that file, so a new install creates an empty database. `next.config.ts` leaves `data`, `dist-desktop`, `desktop-build` and every `.sqlite` file out of the standalone trace (the database path comes from `process.cwd()`, so the tracer pulls in project folders), and `scripts/build-desktop.mjs` stops the build if the server bundle still holds any of them. Later launches keep the app’s own file. Uninstall does not delete it.

## Folder map

```
src/
  app/
    page.tsx              # Desk
    layout.tsx            # fonts, metadata, synth-theme boot script
    globals.css           # synth skin tokens (data-synth)
    api/pedals/route.ts   # GET/PUT pedal library (SQLite)
    api/layouts/route.ts  # GET/PUT board arrangements (same SQLite file)
    api/backup/route.ts   # GET/PUT the local half of a desk backup (same SQLite file)
  components/
    desk.tsx              # section tabs and Connect overlay
    synth-theme-bar.tsx   # Style field on App settings
    backup-restore.tsx    # Save and restore a desk backup file
    move-pedals.tsx       # Move pedals to other loops: renumber every preset after rewiring the board
    about-desk.tsx        # About card on App settings
    pedal-photo-search-setting.tsx # Pedal photos card: online search switch and credit
    first-write-gate.tsx  # one-time question before the first Save to the pedal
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
    pedal-photo-search.ts # on/off switch for that search (localStorage, off by default)
    channel-preference.ts # localStorage MIDI channel
    synth-theme.ts        # synth skin ids and localStorage choice
    desk-backup.ts        # backup file shape (pedal section and local section)
    loop-migration.ts     # loop renumbering applied to a backup (presets, names, spillover, desk)
    connection-names.ts   # which connector names show on the board
    generic-photos.ts     # drawn generic images under public/generics/
  types/
    node-sqlite.d.ts
data/
  ml10x-desk.sqlite       # pedal library and board arrangements (created at runtime)
docs/                     # this documentation set
electron/main.cjs         # desktop window, MIDI permission, private server
scripts/dev-midi-window.cjs # dev-only window: MIDI grant, dev server, remote debugging
scripts/build-desktop.mjs # standalone Next build, bundled node, database seed
scripts/after-pack.cjs    # copy standalone node_modules into the packaged app
scripts/install-desktop.mjs # current-user copy install and Start menu shortcut
scripts/installer.nsh     # setup hook: drop a stale Next route cache after install
scripts/make-icon.mjs     # assets/icon/*.svg -> build/icon.ico and build/icon.png
scripts/patch-electron-builder.cjs # NSIS uninstaller stub from temp; 7-Zip unpack keeps the bar moving forward
public/generics/          # generic guitar and plug images, rendered from assets/generics/*.svg by npm run generics (drawn for this project; the .jpg paths stay because saved libraries point at them)
```

## Two MIDI paths

### 1. Published PC/CC map (`ml10x-map.ts`)

The desk has no live-control tab. `ml10x-map.ts` still encodes the published map (bank select, program change, all-loops CC 4, scroll, mute, per-loop engage CC 10–19, toggle CC 20–29) and tests cover that encoder. Nothing on the page sends those messages. Channel 1–16 stays in `localStorage`, overwritten when SysEx reports the unit’s channel or when Controller settings saves a channel 1–16. Edit it under Controller settings (0 = Ignore MIDI on the pedal). Choosing a preset on Edit presets uses the editor session.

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
- **Advanced bypass:** field 19, three 7-bit bytes, low byte first. Bit N is jack N in the same numbering as fields 0–13 (Input tip 0, Input ring 1, Output tip 2, Output ring 3, A–E tip 4–8, A–E ring 9–13), and a **set bit is off**. A set Input or Output bit silences the preset. The desk edits loop bits only and writes the rest as 0. The field is sent only when the draft changed it or the preset is turning advanced (an empty slot holds all bits set); left out, the pedal keeps its mask. If the read-back differs, Save says the pedal kept its previous bypass. Advanced links carry no bypass flag and read back as engaged, so when wiring turns advanced `settleBypass` moves the flags on its links into this mask, and back onto the links if it turns simple again before the Save.
- **Loop bypass panel (settings field 36) overrides field 19.** On, the pedal keeps one live bypass state across preset changes and ignores the saved mask. Off, each preset loads its own. Confirmed by ear on firmware 1.2.0.251124441, with A ring (bit 9) in an advanced preset.
- **Live bypass:** `sendLoopBypass` sends the published CC 10–19 (0 bypass, 127 engage) on the pedal's channel. It works in advanced presets on that firmware. The pedal sends no state back, so the desk does not show one.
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
- **A press that moves less than 4 px is a click.** It selects the card, moves nothing, and adds no undo step.
- **Add** a connection by dragging from a right-hand dot onto another card. That appends `{ from, to, engaged: true }` (and `sumSlot` when the target is an Output).
- **Reconnect** by dragging the handle in the gap near either end of a wire (handles sit under cards so they do not block pedal moves): destination end retargets the input, source end changes the output. Drop on a valid port to replace that wire; drop on empty space to cancel.
- **Remove** by hovering near the curve until **×** appears at the middle, then clicking ×. While a wire is traced, **×** stays on that wire only — overlapping arrows do not show their own. **Clear connections** drops every wire in one step and leaves the cards where they are. Solid arrows are engaged. Dashed arrows are bypassed.
- **Trace** a connection by clicking its arrow (the pointer changes on the shaft; the ends stay the reconnect handles). That wire draws on top, thicker, with a halo, and a label at the middle names both ends. The other wires fade, and cards that are not on that wire fade too. The source card is marked **From** (blue) and the destination **To** (amber); a stereo card that is both ends reads **From · To**. The two jacks enlarge in those colors. On an Output, the label and the legend line add **main** or **trail**. The legend line also names the two ends while a wire is traced. **×** stays visible on the traced wire and is hidden on every other wire. Click that arrow again, click empty grid, press Escape, or click a card to clear it. Dragging that starts on an arrow does not marquee-select cards. Tracing is not an edit.
- **Pedal connections** open in a panel floating over the right side of the board when one card is selected, on the board or the reserve bench. The board keeps its width. The panel lists every wire **to** that pedal and every wire **from** it under two headings, **To this pedal** (amber) and **From this pedal** (blue), set larger than the rows beneath them. Each row names the other jack, engaged or bypassed, and main or trail when the wire lands on an Output. A route that appears more than once — the same source, destination, and Output sum input — is marked **Duplicate** on every copy. Engaged and bypassed copies of that route still count. Main and trail do not. A stereo card notes which side the wire uses. Click a row to trace that wire; the panel stays open. The × beside that name removes the wire. That removal is an undoable edit, and the panel stays on the same pedal. The panel header has a **Name on card** switch that hides or shows that card’s jack name (both jacks on a stereo card); it applies immediately and stores hidden ids in `ml10x-desk.connection-name-hidden`. A marquee that selects several cards does not open the panel. Close it with the panel’s ×, Escape, or a click on empty grid. Opening the panel is not an edit.
- **Bypass** sits at the top of that panel for loop cards (`loop-bypass.tsx`), one row per jack. **On in this preset** (switch on = loop on, off = saved as bypassed) is part of the draft: undoable, written by Save, advanced presets only. **On now** sends the live CC at once and stores nothing. The same live switch sits on the top edge of every connected loop card (`jack-card.tsx`), so the card keeps its size and ports; a stereo card switches both jacks, the photo dims while a loop is off, and a warning triangle shows when bypassing it could cause feedback. Clicking it does not select the card or make an undo step. The pedal never reports its live state, so `use-device-memory.ts` records what the desk last sent (`ml10x-desk.live-bypass` in localStorage). When the Loop bypass panel setting is off, loading or saving a preset replaces that record with the preset's saved bypass (`liveBypassAfterLoad`). Connecting does not reload the preset, so the record is kept if the pedal is still on the preset it was made on. A change made on the pedal or by another controller is not seen. While the pedal's Loop bypass panel setting is on, the saved switch has no effect and reads “(not in use)”; the ⓘ beside each switch explains it. A warning appears when bypassing the loop, together with the loops already saved as bypassed, lets another loop feed itself (`bypassFeedsBack`). Earlier saves do not keep the bypass.
- **Randomize all** replaces the draft with a new routing that uses every loop, plus both inputs and both outputs. **Randomize selected** does the same using only the selected loop cards, including cards on the reserve bench, and parks every loop that was not selected. A stereo card brings both of its jacks. The button stays disabled until at least one loop is selected. Every path starts at an input and ends at an output: both inputs feed the chain, both outputs are fed, and every loop that was drawn sits between them. The roll adds splits, merges, and at least one trail sum input, so Save writes the advanced message. Each pair of jacks is linked once: an Output’s main and trail inputs never both take a wire from the same jack. A roll is kept only when no loop’s return can reach that loop’s send through the matrix switch. Ties on one sum input are undirected; main and trail stay separate nodes. The same test is repeated with each loop shorted in turn, so a parallel split that would howl if one branch were bypassed is discarded too. When Controller settings has Input split on, the two inputs are one source for that test. The cards that were drawn are packed the same way as **Arrange by signal path**: inputs on the left, outputs on the right, columns tight, signal ports on one rail. Nothing is written to the pedal until Save. Undo restores the previous wires and arrangement in one step.
- **Move** a card by dragging it. Each drag moves only that card, and it can pass the cards around it. Click a card to select it. Shift-click adds or removes that card, on the board or the reserve bench. Drag on empty grid to marquee-select; hold Shift while dragging to add those cards to the selection. A plain click on empty grid clears the selection.
- **Unsaved edits** to a preset (wiring, name, saved bypass) are kept in memory per pedal and preset (`src/lib/preset-drafts.ts`) while other presets are open and while the pedal is disconnected, and come back when that preset is opened again. The preset list marks them with a dot. They are not sent to the pedal until **Save to pedal**, so the pedal plays the stored version. **Discard** puts the stored preset back as one undoable edit.
- **Closing** the desktop window asks `window.ml10xDeskCloseState` what is unsaved (`close-guard.tsx`: drafts, Controller settings, photos that failed to save). **Save** writes all of it, opening each edited preset first, and the window stays open if anything fails; **Don't save** closes; **Cancel** stays. While a restore is running it asks **Keep open** or **Close anyway** instead. A page that does not answer within 1.5 s may close. A browser tab uses `beforeunload`.
- **Zoom** is 50–200% in steps of 25, default 100%, from the magnifier at the bottom right of the board, clear of the cards' live switches. The level lasts for the visit only.
- **Undo** and **Redo** walk edits to the open preset: its name (typing is one step, however many keys), wires added, removed, or reconnected, **Clear connections**, **Randomize all**, **Randomize selected**, card moves, bench transfers, **Arrange by signal path**, **Send unconnected to bench**, restoring an earlier save, and **Discard** (name, wiring, and bypass in one step). Each preset has its own history (`board-history.ts`, in memory, newest 200 steps), kept while other presets are open and across a disconnect, and ended by closing the window. It is picked up again only when its current step matches the board, so a preset changed elsewhere starts fresh, as does every preset after a desk restore. The floor is the board when the preset was first opened. Undo can walk back past a Save to that floor; the board is unsaved again, and another Save writes the restored wiring to the pedal. Redo stops at the newest edit on the current branch. A successful Save leaves the stack in place, including edits from before that Save and any that were still ahead of it. An edit after Undo drops the abandoned redo branch. A failed Save leaves the stack as it was. Ctrl+Z undoes; Ctrl+Y or Ctrl+Shift+Z redoes (Cmd on a Mac). The shortcuts work in the Name field, and are ignored in other text fields and while another tab is open. Undo and Redo wait while a Save is running. Zoom, marquee selection, and tracing a wire are not edits, and neither is **On now**, which acts on the pedal at once. Changing a stereo link keeps the history and refits each step to the cards there are now.
- Board positions and which cards are on the bench are stored per bank and preset in `data/ml10x-desk.sqlite` (`connection_layouts`). The browser keeps a copy under `ml10x-desk.connection-layout.v3.{bank}.{preset}` so the board can draw before that read returns. On open, the higher revision wins. A copy saved before revisions existed is uploaded when the database has none, and it replaces the database row when its positions differ. Older `v2` position-only keys are read once and treated as “bench every unused jack”. Nothing is written to the pedal.
- “Spillover” is the global connector spillover flag (SysEx field 33). The pedal stores `[high, low]` where the 14-bit value is `(high << 7) | low` and bit N is connector id N. The desk reads that on connect, edits loop connectors A–E tip/ring (ids 0–9, same surface as the official editor), and writes the mask with names on Save. Input and Output rows leave the Spillover cell empty. The control appears only when the pedal included field 33 in the reply; otherwise a short note explains why. Per-preset Output Spillover is separate (`tipTrails` / `ringTrails`).
- **Controller settings** (`controller-settings.tsx`, draft in `use-controller-draft.ts`). Names, screen names, spillover, and device options wait for **Save to pedal**; the sticky bar counts them and **Discard** drops them. Pedal photos and stereo links are stored only on this computer, so each edit is written to the database at once (`savePedalLibrary`, started by `close-guard.tsx`). A failed write shows in red with **Try again**, and nothing is written until the stored library has been read, so a failed read cannot replace it with less. Edits made before that read finishes are repeated on the stored library when it arrives. Unsaved names and options survive a disconnect, but are dropped, with a message, when a pedal with another UUID connects. **MIDI & device** is a one-line summary that expands to the four options with help text taken from the ML10X manual (Loop bypass panel is not in the manual, and the help says so). **Jacks** is one table in signal order (Input, Loop A–E, Output): a group row per pair with a **Stereo pedal** switch on loops, then a Tip and a Ring row with a compact pedal picker (`PedalPicker`; one cell spanning both rows when the pair is stereo), Name, Screen (2-character short name), and Spillover. **Send & return names** are two extra columns behind a switch, shown automatically once one is edited. Name inputs look like plain text until hovered, show a character count while focused, use the default jack name as placeholder, and are tinted when edited. Column headers carry ⓘ tooltips. With Input split on, the Input group row notes that split applies to simple presets (tip feeds both sides, ring ignored) and that advanced presets use each input as wired. Tested on the maintainer’s unit: an advanced preset with Input tip and Input ring wired to separate outputs passes both signals with split on or off. Hiding a jack name on the board is done from the board’s pedal panel (**Name on card**), not here. Firmware, UUID, and port are a footer line. Device options map to SysEx fields 32 (MIDI channel, 0 = Ignore MIDI), 34 (Device ID, 0 = Omni), 35 (Input split), and 36 (Loop bypass panel). Name is field id = connector id (16 characters), Screen is id + 48 (2), Send id + 64 (16), Return id + 80 (16); Input and Output rows edit Name only and write their other values back unchanged. Stereo is not a MIDI message: turning it off keeps the photo on the tip and clears the ring’s chain; when tip and ring hold different pedals, the desk asks which one the stereo pedal is, with the pedal names as buttons. A link already stored for Input or Output still draws one board card.

## Pedal library (UI overlay, not on the pedal)

Users attach branded pedal photos (Pedal Playground catalog and/or local generics) to connectors, and can stereo-link loop tip/ring pairs (A–E) for layout. Input and Output cannot be linked.

- Client store: `pedal-library.ts` (subscribe/snapshot pattern for `useSyncExternalStore`)
- Persist: `PUT /api/pedals` → `pedal-database.ts` → `data/ml10x-desk.sqlite` (tables: `pedals`, `assignments`, `stereo_links`)
- Board arrangements are a separate table in that file (`connection_layouts`, via `GET`/`PUT /api/layouts`). Saving a layout does not rewrite the pedal library, and saving the library does not remove layouts.
- Earlier saves are another table in that file (`preset_revisions`, via `GET`/`POST /api/revisions`). A successful preset Save stores the name and wiring it replaced, including a Save that only changes the name. Saving a layout or the pedal library does not remove those rows.
- Each edit marks the library dirty and `savePedalLibrary()` writes it at once, repeating until no edit is left over
- `revertPedalLibrary()` reloads the stored copy and clears the dirty flag (only when the first read failed and the user presses Try again)

This data is **desk-local**. It does not write photos or assignments into ML10X flash.

## Backup and restore

A Pedal photos card turns on “Search pedal photos online” (`ml10x-desk.pedal-photo-search` = `on` in localStorage, off by default, `src/lib/pedal-photo-search.ts`). Only then does the jack table’s pedal search download the Pedal Playground catalog; the card, the search list, and the third-party notices credit Pedal Playground and its contributors. Off, the search box takes a pedal name for your own photo, and generic photos still work. An About card shows the version (from `package.json`), says the desk is unofficial and not Morningstar’s, lists the data folder and server log in the desktop app (Open data folder), and links to GitHub issues (Report a problem) and, in the desktop app, `/third-party-notices.txt`, which `scripts/third-party-notices.mjs` writes during the desktop build from the server’s packages, Node, and the fonts. The first Save that writes the pedal (Edit presets or Controller settings) shows a question beside the button: Save to the pedal, Back up first (opens App settings), or Cancel. Only Save to the pedal records the answer (`ml10x-desk.first-write-acknowledged` in localStorage), so it is asked once per install.

App settings saves and restores a JSON file with `format: "ml10x-desk-backup"` and `version: 1`. It is this desk’s file. It does not open in the Morningstar editor, and a Morningstar backup does not open here. A Morningstar export is about 160 KB: `presetData` (4 banks × 128 presets), `controllerData`, and a hash. Each of their presets stores wiring as `matrixArray` (16 destinations, three bytes each), a `bypass` number, and `tipT` / `ringT`.

The file has two sections. Either one can be missing.

- **Pedal.** Controller settings (channel, Device ID, Input split, Loop bypass panel, connector names, short names, send and return names, spillover) and every preset slot the walk read. Firmware and UUID are stored so the restore screen can say which unit the file came from. They are not written back. **Save a backup** reads them only when “Include the pedal” is checked and Connect has already shown the current preset. The desktop window opens its save dialog as soon as Save a backup is clicked, then writes that file after the dump. A browser save goes to the Downloads folder without a prompt. **Save a backup** sends the same request as the official editor’s Backup button (function `[0, 32]`). The pedal shows Data dump backup and streams every preset (function kind `7`, preset then bank). The last message is kind `7` sub `2`. Each preset message carries the wiring in fields 48–63: the pedal's switching matrix, one 3-byte row per destination and one bit per source, both in the pedal's own order, not jack numbers (`DUMP_ROW_FOR_GROUP`, `DUMP_TRAIL_ROW_FOR_OUTPUT`, `DUMP_BIT_FOR_GROUP` in `ml10x-memory.ts`; Output tip is row 8 and Input tip bit 2, for example). That order was recovered on the unit by comparing the masks with the source lists a preset select returns for the same presets. Earlier versions read row N as jack N, so the wires it showed from a dump were wrong; the masks themselves were always stored and written back unchanged, trails in fields 16 and 17 (a 2-byte field whose first byte is 0 means 127), bypass in field 19, the advanced flag in field 20, and the name in field 32. The file keeps those masks and the wires read from them. Files saved before the matrix order was known list wrong wires next to correct masks; restore writes the masks. A slot missing from that stream (the pedal drops one of the 512 now and then) is read on its own before the file is saved. Reading it can change bank, which keeps the pedal busy for about 5.1 s; it answers a preset select only after that, so every wait for a preset allows for it (`SESSION_TIMING.bankChange`). The board stays on the preset that was already open (`Ml10xSession.openPreset`, the last one the pedal was told to open), and that preset is selected again when the dump finishes. Progress stays visible, and Stop shows while the pedal is sending or receiving; it can be pressed once, and is ignored when nothing is running. The pedal cannot be interrupted during a backup: it sends the rest (about 20 s for all 512 presets) and answers nothing else until then, so Stop says so and waits for the end before the desk loads a preset again. When every slot still has its dump mask, restore sends function `[8, 0]`, waits for the pedal’s kind `8` sub `2`, and sends one preset message per reply (function `[8, 2]`, bank and preset in the later function bytes, masks in fields 48–63). A reply that arrived before that message was sent is not used for the next one. The next reply carries controller settings (kind `6` sub `1`). The reply after that sends function `[8, 1]`, and the pedal answers kind `8` sub `1`. That last reply can arrive while the pedal is still storing, so the desk waits up to 20 seconds. The pedal shows Receiving data dump during that upload. App settings keeps the MIDI log of the upload (each `OUT` the desk sent and each `IN` the pedal sent). Copy writes that log through the desktop app’s clipboard; the page clipboard is blocked in that window. A browser copy uses the page clipboard. A file saved before those masks were kept still writes settings, reads them back, and writes each preset with the read-back Save, including its bypass. An advanced preset whose file has no bypass is written with every jack on, because an empty slot holds all of them off. Once a restore has written anything, the picked file is cleared and Restore goes back to Choose a backup file, with the result on the status line. After any restore, finished or not, the desk forgets the presets it had read, reads the open bank’s names again, and reopens the same preset. The first missed reply stops the restore; slots already written stay written. Take a Morningstar editor backup before the first full write on hardware.
- **Desk.** Pedal photos, jack assignments, stereo links, board layouts, and earlier saves, from `data/ml10x-desk.sqlite` through `GET`/`PUT /api/backup`. The browser adds the synth skin and hidden jack names. Restore replaces those SQLite tables, writes the skin and hidden names, and replaces the cached board layouts (`ml10x-desk.connection-layout.v3.*` and `v2`) in the open page. The MIDI session stays connected. The last MIDI port is not in the file.

Restoring the pedal runs first. The desk section is applied after that, in the open page, so the pedal connection stays up.

### Move pedals to other loops

A card under Backup and restore (`move-pedals.tsx`, logic in `loop-migration.ts`, tested there) for when the pedals on the physical board change loops. Presets name loops by number, so without it each preset would route through whatever pedal now sits on that loop. It needs the pedal connected, no unsaved preset drafts, and no unsaved Controller settings or photos.

1. **Read and back up** runs the full backup read (`[0, 32]` dump) and saves an `ml10x-desk-backup` file with the pedal and the desk. Every slot must carry its dump matrix, or nothing starts. That file is the undo: restoring it puts the old layout back.
2. A table lists each loop jack as the jack table shows it before the move (pedal photos, else its name on the pedal, else Empty), with a **Now on** picker. A stereo-linked loop is one row and picks a loop; a mono jack picks a jack. Picking a jack or loop that is taken swaps the two, so the move is always a complete reshuffle of the ten loop jacks. A mono pedal cannot take a jack a stereo pedal holds. Input and Output never move.
3. **Move pedals…** asks once, then applies the move to the read: each loop's send row and return bit in the dump matrix go to the row and bit of the loop it lands on (Input, Output, the trail rows, and unknown rows and bits stay), saved bypass bits 4–13 (other bits kept), the connections list, connector names and send/return names (by connector id; the 2-character screen names stay on their jack unless **Move screen names with the pedals** is on, because the pedal shows them for the loops a preset turns on and they are often jack labels such as A+), spillover bits, photo assignments, stereo links, board layout positions and bench, earlier saves, and hidden jack names. Each moved preset is checked against its source before anything is sent. The pedal is written with the normal full restore upload, the desk section with `applyRestoredDesk`, and then the pedal is read again and compared slot by slot (wiring masks, loop bypass bits, name). A failure says to restore the backup. The table is hidden while it writes; once the upload has started, the card goes back to step 1 whatever the result, with the outcome on its status line, because the read no longer matches the pedal.

The live bypass record (`ml10x-desk.live-bypass`) is per jack and is not moved. The first version of this card read the matrix as jack numbers and scrambled every preset on the maintainer's unit; the tests now use masks taken from that unit.

## Browser localStorage keys (non-exhaustive)

| Key pattern | Purpose |
| --- | --- |
| `ml10x-desk.output-picked` | MIDI output the person chose in the dropdown. A device that only stands in while the ML10X is unplugged is not stored (`midi-output.ts`) |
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

## Out of scope unless the maintainer asks

- MC6 Pro editor (published `0x70` with model `0x06` is the starting point; full editor needs a capture)
- Importing Morningstar’s ML10X backup JSON (`presetData` / `controllerData`; this desk uses its own file)
- Decompiling or copying `editor.morningstar.io`
- Treating [benemon/morningstar-sdk](https://github.com/benemon/morningstar-sdk) (MC8 Pro) as support for ML10X or MC6 Pro

## Commands

```bash
npm install
npm run dev      # http://127.0.0.1:4179
npm run dev:midi # MIDI-granted window onto that server (remote debugging :9229)
npm test
npm run coverage
npm run lint
npm run build
npm run desktop      # window only, after desktop-build exists
npm run desktop:build
npm run dist:win     # build, then install for the current user (Start menu)
npm run dist:setup   # unsigned setup wizard, empty database, no local install
npm run dist:mac     # macOS .dmg for this Mac's architecture (runs only on a Mac)
# .github/workflows/release.yml builds the setup on windows-latest and the .dmg on macos-latest
# (arm64) and macos-15-intel (x64), Node pinned since it ships as the desk server; a v* tag
# matching package.json attaches all three to one draft GitHub Release (draft-release job).
```

`npm test` and `npm run coverage` collect `src/lib/*.test.ts` by glob. The coverage gate (90% lines, 75% branches, 88% functions) measures every `src/lib` module the tests load; components and API routes are outside that denominator (their request parsing lives in `api-input.ts`, which is tested). Do not cache-bust a module import in a test (`?v=…`): V8 credits coverage to the first URL, so the real file would look untested. Split the test file when a store's module state needs a fresh start. `.github/workflows/ci.yml` runs install, test, coverage, lint, and build on Node 22 for every push to `main` and every pull request. `src/lib/ml10x-wire.test.ts` freezes the outbound wire frames and checks them with an XOR written in the test, not the production checksum, so an encoder regression is caught even though those frames are not hardware captures.

`npm run build` type-checks the app, so `tsconfig.json` keeps `allowImportingTsExtensions` on: the Node test runner imports modules as `./name.ts`, and those imports also appear in bundled modules. `npm run lint` reports the React Compiler rules (`react-hooks/refs`, `set-state-in-effect`, `immutability`, `preserve-manual-memoization`) as warnings because the compiler is not enabled; those reports are the work to do before turning it on.

## Doc maintenance

When behavior, APIs, storage, tabs, or protocol assumptions change, update this file and any other docs that would mislead the next agent. See `.cursor/rules/keep-docs-current.mdc`.
