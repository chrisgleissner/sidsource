# <img src="doc/media/mark.svg" alt="" width="20" height="20"> SIDSource

**Compose for the Commodore 64.** Write your notes as plain text, hear them on your computer, and play the finished tune on a C64.

SIDSource was called SIDWave up to version 0.17.0. Existing scores still work.

[![CI](https://github.com/chrisgleissner/sidsource/actions/workflows/ci.yaml/badge.svg?branch=main)](https://github.com/chrisgleissner/sidsource/actions/workflows/ci.yaml)
[![npm](https://img.shields.io/npm/v/sidsource?label=sidsource)](https://www.npmjs.com/package/sidsource)
[![Licence: GPL-2.0-or-later with the SIDSource Player Exception](https://img.shields.io/badge/licence-GPL--2.0%2B%20with%20Player%20Exception-blue.svg)](sidsource/LICENSE-EXCEPTION.md)

[![Three oscilloscope traces, one for each SID voice, above the notes each voice is playing](doc/media/sidsource.gif)](https://chrisgleissner.github.io/sidsource/)

**[Listen](https://chrisgleissner.github.io/sidsource/#songs)** · **[First tune](https://chrisgleissner.github.io/sidsource/#first-tune)** · **[User's Guide](https://chrisgleissner.github.io/sidsource/guide/)** · **[Cheat sheet](sidsource/data/sound/sidsource-quick.md)** · **[Language specification](sidsource/data/sound/sidsource.md)**

## Start here

No C64 needed, and nothing to install.

| Open | What you get |
|---|---|
| 🎵 **[Listen](https://chrisgleissner.github.io/sidsource/#songs)** | Play the example songs and see how they are written. |
| ✏️ **[Your first tune in five minutes](https://chrisgleissner.github.io/sidsource/#first-tune)** | Interactive: play a note, make a melody, add drums and bass, download it. |
| 📖 **[User's Guide](https://chrisgleissner.github.io/sidsource/guide/)** | The full tutorial, from first note to filters, drums and games. Press Play on the examples. |
| 📄 **[User's Guide as PDF](https://chrisgleissner.github.io/sidsource/guide/sidsource-users-guide.pdf)** | The same book, to print or read offline. |

| [![The interactive first tune lesson: three steps, a Play button and an editable score](doc/media/first-tune.png)](https://chrisgleissner.github.io/sidsource/#first-tune) | [![A chapter of the User's Guide with a playable listing](doc/media/users-guide.png)](https://chrisgleissner.github.io/sidsource/guide/04-first-tune.html) |
|:-:|:-:|
| Try it | Learn it |

## Language reference

A score is a YAML file. These documents define what it may contain.

| Document | Use it to |
|---|---|
| ⚡ **[Cheat sheet](sidsource/data/sound/sidsource-quick.md)** | Look up notes, patterns, instruments and the main rules on one page. |
| 📐 **[Language specification](sidsource/data/sound/sidsource.md)** | Read the exact definition of every field, limit and default of SIDSource 1.8. |
| 🧩 **[JSON schema](sidsource/data/sound/sidsource.schema.json)** | Get completion and error marks in your editor. |
| 🗂️ **Appendices of the User's Guide** | Look up [commands](https://chrisgleissner.github.io/sidsource/guide/a1-commands.html), [score fields](https://chrisgleissner.github.io/sidsource/guide/a2-score.html), [instruments](https://chrisgleissner.github.io/sidsource/guide/a3-instruments.html), [notes](https://chrisgleissner.github.io/sidsource/guide/a4-notes.html), [SID registers](https://chrisgleissner.github.io/sidsource/guide/a5-registers.html) and [terms](https://chrisgleissner.github.io/sidsource/guide/a6-glossary.html). |

To check scores as you type in VS Code with the YAML extension, add this to your settings:

```json
"yaml.schemas": {
  "https://raw.githubusercontent.com/chrisgleissner/sidsource/main/sidsource/data/sound/sidsource.schema.json": "*.sidsource.yaml"
}
```

## Why compose with SIDSource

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
sidsource: 1.8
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
npm install sidsource
npx sidsource examples chiptune_drive -o .
npx sidsource play chiptune_drive.yaml
```
<!-- /first-path -->

Compose while it plays. When you save the score, you hear the change within a fraction of a second, at the same bar
and beat. On macOS and Windows, click "Start the sound" on the page that opens. Press Ctrl-C to stop.

<!-- first-path -->
```sh
npx sidsource live chiptune_drive.yaml
```
<!-- /first-path -->

Make `chiptune_drive.prg` for a C64 or VICE.

<!-- first-path -->
```sh
npx sidsource compile chiptune_drive.yaml
```
<!-- /first-path -->

## Go further

[Cheat sheet](sidsource/data/sound/sidsource-quick.md) · [Language specification](sidsource/data/sound/sidsource.md) · [Eight lessons](sidsource/doc/tutorial.md) · [Command line](sidsource/doc/command-line.md) · [Games](sidsource/doc/game.md) · [Import and export](sidsource/doc/interchange.md) · [Analysis](sidsource/doc/analysis.md) · [TypeScript library](sidsource/doc/library.md) · [Limitations](sidsource/doc/limitations.md)

Before 1.0.0, a minor release may break things.

## Standing on

- By the same author: [libsidplayfp-wasm](https://github.com/chrisgleissner/libsidplayfp-wasm), the SID emulation, and [6502-toolkit](6502-toolkit/README.md), the assembler of the player.
- Built on: [libsidplayfp](https://github.com/libsidplayfp/libsidplayfp) (Simon White, Antti Lankila, Leandro Nini) with reSIDfp and SIDLite, from [reSID](https://github.com/libsidplayfp/resid) (Dag Lem), and [yaml](https://github.com/eemeli/yaml).

## Licence

`sidsource` is GPL-2.0-or-later with the [SIDSource Player Exception](sidsource/LICENSE-EXCEPTION.md): you may release compiled tunes and games under any terms. Read the [licensing notes](sidsource/doc/licensing.md). The [6502-toolkit](6502-toolkit/README.md) is MIT. See [LICENSES.md](LICENSES.md).

To work on SIDSource, see [development](doc/development.md).
