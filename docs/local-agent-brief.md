# Context for the next local agent

ML10X Desk is an independent, open-source (MIT) editor for the Morningstar ML10X. Build independent software that speaks published (and recovered-on-a-real-unit) MIDI protocols. Do not copy Morningstar’s editor source, assets, or wording.

Work on a computer with an ML10X plugged in over USB. A cloud machine cannot see the pedal. Web MIDI on a cloud machine failed with “platform initialization failed”. A cloud demo is not a working setup.

## Devices

- Morningstar ML10X loop switcher (primary target of this package)
- Morningstar MC6 Pro MIDI controller (later, only if the maintainer asks)

## What this package is

The **ML10X desk**: a Next.js page that opens an ML10X editor SysEx session (model id `7`) to read device memory and to write connector names, presets, and controller settings. There is no live loop-control tab.

It does **not** implement a full official-editor clone. Backup is this desk’s own `ml10x-desk-backup` JSON (pedal memory and the local SQLite desk). Morningstar’s JSON (`presetData`, `controllerData`, hash) is not imported. A full preset restore sends `[8, 0]`, one preset only after a new ask that follows that message, controller settings on the next ask, then `[8, 1]`. A reply already waiting is not used for the next preset. The desk section is applied in the open page, so the MIDI session stays up. App settings keeps the MIDI log of that upload. Copy in the desktop window writes it through the app clipboard. **Move pedals to other loops** (App settings, `loop-migration.ts`) renumbers every preset and the desk after the board is rewired, starting from a fresh backup and ending with a read-back.

App settings has a Style field for four synth skins (Wavetable, Neon, Faceplate, Phosphor). Each skin changes type, size, and layout as well as color. The choice is `ml10x-desk.synth-theme` in localStorage. The rules live in `globals.css` under `data-synth`. The tab stays available before Connect, and it is also where a backup is saved or restored. App settings also has Pedal photos (the optional Pedal Playground search, off by default, `ml10x-desk.pedal-photo-search`, credited to that project) and About (version, unofficial notice, tested firmware 1.2.0.251124441, data folder, Report a problem on GitHub issues, third-party notices). The first Save that writes the pedal (Edit presets or Controller settings) shows a question beside the button: Save to the pedal, Back up first (opens App settings), or Cancel. Only Save to the pedal records the answer (`ml10x-desk.first-write-acknowledged` in localStorage), so it is asked once per install.

Full layout and module map: [architecture.md](architecture.md). Protocol survey: [morningstar-protocol.md](morningstar-protocol.md).

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:4179 in Chrome, Edge, Opera, or Brave.

