Read [AGENTS.md](AGENTS.md) and [docs/README.md](docs/README.md) before changing this project. Agents must keep those docs accurate after behavior changes.

# ML10X desk

**Download for Windows:** the setup is on the [Releases page](https://github.com/RamiHaikal/ml10x-editor/releases). It is unofficial (not made by Morningstar Engineering), tested on ML10X firmware 1.2.0.251124441, and not code-signed yet, so SmartScreen asks you to click More info › Run anyway. Save writes to the pedal: back up first. MIT licence ([LICENSE](LICENSE)).

A browser app for a Morningstar ML10X loop switcher. An editor SysEx session (model id `7`) reads the pedal and writes connector names, spillover flags, presets, and controller settings.
- **Connection board** — connected loops on the preset grid; unused ones in a vertical reserve bench on the left (one pedal per row). The dotted grid fills the visible board, so a pedal can be dropped anywhere in that panel. Drag between board and bench, or use **Arrange by signal path** / **Send unconnected to bench**. Drag a right-hand dot onto a card to add a connection, or drag an existing arrow to reconnect it. Click an arrow to trace it: that wire stays bright, the rest of the board fades, and the source and destination cards are marked From and To. While it is traced, × stays on that wire only. Click a pedal to open a panel floating over the right side of the board, listing every connection to and from it. Duplicate routes in that list are marked with a Duplicate chip. The × beside a name removes that wire. Hover an arrow and click × to remove one, **Randomize all** to wire every pedal between the inputs and the outputs, or **Randomize selected** to rewire only the pedals you have selected (Shift-click adds a pedal, on the board or the reserve bench). One wire between any pair of jacks, and no matrix feedback loop, or **Clear connections** to drop every wire and leave the cards in place. **Undo** and **Redo** step through board edits from this visit, including ones made before the last Save (Ctrl+Z, Ctrl+Y). Undoing past that Save leaves the board unsaved until you Save again. **Earlier saves**, next to Save, lists each Save that replaced a name or a wiring (the last 20 per preset, in the local SQLite file) and puts that name and wiring back on the board; cards already placed keep their spot, and any card the wiring needs comes back from the bench. The open preset has a Name field (12 characters). Save writes that name with the preset and reads it back before reporting success. Pedal photos, stereo links, and board arrangements stay in the local SQLite library (`data/ml10x-desk.sqlite`), not on the pedal. Arrangements already saved in this browser are copied into that file the next time the desk opens.

The MIDI channel is filled from the pedal after a successful read; edit it under Controller settings.

## Run

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4179](http://127.0.0.1:4179).

## Install

`npm run dist:win` builds a Windows app and installs it for the current user. Node and a separate browser are not required. The Start menu entry is **ML10X Desk**. The program files live in `%LOCALAPPDATA%\Programs\ML10X Desk`. The same build is also at `dist-desktop/win-unpacked/ML10X Desk.exe`.

`npm run dist:setup` builds the downloadable setup, `dist-desktop/ML10X-Desk-Setup-<version>.exe`. It asks whether to install for you or for everyone on the computer and where to install (default `%LOCALAPPDATA%\Programs\ML10X Desk`), adds Start menu and desktop shortcuts, shows up in Settings under Apps, and offers to start the app when it finishes. Uninstall removes the program files and leaves the database. That setup does not include this computer’s pedal library: a new install creates an empty database, and the build stops if a database file gets into the package. It is not code-signed yet, so Windows SmartScreen will warn on a downloaded copy until a certificate is added. Do not hand out the folder from `dist:win`; that copy can contain your own library. `dist:win` copies into the same default folder, so it updates an installed copy in place. On this PC, run the setup from drive C: started from drive L: it stops with “Error writing temporary file”.

The app’s database is `%APPDATA%\ML10X Desk\data\ml10x-desk.sqlite`. A `dist:win` build copies the project database from `data/` when that file was present at build time and the app does not already have one. After that, the app keeps its own copy. Installing again does not wipe it.

`npm run desktop` opens the same window from the project folder without copying it into Program files. `npm run dev` is still the way to work on the code in a browser. The browser and the installed app do not share `localStorage` (skin, last MIDI port). Presets stay on the pedal. Photos, stereo links, board layouts, and earlier saves follow the database each one is using.

**App settings** has a Style field for four synth-software looks (Wavetable, Neon, Faceplate, Phosphor). Each one changes type, size, and how the controls sit, not only the colors. The choice stays in this browser and does not need the pedal connected. The same tab can save a backup file and restore it. The file can hold the pedal (every preset’s wiring and the controller settings) and the data this desk keeps locally (photos, stereo links, board layouts, earlier saves, the skin, and hidden jack names). Restoring the pedal needs the unit connected. The file is this desk’s own JSON, not a Morningstar editor backup.

About, on the same tab, shows the version, says this desk is unofficial and not made by Morningstar, shows where the desktop app keeps its data and log, and links to problem reports and third-party notices. A Pedal photos card turns on the optional Pedal Playground photo search (off by default) and credits that project. The first time you Save to the pedal, the desk asks once whether you want to back up first.

Use a browser with Web MIDI (Chrome, Edge, Opera, or Brave). The Connect tab lists MIDI outputs as soon as the browser allows it — pick the ML10X, Connect, allow SysEx. A loading overlay stays up until Edit presets is showing the preset the pedal is already using. Controller settings unlocks then. Connect keeps going if you switch to another window. If it has not finished after 45 seconds, it stops and asks you to unplug the pedal’s USB cable and plug it back in.

```bash
npm test
npm run lint
```

## Docs

| File | Purpose |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | App structure, MIDI paths, storage |
| [docs/morningstar-protocol.md](docs/morningstar-protocol.md) | Protocol survey for ML10X and MC6 Pro |
| [docs/local-agent-brief.md](docs/local-agent-brief.md) | Short agent handoff |
