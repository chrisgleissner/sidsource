# SIDWave

**Your music on the Commodore 64.** Write notes as plain text, hear them on the SID chip, and take home a file that plays on a C64.

[![CI](https://github.com/chrisgleissner/sidwave/actions/workflows/ci.yaml/badge.svg?branch=main)](https://github.com/chrisgleissner/sidwave/actions/workflows/ci.yaml)
[![npm](https://img.shields.io/npm/v/sidwave?label=sidwave)](https://www.npmjs.com/package/sidwave)
[![Licence: GPL-2.0-or-later with the SIDWave Player Exception](https://img.shields.io/badge/licence-GPL--2.0%2B%20with%20Player%20Exception-blue.svg)](sidwave/LICENSE-EXCEPTION.md)

[![Three oscilloscope traces, one for each SID voice, above the notes each voice is playing](doc/media/sidwave.gif)](https://chrisgleissner.github.io/sidwave/)

## Start here

No C64 needed, and nothing to install.

| | |
|---|---|
| 🎵 **[Listen](https://chrisgleissner.github.io/sidwave/#songs)** | Play the example songs and see how they are written. |
| ✏️ **[Your first tune in five minutes](https://chrisgleissner.github.io/sidwave/#first-tune)** | Interactive: play a note, make a melody, add drums and bass, download it. |
| 📖 **[User's Guide](https://chrisgleissner.github.io/sidwave/guide/)** | The full tutorial, from first note to filters, drums and games. Press Play on the examples. |
| 📄 **[User's Guide as PDF](https://chrisgleissner.github.io/sidwave/guide/sidwave-users-guide.pdf)** | The same book, to print or read offline. |

| [![The interactive first tune lesson: three steps, a Play button and an editable score](doc/media/first-tune.png)](https://chrisgleissner.github.io/sidwave/#first-tune) | [![A chapter of the User's Guide with a playable listing](doc/media/users-guide.png)](https://chrisgleissner.github.io/sidwave/guide/04-first-tune.html) |
|:-:|:-:|
| Try it | Learn it |

## Why compose with SIDWave

**New to composing?**

- A melody is a line of note names. You do not need to be a programmer.
- Change one thing, press Play, and hear what it did.

**Experienced, or coming from a tracker?**

- Shape every sound: waveforms, envelopes, pulse width, filter, arpeggios, drums and samples.
- Go from 3 voices on one SID to 30 voices on ten.
- Bring your work: import MIDI, MusicXML, GoatTracker, SID-Wizard, CheeseCutter and SID Factory II files. Known losses are listed.
- Hear each saved edit at once, at the same bar and beat.
- Put music and sound effects into your own game, and release it under any terms.

## This is a tune

```yaml
sidwave: 1.8
title: A melody
tempo: 107.41
voices:
  - id: 1
    waveform: pulse
    pulse_width: 0.4
    adsr: [1, 6, 9, 6]   # attack, decay, sustain, release
    patterns:
      tune:
        length: 1        # one beat for each entry
        bars: 4
        groove: "A4 C5 E5 ~ | D5 C5 B4 ~ | C5 A4 G4 A4 | E4 ~ ~ -"
timeline:
  - { section: Tune, bars: 4, layers: { v1: tune } }
```

`~` holds a note, `-` is a rest, `|` ends a bar.

## Work on your own computer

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

## Go further

[Eight lessons](sidwave/doc/tutorial.md) · [Command line](sidwave/doc/command-line.md) · [Games](sidwave/doc/game.md) · [Import and export](sidwave/doc/interchange.md) · [Analysis](sidwave/doc/analysis.md) · [TypeScript library](sidwave/doc/library.md) · [Limitations](sidwave/doc/limitations.md)

Before 1.0.0, a minor release may break things.

## Standing on

- By the same author: [libsidplayfp-wasm](https://github.com/chrisgleissner/libsidplayfp-wasm), the SID emulation, and [6502-toolkit](6502-toolkit/README.md), the assembler of the player.
- Built on: [libsidplayfp](https://github.com/libsidplayfp/libsidplayfp) (Simon White, Antti Lankila, Leandro Nini) with reSIDfp and SIDLite, from [reSID](https://github.com/libsidplayfp/resid) (Dag Lem), and [yaml](https://github.com/eemeli/yaml).

## Licence

`sidwave` is GPL-2.0-or-later with the [SIDWave Player Exception](sidwave/LICENSE-EXCEPTION.md): you may release compiled tunes and games under any terms. Read the [licensing notes](sidwave/doc/licensing.md). The [6502-toolkit](6502-toolkit/README.md) is MIT. See [LICENSES.md](LICENSES.md).

To work on SIDWave, see [development](doc/development.md).
