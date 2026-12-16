# ML10X Desk

A free desktop editor for the **Morningstar ML10X** loop switcher, for Windows. Wire each preset by dragging cables between your pedals, name your jacks, and back up the whole pedal to one file.

> **Unofficial.** ML10X Desk is not made, endorsed, or supported by Morningstar Engineering. It is an independent project that talks to the pedal over USB MIDI.

![Edit presets: a preset wired on the connection board](docs/images/edit-presets.png)

## Download

Get the latest setup from the **[Releases page](https://github.com/RamiHaikal/ml10x-editor/releases)**: `ML10X-Desk-Setup-<version>.exe`.

- Windows 10 or 11, 64-bit. Nothing else to install: no browser, Node.js, or drivers.
- The setup is **not code-signed yet**. Windows SmartScreen will say "Windows protected your PC": click **More info**, then **Run anyway**.
- You choose whether to install just for you or for everyone on the computer, and where. The app is added to the Start menu, the desktop, and Settings › Apps.
- To update, install the new version over the old one. Your data stays.

Tested on ML10X firmware **1.2.0.251124441**. Other firmware versions have not been tested.

## Before you save to the pedal

**Save writes to the ML10X.** Edit presets and Controller settings change what is stored on the pedal, and Restore overwrites every preset. Before your first Save, take a backup with Morningstar's own editor and one from **App settings › Backup and restore**. The desk asks once before its first write.

## Getting started

1. Plug the ML10X into your computer over USB.
2. Open **ML10X Desk**, pick the ML10X on the **Connect** tab, and click **Connect**.
3. The desk reads the whole pedal (a few seconds) and opens **Edit presets** on the preset the pedal is using.

Close Morningstar's editor first: only one program at a time can talk to the pedal.

## Features

### Edit presets

- All 128 presets in each of the four banks, with search.
- A **connection board** for each preset. Drag from a card's right-hand dot to another card to add a cable, drag a cable's end to move it, or click a cable to trace it from source to destination.
- Splits and merges, stereo loops, and both output feeds (main and trail).
- **Arrange by signal path**, **Randomize all** or **Randomize selected**, and **Clear connections**. The desk never makes a feedback loop.
- **Undo** and **Redo** (Ctrl+Z, Ctrl+Y) for every board edit in a visit.
- **Earlier saves**: the last 20 versions of each preset you saved, kept on your computer, ready to put back on the board.
- Rename a preset (up to 12 characters). Save writes it to the pedal and reads it back to confirm.

### Controller settings

![Controller settings: jack names, screen names, and spillover](docs/images/controller-settings.png)

- One table for every jack: its name, the two-letter name on the pedal's screen, spillover, and stereo pairs.
- MIDI channel, device ID, input split, and the loop bypass panel.
- A photo of the pedal on each jack: your own photo, a drawn generic one, or an optional online search (see [Credits](#credits)).
- Nothing is written until you press Save, and Discard undoes everything.

### App settings

![App settings: style, pedal photos, backup, about](docs/images/app-settings.png)

- Four looks (Wavetable, Neon, Faceplate, Phosphor), each with its own type and layout.
- **Backup and restore** to one file: the pedal (all 4 × 128 presets and the controller settings) and the desk (photos, board layouts, earlier saves).
- **About**: version, where your files are, and **Report a problem**.

## Your data and privacy

- Your library, board layouts, and earlier saves are in `%APPDATA%\ML10X Desk`. Uninstalling the app leaves that folder in place. **App settings › About › Open data folder** opens it.
- Presets and controller settings live on the pedal itself.
- The desk has no account, no analytics, and no telemetry. It goes online only if you turn on the pedal photo search.

## Report a problem

[Open an issue](https://github.com/RamiHaikal/ml10x-editor/issues). Please say which firmware your ML10X runs and what you did, and attach the server log named in **App settings › About** if the desk failed.

## Build from source

See [docs/development.md](docs/development.md). In short: Node.js 22.5 or later, `npm install`, `npm run dev`, and `npm run dist:setup` for the Windows setup.

## Credits

- **Pedal photo search** is optional and off by default (**App settings › Pedal photos**). When you turn it on, the catalog and its photos come from [Pedal Playground](https://www.pedalplayground.com), collected by the [Pedal Playground project](https://github.com/PedalPlayground/pedalplayground) and its contributors. ML10X Desk is not part of Pedal Playground, and none of its photos ship with the app.
- Built with Electron, Next.js, React, and Node.js. Full notices are in **App settings › About › Third-party notices**.
- Morningstar and ML10X are trademarks of Morningstar Engineering, used here only to say which pedal this desk works with.

## Licence

[MIT](LICENSE) © 2026 Rami Haikal
