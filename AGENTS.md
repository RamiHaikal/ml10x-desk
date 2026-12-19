# Context for the next local agent

ML10X Desk is an independent, open-source (MIT) editor for the Morningstar ML10X, released to the community as a Windows app. Build independent software that speaks the published MIDI protocol (and the ML10X editor SysEx session recovered on a real unit). Do not copy Morningstar’s editor source, assets, or wording.

**Read the docs first:** [docs/README.md](docs/README.md) → [docs/architecture.md](docs/architecture.md). Short handoff twin: [docs/local-agent-brief.md](docs/local-agent-brief.md). Protocol survey: [docs/morningstar-protocol.md](docs/morningstar-protocol.md).

Work on a computer with an ML10X plugged in over USB. A cloud machine cannot see the pedal. Web MIDI on the cloud machine failed with “platform initialization failed”. A cloud demo is not a working setup.

## Devices

- Morningstar ML10X loop switcher
- Morningstar MC6 Pro MIDI controller

## What this package is

The ML10X desk: a Next.js page that opens an ML10X editor SysEx session (manufacturer `00 21 24`, model `7`) to read memory and write connector names, presets, and controller settings. There is no live loop-control tab.

It is not a clone of the official editor and does not implement a published backup file format.

Controller settings is one jack table (a row per jack: pedal photo, name, 2-character screen name, spillover; stereo switch per loop) under a collapsible MIDI & device summary. Names and options wait for **Save to pedal**, and Discard undoes them. Photos and stereo links never go to the pedal, so they are written to SQLite as they are picked (`savePedalLibrary`).

App settings has a Style field for four synth-software skins (Wavetable, Neon, Faceplate, Phosphor). Each skin changes type, size, and layout as well as color. The choice is stored in `localStorage` (`ml10x-desk.synth-theme`) and applied before first paint. That tab stays available before Connect. The same tab saves and restores an `ml10x-desk-backup` JSON file: the pedal (all 4×128 presets and controller settings, only while connected) and the local desk (SQLite library, layouts, earlier saves, skin, hidden jack names). It is not a Morningstar backup file. A full preset restore follows the pedal’s upload: `[8, 0]`, one preset each time the pedal sends a new kind `8` sub `2` after the previous message, controller settings on the next reply, then `[8, 1]`. A reply already waiting is not used for the next preset. The desk section is applied in the open page, so the MIDI session stays up. App settings keeps the MIDI log of that upload. Copy in the desktop window writes it through the app clipboard. A Pedal photos card turns on “Search pedal photos online” (`ml10x-desk.pedal-photo-search` = `on` in localStorage, off by default, `src/lib/pedal-photo-search.ts`). Only then does the jack table’s pedal search download the Pedal Playground catalog; the card, the search list, and the third-party notices credit Pedal Playground and its contributors. Off, the search box takes a pedal name for your own photo, and generic photos still work. An About card shows the version (from `package.json`), says the desk is unofficial and not Morningstar’s, lists the data folder and server log in the desktop app (Open data folder), and links to GitHub issues (Report a problem) and, in the desktop app, `/third-party-notices.txt`, which `scripts/third-party-notices.mjs` writes during the desktop build from the server’s packages, Node, and the fonts. The first Save that writes the pedal (Edit presets or Controller settings) shows a question beside the button: Save to the pedal, Back up first (opens App settings), or Cancel. Only Save to the pedal records the answer (`ml10x-desk.first-write-acknowledged` in localStorage), so it is asked once per install.

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:4179 in Chrome, Edge, Opera, or Brave.

