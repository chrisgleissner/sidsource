# Setting up {#setting-up}

## Install SIDWave and play

Use Node.js 22.12 or later. On Linux, if you have no audio player, install `aplay` (the `alsa-utils` package).

Open a terminal in a new folder.

<!-- first-path -->
```sh
npm install sidwave
npx sidwave examples chiptune_drive -o .
npx sidwave play chiptune_drive.yaml
```
<!-- /first-path -->

Save a change to the score while it plays. Press Ctrl-C to stop.

<!-- first-path -->
```sh
npx sidwave watch chiptune_drive.yaml
```
<!-- /first-path -->

Make `chiptune_drive.prg` for a C64 or VICE.

<!-- first-path -->
```sh
npx sidwave compile chiptune_drive.yaml
```
<!-- /first-path -->

Put `npx` before `sidwave` in the commands in later chapters.

## Write a score

Save this score as `signal.yaml`. Keep the spaces at the start of each line.

{{score 02-first-sound.yaml}}

Run `npx sidwave watch signal.yaml`. Change the tempo and save to hear it at a different speed.

## When a score has a mistake

Watch shows the file, line and column. The last score that worked keeps playing while you fix the error.

## Take it to a C64

Copy `chiptune_drive.prg` to a disk or SD card. On the C64, load and run it.

``` basic
LOAD "ARP_BALLAD.PRG",8
RUN
```

The name on your device may differ. Add `--format sid` to the compile command to make a SID file for a SID player.

::: depth
## In depth

`play` uses reSIDfp. Use `--engine sidlite` for SIDLite or `--target vice` for an installed VICE.
:::
