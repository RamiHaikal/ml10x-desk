---
cursor:
  subagentId: "bc-f34742c3-2bf4-5f78-a534-311f881a63f2"
---

# Morningstar editor and SysEx surface: ML10X and MC6 Pro

Survey of what Morningstar publishes, and what public writeups add, for a custom editor that can talk to both devices. This is a description of the product surface and the wire formats those sources already describe. It is not a reconstruction of the Morningstar editor.

The two units do not share one programming API. The MC6 Pro is a MIDI controller with a published external SysEx API. The ML10X is a loop switcher with a published PC/CC map and an official editor, but no published programming API.

## Where the official editors live

Morningstar’s current editor host is [editor.morningstar.io](https://editor.morningstar.io/). The device picker sends a controller to the shared generation editor at [editor.morningstar.io/mcgen2](https://editor.morningstar.io/mcgen2). Older controller builds stay online for older firmware (the page links desktop and mobile editors for firmware 3.10 and 3.11). The web app is documented for Chrome, Opera, and Brave, and there is a downloadable desktop editor. Connection is Web MIDI over USB. The MC6 Pro exposes four virtual USB MIDI ports so the editor and a DAW can be attached at once; the editor itself still needs the port it opens.

The ML10X editor is a separate app at [editor.morningstar.io/ml10x](https://editor.morningstar.io/ml10x). The page retrieved for this survey says that build targets firmware v1.2 and names v1.2.1 as the latest stable firmware. The [ML10X user manual](https://help.morningstar.io/en/article/ml10x-user-manual-262ann/) still links the older host `editor-mkii.morningstar.io/ml10x`. Treat the editor URL and the firmware pin as something to re-check on the day you connect; Morningstar ships a matching editor per firmware line.

## MC6 Pro

Sources: [MC6 PRO user manual](https://help.morningstar.io/en/article/mc6-pro-user-manual-psevjy/) (page dated 23 Sep 2026), [Editor user manual](https://help.morningstar.io/en/article/editor-user-manual-81kpjn/) (page dated 27 Apr 2026), [Message types](https://help.morningstar.io/en/article/message-types-1du3iiv/), and [SysEx documentation for external applications](https://help.morningstar.io/en/article/sysex-documentation-for-external-applications-1n7gb7c/) (help center page dated 30 Aug 2026). Morningstar marks that SysEx page as work in progress.

### What the official editor is for

The MC6 Pro is meant to be programmed in the editor. On-device editing exists, and the manual says it covers less than the editor because the feature set is large.

Memory is eight independent profiles. Each profile has 128 banks. A bank has four pages of six switch presets (A–F, G–L, M–R, S–X), so 24 switch presets, plus four expression presets. Profiles are switched on the unit (D+F, then Select Profile). The published SysEx API has no profile field, and the manual says profiles cannot address each other.

A switch preset has a short name, a toggle name, a long name, colors for text, strip, and background in Position 1, Position 2, and Shift, and up to 32 messages. Each message has an action (press, release, long press, double tap, and others), a message type, and a toggle position. Message types fall into three groups: MIDI (PC, CC, clock, note, SysEx, MMC, realtime, and more), device commands (bank jump, page, engage another preset), and keystrokes. Banks have a name (a newline splits it into two lines), colors, a page limit, a description, a “clear all toggles” flag, and up to 32 enter/exit messages.

Controller settings, also edited in that app, include general configuration, omniport mode (TRS MIDI out, expression, aux switch, or resistor ladder on omniport 1), eight CC waveform engines and sequencer engines, 16 scroll counters, per-channel names and routing, MIDI clock slots, a MIDI message converter, bank arrangement, and relay-port defaults. The editor can copy and paste presets and banks, rearrange both, test one message, build a SysEx preset from a pasted string, and back up either the current bank or all banks plus settings to a JSON file. The backup file format is not specified.

Incoming MIDI, separate from SysEx, is documented in the same manual. Program change 0–127 recalls banks 1–128. Control change covers bank up/down, toggle engage and disengage, page, engaging a preset with an action, BPM, looper mode, clock tap, last-bank recall, the four relay contacts, and engaging the four expression presets.

### Published external SysEx API

Morningstar’s manufacturer bytes are `00 21 24`. For this API the next byte is the model ID, then a reserved `00`, then opcode 1 fixed at `0x70`. Seven further opcode bytes follow, then a transaction ID, two reserved `00` bytes, a payload that starts at byte index 17, a checksum, and `F7`.

The help center lists these model IDs. The ML10X is not among them.

| Model | ID |
| --- | --- |
| MC6 | `0x03` |
| MC8 | `0x04` |
| MC3 | `0x05` |
| MC6 Pro | `0x06` |
| MC8 Pro | `0x08` |
| MC4 Pro | `0x09` |

A wrong model ID is ignored. The controller answers with the same transaction ID. If it rejects a message it returns opcode 2 = `0x7F` and an ack code: success `0x00`, wrong model `0x01`, wrong checksum `0x02`, wrong payload size `0x03`.

The checksum is the XOR of every byte from `F0` through the byte before the checksum, then masked with `0x7F`. Morningstar’s forum thread on the calculation says the checksum is required. James pointed people at a helper page, [editor.morningstar.io/mc-external-api](https://editor.morningstar.io/mc-external-api), for that arithmetic.

Where a function can save, opcode value `0x7F` writes flash. Any other value is a temporary override that disappears when the bank changes.

Reads and writes in the published list:

| Opcode 2 | Direction | What it does |
| --- | --- | --- |
| `0x00` | command | Opcode 3 selects bank up (`0x00`), bank down (`0x01`), or toggle page (`0x02`). |
| `0x01` / `0x02` / `0x03` | write | Short name, toggle name, long name for one preset index. |
| `0x04` | write | One preset message. Opcode 5 is the type. The glossary defines only empty (`0x00`), PC (`0x01`), and CC (`0x02`). |
| `0x05` | write | Preset options: toggle, blink, message-scroll, toggle group, and Pro colors. `0xF7` in a color byte means “leave it”. |
| `0x10` | write | Current bank name. |
| `0x11` | write | Show up to 20 characters on the LCD. Opcode 4 is duration in 100 ms steps. |
| `0x21` / `0x22` / `0x23` | read | Short, toggle, and long name of one preset index. |
| `0x30` | read | Current bank name. |
| `0x31` | read | Toggle state of every preset in the current bank. `0x7F` means toggled. |
| `0x32` | read | Identity: model, four firmware bytes, messages-per-preset, short-name size, long-name size, bank-name size. |

Name payloads must be padded with spaces out to the device limit. For the MC6 Pro that limit is 32 characters for the short name, the toggle name, the long name, and the bank name. Preset index 0 is switch A. Message slot in opcode 4 is documented as 0–15. Action IDs run from nothing (`0x00`) through on-first-engage (`0x0C`). Toggle position is Position 1, Position 2, both, or Shift.

The same page includes a named color chart (black `0`, green `1`, and so on, with a second set of “dim” values). See the gap section before using those numbers on a Pro screen.

### What public docs already let an independent editor do

On an MC6 Pro, with model ID `0x06`, a custom tool can already:

- Identify the unit and learn its name lengths and message-slot count from opcode `0x32`, instead of hard-coding them.
- Read and write the three names of a preset, and the current bank name, either saved or temporary.
- Write PC and CC messages into documented slots, with action and toggle position, saved or temporary.
- Set toggle, blink, scroll mode, toggle group, and the Pro color fields, with `0xF7` as “do not change”.
- Read which presets in the current bank are toggled.
- Bank up, bank down, toggle page, and push a short LCD string.
- Drive the unit live with the published PC/CC map, including jumping to a bank by program change, which the SysEx list itself cannot do (it only has bank up and bank down).

That is a real editor for names and simple PC/CC on the bank that is currently selected. It is not a round-trip of a bank.

### Gaps between `0x70` and the editor session

Two public writeups describe a second, larger protocol that the web editor uses. Neither writeup is an MC6 Pro implementation.

[benemon/morningstar-sdk](https://github.com/benemon/morningstar-sdk) is an independent Go library. Its README says it contains no Morningstar code or assets, and that the editor session was worked out from the author’s own USB MIDI traffic plus the publicly served editor, then checked on hardware. It targets an MC8 Pro on firmware 3.13.6. On that unit the session protocol can open edit mode, read every bank, preset, and message, and write presets, bank config, and controller settings (omniports, waveform and sequencer engines, scroll counters, MIDI events, MIDI channels, clock slots, resistor ladder, bank arrangement). The same library also implements the published `0x70` family, and it treats that family as the narrower one: names, PC/CC, preset options, bank name, LCD text, and toggle states. The README says other controllers, including the MC6 Pro, share much of the protocol and are not supported. It does not mention the ML10X. Leaving the MC8 Pro session open leaves the unit in edit mode until power-cycle or a clean close. Whether the MC6 Pro does the same is not established.

A second writeup, on the Morningstar forum thread [MC Pro Sysex Color Chart Wrong](https://forum.morningstar.io/t/mc-pro-sysex-color-chart-wrong/12786), is about an MC8 Pro (model `0x08`). The author reports that color values from the published chart do not land on the colors the chart names when sent with `0x70` opcode 2 = `0x05`. Looking at editor traffic, they describe a different bulk preset message whose header is `F0 00 21 24 08 00 06 11`, carrying the whole preset rather than the `0x70` / `0x05` field list. Morningstar logged the report and has not, in that thread, published the editor framing. The opcode bytes `06 11` were observed with model `0x08`. They are not evidence that an MC6 Pro uses the same two bytes.

Putting the published API next to the editor manual, these are the holes that matter for an MC6 Pro editor:

- No read of message contents. You can write a PC or a CC. You cannot ask the unit what a slot already contains.
- The write glossary stops at PC and CC. The editor’s message list is much longer (SysEx, notes, clock, bank jump, engage preset, relays, waveforms, sequencers, keystrokes, and others). Those type IDs are not in the external API.
- The API numbers message slots 0–15. The MC6 Pro manual gives a preset 32 messages, and a bank 32 enter/exit messages. Opcode `0x32` reports the device’s own message count; that byte is the one to trust, and slots past the documented 16 are untested.
- Names, toggles, and the bank name are for the current bank. There is no bank index and no “go to bank N” in the SysEx list. Changing bank means the live PC map or repeated bank-up, which also changes what the player’s feet will do.
- No bank messages, page limit, description, colors-as-edited-by-the-editor, expression presets, omniports, waveforms, sequencers, scroll counters, clock slots, channel routing, converter, bank order, relays, or profiles.
- No backup or restore. The editor’s JSON dump is an editor feature, not a published schema.
- The published color chart is contested on Pro hardware for the `0x70` path. Do not treat it as verified for the MC6 Pro.

## ML10X

Sources: [ML10X user manual](https://help.morningstar.io/en/article/ml10x-user-manual-262ann/) (page dated 7 Aug 2026) and the controller [message type list](https://manuals.morningstar.io/mc-midi-controller/Message-Type-List.181698784.html). The unofficial SysEx notes are from the forum thread [ML10X Message Type SysEx](https://forum.morningstar.io/t/does-anyone-have-the-sysex-implementation-details-for-the-ml10x-message-type-sysex/12217). Morningstar has not published an ML10X equivalent of the `0x70` document.

### What the official editor is for

The ML10X is a reorderable loop switcher: five TRS send/return pairs, each tip and ring independent, so ten mono loops, all buffered. It has one USB-C port, 5-pin MIDI in, and 5-pin MIDI thru. USB is how the editor connects. The manual says not to leave USB connected in a live rig because of ground loops, and that USB power alone will not actuate the switches.

Memory is 4 banks of 128 presets (preset numbers 0–127). Each preset is either Simple or Advanced.

Simple presets are a series chain from an input, through loops, to an output, with a bypass state per loop and a choice of which loops spill trails into the next preset. Simple presets can be edited on the unit or in the editor. In the editor the chain is drag and drop. On the unit it is a connection walk: pick the next connector, choose engaged or bypassed, and save. The unit can also copy and paste a preset.

Advanced presets are a node graph: split, merge, and two send connections on each output so the output summing circuit can be used for trails or a level boost. Advanced presets are editor-only. The manual says the on-screen node positions are not stored; the device keeps the connections, and the editor lays the nodes out again when the preset is loaded. On the stable firmware described in the manual, loops in an advanced preset cannot be bypassed by CC (on the maintainer's unit, firmware 1.2.0.251124441, CC 11 did bypass A ring in an advanced preset), and spillover is not automatic; you draw the trail into the destination preset. The manual mentions a beta that adds bypass in advanced presets and says not to gig on it. Firmware notes dated December 2024 record that bypass in advanced presets did ship. A preset can be reset on the unit back to simple mode.

A matrix connection ties the ports on that wire together. Several sources on the same output sum are averaged, so they are one node and a signal can travel back along any of those ties. The two sum inputs on an output are separate: using both adds the signals. Morningstar’s manual warns that a split which runs around a pedal and rejoins at that pedal’s output lets the return reach the send, and the pedal howls while every loop is still engaged. Two loops split from one point and merged at the next stay quiet until one of them is bypassed; the bypass shorts that loop’s send to its return and the other loop’s return then flows back into its send. James’s note on the ML10X forum describes the same short: the points sit on one node inside the matrix switch IC. Input split copies input tip onto the ring, so those jacks are already one source. The manual describes Input split only under Simple presets. On the maintainer’s unit, an advanced preset with Input tip and Input ring wired to separate outputs kept both signals separate with split on or off, so split appears to act on simple presets only. The desk’s randomizer drops any roll that matches either case.

Connector names (and a two-character short name shown on the unit in simple mode) and per-connector spillover flags are global, edited on the unit or in the editor. MIDI channel, including an ignore-MIDI option, is under the unit’s global menu. The editor can back up and restore the device. The manual does not publish that file format.

Factory default loop names are “Loop A Tip” through “Loop E Ring”. Input tip is the left or mono input; input ring is the right or a second path. An input-split option in global settings copies input tip to both paths and ignores the ring input.

### What is actually published for external control

The published MIDI implementation is PC and CC, on the MIDI channel set in the global menu.

- Program change 0–127 recalls preset 0–127 in the current bank. Changing bank is CC 0 with value 0–3, sent before the program change.
- CC 4 engages or bypasses every loop in the current simple preset (0–63 bypass, 64–127 engage). CC 5 and 6 scroll presets. CC 7, 8, and 9 mute, unmute, and toggle mute.
- CC 10–19 engage or bypass one loop (A tip through E ring). CC 20–29 toggle that loop. Loop CCs work only while the current preset is simple. A loop that is not part of the simple chain will not respond; it has to be in the chain first, even if stored bypassed.

The MC6 Pro editor has a dedicated ML10X message type so one switch message can set, engage, bypass, or toggle several loops, scroll, or select a bank and preset. The controller manual says this message is SysEx, that its Device ID must match the switcher (or be Omni, which hits every ID), and that it is not the same thing as the MIDI channel. Devices that drop SysEx, such as an HX Stomp, will pass PC and CC and swallow this message. The manual describes the editor checkboxes. It does not give the bytes.

### The unofficial message-type capture

In the February 2026 forum thread, a user captured the SysEx that a Morningstar controller emits for that message type and posted notes labeled as not an official document. James replied that the notes were accurate enough that he had hesitated to document the bit packing for typical users. That reply is an acknowledgement, not a specification. The model ID `0x07` appears in those notes and does not appear in Morningstar’s model table.

The captured frames use the same manufacturer bytes, model `0x07`, a reserved `00`, a seven-byte opcode, a transaction byte, two reserved `00` bytes, usually an empty payload, a filler `00`, a checksum byte the author says can be ignored when decoding, and `F7`. The author’s template is slightly ambiguous about which trailing `00` is the filler and which is the checksum. Do not treat that layout as confirmed until a capture on the user’s unit is compared with it.

Inside the opcode, the captured messages hold a fixed `0x01`, two parameter bytes, a device ID, a fixed `0x00`, a command, and a fixed `0x00`. Device ID `0x00` is Omni. Other IDs in the notes run through `0x10`.

Commands the capture lines up with the official message type:

| Command | Role in the notes | Official message-type name |
| --- | --- | --- |
| `0x01` | Set loops from a bitmask | Set Loops |
| `0x02` | Engage the masked loops | Engage Selected Loops |
| `0x03` | Bypass the masked loops | Bypass Selected Loops |
| `0x04` | Toggle the masked loops | Toggle Selected Loops |
| `0x06` / `0x07` | Scroll | Scroll Up / Scroll Down |
| `0x08` | Bank index in the first parameter, preset number in the second | Select Preset |

For the loop commands, the two parameter bytes are a 14-bit mask packed into MIDI’s 7-bit bytes, low seven bits first. The notes assign bit 0 to loop A tip, then A ring, B tip, B ring, and so on through E ring, then input tip, input ring, output tip, and output ring.

The same notes list four further commands, `0x09` through `0x0C`, for forcing, cutting, restoring, or toggling output to the masked ports. Those four are not in the message-type description in the user manual. Treat them as unverified extras from one capture.

The notes also contain an internal contradiction worth not copying forward. They say the preset byte is 0–3, then give an example whose preset byte is 6. The user manual says each bank has presets 0–127 and that there are four banks. The 0–3 range matches the bank count, not the preset count. Confirm the preset field on hardware before using it.

The author of the capture also says these controller-originated messages are one-way, and that they mostly wrap the same loop operations the CC map already exposes. They are a convenience for the MC6 Pro’s message list, not a way to read the switcher back.

### What public docs already let an independent editor do

For live control of a simple preset, the published CC/PC map is enough and does not depend on undocumented SysEx: select bank, recall preset, engage, bypass, toggle, scroll, and mute. The unofficial message-type frames, if they match the user’s unit, only collapse several of those loop CCs into one SysEx.

Nothing published reads a preset back, writes a routing, writes connector names, or exchanges a backup. The same forum post says the author was already driving the ML10X with editor SysEx over USB, and that the unit replies on that path, which is why they preferred it for keeping a UI in sync. They did not publish those editor commands.

### What this desk sends anyway

The desk’s preset save is not a published API. A read still arrives as function `[6, 0, preset, bank, advancedFlag]`. The update is a different message, and it applies to the preset that is already selected. `savePreset` selects that preset, then sends `buildPreset`. A simple Save is function `[6, 0, 127]`: each link is stored under its source group as `[from, to, engaged ? 0 : 1]`, a link from the input ring shares field 0 and starts with `1`, and every unused loop or output group is cleared with `[group, 127]`. The third byte is 127. A 0 only updates the open view and does not survive a reload. An advanced Save is function `[6, 2, 127]`: the field id is the destination jack and the data bytes are its sources. Jacks with no sources are omitted. Writing `[127]` into every empty advanced jack crashed the unit and restarted it, so that clear is not sent. Output tip/ring each have two editor sum inputs: main/normalize stays on fields 2/3, and trail/sum is stored on fields **14/15** (confirmed against the official editor’s advanced export). The desk keeps that as `sumSlot` 0 or 1 on the connection. If the draft uses a trail sum slot, a split, or a merge, Save uses the advanced message even when the preset was previously simple — a simple Save cannot keep a second Output feed. The desk waits before reading the preset back, so the reload does not replace the write. Both Save messages include field 32, the preset name: up to 12 printable ASCII characters. The Edit presets Name field edits that string, and Save sends it with the wiring. The page calls the save done only when a following read lists the same connections (order ignored). If that read includes field 32, the name has to match as well. If it omits the name, the desk keeps the name it wrote. See [architecture.md](architecture.md).

Controller settings writes are function `[6, 1]` with connector names and globals. Name fields repeat for connector ids 0–13 (A tip through Output ring):

| Field | Meaning | Values |
| --- | --- | --- |
| 0–13 | Connector name | Up to 16 characters. Field id is the connector id. |
| 48–61 | Short name | 2 characters, shown on the unit in simple mode. Connector id is field id − 48. |
| 64–77 | Send name | Up to 16 characters. Connector id is field id − 64. |
| 80–93 | Return name | Up to 16 characters. Connector id is field id − 80. |
| 32 | MIDI channel | 0 = Ignore MIDI, 1–16 = channel |
| 33 | Connector spillover mask | `[high, low]`; combined `(high << 7) \| low`, bit N = connector id N (A tip through Output ring) |
| 34 | Device ID | 0 = Omni, 1–16 |
| 35 | Input split | 0 = Off, 127 = On |
| 36 | Loop bypass panel | 0 = Off, 127 = On |

The desk reads these on connect. Controller settings edits fields 32–36, loop spillover bits in 33, and — for loops A–E only — the name, short name, send name, and return name. Input and Output edit the connector name only; their short, send, and return values are written back unchanged.

## What the MC8 Pro community SDK does not cover

[benemon/morningstar-sdk](https://github.com/benemon/morningstar-sdk) is the public project that reimplements both the editor session and the `0x70` API without shipping Morningstar code. Its README is explicit: hardware verification is an MC8 Pro on firmware 3.13.6, and the MC6 Pro is in the list of controllers that are not supported. The ML10X is outside that list entirely. The SDK is evidence that a full editor session exists for one sibling product, and a map of which settings that session had to grow to cover. It is not a drop-in protocol for either device in this survey.

## What still needs a capture from the user’s hardware

Do the captures with the official editor, a MIDI monitor on the USB port the editor opens, and a backup taken first. Record the firmware version the editor reports before saving anything. One small edit per capture is more useful than a long session.

**MC6 Pro, published API, on this unit.** Send opcode `0x32` with model `0x06` and confirm the model byte, the firmware bytes, the name lengths, and the messages-per-preset count. Then check whether a message slot above 15 is accepted or returns “wrong payload size”. Write one color through opcode `0x05` and see which on-screen color you actually get. Read a name, change bank with a program change, and read again, to prove the reads follow the live bank.

**MC6 Pro, editor session.** Connect the official editor and capture connect, load one preset, change one CC, save, then disconnect. The questions are whether the unit enters an edit mode that must be closed, whether saves are one bulk preset message or many `0x70` writes, and which model byte and opcode family appear. Compare the shape with the MC8 Pro public description only after the bytes are on disk. Separately capture a controller-settings save (one omniport change is enough) and a current-bank backup, and keep those traces next to the JSON the editor writes. Do not assume the MC8 Pro opcodes.

**ML10X, editor session.** The desk already reads this session and writes the open-preset update described in “What this desk sends anyway.” A backup capture on this unit shows the official Backup button sends function `[0, 32]`. The pedal then streams kind `7` messages (sub `0` or `1`, then preset, then bank) and finishes with kind `7` sub `2`. Those preset messages carry wiring in fields 48–63, trails in 16 and 17, bypass in 19, the mode in 20, and the name in 32. The official editor’s restore sends function `[8, 0]`, then one `[8, 2]` preset message each time the pedal replies kind `8` sub `2`, then controller settings (kind `6` sub `1`) on the next reply, then function `[8, 1]`. The pedal answers kind `8` sub `1` when the upload is finished. A live restore on this unit followed that order. Morningstar’s backup file is JSON (`presetData`, `controllerData`, and a hash). This desk does not import it. The desk saves its own `ml10x-desk-backup` JSON instead (see architecture.md). The `0x70` controller API should not be assumed here.

**ML10X, live SysEx.** If the MC6 Pro’s ML10X message type will be generated by the custom editor, capture those frames off the controller’s MIDI out rather than inventing them from the forum notes. Check the preset field against a preset above 3, and check whether the switcher answers on the DIN port. The CC/PC map can ship before that capture is done.

## Practical starting point

Build the custom editor as two devices that share a manufacturer ID and almost nothing else.

For the MC6 Pro, start on the published `0x70` API with model `0x06`: identify the unit, edit names, edit PC and CC on the current bank, set the documented preset options, and use the published PC/CC map when the tool needs to change banks or fire a switch. That slice is specified well enough to implement and test without a protocol capture. A full editor, meaning every message type, all 32 slots, bank messages, expression, omniports, and backup, waits on a USB capture of the official editor against this MC6 Pro. The MC8 Pro community SDK shows what that fuller session has to cover, and it does not claim this device.

For the ML10X, the published PC/CC map is the live-control surface. This desk does not put that map on a tab. Memory read and the preset/name writes are the recovered editor session in this repo, not the forum’s one-way message-type frames. Those frames do not replace the session. Morningstar’s backup file is JSON (`presetData`, `controllerData`, and a hash). This desk does not import it. The desk’s own backup asks for the pedal’s data dump with function `[0, 32]` (the official editor’s Backup button) and stores the kind `7` preset messages that follow, including the field 48–63 wiring masks. The stream ends with kind `7` sub `2`.

## Repeated fields in the reply after a Save

Seen on the unit (firmware 1.2.0.251124441): the first read of an advanced preset after its wiring was saved can repeat a destination field as its source list grows, for example `8[9]`, `8[9 10]`, `8[9 10 11]`. The last one is complete. The desk counts each source once per field; adding them up made a good Save look rejected.