1. Plug in the ML10X over USB.
2. On Connect, MIDI ports are listed on load. Pick the ML10X in the dropdown, click Connect (allow SysEx when prompted).
3. The MIDI channel is taken from the pedal on that read; edit it (and Device ID, Input split, Loop bypass panel) under Controller settings.
4. Connect covers the desk until Edit presets is showing the preset the pedal is already using. Controller settings unlocks then. Connect does not depend on the window being in front: the desktop window and `npm run dev:midi` turn off background throttling (a covered or minimized window otherwise slowed the read's timers and never ran the next frame, so Connect stayed on Read 141 messages), and the desk polls for the board on a timer as well as the next frame, which also covers a hidden browser tab. A Connect that fails goes back to Not connected with the reason under the button. Connect gives up after 45 s with a message to replug the pedal, and logs what it was waiting for to the console. Closing the desktop window with unsaved edits (`src/components/close-guard.tsx`) first asks Save, Don't save, or Cancel, and warns while a restore is running. Closing then asks the page to leave the pedal’s editor session (`window.ml10xDeskLeave`), waiting at most 1.5 s.

## Desktop app

`npm run dist:win` builds the desktop app and installs it for the current user: Start menu **ML10X Desk**, program files in `%LOCALAPPDATA%\Programs\ML10X Desk`. `npm run dist:setup` builds the unsigned setup at `dist-desktop/ML10X-Desk-Setup-<version>.exe`: a wizard (just me or all users, install folder, Finish with Run ML10X Desk) that lists the app in Settings > Apps. That setup does not seed `data/ml10x-desk.sqlite`, and `scripts/build-desktop.mjs` stops the build if the server bundle holds any `.sqlite` file or a `data`, `dist-desktop` or `desktop-build` folder (Next’s file tracing once copied `dist-desktop`, so every build carried the one before it, seeded library included, past Windows path limits). The app is an Electron window plus a private Next.js standalone server and a bundled Node binary. SQLite lives in `%APPDATA%\ML10X Desk\data\ml10x-desk.sqlite` (`ML10X_DATA_DIR`). A `dist:win` first launch seeds that file from `data/ml10x-desk.sqlite` when the project file existed at build time. `npm run dev` keeps using the project file. `npm run desktop` opens the window without installing. `scripts/after-pack.cjs` copies standalone `node_modules` into the package. `scripts/build-desktop.mjs` clears Next’s saved page cache before compiling, and `scripts/install-desktop.mjs` removes the saved page left in the previous install, so the window does not keep an older screen. The setup does the same cleanup after its files are copied (`scripts/installer.nsh`). `scripts/patch-electron-builder.cjs` runs before the setup is packed. It runs electron-builder’s uninstaller stub from the system temp folder (on the maintainer’s PC any NSIS setup started from a second drive stops with “Error writing temporary file”; the same file runs from `C:`, so if that happens, copy the setup to `C:` first), and it unpacks the app with a 7-Zip callback so `scripts/installer.nsh` keeps the progress bar moving forward with an “Unpacking files: N%” line. The setup’s per-user default folder is `%LOCALAPPDATA%\Programs\ML10X Desk`, the same folder `dist:win` copies into, so `dist:win` updates an installed copy in place. Both use `%APPDATA%\ML10X Desk`. The Electron package leaves out `node_modules` (the main process loads none; the server’s packages are in the standalone bundle) and keeps only the `en-US` locale, so the setup is about 137 MB. `.github/workflows/release.yml` builds the setup on a Windows runner (pinned Node, since it ships as the desk server) and, for a `v*` tag matching `package.json`, attaches it to a draft GitHub Release. `npm run dev:midi` shows `build/icon.ico` when it exists. The icon is drawn in `assets/icon/` (`icon.svg`, plus `icon-small.svg` for 16–32 px) and rendered to the gitignored `build/icon.ico` by `npm run icon`, which both desktop builds run first. Code signing is off (`signExecutable: false`); the exe still gets the product name and version. Releases are tagged `v<version>` (first public one `v0.9.0-beta`, a pre-release because of the `-`); `docs/release-notes/<version>.md` becomes the release text. The licence is MIT (`LICENSE`). The tested pedal firmware is 1.2.0.251124441, named in About and the release notes.

## Saving and messages

One rule: what is stored on this computer saves itself; what is written to the pedal waits for **Save to pedal**. Say something only where it helps. Routine results are one quiet line beside the button (`status-line.tsx`), failures are red with an icon and stay until the next save, and a dialog is only for what Undo cannot bring back (restore, closing with unsaved work). No toasts.

## Finishing a change

A change that shows on the desk is not done until it has been checked on the plugged-in ML10X in the same turn. Write the acceptance checks first. Run `npm test` (`npm run lint` when the change touches UI or routing). `npm run dev` serves `http://127.0.0.1:4179`. `npm run dev:midi` opens a window that grants `midi` and `midiSysex` and loads that server. Remote debugging is `http://127.0.0.1:9229`. Select the ML10X, click Connect, and wait until Edit presets is showing the preset the pedal is already using. Click through the checks, read the dev log and the page console, and fix what failed before handing it back. Save, restore, and Controller settings writes run only when that write is the thing being tested. Cursor’s browser refuses Web MIDI and cannot be granted it. That tab is not the Connect check. Enforced by `.cursor/rules/verify-before-done.mdc`.

## Documentation rule

After any change that affects behavior, APIs, storage, UI flows, or constraints, update the relevant files under `docs/`, plus `AGENTS.md` / `README.md` when the handoff or user overview would otherwise be wrong. Enforced by `.cursor/rules/keep-docs-current.mdc`.

## What to do next

Connect shows a loading overlay until Edit presets is showing the preset the pedal is already using. The board shows connected loops on the grid and parks unused ones on the reserve bench. The dotted grid fills the visible board, so a card can be dropped anywhere in that panel; placing a card past the pedals already there grows the grid and the panel scrolls. Drag one card at a time (it can pass the others); **Arrange by signal path** re-lays out connected cards left-to-right, packs them close together, and lines the signal ports up on one horizontal rail; **Send unconnected to bench** moves every unused card off the board. **Clear connections** drops every wire and leaves the cards where they are. **Randomize all** replaces every wire with a routing that uses every loop. **Randomize selected** rewires only the selected loop cards, including cards chosen on the reserve bench, and parks the rest. Shift-click adds or removes a card from the selection, on the board or the bench; a drag on empty grid still marquee-selects, and Shift-drag adds to that selection. Paths start at the inputs and end at the outputs, with one wire between any pair of jacks and no matrix feedback loop (a loop’s return must not be able to reach its own send, including after any one loop is bypassed; Input split counts the two inputs as one source); the drawn cards are packed along the signal path (inputs on the left, outputs on the right) until Save. Add a connection by dragging a right-hand dot onto another card, or drag either end of an existing wire to reconnect it. Output cards have no out port — only main (merge icon) and trail (waveform) sum inputs. Main maps to SysEx fields 2/3; trail/sum maps to fields **14/15**. Using the trail sum input (or any split/merge) makes Save write the advanced message even if the preset was simple — a simple Save cannot keep a second Output feed. Remove a connection by hovering the arrow and clicking ×. Click an arrow to trace it: that wire stays bright, the other wires and cards fade, and the source and destination are marked From and To. While it is traced, × stays on that wire only. Click a pedal to open a panel floating over the right side of the board, listing every connection to and from it. Its **Name on card** switch hides or shows that card’s jack name. For a loop, that panel also has **On in this preset** (off saves the loop as bypassed; advanced presets, written by Save) and **On now** (live CC, nothing stored). Every connected loop card also has that live switch on its top edge, and its photo dims while the loop is off. The pedal does not report its live state, so the desk shows what it last sent or loaded (`ml10x-desk.live-bypass` in localStorage). The pedal ignores the saved bypass while its Loop bypass panel setting is on. Duplicate routes in that list are marked with a Duplicate chip. The × beside a name removes that wire. Click it again, click empty grid, or press Escape to clear the trace. **Undo** / **Redo** (Ctrl+Z, Ctrl+Y) walk those edits and name changes, including ones made before the last Save. Each preset keeps its own history while other presets are open and across a disconnect, until the window closes. Unsaved edits to a preset are kept while other presets are open and across a disconnect (`src/lib/preset-drafts.ts`, in memory only), with a dot beside that preset in the list. A preset or bank picked while the pedal is busy opens when it is free; the last pick wins. Coming back to Edit presets from another tab scrolls the list to the open preset. **Discard** puts back what the pedal has. A successful Save leaves that stack in place. Undoing past the Save makes the board unsaved again, and another Save writes the restored wiring. **Earlier saves**, next to Save, keeps the name and wiring each Save replaced, including a Save that only changes the name (the last 20 per preset, in the local SQLite file), and puts one back on the board as a draft without moving the cards. The Name field on that preset edits its name (12 characters). Save selects that preset, writes the editor’s Save message (third function byte 127, not the live-edit 0) including the name, waits, then reads it back.

Confirmed on the unit: a deleted connection stays gone after Save and a reload.

## Later, only if the maintainer asks

- MC6 Pro: names and PC/CC can start from Morningstar’s published SysEx API, opcode `0x70`, model id `0x06`. A full editor (every message type, all 32 slots, expression, omniports, backup) needs a USB capture of the official editor on a unit.
- Morningstar’s ML10X backup JSON (`presetData`, `controllerData`, hash) is not imported. This desk writes `ml10x-desk-backup` instead. A capture of the official editor saving one simple preset and one advanced preset would still pin any opcode this desk does not send yet.

## Do not

- Decompile or copy the Morningstar web editor into this project.
- Treat the public MC8 Pro community SDK as support for the ML10X or the MC6 Pro.
- Use Cursor’s built-in browser for Connect. It refuses Web MIDI. Use `npm run dev:midi`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
