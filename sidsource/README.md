# sidsource

[![npm](https://img.shields.io/npm/v/sidsource)](https://www.npmjs.com/package/sidsource)
[![Codecov](https://codecov.io/gh/chrisgleissner/sidsource/graph/badge.svg?flag=sidsource)](https://codecov.io/gh/chrisgleissner/sidsource)

Write Commodore 64 SID music as text, for one SID or up to ten, and compile it to a C64 program or a SID file.

SIDSource was called SIDWave up to version 0.17.0. Existing scores still work.

[Hear it in your browser](https://chrisgleissner.github.io/sidsource/)

## Install and first tune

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

SIDSource installs its emulator, `libsidplayfp-wasm`, with the package.

## Library

```ts
import { readFileSync, writeFileSync } from "node:fs";
import { parseSidSource, compileSidSourceToPrg, compileSidSourceToSid } from "sidsource";

const doc = parseSidSource(readFileSync("song.sidsource.yaml", "utf8")); // throws SidSourceValidationError
const result = compileSidSourceToPrg(doc);
const { sid } = compileSidSourceToSid(doc, result.prg);

writeFileSync("song.prg", result.prg);
writeFileSync("song.sid", sid);
```

The public API is not final. Names may change before 1.0.

## Documentation

- [Cheat sheet](data/sound/sidsource-quick.md): notes, patterns, instruments and the main rules on one page.
- [Language specification](data/sound/sidsource.md): every field, range and default. [JSON schema](data/sound/sidsource.schema.json) for your editor.
- [Tutorial](doc/tutorial.md): eight lessons and the bundled examples.
- [Command line](doc/command-line.md): every command, exit codes, playing.
- [Game player](doc/game.md): call contract, songs and sound effects.
- [Library](doc/library.md): formatting, transforming, retargeting, emulation and verification.
- [Authoring commands](doc/authoring.md): format, diff, merge and assembler includes.
- [Conversion](doc/interchange.md): MIDI, MusicXML and tracker formats.
- [Analysis](doc/analysis.md) and [preservation bundles](doc/preservation.md).
- [HVSC tools](doc/hvsc.md): SID headers, song lengths and STIL.
- [Ultimate Audio sampler](doc/ultimate-sampler.md) and [performance](doc/performance.md).

## Limits

- Before 1.0.0, a minor release may break things.
- Converting and reconstructing lose detail. See [all limitations](doc/limitations.md).
- Node.js 22.12 or later, or Bun 1.4.5 or later. Not for browsers.

## Licence

GPL-2.0-or-later with the [SIDSource Player Exception](LICENSE-EXCEPTION.md). Read the [licensing notes](doc/licensing.md) before you release a tune or a game.
