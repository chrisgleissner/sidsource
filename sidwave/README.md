# sidwave

[![npm](https://img.shields.io/npm/v/sidwave)](https://www.npmjs.com/package/sidwave)
[![Codecov](https://codecov.io/gh/chrisgleissner/sidwave/graph/badge.svg?flag=sidwave)](https://codecov.io/gh/chrisgleissner/sidwave)

Write Commodore 64 SID music as text, for one SID or up to ten, and compile it to a C64 program or a SID file.

[Hear it in your browser](https://chrisgleissner.github.io/sidwave/)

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

SIDWave installs its emulator, `libsidplayfp-wasm`, with the package.

## Library

```ts
import { readFileSync, writeFileSync } from "node:fs";
import { parseSidwave, compileSidwaveToPrg, compileSidwaveToSid } from "sidwave";

const doc = parseSidwave(readFileSync("song.sidwave.yaml", "utf8")); // throws SidwaveValidationError
const result = compileSidwaveToPrg(doc);
const { sid } = compileSidwaveToSid(doc, result.prg);

writeFileSync("song.prg", result.prg);
writeFileSync("song.sid", sid);
```

The public API is not final. Names may change before 1.0.

## Documentation

- [Tutorial](doc/tutorial.md): eight lessons and the bundled examples.
- [Command line](doc/command-line.md): every command, exit codes, playing.
- [Game player](doc/game.md): call contract, songs and sound effects.
- [Library](doc/library.md): formatting, transforming, retargeting, emulation and verification.
- [Authoring commands](doc/authoring.md): format, diff, merge and assembler includes.
- [Conversion](doc/interchange.md): MIDI, MusicXML and tracker formats.
- [Analysis](doc/analysis.md) and [preservation bundles](doc/preservation.md).
- [HVSC tools](doc/hvsc.md): SID headers, song lengths and STIL.
- [Ultimate Audio sampler](doc/ultimate-sampler.md) and [performance](doc/performance.md).
- [Language specification](data/sound/sidwave.md), [quick card for language models](data/sound/sidwave-quick.md) and [JSON Schema](data/sound/sidwave.schema.json).

## Limits

- Before 1.0.0, a minor release may break things.
- Converting and reconstructing lose detail. See [all limitations](doc/limitations.md).
- Node.js 22.12 or later, or Bun 1.4.5 or later. Not for browsers.

## Licence

GPL-2.0-or-later with the [SIDWave Player Exception](LICENSE-EXCEPTION.md). Read the [licensing notes](doc/licensing.md) before you release a tune or a game.
