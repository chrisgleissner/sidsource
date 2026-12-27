# Setting up {#setting-up}

**What you will hear:** a melody over a bass and drums, four bars that lead straight back into themselves, on the
three voices of the SID.

## Install SIDWave

SIDWave runs on the computer you work on, not on the C64. It needs [Node.js](https://nodejs.org), version 22.12 or
later. Node.js includes `npm`, which installs the command:

``` sh
npm install -g sidwave libsidplayfp-wasm
sidwave --version
```

The first package is SIDWave itself. The second is an emulation of the SID chip, which SIDWave uses to play sound on
your computer. The second command prints the version number. If it says that the command is not found, the folder
that `npm` installs commands into is not in your search path. It is the `bin` folder inside the folder that
`npm prefix -g` prints (on Windows, that folder itself).

SIDWave hands the sound to an audio program of your system. It looks for `paplay`, `pw-play`, `aplay`, `ffplay`, `mpv`
and `play` (from SoX), in this order. Linux desktops usually have one of the first three. On macOS or Windows, install
`ffmpeg` (which contains `ffplay`), `mpv` or SoX.

## Play the first score

Make a folder, and in it a text file named `signal.yaml`. Type the text below, or copy the file from the book. Spaces at
the start of a line are part of the text: they say what belongs to what.

{{score 02-first-sound.yaml}}

Now play it:

``` sh
sidwave watch signal.yaml
```

The music starts and repeats. `watch` keeps running: each time you save the file, it reads the score again and starts
the new version. Press Ctrl-C to stop. `sidwave play signal.yaml` plays it once instead.

## One thing to change {.unlisted}

Change `tempo: 125.31` to `tempo: 93.98` and save. The tempo is in beats per minute, so the music slows down. The odd
numbers are tempos at which every note starts exactly on a picture frame of the C64.

## When a score has a mistake

`watch` then reports the place in the file, as `file:line:column` with a sentence about what is wrong, and goes on
playing the last version that was correct. Correct the line and save again.

## Take it to a C64

Two commands write files that play without SIDWave. A third one, `lint`, looks for things that are allowed but are
likely to sound different from what you meant.

{{figure first-commands: The score compiled to a C64 program and a SID file, and checked.}}

`signal.prg` is a C64 program. Copy it to a disk or to an SD card, then on the C64:

``` basic
LOAD "SIGNAL.PRG",8
RUN
```

The name on your device may differ, for example without `.PRG`. `signal.sid` is a SID file, which players such as
VICE's `vsid` open.

::: depth
## In depth

A PRG starts at `$0801` with a BASIC line, so `RUN` starts it. A SID file holds the same player and music behind a
header with the title and the start addresses.

`sidwave play` renders with libsidplayfp's reSIDfp emulation. `--engine sidlite` uses less processor time,
`--model 6581` forces the older chip, and `--target vice` plays through an installed VICE instead.

`sidwave play <file> --target u64 --host <address>` sends the music to an Ultimate 64, C64 Ultimate or Ultimate-II over
the network. The README states that this target has not been tested on hardware.

A project can depend on SIDWave without a global installation: `npm install sidwave libsidplayfp-wasm`, then
`npx sidwave`.
:::
