# Development

How to run ML10X Desk from source, build the Windows and macOS apps, and test it. Read [AGENTS.md](../AGENTS.md) and [architecture.md](architecture.md) before changing code.

You need Node.js 22.5 or later (the desk uses `node:sqlite`) and an ML10X on USB to check anything that talks to the pedal.

## Run in a browser

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4179](http://127.0.0.1:4179).

## Build the desktop apps

`npm run dist:win` builds a Windows app and installs it for the current user. Node and a separate browser are not required. The Start menu entry is **ML10X Desk**. The program files live in `%LOCALAPPDATA%\Programs\ML10X Desk`. The same build is also at `dist-desktop/win-unpacked/ML10X Desk.exe`.

`npm run dist:mac` builds macOS disk images, `dist-desktop/ML10X-Desk-<version>-mac-<arch>.dmg`. It runs only on a Mac: electron-builder cannot make a `.dmg` on Windows. The release workflow builds it on GitHub’s macOS runners, Apple silicon (`macos-latest`) and Intel (`macos-15-intel`) separately, because each image ships the runner’s own `node` binary as the desk server. Like the setup, it carries no pedal library. It is signed ad hoc only (`"identity": "-"`, hardened runtime off), not with an Apple Developer ID, and not notarized, so macOS blocks the first open of a downloaded copy: open it from System Settings › Privacy & Security › Open Anyway, or run `xattr -dr com.apple.quarantine "/Applications/ML10X Desk.app"`. The app keeps its data in `~/Library/Application Support/ML10X Desk`. On macOS the window has an app menu with Edit (Cmd+C/V/A in text fields) and Cmd+Q, and the desk server stops on `will-quit`, so the close guard can still keep the window open after Cmd+Q. The maintainer tried the 0.9.6-beta image on a Mac on 2026-12-20 and it worked. The development PC cannot run it, so a change to the Mac build is checked on a Mac before release.

`npm run dist:setup` builds the downloadable setup, `dist-desktop/ML10X-Desk-Setup-<version>.exe`. It asks whether to install for you or for everyone on the computer and where to install (default `%LOCALAPPDATA%\Programs\ML10X Desk`), adds Start menu and desktop shortcuts, shows up in Settings under Apps, and offers to start the app when it finishes. Uninstall removes the program files and leaves the database. That setup does not include this computer’s pedal library: a new install creates an empty database, and the build stops if a database file gets into the package. It is not code-signed yet, so Windows SmartScreen will warn on a downloaded copy until a certificate is added. Do not hand out the folder from `dist:win`; that copy can contain your own library. `dist:win` copies into the same default folder, so it updates an installed copy in place. If a setup started from a second drive stops with “Error writing temporary file”, copy it to `C:` and run it from there (seen on the maintainer’s PC).

The app’s database is `%APPDATA%\ML10X Desk\data\ml10x-desk.sqlite`. A `dist:win` build copies the project database from `data/` when that file was present at build time and the app does not already have one. After that, the app keeps its own copy. Installing again does not wipe it.

`npm run desktop` opens the same window from the project folder without copying it into Program files. `npm run dev` is still the way to work on the code in a browser. The browser and the installed app do not share `localStorage` (skin, last MIDI port). Presets stay on the pedal. Photos, stereo links, board layouts, and earlier saves follow the database each one is using.

**App settings** has a Style field for four synth-software looks (Wavetable, Neon, Faceplate, Phosphor). Each one changes type, size, and how the controls sit, not only the colors. The choice stays in this browser and does not need the pedal connected. The same tab can save a backup file and restore it. The file can hold the pedal (every preset’s wiring and the controller settings) and the data this desk keeps locally (photos, stereo links, board layouts, earlier saves, the skin, and hidden jack names). Restoring the pedal needs the unit connected. The file is this desk’s own JSON, not a Morningstar editor backup.

About, on the same tab, shows the version, says this desk is unofficial and not made by Morningstar, shows where the desktop app keeps its data and log, and links to problem reports and third-party notices. A Pedal photos card turns on the optional Pedal Playground photo search (off by default) and credits that project. The first time you Save to the pedal, the desk asks once whether you want to back up first.

Use a browser with Web MIDI (Chrome, Edge, Opera, or Brave). The Connect tab lists MIDI outputs as soon as the browser allows it — pick the ML10X, Connect, allow SysEx. A loading overlay stays up until Edit presets is showing the preset the pedal is already using. Controller settings unlocks then. Connect keeps going if you switch to another window. If it has not finished after 45 seconds, it stops and asks you to unplug the pedal’s USB cable and plug it back in.

```bash
npm test
npm run lint
```


## The connection board in detail

connected loops on the preset grid; unused ones in a vertical reserve bench on the left (one pedal per row). The dotted grid fills the visible board, so a pedal can be dropped anywhere in that panel. Drag between board and bench, or use **Arrange by signal path** / **Send unconnected to bench**. Drag a right-hand dot onto a card to add a connection, or drag an existing arrow to reconnect it. Click an arrow to trace it: that wire stays bright, the rest of the board fades, and the source and destination cards are marked From and To. While it is traced, × stays on that wire only. Click a pedal to open a panel floating over the right side of the board, listing every connection to and from it. Duplicate routes in that list are marked with a Duplicate chip. The × beside a name removes that wire. Hover an arrow and click × to remove one, **Randomize all** to wire every pedal between the inputs and the outputs, or **Randomize selected** to rewire only the pedals you have selected (Shift-click adds a pedal, on the board or the reserve bench). One wire between any pair of jacks, and no matrix feedback loop, or **Clear connections** to drop every wire and leave the cards in place. **Undo** and **Redo** step through board edits from this visit, including ones made before the last Save (Ctrl+Z, Ctrl+Y; on a Mac, Cmd+Z, Cmd+Shift+Z). Undoing past that Save leaves the board unsaved until you Save again. **Earlier saves**, next to Save, lists each Save that replaced a name or a wiring (the last 20 per preset, in the local SQLite file) and puts that name and wiring back on the board; cards already placed keep their spot, and any card the wiring needs comes back from the bench. The open preset has a Name field (12 characters). Save writes that name with the preset and reads it back before reporting success. Pedal photos, stereo links, and board arrangements stay in the local SQLite library (`data/ml10x-desk.sqlite`), not on the pedal. Arrangements already saved in this browser are copied into that file the next time the desk opens.

## Releasing

1. Set `version` in `package.json` (and the two `ml10x-desk` entries at the top of `package-lock.json`).
2. Write `docs/release-notes/<version>.md`.
3. Merge to `main`, then push the tag `v<version>`. The `release` workflow builds the setup on a Windows runner and attaches it to a draft GitHub Release. A version with a hyphen (such as `0.9.0-beta`) is marked as a pre-release.
4. Check the draft and press Publish.

## The download page

`site/` is the public page at https://ramihaikal.github.io/ml10x-desk/: plain HTML, no build step. `.github/workflows/pages.yml` publishes it when a push to `main` changes that folder. Preview it with `python -m http.server 4190 --directory site`.

Its download buttons ask the GitHub API for the newest published release, pre-releases included, that has all three files: `…Setup….exe`, `…arm64.dmg`, and `…x64.dmg`. Renaming those files in the release breaks the lookup, and the buttons then use the links written in the HTML. Renaming the repository changes the page's address, with no redirect.
