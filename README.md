# SIDWave

Write Commodore 64 SID music as text, for one SID or up to ten, and compile it to a C64 program or a SID file.

[![CI](https://github.com/chrisgleissner/sidwave/actions/workflows/ci.yaml/badge.svg?branch=main)](https://github.com/chrisgleissner/sidwave/actions/workflows/ci.yaml)
[![npm](https://img.shields.io/npm/v/sidwave?label=sidwave)](https://www.npmjs.com/package/sidwave)
[![Licence: GPL-2.0-or-later with the SIDWave Player Exception](https://img.shields.io/badge/licence-GPL--2.0%2B%20with%20Player%20Exception-blue.svg)](sidwave/LICENSE-EXCEPTION.md)

[![Three oscilloscope traces, one for each SID voice, above the notes each voice is playing](doc/media/sidwave.gif)](https://chrisgleissner.github.io/sidwave/)

**[Hear it in your browser](https://chrisgleissner.github.io/sidwave/)**

## Install and first tune

Use Node.js 22.12 or later. On Linux, if you have no audio player, install `aplay` (the `alsa-utils` package).

<!-- first-path -->
```sh
npm install sidwave
npx sidwave examples chiptune_drive -o .
npx sidwave play chiptune_drive.yaml
```
<!-- /first-path -->

Compose while it plays. When you save the score, you hear the change within a fraction of a second, at the same bar
and beat. On macOS and Windows, click "Start the sound" on the page that opens. Press Ctrl-C to stop.

<!-- first-path -->
```sh
npx sidwave live chiptune_drive.yaml
```
<!-- /first-path -->

Make `chiptune_drive.prg` for a C64 or VICE.

<!-- first-path -->
```sh
npx sidwave compile chiptune_drive.yaml
```
<!-- /first-path -->

## A score

The opening of Beethoven's *Für Elise* for three voices:

```yaml
sidwave: 1.8
title: "Für Elise (opening)"
author: "Ludwig van Beethoven"
tempo: 83.54
mode: PAL
voices:
  - id: 1
    name: Lead
    waveform: triangle
    adsr: [1, 4, 9, 4]
    patterns:
      theme:
        groove: [E5, D#5, E5, D#5, E5, B4, D5, C5, A4, "-", A3, C4, E4, "-", A4, B4]
  - id: 2
    name: Harmony
    waveform: triangle
    adsr: [2, 5, 8, 5]
    patterns:
      accomp:
        groove: ["-", "-", "-", "-", "-", "-", "-", "-", A2, E3, A3, E3, A2, E3, A3, E3]
  - id: 3
    name: Bass
    waveform: triangle
    adsr: [1, 3, 10, 5]
    patterns:
      bass:
        groove: ["-", "-", "-", "-", "-", "-", "-", "-", A1, "-", "-", "-", A1, "-", "-", "-"]
timeline:
  - section: Theme
    bars: 4
    layers: { v1: theme, v2: accomp, v3: bass }
```

`-` is a rest. `~` holds the note before it. The timeline plays sections in order, then starts again.

## What you can do

- Learn to write scores in [eight lessons](sidwave/doc/tutorial.md).
- Compile, check and play from the [command line](sidwave/doc/command-line.md).
- Put music and sound effects [in a game](sidwave/doc/game.md).
- Convert [MIDI, MusicXML and tracker files](sidwave/doc/interchange.md).
- Compare and analyse [SID tunes](sidwave/doc/analysis.md).
- Call the compiler from [TypeScript](sidwave/doc/library.md).

## Limits

- Before 1.0.0, a minor release may break things.
- A PRG holds up to 10 SIDs and must end below `$D000`.
- A SID file for more than three SIDs uses version 5, which older players cannot read.
- Converting and reconstructing lose detail. See [all limitations](sidwave/doc/limitations.md).
- CI runs on Linux only.

## Standing on

- By the same author: [libsidplayfp-wasm](https://github.com/chrisgleissner/libsidplayfp-wasm), the SID emulation, and [6502-toolkit](6502-toolkit/README.md), the assembler of the player.
- Built on: [libsidplayfp](https://github.com/libsidplayfp/libsidplayfp) (Simon White, Antti Lankila, Leandro Nini) with reSIDfp and SIDLite, from [reSID](https://github.com/libsidplayfp/resid) (Dag Lem), and [yaml](https://github.com/eemeli/yaml).
- Works with files of [GoatTracker](https://sourceforge.net/projects/goattracker2/), [SID-Wizard](https://sourceforge.net/projects/sid-wizard/), [CheeseCutter](https://github.com/theyamo/CheeseCutter), [SID Factory II](https://github.com/Chordian/sidfactory2), [Furnace](https://github.com/tildearrow/furnace), [VICE](https://vice-emu.sourceforge.io/) and [HVSC](https://www.hvsc.c64.org/).

## Licence

`sidwave` is GPL-2.0-or-later with the [SIDWave Player Exception](sidwave/LICENSE-EXCEPTION.md): you may release compiled tunes and games under any terms. Read the [licensing notes](sidwave/doc/licensing.md). The [6502-toolkit](6502-toolkit/README.md) is MIT. See [LICENSES.md](LICENSES.md).

To work on SIDWave, see [development](doc/development.md).
