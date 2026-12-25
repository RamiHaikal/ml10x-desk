# ML10X Desk

A free desktop editor for the **Morningstar ML10X** loop switcher, for Windows and macOS. Wire each preset by dragging cables between your pedals, name your jacks, and back up the whole pedal to one file.

> **Unofficial.** ML10X Desk is not made, endorsed, or supported by Morningstar Engineering. It is an independent project that talks to the pedal over USB MIDI.

![Edit presets: a preset wired on the connection board](docs/images/edit-presets.png)

## Download

**[Download page](https://ramihaikal.github.io/ml10x-desk/)**: buttons for Windows and Mac, with install steps.

Get the latest version from the **[Releases page](https://github.com/RamiHaikal/ml10x-desk/releases)**. Nothing else to install: no browser, Node.js, or drivers. To update, install the new version over the old one. Your data stays.

**Windows** (10 or 11, 64-bit): `ML10X-Desk-Setup-<version>.exe`
- The setup is **not code-signed yet**. Windows SmartScreen will say "Windows protected your PC": click **More info**, then **Run anyway**.
- You choose whether to install just for you or for everyone on the computer, and where. The app is added to the Start menu, the desktop, and Settings › Apps.

**macOS**: `ML10X-Desk-<version>-mac-arm64.dmg` for Apple silicon (M1 and later), `ML10X-Desk-<version>-mac-x64.dmg` for Intel. Apple menu › About This Mac shows which one you have.
- Open the disk image and drag **ML10X Desk** to Applications.
- The app is **not signed with an Apple Developer ID yet**, so macOS refuses to open it the first time. Try to open it once, then go to System Settings › Privacy & Security and click **Open Anyway** next to ML10X Desk. If there is no such button, or macOS says the app is damaged, run `xattr -dr com.apple.quarantine "/Applications/ML10X Desk.app"` in Terminal.

Tested on ML10X firmware **1.2.0.251124441**. Other firmware versions have not been tested.

## Before you save to the pedal

**Save writes to the ML10X.** Edit presets and Controller settings change what is stored on the pedal, and Restore overwrites every preset. Before your first Save, take a backup with Morningstar's own editor and one from **App settings › Backup and restore**. The desk asks once before its first write.

## Getting started

1. Plug the ML10X into your computer over USB.
2. Open **ML10X Desk**, pick the ML10X on the **Connect** tab, and click **Connect**.
3. The desk reads the whole pedal (a few seconds) and opens **Edit presets** on the preset the pedal is using.

Close Morningstar's editor first: only one program at a time can talk to the pedal.

## What ML10X Desk adds

Morningstar's own editor runs in a web browser at editor.morningstar.io. ML10X Desk edits the same presets and settings, and adds:

**A real app**
- Installs like any Windows or Mac app and works offline. No browser, and no web page that has to stay open.

**A board you can play with**
- Pedal photos on every jack, so a preset looks like your pedalboard instead of a list of loop names.
- A reserve bench keeps unused loops out of the way.
- **Trace** a cable to see where it comes from and where it goes. Duplicate routes are marked.
- **Randomize** a routing with every loop, or only the loops you pick, to find new sounds.
- **Bypass** a loop inside an advanced preset: save it with the preset, or switch it live with the switch on its card.
- The desk never lets you wire a feedback loop, even one that would only appear when a loop is bypassed.

**Safety nets**
- **Earlier saves**: the last 20 versions of every preset you saved, ready to put back.
- Controller settings changes wait for one Save, and Discard undoes all of them.
- A one-time reminder to back up before the first write to the pedal.

**One backup for everything**
- One file holds the whole pedal (all 4 × 128 presets and the controller settings) and everything the desk keeps: photos, board layouts, earlier saves, and your look.

**Your look**
- Four complete skins (Wavetable, Neon, Faceplate, Phosphor), each with its own type and layout.

## What it does not do (yet)

- **No switch between simple and advanced mode.** Morningstar's editor can turn a preset from simple to advanced and back. ML10X Desk keeps each preset in the mode it has on the pedal, with one exception: if you add a split, a merge, or a second feed into an output, Save makes that preset advanced, because a simple preset cannot store those. There is no way to turn an advanced preset back into a simple one here, so use Morningstar's editor for that.
- **Morningstar backup files can't be opened.** ML10X Desk saves and restores its own backup file, not the one Morningstar's editor makes.
- **Only the ML10X**, not the MC series controllers.

## Features

### Edit presets

- All 128 presets in each of the four banks, with search.
- A **connection board** for each preset. Drag from a card's right-hand dot to another card to add a cable, drag a cable's end to move it, or click a cable to trace it from source to destination.
- Splits and merges, stereo loops, and both output feeds (main and trail).
- **Arrange by signal path**, **Randomize all** or **Randomize selected**, and **Clear connections**. The desk never makes a feedback loop.
- **Undo** and **Redo** (Ctrl+Z, Ctrl+Y; on a Mac, Cmd+Z, Cmd+Shift+Z) for board edits and preset names. Each preset keeps its own steps until you close the app.
- **Earlier saves**: the last 20 versions of each preset you saved, kept on your computer, ready to put back on the board.
- Rename a preset (up to 12 characters). Save writes it to the pedal and reads it back to confirm.

### Controller settings

![Controller settings: jack names, screen names, and spillover](docs/images/controller-settings.png)

- One table for every jack: its name, the two-letter name on the pedal's screen, spillover, and stereo pairs.
- MIDI channel, device ID, input split, and the loop bypass panel.
- A photo of the pedal on each jack: your own photo, a drawn generic one, or an optional online search (see [Credits](#credits)).
- Names and options are written to the pedal when you press **Save to pedal**, and Discard undoes them. Pedal photos and stereo links stay on your computer and save by themselves.

### App settings

![App settings: style, pedal photos, backup, about](docs/images/app-settings.png)

- Four looks (Wavetable, Neon, Faceplate, Phosphor), each with its own type and layout.
- **Backup and restore** to one file: the pedal (all 4 × 128 presets and the controller settings) and the desk (photos, board layouts, earlier saves).
- **Move pedals to other loops** after rewiring your board: say where each pedal went, and every preset, jack name, photo, and board layout follows it. It saves a backup first.
- **About**: version, where your files are, and **Report a problem**.

## Your data and privacy

- Your library, board layouts, and earlier saves are in `%APPDATA%\ML10X Desk` on Windows and `~/Library/Application Support/ML10X Desk` on macOS. Uninstalling the app leaves that folder in place. **App settings › About › Open data folder** opens it.
- Presets and controller settings live on the pedal itself.
- The desk has no account, no analytics, and no telemetry. It goes online only if you turn on the pedal photo search.

## Report a problem

[Open an issue](https://github.com/RamiHaikal/ml10x-desk/issues). Please say which firmware your ML10X runs and what you did, and attach the server log named in **App settings › About** if the desk failed.

## Build from source

See [docs/development.md](docs/development.md). In short: Node.js 22.5 or later, `npm install`, `npm run dev`, `npm run dist:setup` for the Windows setup, and `npm run dist:mac` on a Mac for the macOS disk image (the release workflow builds both).

## Credits

- **Pedal photo search** is optional and off by default (**App settings › Pedal photos**). When you turn it on, the catalog and its photos come from [Pedal Playground](https://www.pedalplayground.com), collected by the [Pedal Playground project](https://github.com/PedalPlayground/pedalplayground) and its contributors. ML10X Desk is not part of Pedal Playground, and none of its photos ship with the app.
- Built with Electron, Next.js, React, and Node.js. Full notices are in **App settings › About › Third-party notices**.
- Morningstar and ML10X are trademarks of Morningstar Engineering, used here only to say which pedal this desk works with.

## Licence

[MIT](LICENSE) © 2026 Rami Haikal
