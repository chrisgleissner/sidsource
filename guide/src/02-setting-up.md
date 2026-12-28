# Setting up {#setting-up}

## Install SIDWave and play

Install Node.js 22.12 or later, which includes `npm` and `npx`. On Linux, if playback reports no audio player,
install `aplay` from your distribution's `alsa-utils` package.

Create a folder for the guide and open a terminal in it. Run the commands below.

<!-- first-path -->
```sh
npm install sidwave
npx sidwave examples chiptune_drive -o .
npx sidwave play chiptune_drive.yaml
```
<!-- /first-path -->

The first command installs SIDWave here. The second saves an example as `chiptune_drive.yaml`. The third plays it
once. Wait for playback to finish or press Ctrl-C. Then start `watch` with the command below.

<!-- first-path -->
```sh
npx sidwave watch chiptune_drive.yaml
```
<!-- /first-path -->

Open `chiptune_drive.yaml` in a plain-text editor. Change the number after `tempo:` and save. Playback restarts.
Press Ctrl-C in the terminal. The next command makes the C64 program `chiptune_drive.prg`.

<!-- first-path -->
```sh
npx sidwave compile chiptune_drive.yaml
```
<!-- /first-path -->

Run later terminal commands from this folder. Save the named example file there first. In terminal figures, `$`
is the prompt. Type the command after it. Use `npx sidwave` for commands printed as `sidwave`.

## Write a score

Save this score as `signal.yaml` in the same folder. Keep the spaces at the start of each line.

{{score 02-first-sound.yaml}}

In the terminal, run `npx sidwave watch signal.yaml`. Change `tempo` and save to hear a different speed. Press
Ctrl-C when you finish.

## When a score has a mistake

`watch` reports the error and gives the location when it can. If a version was already playing, it keeps playing
while you fix the score.

## Take it to a C64

Open `chiptune_drive.prg` in VICE, a C64 emulator, or copy it to a disk or SD card and name it `drive.prg` there.
On a C64 with that drive mounted as device 8, type the lines below at the BASIC prompt.

``` basic
LOAD "DRIVE.PRG",8
RUN
```

Use the name and device number shown by your drive. To make a SID file for a SID player, run this in the terminal:

``` sh
npx sidwave compile chiptune_drive.yaml --format sid
```

::: depth
## In depth

`play` uses reSIDfp. Use `--engine sidlite` for SIDLite or `--target vice` for an installed VICE.
:::
