# Setting up {#setting-up}

## Install SIDSource and play

Install Node.js 22.12 or later, which includes `npm` and `npx`. On Linux, if playback reports no audio player,
install `aplay` from your distribution's `alsa-utils` package.

Create a folder for the guide and open a terminal in it. Run the commands below.

<!-- first-path -->
```sh
npm install sidsource
npx sidsource examples chiptune_drive -o .
npx sidsource play chiptune_drive.yaml
```
<!-- /first-path -->

The first command installs SIDSource here. The second saves an example as `chiptune_drive.yaml`. The third plays it
once. Wait for playback to finish or press Ctrl-C.

## Compose while it plays {#live}

`sidsource live` plays the score in a loop and follows the file while you edit it.

<!-- first-path -->
```sh
npx sidsource live chiptune_drive.yaml
```
<!-- /first-path -->

On macOS and Windows a page opens in your browser. Click *Start the sound* once and keep the page open. On Linux the
sound starts at once if `paplay` is installed, otherwise the page opens there too.

Open `chiptune_drive.yaml` in a plain-text editor. Change the number after `tempo:` and save. The new tempo is heard
within a fraction of a second, and the tune goes on at the same bar and beat. A changed note or instrument works the
same way, so you can adjust a bass line in bar 40 while bar 40 plays. A note that did not change sounds on.

| To | Add |
|------------------------|----------------------------------------|
| repeat one section | `--loop-section chorus` |
| start at a bar | `--from-bar 17` |
| hear some voices only | `--solo 1,2` |

`live` plays the SID voices through this computer. Digi samples and sampler voices are silent in it. `sidsource watch`
starts the tune again on every save, and can also play it in VICE.

Press Ctrl-C in the terminal. The next command makes the C64 program `chiptune_drive.prg`.

<!-- first-path -->
```sh
npx sidsource compile chiptune_drive.yaml
```
<!-- /first-path -->

Run later terminal commands from this folder. Save the named example file there first. In terminal figures, `$`
is the prompt. Type the command after it. Use `npx sidsource` for commands printed as `sidsource`.

## Write a score

Save this score as `signal.yaml` in the same folder. Keep the spaces at the start of each line.

{{score 02-first-sound.yaml}}

In the terminal, run `npx sidsource live signal.yaml`. Press Ctrl-C when you finish.

{{experiment watch-tempo}}

## When a score has a mistake

`live` reports the error with its line and column when it can. The last valid version keeps playing while you fix the
score. The page in the browser shows the message too.

## Take it to a C64

Open `chiptune_drive.prg` in VICE, a C64 emulator, or copy it to a disk or SD card and name it `drive.prg` there.
On a C64 with that drive mounted as device 8, type the lines below at the BASIC prompt.

``` basic
LOAD "DRIVE.PRG",8
RUN
```

Use the name and device number shown by your drive. To make a SID file for a SID player, run this in the terminal:

``` sh
npx sidsource compile chiptune_drive.yaml --format sid
```

::: depth
## In depth

On a desktop computer, a change in the 88 bars of `chiptune_drive` was heard about 0.21 s after the save through
`paplay`, and about 0.25 s through the browser. A longer score takes longer. `live` first compiles the sections around the
position, then the whole score. One emulated SID keeps running, and the new version takes over between two player calls.

`play` uses reSIDfp. Use `--engine sidlite` for SIDLite or `--target vice` for an installed VICE.
:::