1. Plug in the ML10X over USB.
2. On Connect, MIDI ports are listed on load. Pick the ML10X in the dropdown, click Connect (allow SysEx when the browser asks).
3. The MIDI channel is taken from the pedal on that read; edit it (and Device ID, Input split, Loop bypass panel) under Controller settings.
4. Connect covers the desk until Edit presets is showing the preset the pedal is already using. Controller settings unlocks then. Connect does not depend on the window being in front: the desktop window and `npm run dev:midi` turn off background throttling (a covered or minimized window otherwise slowed the read's timers and never ran the next frame, so Connect stayed on Read 141 messages), and the desk polls for the board on a timer as well as the next frame, which also covers a hidden browser tab. Connect gives up after 45 s with a message to replug the pedal, and logs what it was waiting for to the console. Closing the desktop window first asks the page to leave the pedal’s editor session (`window.ml10xDeskLeave`), waiting at most 1.5 s.

## Finishing a change

Write the acceptance checks first. Run `npm test` (`npm run lint` for UI or routing). With `npm run dev` already up, `npm run dev:midi` opens a window that grants System Exclusive and loads `http://127.0.0.1:4179`. Remote debugging is `http://127.0.0.1:9229`. Select the ML10X, click Connect, and wait until Edit presets shows the preset the pedal is already using. Run the checks there, read the dev log and the page console, and fix failures before stopping. Save, restore, and Controller settings writes run only when that write is under test. Cursor’s browser refuses Web MIDI, so it is not the Connect check. See `.cursor/rules/verify-before-done.mdc`.

`npm run dist:win` installs the desktop app for the current user (Start menu **ML10X Desk**, files in `%LOCALAPPDATA%\Programs\ML10X Desk`). `npm run dist:setup` writes the unsigned setup wizard `dist-desktop/ML10X-Desk-Setup-<version>.exe` (default folder `%LOCALAPPDATA%\Programs\ML10X Desk`, the same one `dist:win` copies into) and does not seed the project database; the build stops if any database or earlier build gets into the server bundle. If a setup started from a second drive stops with “Error writing temporary file”, run it from `C:` (seen on the maintainer’s PC). That app keeps its own SQLite file in `%APPDATA%\ML10X Desk\data\`. `npm run dev` still uses `data/ml10x-desk.sqlite` in the project. `npm run desktop` opens the packaged window without installing. `npm run dist:mac` builds an ad-hoc-signed macOS `.dmg` (Mac only; the release workflow builds arm64 and x64 on GitHub’s macOS runners); the maintainer tried the 0.9.6-beta image on a Mac (2026-12-20) and it worked. The desktop build clears Next’s saved page cache first, and both installers remove the saved page left in the previous install, so the window cannot keep serving an older screen.

## What to do next

Connect shows a loading overlay until Edit presets is showing the preset the pedal is already using. The board shows connected loops and parks the rest on the reserve bench. The dotted grid fills the visible board, so a card can be dropped anywhere in that panel; placing a card past the pedals already there grows the grid and the panel scrolls. Drag one card at a time (it can pass the others); **Arrange by signal path** re-lays out connected cards left-to-right, packs them close together, and lines the signal ports up on one horizontal rail; **Send unconnected to bench** clears unused cards off the board. Clicking a loop card opens its panel, which has a saved bypass (advanced presets) and live Engage/Bypass buttons; the pedal ignores the saved one while Loop bypass panel is on. **Clear connections** drops every wire and leaves the cards where they are. **Randomize all** replaces every wire with a routing that uses every loop. **Randomize selected** rewires only the selected loop cards, including cards chosen on the reserve bench, and parks the rest. Shift-click adds or removes a card from the selection, on the board or the bench; a drag on empty grid still marquee-selects, and Shift-drag adds to that selection. Paths start at the inputs and end at the outputs, with one wire between any pair of jacks and no matrix feedback loop (a loop’s return must not be able to reach its own send, including after any one loop is bypassed; Input split counts the two inputs as one source); the drawn cards are packed along the signal path (inputs on the left, outputs on the right) until Save. Drag a right-hand dot onto a card to add a connection, or drag either end of an existing wire to reconnect it. Output cards have no out port — only main (merge icon) and trail (waveform) sum inputs. Main maps to SysEx fields 2/3; trail/sum maps to fields **14/15**. Using the trail sum input (or any split/merge) makes Save write the advanced message even if the preset was simple. Hover an arrow and click × to remove one. Click an arrow to trace it: that wire stays bright, the other wires and cards fade, and the source and destination are marked From and To. While it is traced, × stays on that wire only. Click a pedal to open a panel floating over the right side of the board, listing every connection to and from it. Duplicate routes in that list are marked with a Duplicate chip. The × beside a name removes that wire. Click it again, click empty grid, or press Escape to clear the trace. **Undo** / **Redo** (Ctrl+Z, Ctrl+Y; on a Mac, Cmd+Z, Cmd+Shift+Z) walk board edits for the whole visit, including edits made before the last Save. A successful Save leaves that stack in place. Undoing past the Save makes the board unsaved again, and another Save writes the restored wiring. **Earlier saves**, next to Save, keeps the name and wiring each Save replaced, including a Save that only changes the name (the last 20 per preset, in the local SQLite file), and puts one back on the board as a draft without moving the cards. The Name field on that preset edits its name (12 characters). Save selects that preset, writes the editor’s Save message (third function byte 127, not the live-edit 0) including the name, waits, and reads it back before it reports success.

Confirmed on the unit: a deleted connection stays gone after Save and a reload.

## Later, only if the maintainer asks

- MC6 Pro: names and PC/CC can start from Morningstar’s published SysEx API, opcode `0x70`, model id `0x06`. A full editor needs a USB capture of the official editor on a unit.
- Morningstar’s ML10X backup JSON is not imported. Uncovered advanced-editor opcodes still benefit from a capture of the official editor saving one simple preset and one advanced preset.

## Do not

- Decompile or copy the Morningstar web editor into this project.
- Treat the public MC8 Pro community SDK as support for the ML10X or the MC6 Pro.
- Skip updating docs after a behavior change (see `.cursor/rules/keep-docs-current.mdc`).
- Use Cursor’s built-in browser for Connect. It refuses Web MIDI. Use `npm run dev:midi`.
