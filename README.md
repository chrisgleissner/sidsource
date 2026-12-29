# <img src="doc/media/mark.svg" alt="" width="20" height="20"> SIDSource

**Compose for the Commodore 64.** Write your notes as plain text, hear them on your computer, and play the finished tune on a C64.

SIDSource was called SIDWave up to version 0.17.0. Existing scores still work.

[![CI](https://github.com/chrisgleissner/sidsource/actions/workflows/ci.yaml/badge.svg?branch=main)](https://github.com/chrisgleissner/sidsource/actions/workflows/ci.yaml)
[![npm](https://img.shields.io/npm/v/sidsource?label=sidsource)](https://www.npmjs.com/package/sidsource)
![Licence: GPL-2.0-or-later with the SIDSource Player Exception](https://img.shields.io/badge/licence-GPL--2.0%2B%20with%20Player%20Exception-blue.svg)

![Three oscilloscope traces, one for each SID voice, above the notes each voice is playing](doc/media/sidsource.gif)

## Start here

None of these needs a C64 or an installation.

| Open | What you get |
|---|---|
| 🎵 **[Listen](https://chrisgleissner.github.io/sidsource/#songs)** | Example songs, played in your browser, and how they are written. |
| ✏️ **[Your first tune](https://chrisgleissner.github.io/sidsource/#first-tune)** | Five minutes: a note, a melody, drums and bass. |
| 📖 **[User's Guide](https://chrisgleissner.github.io/sidsource/guide/)** | The full tutorial, with playable examples. Also [as PDF](https://chrisgleissner.github.io/sidsource/guide/sidsource-users-guide.pdf). |

## Language specification

The rules of the SIDSource 1.8 score format, in two lengths:

| Version | What it covers |
|---|---|
| 📄 **[Summary, one page](sidsource/data/sound/sidsource-quick.md)** | Notes, patterns, instruments and the main rules. Start here when you write a tune. |
| 📚 **[Full reference](sidsource/data/sound/sidsource.md)** | Every field, limit, default and error. |

## What a tune looks like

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

## What you can do

**New to composing?**

- A melody is a line of note names. You do not need to be a programmer.
- Change one thing, press Play, and hear what it did.

**Experienced, or coming from a tracker?**

- Shape every sound: waveforms, envelopes, pulse width, filter, arpeggios, drums and samples.
- Go from 3 voices on one SID to 30 voices on ten.
- Bring your work: import MIDI, MusicXML, GoatTracker, SID-Wizard, CheeseCutter and SID Factory II files. Known losses are listed.
- Hear each saved edit at once, at the same bar and beat.
- Put music and sound effects into your own game, and release it under any terms.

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

## Editor support

Your editor can check a score as you type, using the [JSON schema](sidsource/data/sound/sidsource.schema.json). For VS Code with the YAML extension, add this to your settings:

```json
"yaml.schemas": {
  "https://raw.githubusercontent.com/chrisgleissner/sidsource/main/sidsource/data/sound/sidsource.schema.json": "*.sidsource.yaml"
}
```

## More documentation

| Topic | Contents |
|---|---|
| [Eight lessons](sidsource/doc/tutorial.md) | A score built step by step, and the bundled examples. |
| [Command line](sidsource/doc/command-line.md) | Every command and exit code. |
| [Games](sidsource/doc/game.md) | Music and sound effects in your own program. |
| [Import and export](sidsource/doc/interchange.md) | MIDI, MusicXML and tracker formats. |
| [Analysis](sidsource/doc/analysis.md) | Examine and reconstruct SID files. |
| [TypeScript library](sidsource/doc/library.md) | Use the compiler from your code. |
| [Limitations](sidsource/doc/limitations.md) | What is not supported. Before 1.0.0, a minor release may break things. |
| [Development](doc/development.md) | Build, test and release SIDSource. |

## Standing on

SIDSource builds on [libsidplayfp](https://github.com/libsidplayfp/libsidplayfp) (Simon White, Antti Lankila, Leandro Nini) with reSIDfp and SIDLite, from [reSID](https://github.com/libsidplayfp/resid) (Dag Lem), on [yaml](https://github.com/eemeli/yaml), and on two libraries by the same author: [libsidplayfp-wasm](https://github.com/chrisgleissner/libsidplayfp-wasm) and [6502-toolkit](6502-toolkit/README.md) (MIT).

## Licence

`sidsource` is GPL-2.0-or-later with the [SIDSource Player Exception](sidsource/LICENSE-EXCEPTION.md): you may release compiled tunes and games under any terms. See the [licensing notes](sidsource/doc/licensing.md) and [all licences](LICENSES.md).
